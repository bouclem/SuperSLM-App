import type { ChildProcess } from 'node:child_process';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { OaiClient } from './oai';
import type { ChatChunk, ChatMessage, SamplingParams } from './oai';

// lifecycle for the safetensors python backend (src/backend/server.py) —
// mirrors llamacpp.ts so main.ts can route by model type without caring
// which engine is underneath

const PORT = 8392;
const API_KEY = randomBytes(24).toString('hex');
const AUTH = { Authorization: `Bearer ${API_KEY}` };
// python model loads are slower than llama.cpp's mmap — first load can mean
// reading several GB of safetensors into memory/VRAM
const READY_TIMEOUT_MS = 300000;
const IDLE_CHECK_MS = 30000;
const KILL_TIMEOUT_MS = 3000;

export interface PyBackendStatus {
  python: string | null;
  depsOk: boolean;
  depsPending: boolean;
  missingDeps: string[];
  running: boolean;
  ready: boolean;
  port: number;
  model: string;
  lastError: string | null;
}

export interface PyLaunchParams {
  ctxSize: number;
  trustRemoteCode: boolean;
}

let proc: ChildProcess | null = null;
let ready = false;
let lastError: string | null = null;
let currentModel = '';
let lastActivity = 0;
let idleMinutes = 0;
let idleTimer: NodeJS.Timeout | null = null;

const base = (): string => `http://127.0.0.1:${PORT}`;

const touch = (): void => {
  lastActivity = Date.now();
};

const client = new OaiClient(API_KEY, base, touch);

const serverScript = (): string => {
  // in a packaged app the backend folder is asar-unpacked — python can't
  // read files from inside the asar archive
  const p = path.join(app.getAppPath(), 'src', 'backend', 'server.py');
  return p.replace('app.asar', 'app.asar.unpacked');
};

// probing python spawns a process, so the result is memoized for the session —
// the probe used to run on EVERY status call, and each spawnSync blocks the
// main-process event loop (100ms+ of frozen UI per click)
let pythonCache: string | null | undefined;

export const findPython = (): string | null => {
  if (pythonCache !== undefined) return pythonCache;
  pythonCache = null;
  for (const exe of process.platform === 'win32' ? ['python'] : ['python3', 'python']) {
    try {
      // one-time synchronous probe per session — presence of a binary can
      // only be learned from spawn asynchronously, and memoizing makes the
      // sync cost a single occurrence instead of per-status-call
      if (!spawnSync(exe, ['--version'], { stdio: 'ignore' }).error) {
        pythonCache = exe;
        break;
      }
    } catch {
      // not on PATH
    }
  }
  return pythonCache;
};

// importing torch takes seconds — never probe synchronously. the check runs
// in a detached child process in the background; status reads only the cache
const DEPS_CACHE_MS = 300000;
let depsCache: { at: number; ok: boolean; missing: string[] } | null = null;
let depsProbe: Promise<{ ok: boolean; missing: string[] }> | null = null;

const probeModule = (python: string, code: string): Promise<boolean> =>
  new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean): void => {
      if (!settled) {
        settled = true;
        resolve(ok);
      }
    };
    const child = spawn(python, ['-c', code], { stdio: 'ignore' });
    const timer = setTimeout(() => {
      child.kill();
      done(false);
    }, 30000);
    timer.unref();
    child.on('error', () => {
      clearTimeout(timer);
      done(false);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      done(code === 0);
    });
  });

const probeDeps = async (): Promise<{ ok: boolean; missing: string[] }> => {
  const python = findPython();
  if (!python) return { ok: false, missing: [] };
  if (await probeModule(python, 'import torch, transformers, safetensors')) {
    return { ok: true, missing: [] };
  }
  // figure out which one is missing for a useful error message
  const missing: string[] = [];
  for (const mod of ['torch', 'transformers', 'safetensors']) {
    if (!(await probeModule(python, `import ${mod}`))) missing.push(mod);
  }
  if (!missing.length) missing.push('torch/transformers/safetensors');
  return { ok: false, missing };
};

// async refresh, deduped — safe to fire and forget from anywhere
export const refreshDeps = (): Promise<{ ok: boolean; missing: string[] }> => {
  if (!depsProbe) {
    depsProbe = probeDeps()
      .then((res) => {
        depsCache = { at: Date.now(), ...res };
        return res;
      })
      .finally(() => {
        depsProbe = null;
      });
  }
  return depsProbe;
};

// synchronous snapshot for status reads — stale or missing cache triggers a
// background refresh but never blocks the caller
export const checkDeps = (): { ok: boolean; missing: string[]; pending: boolean } => {
  if (depsCache && Date.now() - depsCache.at < DEPS_CACHE_MS) {
    return { ok: depsCache.ok, missing: depsCache.missing, pending: false };
  }
  void refreshDeps();
  return depsCache
    ? { ok: depsCache.ok, missing: depsCache.missing, pending: false }
    : { ok: false, missing: [], pending: true };
};

// awaited by backend start, which needs the truth before launching
export const ensureDeps = (): Promise<{ ok: boolean; missing: string[] }> => {
  if (depsCache && Date.now() - depsCache.at < DEPS_CACHE_MS) {
    return Promise.resolve({ ok: depsCache.ok, missing: depsCache.missing });
  }
  return refreshDeps();
};

export const getPyStatus = (): PyBackendStatus => {
  const deps = checkDeps();
  return {
    python: findPython(),
    depsOk: deps.ok,
    depsPending: deps.pending,
    missingDeps: deps.missing,
    running: proc !== null,
    ready,
    port: PORT,
    model: currentModel,
    lastError
  };
};

export const setPyIdleMinutes = (minutes: number): void => {
  idleMinutes = minutes;
  if (idleTimer) clearInterval(idleTimer);
  idleTimer = null;
  if (minutes > 0) {
    idleTimer = setInterval(() => {
      if (proc && Date.now() - lastActivity > idleMinutes * 60000) void stopPyBackend();
    }, IDLE_CHECK_MS);
  }
};

export const startPyBackend = async (modelPath: string, params: PyLaunchParams): Promise<PyBackendStatus> => {
  if (proc) return getPyStatus();
  const python = findPython();
  if (!python) {
    lastError = 'python not found on PATH — install Python 3.10+ to run safetensors models';
    throw new Error(lastError);
  }
  if (!modelPath) throw new Error('NO_MODEL: pick a model first');
  if (!existsSync(modelPath) || !statSync(modelPath).isDirectory()) {
    throw new Error(`Model folder not found: ${modelPath}`);
  }
  const script = serverScript();
  if (!existsSync(script)) throw new Error(`Backend script missing: ${script}`);

  const deps = await ensureDeps();
  if (!deps.ok) {
    lastError = `missing python packages: ${deps.missing.join(', ')} — run: pip install torch transformers safetensors`;
    throw new Error(lastError);
  }

  lastError = null;
  ready = false;
  currentModel = modelPath;
  const args = [
    script,
    '--model',
    modelPath,
    '--port',
    String(PORT),
    '--api-key',
    API_KEY,
    '--ctx-size',
    String(params.ctxSize)
  ];
  if (params.trustRemoteCode) args.push('--trust-remote-code');
  const child = spawn(python, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  proc = child;
  touch();
  child.stderr?.on('data', (d: Buffer) => {
    lastError = d.toString().trim().slice(-300);
  });
  child.stdout?.on('data', () => {});
  child.on('error', (err) => {
    lastError = err.message;
    proc = null;
  });
  child.on('exit', () => {
    proc = null;
    ready = false;
  });
  return getPyStatus();
};

export const waitPyReady = async (): Promise<void> => {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!proc) throw new Error(`Backend stopped${lastError ? `: ${lastError}` : ''}`);
    try {
      const res = await fetch(`${base()}/health`, { headers: AUTH });
      if (res.ok) {
        ready = true;
        touch();
        return;
      }
      // the server reports load failures through /health — surface them
      // immediately instead of waiting out the timeout
      const body = (await res.json().catch(() => null)) as {
        status?: string;
        error?: string;
      } | null;
      if (body?.status === 'error') {
        throw new Error(`Model load failed: ${body.error ?? 'unknown error'}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Model load failed')) throw err;
      // still starting
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Backend start timed out — the model may be too large');
};

export const abortPyChat = (): void => client.abortChat();

export const pyChatCompletion = async (
  messages: ChatMessage[],
  onChunk?: (chunk: ChatChunk) => void,
  sampling?: SamplingParams,
  thinkingEnabled = true
): Promise<{ content: string; thinking?: string; tokens?: number; promptTokens?: number; stopped?: boolean }> => {
  if (!proc) throw new Error('BACKEND_DOWN: backend is not running');
  return client.chatCompletion(messages, onChunk, sampling, thinkingEnabled);
};

export const stopPyBackend = async (): Promise<PyBackendStatus> => {
  const p = proc;
  proc = null;
  ready = false;
  if (!p || p.exitCode !== null || p.signalCode !== null) return getPyStatus();
  p.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      p.kill('SIGKILL');
      resolve();
    }, KILL_TIMEOUT_MS);
    p.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  return getPyStatus();
};
