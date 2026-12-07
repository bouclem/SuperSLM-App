import {
  cancelDownload,
  downloadModel,
  downloadRepo,
  getModelDetail,
  getSettings,
  listDownloads,
  listModels,
  localModels,
  onModelProgress,
  openExternal,
  patchSettings,
  pauseDownload,
  pickGguf,
  resumeDownload
} from '../api';
import { reportDebug } from '../core/debug';
import { byId, escapeHtml } from '../core/dom';
import { fmtBytes } from '../core/format';
import { icon } from '../core/icons';
import { initMdClicks, renderMarkdown, renderMath } from '../core/markdown';
import { onTabOpen } from '../core/tabs';

const ICON_DOWNLOAD = icon('download');
const ICON_FILE = icon('file');
const ICON_HEART = icon('heart');
const ICON_STAR = icon('star');

const compact = new Intl.NumberFormat('en', { notation: 'compact' });
const DEBOUNCE_MS = 300;
const LOAD_TIMEOUT_MS = 15000;
const META_ROWS = 4;

const fmtDate = (iso: string): string =>
  iso ? new Date(iso).toLocaleDateString() : '—';

const cleanReadme = (md: string): string =>
  md
    .replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (m, t: string, u: string) =>
      /\.pdf([?#]|$)|arxiv\.org\/pdf\//i.test(u) ? m : t
    )
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const ICON_COPY = icon('copy');

const quantOf = (name: string): string | null => {
  const m = /(?:^|[.\-_])(IQ\d_XS|IQ\d|Q\d(?:_K)?_(?:XL|L|M|S|XS)|Q\d_0|Q\d|F16|F32|BF16|FP16|FP8|UD-Q\d[_A-Z]*)(?=[.\-_]|$)/i.exec(
    name
  );
  return m ? m[1].toUpperCase() : null;
};

export const mountModels = (root: HTMLElement): void => {
  root.innerHTML = `
    <div class="models">
      <header class="models-head">
        <div>
          <h1 class="page-title">Models</h1>
          <p class="models-sub">Text-generation models on Hugging Face</p>
        </div>
        <div class="models-tools">
          <button class="action-btn" id="btn-local-gguf" type="button">${ICON_FILE}<span>Local .gguf</span></button>
          <div class="sort-toggle" role="group" aria-label="Sort models">
            <button class="sort-btn is-active" data-sort="likes" type="button">Most liked</button>
            <button class="sort-btn" data-sort="downloads" type="button">Most downloaded</button>
            <button class="sort-btn" data-sort="favorites" type="button">Favorites</button>
          </div>
          <input
            id="model-search"
            class="model-search"
            type="search"
            placeholder="Search text-generation models…"
            autocomplete="off"
          />
          <!-- TODO(models): filter to GGUF-only models, bookmarks/favorites list -->
        </div>
      </header>
      <p class="model-status" id="model-status" aria-live="polite"></p>
      <ol class="model-list" id="model-list"></ol>
      <div class="model-detail" id="model-detail" hidden></div>
    </div>`;

  const search = byId<HTMLInputElement>('model-search');
  const list = byId<HTMLOListElement>('model-list');
  const status = byId<HTMLParagraphElement>('model-status');
  const detail = byId<HTMLDivElement>('model-detail');
  const localBtn = byId<HTMLButtonElement>('btn-local-gguf');
  initMdClicks(detail, (url) =>
    void openExternal(url).catch((err: unknown) => reportDebug('models.link', err))
  );
  const sortBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('.sort-btn'));

  let sort: LmModelSort = 'likes';
  let view: 'likes' | 'downloads' | 'favorites' = 'likes';
  let favoriteRepos: string[] = [];
  let currentModels: LmModelSummary[] = [];
  void getSettings()
    .then((s) => {
      sort = s.defaultModelSort;
      view = sort;
      favoriteRepos = s.favoriteModelRepos;
      sortBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.sort === view));
    })
    .catch((err: unknown) => console.error('Failed to load settings:', err));
  let loadedOnce = false;
  let requestId = 0;
  let timer = 0;
  let detailOpen = false;

  const setStatus = (text: string, isError = false): void => {
    status.textContent = text;
    status.classList.toggle('is-error', isError);
  };

  const syncFavoriteButtons = (): void => {
    root.querySelectorAll<HTMLButtonElement>('.model-fav').forEach((btn) => {
      const on = favoriteRepos.includes(btn.dataset.id ?? '');
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-label', on ? 'Unfavorite model' : 'Favorite model');
      btn.dataset.tip = on ? 'Unfavorite' : 'Favorite';
    });
  };

  const toggleFavoriteRepo = (id: string): void => {
    if (!id) return;
    const next = favoriteRepos.includes(id)
      ? favoriteRepos.filter((repo) => repo !== id)
      : [...favoriteRepos, id];
    void patchSettings({ favoriteModelRepos: next })
      .then((s) => {
        favoriteRepos = s.favoriteModelRepos;
        syncFavoriteButtons();
        if (view === 'favorites') void load();
      })
      .catch((err: unknown) => reportDebug('models.favorite', err));
  };

  const renderRows = (models: LmModelSummary[]): void => {
    currentModels = models;
    list.innerHTML = '';
    models.forEach((m, i) => {
      const li = document.createElement('li');
      li.className = 'model-row is-link';
      li.style.setProperty('--i', String(i % META_ROWS));
      li.innerHTML = `
        <span class="model-name">${escapeHtml(m.id)}</span>
        <span class="model-meta">
          <button class="icon-btn model-fav${favoriteRepos.includes(m.id) ? ' is-on' : ''}" type="button" data-id="${escapeHtml(m.id)}" aria-label="${favoriteRepos.includes(m.id) ? 'Unfavorite model' : 'Favorite model'}" data-tip="${favoriteRepos.includes(m.id) ? 'Unfavorite' : 'Favorite'}">${ICON_STAR}</button>
          <span class="model-stat">${ICON_DOWNLOAD}${compact.format(m.downloads)}</span>
          <span class="model-stat">${ICON_HEART}${compact.format(m.likes)}</span>
        </span>`;
      li.addEventListener('click', () => openDetail(m.id));
      li.querySelector<HTMLButtonElement>('.model-fav')?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFavoriteRepo(m.id);
      });
      list.appendChild(li);
    });
  };

  const load = async (): Promise<void> => {
    const id = ++requestId;
    setStatus('Loading models…');
    try {
      let models: LmModelSummary[];
      if (view === 'favorites') {
        const query = search.value.trim().toLowerCase();
        const repos = favoriteRepos.filter((repo) => !query || repo.toLowerCase().includes(query));
        const details = await Promise.all(
          repos.slice(0, 30).map((repo) => getModelDetail(repo).catch(() => null))
        );
        models = details
          .filter((d): d is LmModelDetail => d !== null)
          .map((d) => ({
            id: d.id,
            downloads: d.downloads,
            likes: d.likes,
            pipeline: d.pipeline,
            updated: d.updated
          }));
      } else {
        models = await listModels(search.value.trim(), view);
      }
      if (id !== requestId) return;
      setStatus('');
      if (!models.length) {
        setStatus(view === 'favorites' ? 'No favorite models yet.' : 'No models found.');
        currentModels = [];
        list.innerHTML = '';
        return;
      }
      renderRows(models);
    } catch (err) {
      if (id !== requestId) return;
      setStatus('Could not load models — check your connection.', true);
      reportDebug('models.list', err);
    }
  };

  const scheduleLoad = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), DEBOUNCE_MS);
  };

  // per-row download controls: progress bar + pause/resume/cancel buttons,
  // driven by models:progress events broadcast from the main process
  const ensureDlControls = (row: Element): void => {
    if (row.querySelector('.dl-progress')) return;
    row.querySelector('.dl-btn')?.remove();
    row.querySelector('.dl-error')?.remove();
    const wrap = document.createElement('span');
    wrap.className = 'dl-controls';
    wrap.innerHTML = `
      <div class="dl-progress"><div class="dl-fill"></div><span class="dl-pct">…</span></div>
      <button class="action-btn dl-ctl" type="button" data-act="pause">Pause</button>
      <button class="action-btn dl-ctl" type="button" data-act="resume" hidden>Resume</button>
      <button class="action-btn dl-ctl" type="button" data-act="cancel">Cancel</button>`;
    row.appendChild(wrap);
    wrap.querySelectorAll<HTMLButtonElement>('.dl-ctl').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = downloadId(row);
        if (!id) return;
        const act = btn.dataset.act;
        const call =
          act === 'pause' ? pauseDownload : act === 'resume' ? resumeDownload : cancelDownload;
        call(id).catch((err: unknown) => reportDebug('models.downloadCtl', err));
      });
    });
  };

  const dropDlControls = (row: Element, file: string, repo: string, label = 'Download'): void => {
    row.querySelector('.dl-controls')?.remove();
    if (row.querySelector('.dl-btn')) return;
    const btn = document.createElement('button');
    btn.className = 'action-btn dl-btn';
    btn.type = 'button';
    btn.textContent = label;
    wireDownload(btn, currentDetailId, repo, file);
    row.appendChild(btn);
  };

  const applyDlState = (row: Element, p: LmDownloadInfo): void => {
    if (p.state === 'cancelled') {
      dropDlControls(row, p.file, p.repo);
      return;
    }
    if (p.state === 'failed') {
      dropDlControls(row, p.file, p.repo, 'Retry');
      const note = document.createElement('span');
      note.className = 'dl-error';
      note.textContent = p.error ? p.error.replace(/^Error: /, '').slice(0, 120) : 'failed';
      row.appendChild(note);
      return;
    }
    ensureDlControls(row);
    const fill = row.querySelector<HTMLElement>('.dl-fill');
    const pct = row.querySelector<HTMLElement>('.dl-pct');
    const pauseBtn = row.querySelector<HTMLButtonElement>('[data-act="pause"]');
    const resumeBtn = row.querySelector<HTMLButtonElement>('[data-act="resume"]');
    const cancelBtn = row.querySelector<HTMLButtonElement>('[data-act="cancel"]');
    if (!fill || !pct || !pauseBtn || !resumeBtn || !cancelBtn) return;

    const ratio = p.total > 0 ? Math.min(p.received / p.total, 1) : 0;
    fill.style.width = `${Math.round(ratio * 100)}%`;
    pauseBtn.hidden = p.state !== 'downloading';
    resumeBtn.hidden = p.state !== 'paused';
    cancelBtn.hidden = p.state === 'verifying' || p.state === 'done';

    const bytesLabel =
      p.total > 0 ? `${fmtBytes(p.received)} / ${fmtBytes(p.total)}` : fmtBytes(p.received);

    if (p.state === 'done') {
      fill.style.width = '100%';
      pct.textContent = p.verified ? `done — ${fmtBytes(p.received)}` : `done (unverified) — ${fmtBytes(p.received)}`;
      pauseBtn.hidden = true;
      resumeBtn.hidden = true;
    } else if (p.state === 'queued') {
      pct.textContent = 'queued';
    } else if (p.state === 'paused') {
      pct.textContent = `paused — ${bytesLabel} (${Math.round(ratio * 100)}%)`;
    } else if (p.state === 'verifying') {
      pct.textContent = 'verifying…';
    } else {
      pct.textContent = p.total > 0 ? `${bytesLabel} — ${Math.round(ratio * 100)}%` : bytesLabel;
    }
  };

  const downloadId = (row: Element): string | null => {
    const file = row.getAttribute('data-file');
    const repo = row.getAttribute('data-repo');
    return file && repo ? `${repo}:${file}` : null;
  };

  // rows whose download is already running/queued/done get their controls back
  const restoreDlStates = (): void => {
    listDownloads()
      .then((infos) => {
        for (const info of infos) {
          const row = detail.querySelector(
            `[data-file="${CSS.escape(info.file)}"][data-repo="${CSS.escape(info.repo)}"]`
          );
          if (row) applyDlState(row, info);
          if (stBatchFiles.has(info.file) && info.repo === currentDetailId) {
            stStates.set(info.id, info);
          }
        }
        updateStBatchUI();
      })
      .catch((err: unknown) => reportDebug('models.downloadList', err));
  };

  let currentDetailId = '';

  // a safetensors model is a batch of files tracked as one row: stBatchFiles
  // is the file set of the open detail, stStates the latest info per file
  let stBatchFiles = new Set<string>();
  const stStates = new Map<string, LmDownloadInfo>();

  // keyed by download id (repo:file) — bare filenames like config.json
  // collide across repos
  const stKey = (file: string): string => `${currentDetailId}:${file}`;

  const updateStBatchUI = (): void => {
    const row = detail.querySelector('.dl-st-row');
    if (!row || !stBatchFiles.size) return;
    const infos = [...stBatchFiles].map((f) => stStates.get(stKey(f)));
    const started = infos.filter((i): i is LmDownloadInfo => !!i);
    if (!started.length) return; // nothing enqueued yet — keep the button

    const done = started.filter((i) => i.state === 'done').length;
    const failed = started.find((i) => i.state === 'failed');
    const active = started.find((i) => i.state === 'downloading' || i.state === 'verifying');
    const total = stBatchFiles.size;

    if (done === total) {
      row.innerHTML = `
        <span class="dl-name">${escapeHtml(currentDetailId)}</span>
        <span class="dl-done">In library</span>`;
      return;
    }

    const ratio = ((done + (active && active.total > 0 ? active.received / active.total : 0)) / total) * 100;
    const label = escapeHtml(
      failed
        ? `failed — ${failed.error ? failed.error.replace(/^Error: /, '').slice(0, 80) : 'download error'}`
        : active
          ? `${done + 1}/${total} files — ${active.file}`
          : `${done}/${total} files — queued`
    );
    row.innerHTML = `
      <span class="dl-name" data-tip="${escapeHtml(currentDetailId)}">${escapeHtml(currentDetailId)}</span>
      <span class="dl-controls">
        <div class="dl-progress"><div class="dl-fill" style="width:${Math.round(ratio)}%"></div><span class="dl-pct">${label}</span></div>
        ${failed ? '<button class="action-btn dl-st-retry" type="button">Retry missing</button>' : ''}
        <button class="action-btn dl-st-cancel" type="button">Cancel</button>
      </span>`;

    row.querySelector('.dl-st-cancel')?.addEventListener('click', () => {
      for (const file of stBatchFiles) {
        const info = stStates.get(stKey(file));
        if (info && info.state !== 'done') {
          cancelDownload(info.id).catch((err: unknown) => reportDebug('models.stCancel', err));
        }
      }
    });
    row.querySelector('.dl-st-retry')?.addEventListener('click', () => {
      startStBatch();
    });
  };

  const startStBatch = (): void => {
    if (!currentDetailId || !stBatchFiles.size) return;
    downloadRepo(currentDetailId, [...stBatchFiles])
      .then((res) => {
        if ('cancelled' in res && res.cancelled) return;
        restoreDlStates();
      })
      .catch((err: unknown) => reportDebug('models.downloadRepo', err));
  };

  const wireDownload = (
    btn: HTMLButtonElement,
    modelId: string,
    repo: string,
    file: string
  ): void => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.dl-row');
      if (!row) return;
      btn.disabled = true;
      downloadModel(modelId, repo, file)
        .then((res) => {
          if ('cancelled' in res && res.cancelled) {
            btn.disabled = false; // confirm dialog declined
            return;
          }
          if ('state' in res) applyDlState(row, res);
        })
        .catch((err) => {
          btn.disabled = false;
          reportDebug('models.download', err);
        });
    });
  };

  //TODO(models): re-download option for in-library files (corrupt recovery)
  const renderDetail = (d: LmModelDetail, downloaded: Set<string>): void => {
    const baseName = (f: string): string => f.split(/[\\/]/).pop() ?? f;
    const isDownloaded = (f: string): boolean => downloaded.has(`${d.id} — ${baseName(f)}`);

    detail.innerHTML = `
      <button class="detail-back" id="detail-back" type="button">← Back to list</button>
      <h2 class="page-title detail-title">
        ${escapeHtml(d.id)}
        <button class="icon-btn detail-copy" id="detail-copy" type="button" aria-label="Copy model name" data-tip="Copy model name">${ICON_COPY}</button>
        <button class="icon-btn model-fav detail-fav${favoriteRepos.includes(d.id) ? ' is-on' : ''}" type="button" data-id="${escapeHtml(d.id)}" aria-label="${favoriteRepos.includes(d.id) ? 'Unfavorite model' : 'Favorite model'}" data-tip="${favoriteRepos.includes(d.id) ? 'Unfavorite' : 'Favorite'}">${ICON_STAR}</button>
      </h2>
      <div class="about-list">
        <div class="about-row"><dt>Author</dt><dd>${escapeHtml(d.author)}</dd></div>
        <div class="about-row"><dt>Task</dt><dd>${escapeHtml(d.pipeline || '—')}</dd></div>
        <div class="about-row"><dt>Library</dt><dd>${escapeHtml(d.library || '—')}</dd></div>
        <div class="about-row"><dt>Downloads</dt><dd>${compact.format(d.downloads)}</dd></div>
        <div class="about-row"><dt>Likes</dt><dd>${compact.format(d.likes)}</dd></div>
        <div class="about-row"><dt>Updated</dt><dd>${fmtDate(d.updated)}</dd></div>
      </div>
      ${d.files.length ? `
        <h3 class="section-title">GGUF files${d.files.some((f) => f.repo !== d.id) ? ` <small>(includes ${escapeHtml(d.id)}-GGUF)</small>` : ''}</h3>
        <ul class="dl-list">
          ${d.files.map((f) => {
            const q = quantOf(f.name);
            return `
            <li class="dl-row" data-file="${escapeHtml(f.name)}" data-repo="${escapeHtml(f.repo)}">
              ${q ? `<span class="dl-quant">${escapeHtml(q)}</span>` : ''}
              <span class="dl-name" data-tip="${escapeHtml(f.repo === d.id ? f.name : `${f.repo}/${f.name}`)}">${escapeHtml(f.name)}</span>
              <span class="dl-size">${fmtBytes(f.size)}</span>
              ${
                isDownloaded(f.name)
                  ? '<span class="dl-done">In library</span>'
                  : `<button class="action-btn dl-btn" type="button" data-repo="${escapeHtml(f.repo)}" data-dl="${escapeHtml(f.name)}">Download</button>`
              }
            </li>`;
          }).join('')}
        </ul>` : ''}
      ${d.safetensors ? `
        <h3 class="section-title">Safetensors <small>python backend — runs directly, no conversion</small></h3>
        <ul class="dl-list">
          <li class="dl-row dl-st-row">
            <span class="dl-quant">ST</span>
            <span class="dl-name" data-tip="${escapeHtml(d.id)}">${escapeHtml(d.id)} — ${d.safetensors.files.length} files</span>
            <span class="dl-size">${fmtBytes(d.safetensors.totalSize)}</span>
            ${
              downloaded.has(d.id)
                ? '<span class="dl-done">In library</span>'
                : '<button class="action-btn dl-st-btn" type="button">Download (safetensors)</button>'
            }
          </li>
        </ul>
        ${
          d.safetensors.needsRemoteCode
            ? '<p class="detail-more">This model ships custom python modeling code — it only runs if you enable "Trust remote code" in Settings &gt; Backend.</p>'
            : ''
        }` : ''}
      <h3 class="section-title">Description</h3>
      <div class="changelog detail-desc">${d.readme ? renderMarkdown(cleanReadme(d.readme)) : '<p>No description available.</p>'}</div>
      ${d.readmeTruncated ? '<p class="detail-more">Showing the beginning of the model card — full text on huggingface.co.</p>' : ''}`;

    byId<HTMLButtonElement>('detail-back').addEventListener('click', closeDetail);
    byId<HTMLButtonElement>('detail-copy').addEventListener('click', () => {
      const btn = byId<HTMLButtonElement>('detail-copy');
      void navigator.clipboard.writeText(d.id);
      btn.innerHTML = icon('check');
      btn.classList.add('is-done');
      setTimeout(() => {
        btn.innerHTML = ICON_COPY;
        btn.classList.remove('is-done');
      }, 1200);
    });
    detail.querySelector<HTMLButtonElement>('.detail-fav')?.addEventListener('click', () => {
      toggleFavoriteRepo(d.id);
    });
    currentDetailId = d.id;
    stBatchFiles = new Set((d.safetensors?.files ?? []).map((f) => f.name));
    detail.querySelectorAll<HTMLButtonElement>('.dl-btn').forEach((btn) => {
      wireDownload(btn, d.id, btn.dataset.repo ?? d.id, btn.dataset.dl ?? '');
    });
    detail.querySelector<HTMLButtonElement>('.dl-st-btn')?.addEventListener('click', (e) => {
      (e.target as HTMLButtonElement).disabled = true;
      startStBatch();
    });
    restoreDlStates();
    renderMath(detail);
    detail.scrollTop = 0;
  };

  const openDetail = (id: string): void => {
    detailOpen = true;
    list.hidden = true;
    status.hidden = true;
    detail.hidden = false;
    detail.innerHTML = `
      <button class="detail-back" id="detail-back" type="button">← Back to list</button>
      <p class="model-status">Loading…</p>`;
    byId<HTMLButtonElement>('detail-back').addEventListener('click', closeDetail);
    Promise.all([
      getModelDetail(id),
      localModels().catch(() => [] as LmLocalModel[])
    ])
      .then(([d, local]) => renderDetail(d, new Set(local.map((m) => m.name))))
      .catch((err) => {
        detail.innerHTML = `
          <button class="detail-back" id="detail-back" type="button">← Back to list</button>
          <p class="model-status is-error">Could not load model details.</p>`;
        byId<HTMLButtonElement>('detail-back').addEventListener('click', closeDetail);
        reportDebug('models.detail', err);
      });
  };

  const closeDetail = (): void => {
    detailOpen = false;
    detail.hidden = true;
    list.hidden = false;
    status.hidden = false;
  };

  onModelProgress((p) => {
    if (stBatchFiles.has(p.file) && p.repo === currentDetailId) {
      stStates.set(p.id, p);
      updateStBatchUI();
    }
    if (!detailOpen) return;
    const row = detail.querySelector(
      `[data-file="${CSS.escape(p.file)}"][data-repo="${CSS.escape(p.repo)}"]`
    );
    if (!row) return;
    applyDlState(row, p);
  });

  localBtn.addEventListener('click', () => {
    pickGguf()
      .then((paths) => {
        if (paths?.length) {
          setStatus(`Added ${paths.length} file${paths.length === 1 ? '' : 's'} to your library.`);
        }
      })
      .catch((err) => reportDebug('models.pickGguf', err));
  });

  sortBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = (btn.dataset.sort ?? 'likes') as 'likes' | 'downloads' | 'favorites';
      if (next === view) return;
      view = next;
      if (next !== 'favorites') sort = next;
      sortBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      void load();
    });
  });

  search.addEventListener('input', scheduleLoad);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void load();
  });

  onTabOpen('models', () => {
    if (loadedOnce || detailOpen) return;
    loadedOnce = true;
    window.setTimeout(() => {
      if (requestId === 0 && status.textContent === 'Loading models…') {
        setStatus('Still loading — the Hugging Face API can be slow.', true);
      }
    }, LOAD_TIMEOUT_MS);
    void load();
  });
};
