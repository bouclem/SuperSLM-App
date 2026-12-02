import { onUpdateState, updateInstall, updateSkip } from '../api';
import { escapeHtml } from './dom';

let banner: HTMLElement | null = null;
let dismissedVersion = '';

const removeBanner = (): void => {
  banner?.remove();
  banner = null;
};

const showBanner = (state: LmUpdateState): void => {
  if (banner || dismissedVersion === (state.version ?? '')) return;
  banner = document.createElement('div');
  banner.className = 'update-banner';
  banner.innerHTML =
    `<span class="update-banner-text">Update ready — v${escapeHtml(state.version ?? '')} downloaded. ` +
    `It installs on quit, or restart now.</span>` +
    `<span class="update-banner-btns">` +
    `<button class="action-btn" type="button" data-act="restart">Restart now</button>` +
    `<button class="action-btn action-btn-ghost" type="button" data-act="later">Later</button>` +
    `<button class="action-btn action-btn-ghost" type="button" data-act="skip">Skip version</button>` +
    `</span>`;
  banner.querySelector<HTMLButtonElement>('[data-act="restart"]')?.addEventListener('click', () => {
    updateInstall().catch((err: unknown) => console.error('Failed to install update:', err));
  });
  banner.querySelector<HTMLButtonElement>('[data-act="later"]')?.addEventListener('click', () => {
    dismissedVersion = state.version ?? '';
    removeBanner();
  });
  banner.querySelector<HTMLButtonElement>('[data-act="skip"]')?.addEventListener('click', () => {
    const version = state.version ?? '';
    if (!version) return;
    updateSkip(version).catch((err: unknown) => console.error('Failed to skip update:', err));
    dismissedVersion = version;
    removeBanner();
  });
  document.body.appendChild(banner);
};

// global "restart to update" prompt — the settings page renders its own status
export const initUpdateBanner = (): void => {
  onUpdateState((state) => {
    if (state.status === 'downloaded' && !state.skipped) showBanner(state);
    else if (banner) removeBanner();
  });
};
