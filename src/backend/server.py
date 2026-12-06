"""LM SuperApp safetensors inference server.

Runs a transformers model from a local directory and serves the same
OpenAI-compatible /v1/chat/completions + /health wire format llama-server
does, so the Electron side uses one chat client for both backends.

Spawned by src/pybackend.ts — not meant to be run by hand:

    python server.py --model <dir> --port 8392 --api-key <hex> \
        --ctx-size 4096 [--trust-remote-code]

Stdlib HTTP only — torch/transformers do the heavy lifting, and they are
already required for the model itself.
"""

import argparse
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import torch
from transformers import (
    AutoModelForCausalLM,
    AutoTokenizer,
    StoppingCriteria,
    TextIteratorStreamer,
)


class AbortCriteria(StoppingCriteria):
    """Stops generation when the client disconnects or the server is told to abort."""

    def __call__(self, input_ids, scores, **kwargs) -> bool:
        return gen_abort.is_set()

state = {
    "status": "loading",  # loading | ready | error
    "error": None,
    "model": None,
    "tokenizer": None,
    "device": "cpu",
}

gen_lock = threading.Lock()
gen_abort = threading.Event()


def load_model(model_dir: str, trust_remote_code: bool) -> None:
    """Load weights in a background thread so /health can report progress."""
    try:
        device = "cuda" if torch.cuda.is_available() else "cpu"
        # "auto" keeps the checkpoint's own dtype (usually bf16); fp16/bf16 on
        # CPU is partial and slow, so fall back to fp32 there
        dtype = "auto" if device == "cuda" else torch.float32
        tokenizer = AutoTokenizer.from_pretrained(
            model_dir, trust_remote_code=trust_remote_code
        )
        model = AutoModelForCausalLM.from_pretrained(
            model_dir, torch_dtype=dtype, trust_remote_code=trust_remote_code
        )
        model.to(device)
        model.eval()
        state["model"] = model
        state["tokenizer"] = tokenizer
        state["device"] = device
        state["status"] = "ready"
    except Exception as exc:  # load errors must surface in /health, not kill the server
        state["error"] = str(exc)
        state["status"] = "error"


def build_prompt(messages, template_kwargs) -> str:
    tokenizer = state["tokenizer"]
    try:
        return tokenizer.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True, **template_kwargs
        )
    except Exception:
        # no chat template — crude but predictable fallback
        parts = []
        for m in messages:
            parts.append(f"{m.get('role', 'user')}: {m.get('content', '')}")
        parts.append("assistant:")
        return "\n".join(parts)


def generate(messages, sampling, stream_on, template_kwargs):
    """Run generation. Returns text/streamer, token count, and prompt length."""
    model = state["model"]
    tokenizer = state["tokenizer"]
    prompt = build_prompt(messages, template_kwargs)
    inputs = tokenizer(prompt, return_tensors="pt").to(state["device"])
    prompt_len = inputs["input_ids"].shape[1]
    budget = max(1, sampling.get("ctx_size", 4096) - prompt_len - 1)

    gen_kwargs = {
        "max_new_tokens": budget,
        "do_sample": sampling.get("temperature", 0.0) > 0,
    }
    if gen_kwargs["do_sample"]:
        gen_kwargs["temperature"] = max(0.01, sampling["temperature"])
        if sampling.get("top_p") is not None:
            gen_kwargs["top_p"] = sampling["top_p"]
        if sampling.get("top_k"):
            gen_kwargs["top_k"] = sampling["top_k"]

    if not stream_on:
        with torch.inference_mode():
            out = model.generate(**inputs, **gen_kwargs)
        new_tokens = out[0][prompt_len:]
        return tokenizer.decode(new_tokens, skip_special_tokens=True), len(new_tokens), prompt_len

    streamer = TextIteratorStreamer(
        tokenizer, skip_prompt=True, skip_special_tokens=True
    )
    gen_kwargs["streamer"] = streamer
    gen_kwargs["stopping_criteria"] = [AbortCriteria()]

    def run():
        with torch.inference_mode():
            model.generate(**inputs, **gen_kwargs)

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return streamer, None, prompt_len


class Handler(BaseHTTPRequestHandler):
    server_version = "lmsuperapp-py/1"

    def log_message(self, fmt, *args):  # keep stderr clean — errors go to /health
        pass

    def _send_json(self, code, payload):
        body = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self) -> bool:
        expected = f"Bearer {self.server.api_key}"
        return self.headers.get("Authorization") == expected

    def do_GET(self):
        if not self._authorized():
            self._send_json(401, {"error": {"message": "unauthorized"}})
            return
        if self.path == "/health":
            if state["status"] == "ready":
                self._send_json(200, {"status": "ok"})
            elif state["status"] == "error":
                self._send_json(503, {"status": "error", "error": state["error"]})
            else:
                self._send_json(503, {"status": "loading"})
            return
        self._send_json(404, {"error": {"message": "not found"}})

    def do_POST(self):
        if not self._authorized():
            self._send_json(401, {"error": {"message": "unauthorized"}})
            return
        if self.path != "/v1/chat/completions":
            self._send_json(404, {"error": {"message": "not found"}})
            return
        if state["status"] != "ready":
            self._send_json(503, {"error": {"message": "model not ready"}})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            self._send_json(400, {"error": {"message": "bad json"}})
            return

        messages = body.get("messages") or []
        stream_on = bool(body.get("stream"))
        sampling = {
            "temperature": body.get("temperature", 0.0),
            "top_p": body.get("top_p"),
            "top_k": body.get("top_k"),
            "ctx_size": self.server.ctx_size,
        }
        template_kwargs = body.get("chat_template_kwargs")
        if not isinstance(template_kwargs, dict):
            template_kwargs = {}

        with gen_lock:
            gen_abort.clear()
            try:
                if not stream_on:
                    text, tokens, prompt_tokens = generate(messages, sampling, False, template_kwargs)
                    self._send_json(
                        200,
                        {
                            "choices": [
                                {
                                    "index": 0,
                                    "message": {"role": "assistant", "content": text},
                                    "finish_reason": "stop",
                                }
                            ],
                            "usage": {"completion_tokens": tokens, "prompt_tokens": prompt_tokens},
                        },
                    )
                else:
                    self._stream(messages, sampling, template_kwargs)
            except BrokenPipeError:
                gen_abort.set()  # client went away — drop the rest silently
            except Exception as exc:
                try:
                    self._send_json(500, {"error": {"message": str(exc)}})
                except Exception:
                    pass

    def _stream(self, messages, sampling, template_kwargs):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()

        streamer, _, prompt_tokens = generate(messages, sampling, True, template_kwargs)
        try:
            for piece in streamer:
                if gen_abort.is_set():
                    break
                if not piece:
                    continue
                chunk = {"choices": [{"delta": {"content": piece}}]}
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                self.wfile.flush()
            # streamer pieces are text chunks, not tokens — only the prompt
            # count is exact in streaming mode
            usage = {"choices": [], "usage": {"prompt_tokens": prompt_tokens}}
            self.wfile.write(f"data: {json.dumps(usage)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        except BrokenPipeError:
            gen_abort.set()
        self.close_connection = True


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--port", type=int, default=8392)
    parser.add_argument("--api-key", required=True)
    parser.add_argument("--ctx-size", type=int, default=4096)
    parser.add_argument("--trust-remote-code", action="store_true")
    args = parser.parse_args()

    loader = threading.Thread(
        target=load_model, args=(args.model, args.trust_remote_code), daemon=True
    )
    loader.start()

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.api_key = args.api_key
    server.ctx_size = args.ctx_size
    server.daemon_threads = True
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
