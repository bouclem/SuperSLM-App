type LmTheme = 'dark' | 'light' | 'midnight' | 'sand' | 'forest';

type LmBackendBuild = 'cpu' | 'vulkan' | 'cuda-12.4' | 'cuda-13.4';

interface LmSettings {
  theme: LmTheme;
  fullscreen: boolean;
  debug: boolean;
  devtools: boolean;
  modelFile: string;
  localFiles: string[];
  confirmDownload: boolean;
  fontScale: number;
  idleStopMinutes: number;
  backendBuild: LmBackendBuild;
  streamReplies: boolean;
  showThinking: boolean;
  thinkingMarkdown: boolean;
  modelThinking: boolean;
  webSearch: boolean;
  notifyOnReply: boolean;
  contextMessages: number;
  confirmOnClose: boolean;
  defaultModelSort: LmModelSort;
  backendPort: number;
  ctxSize: number;
  gpuLayers: number;
  threads: number;
  allowRemoteCode: boolean;
  dateAwareness: boolean;
  updateChannel: LmUpdateChannel;
  skippedUpdate: string;
  chatProfiles: LmChatProfile[];
}

type LmUpdateChannel = 'stable' | 'nightly';

interface LmUpdateState {
  status: 'dev' | 'idle' | 'checking' | 'downloading' | 'downloaded' | 'uptodate' | 'error';
  version?: string;
  percent?: number;
  error?: string;
  skipped?: boolean;
}

interface LmSampling {
  temperature: number;
  topP: number;
  topK: number;
  systemPrompt: string;
}

interface LmChatProfile extends LmSampling {
  id: string;
  name: string;
}

interface LmAppInfo {
  appVersion: string;
  platform: string;
  versions: Record<string, string>;
}

type LmModelSort = 'likes' | 'downloads';

interface LmModelSummary {
  id: string;
  downloads: number;
  likes: number;
  pipeline: string;
  updated: string;
}

interface LmModelFile {
  repo: string;
  name: string;
  size: number | null;
}

interface LmSafetensorsInfo {
  files: { name: string; size: number | null }[];
  totalSize: number | null;
  needsRemoteCode: boolean;
}

interface LmModelDetail {
  id: string;
  author: string;
  pipeline: string;
  library: string;
  downloads: number;
  likes: number;
  updated: string;
  tags: string[];
  readme: string | null;
  readmeTruncated: boolean;
  files: LmModelFile[];
  safetensors: LmSafetensorsInfo | null;
}

type LmDownloadState =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'done'
  | 'failed'
  | 'cancelled';

interface LmDownloadInfo {
  id: string;
  modelId: string;
  repo: string;
  file: string;
  state: LmDownloadState;
  received: number;
  total: number;
  path?: string;
  error?: string;
  verified?: boolean;
}

interface LmPyBackendStatus {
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

interface LmBackendStatus {
  binary: string | null;
  version: string | null;
  running: boolean;
  ready: boolean;
  port: number;
  model: string;
  lastError: string | null;
  engine: 'llamacpp' | 'python' | null;
  python: LmPyBackendStatus;
}

interface LmStoredMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  versions?: string[];
  thinking?: (string | null)[];
  vi?: number;
  ts?: number;
  stats?: { tps?: number; approx?: boolean }[];
}

interface LmChatMeta {
  id: string;
  title: string;
  updated: number;
}

interface LmChatSearchResult extends LmChatMeta {
  snippet: string;
  matches: number;
}

interface LmLocalModel {
  name: string;
  path: string;
  size: number;
  kind: 'gguf' | 'safetensors';
  mtime: number;
}

interface LmChatMessage {
  role: string;
  content: string;
  ts?: number;
}

interface LmInstallProgress {
  stage: 'fetch' | 'download' | 'verify' | 'extract' | 'done';
  received: number;
  total: number;
}

interface LmChatChunk {
  kind: 'content' | 'thinking';
  text: string;
}

interface LmChatResult {
  content: string;
  thinking?: string;
  tokPerSec?: number;
  approx?: boolean;
  stopped?: boolean;
  contextTokens?: number;
  contextApprox?: boolean;
}

interface LmApi {
  getAppInfo: () => Promise<LmAppInfo>;
  getChangelog: () => Promise<string>;
  getSettings: () => Promise<LmSettings>;
  patchSettings: (patch: Partial<LmSettings>) => Promise<LmSettings>;
  exportSettings: () => Promise<{ path: string } | null>;
  importSettings: () => Promise<LmSettings | null>;
  pickGguf: () => Promise<string[] | null>;
  setFullscreen: (on: boolean) => Promise<void>;
  openDevTools: () => Promise<void>;
  listModels: (search: string, sort: LmModelSort) => Promise<LmModelSummary[]>;
  getModelDetail: (id: string) => Promise<LmModelDetail>;
  downloadModel: (
    id: string,
    repo: string,
    file: string
  ) => Promise<LmDownloadInfo | { cancelled: true }>;
  downloadRepo: (
    id: string,
    files: string[]
  ) => Promise<{ queued: number } | { cancelled: true }>;
  pickModelDir: () => Promise<string[] | null>;
  pauseDownload: (id: string) => Promise<LmDownloadInfo | null>;
  resumeDownload: (id: string) => Promise<LmDownloadInfo | null>;
  cancelDownload: (id: string) => Promise<LmDownloadInfo | null>;
  listDownloads: () => Promise<LmDownloadInfo[]>;
  deleteModel: (path: string) => Promise<{ deleted?: boolean; cancelled?: boolean }>;
  openExternal: (url: string) => Promise<unknown>;
  onModelProgress: (cb: (p: LmDownloadInfo) => void) => () => void;
  getBackendStatus: () => Promise<LmBackendStatus>;
  startBackend: (modelPath: string) => Promise<LmBackendStatus>;
  stopBackend: () => Promise<LmBackendStatus>;
  localModels: () => Promise<LmLocalModel[]>;
  chatsList: () => Promise<LmChatMeta[]>;
  chatsSearch: (query: string, date: string) => Promise<LmChatSearchResult[]>;
  chatsSave: (
    id: string,
    title: string,
    messages: LmStoredMessage[],
    sampling?: LmSampling
  ) => Promise<{ title: string; updated: number; messages: LmStoredMessage[] }>;
  chatsLoad: (
    id: string
  ) => Promise<{
    title: string;
    updated: number;
    messages: LmStoredMessage[];
    sampling?: LmSampling;
  }>;
  chatsRename: (id: string, title: string) => Promise<{ id: string; title: string }>;
  chatsDelete: (id: string) => Promise<void>;
  chatsExport: (
    title: string,
    messages: LmStoredMessage[]
  ) => Promise<{ path: string } | null>;
  chatSend: (
    messages: LmChatMessage[],
    stream: boolean,
    sampling?: LmSampling
  ) => Promise<LmChatResult>;
  chatStop: () => Promise<void>;
  onChatChunk: (cb: (chunk: LmChatChunk) => void) => () => void;
  installBackend: () => Promise<{ path: string; tag?: string }>;
  backendLatest: () => Promise<{ tag: string }>;
  onBackendProgress: (cb: (p: LmInstallProgress) => void) => () => void;
  updateCheck: () => Promise<LmUpdateState>;
  updateState: () => Promise<LmUpdateState>;
  updateInstall: () => Promise<void>;
  updateSkip: (version: string) => Promise<void>;
  onUpdateState: (cb: (s: LmUpdateState) => void) => () => void;
  setZoom: (factor: number) => void;
}

interface Window {
  lmsuperapp?: LmApi;
}
