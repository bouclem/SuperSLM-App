import type { ChildProcess } from 'node:child_process';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { OaiClient, splitThinking } from './oai';
import type { ChatChunk, ChatMessage, SamplingParams } from './oai';

const BIN = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';

// random per app run — without it any local process (or a website hitting
// 127.0.0.1) could drive the backend: read chats, burn GPU, feed it models
const API_KEY = randomBytes(24).toString('hex');
const AUTH = { Authorization: `Bearer ${API_KEY}` };
const READY_TIMEOUT_MS = 120000;
const IDLE_CHECK_MS = 30000;
const KILL_TIMEOUT_MS = 3000;

export type { ChatChunk, ChatMessage, SamplingParams };
export { splitThinking };

export interface LaunchParams {
  port: number;
  ctxSize: number;
  gpuLayers: number; // -1 = let llama.cpp decide
  threads: number; // 0 = auto
}

export interface BackendStatus {
  binary: string | null;
  version: string | null;
  running: boolean;
  ready: boolean;
  port: number;
  model: string;
  lastError: string | null;
}

let proc: ChildProcess | null = null;
let ready = false;
let lastError: string | null = null;
let currentModel = '';
let lastActivity = 0;
let idleMinutes = 0;
let idleTimer: NodeJS.Timeout | null = null;
let launch: LaunchParams = { port: 8391, ctxSize: 4096, gpuLayers: -1, threads: 0 };
let activePort = launch.port;

const base = (): string => `http://127.0.0.1:${activePort}`;

const touch = (): void => {
  lastActivity = Date.now();
};

const client = new OaiClient(API_KEY, base, touch);

export const setLaunchParams = (params: LaunchParams): void => {
  launch = { ...params };
};

const searchBin = (dir: string, depth: number): string | null => {
  if (depth < 0) return null;
  try {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = statSync(full);
      if (entry === BIN && st.isFile()) return full;
      if (st.isDirectory()) {
        const found = searchBin(full, depth - 1);
        if (found) return found;
      }
    }
  } catch {
    // unreadable dir
  }
  return null;
};

// memoized for the session — searchBin walks the fs synchronously and the
// PATH probe spawnSyncs, both of which block the main-process event loop;
// they used to run on every status call. invalidated after a fresh install
let binCache: string | null | undefined;

const findBinary = (): string | null => {
  if (binCache !== undefined) return binCache;
  binCache = searchBin(path.join(homedir(), '.lmsuperapp', 'bin'), 3);
  if (binCache) return binCache;
  try {
    if (!spawnSync(BIN, ['--version'], { stdio: 'ignore' }).error) binCache = BIN;
  } catch {
    // not on PATH
  }
  return binCache;
};

export const refreshBinaryCache = (): void => {
  binCache = undefined;
  versionCache = null;
};

let versionCache: { bin: string; mtime: number; version: string | null } | null = null;

// llama.cpp has printed both "version: 8249 (hash)" and
// "version: 1.1.1-dev (build 8249, commit hash)"; release tags use the build number
const binaryBuildTag = (text: string): string | null => {
  const build = text.match(/^version:[^\n(]*\(build\s+(\d+)/im);
  if (build) return `b${build[1]}`;
  const legacy = text.match(/^version:\s*(\d+)\s*(?:\(|\r?$)/im);
  return legacy ? `b${legacy[1]}` : null;
};

const binaryVersion = (bin: string): string | null => {
  let mtime = 0;
  try {
    mtime = statSync(bin).mtimeMs;
  } catch {
    // bare 'llama-server' resolved from PATH — keep mtime 0
  }
  if (versionCache?.bin === bin && versionCache.mtime === mtime) {
    return versionCache.version;
  }
  let version: string | null = null;
  try {
    const out = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    const text = `${out.stdout ?? ''}\n${out.stderr ?? ''}`;
    version = binaryBuildTag(text);
  } catch {
    // binary won't run
  }
  versionCache = { bin, mtime, version };
  return version;
};

export const getBackendStatus = (): BackendStatus => {
  const binary = findBinary();
  return {
    binary,
    version: binary ? binaryVersion(binary) : null,
    running: proc !== null,
    ready,
    port: proc ? activePort : launch.port,
    model: currentModel,
    lastError
  };
};

export const setIdleMinutes = (minutes: number): void => {
  idleMinutes = minutes;
  if (idleTimer) clearInterval(idleTimer);
  idleTimer = null;
  if (minutes > 0) {
    idleTimer = setInterval(() => {
      if (proc && Date.now() - lastActivity > idleMinutes * 60000) void stopBackend();
    }, IDLE_CHECK_MS);
  }
};

export const startBackend = (modelPath: string): BackendStatus => {
  if (proc) return getBackendStatus();
  const bin = findBinary();
  if (!bin) {
    lastError = 'llama-server not found — install it from Settings > Backend';
    throw new Error(lastError);
  }
  if (!modelPath) throw new Error('NO_MODEL: pick a model first');
  if (!existsSync(modelPath)) throw new Error(`Model file not found: ${modelPath}`);

  lastError = null;
  ready = false;
  currentModel = modelPath;
  const args = [
    '--model',
    modelPath,
    '--port',
    String(launch.port),
    '--ctx-size',
    String(launch.ctxSize)
  ];
  if (launch.gpuLayers >= 0) args.push('--n-gpu-layers', String(launch.gpuLayers));
  if (launch.threads > 0) args.push('--threads', String(launch.threads));
  args.push('--api-key', API_KEY);
  const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  proc = child;
  activePort = launch.port;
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
  return getBackendStatus();
};

export const waitReady = async (): Promise<void> => {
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
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Backend start timed out — the model may be too large');
};

export const abortChat = (): void => client.abortChat();

export const chatCompletion = async (
  messages: ChatMessage[],
  onChunk?: (chunk: ChatChunk) => void,
  sampling?: SamplingParams,
  thinkingEnabled = true
): Promise<{ content: string; thinking?: string; tokens?: number; promptTokens?: number; stopped?: boolean }> => {
  if (!proc) throw new Error('BACKEND_DOWN: backend is not running');
  return client.chatCompletion(messages, onChunk, sampling, thinkingEnabled);
};

export const stopBackend = async (): Promise<BackendStatus> => {
  const p = proc;
  proc = null;
  ready = false;
  if (!p || p.exitCode !== null || p.signalCode !== null) return getBackendStatus();
  p.kill(); // SIGTERM first — llama-server shuts down cleanly on POSIX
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
  return getBackendStatus();
};
