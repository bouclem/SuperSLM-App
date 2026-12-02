import { chatsList, getBackendStatus, getSettings, localModels } from '../api';
import { openChatById } from '../core/chats';
import { escapeHtml } from '../core/dom';
import { fileName } from '../core/format';
import { onTabOpen, showTab } from '../core/tabs';

const fmtDay = (ts: number): string =>
  new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const greetingFor = (hour: number): string =>
  hour < 5
    ? 'Up late'
    : hour < 12
      ? 'Good morning'
      : hour < 18
        ? 'Good afternoon'
        : 'Good evening';

export const mountHome = (root: HTMLElement): void => {
  root.innerHTML = `
    <p class="eyebrow" id="greeting">Welcome</p>
    <h1 class="title">LM SuperApp</h1>
    <p class="lede">A desktop home for language models.</p>

    <div class="home-grid">
      <button class="home-tile" type="button" data-go="library">
        <span class="tile-num" id="h-models">—</span>
        <span class="tile-label">Models in library</span>
      </button>
      <button class="home-tile" type="button" data-go="chat">
        <span class="tile-num tile-text" id="h-active">—</span>
        <span class="tile-label">Active model</span>
      </button>
      <button class="home-tile" type="button" data-go="settings">
        <span class="tile-num tile-text" id="h-backend">—</span>
        <span class="tile-label">Backend</span>
      </button>
    </div>

    <div class="home-activity">
      <div class="home-grid" id="h-continue-grid" hidden>
        <button class="home-tile home-tile-wide" type="button" id="h-continue">
          <span class="tile-num tile-text" id="h-continue-title">—</span>
          <span class="tile-label">Continue last chat</span>
        </button>
      </div>
      <div id="h-recent-wrap" hidden>
        <p class="home-section-label">Recent downloads</p>
        <div class="home-recent" id="h-recent"></div>
      </div>
    </div>

    <div class="meta"><span id="date-line"></span></div>`;

  const greetingEl = root.querySelector('#greeting');
  const dateEl = root.querySelector('#date-line');
  if (greetingEl) greetingEl.textContent = greetingFor(new Date().getHours());
  if (dateEl) {
    dateEl.textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric'
    });
  }

  root.querySelectorAll<HTMLButtonElement>('.home-tile[data-go]').forEach((tile) => {
    tile.addEventListener('click', () => showTab(tile.dataset.go ?? 'home'));
  });

  const refresh = (): void => {
    void Promise.all([localModels(), getSettings(), getBackendStatus(), chatsList()])
      .then(([models, s, be, chats]) => {
        const count = models.length + s.localFiles.length;
        const num = root.querySelector('#h-models');
        const active = root.querySelector('#h-active');
        const backend = root.querySelector('#h-backend');
        if (num) num.textContent = String(count);
        if (active) active.textContent = s.modelFile ? fileName(s.modelFile) : 'none';
        if (backend) {
          backend.textContent = be.running ? (be.ready ? 'running' : 'starting') : 'stopped';
        }

        // activity below is read-only local state: chat files and model mtimes
        const continueGrid = root.querySelector<HTMLElement>('#h-continue-grid');
        const continueBtn = root.querySelector<HTMLButtonElement>('#h-continue');
        const last = chats[0];
        if (continueGrid && continueBtn) {
          continueGrid.hidden = !last;
          if (last) {
            const title = root.querySelector('#h-continue-title');
            if (title) title.textContent = last.title;
            continueBtn.onclick = () => openChatById(last.id);
          }
        }

        const recentWrap = root.querySelector<HTMLElement>('#h-recent-wrap');
        const recentEl = root.querySelector<HTMLElement>('#h-recent');
        if (recentWrap && recentEl) {
          const recent = [...models].sort((a, b) => b.mtime - a.mtime).slice(0, 4);
          recentWrap.hidden = recent.length === 0;
          recentEl.innerHTML = recent
            .map(
              (m) =>
                `<button class="home-recent-row" type="button" data-go="library">` +
                `<span class="home-recent-name">${escapeHtml(m.name)}</span>` +
                `<span class="home-recent-day">${fmtDay(m.mtime)}</span>` +
                `</button>`
            )
            .join('');
          recentEl.querySelectorAll<HTMLButtonElement>('.home-recent-row').forEach((row) => {
            row.addEventListener('click', () => showTab('library'));
          });
        }
      })
      .catch((err: unknown) => console.error('Failed to load home stats:', err));
  };

  refresh();
  onTabOpen('home', refresh);
};
