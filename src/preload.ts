import { contextBridge, ipcRenderer, webFrame } from 'electron';

contextBridge.exposeInMainWorld('lmsuperapp', {
  getAppInfo: (): Promise<unknown> => ipcRenderer.invoke('app:info'),
  getChangelog: (): Promise<unknown> => ipcRenderer.invoke('app:changelog'),
  getSettings: (): Promise<unknown> => ipcRenderer.invoke('settings:get'),
  patchSettings: (patch: unknown): Promise<unknown> =>
    ipcRenderer.invoke('settings:patch', patch),
  exportSettings: (): Promise<unknown> => ipcRenderer.invoke('settings:export'),
  importSettings: (): Promise<unknown> => ipcRenderer.invoke('settings:import'),
  pickGguf: (): Promise<unknown> => ipcRenderer.invoke('dialog:pickGguf'),
  setFullscreen: (on: boolean): Promise<unknown> =>
    ipcRenderer.invoke('window:fullscreen', on),
  openDevTools: (): Promise<unknown> => ipcRenderer.invoke('window:devtools'),
  listModels: (search: string, sort: string): Promise<unknown> =>
    ipcRenderer.invoke('models:list', search, sort),
  getModelDetail: (id: string): Promise<unknown> => ipcRenderer.invoke('models:detail', id),
  downloadModel: (id: string, repo: string, file: string): Promise<unknown> =>
    ipcRenderer.invoke('models:download', id, repo, file),
  downloadRepo: (id: string, files: string[]): Promise<unknown> =>
    ipcRenderer.invoke('models:downloadRepo', id, files),
  pickModelDir: (): Promise<unknown> => ipcRenderer.invoke('dialog:pickModelDir'),
  pauseDownload: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('models:downloadPause', id),
  resumeDownload: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('models:downloadResume', id),
  cancelDownload: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('models:downloadCancel', id),
  listDownloads: (): Promise<unknown> => ipcRenderer.invoke('models:downloadList'),
  deleteModel: (path: string): Promise<unknown> => ipcRenderer.invoke('models:delete', path),
  openExternal: (url: string): Promise<unknown> =>
    ipcRenderer.invoke('app:openExternal', url),
  onModelProgress: (cb: (p: unknown) => void) => {
    const listener = (_event: unknown, payload: unknown): void => cb(payload);
    ipcRenderer.on('models:progress', listener);
    return () => ipcRenderer.removeListener('models:progress', listener);
  },
  localModels: (): Promise<unknown> => ipcRenderer.invoke('models:local'),
  chatsList: (): Promise<unknown> => ipcRenderer.invoke('chats:list'),
  chatsSearch: (query: string, date: string): Promise<unknown> =>
    ipcRenderer.invoke('chats:search', query, date),
  chatsSave: (id: string, title: string, messages: unknown, sampling: unknown): Promise<unknown> =>
    ipcRenderer.invoke('chats:save', id, title, messages, sampling),
  chatsLoad: (id: string): Promise<unknown> => ipcRenderer.invoke('chats:load', id),
  chatsRename: (id: string, title: string): Promise<unknown> =>
    ipcRenderer.invoke('chats:rename', id, title),
  chatsUpdateMeta: (id: string, patch: unknown): Promise<unknown> =>
    ipcRenderer.invoke('chats:updateMeta', id, patch),
  chatsDelete: (id: string): Promise<unknown> => ipcRenderer.invoke('chats:delete', id),
  chatsExport: (title: string, messages: unknown): Promise<unknown> =>
    ipcRenderer.invoke('chats:export', title, messages),
  getBackendStatus: (): Promise<unknown> => ipcRenderer.invoke('backend:status'),
  startBackend: (modelPath: string): Promise<unknown> =>
    ipcRenderer.invoke('backend:start', modelPath),
  stopBackend: (): Promise<unknown> => ipcRenderer.invoke('backend:stop'),
  chatSend: (messages: unknown, stream: boolean, sampling: unknown): Promise<unknown> =>
    ipcRenderer.invoke('backend:chat', messages, stream, sampling),
  chatStop: (): Promise<unknown> => ipcRenderer.invoke('backend:chatStop'),
  onChatChunk: (cb: (chunk: unknown) => void) => {
    const listener = (_event: unknown, chunk: unknown): void => cb(chunk);
    ipcRenderer.on('chat:chunk', listener);
    return () => ipcRenderer.removeListener('chat:chunk', listener);
  },
  compareRun: (
    leftMessages: unknown,
    rightMessages: unknown,
    left: unknown,
    right: unknown,
    stream: boolean,
    sampling: unknown
  ): Promise<unknown> =>
    ipcRenderer.invoke('compare:run', leftMessages, rightMessages, left, right, stream, sampling),
  compareList: (): Promise<unknown> => ipcRenderer.invoke('compare:list'),
  compareSave: (
    id: string,
    title: string,
    left: unknown,
    right: unknown,
    turns: unknown
  ): Promise<unknown> => ipcRenderer.invoke('compare:save', id, title, left, right, turns),
  compareLoad: (id: string): Promise<unknown> => ipcRenderer.invoke('compare:load', id),
  compareRename: (id: string, title: string): Promise<unknown> =>
    ipcRenderer.invoke('compare:rename', id, title),
  compareDelete: (id: string): Promise<unknown> => ipcRenderer.invoke('compare:delete', id),
  onCompareChunk: (cb: (chunk: unknown) => void) => {
    const listener = (_event: unknown, chunk: unknown): void => cb(chunk);
    ipcRenderer.on('compare:chunk', listener);
    return () => ipcRenderer.removeListener('compare:chunk', listener);
  },
  installBackend: (): Promise<unknown> => ipcRenderer.invoke('backend:install'),
  backendLatest: (): Promise<unknown> => ipcRenderer.invoke('backend:latest'),
  onBackendProgress: (cb: (p: unknown) => void) => {
    const listener = (_event: unknown, payload: unknown): void => cb(payload);
    ipcRenderer.on('backend:progress', listener);
    return () => ipcRenderer.removeListener('backend:progress', listener);
  },
  updateCheck: (): Promise<unknown> => ipcRenderer.invoke('update:check'),
  updateState: (): Promise<unknown> => ipcRenderer.invoke('update:state'),
  updateInstall: (): Promise<unknown> => ipcRenderer.invoke('update:install'),
  updateSkip: (version: string): Promise<unknown> => ipcRenderer.invoke('update:skip', version),
  onUpdateState: (cb: (s: unknown) => void) => {
    const listener = (_event: unknown, payload: unknown): void => cb(payload);
    ipcRenderer.on('update:state', listener);
    return () => ipcRenderer.removeListener('update:state', listener);
  },
  setZoom: (factor: number): void => webFrame.setZoomFactor(factor)
});
