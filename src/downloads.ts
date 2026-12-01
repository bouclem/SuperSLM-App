import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';

export type DownloadState =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface DownloadInfo {
  id: string;
  modelId: string;
  repo: string;
  file: string;
  state: DownloadState;
  received: number;
  total: number;
  path?: string;
  error?: string;
  verified?: boolean;
}

interface Task {
  id: string;
  modelId: string;
  repo: string;
  file: string;
  state: DownloadState;
  received: number;
  total: number;
  dest: string;
  part: string;
  url: string;
  sha256: string | null;
  abort: AbortController | null;
  error?: string;
  verified?: boolean;
}

const PROGRESS_STEP = 1024 * 1024;

const tasks = new Map<string, Task>();
const listeners: ((info: DownloadInfo) => void)[] = [];
const hashCache = new Map<string, Promise<Map<string, string>>>();

export const onDownloadEvent = (cb: (info: DownloadInfo) => void): void => {
  listeners.push(cb);
};

const snapshot = (t: Task): DownloadInfo => {
  const info: DownloadInfo = {
    id: t.id,
    modelId: t.modelId,
    repo: t.repo,
    file: t.file,
    state: t.state,
    received: t.received,
    total: t.total
  };
  if (t.state === 'done') info.path = t.dest;
  if (t.error) info.error = t.error;
  if (t.state === 'done' || t.state === 'verifying') info.verified = t.verified === true;
  return info;
};

const emit = (t: Task): void => {
  const info = snapshot(t);
  for (const cb of listeners) cb(info);
};

export const listDownloads = (): DownloadInfo[] => [...tasks.values()].map(snapshot);

// hugging face exposes the LFS sha256 per file when the model is queried with
// blobs — cached per repo so multi-file downloads only pay one extra request
const fetchHashes = (repo: string): Promise<Map<string, string>> => {
  let cached = hashCache.get(repo);
  if (!cached) {
    cached = (async () => {
      const res = await fetch(`https://huggingface.co/api/models/${repo}?blobs=true`);
      const map = new Map<string, string>();
      if (res.ok) {
        const data = (await res.json()) as {
          siblings?: { rfilename: string; lfs?: { oid?: string } }[];
        };
        for (const s of data.siblings ?? []) {
          if (typeof s.lfs?.oid === 'string') map.set(s.rfilename, s.lfs.oid);
        }
      }
      return map;
    })();
    hashCache.set(repo, cached);
  }
  return cached;
};

const sha256File = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk: Buffer) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });

const partSize = async (part: string): Promise<number> => {
  try {
    return (await stat(part)).size;
  } catch {
    return 0;
  }
};

// pause/cancel mutate t.state from outside run() — read it through a function
// so TypeScript doesn't treat the state as frozen at 'downloading'
const stateOf = (t: Task): DownloadState => t.state;

//TODO(downloads): resume .part files left behind by an app restart (they are
//valid partial data — scan the models dir on boot and offer to continue)

// one active download at a time — everything else waits in the queue
const pump = (): void => {
  if ([...tasks.values()].some((t) => t.state === 'downloading' || t.state === 'verifying')) {
    return;
  }
  const next = [...tasks.values()].find((t) => t.state === 'queued');
  if (next) void run(next);
};

const run = async (t: Task): Promise<void> => {
  t.state = 'downloading';
  t.error = undefined;
  emit(t);

  const offset = await partSize(t.part);
  const ctrl = new AbortController();
  t.abort = ctrl;

  try {
    const headers = offset > 0 ? { Range: `bytes=${offset}-` } : {};
    const res = await fetch(t.url, { headers, signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error(`Download failed: ${res.status}`);

    // a server ignoring the Range header answers 200 — restart from scratch
    const append = offset > 0 && res.status === 206;
    // x-linked-size is the FULL file size even on a 206 — content-length is
    // only the remaining bytes, so prefer the linked size when present
    const linked = Number(res.headers.get('x-linked-size') ?? 0);
    const length = Number(res.headers.get('content-length') ?? 0);
    t.total = linked > 0 ? linked : append ? offset + length : length;
    t.received = append ? offset : 0;

    let lastSent = t.received;
    const counter = new PassThrough();
    counter.on('data', (chunk: Buffer) => {
      t.received += chunk.length;
      if (t.received - lastSent >= PROGRESS_STEP) {
        lastSent = t.received;
        emit(t);
      }
    });

    await pipeline(
      Readable.fromWeb(res.body as unknown as ReadableStream),
      counter,
      createWriteStream(t.part, { flags: append ? 'a' : 'w' })
    );
  } catch (err) {
    t.abort = null;
    if (stateOf(t) === 'paused' || stateOf(t) === 'cancelled') return; // user-controlled stop
    t.state = 'failed';
    t.error = String(err);
    emit(t);
    pump();
    return;
  }
  t.abort = null;

  // paused/cancelled exactly at the end — don't verify a partial file
  if (stateOf(t) !== 'downloading') {
    pump();
    return;
  }

  t.state = 'verifying';
  emit(t);
  try {
    const expected = t.sha256;
    if (expected) {
      const actual = await sha256File(t.part);
      if (actual !== expected) {
        await rm(t.part, { force: true });
        throw new Error('sha256 mismatch — file deleted');
      }
      t.verified = true;
    }
    await rename(t.part, t.dest);
    t.state = 'done';
    emit(t);
  } catch (err) {
    t.state = 'failed';
    t.error = String(err);
    emit(t);
  }
  pump();
};

export const enqueueDownload = async (
  modelId: string,
  repo: string,
  file: string
): Promise<DownloadInfo> => {
  const id = `${repo}:${file}`;
  const existing = tasks.get(id);
  if (existing && ['queued', 'downloading', 'paused', 'verifying'].includes(existing.state)) {
    return snapshot(existing);
  }

  const destDir = path.join(homedir(), '.lmsuperapp', 'models', modelId);
  await mkdir(destDir, { recursive: true });
  const dest = path.join(destDir, path.basename(file));

  const hashes = await fetchHashes(repo).catch(() => new Map<string, string>());

  const task: Task = {
    id,
    modelId,
    repo,
    file,
    state: 'queued',
    received: 0,
    total: 0,
    dest,
    part: `${dest}.part`,
    url: `https://huggingface.co/${repo}/resolve/main/${file}`,
    sha256: hashes.get(file) ?? null,
    abort: null,
    verified: false
  };
  tasks.set(id, task);
  emit(task);
  pump();
  return snapshot(task);
};

export const pauseDownload = (id: string): DownloadInfo | null => {
  const t = tasks.get(id);
  if (!t || t.state !== 'downloading') return t ? snapshot(t) : null;
  t.state = 'paused';
  t.abort?.abort();
  t.abort = null;
  emit(t);
  pump();
  return snapshot(t);
};

export const resumeDownload = (id: string): DownloadInfo | null => {
  const t = tasks.get(id);
  if (!t || t.state !== 'paused') return t ? snapshot(t) : null;
  t.state = 'queued';
  emit(t);
  pump();
  return snapshot(t);
};

export const cancelDownload = (id: string): DownloadInfo | null => {
  const t = tasks.get(id);
  // verifying can't be aborted mid-hash — it resolves to done/failed in a moment
  if (!t || !['queued', 'downloading', 'paused'].includes(t.state)) {
    return t ? snapshot(t) : null;
  }
  t.state = 'cancelled';
  t.abort?.abort();
  t.abort = null;
  void rm(t.part, { force: true }).catch(() => {});
  emit(t);
  pump();
  return snapshot(t);
};
