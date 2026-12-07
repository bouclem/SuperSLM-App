# LM SuperApp

A desktop superapp for language models (LMs), built with Electron.

## Status

v0.3.9 — LM SuperApp. Home dashboard (stat tiles, continue-last-chat tile + recent
downloads row — all local state), Models (HF sort + search, detail panel, repo favorites,
queued GGUF downloads with pause/resume/cancel + sha256 verification to
`~/.lmsuperapp/models/`, safetensors batch downloads, local .gguf picker), Chat (custom model select
with favorite local/downloaded models first, chat history in `~/.lmsuperapp/chats/` with a
search overlay (text/date filters + snippets), pinned conversations, collections that group chats
and apply a shared chat profile to newly created chats inside them, per-chat sampling params +
system prompt, reusable chat profiles for those sampling values, a composer context-usage meter
(live estimate corrected by backend prompt usage), Markdown export of conversations, streaming
replies with a stop button and a collapsible model-thinking block, input-row toggles for model
thinking and internet search, optional markdown rendering in thinking, date awareness injection,
model-decided web search, real inference via llama.cpp or the python backend), Compare (two lanes
with independent model/thinking/search toggles, shared composer, parallel same-model generation or
sequential different-model generation, streaming per lane, separate saved history in
`~/.lmsuperapp/comparisons/`), custom themed
tooltips instead of native hover tooltips, Library (local files +
downloads with gguf/safetensors badges, favorites, model-folder picker), Finetune and Export
(placeholders via "+" menu), and Settings (General, Backend, Theme, Changelog, Debug) via the
sidebar gear. Five themes, text size, fullscreen, debug, devtools,
modelFile, localFiles, confirmDownload, idleStopMinutes, backendBuild,
streamReplies, showThinking, thinkingMarkdown, modelThinking, webSearch, notifyOnReply, contextMessages,
confirmOnClose, defaultModelSort,
backendPort, ctxSize, gpuLayers, threads, allowRemoteCode, dateAwareness,
updateChannel, skippedUpdate, chatProfiles, chatCollections, favoriteModels and favoriteModelRepos
persist to `~/.lmsuperapp/settings.json`. App icon in
`icons/` (regenerate via `node scripts/gen-icon.mjs`).
Two inference engines, routed by model type: `.gguf` files go to
`src/llamacpp.ts` managing `llama-server` on a configurable port (default 8391), safetensors
model folders go to `src/pybackend.ts` spawning `src/backend/server.py`
(torch + transformers, port 8392, asar-unpacked in packaged builds) — one
engine at a time, switching types stops the other. Both speak the same
OpenAI-compatible wire format, so `src/oai.ts` is the single shared chat
client (SSE streaming, think-tag splitting, thinking-disabled artifact filtering,
per-request `reasoning_effort` / `chat_template_kwargs` for disabling thinking). Each engine gets a random
per-run api key, /health polling, idle auto-stop and graceful shutdown.
`src/backend/server.py` loads `AutoModelForCausalLM` bf16/fp32 by device,
streams via `TextIteratorStreamer`, and only executes custom repo modeling
code when the "Trust remote code" setting is on. Install
button pulls the latest llama.cpp Windows release from GitHub into
`~/.lmsuperapp/bin`, verifying the zip against the release asset's sha256
digest before extracting. `src/downloads.ts` is the download manager:
queue (one active at a time), pause/resume via HTTP Range on `.part` files,
sha256 verification against HF blob metadata, events broadcast to all
windows. `settings.json` carries a `settingsVersion` with a migration
chain. The window denies navigation away from the local app and
`window.open` popups. `src/updater.ts` wires electron-updater against the
GitHub repo's releases (packaged builds only): background checks + download,
restart-or-later banner, install-on-quit, per-version skip, stable/nightly
channel via electron-updater `channel` + `allowPrerelease`. Renderer is modular: core/api/views.

## Stack

- Electron + TypeScript, no framework
- `src/*.ts` (main, preload, settings) compile to `out/` via `tsc` (CommonJS)
- `src/renderer/**/*.ts` is type-checked by `tsc` then bundled by **esbuild**
  into `src/renderer/app.js` (IIFE) — ES modules in source, one file served
- `src/renderer/index.html` is the shell; views render their own markup

## Architecture

- `src/main.ts` — `BrowserWindow` (sandboxed, context isolation on, node
  integration off, navigation/popups locked down); IPC: `app:info`,
  `app:changelog`, `settings:get`,
  `settings:patch` / `settings:export` / `settings:import` (validated JSON
  round-trip via save/open dialogs), `dialog:pickGguf`, `window:fullscreen`,
  `window:devtools`,
  `models:list` / `models:detail` / `models:download*` (proxies Hugging Face,
  download queue control, `models:progress` events), `models:delete`
  (path-validated delete inside the models dir), `backend:*`,
  `chats:list/search/save/load/rename/delete/export/updateMeta`,
  `compare:run/list/save/load/rename/delete` (plus `compare:chunk` stream events)
- `src/downloads.ts` — download manager: queue, pause/resume/cancel via
  HTTP Range on `.part` files, sha256 verification against HF metadata
- `src/llamacpp.ts` — llama.cpp backend: locates `llama-server`, spawns it
  with the selected model on port 8391, reports status
- `src/pybackend.ts` — python backend lifecycle: finds python on PATH, checks
  torch/transformers/safetensors deps (cached), spawns `server.py` on port
  8392, surfaces model-load errors from `/health`
- `src/oai.ts` — shared OpenAI-compatible chat client (SSE streaming,
  think-tag splitting, thinking-disabled artifact filtering, per-backend abort) used by both engines
- `src/websearch.ts` — keyless DuckDuckGo HTML search helper and leading-position
  parsing of model-emitted `<search>query</search>` requests; results are timeout-bound,
  size-limited and injected as untrusted reference data
- `src/backend/server.py` — transformers inference server: stdlib HTTP,
  `AutoModelForCausalLM` + `TextIteratorStreamer`, bearer auth, abort-aware
  generation, `trust_remote_code` only behind its flag
- `src/settings.ts` — `~/.lmsuperapp/` init, `settings.json` load/patch,
  versioned schema + migrations
- `src/updater.ts` — electron-updater wrapper: startup check (packaged only),
  state broadcast on `update:state`, install-on-quit unless the version was
  skipped, no-op in dev
- `src/preload.ts` — exposes `window.lmsuperapp` via `contextBridge`
- `src/renderer/api.ts` — typed wrappers over `window.lmsuperapp`
- `src/renderer/core/` — `dom.ts` (byId, escapeHtml), `tabs.ts` (router +
  `onTabOpen` lazy hooks), `markdown.ts` (md + KaTeX + footnotes + task/nested
  lists), `highlight.ts` (highlight.js core + curated languages for fenced
  code), `select.ts` (custom dropdown, arrow-key nav), `theme.ts` (apply +
  persist), `tooltip.ts` (themed hover/focus tooltips), `debug.ts` (debug flag
  + recent-error log emitting `lmsuperapp:debug`), `updates.ts` (restart-to-update banner)
- `src/renderer/views/` — `home.ts`, `models.ts`, `chat.ts`, `compare.ts`,
  `library.ts`, `finetune.ts`, `export.ts`, `settings.ts` — each
  `mount(root)` renders markup into its tab section and wires its own events
- `src/renderer/styles/` — `base.css` (theme vars, shell, sidebar, shared),
  one stylesheet per view (`home.css`, `models.css`, `chat.css`, `compare.css`,
  `library.css`, `settings.css`)
- `src/renderer/icons/` — shared SVG icon set (stroke style, 24x24)
- `src/renderer/global.d.ts` — ambient types: `window.lmsuperapp`, settings, models
- `src/renderer/app.ts` — bootstrap: mounts views, initTabs/initTheme, applies
  saved theme, fills footer version

## User storage

`~/.lmsuperapp/settings.json` — validated app settings, chat profiles, collections,
and favorite-model lists, created on first run.
`~/.lmsuperapp/chats/` — normal conversation JSON files, including pinned/collection metadata.
`~/.lmsuperapp/comparisons/` — comparison conversation JSON files, separate from normal chats.
`~/.lmsuperapp/models/<org>/<name>/` — downloaded GGUF files and safetensors model folders.
`~/.lmsuperapp/bin/` — optional place for `llama-server` binary.

## Run

```
npm install
npm start    # tsc (main) + tsc typecheck (renderer) + esbuild bundle + electron
npm run dist # same build, then electron-builder → dist/LM-SuperApp-Setup-<ver>.exe
```

## Packaging & nightly

electron-builder (config in `package.json` → `build`) packages `out/`,
`src/renderer/`, `src/backend/`, `docs/CHANGELOG.md` and the app icon into a
NSIS installer. The NSIS artifact name is spaceless
(`LM-SuperApp-Setup-<version>.exe`) so the installer, `latest.yml` and
manually uploaded GitHub asset names cannot diverge. `.github/workflows/nightly.yml` runs nightly (cron + manual):
skips when HEAD equals the newest legacy `nightly-*` or semver `v*-nightly.*`
tag, otherwise versions the build `<package.json version>-nightly.<run-number>`
(monotonic, so semver update comparison works), builds the `.exe`, verifies
that `latest.yml` references existing spaceless assets, generates
`SHA256SUMS.txt`, and publishes a
GitHub prerelease tagged `v<package.json version>-nightly.<run-number>` with the exe, checksums, `latest.yml`
and blockmaps — the yml is what electron-updater reads to discover updates.
The tag itself must stay semver: electron-updater ignores non-semver release
tags before looking at `latest.yml`.

## Direction

New tab: add an empty `<section class="tab" id="tab-name">`, a `data-tab="name"`
nav button, a `views/name.ts` with `mount(root)`, and mount it in `app.ts`.
New settings page: menu item + page inside `views/settings.ts`. New persisted
setting: extend `LmSettings` in `src/settings.ts` and patch via
`settings:patch`.
