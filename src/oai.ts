// shared OpenAI-compatible chat client — llama.cpp's llama-server and the
// python safetensors backend (src/backend/server.py) both speak this exact
// wire format on localhost, so one implementation drives either engine

export interface ChatMessage {
  role: string;
  content: string;
}

export interface SamplingParams {
  temperature?: number;
  topP?: number;
  topK?: number;
  systemPrompt?: string;
}

export interface ChatChunk {
  kind: 'content' | 'thinking';
  text: string;
}

const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';

// longest suffix of text that is a prefix of tag (a tag may split across chunks)
const partialTail = (text: string, tag: string): number => {
  const max = Math.min(text.length, tag.length - 1);
  for (let n = max; n > 0; n -= 1) {
    if (tag.startsWith(text.slice(text.length - n))) return n;
  }
  return 0;
};

// splits a text stream into thinking vs content for servers that leave
// <think>...</think> inside content instead of using reasoning_content
class ThinkSplitter {
  private mode: 'start' | 'think' | 'content' = 'start';
  private buf = '';

  feed(delta: string): ChatChunk[] {
    this.buf += delta;
    const out: ChatChunk[] = [];
    if (this.mode === 'start') {
      const rest = this.buf.trimStart();
      if (!rest || THINK_OPEN.startsWith(rest)) return out; // still undecided
      if (rest.startsWith(THINK_OPEN)) {
        this.mode = 'think';
        this.buf = rest.slice(THINK_OPEN.length);
      } else {
        this.mode = 'content';
      }
    }
    if (this.mode === 'think') {
      const idx = this.buf.indexOf(THINK_CLOSE);
      if (idx === -1) {
        const keep = partialTail(this.buf, THINK_CLOSE);
        const emit = this.buf.slice(0, this.buf.length - keep);
        this.buf = this.buf.slice(this.buf.length - keep);
        if (emit) out.push({ kind: 'thinking', text: emit });
        return out;
      }
      if (idx > 0) out.push({ kind: 'thinking', text: this.buf.slice(0, idx) });
      this.buf = this.buf.slice(idx + THINK_CLOSE.length);
      this.mode = 'content';
    }
    if (this.buf) {
      out.push({ kind: 'content', text: this.buf });
      this.buf = '';
    }
    return out;
  }

  flush(): ChatChunk[] {
    const text = this.mode === 'start' ? this.buf.trimStart() : this.buf;
    this.buf = '';
    if (!text) return [];
    return [{ kind: this.mode === 'think' ? 'thinking' : 'content', text }];
  }
}

class ThinkCloseFilter {
  private buf = '';

  feed(text: string): string {
    this.buf += text;
    let out = '';
    for (;;) {
      const idx = this.buf.indexOf(THINK_CLOSE);
      if (idx === -1) break;
      out += this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + THINK_CLOSE.length);
    }
    const keep = partialTail(this.buf, THINK_CLOSE);
    out += this.buf.slice(0, this.buf.length - keep);
    this.buf = this.buf.slice(this.buf.length - keep);
    return out;
  }

  flush(): string {
    const text = this.buf;
    this.buf = '';
    return text;
  }
}

export const splitThinking = (text: string): { content: string; thinking: string } => {
  const split = new ThinkSplitter();
  const parts = [...split.feed(text), ...split.flush()];
  return {
    content: parts.filter((p) => p.kind === 'content').map((p) => p.text).join(''),
    thinking: parts.filter((p) => p.kind === 'thinking').map((p) => p.text).join('')
  };
};

// one client per backend: getBase resolves the current port lazily because
// launch params can change between runs, touch feeds the idle-shutdown timer
export class OaiClient {
  private chatAborts = new Set<AbortController>();

  constructor(
    private readonly apiKey: string,
    private readonly getBase: () => string,
    private readonly touch: () => void
  ) {}

  abortChat = (): void => {
    for (const ctrl of this.chatAborts) ctrl.abort();
  };

  chatCompletion = async (
    messages: ChatMessage[],
    onChunk?: (chunk: ChatChunk) => void,
    sampling?: SamplingParams,
    thinkingEnabled = true
  ): Promise<{ content: string; thinking?: string; tokens?: number; promptTokens?: number; stopped?: boolean }> => {
    const stream = typeof onChunk === 'function';
    const msgs = sampling?.systemPrompt
      ? [{ role: 'system', content: sampling.systemPrompt }, ...messages]
      : messages;
    const auth = { Authorization: `Bearer ${this.apiKey}` };

    const ctrl = new AbortController();
    this.chatAborts.add(ctrl);
    let content = '';
    let thinking = '';
    let tokens: number | undefined;
    let promptTokens: number | undefined;
    let stopped = false;
    try {
      const res = await fetch(`${this.getBase()}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: 'local',
          messages: msgs,
          stream,
          ...(sampling?.temperature !== undefined ? { temperature: sampling.temperature } : {}),
          ...(sampling?.topP !== undefined ? { top_p: sampling.topP } : {}),
          ...(sampling?.topK !== undefined ? { top_k: sampling.topK } : {}),
          ...(thinkingEnabled
            ? {}
            : {
                reasoning_effort: 'none',
                chat_template_kwargs: { enable_thinking: false }
              }),
          ...(stream ? { stream_options: { include_usage: true } } : {})
        })
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(
          `Backend request failed: ${res.status}${detail ? ` — ${detail.slice(0, 200)}` : ''}`
        );
      }

      if (!stream) {
        const data = (await res.json()) as {
          choices?: { message?: { content?: string; reasoning_content?: string } }[];
          usage?: { completion_tokens?: number; prompt_tokens?: number };
        };
        const message = data.choices?.[0]?.message;
        content = message?.content ?? '';
        thinking = message?.reasoning_content ?? '';
        if (content.includes(THINK_OPEN)) {
          const split = splitThinking(content);
          content = split.content;
          thinking += split.thinking;
        }
        if (!thinkingEnabled) content = content.replaceAll(THINK_CLOSE, '');
        tokens = data.usage?.completion_tokens;
        promptTokens = data.usage?.prompt_tokens;
        this.touch();
        return { content, thinking: thinking || undefined, tokens, promptTokens };
      }

      if (!res.body) throw new Error('Backend stream has no body');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      const split = new ThinkSplitter();
      const closeFilter = thinkingEnabled ? null : new ThinkCloseFilter();
      const emit = (part: ChatChunk): void => {
        const text =
          part.kind === 'content' && closeFilter ? closeFilter.feed(part.text) : part.text;
        if (!text) return;
        if (part.kind === 'thinking') thinking += text;
        else content += text;
        onChunk({ kind: part.kind, text });
      };
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut = buf.indexOf('\n\n');
        while (cut >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          for (const line of block.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const j = JSON.parse(payload) as {
                choices?: { delta?: { content?: string; reasoning_content?: string } }[];
                usage?: { completion_tokens?: number; prompt_tokens?: number };
              };
              const delta = j.choices?.[0]?.delta;
              const parts: ChatChunk[] = [];
              if (delta?.reasoning_content) {
                parts.push({ kind: 'thinking', text: delta.reasoning_content });
              }
              if (delta?.content) {
                parts.push(...split.feed(delta.content));
              }
              for (const part of parts) emit(part);
              if (parts.length) this.touch();
              if (typeof j.usage?.completion_tokens === 'number') {
                tokens = j.usage.completion_tokens;
              }
              if (typeof j.usage?.prompt_tokens === 'number') {
                promptTokens = j.usage.prompt_tokens;
              }
            } catch {
              // partial JSON in a split chunk — skipped, next block completes it
            }
          }
          cut = buf.indexOf('\n\n');
        }
      }
      for (const part of split.flush()) emit(part);
      const closeTail = closeFilter?.flush();
      if (closeTail) {
        content += closeTail;
        onChunk({ kind: 'content', text: closeTail });
      }
    } catch (err) {
      if (!ctrl.signal.aborted) throw err;
      stopped = true;
    } finally {
      this.chatAborts.delete(ctrl);
    }
    this.touch();
    return { content, thinking: thinking || undefined, tokens, promptTokens, stopped };
  };
}
