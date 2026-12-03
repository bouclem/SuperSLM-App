import { app, BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';

export type UpdateChannel = 'stable' | 'nightly';

export interface UpdateState {
  status: 'dev' | 'idle' | 'checking' | 'downloading' | 'downloaded' | 'uptodate' | 'error';
  version?: string;
  percent?: number;
  error?: string;
  skipped?: boolean;
}

let state: UpdateState = { status: 'idle' };
let wired = false;
let skippedVersion = '';

const broadcast = (): void => {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('update:state', state);
  }
};

const setState = (next: UpdateState): void => {
  state = next;
  broadcast();
};

export const getUpdateState = (): UpdateState => state;

export const setUpdateChannel = (channel: UpdateChannel): void => {
  autoUpdater.channel = channel === 'nightly' ? 'nightly' : 'latest';
  autoUpdater.allowPrerelease = channel === 'nightly';
};

export const skipUpdate = (version: string): void => {
  skippedVersion = version;
  autoUpdater.autoInstallOnAppQuit = false;
  if (state.status === 'downloaded') setState({ ...state, skipped: true });
};

export const initUpdater = (channel: UpdateChannel, skipped: string): void => {
  if (wired) return;
  wired = true;
  skippedVersion = skipped;

  autoUpdater.autoDownload = true;
  // covers the "just close the app" path — a downloaded update installs on quit
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = console;
  setUpdateChannel(channel);

  autoUpdater.on('checking-for-update', () => setState({ status: 'checking' }));
  autoUpdater.on('update-available', (info) =>
    setState({ status: 'downloading', version: info.version, percent: 0 })
  );
  autoUpdater.on('update-not-available', () => setState({ status: 'uptodate' }));
  autoUpdater.on('download-progress', (p) => {
    // a late progress event must not flap the state back once the download finished
    if (state.status === 'downloaded') return;
    setState({ ...state, status: 'downloading', percent: Math.round(p.percent) });
  });
  autoUpdater.on('update-downloaded', (info) => {
    const skipped = info.version === skippedVersion;
    autoUpdater.autoInstallOnAppQuit = !skipped;
    setState({ status: 'downloaded', version: info.version, skipped });
  });
  autoUpdater.on('error', (err) =>
    setState({ status: 'error', error: err.message ?? String(err) })
  );

  if (!app.isPackaged) {
    setState({ status: 'dev' });
    return;
  }
  // slight delay so the window and backend boot first
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((err: unknown) => {
      console.error('Update check failed:', err);
    });
  }, 5000);
};

export const checkForUpdates = async (): Promise<UpdateState> => {
  if (!app.isPackaged) {
    setState({ status: 'dev' });
    return state;
  }
  await autoUpdater.checkForUpdates();
  return state;
};

export const installUpdate = (): void => {
  autoUpdater.quitAndInstall();
};
