import {
  chatsDelete,
  chatsRename,
  chatsSearch,
  chatsUpdateMeta,
  getSettings,
  patchSettings
} from '../api';
import { byId, escapeHtml } from './dom';
import { icon } from './icons';
import { mountSelect } from './select';
import { showTab } from './tabs';

const ICON_EDIT = icon('edit');
const ICON_TRASH = icon('trash');
const ICON_PIN = icon('pin');
const ICON_FOLDER = icon('folder');

const DEFAULT_SAMPLING: LmSampling = {
  temperature: 0.8,
  topP: 0.95,
  topK: 40,
  systemPrompt: ''
};

type ChatOpener = (id: string) => void;
type NewChatHandler = (collectionId?: string, profile?: LmSampling) => void;

let openChatImpl: ChatOpener | null = null;
let newChatImpl: NewChatHandler | null = null;
let renameChatImpl: ((id: string, title: string) => void) | null = null;
let activeId = '';
let collections: LmChatCollection[] = [];
let chatProfiles: LmChatProfile[] = [];
const collapsedCollections = new Set<string>();

const fmtDay = (ts: number): string =>
  ts
    ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : '';

const hideSearchOverlay = (): void => {
  byId('side-search-overlay').hidden = true;
};

const openSideChat = (id: string): void => {
  activeId = id;
  hideSearchOverlay();
  showTab('chat');
  refreshSideChats();
  openChatImpl?.(id);
};

// lets views outside the sidebar (home's "continue last chat") jump into a chat
export const openChatById = (id: string): void => {
  openSideChat(id);
};

export const setChatOpener = (fn: ChatOpener): void => {
  openChatImpl = fn;
};

export const setNewChatHandler = (fn: NewChatHandler): void => {
  newChatImpl = fn;
};

export const setChatRenameHandler = (fn: (id: string, title: string) => void): void => {
  renameChatImpl = fn;
};

export const setActiveSideChat = (id: string): void => {
  activeId = id;
};

const profileValues = (profile: LmChatProfile | undefined): LmSampling | undefined =>
  profile
    ? {
        temperature: profile.temperature,
        topP: profile.topP,
        topK: profile.topK,
        systemPrompt: profile.systemPrompt
      }
    : undefined;

const startNewChat = (collectionId = ''): void => {
  hideSearchOverlay();
  showTab('chat');
  const collection = collections.find((c) => c.id === collectionId);
  const profile = profileValues(chatProfiles.find((p) => p.id === collection?.profileId));
  newChatImpl?.(collectionId, profile);
};

let searchTimer: ReturnType<typeof setTimeout> | null = null;
let searchSeq = 0;
let refreshSeq = 0;

const searchValues = (): { query: string; date: string } => ({
  query: byId<HTMLInputElement>('side-chat-q').value.trim(),
  date: byId<HTMLInputElement>('side-chat-date').value
});

const syncSearchClear = (): void => {
  const { query, date } = searchValues();
  (byId('side-chat-clear') as HTMLButtonElement).disabled = !query && !date;
};

const renderSearchResults = (chats: LmChatSearchResult[]): void => {
  const host = byId('side-search-results');
  const { query, date } = searchValues();
  host.innerHTML = '';
  if (!chats.length) {
    host.innerHTML = `<p class="side-chat-empty">${query || date ? 'No chats match.' : 'No chats yet.'}</p>`;
    return;
  }
  const label = document.createElement('p');
  label.className = 'side-section-label';
  label.textContent = query || date ? 'Results' : 'Recent chats';
  host.appendChild(label);
  chats.slice(0, query || date ? 30 : 8).forEach((c) => {
    const row = document.createElement('div');
    row.className = 'side-chat side-search-result';
    row.role = 'button';
    row.tabIndex = 0;
    row.innerHTML =
      `<span class="side-chat-main">` +
      `<span class="side-chat-title">${c.pinned ? ICON_PIN : ''}${escapeHtml(c.title)}</span>` +
      (c.snippet ? `<span class="side-chat-snippet">${escapeHtml(c.snippet)}</span>` : '') +
      `</span>` +
      `<span class="side-chat-day">${fmtDay(c.updated)}</span>`;
    row.addEventListener('click', () => openSideChat(c.id));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSideChat(c.id);
      }
    });
    host.appendChild(row);
  });
};

const runSearch = (): void => {
  const { query, date } = searchValues();
  const seq = ++searchSeq;
  chatsSearch(query, date)
    .then((chats) => {
      if (seq !== searchSeq) return;
      renderSearchResults(chats);
    })
    .catch((err: unknown) => console.error('Failed to search chats:', err));
};

const queueSearch = (): void => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    runSearch();
  }, 180);
  syncSearchClear();
};

const clearSearch = (): void => {
  byId<HTMLInputElement>('side-chat-q').value = '';
  byId<HTMLInputElement>('side-chat-date').value = '';
  syncSearchClear();
  runSearch();
};

let editingCollectionId = '';
let editorSampling: LmSampling = { ...DEFAULT_SAMPLING };
let profileDeleteArm: number | null = null;
let collectionDeleteArm: number | null = null;

const collectionEls = (): {
  editor: HTMLElement;
  name: HTMLInputElement;
  profileName: HTMLInputElement;
  profileSave: HTMLButtonElement;
  profileDelete: HTMLButtonElement;
  temp: HTMLInputElement;
  topP: HTMLInputElement;
  topK: HTMLInputElement;
  sys: HTMLTextAreaElement;
  save: HTMLButtonElement;
  delete: HTMLButtonElement;
  cancel: HTMLButtonElement;
} => ({
  editor: byId('side-collection-editor'),
  name: byId('collection-edit-name') as HTMLInputElement,
  profileName: byId('collection-profile-name') as HTMLInputElement,
  profileSave: byId('collection-profile-save') as HTMLButtonElement,
  profileDelete: byId('collection-profile-delete') as HTMLButtonElement,
  temp: byId('collection-temp') as HTMLInputElement,
  topP: byId('collection-topp') as HTMLInputElement,
  topK: byId('collection-topk') as HTMLInputElement,
  sys: byId('collection-sys') as HTMLTextAreaElement,
  save: byId('collection-save') as HTMLButtonElement,
  delete: byId('collection-delete') as HTMLButtonElement,
  cancel: byId('collection-cancel') as HTMLButtonElement
});

let collectionProfileSel: ReturnType<typeof mountSelect> | null = null;

const fillCollectionFields = (): void => {
  const els = collectionEls();
  els.temp.value = String(editorSampling.temperature);
  els.topP.value = String(editorSampling.topP);
  els.topK.value = String(editorSampling.topK);
  els.sys.value = editorSampling.systemPrompt;
};

const syncCollectionProfiles = (selected = ''): void => {
  if (!collectionProfileSel) return;
  const current = chatProfiles.find((p) => p.id === selected);
  collectionProfileSel.setOptions([
    { value: '', label: 'Default' },
    ...chatProfiles.map((p) => ({ value: p.id, label: p.name }))
  ]);
  collectionProfileSel.setValue(current ? selected : '');
  collectionEls().profileDelete.disabled = !current;
};

const openCollectionEditor = (id = ''): void => {
  editingCollectionId = id;
  const collection = collections.find((c) => c.id === id);
  const els = collectionEls();
  els.name.value = collection?.name ?? '';
  els.delete.hidden = !id;
  els.delete.textContent = 'Delete';
  collectionDeleteArm = null;
  const profile = chatProfiles.find((p) => p.id === collection?.profileId);
  editorSampling = profile ? profileValues(profile)! : { ...DEFAULT_SAMPLING };
  fillCollectionFields();
  syncCollectionProfiles(profile?.id ?? '');
  els.profileName.value = profile?.name ?? '';
  els.editor.hidden = false;
  els.name.focus();
};

const closeCollectionEditor = (): void => {
  editingCollectionId = '';
  collectionEls().editor.hidden = true;
};

const persistCollections = (next: LmChatCollection[]): Promise<void> =>
  patchSettings({ chatCollections: next })
    .then((s) => {
      collections = s.chatCollections;
      refreshSideChats();
    })
    .catch((err: unknown) => console.error('Failed to save collections:', err));

const saveCollection = (): void => {
  const els = collectionEls();
  const name = els.name.value.trim().slice(0, 60);
  if (!name) {
    els.name.focus();
    return;
  }
  const profileId = collectionProfileSel?.getValue() ?? '';
  const next = editingCollectionId
    ? collections.map((c) =>
        c.id === editingCollectionId ? { ...c, name, profileId } : c
      )
    : [
        ...collections,
        {
          id: `col${Date.now().toString(36)}`,
          name,
          profileId,
          pinned: false
        }
      ];
  closeCollectionEditor();
  void persistCollections(next);
};

const deleteCollection = (): void => {
  if (!editingCollectionId) return;
  const els = collectionEls();
  if (collectionDeleteArm === null) {
    els.delete.textContent = 'Sure?';
    collectionDeleteArm = window.setTimeout(() => {
      els.delete.textContent = 'Delete';
      collectionDeleteArm = null;
    }, 2500);
    return;
  }
  if (collectionDeleteArm !== null) {
    clearTimeout(collectionDeleteArm);
    collectionDeleteArm = null;
  }
  const id = editingCollectionId;
  els.delete.disabled = true;
  void (async () => {
    const chats = await chatsSearch('', '');
    await Promise.all(
      chats
        .filter((c) => c.collectionId === id)
        .map((c) => chatsUpdateMeta(c.id, { collectionId: '' }))
    );
    await patchSettings({ chatCollections: collections.filter((c) => c.id !== id) }).then((s) => {
      collections = s.chatCollections;
    });
  })()
    .then(() => {
      closeCollectionEditor();
      refreshSideChats();
    })
    .catch((err: unknown) => console.error('Failed to delete collection:', err))
    .finally(() => {
      els.delete.disabled = false;
    });
};

const saveCollectionProfile = (): void => {
  const els = collectionEls();
  const name = els.profileName.value.trim().slice(0, 60);
  if (!name) {
    els.profileName.focus();
    return;
  }
  const existing = chatProfiles.find((p) => p.name.toLowerCase() === name.toLowerCase());
  const profile: LmChatProfile = {
    id: existing?.id ?? `p${Date.now().toString(36)}`,
    name,
    ...editorSampling
  };
  const next = existing
    ? chatProfiles.map((p) => (p.id === existing.id ? profile : p))
    : [...chatProfiles, profile];
  els.profileSave.disabled = true;
  void patchSettings({ chatProfiles: next })
    .then((s) => {
      chatProfiles = s.chatProfiles;
      syncCollectionProfiles(profile.id);
      els.profileName.value = profile.name;
    })
    .catch((err: unknown) => console.error('Failed to save profile:', err))
    .finally(() => {
      els.profileSave.disabled = false;
    });
};

const resetProfileDelete = (): void => {
  const els = collectionEls();
  if (profileDeleteArm !== null) {
    clearTimeout(profileDeleteArm);
    profileDeleteArm = null;
  }
  els.profileDelete.textContent = 'Delete';
};

const deleteCollectionProfile = (): void => {
  const id = collectionProfileSel?.getValue() ?? '';
  if (!id) return;
  const els = collectionEls();
  if (profileDeleteArm === null) {
    els.profileDelete.textContent = 'Sure?';
    profileDeleteArm = window.setTimeout(resetProfileDelete, 2500);
    return;
  }
  resetProfileDelete();
  const nextProfiles = chatProfiles.filter((p) => p.id !== id);
  const nextCollections = collections.map((c) =>
    c.profileId === id ? { ...c, profileId: '' } : c
  );
  void patchSettings({ chatProfiles: nextProfiles, chatCollections: nextCollections })
    .then((s) => {
      chatProfiles = s.chatProfiles;
      collections = s.chatCollections;
      syncCollectionProfiles('');
      els.profileName.value = '';
      editorSampling = { ...DEFAULT_SAMPLING };
      fillCollectionFields();
      refreshSideChats();
    })
    .catch((err: unknown) => console.error('Failed to delete profile:', err));
};

const bindCollectionEditor = (): void => {
  const els = collectionEls();
  collectionProfileSel = mountSelect(byId('collection-profile-sel'), 'Default');
  syncCollectionProfiles('');
  fillCollectionFields();

  collectionProfileSel.onChange((value) => {
    const profile = chatProfiles.find((p) => p.id === value);
    editorSampling = profile ? profileValues(profile)! : { ...DEFAULT_SAMPLING };
    els.profileName.value = profile?.name ?? '';
    els.profileDelete.disabled = !profile;
    fillCollectionFields();
  });

  const bindNum = (
    el: HTMLInputElement,
    key: 'temperature' | 'topP' | 'topK',
    min: number,
    max: number
  ): void => {
    el.addEventListener('change', () => {
      const n = Number(el.value);
      if (!Number.isFinite(n) || n < min || n > max) {
        el.value = String(editorSampling[key]);
        return;
      }
      editorSampling[key] = key === 'topK' ? Math.round(n) : n;
      el.value = String(editorSampling[key]);
    });
  };
  bindNum(els.temp, 'temperature', 0, 2);
  bindNum(els.topP, 'topP', 0, 1);
  bindNum(els.topK, 'topK', 0, 500);
  els.sys.addEventListener('change', () => {
    editorSampling.systemPrompt = els.sys.value;
  });
  els.profileSave.addEventListener('click', saveCollectionProfile);
  els.profileName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveCollectionProfile();
  });
  els.profileDelete.addEventListener('click', deleteCollectionProfile);
  els.save.addEventListener('click', saveCollection);
  els.delete.addEventListener('click', deleteCollection);
  els.cancel.addEventListener('click', closeCollectionEditor);
};

export const initSideChats = (): void => {
  byId('side-new-chat').addEventListener('click', () => startNewChat());
  byId('side-chat-search-btn').addEventListener('click', () => {
    const overlay = byId('side-search-overlay');
    overlay.hidden = !overlay.hidden;
    if (!overlay.hidden) {
      runSearch();
      byId<HTMLInputElement>('side-chat-q').focus();
    }
  });
  byId('side-search-close').addEventListener('click', hideSearchOverlay);
  byId('side-collection-add').addEventListener('click', () => openCollectionEditor());
  byId<HTMLInputElement>('side-chat-q').addEventListener('input', queueSearch);
  byId<HTMLInputElement>('side-chat-date').addEventListener('input', queueSearch);
  byId('side-chat-clear').addEventListener('click', () => {
    clearSearch();
    byId<HTMLInputElement>('side-chat-q').focus();
  });
  document.addEventListener('click', (e) => {
    const overlay = byId('side-search-overlay');
    if (overlay.hidden) return;
    const target = e.target as Node;
    if (!overlay.contains(target) && !byId('side-chat-search-btn').contains(target)) {
      hideSearchOverlay();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!byId('side-search-overlay').hidden) hideSearchOverlay();
    const target = e.target as HTMLElement;
    if (!byId('side-collection-editor').hidden && !target.closest?.('.csel.is-open')) {
      closeCollectionEditor();
    }
  });
  syncSearchClear();
  bindCollectionEditor();
  refreshSideChats();
};

const startRename = (row: HTMLElement, c: LmChatMeta): void => {
  const titleEl = row.querySelector('.side-chat-title');
  if (!titleEl) return;
  const input = document.createElement('input');
  input.className = 'side-chat-rename';
  input.type = 'text';
  input.value = c.title;
  input.maxLength = 80;
  titleEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit: boolean): void => {
    if (done) return;
    done = true;
    const title = input.value.trim();
    if (commit && title && title !== c.title) {
      void chatsRename(c.id, title)
        .then(() => {
          if (c.id === activeId) renameChatImpl?.(c.id, title);
        })
        .catch((err: unknown) => console.error('Failed to rename chat:', err))
        .finally(() => refreshSideChats());
    } else {
      refreshSideChats();
    }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
};

const askDelete = (btn: HTMLButtonElement, c: LmChatMeta): void => {
  if (!btn.classList.contains('is-armed')) {
    btn.classList.add('is-armed');
    btn.dataset.tip = 'Click again to delete';
    setTimeout(() => {
      btn.classList.remove('is-armed');
      btn.dataset.tip = 'Delete';
    }, 2500);
    return;
  }
  void chatsDelete(c.id)
    .then(() => {
      if (c.id === activeId) newChatImpl?.();
    })
    .catch((err: unknown) => console.error('Failed to delete chat:', err))
    .finally(() => refreshSideChats());
};

const closeMoveMenus = (): void => {
  document.querySelectorAll('.side-move-menu').forEach((el) => el.remove());
};

const openMoveMenu = (row: HTMLElement, c: LmChatMeta): void => {
  closeMoveMenus();
  const menu = document.createElement('div');
  menu.className = 'side-move-menu';
  const option = (id: string, name: string): string =>
    `<button type="button" data-collection="${escapeHtml(id)}"${id === c.collectionId ? ' disabled' : ''}>${escapeHtml(name)}</button>`;
  menu.innerHTML =
    option('', 'Unfiled') +
    collections.map((col) => option(col.id, col.name)).join('');
  menu.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-collection]');
    if (!btn) return;
    closeMoveMenus();
    void chatsUpdateMeta(c.id, { collectionId: btn.dataset.collection ?? '' })
      .then(() => refreshSideChats())
      .catch((err: unknown) => console.error('Failed to move chat:', err));
  });
  row.appendChild(menu);
  setTimeout(() => {
    document.addEventListener('click', closeMoveMenus, { once: true });
  }, 0);
};

const chatRow = (c: LmChatMeta): HTMLElement => {
  const row = document.createElement('div');
  row.className = `side-chat${c.id === activeId ? ' is-active' : ''}`;
  row.role = 'button';
  row.tabIndex = 0;
  row.dataset.tip = c.title;
  row.innerHTML =
    `<span class="side-chat-main">` +
    `<span class="side-chat-title">${c.pinned ? ICON_PIN : ''}${escapeHtml(c.title)}</span>` +
    `</span>` +
    `<span class="side-chat-acts">` +
    `<button class="side-chat-act${c.pinned ? ' is-on' : ''}" data-act="pin" type="button" aria-label="${c.pinned ? 'Unpin' : 'Pin'}" data-tip="${c.pinned ? 'Unpin' : 'Pin'}">${ICON_PIN}</button>` +
    `<button class="side-chat-act" data-act="move" type="button" aria-label="Move to collection" data-tip="Move to collection">${ICON_FOLDER}</button>` +
    `<button class="side-chat-act" data-act="rename" type="button" aria-label="Rename" data-tip="Rename">${ICON_EDIT}</button>` +
    `<button class="side-chat-act" data-act="del" type="button" aria-label="Delete" data-tip="Delete">${ICON_TRASH}</button>` +
    `</span>` +
    `<span class="side-chat-day">${fmtDay(c.updated)}</span>`;
  row.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.side-chat-rename')) return;
    openSideChat(c.id);
  });
  row.addEventListener('keydown', (e) => {
    if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openSideChat(c.id);
    }
  });
  row.querySelectorAll<HTMLButtonElement>('.side-chat-act').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.act === 'rename') startRename(row, c);
      else if (btn.dataset.act === 'del') askDelete(btn, c);
      else if (btn.dataset.act === 'pin') {
        void chatsUpdateMeta(c.id, { pinned: !c.pinned })
          .then(() => refreshSideChats())
          .catch((err: unknown) => console.error('Failed to pin chat:', err));
      } else if (btn.dataset.act === 'move') {
        openMoveMenu(row, c);
      }
    });
  });
  return row;
};

const sectionLabel = (text: string): HTMLElement => {
  const el = document.createElement('p');
  el.className = 'side-section-label';
  el.textContent = text;
  return el;
};

const collectionRow = (
  collection: LmChatCollection,
  count: number
): HTMLElement => {
  const collapsed = collapsedCollections.has(collection.id);
  const row = document.createElement('div');
  row.className = `side-collection${collapsed ? ' is-collapsed' : ''}`;
  row.role = 'button';
  row.tabIndex = 0;
  row.innerHTML =
    `<span class="side-collection-caret">${collapsed ? '&rsaquo;' : '&lsaquo;'}</span>` +
    `<span class="side-collection-icon">${ICON_FOLDER}</span>` +
    `<span class="side-chat-title">${collection.pinned ? ICON_PIN : ''}${escapeHtml(collection.name)}</span>` +
    `<span class="side-collection-count">${count}</span>` +
    `<span class="side-chat-acts">` +
    `<button class="side-chat-act${collection.pinned ? ' is-on' : ''}" data-act="pin" type="button" aria-label="${collection.pinned ? 'Unpin collection' : 'Pin collection'}" data-tip="${collection.pinned ? 'Unpin collection' : 'Pin collection'}">${ICON_PIN}</button>` +
    `<button class="side-chat-act" data-act="edit" type="button" aria-label="Edit collection" data-tip="Edit collection">${ICON_EDIT}</button>` +
    `<button class="side-chat-act" data-act="new" type="button" aria-label="New chat here" data-tip="New chat here">+</button>` +
    `</span>`;
  const toggle = (): void => {
    if (collapsedCollections.has(collection.id)) collapsedCollections.delete(collection.id);
    else collapsedCollections.add(collection.id);
    refreshSideChats();
  };
  row.addEventListener('click', toggle);
  row.addEventListener('keydown', (e) => {
    if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      toggle();
    }
  });
  row.querySelectorAll<HTMLButtonElement>('.side-chat-act').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.act === 'pin') {
        void persistCollections(
          collections.map((c) =>
            c.id === collection.id ? { ...c, pinned: !c.pinned } : c
          )
        );
      } else if (btn.dataset.act === 'edit') {
        openCollectionEditor(collection.id);
      } else if (btn.dataset.act === 'new') {
        startNewChat(collection.id);
      }
    });
  });
  return row;
};

export const refreshSideChats = (): void => {
  const host = byId('side-chats');
  const seq = ++refreshSeq;
  Promise.all([chatsSearch('', ''), getSettings()])
    .then(([chats, settings]) => {
      if (seq !== refreshSeq) return;
      collections = settings.chatCollections;
      chatProfiles = settings.chatProfiles;
      host.innerHTML = '';
      closeMoveMenus();
      if (!chats.length && !collections.length) {
        host.innerHTML = '<p class="side-chat-empty">No chats yet.</p>';
        return;
      }

      const knownCollections = new Set(collections.map((c) => c.id));
      const pinned = chats.filter((c) => c.pinned);
      if (pinned.length) {
        host.appendChild(sectionLabel('Pinned'));
        pinned.forEach((c) => host.appendChild(chatRow(c)));
      }

      const orderedCollections = collections
        .map((collection, index) => ({ collection, index }))
        .sort((a, b) => Number(b.collection.pinned) - Number(a.collection.pinned) || a.index - b.index)
        .map((item) => item.collection);

      orderedCollections.forEach((collection) => {
        const allMembers = chats.filter((c) => c.collectionId === collection.id);
        const members = allMembers.filter((c) => !c.pinned);
        host.appendChild(collectionRow(collection, allMembers.length));
        if (!collapsedCollections.has(collection.id)) {
          members.forEach((c) => host.appendChild(chatRow(c)));
        }
      });

      const unfiled = chats.filter(
        (c) => !c.pinned && (!c.collectionId || !knownCollections.has(c.collectionId))
      );
      if (unfiled.length) {
        if (collections.length) host.appendChild(sectionLabel('Chats'));
        unfiled.forEach((c) => host.appendChild(chatRow(c)));
      }
    })
    .catch((err: unknown) => console.error('Failed to load chats:', err));
};
