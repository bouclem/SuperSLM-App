const requireApi = (): LmApi => {
  const api = window.lmsuperapp;
  if (!api) throw new Error('Preload bridge unavailable');
  return api;
};

export const getAppInfo = (): Promise<LmAppInfo> => requireApi().getAppInfo();

export const getChangelog = (): Promise<string> => requireApi().getChangelog();

export const getSettings = (): Promise<LmSettings> => requireApi().getSettings();

export const patchSettings = (patch: Partial<LmSettings>): Promise<LmSettings> =>
  requireApi().patchSettings(patch);

export const exportSettings = (): Promise<{ path: string } | null> =>
  requireApi().exportSettings();

export const importSettings = (): Promise<LmSettings | null> =>
  requireApi().importSettings();

export const pickGguf = (): Promise<string[] | null> => requireApi().pickGguf();

export const setFullscreen = (on: boolean): Promise<void> => requireApi().setFullscreen(on);

export const openDevTools = (): Promise<void> => requireApi().openDevTools();

export const listModels = (
  search: string,
  sort: LmModelSort
): Promise<LmModelSummary[]> => requireApi().listModels(search, sort);

export const getModelDetail = (id: string): Promise<LmModelDetail> =>
  requireApi().getModelDetail(id);

export const downloadModel = (
  id: string,
  repo: string,
  file: string
): Promise<LmDownloadInfo | { cancelled: true }> =>
  requireApi().downloadModel(id, repo, file);

export const downloadRepo = (
  id: string,
  files: string[]
): Promise<{ queued: number } | { cancelled: true }> =>
  requireApi().downloadRepo(id, files);

export const pickModelDir = (): Promise<string[] | null> => requireApi().pickModelDir();

export const pauseDownload = (id: string): Promise<LmDownloadInfo | null> =>
  requireApi().pauseDownload(id);

export const resumeDownload = (id: string): Promise<LmDownloadInfo | null> =>
  requireApi().resumeDownload(id);

export const cancelDownload = (id: string): Promise<LmDownloadInfo | null> =>
  requireApi().cancelDownload(id);

export const listDownloads = (): Promise<LmDownloadInfo[]> => requireApi().listDownloads();

export const deleteModel = (path: string): Promise<{ deleted?: boolean; cancelled?: boolean }> =>
  requireApi().deleteModel(path);

export const openExternal = (url: string): Promise<unknown> =>
  requireApi().openExternal(url);

export const onModelProgress = (
  cb: (p: LmDownloadInfo) => void
): (() => void) => requireApi().onModelProgress(cb);

export const getBackendStatus = (): Promise<LmBackendStatus> =>
  requireApi().getBackendStatus();

export const startBackend = (modelPath: string): Promise<LmBackendStatus> =>
  requireApi().startBackend(modelPath);

export const stopBackend = (): Promise<LmBackendStatus> => requireApi().stopBackend();

export const localModels = (): Promise<LmLocalModel[]> => requireApi().localModels();

export const chatsList = (): Promise<LmChatMeta[]> => requireApi().chatsList();

export const chatsSearch = (query: string, date: string): Promise<LmChatSearchResult[]> =>
  requireApi().chatsSearch(query, date);

export const chatsSave = (
  id: string,
  title: string,
  messages: LmStoredMessage[],
  sampling?: LmSampling
): Promise<{ title: string; updated: number; messages: LmStoredMessage[] }> =>
  requireApi().chatsSave(id, title, messages, sampling);

export const chatsLoad = (
  id: string
): Promise<{
  title: string;
  updated: number;
  messages: LmStoredMessage[];
  sampling?: LmSampling;
  pinned?: boolean;
  collectionId?: string;
}> => requireApi().chatsLoad(id);

export const chatsRename = (id: string, title: string): Promise<{ id: string; title: string }> =>
  requireApi().chatsRename(id, title);

export const chatsUpdateMeta = (
  id: string,
  patch: { pinned?: boolean; collectionId?: string }
): Promise<LmChatMeta> => requireApi().chatsUpdateMeta(id, patch);

export const chatsDelete = (id: string): Promise<void> => requireApi().chatsDelete(id);

export const chatsExport = (
  title: string,
  messages: LmStoredMessage[]
): Promise<{ path: string } | null> => requireApi().chatsExport(title, messages);

export const chatSend = (
  messages: LmChatMessage[],
  stream: boolean,
  sampling?: LmSampling
): Promise<LmChatResult> => requireApi().chatSend(messages, stream, sampling);

export const chatStop = (): Promise<void> => requireApi().chatStop();

export const onChatChunk = (cb: (chunk: LmChatChunk) => void): (() => void) =>
  requireApi().onChatChunk(cb);

export const compareRun = (
  leftMessages: LmChatMessage[],
  rightMessages: LmChatMessage[],
  left: LmCompareLaneConfig,
  right: LmCompareLaneConfig,
  stream: boolean,
  sampling?: LmSampling
): Promise<LmCompareRunResult> =>
  requireApi().compareRun(leftMessages, rightMessages, left, right, stream, sampling);

export const compareList = (): Promise<LmCompareMeta[]> => requireApi().compareList();

export const compareSave = (
  id: string,
  title: string,
  left: LmCompareLaneConfig,
  right: LmCompareLaneConfig,
  turns: LmCompareTurn[]
): Promise<LmCompareData> => requireApi().compareSave(id, title, left, right, turns);

export const compareLoad = (id: string): Promise<LmCompareData> => requireApi().compareLoad(id);

export const compareRename = (id: string, title: string): Promise<{ id: string; title: string }> =>
  requireApi().compareRename(id, title);

export const compareDelete = (id: string): Promise<void> => requireApi().compareDelete(id);

export const onCompareChunk = (cb: (chunk: LmCompareChunk) => void): (() => void) =>
  requireApi().onCompareChunk(cb);

export const installBackend = (): Promise<{ path: string; tag?: string }> =>
  requireApi().installBackend();

export const backendLatest = (): Promise<{ tag: string }> => requireApi().backendLatest();

export const onBackendProgress = (
  cb: (p: LmInstallProgress) => void
): (() => void) => requireApi().onBackendProgress(cb);

export const updateCheck = (): Promise<LmUpdateState> => requireApi().updateCheck();

export const updateState = (): Promise<LmUpdateState> => requireApi().updateState();

export const updateInstall = (): Promise<void> => requireApi().updateInstall();

export const updateSkip = (version: string): Promise<void> => requireApi().updateSkip(version);

export const onUpdateState = (cb: (s: LmUpdateState) => void): (() => void) =>
  requireApi().onUpdateState(cb);

export const setZoom = (factor: number): void => requireApi().setZoom(factor);
