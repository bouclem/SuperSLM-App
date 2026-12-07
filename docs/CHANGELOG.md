# Changelog

## 0.3.9 - 2026-12-07

- Chat search is now a sidebar button opening a small overlay with text search, exact-date filtering, snippets, clear/close controls, and recent chats when unfiltered
- Pinned conversations: sidebar chat rows can be pinned/unpinned and pinned chats appear in a dedicated top section; pin state is stored in each chat file and survives later auto-saves
- Collections: folder-like sidebar groups for conversations, with create/edit/collapse/pin/delete actions and per-collection "new chat"; chats can be moved between collections or back to Unfiled, deleting a collection unfiles rather than deletes its chats, and each chat belongs to at most one collection
- Collections reuse the shared chat profiles: choosing one of your saved profiles makes newly created chats in that collection copy its temperature / top-p / top-k / system prompt (existing or moved-in chats keep their own settings)
- Favorite models: Library rows can favorite local/downloaded models, favorites sort first in the Chat model picker, Hugging Face model rows/details can be favorited, and Models gained a Favorites view
- New Compare tab in More: two lanes with independent model, thinking and internet-search toggles share one composer; same-model comparisons are sent in parallel through one backend (the python backend may serialize them internally) while different models run sequentially because backends are single-model processes
- Comparisons stream per lane, can be stopped, continue across turns, and are saved separately in `~/.lmsuperapp/comparisons/` with reopen/rename/delete history inside the Compare tab
- Context usage moved from the chat settings panel into a real labeled bar at the left of the message composer, compacting only in narrow windows
- Fixed small-window chat layout: flex minimum-height constraints now keep the top model picker and composer visible while only the message history scrolls; the chat model picker and composer controls shrink instead of overflowing

## 0.3.8 - 2026-12-06

- Fixed nightly installer auto-update downloads failing with 404: Windows installer artifacts now use a deterministic spaceless name so the exe, `latest.yml` and GitHub asset names match, and the nightly workflow fails if `latest.yml` references a missing or whitespace-containing asset
- Fixed llama.cpp updates reappearing after a successful install: current `--version` output (`version: 1.1.1-dev (build 13034, ...)`) is parsed by its real build number instead of misreading semver digits as `b1`, and update availability compares build numbers numerically
- Chat search in the sidebar: search titles and message text with result snippets, filter by exact chat date, combine both filters, or clear them to show all chats; rename/delete/open actions still work in filtered results
- `package-lock.json` root metadata is synchronized with the app version/license, and future version instructions require keeping it in sync

## 0.3.7 - 2026-12-06

- Fixed thinking-disabled replies leaking orphaned `</think>` artifacts from reasoning-trained models (notably LFM3): stray closing tags are filtered in streamed and non-streamed replies while proper leading reasoning blocks remain separated
- Fixed web search breaking when a model emits a valid search request then incorrectly continues answering: the malformed first attempt is suppressed, the search still runs, and the follow-up receives a clean canonical request
- Fixed web search forcing streaming internally even when "Stream replies" was off
- Context usage meter in the "This chat" panel: estimated live as you type (`~`), then corrected from backend-reported prompt usage after each reply — both backends now report `prompt_tokens` (exact for llama.cpp and the python backend, prompt-only in python streaming)
- Export chat: a header button saves the conversation as a Markdown file through a save dialog, with thinking sections included as collapsed `<details>` blocks
- Chat profiles: reusable presets for temperature / top-p / top-k / system prompt, saved in settings. The panel offers built-in Default and Custom plus your saved profiles — applying one copies its values into the chat (chats keep their own copy), and custom profiles can be saved, overwritten by name, and deleted (two-click confirm)

## 0.3.6 - 2026-12-06

- Custom themed tooltips replace the native Windows/browser tooltip on hoverable controls and text, with keyboard-focus support and reduced-motion-friendly transitions
- The chat brain toggle now controls generation itself instead of only hiding or showing reasoning: on by default, persisted, and when off the request sends `reasoning_effort: none` plus `enable_thinking: false` through `chat_template_kwargs` for both llama.cpp and the python backend. Models whose chat templates do not support those switches may ignore them
- Thinking display remains separate: Settings > General > Chat still controls whether saved reasoning is shown
- License changed from MIT to Apache-2.0

## 0.3.5 - 2026-12-03

- Fixed nightly auto-update discovery: nightly release tags are now semver (`v<base>-nightly.<run>`) instead of `nightly-<sha>`, and the updater sets both the electron-updater channel and `allowPrerelease`. Already-published `nightly-<sha>` releases remain invisible to electron-updater; only nightlies produced after this change are detectable. The stable channel still needs a real non-prerelease GitHub release
- Fixed markdown separators: `---`, `***` and `___` now render as horizontal rules instead of plain text
- Fixed scrolling while a reply generates: streaming no longer forces the chat back to the bottom; auto-follow continues only when you are already near the bottom
- Reduced micro-freezes during long streaming replies: markdown is rendered incrementally and throttled instead of reparsing and rebuilding the whole reply every animation frame
- New "Markdown in thinking" setting (off by default): finished thinking blocks can render as markdown instead of plain text
- New model-decided internet search (off by default): when enabled, the model may emit a search request, the main process performs a small keyless DuckDuckGo HTML search, and the results are injected as untrusted reference data for a follow-up answer. Small local models may use the format inconsistently
- Chat input gained two compact toggles: brain for showing model thinking and globe for internet search; both persist as settings

## 0.3.4 - 2026-12-02

- Fixed the multi-second freezes when clicking buttons: backend status checks ran `spawnSync` in the main process — a python probe on *every* status call plus a torch-import deps check every time its 60s cache expired (importing torch takes seconds). While blocked, the whole app's IPC stalled no matter what you clicked. Python/binary lookups are now memoized for the session, and the deps check probes asynchronously in the background — status reads never spawn processes anymore (Settings shows "checking…" until the first probe lands)
- Fixed the model misreading dates: date awareness injected numeric dates (`02/12/2026`) which models read as MM/DD — now written with the month as a word (`23:59 on 2 December 2026`), unambiguous in any locale
- Download progress is actually readable: the bar was a fixed 120x18px strip with 10.5px text — downloading rows now expand to a full-width bar showing real bytes and percent (`1.2 GB / 4.1 GB — 29%`), and finished rows show the total size

## 0.3.3 - 2026-12-02

- Home picks up activity (implements the longstanding `TODO(home)`): a "Continue last chat" tile jumps straight into your most recent conversation, and a Recent downloads row lists the newest models in your library — all read from local state only (chat files, file mtimes); nothing is tracked beyond what the app already stores, and nothing is sent anywhere
- Real auto-update via electron-updater: the packaged app checks GitHub releases on startup and downloads updates in the background; when one is ready a banner offers "Restart now" or "Later" — and simply closing the app installs it either way. "Skip version" refuses an update entirely: it won't install on quit and the choice is remembered across restarts until a newer version appears
- New "Updates" section in Settings > General: stable/nightly channel radio (stable by default, nightly opts into prerelease builds), live download progress, and a Check now button. Note: the stable channel finds nothing until a non-prerelease GitHub release exists
- Nightly workflow now ships what auto-update needs to function: `latest.yml` and the blockmaps are attached to every nightly release, and nightly versions use the monotonic CI run number (`-nightly.<run>`) instead of a commit sha — shas don't sort, so semver comparison could never recognize a newer nightly as an update
- Internal: the local model scan now reports file mtimes (drives Recent downloads)

## 0.3.2 - 2026-12-02

- Safetensors models run directly — no conversion: a python backend (`src/backend/server.py`, torch + transformers) serves the same OpenAI-compatible interface llama-server does, and the app routes by model type automatically — `.gguf` file → llama.cpp, model folder → python, one engine at a time (switching types stops the other so both never hold GPU memory)
- Models without GGUFs are downloadable now: the model detail shows a "Safetensors" section with a single batch download (weights + config + tokenizer + custom `.py` modeling files, sizes summed, already-verified files skipped on retry) going through the same queue/pause/cancel/sha256 machinery as GGUFs
- Library detects safetensors model folders alongside GGUFs with backend-type badges (gguf/safetensors), and "Add model folder…" adds safetensors models already on disk elsewhere — validated as real model folders, never copied
- New setting "Trust remote code" (default **off**) gates `trust_remote_code` for repos shipping custom python modeling code — the detail page warns when a model needs it, and toggling it restarts a running python backend
- Date awareness: the model is told when the conversation started and when your latest user message was sent ("23:59 the 01/12/2026" format), injected into the system context — user messages only, controlled by the new "Date awareness" setting (default **on**)
- Settings &gt; Backend shows both engines: llama.cpp as before plus python backend status (python found on PATH, torch/transformers/safetensors dependency check, running model, load errors)
- Internal: the chat client (SSE streaming, think-tag splitting, usage stats) is now a shared module driving both backends instead of llama.cpp-only code
- Delete works for safetensors folders too — only folders that really look like models (config.json + weights) inside the models dir are deletable

## 0.3.1 - 2026-12-01

- Ctrl+Up in the chat input opens the inline editor on your last message (implements the longstanding TODO) — only fires on an empty input so a half-typed draft is never discarded
- GGUF files already in your library now show an "In library" pill in the model detail instead of a Download button — no more accidental re-downloads
- Error text is actually red now: the `.is-error` class used by model/status messages was never styled, so failures looked identical to normal text
- Little animation pass: new messages slide in, settings pages fade like tabs do, entrance easings switched to refined cubic-bezier curves, and the whole app now respects `prefers-reduced-motion`
- Download error notes use the theme `--err` color instead of a hardcoded red
- TODO gardening: completed TODOs removed, new ones planted (resume downloads after app restart, safetensors backend in 0.3.2, re-download option, backend-type badges)

## 0.3.0 - 2026-12-01

- Downloads are a real queue now: one active download at a time, pause/resume (HTTP Range, partial files survive in `.part`) and cancel buttons on every progress bar, downloads keep running when you leave the model detail, and reopening the detail restores their state
- Every GGUF download is sha256-verified against Hugging Face metadata before landing in your library — a mismatch deletes the file and marks the row failed (with a Retry button); "done (unverified)" shows when HF publishes no hash
- Library: Delete button for downloaded models — confirm dialog, stops the backend and clears the selection if the model was in use, prunes the emptied org/model folders
- `settings.json` is now versioned (`settingsVersion`) with a migration chain; the legacy `~/.superslm` path remap became the v1→v2 migration, and files written by newer app versions round-trip unknown keys
- Security: the llama.cpp install zip is verified against the sha256 digest GitHub publishes for each release asset — missing or mismatched digest refuses the install and deletes the zip (it is extracted and executed, so tampering means RCE)
- Security: llama-server now launches with a random per-run `--api-key` and the app authenticates every request — other local processes or websites hitting 127.0.0.1 can no longer drive your backend
- Security: PowerShell `Expand-Archive` paths are single-quote escaped (command-string injection hardening)
- Security: the window blocks navigation away from the local app and denies `window.open` popups
- Security: `escapeHtml` now escapes quotes too — attribute interpolation of HF filenames/model data can no longer be broken out of (XSS → IPC chain closed)
- Nightly releases ship `SHA256SUMS.txt` next to the installer
- Fixed IDEs red-squiggling the ambient `Lm*` types in renderer files — editors only auto-discover configs named exactly `tsconfig.json`, so a small `src/renderer/tsconfig.json` now extends the web config for editor resolution (build unchanged)

## 0.2.4 - 2026-11-11

- Settings import/export (Settings > General > Settings file): Export writes `settings.json` via a save dialog, Import loads one back — every field validated by the normal settings rules and applied live (theme, text size, fullscreen, backend launch params)
- Markdown upgrades in replies, descriptions and the changelog: nested lists (mixed `ul`/`ol` by indent), task lists (`- [ ]` / `- [x]` with checkboxes), footnotes (`[^id]` refs scroll to the definition and back), and syntax highlighting in fenced code blocks via highlight.js (language taken from the fence, e.g. ` ```python `)
- Custom dropdowns are keyboard-driven now: open with ↓/Enter/Space, ↑/↓ moves the highlight (wraps), Home/End jumps, Enter/Space picks, Esc closes, Tab dismisses
- Fixed llama.cpp "Update to bXXXX" staying after a successful update — the installed-version cache only keyed on the binary path, not its mtime, so a replaced binary kept reporting the old version
- Nightly installer is versioned from `package.json` (`<version>-nightly.<sha>`) instead of the hardcoded `0.2.0`, so the exe name tracks the real version
- Installer no longer force-creates a desktop shortcut (`createDesktopShortcut: false`); start-menu entry stays

## 0.2.3 - 2026-11-10

- Stop generation: while a reply is generating, the send button becomes a stop square — stopping aborts the request and keeps the partial reply (works streamed or not)
- New setting: Show model thinking (Settings > General > Chat, on by default) — reasoning models (`reasoning_content` or `<think>` tags) get a collapsible thinking block, live while generating and saved with each reply
- Backend page shows the installed llama.cpp version and the latest GitHub release; the button now reads Install / Update / Reinstall instead of always "Install llama.cpp"
- Fixed cramped spacing between the theme list and the Text size section in Settings
- Installer: settings in `~/.lmsuperapp/` survive updates (they live outside the install dir), and a desktop shortcut the user deleted is no longer recreated on update

## 0.2.2 - 2026-10-28

- Backend port is now a setting (Settings > Backend > Launch parameters, default 8391) — llama-server no longer hardcodes 8391
- Launch parameters in Settings > Backend: port, context size (`--ctx-size`), GPU layers (`--n-gpu-layers`, -1 = auto), threads (`--threads`, 0 = auto); changing them stops a running backend so the next start picks them up
- Per-chat sampling: an openable panel on the right of the chat view with temperature, top-p, top-k and a system prompt — saved inside each chat's JSON and sent with every request
- Graceful backend shutdown: stop sends SIGTERM first, force-kills only after a 3s timeout, and quitting the app now stops a running llama-server instead of orphaning it
- Sidebar chats get hover actions: rename (inline edit) and delete (two-click confirm); deleting the open chat starts a fresh one, and renamed titles survive later auto-saves

## 0.2.1 - 2026-10-05

- Chat replies stream live — tokens appear as the model writes (SSE via llama-server)
- New settings: Stream replies, Notify on reply (desktop notification when a reply lands while unfocused), Messages in context (1–100, was fixed at 20), Confirm on close while generating, Default model sort
- UI feedback pass: send button spins while generating, all copy buttons flash a check, buttons press in, tabs/dropdowns animate in, thinking bubble pulses
- Renamed internals SLM → LM: bridge `window.lmsuperapp`, `Lm*` types, data dir `~/.lmsuperapp` (auto-migrates `~/.superslm` and remaps stored model paths)
- Fixed Settings: a missing `</div>` nested the Theme/Backend/Changelog/Debug pages inside General so only General worked
- TODO comments planted across the codebase marking planned work

## 0.2.0 - 2026-10-03

- New Export tab in the `+` More menu (placeholder — later: publish to Hugging Face, convert to GGUF)
- The app can now be packaged to a Windows installer: `npm run dist` produces `dist/LM SuperApp Setup 0.2.0.exe` — run LM SuperApp directly, no `npm start` needed
- Nightly builds on GitHub Actions: every night it checks for new commits (skips if none), builds the `.exe` on Windows, and publishes a prerelease named `nightly-<commit>` (e.g. `nightly-2225b90`), versioned `0.2.0-nightly.<commit>`

## 0.1.10 - 2026-10-03

- Downloads actually show: model detail now lists GGUFs in subfolders AND the companion `*-GGUF` repo (was empty for most models)
- Quant badges on downloadable files (Q4_K_M, Q8_0, IQ4_XS, F16…)
- LaTeX math in replies & descriptions renders as real formulas via KaTeX (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`)
- PDF links (`.pdf`, arXiv `/pdf/`) open in your browser
- Copy button on every code block; copy button next to the model name in detail
- Model description is centered (760px column)
- Fixed weird descriptions: 4-space indented code blocks and `~~~` fences now render as code
- New `src/backend/` folder — future home for Python-powered features (finetune & co)
- All UI icons now load from `src/renderer/icons/` (esbuild text imports) instead of duplicated inline SVGs; app icon moved to root `icons/`
- MIT license (Sqersters)

## 0.1.9 - 2026-10-03

- Assistant replies render markdown (bold, lists, code, tables) instead of raw `**`
- Hover actions under each bubble: copy, retry (assistant), edit & resend (user)
- Message versions: retry/edit keep the old answer/input — browse them with the ‹ n/m › arrows; versions persist in the saved chat
- Generation speed shown under assistant replies (tok/s, always visible; `~` when estimated)
- Message timestamps under each bubble (shown on hover)

## 0.1.8 - 2026-10-03

- Renamed the app to LM SuperApp (window title, sidebar, package name)
- Chat: custom styled model dropdown replacing the ugly native select
- Chat history: conversations auto-save to `~/.superslm/chats/`; sidebar lists them under the nav with a "+ New chat" button — click one to reload it
- Chat layout: centered 960px conversation column, larger 16px bubbles, input and controls scaled up
- Home is now a small dashboard: greeting + tiles for library count, active model, backend status (clickable shortcuts)
- Fixed the "+" More menu vanishing before you can reach it (hover bridge)
- Removed the Models settings page (duplicated by Library); "Ask before downloading" moved to Settings > General

## 0.1.7 - 2026-10-03

- Added Library tab: picked local files (with a `file` badge) + downloaded models, each with size and "Use in chat" / Remove; placeholder sections for finetuned models and generated media
- Local .gguf picking is now multi-select and saves to a `localFiles` list — add from Library, the Models toolbar, or Settings > Models (which manages the list: per-file Remove, Clear all)
- Chat's model selector lists every picked file and downloaded model
- Added a "+" More button in the sidebar — hover or click reveals extra tabs; Finetune is the first (placeholder, not working yet)
- Added backend build choice in Settings > Backend: Vulkan (default, GPU), CUDA 13.4, CUDA 12.4, or CPU — Install downloads that build
- Fixed install assuming CPU: llama.cpp build is now a real setting (`backendBuild`)

## 0.1.6 - 2026-09-27

- Chat works for real: pick a model (downloaded GGUFs + local files) in the Chat tab and send a message — it starts the llama.cpp backend and replies
- Added Backend settings page: llama-server status, start/stop, one-click install (downloads latest llama.cpp Windows release to `~/.superslm/bin`)
- Added Idle shutdown setting: backend stops after 5/10/15 min of inactivity, or never
- Chat keeps conversation history (last 20 messages) per session
- Backend auto-restarts when the selected model changes

## 0.1.5 - 2026-09-27

- Added local GGUF picker (Models toolbar + Settings > Models), saved as `modelFile`
- Added model detail panel: click a model to see metadata, full README description, and GGUF file list with sizes
- Added real downloads: GGUF files save to `~/.superslm/models/<org>/<name>/` with progress bars
- Added "Ask before downloading" setting (`confirmDownload`) — native confirm dialog before saving
- Added Models settings page (local model + download options)
- Added Text size setting under Settings > Theme: Compact / Default / Large / XL (zooms the whole UI, persisted as `fontScale`)
- Started llama.cpp backend: finds `llama-server` in `~/.superslm/bin` or PATH, start/stop/status in Settings > Debug
- Chat shows the currently selected local model
- Upgraded the markdown renderer: tables, code blocks, inline code, italics, numbered lists, blockquotes — used for both model descriptions and the changelog
- README cleaning: strips front-matter, comments, HTML tags, badges, hr lines; truncates long cards at paragraph boundaries
- Fixed Models toolbar wrapping/clipping at all window sizes

## 0.1.4 - 2026-09-27

- Added Chat tab (UI only — sending shows a "not implemented" error, no model yet)
- Added Debug settings page: debug output toggle, DevTools controls, recent error list
- Debug mode shows error codes/details in the UI, including chat errors
- Added `debug` and `devtools` persisted settings; DevTools can open detached on launch

## 0.1.3 - 2026-09-27

- Fixed missing app icon: generated `assets/icon.ico`/`icon.png` (amber mark, pixel "S")
- Added custom themed scrollbars
- Added three new themes: Midnight, Sand, Forest
- Added fullscreen option in Settings > General (applies now and on launch)
- Made the layout adaptive: icon-only sidebar, horizontal settings menu, and wrapped toolbars on small windows

## 0.1.2 - 2026-09-27

- Added theme settings (dark/light) under Settings > Theme
- Added `~/.superslm/` user folder with `settings.json` as a generic settings store
- Enabled Models tab: most liked / most downloaded sorting + search via the Hugging Face API (listing only, no downloads yet)
- Added theme, download, and heart icons
- Restructured the renderer into modules (api, core, views) bundled by esbuild; split styles per view

## 0.1.1 - 2026-09-27

- Added settings menu, opened from a gear button in the bottom-left
- Added changelog view inside settings (rendered from this file)
- Added SVG icon set for navigation and future surfaces
- Added README

## 0.1.0 - 2026-09-27

- Initial scaffold: Electron + TypeScript, vanilla HTML/CSS renderer
- Home tab with sidebar shell, dark grey minimal theme
