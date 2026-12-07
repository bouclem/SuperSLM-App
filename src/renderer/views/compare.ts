import {
  chatStop,
  compareDelete,
  compareList,
  compareLoad,
  compareRename,
  compareRun,
  compareSave,
  getSettings,
  localModels,
  onCompareChunk,
  openExternal
} from '../api';
import { reportDebug } from '../core/debug';
import { byId, escapeHtml } from '../core/dom';
import { fileName } from '../core/format';
import { icon } from '../core/icons';
import { initMdClicks, renderMarkdown, renderMath } from '../core/markdown';
import { mountSelect, type SelectHandle } from '../core/select';
import { onTabOpen } from '../core/tabs';

const ICON_SEND = icon('send');
const ICON_STOP = icon('stop');
const ICON_BRAIN = icon('brain');
const ICON_GLOBE = icon('globe');
const ICON_EDIT = icon('edit');
const ICON_TRASH = icon('trash');
const ICON_CHECK = icon('check');
const ICON_COPY = icon('copy');

const DEFAULT_SAMPLING: LmSampling = {
  temperature: 0.8,
  topP: 0.95,
  topK: 40,
  systemPrompt: ''
};

const newCompareId = (): string => `cmp${Date.now().toString(36)}`;
const newTurnId = (): string => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const fmtTime = (ts: number): string => {
  const d = new Date(ts);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} &middot; ${time}`;
};

const laneName = (lane: LmCompareLaneId): string => (lane === 'left' ? 'Left' : 'Right');

export const mountCompare = (root: HTMLElement): void => {
  root.innerHTML = `
    <div class="compare">
      <aside class="compare-history">
        <button class="action-btn compare-new" id="compare-new" type="button">New comparison</button>
        <div class="compare-history-list" id="compare-history-list"></div>
      </aside>
      <div class="compare-main">
        <div class="compare-grid">
          <section class="compare-lane" data-lane="left">
            <div class="compare-lane-top">
              <span class="compare-lane-label">Left</span>
              <div class="compare-model" id="compare-left-model"></div>
              <button class="chat-toggle compare-toggle" id="compare-left-think" type="button" aria-label="Toggle left thinking" data-tip="Left thinking">${ICON_BRAIN}</button>
              <button class="chat-toggle compare-toggle" id="compare-left-search" type="button" aria-label="Toggle left internet search" data-tip="Left internet search">${ICON_GLOBE}</button>
            </div>
            <div class="compare-lane-scroll" id="compare-left-scroll"></div>
          </section>
          <section class="compare-lane" data-lane="right">
            <div class="compare-lane-top">
              <span class="compare-lane-label">Right</span>
              <div class="compare-model" id="compare-right-model"></div>
              <button class="chat-toggle compare-toggle" id="compare-right-think" type="button" aria-label="Toggle right thinking" data-tip="Right thinking">${ICON_BRAIN}</button>
              <button class="chat-toggle compare-toggle" id="compare-right-search" type="button" aria-label="Toggle right internet search" data-tip="Right internet search">${ICON_GLOBE}</button>
            </div>
            <div class="compare-lane-scroll" id="compare-right-scroll"></div>
          </section>
        </div>
        <form class="compare-bar" id="compare-form">
          <input id="compare-input" class="chat-input" type="text" placeholder="Message both models&#8230;" autocomplete="off" />
          <button class="chat-send" id="compare-send" type="submit" aria-label="Send">${ICON_SEND}</button>
        </form>
      </div>
    </div>`;

  const form = byId('compare-form') as HTMLFormElement;
  const input = byId('compare-input') as HTMLInputElement;
  const sendBtn = byId('compare-send') as HTMLButtonElement;
  const newBtn = byId('compare-new') as HTMLButtonElement;
  const historyList = byId('compare-history-list');

  const lanes: Record<
    LmCompareLaneId,
    {
      scroll: HTMLElement;
      modelHost: HTMLElement;
      think: HTMLButtonElement;
      search: HTMLButtonElement;
      select: SelectHandle;
      cfg: LmCompareLaneConfig;
    }
  > = {
    left: {
      scroll: byId('compare-left-scroll'),
      modelHost: byId('compare-left-model'),
      think: byId('compare-left-think') as HTMLButtonElement,
      search: byId('compare-left-search') as HTMLButtonElement,
      select: mountSelect(byId('compare-left-model'), 'Pick left model...'),
      cfg: { modelFile: '', thinking: true, webSearch: false }
    },
    right: {
      scroll: byId('compare-right-scroll'),
      modelHost: byId('compare-right-model'),
      think: byId('compare-right-think') as HTMLButtonElement,
      search: byId('compare-right-search') as HTMLButtonElement,
      select: mountSelect(byId('compare-right-model'), 'Pick right model...'),
      cfg: { modelFile: '', thinking: true, webSearch: false }
    }
  };

  initMdClicks(root, (url) =>
    void openExternal(url).catch((err: unknown) => reportDebug('compare.link', err))
  );

  let compareId = newCompareId();
  let titleOverride: string | null = null;
  let turns: LmCompareTurn[] = [];
  let historyItems: LmCompareMeta[] = [];
  let pending = false;
  let streamReplies = true;
  let showThinking = true;
  let thinkingMarkdown = false;
  let activeTurnId = '';
  const liveText: Record<LmCompareLaneId, string> = { left: '', right: '' };
  const liveThink: Record<LmCompareLaneId, string> = { left: '', right: '' };
  let liveTimer: number | null = null;

  const compareTitle = (): string => {
    const first = turns.find((t) => t.user.trim());
    return first ? first.user.trim().slice(0, 60) : 'Comparison';
  };

  const scrollLane = (lane: LmCompareLaneId): void => {
    lanes[lane].scroll.scrollTop = lanes[lane].scroll.scrollHeight;
  };

  const syncLaneToggle = (lane: LmCompareLaneId): void => {
    const item = lanes[lane];
    item.think.classList.toggle('is-on', item.cfg.thinking);
    item.think.setAttribute('aria-pressed', String(item.cfg.thinking));
    item.search.classList.toggle('is-on', item.cfg.webSearch);
    item.search.setAttribute('aria-pressed', String(item.cfg.webSearch));
  };

  const bindLaneToggle = (
    lane: LmCompareLaneId,
    btn: HTMLButtonElement,
    key: 'thinking' | 'webSearch'
  ): void => {
    btn.addEventListener('click', () => {
      lanes[lane].cfg[key] = !lanes[lane].cfg[key];
      syncLaneToggle(lane);
    });
  };

  (['left', 'right'] as LmCompareLaneId[]).forEach((lane) => {
    bindLaneToggle(lane, lanes[lane].think, 'thinking');
    bindLaneToggle(lane, lanes[lane].search, 'webSearch');
    lanes[lane].select.onChange((value) => {
      lanes[lane].cfg.modelFile = value;
    });
    syncLaneToggle(lane);
  });

  const thinkBlock = (text: string, open = false): string => {
    if (!text || !showThinking) return '';
    const markdown = !open && thinkingMarkdown;
    const body = markdown ? renderMarkdown(text) : escapeHtml(text);
    return `<details class="msg-think"${open ? ' open' : ''}><summary>${
      open ? 'Thinking&#8230;' : 'Thought process'
    }</summary><div class="msg-think-text${markdown ? ' is-md' : ''}">${body}</div></details>`;
  };

  const statsRow = (result: LmCompareLaneResult | undefined): string => {
    const parts: string[] = [];
    if (result?.tokPerSec !== undefined) {
      parts.push(
        `<span class="msg-tok">${result.approx ? '~' : ''}${result.tokPerSec.toFixed(1)} tok/s</span>`
      );
    }
    return parts.length ? `<div class="msg-stats">${parts.join('')}</div>` : '';
  };

  const appendUser = (lane: LmCompareLaneId, turn: LmCompareTurn): void => {
    const div = document.createElement('div');
    div.className = 'msg msg-user compare-user';
    div.innerHTML = `<div class="msg-body">${escapeHtml(turn.user)}</div>
      <div class="msg-stats"><span class="msg-time">${fmtTime(turn.ts)}</span></div>`;
    lanes[lane].scroll.appendChild(div);
  };

  const appendAssistant = (lane: LmCompareLaneId, turn: LmCompareTurn): void => {
    const result = turn[lane];
    const div = document.createElement('div');
    div.className = `msg msg-assistant compare-assistant${result?.error ? ' msg-error' : ''}`;
    div.dataset.turnId = turn.id;
    if (!result) {
      div.innerHTML = '<div class="msg-body compare-live"><em>Waiting&#8230;</em></div>';
    } else if (result.error) {
      div.innerHTML = `<div class="msg-body"><p>${laneName(lane)} failed &mdash; ${escapeHtml(result.error)}</p></div>${statsRow(result)}`;
    } else {
      const stopped = result.stopped ? '<span class="compare-stopped">Stopped</span>' : '';
      div.innerHTML = `<div class="msg-body">${thinkBlock(result.thinking ?? '')}${renderMarkdown(result.content)}</div>
        <div class="msg-acts">
          <button class="msg-act" data-copy-turn="${escapeHtml(turn.id)}" data-copy-lane="${lane}" type="button" aria-label="Copy" data-tip="Copy">${ICON_COPY}</button>
          ${stopped}
        </div>${statsRow(result)}`;
    }
    lanes[lane].scroll.appendChild(div);
  };

  const renderAll = (toBottom = true): void => {
    (['left', 'right'] as LmCompareLaneId[]).forEach((lane) => {
      const scroll = lanes[lane].scroll;
      scroll.innerHTML = '';
      if (!turns.length) {
        scroll.innerHTML = '<p class="chat-empty">Pick two models, then send one message to both.</p>';
        return;
      }
      turns.forEach((turn) => {
        appendUser(lane, turn);
        appendAssistant(lane, turn);
      });
      renderMath(scroll);
      if (toBottom) scrollLane(lane);
    });
  };

  const renderHistory = (): void => {
    historyList.innerHTML = '';
    if (!historyItems.length) {
      historyList.innerHTML = '<p class="compare-history-empty">No saved comparisons yet.</p>';
      return;
    }
    historyItems.forEach((item) => {
      const row = document.createElement('div');
      row.className = `compare-history-item${item.id === compareId ? ' is-active' : ''}`;
      row.innerHTML = `
        <button class="compare-history-open" type="button" data-id="${escapeHtml(item.id)}">
          <span>${escapeHtml(item.title)}</span>
          <small>${fmtTime(item.updated)}</small>
        </button>
        <span class="compare-history-actions">
          <button class="icon-btn" type="button" data-rename="${escapeHtml(item.id)}" aria-label="Rename comparison" data-tip="Rename">${ICON_EDIT}</button>
          <button class="icon-btn" type="button" data-delete="${escapeHtml(item.id)}" aria-label="Delete comparison" data-tip="Delete">${ICON_TRASH}</button>
        </span>`;
      historyList.appendChild(row);
    });
  };

  const refreshHistory = (): void => {
    void compareList()
      .then((items) => {
        historyItems = items;
        renderHistory();
      })
      .catch((err: unknown) => reportDebug('compare.history', err));
  };

  const save = (): void => {
    if (!turns.length) return;
    void compareSave(compareId, titleOverride ?? compareTitle(), lanes.left.cfg, lanes.right.cfg, turns)
      .then(() => refreshHistory())
      .catch((err: unknown) => reportDebug('compare.save', err));
  };

  const setBusy = (on: boolean): void => {
    pending = on;
    input.disabled = on;
    sendBtn.classList.toggle('is-busy', on);
    sendBtn.innerHTML = on ? ICON_STOP : ICON_SEND;
    sendBtn.setAttribute('aria-label', on ? 'Stop comparison' : 'Send');
  };

  const resetLive = (): void => {
    liveText.left = '';
    liveText.right = '';
    liveThink.left = '';
    liveThink.right = '';
    if (liveTimer !== null) {
      clearTimeout(liveTimer);
      liveTimer = null;
    }
  };

  const liveHtml = (lane: LmCompareLaneId): string => {
    const think = thinkBlock(liveThink[lane], true);
    const content = liveText[lane];
    return `${think}${content ? renderMarkdown(content) : '<em>Generating&#8230;</em>'}`;
  };

  const renderLive = (): void => {
    liveTimer = null;
    if (!activeTurnId) return;
    (['left', 'right'] as LmCompareLaneId[]).forEach((lane) => {
      const body = lanes[lane].scroll.querySelector<HTMLElement>(
        `.compare-assistant[data-turn-id="${activeTurnId}"] .compare-live`
      );
      if (!body) return;
      body.innerHTML = liveHtml(lane);
      renderMath(body);
      scrollLane(lane);
    });
  };

  onCompareChunk((chunk) => {
    if (!pending || !activeTurnId) return;
    if (chunk.kind === 'thinking') liveThink[chunk.lane] += chunk.text;
    else liveText[chunk.lane] += chunk.text;
    if (liveTimer === null) liveTimer = window.setTimeout(renderLive, 120);
  });

  const laneMessages = (lane: LmCompareLaneId): LmChatMessage[] => {
    const out: LmChatMessage[] = [];
    turns.forEach((turn) => {
      out.push({ role: 'user', content: turn.user, ts: turn.ts });
      const result = turn[lane];
      if (result?.content) {
        out.push({ role: 'assistant', content: result.content, ts: turn.ts });
      }
    });
    return out;
  };

  const run = (): void => {
    const turn = turns[turns.length - 1];
    if (!turn) return;
    activeTurnId = turn.id;
    resetLive();
    setBusy(true);
    compareRun(
      laneMessages('left'),
      laneMessages('right'),
      lanes.left.cfg,
      lanes.right.cfg,
      streamReplies,
      DEFAULT_SAMPLING
    )
      .then((result) => {
        turn.left = result.left;
        turn.right = result.right;
      })
      .catch((err: unknown) => {
        reportDebug('compare.run', err);
        const message = err instanceof Error ? err.message : String(err);
        turn.left = { content: '', error: message };
        turn.right = { content: '', error: message };
      })
      .finally(() => {
        activeTurnId = '';
        resetLive();
        setBusy(false);
        renderAll(true);
        save();
        input.focus();
      });
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (pending) {
      chatStop().catch((err: unknown) => reportDebug('compare.stop', err));
      return;
    }
    const text = input.value.trim();
    if (!text) return;
    if (!lanes.left.cfg.modelFile || !lanes.right.cfg.modelFile) {
      (['left', 'right'] as LmCompareLaneId[]).forEach((lane) => {
        lanes[lane].scroll.innerHTML = '<p class="chat-empty">Pick a model for both sides first.</p>';
      });
      return;
    }
    turns.push({ id: newTurnId(), user: text, ts: Date.now() });
    input.value = '';
    renderAll(true);
    run();
  });

  const resetComparison = (): void => {
    compareId = newCompareId();
    titleOverride = null;
    turns = [];
    activeTurnId = '';
    resetLive();
    renderAll();
    renderHistory();
    input.focus();
  };

  newBtn.addEventListener('click', () => {
    if (pending) return;
    resetComparison();
  });

  const loadComparison = (id: string): void => {
    if (pending) return;
    void compareLoad(id)
      .then((data) => {
        compareId = id;
        titleOverride = data.title;
        turns = data.turns;
        lanes.left.cfg = { ...data.left };
        lanes.right.cfg = { ...data.right };
        lanes.left.select.setValue(data.left.modelFile);
        lanes.right.select.setValue(data.right.modelFile);
        syncLaneToggle('left');
        syncLaneToggle('right');
        renderAll();
        renderHistory();
      })
      .catch((err: unknown) => reportDebug('compare.load', err));
  };

  historyList.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const openBtn = target.closest<HTMLButtonElement>('.compare-history-open');
    if (openBtn?.dataset.id) {
      loadComparison(openBtn.dataset.id);
      return;
    }
    const renameBtn = target.closest<HTMLButtonElement>('[data-rename]');
    if (renameBtn?.dataset.rename) {
      const id = renameBtn.dataset.rename;
      const item = historyItems.find((x) => x.id === id);
      const row = renameBtn.closest<HTMLElement>('.compare-history-item');
      const open = row?.querySelector<HTMLElement>('.compare-history-open');
      if (!row || !open || !item) return;
      const input = document.createElement('input');
      input.className = 'compare-rename';
      input.type = 'text';
      input.maxLength = 80;
      input.value = item.title;
      open.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const finish = (commit: boolean): void => {
        if (done) return;
        done = true;
        const title = input.value.trim();
        if (commit && title && title !== item.title) {
          void compareRename(id, title)
            .then(() => {
              if (id === compareId) titleOverride = title;
            })
            .catch((err: unknown) => reportDebug('compare.rename', err))
            .finally(() => refreshHistory());
        } else {
          renderHistory();
        }
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') finish(true);
        else if (ev.key === 'Escape') finish(false);
      });
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('click', (ev) => ev.stopPropagation());
      return;
    }
    const deleteBtn = target.closest<HTMLButtonElement>('[data-delete]');
    if (deleteBtn?.dataset.delete) {
      const id = deleteBtn.dataset.delete;
      if (pending && id === compareId) return;
      if (!deleteBtn.classList.contains('is-armed')) {
        deleteBtn.classList.add('is-armed');
        deleteBtn.dataset.tip = 'Click again to delete';
        setTimeout(() => {
          deleteBtn.classList.remove('is-armed');
          deleteBtn.dataset.tip = 'Delete';
        }, 2500);
        return;
      }
      void compareDelete(id)
        .then(() => {
          if (id === compareId) resetComparison();
          else refreshHistory();
        })
        .catch((err: unknown) => reportDebug('compare.delete', err));
    }
  });

  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-copy-turn]');
    if (!btn) return;
    const turn = turns.find((t) => t.id === btn.dataset.copyTurn);
    const lane = btn.dataset.copyLane === 'right' ? 'right' : 'left';
    const content = turn?.[lane]?.content ?? '';
    if (!content) return;
    void navigator.clipboard.writeText(content);
    btn.innerHTML = ICON_CHECK;
    btn.classList.add('is-done');
    setTimeout(() => {
      btn.innerHTML = ICON_COPY;
      btn.classList.remove('is-done');
    }, 1200);
  });

  const refreshModels = (): void => {
    void Promise.all([localModels(), getSettings()])
      .then(([list, s]) => {
        streamReplies = s.streamReplies;
        showThinking = s.showThinking;
        thinkingMarkdown = s.thinkingMarkdown;
        const favorites = new Set(s.favoriteModels);
        const options = [
          ...s.localFiles
            .filter((p) => !list.some((m) => m.path === p))
            .map((p) => ({
              value: p,
              label: fileName(p),
              hint: `${favorites.has(p) ? 'favorite ' : ''}${p.toLowerCase().endsWith('.gguf') ? 'gguf' : 'safetensors'}`
            })),
          ...list.map((m) => ({
            value: m.path,
            label: m.name,
            hint: `${favorites.has(m.path) ? 'favorite ' : ''}${m.kind}`
          }))
        ];
        options.sort((a, b) => Number(favorites.has(b.value)) - Number(favorites.has(a.value)));
        (['left', 'right'] as LmCompareLaneId[]).forEach((lane) => {
          lanes[lane].select.setOptions(options);
          if (!lanes[lane].cfg.modelFile && s.modelFile) {
            lanes[lane].cfg.modelFile = s.modelFile;
            lanes[lane].select.setValue(s.modelFile);
          } else if (lanes[lane].cfg.modelFile) {
            lanes[lane].select.setValue(lanes[lane].cfg.modelFile);
          }
        });
        if (!pending) renderAll(false);
      })
      .catch((err: unknown) => reportDebug('compare.models', err));
  };

  renderAll();
  refreshModels();
  refreshHistory();
  onTabOpen('compare', () => {
    refreshModels();
    refreshHistory();
  });
};
