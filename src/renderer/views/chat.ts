import {
  chatSend,
  chatStop,
  chatsExport,
  chatsLoad,
  chatsSave,
  chatsUpdateMeta,
  getSettings,
  localModels,
  onChatChunk,
  openExternal,
  patchSettings
} from '../api';
import {
  refreshSideChats,
  setActiveSideChat,
  setChatOpener,
  setChatRenameHandler,
  setNewChatHandler
} from '../core/chats';
import { isDebugEnabled, reportDebug } from '../core/debug';
import { byId, escapeHtml } from '../core/dom';
import { fileName } from '../core/format';
import { icon } from '../core/icons';
import { initMdClicks, renderMarkdown, renderMath } from '../core/markdown';
import { mountSelect } from '../core/select';
import { onTabOpen } from '../core/tabs';

const ICON_SEND = icon('send');
const ICON_STOP = icon('stop');
const ICON_BRAIN = icon('brain');
const ICON_GLOBE = icon('globe');
const ICON_COPY = icon('copy');
const ICON_RETRY = icon('retry');
const ICON_EDIT = icon('edit');
const ICON_CHECK = icon('check');
const ICON_TUNE = icon('tune');
const ICON_EXPORT = icon('export');

const DEFAULT_SAMPLING: LmSampling = {
  temperature: 0.8,
  topP: 0.95,
  topK: 40,
  systemPrompt: ''
};

interface MsgStat {
  tps?: number;
  approx?: boolean;
}

interface UIMsg {
  role: 'user' | 'assistant';
  versions: string[];
  thinking?: (string | null)[];
  vi: number;
  ts?: number;
  stats?: MsgStat[];
}

const newChatId = (): string => `c${Date.now().toString(36)}`;

const toUIMsg = (m: LmStoredMessage): UIMsg => {
  const versions =
    Array.isArray(m.versions) && m.versions.length ? m.versions : [m.content];
  return {
    role: m.role === 'user' ? 'user' : 'assistant',
    versions,
    thinking: m.thinking,
    vi: Math.min(Math.max(m.vi ?? versions.length - 1, 0), versions.length - 1),
    ts: m.ts,
    stats: m.stats
  };
};

const toFlat = (m: UIMsg): LmChatMessage => ({
  role: m.role,
  content: m.versions[m.vi],
  ts: m.ts
});

const toStored = (m: UIMsg): LmStoredMessage => ({
  role: m.role,
  content: m.versions[m.vi],
  versions: m.versions,
  thinking: m.thinking,
  vi: m.vi,
  ts: m.ts,
  stats: m.stats
});

const chatTitle = (messages: UIMsg[]): string => {
  const first = messages.find((m) => m.role === 'user');
  return first ? first.versions[first.vi].slice(0, 60) : 'Chat';
};

const fmtTime = (ts: number): string => {
  const d = new Date(ts);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${time}`;
};

const liveSafeCut = (text: string): number => {
  let inFence = '';
  let inMath = false;
  let safe = 0;
  let offset = 0;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    const fence = /^(`{3,}|~{3,})/.exec(trimmed)?.[1];
    if (inFence) {
      if (trimmed.startsWith(inFence)) inFence = '';
    } else if (inMath) {
      if (trimmed.endsWith('$$')) inMath = false;
    } else if (fence) {
      inFence = fence;
    } else if (trimmed.startsWith('$$') && !trimmed.slice(2).endsWith('$$')) {
      inMath = true;
    } else if (!trimmed) {
      safe = Math.min(offset + line.length + 1, text.length);
    }
    offset += line.length + 1;
  }
  return safe;
};

export const mountChat = (root: HTMLElement): void => {
  root.innerHTML = `
    <div class="chat">
      <div class="chat-main">
        <div class="chat-top">
          <div id="chat-model-sel"></div>
          <button class="icon-btn" id="chat-export" type="button" aria-label="Export chat" data-tip="Export chat">${ICON_EXPORT}</button>
          <button class="icon-btn" id="chat-params" type="button" aria-label="Chat settings" data-tip="Chat settings">${ICON_TUNE}</button>
        </div>
        <div class="chat-scroll" id="chat-scroll">
          <p class="chat-empty" id="chat-empty">Pick a model above, then send a message.</p>
        </div>
        <form class="chat-bar" id="chat-form">
          <div class="chat-context" id="chat-context" data-tip="Estimated tokens in the next request">
            <div class="chat-context-head">
              <span>Context</span>
              <span id="chat-context-text">~0 / 4096</span>
            </div>
            <div class="chat-context-bar"><span id="chat-context-fill"></span></div>
          </div>
          <button class="chat-toggle" id="chat-toggle-think" type="button" aria-label="Toggle model thinking" data-tip="Model thinking">${ICON_BRAIN}</button>
          <button class="chat-toggle" id="chat-toggle-search" type="button" aria-label="Toggle internet search" data-tip="Internet search">${ICON_GLOBE}</button>
          <input
            id="chat-input"
            class="chat-input"
            type="text"
            placeholder="Message…"
            autocomplete="off"
          />
          <button class="chat-send" type="submit" aria-label="Send">${ICON_SEND}</button>
        </form>
      </div>
      <aside class="chat-side" id="chat-side" hidden>
        <h3 class="chat-side-title">This chat</h3>
        <div class="chat-profile">
          <span>Profile</span>
          <div id="cs-profile-sel"></div>
          <input id="cs-profile-name" type="text" maxlength="60" placeholder="New profile name…" />
          <div class="chat-profile-btns">
            <button class="action-btn" id="cs-profile-save" type="button">Save</button>
            <button class="action-btn" id="cs-profile-delete" type="button" disabled>Delete</button>
          </div>
          <small>Applying a profile copies its values into this chat.</small>
        </div>
        <label class="chat-side-row">
          <span>Temperature</span>
          <input type="number" id="cs-temp" min="0" max="2" step="0.05" />
          <small>0–2, higher is wilder</small>
        </label>
        <label class="chat-side-row">
          <span>Top-p</span>
          <input type="number" id="cs-topp" min="0" max="1" step="0.01" />
          <small>Nucleus sampling (0–1)</small>
        </label>
        <label class="chat-side-row">
          <span>Top-k</span>
          <input type="number" id="cs-topk" min="0" max="500" step="1" />
          <small>Candidate pool, 0 disables</small>
        </label>
        <label class="chat-side-row">
          <span>System prompt</span>
          <textarea id="cs-sys" rows="5" placeholder="Optional system prompt…"></textarea>
        </label>
        <p class="chat-side-note">Saved with this conversation.</p>
      </aside>
    </div>`;

  const scroll = byId('chat-scroll');
  let empty = byId('chat-empty');
  const form = byId('chat-form') as HTMLFormElement;
  const input = byId('chat-input') as HTMLInputElement;
  const sendBtn = form.querySelector<HTMLButtonElement>('.chat-send')!;
  const modelSel = mountSelect(byId('chat-model-sel'), 'Pick a model…');
  initMdClicks(scroll, (url) =>
    void openExternal(url).catch((err: unknown) => reportDebug('chat.link', err))
  );

  let history: UIMsg[] = [];
  let chatId = newChatId();
  let pendingCollectionId = '';
  let pending = false;
  let chatCfg = {
    streamReplies: true,
    notifyOnReply: false,
    showThinking: true,
    thinkingMarkdown: false,
    modelThinking: true,
    webSearch: false,
    contextMessages: 20,
    ctxSize: 4096,
    dateAwareness: true
  };
  let sampling: LmSampling = { ...DEFAULT_SAMPLING };
  let chatProfiles: LmChatProfile[] = [];
  let measuredContext: { tokens: number; approximate: boolean; key: string } | null = null;
  let chatTitleOverride: string | null = null;

  const side = byId('chat-side');
  const paramsBtn = byId('chat-params');
  const tempIn = byId('cs-temp') as HTMLInputElement;
  const topPIn = byId('cs-topp') as HTMLInputElement;
  const topKIn = byId('cs-topk') as HTMLInputElement;
  const sysIn = byId('cs-sys') as HTMLTextAreaElement;
  const thinkToggle = byId('chat-toggle-think') as HTMLButtonElement;
  const searchToggle = byId('chat-toggle-search') as HTMLButtonElement;
  const exportBtn = byId('chat-export') as HTMLButtonElement;
  const contextEl = byId('chat-context');
  const contextText = byId('chat-context-text');
  const contextFill = byId('chat-context-fill');
  const profileSel = mountSelect(byId('cs-profile-sel'), 'Default');
  const profileName = byId('cs-profile-name') as HTMLInputElement;
  const profileSave = byId('cs-profile-save') as HTMLButtonElement;
  const profileDelete = byId('cs-profile-delete') as HTMLButtonElement;

  const sameSampling = (a: LmSampling, b: LmSampling): boolean =>
    a.temperature === b.temperature &&
    a.topP === b.topP &&
    a.topK === b.topK &&
    a.systemPrompt === b.systemPrompt;

  const conversationKey = (): string =>
    JSON.stringify({
      sampling,
      messages: history.map((m) => [m.role, m.vi, m.versions[m.vi]])
    });

  const estimateContextTokens = (): number => {
    const messages = history.map(toFlat).slice(-chatCfg.contextMessages);
    let chars = sampling.systemPrompt.length;
    let overhead = 24 + messages.length * 4;
    for (const m of messages) chars += m.content.length;
    const draft = input.value.trim();
    if (draft) {
      chars += draft.length;
      overhead += 4;
    }
    if (chatCfg.webSearch) overhead += 80;
    if (chatCfg.dateAwareness) overhead += 35;
    return Math.ceil(chars / 4) + overhead;
  };

  const updateContextUsage = (): void => {
    const key = conversationKey();
    const measured =
      !input.value.trim() && measuredContext?.key === key ? measuredContext : null;
    const used = measured?.tokens ?? estimateContextTokens();
    const approximate = measured ? measured.approximate : true;
    const limit = Math.max(1, chatCfg.ctxSize);
    const pct = (used / limit) * 100;
    contextText.textContent = `${approximate ? '~' : ''}${used} / ${chatCfg.ctxSize}`;
    contextFill.style.width = `${Math.min(100, pct)}%`;
    contextEl.classList.toggle('is-warn', pct >= 75 && pct < 100);
    contextEl.classList.toggle('is-over', pct >= 100);
    contextEl.dataset.tip = measured
      ? 'Backend-measured prompt plus generated tokens'
      : 'Estimated tokens in the next request';
  };

  const noteMeasuredContext = (res: LmChatResult): void => {
    measuredContext =
      typeof res.contextTokens === 'number'
        ? {
            tokens: res.contextTokens,
            approximate: res.contextApprox !== false,
            key: conversationKey()
          }
        : null;
  };

  const syncProfileSelect = (): void => {
    const matching = chatProfiles.find((p) => sameSampling(p, sampling));
    const value = sameSampling(sampling, DEFAULT_SAMPLING)
      ? 'default'
      : (matching?.id ?? 'custom');
    profileSel.setOptions([
      { value: 'default', label: 'Default' },
      { value: 'custom', label: 'Custom' },
      ...chatProfiles.map((p) => ({ value: p.id, label: p.name }))
    ]);
    profileSel.setValue(value);
    profileDelete.disabled = value === 'default' || value === 'custom';
  };

  const syncToggles = (): void => {
    thinkToggle.classList.toggle('is-on', chatCfg.modelThinking);
    thinkToggle.setAttribute('aria-pressed', String(chatCfg.modelThinking));
    thinkToggle.dataset.tip = chatCfg.modelThinking
      ? 'Thinking enabled — click to disable'
      : 'Thinking disabled — click to enable';
    searchToggle.classList.toggle('is-on', chatCfg.webSearch);
    searchToggle.setAttribute('aria-pressed', String(chatCfg.webSearch));
  };

  const bindToggle = (
    btn: HTMLButtonElement,
    key: 'modelThinking' | 'webSearch',
    errorLabel: string
  ): void => {
    btn.addEventListener('click', () => {
      const on = !chatCfg[key];
      chatCfg[key] = on;
      syncToggles();
      updateContextUsage();
      patchSettings({ [key]: on }).catch((err: unknown) => {
        chatCfg[key] = !on;
        syncToggles();
        updateContextUsage();
        console.error(`Failed to save ${errorLabel}:`, err);
      });
    });
  };
  bindToggle(thinkToggle, 'modelThinking', 'model thinking');
  bindToggle(searchToggle, 'webSearch', 'internet search');
  syncToggles();

  paramsBtn.addEventListener('click', () => {
    side.hidden = !side.hidden;
    paramsBtn.classList.toggle('is-active', !side.hidden);
  });

  const fillPanel = (): void => {
    tempIn.value = String(sampling.temperature);
    topPIn.value = String(sampling.topP);
    topKIn.value = String(sampling.topK);
    sysIn.value = sampling.systemPrompt;
  };

  profileSel.onChange((value) => {
    if (value === 'custom') return;
    const profile = value === 'default' ? null : chatProfiles.find((p) => p.id === value);
    const next: LmSampling = value === 'default'
      ? { ...DEFAULT_SAMPLING }
      : profile
        ? {
            temperature: profile.temperature,
            topP: profile.topP,
            topK: profile.topK,
            systemPrompt: profile.systemPrompt
          }
        : { ...sampling };
    profileName.value = profile?.name ?? '';
    if (sameSampling(sampling, next)) return;
    sampling = next;
    fillPanel();
    if (history.length) save();
    syncProfileSelect();
    updateContextUsage();
  });

  const saveProfile = (): void => {
    const name = profileName.value.trim().slice(0, 60);
    if (!name) {
      profileName.focus();
      return;
    }
    const existing = chatProfiles.find((p) => p.name.toLowerCase() === name.toLowerCase());
    const profile: LmChatProfile = {
      id: existing?.id ?? `p${Date.now().toString(36)}`,
      name,
      ...sampling
    };
    const next = existing
      ? chatProfiles.map((p) => (p.id === existing.id ? profile : p))
      : [...chatProfiles, profile];
    profileSave.disabled = true;
    void patchSettings({ chatProfiles: next })
      .then((s) => {
        chatProfiles = s.chatProfiles;
        syncProfileSelect();
      })
      .catch((err: unknown) => reportDebug('chat.profileSave', err))
      .finally(() => {
        profileSave.disabled = false;
      });
  };

  profileSave.addEventListener('click', saveProfile);
  profileName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveProfile();
  });

  let deleteArmTimer: number | null = null;
  const resetProfileDelete = (): void => {
    if (deleteArmTimer !== null) {
      clearTimeout(deleteArmTimer);
      deleteArmTimer = null;
    }
    profileDelete.textContent = 'Delete';
  };

  profileDelete.addEventListener('click', () => {
    const id = profileSel.getValue();
    if (!id || id === 'default' || id === 'custom') return;
    if (deleteArmTimer === null) {
      profileDelete.textContent = 'Sure?';
      deleteArmTimer = window.setTimeout(resetProfileDelete, 2500);
      return;
    }
    resetProfileDelete();
    const next = chatProfiles.filter((p) => p.id !== id);
    void patchSettings({ chatProfiles: next })
      .then((s) => {
        chatProfiles = s.chatProfiles;
        profileName.value = '';
        syncProfileSelect();
        if (s.chatCollections.some((c) => c.profileId === id)) {
          return patchSettings({
            chatCollections: s.chatCollections.map((c) =>
              c.profileId === id ? { ...c, profileId: '' } : c
            )
          }).then(() => refreshSideChats());
        }
        return undefined;
      })
      .catch((err: unknown) => reportDebug('chat.profileDelete', err));
  });

  exportBtn.disabled = true;
  exportBtn.addEventListener('click', () => {
    if (!history.length) return;
    exportBtn.disabled = true;
    void chatsExport(chatTitleOverride ?? chatTitle(history), history.map(toStored))
      .then((res) => {
        if (!res) return;
        exportBtn.innerHTML = ICON_CHECK;
        setTimeout(() => {
          exportBtn.innerHTML = ICON_EXPORT;
        }, 1200);
      })
      .catch((err: unknown) => reportDebug('chat.export', err))
      .finally(() => {
        exportBtn.disabled = !history.length;
      });
  });

  const setBusy = (on: boolean): void => {
    pending = on;
    sendBtn.classList.toggle('is-busy', on);
    sendBtn.innerHTML = on ? ICON_STOP : ICON_SEND;
    sendBtn.setAttribute('aria-label', on ? 'Stop generating' : 'Send');
    input.disabled = on;
  };

  // streamed tokens land in liveBody while a reply is generating
  let liveBody: HTMLElement | null = null;
  let liveText = '';
  let liveThink = '';
  let liveTimer: number | null = null;
  let liveTailEl: HTMLElement | null = null;
  let liveThinkEl: HTMLDetailsElement | null = null;
  let liveThinkTextEl: HTMLElement | null = null;
  let liveThinkRenderedLen = 0;
  let liveRenderedLen = 0;
  let followOutput = true;

  const nearBottom = (): boolean =>
    scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 80;

  const scrollToBottom = (): void => {
    followOutput = true;
    scroll.scrollTop = scroll.scrollHeight;
  };

  const scrollIfFollowing = (): void => {
    if (followOutput) scroll.scrollTop = scroll.scrollHeight;
  };

  scroll.addEventListener('scroll', () => {
    followOutput = nearBottom();
  });

  const resetLive = (): void => {
    liveText = '';
    liveThink = '';
    liveTailEl = null;
    liveThinkEl = null;
    liveThinkTextEl = null;
    liveThinkRenderedLen = 0;
    liveRenderedLen = 0;
    if (liveTimer !== null) {
      clearTimeout(liveTimer);
      liveTimer = null;
    }
  };

  const thinkBlock = (text: string, open: boolean): string => {
    if (!text || !chatCfg.showThinking) return '';
    const markdown = !open && chatCfg.thinkingMarkdown;
    const body = markdown ? renderMarkdown(text) : escapeHtml(text);
    return `<details class="msg-think"${open ? ' open' : ''}><summary>${
      open ? 'Thinking…' : 'Thought process'
    }</summary><div class="msg-think-text${markdown ? ' is-md' : ''}">${body}</div></details>`;
  };

  const ensureLiveStructure = (): boolean => {
    if (!liveBody) return false;
    if (liveTailEl) return true;
    liveBody.textContent = '';
    const details = document.createElement('details');
    details.className = 'msg-think';
    details.open = true;
    details.hidden = true;
    const summary = document.createElement('summary');
    summary.textContent = 'Thinking…';
    const thinkText = document.createElement('div');
    thinkText.className = 'msg-think-text';
    details.append(summary, thinkText);
    const tail = document.createElement('div');
    tail.className = 'stream-live-tail';
    liveBody.append(details, tail);
    liveThinkEl = details;
    liveThinkTextEl = thinkText;
    liveTailEl = tail;
    liveThinkRenderedLen = 0;
    return true;
  };

  const renderLive = (): void => {
    liveTimer = null;
    if (!liveBody || !ensureLiveStructure() || !liveTailEl) return;
    if (liveThinkEl && liveThinkTextEl) {
      const showThink = Boolean(liveThink && chatCfg.showThinking);
      liveThinkEl.hidden = !showThink;
      if (showThink && liveThink.length > liveThinkRenderedLen) {
        liveThinkTextEl.append(document.createTextNode(liveThink.slice(liveThinkRenderedLen)));
        liveThinkRenderedLen = liveThink.length;
      }
    }
    const cut = liveSafeCut(liveText);
    if (cut > liveRenderedLen) {
      const template = document.createElement('template');
      template.innerHTML = renderMarkdown(liveText.slice(liveRenderedLen, cut));
      renderMath(template.content);
      liveBody.insertBefore(template.content, liveTailEl);
      liveRenderedLen = cut;
    }
    const tail = liveText.slice(liveRenderedLen);
    liveTailEl.innerHTML = tail
      ? tail.length <= 1600
        ? renderMarkdown(tail)
        : `<span class="stream-tail">${escapeHtml(tail)}</span>`
      : '';
    if (tail && tail.length <= 1600) renderMath(liveTailEl);
    scrollIfFollowing();
  };

  onChatChunk((chunk) => {
    if (!liveBody) return;
    if (chunk.kind === 'thinking') liveThink += chunk.text;
    else liveText += chunk.text;
    if (liveTimer !== null) return;
    liveTimer = window.setTimeout(renderLive, 120);
  });

  const notifyReply = (content: string): void => {
    if (!chatCfg.notifyOnReply || document.hasFocus()) return;
    try {
      new Notification('LM SuperApp', { body: content.slice(0, 120) || 'Reply ready' });
    } catch (err) {
      reportDebug('chat.notify', err);
    }
  };

  const save = (): void => {
    void chatsSave(
      chatId,
      chatTitleOverride ?? chatTitle(history),
      history.map(toStored),
      sampling
    ).then(() => {
      const collectionId = pendingCollectionId;
      pendingCollectionId = '';
      const finish = collectionId
        ? chatsUpdateMeta(chatId, { collectionId }).then(() => undefined)
        : Promise.resolve();
      return finish.then(() => {
        setActiveSideChat(chatId);
        refreshSideChats();
      });
    });
  };

  const bindNum = (
    el: HTMLInputElement,
    key: 'temperature' | 'topP' | 'topK',
    min: number,
    max: number
  ): void => {
    el.addEventListener('change', () => {
      const n = Number(el.value);
      if (!Number.isFinite(n) || n < min || n > max) {
        el.value = String(sampling[key]);
        return;
      }
      sampling[key] = key === 'topK' ? Math.round(n) : n;
      el.value = String(sampling[key]);
      if (history.length) save();
      syncProfileSelect();
      updateContextUsage();
    });
  };
  bindNum(tempIn, 'temperature', 0, 2);
  bindNum(topPIn, 'topP', 0, 1);
  bindNum(topKIn, 'topK', 0, 500);
  sysIn.addEventListener('change', () => {
    sampling.systemPrompt = sysIn.value;
    if (history.length) save();
    syncProfileSelect();
    updateContextUsage();
  });

  const addMsg = (kind: string, html: string): HTMLElement => {
    empty.hidden = true;
    const div = document.createElement('div');
    div.className = `msg msg-${kind} msg-in`;
    div.innerHTML = `<div class="msg-body">${html}</div>`;
    scroll.appendChild(div);
    scrollToBottom();
    return div;
  };

  const msgEl = (m: UIMsg, index: number): HTMLElement => {
    const div = document.createElement('div');
    div.className = `msg msg-${m.role}`;
    div.dataset.index = String(index);
    const body =
      m.role === 'assistant'
        ? renderMarkdown(m.versions[m.vi])
        : escapeHtml(m.versions[m.vi]);
    const think =
      m.role === 'assistant' ? thinkBlock(m.thinking?.[m.vi] ?? '', false) : '';
    const nav =
      m.versions.length > 1
        ? `<span class="msg-ver"><button class="msg-act" data-act="prev" type="button" aria-label="Older version">‹</button><span>${
            m.vi + 1
          }/${m.versions.length}</span><button class="msg-act" data-act="next" type="button" aria-label="Newer version">›</button></span>`
        : '';
    div.innerHTML = `<div class="msg-body">${think}${body}</div>
      <div class="msg-acts">
        <button class="msg-act" data-act="copy" type="button" aria-label="Copy" data-tip="Copy">${ICON_COPY}</button>
        ${
          m.role === 'assistant'
            ? `<button class="msg-act" data-act="retry" type="button" aria-label="Retry" data-tip="Retry">${ICON_RETRY}</button>`
            : `<button class="msg-act" data-act="edit" type="button" aria-label="Edit" data-tip="Edit">${ICON_EDIT}</button>`
        }
        ${nav}
      </div>
      ${statsRow(m)}`;
    return div;
  };

  const statsRow = (m: UIMsg): string => {
    const stat = m.stats?.[m.vi];
    const parts: string[] = [];
    if (m.role === 'assistant' && stat?.tps !== undefined) {
      parts.push(
        `<span class="msg-tok">${stat.approx ? '~' : ''}${stat.tps.toFixed(1)} tok/s</span>`
      );
    }
    if (m.ts) parts.push(`<span class="msg-time">${fmtTime(m.ts)}</span>`);
    return parts.length ? `<div class="msg-stats">${parts.join('')}</div>` : '';
  };

  const renderAll = (toBottom = true, animateLast = false): void => {
    const atBottom = nearBottom();
    exportBtn.disabled = !history.length;
    scroll.innerHTML = '';
    if (!history.length) {
      const p = document.createElement('p');
      p.className = 'chat-empty';
      p.id = 'chat-empty';
      p.textContent = 'Pick a model above, then send a message.';
      scroll.appendChild(p);
      empty = p;
      updateContextUsage();
      return;
    }
    history.forEach((m, i) => scroll.appendChild(msgEl(m, i)));
    if (animateLast) scroll.lastElementChild?.classList.add('msg-in');
    renderMath(scroll);
    updateContextUsage();
    if (toBottom || atBottom) scrollToBottom();
  };

  const debugBlock = (err: unknown): string =>
    isDebugEnabled()
      ? `<pre class="debug-block">${escapeHtml(String(err))}\n${new Date().toISOString()}</pre>`
      : '';

  const runCompletion = (popOnError: boolean): void => {
    setBusy(true);
    resetLive();
    const thinking = addMsg(
      'thinking',
      chatCfg.modelThinking ? '<em>Starting model / thinking…</em>' : '<em>Starting model…</em>'
    );
    liveBody = thinking.querySelector<HTMLElement>('.msg-body');
    chatSend(history.map(toFlat), chatCfg.streamReplies, sampling)
      .then((res) => {
        resetLive();
        liveBody = null;
        if (res.stopped && !res.content && !res.thinking) {
          thinking.remove();
          return;
        }
        thinking.remove();
        history.push({
          role: 'assistant',
          versions: [res.content],
          thinking: res.thinking ? [res.thinking] : undefined,
          vi: 0,
          ts: Date.now(),
          stats: [{ tps: res.tokPerSec, approx: res.approx }]
        });
        noteMeasuredContext(res);
        renderAll(true, true);
        save();
        if (!res.stopped) notifyReply(res.content);
      })
      .catch((err: unknown) => {
        resetLive();
        liveBody = null;
        reportDebug('chat.send', err);
        thinking.className = 'msg msg-error';
        thinking.innerHTML = `<div class="msg-body"><p>Chat failed — ${escapeHtml(
          err instanceof Error ? err.message : String(err)
        )}</p>${debugBlock(err)}</div>`;
        if (popOnError) history.pop();
      })
      .finally(() => {
        setBusy(false);
        scrollIfFollowing();
        input.focus();
      });
  };

  const retryAt = (index: number): void => {
    const m = history[index];
    if (!m || m.role !== 'assistant' || pending || !modelSel.getValue()) return;
    setBusy(true);
    const context = history.slice(0, index).map(toFlat);
    const body = scroll
      .querySelector(`.msg[data-index="${index}"]`)
      ?.querySelector<HTMLElement>('.msg-body');
    if (body) body.innerHTML = chatCfg.modelThinking ? '<em>Thinking…</em>' : '<em>Generating…</em>';
    resetLive();
    liveBody = body ?? null;
    chatSend(context, chatCfg.streamReplies, sampling)
      .then((res) => {
        resetLive();
        liveBody = null;
        m.versions.push(res.content);
        m.vi = m.versions.length - 1;
        m.thinking = m.thinking ?? [];
        m.thinking[m.vi] = res.thinking ?? null;
        m.ts = Date.now();
        m.stats = m.stats ?? [];
        m.stats[m.vi] = { tps: res.tokPerSec, approx: res.approx };
        save();
      })
      .catch((err: unknown) => {
        resetLive();
        liveBody = null;
        reportDebug('chat.retry', err);
      })
      .finally(() => {
        setBusy(false);
        liveBody = null;
        renderAll(false);
        input.focus();
      });
  };

  const editAt = (index: number): void => {
    const m = history[index];
    const body = scroll
      .querySelector(`.msg[data-index="${index}"]`)
      ?.querySelector('.msg-body');
    if (!m || !body) return;
    body.innerHTML = `<textarea class="msg-edit" rows="3"></textarea>
      <span class="msg-edit-btns">
        <button class="action-btn" data-act="save-edit" type="button">Save &amp; resend</button>
        <button class="action-btn" data-act="cancel-edit" type="button">Cancel</button>
      </span>`;
    const ta = body.querySelector('textarea');
    if (ta) {
      ta.value = m.versions[m.vi];
      ta.focus();
    }
  };

  const saveEdit = (index: number, msgEl_: HTMLElement): void => {
    const m = history[index];
    const ta = msgEl_.querySelector<HTMLTextAreaElement>('.msg-edit');
    const text = ta?.value.trim() ?? '';
    if (!m || !text) {
      renderAll(false);
      return;
    }
    if (text !== m.versions[m.vi]) {
      m.versions.push(text);
      m.vi = m.versions.length - 1;
    }
    history = history.slice(0, index + 1);
    renderAll();
    runCompletion(false);
  };

  scroll.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const btn = target.closest<HTMLElement>('[data-act]');
    const msgDiv = target.closest<HTMLElement>('.msg[data-index]');
    if (!btn || !msgDiv) return;
    const index = Number(msgDiv.dataset.index);
    const m = history[index];
    if (!m) return;
    switch (btn.dataset.act) {
      case 'copy':
        void navigator.clipboard.writeText(m.versions[m.vi]);
        btn.innerHTML = ICON_CHECK;
        btn.classList.add('is-done');
        setTimeout(() => {
          btn.innerHTML = ICON_COPY;
          btn.classList.remove('is-done');
        }, 1200);
        break;
      case 'prev':
        if (m.vi > 0) {
          m.vi -= 1;
          renderAll(false);
        }
        break;
      case 'next':
        if (m.vi < m.versions.length - 1) {
          m.vi += 1;
          renderAll(false);
        }
        break;
      case 'retry':
        retryAt(index);
        break;
      case 'edit':
        editAt(index);
        break;
      case 'save-edit':
        saveEdit(index, msgDiv);
        break;
      case 'cancel-edit':
        renderAll(false);
        break;
      default:
        break;
    }
  });

  const refreshModels = (): void => {
    void Promise.all([localModels(), getSettings()])
      .then(([list, s]) => {
        chatCfg = {
          streamReplies: s.streamReplies,
          notifyOnReply: s.notifyOnReply,
          showThinking: s.showThinking,
          thinkingMarkdown: s.thinkingMarkdown,
          modelThinking: s.modelThinking,
          webSearch: s.webSearch,
          contextMessages: s.contextMessages,
          ctxSize: s.ctxSize,
          dateAwareness: s.dateAwareness
        };
        chatProfiles = s.chatProfiles;
        syncToggles();
        syncProfileSelect();
        updateContextUsage();
        if (!pending && history.length) renderAll(false);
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
        modelSel.setOptions(options);
        modelSel.setValue(s.modelFile);
      })
      .catch((err: unknown) => console.error('Failed to load models:', err));
  };

  modelSel.onChange((value) => {
    patchSettings({ modelFile: value }).catch((err: unknown) =>
      console.error('Failed to save model:', err)
    );
  });

  setChatOpener((id) => {
    chatsLoad(id)
      .then((chat) => {
        chatId = id;
        pendingCollectionId = '';
        chatTitleOverride = chat.title;
        sampling = { ...DEFAULT_SAMPLING, ...chat.sampling };
        measuredContext = null;
        fillPanel();
        syncProfileSelect();
        history = chat.messages.map(toUIMsg);
        renderAll();
      })
      .catch((err: unknown) => reportDebug('chat.load', err));
  });

  setChatRenameHandler((id, title) => {
    if (id === chatId) chatTitleOverride = title;
  });

  setNewChatHandler((collectionId = '', profile?: LmSampling) => {
    history = [];
    chatId = newChatId();
    pendingCollectionId = collectionId;
    chatTitleOverride = null;
    sampling = profile ? { ...profile } : { ...DEFAULT_SAMPLING };
    measuredContext = null;
    fillPanel();
    syncProfileSelect();
    setActiveSideChat(chatId);
    refreshSideChats();
    renderAll();
    input.focus();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (pending) {
      chatStop().catch((err: unknown) => reportDebug('chat.stop', err));
      return;
    }
    const text = input.value.trim();
    if (!text) return;
    if (!modelSel.getValue()) {
      addMsg('error', '<p>Pick a model above first — a downloaded one or a local .gguf.</p>');
      return;
    }
    history.push({ role: 'user', versions: [text], vi: 0, ts: Date.now() });
    input.value = '';
    renderAll(true, true);
    runCompletion(true);
  });

  // Ctrl+Up in the input opens the inline editor on your last message —
  // only with an empty input so a half-typed draft is never discarded
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' || !e.ctrlKey || pending || input.value.trim()) return;
    const index = history.map((m) => m.role).lastIndexOf('user');
    if (index === -1) return;
    e.preventDefault();
    renderAll(false);
    editAt(index);
  });

  input.addEventListener('input', updateContextUsage);

  refreshModels();
  fillPanel();
  syncProfileSelect();
  updateContextUsage();
  onTabOpen('chat', () => {
    refreshModels();
    refreshSideChats();
  });
};
