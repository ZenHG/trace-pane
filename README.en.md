# Trace Pane (V0.1)

[简体中文](README.md) · English

An independent, third-party local dashboard for the Doubao desktop app: a zero-npm-dependency Node service plus a single-file HTML dashboard bound only to `127.0.0.1`. **V0.1 is the only public version; increment the version only after a formal release.**

- **Repository**: https://github.com/ZenHG/trace-pane (default branch `main`) · **Issues**: https://github.com/ZenHG/trace-pane/issues

> **Unofficial notice**: This is an independent open-source tool. It is not affiliated with, authorized, endorsed, or sponsored by ByteDance or Doubao. “Doubao” is used only to describe the compatible desktop app and local data sources. The product name and repository name remain neutral: Doubao/Doubao marks are not used as this project's name, repository name, logo, or icon, and no official relationship is implied. Do not present this project as an official Doubao product or as “豆包监控”.

Source code and documentation live in this repository. Runtime data is written only to `state/`, `logs/`, and `run/` in the project directory (excluded from Git and release packages). The tool does not access the internet or write to other project repositories.

## Requirements

- **Windows 10/11 + the Doubao desktop app**: the start/stop scripts are PowerShell and process/hardware sampling uses Windows APIs (not available on other OSes).
- **Node.js 18 or newer**: the server has zero npm dependencies but still needs a Node runtime. `launch.ps1` auto-detects `PATH`, `Program Files\nodejs`, `%LOCALAPPDATA%\Programs\nodejs`, or `NODE_EXE`, and prints a clear message if Node is missing or too old.
- No `npm install` needed; headless Chromium/Edge is only required for `selftest.mjs`.

## Install for regular users (3 steps, recommended)

1. **Download the skill package** from [Releases](https://github.com/ZenHG/trace-pane/releases/latest): `trace-pane-skill-V0.1.zip` (or clone the repo and run `npm run pack`, which produces `dist\trace-pane\` and `dist\trace-pane-skill-V0.1.zip`). Do **not** download only `SKILL.md` — `launch.ps1`, `server.mjs`, `index.html` and the other runtime files are required.
2. **Upload it to Doubao**: open Doubao →「插件·技能·伙伴」→「技能」→「+ 添加」→「上传技能」→ drop the ZIP in (or select the extracted `trace-pane` folder). The ZIP has `SKILL.md` at its root, matching Doubao's requirement that the archive/folder contains `SKILL.md` with a YAML name and description at the top.
3. **Use it**: type `/` or `@` in the task box and pick 「本地会话观测台」 / `trace-pane`, or just ask to open the local session dashboard. When invoked, the skill locates or starts the local service and opens the actual URL in a right-side workspace tab; if Node.js is missing, install [Node.js LTS](https://nodejs.org/) and retry.

> To upgrade or reinstall, use「技能 → 管理」to replace or remove the old skill, then upload the new ZIP. The package has 17 files (`SKILL.md`, `assets/icon.png`, and 15 root files); `metadata.icon` is an optional 512×512 PNG icon and is not required for upload or use.

## Quick start

> The steps below are for **manual / developer use**; regular users can stop after the 3-step upload above.

```powershell
# Start (default port 47831; Node is auto-detected, override with NODE_EXE)
powershell -NoProfile -ExecutionPolicy Bypass -File .\launch.ps1
# Optional: silent autostart after Windows login, and ensure the service is running now
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autostart.ps1
# Stop / remove autostart
powershell -NoProfile -ExecutionPolicy Bypass -File .\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1
```

Open `http://127.0.0.1:47831/` in a browser, or open it in a right-side workspace tab inside Doubao.

### Port selection and conflicts

- The default port is `47831` and **does not auto-increment by default**. If another program occupies the port, `server.mjs` prints `[monitor] port 47831 already in use (set config.json portAutoIncrement=true or TRACE_PANE_PORT to use another port)` and exits 2. `launch.ps1` then fails after the health-check timeout and prints the tail of `logs\server.err.log` for diagnosis.
- **Optional bounded auto-increment**: set `portAutoIncrement` to `true` in `config.json` (or set `TRACE_PANE_PORT_AUTO=1` temporarily). On `EADDRINUSE`, `server.mjs` tries following ports up to `portAutoIncrementMax` extra ports (default `20`, maximum 100 and never above 65535). After listening, the actual `port / basePort / pid / url` is written to `run\server.port`; `launch.ps1` prints `MONITOR_STARTED http://127.0.0.1:<actual-port> pid=<pid>`, and `report.mjs` plus existing-instance detection read that file automatically.
- If the target port or the port in `run\server.port` is already served by a Trace Pane instance (`/api/health` returns `service: "trace-pane"` and `ok: true`), `launch.ps1` outputs `MONITOR_ALREADY_RUNNING http://127.0.0.1:<port>` and exits 0. Starting `server.mjs` directly also detects a running instance and exits 0, so two instances never share `state/`. Other services that merely return `ok: true` are not mistaken for this tool.
- To pick another port manually, edit `port` in `config.json` before startup or set `TRACE_PANE_PORT=<port>` (the environment variable takes precedence). `launch.ps1`, `server.mjs`, `report.mjs`, and same-origin page requests share the actual port; the Host/Origin write gate also binds to the actual port. **After an automatic shift, tabs or bookmarks pointing at `47831` do not redirect; open the URL printed by `launch.ps1` or recorded in `run\server.port`.**
- The server listens only on the `127.0.0.1` loopback interface; changing the port never exposes it to the LAN or internet. `stop.ps1` removes both `run\server.pid` and `run\server.port`.

Push build/test progress with `report.mjs`:

```powershell
node report.mjs --task "build" --progress 45 --stage "tsc" --detail "compiling" --status running
node report.mjs --clear
```

> When no monitored repository is configured, the Git section shows “未配置监测仓库” and reads no repository. Configure it explicitly with `TRACE_PANE_REPO` or `repo` in `config.json` (empty by default).

## Categories

| Category | Default | Collection | Contents |
| :--- | :--- | :--- | :--- |
| **Current session · Live observation** | Expanded | Lightweight read-only polling | Hero card: model + status + **dual-track context usage** (truth slot “Doubao context usage / locally unreadable” + local reconstruction estimate with `≈`; over-window shows `≈ ≥W / W · estimated over window` with hatching and 70%/85% ticks) → 3 KPIs (TTFT / hot-cache state / latest charged-turn usage) → collapsible session details (model key, send-record sampling (frontend log), model-route comparison, reasoning effort, model config, trajectory, local-reconstruction estimate start shift) → context composition → throughput & TTFT → quota usage (frontend-log read) → hot-cache guard (adjustable reference TTL/warning + auto keep-warm) |
| **Project & build** | Closed | Lazy `project` | Git status, pushed tasks, active build processes, recent activity |
| **Model catalog** | Closed | Lazy `models` | Live parse of the local Doubao menu (models/modes/families, effort levels, price multipliers); source signature + TTL (default 300s), manual refresh, stale fallback retaining the last valid catalog; send-record sampling comparison |
| **System & hardware** | Closed | Lazy `system` | CPU / memory / disk / GPU (bottom of page) |

- All sections toggle by clicking their header; collapsing clears rendered content and stops on-demand collection for that section.
- “⚙ 分类设置” controls visibility/expansion and defaults.
- The hero card shows the read-only sampled version after the model name (only when the latest send key matches the selected model). Reasoning effort, model config, and trajectory stay in the collapsible details and model card.

## Sampling rate and resource use

- **Adjustable polling**: click the top-right pill (default `实时 · 1s`) for presets (`1s`, `2s`, `5s`, `10s`, `30s`) or a custom 0.5–3600 second interval; preferences are stored in `localStorage` under `tracePane.prefs.v1` (legacy keys `traceLens.prefs.v1` and the older `doubaoMonitor.prefs.v6` are read only as fallbacks; saves write the new key and leave legacy values untouched).
- **Background pause**: hiding the tab stops the timer and shows `后台暂停`; returning performs an immediate refresh. Requests are serialized with an 8s `AbortController` timeout.
- **Server-side reductions (no change to collection/calculation semantics)**:
  - Local Storage model selection: the directory listing (`readdir` + per-file `stat`) is cached and invalidated by `fs.watch` events with a 2s TTL safety net; idle polling no longer scans the folder on every request. File contents remain cached per `size:mtime` so unchanged files are never re-read; a model switch invalidates the listing on the next 250ms test poll (~0.28s in the isolated fixture).
  - Frontend-log tail scan: one scan per `/api/snapshot` shared by usage / realSample / effort; `listFrontendLogFiles` uses the same `fs.watch` + 2s fallback listing cache and only reads appended bytes by offset (~0.23s append detection in the isolated fixture). If the watcher is unavailable or misses an event, the 2s fallback re-lists the folder.
  - Catalog lookup: models/modes are indexed by `key` in a `Map` (O(1) lookups inside snapshots); parsing/freshness logic is unchanged.
  - Trajectory discovery: cached directory walk with `.sessions` root-mtime invalidation and a 15s fallback; the tracked trajectory file is `stat`-ed every 500ms (no large re-reads); 6s sticky window; duplicate events within 5s merged. On the current host (~17 trajectory files) that `stat` loop costs roughly 0.1ms per poll, so no recursive watcher was added.
  - State persistence: 1200ms debounce with unchanged-content skipping.
  - Static page cache: `index.html` raw Buffer and gzip output are cached under `stat(mtimeMs,size)`, so an unchanged page costs one `stat` instead of reading/compressing ~120KB per request; edits still appear on the next refresh without a restart.
  - Transport: responses ≥1KB use gzip level 4 when accepted (snapshot ~14–19KB → ~5.8–7KB, page ~120KB → ~34KB); `Accept-Encoding: identity` still gets plain text. Snapshot JSON changes every tick and is compressed per request (~0.25ms; level 1 saves only ~0.05ms at ~6% larger output, so level 4 is kept). `/api/health` reports `rssMB`, `heapUsedMB`, and `gzip`.
  - Frontend rendering: the Doubao category diffs cards individually (hero, composition, throughput, quota, cache guard) and replaces only changed cards; unchanged cards keep their DOM nodes. Category summaries, footer, and header text skip identical writes. The focus guard now applies to text-like inputs, `textarea`, `select`, and `contenteditable`, so clicking a checkbox no longer freezes the whole category refresh.
  - **Measured on this host (temporary isolated copy, keep-alive loopback, medians of 120–200 requests; before/after comparison only, not a long-run production statistic)**: `/api/snapshot` identity **2.89ms → 0.59ms**, gzip **2.95ms → 0.76ms**, `/` gzip **2.42ms → 0.64ms**; CPU profile non-idle samples for 200 snapshots + 30 page loads dropped from about **947ms to 484ms**, mostly from removing per-request `readdir/stat` and page read/gzip. `/api/health` stays around 0.35ms.
- **Runtime files**: `state/` holds at most 5 JSON files overwritten in place; `state/`, `logs/`, `run/`, and `dist/` are excluded from Git and release packages.
- **Trade-offs and limits**: model-selection and frontend-log folder listings rely on `fs.watch`; if events are unavailable or missed, the 2s fallback re-lists the folder (behavior varies by OS/filesystem and automatically falls back to polling). Card-level diff only avoids DOM rebuilds for unchanged cards — the hero and hot-cache cards contain relative-time fields and still update when their text changes.

## Context usage: dual-track and provenance

- **What the Doubao UI shows**: the “context usage” button reads message extension field `ext.context_window_usage` (`{valid, parts:{system_prompt,messages,skills,tools}, used, fromLastMessage}`). The value is delivered by the service and lives only in the chat page's frontend memory.
- **Why it is unreadable locally**: `trajectory.jsonl` contains no token/usage metadata, and local frontend/backend logs contain no actual `context_window_usage` values. The dashboard keeps a permanent truth slot marked “locally unreadable”.
- **Dual-track display**: `/api/snapshot` exposes `context.truth` (`available:false`, `source:'doubao-message-ext'`, `field:'ext.context_window_usage'`, `usedTokens:null`, `reason`). The hero card always shows “Doubao context usage / locally unreadable” and uses a local trajectory reconstruction estimate prefixed with `≈`; if the truth becomes available in the future, it switches to a non-`≈` primary value and demotes the local estimate to a secondary reference row.
- **Honest over-window handling**: events are never dropped and no fake `truncations` / `resets` / `compacted` counters are emitted. When the raw single-window estimate exceeds the window, `usedTokens` is capped at the window as a conservative lower bound, `state='over'`, `overWindow:true`, and the UI shows `≈ ≥W / W · estimated over window` while retaining `rawUsedTokens` / `rawPct`. Only when a newer user turn arrives and the estimate is still over the window does the local estimation start point shift to that user turn (`boundaryResets+1`). The UI labels this “估算起点前移（本地重建口径，非豆包真实压缩/截断）” and explains that it is not real Doubao compression/truncation.
- **Statistics line**: “窗口内活跃轨迹 N 条 · 整会话共 M 条事件” — these are trajectory events, not message counts. The whole-session visible-content total is for composition analysis only and is **not** the current context-window usage.
- **Quota balance and estimates**: real balance is shown as “真实余额 · 本地不可读（日志不含余额）”; missing quota logs show “暂无额度日志”; the local quota estimate is labeled “估算额度点（仅本地换算，非真实点数）”; the card lists “全部日志中最近一条（可能属于其它会话）”.
- **Write/detail terminology**: “最近计费轮消耗” always means the latest charged turn (`latestCharged`), even if a newer free/zero-point turn exists and is annotated separately. “发送记录采样（前端日志）” only represents frontend send records and is not equivalent to the server-side inference model.
- **Hot cache**: default reference TTL 180s / warning 45s are local empirical values (not an official Doubao cache TTL); states are fuzzy (“热 / 温 / 可能将冷 / 可能已冷 / 模型活跃中 / 工具执行中 / 等待首字”). TTFT is a local estimate from sending to the first reply segment. Auto keep-warm is off by default; when enabled it runs a single local executable with arguments **without a shell** (shell metacharacters rejected, 15s timeout, cooldown and per-session limits; not a sandbox — only configure commands you trust).

## Model catalog freshness

- **Source**: zero-dependency Node parser reads the Doubao launcher IndexedDB LevelDB `.ldb`/`.log` files (Snappy + V8 deserialize) and extracts `menu_item_list`. It never launches external processes or writes to the Doubao database. `sourceDetail` exposes only a relative source label, never an absolute local path.
- **Freshness**: source file signature (name + size + mtime) + TTL (`catalog.refreshTtlSec`, default 300s) gate re-parsing; unchanged signatures reuse the cached catalog. Manual “↻ 刷新目录” posts `/api/catalog/refresh` (`force:true` forces a re-parse).
- **Validation and fallback**: the parser reports scan statistics (files, records, candidates, decoded, structure mismatches) and validates the menu structure. On failure it returns `stale:true` with a reason, keeps the last valid catalog and `parseNote`, and only falls back to the bundled `models.json` baseline if parsing has never succeeded.

## Local API

| Endpoint | Description |
| :--- | :--- |
| `GET /api/health` | Version (`0.1`), PID, uptime, `rssMB`, `heapUsedMB`, `gzip: true` (no repository paths) |
| `GET /api/modules` | Category list and optional modules |
| `GET /api/snapshot` | Default snapshot: `tasks`, `doubao` (`model` / `effort` / `realSample` / `context` / `usage` / `quota` / `composition` / `cacheWatch`), `cacheWatch`, `events`, lightweight `server` metadata; gzip for responses ≥1KB |
| `GET /api/snapshot?modules=models` | Adds model catalog; `project` adds Git/process data (skipped when `repo` is empty); `system` adds CPU/GPU; modules can be comma-combined |
| `POST /api/catalog/refresh` | Refresh catalog; requires write-gate headers; body `{"force":true}` forces a re-parse |
| `GET /api/handoff` | Markdown progress summary (context dual-track, latest charged turn/session totals, send-record sampling, locally unreadable balance, quota estimate, catalog freshness, effort, composition, TTFT, cache state; no absolute local paths) |
| `POST /api/push` | Push/update task progress from `report.mjs`; requires `X-Trace-Pane: 1` + `Content-Type: application/json` |
| `POST /api/cache/config` | Update reference TTL (15–3600s), warning lead time (`5–ttlSec`), auto keep-warm switch/command/limits; server clamps values and rejects invalid JSON |

Example direct write call:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:47831/api/push `
  -Headers @{ 'X-Trace-Pane' = '1' } -ContentType 'application/json' `
  -Body '{"task":"demo","progress":10,"stage":"init","status":"running"}'
```

## Security and privacy

- **Loopback only**: the service binds `127.0.0.1` (default port 47831, optional manual change or bounded auto-increment) and validates the `Host` header against `127.0.0.1:<actual-port>` / `localhost:<actual-port>` to prevent DNS rebinding.
- **Same-origin write gate**: `POST` endpoints require an existing same-origin `Origin`/`Referer`, `Sec-Fetch-Site` of `same-origin`/`none` when present, custom header `X-Trace-Pane: 1`, and `Content-Type: application/json`. No CORS headers are returned; `OPTIONS` returns 405.
- **Input and response boundaries**: 64KB request-body limit (413), invalid/empty/non-object JSON 400, wrong content type 415, unknown routes 404; static serving exposes only `/` and `/index.html`. Responses include `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, `Cross-Origin-Resource-Policy: same-origin`, and CSP.
- **Privacy**: `/api/health`, default snapshots, `sourceDetail`, startup logs, and footer never expose usernames, profile directories, repository paths, or internal addresses. Process command paths are redacted to `…\filename`; `git.repo` returns only the directory name. `state/` and `logs/` are runtime-only.
- **Auto keep-warm command**: when enabled and configured, the service executes the saved command as a single local executable with arguments **without a shell** on “possibly cooling / possibly cold” states (15s timeout, cooldown and per-session limits). Shell metacharacters (`| & ; > < $ \``) are rejected; only configure commands you trust. For public deployments keep it off or set `TRACE_PANE_DISABLE_KEEP_WARM=1` to hard-disable it (the UI and API cannot re-enable it).
- **Vulnerability reports**: follow `SECURITY.md`; use the repository host's private vulnerability reporting channel and do not publish exploitable details in a public issue.

## Release and open-source hygiene

- **License**: MIT (`LICENSE`); neutral collective attribution `trace-pane contributors`, with no exclusive ownership claimed. `LICENSING.md` records the single-license scope, the zero-third-party-runtime-dependency boundary, and trademark boundaries; `THIRD_PARTY_NOTICES.md` states third-party rights and the attribution/removal channel.
- **Bilingual docs**: `README.md` (Simplified Chinese) and `README.en.md` (English) link to each other at the top.
- **Trademark and naming boundary**: the product and repository names stay neutral; Doubao/Doubao marks are not used as the product name, repository name, logo, or icon. The dashboard category title is “当前会话 · 实时观测” and the footer shows an unofficial notice; “Doubao” appears only in compatibility and data-source descriptions. Future Doubao store/plugin submission requires an enterprise account and a privacy-policy URL; the auto keep-warm feature (shell-free single-executable execution with an env kill switch) is not recommended for a store build (the current open-source local build keeps it off by default with a risk warning).
- **Security and contribution docs**: `SECURITY.md`, `CONTRIBUTING.md`, and `LICENSING.md` live in the repository root. `CONTRIBUTING.md` records the repository and Issues URLs; `SECURITY.md` points to GitHub private vulnerability reporting at https://github.com/ZenHG/trace-pane/security/advisories/new.
- **Issue/PR templates and CI**: `.github/ISSUE_TEMPLATE/` contains bug report, feature request, and template config files (blank issues allowed, no placeholder URLs); `.github/pull_request_template.md` mirrors the offline checks, V0.1 version rule, 17-file ZIP rule, privacy checklist, and estimate-honesty rule. CI runs `npm run check` + `npm run hygiene` on Ubuntu; `selftest.mjs` is intentionally host-specific (Windows + Doubao desktop app data + headless Chromium + running service) and is not part of CI.
- **Release manifest**: `RELEASE_MANIFEST.md` separates the 17-file flat skill package (`SKILL.md` + `assets/icon.png` at the package root and 15 root files) from repository-governance files that ship with Git but are not required at runtime. Runtime files are zero-dependency and self-contained.
- **Packaging and Doubao skill spec**: `npm run pack` (`pack.mjs`, zero dependencies) copies the 17 delivered files to `dist\trace-pane\` and writes `dist\trace-pane-skill-V0.1.zip` with entries at the ZIP root (git-ignored; attached to GitHub Release `v0.1.0`). `name` is 1–64 chars and unique, `description` is 129 chars (≤ 300); `metadata.display_name` (≤128), `metadata.display_description` (≤300) and `metadata.icon` (`./`-prefixed, PNG/JPG, 512×512, ≤500KB; here `assets/icon.png` at ~322KB) are optional display fields per Doubao's skill development spec — the icon is optional for upload and only makes the skill card look complete. The package is 17 entries, ~0.92MB unpacked / ~0.52MB zipped, well below Doubao's limits (ZIP ≤ 16MB, ≤ 1024 entries, single file ≤ 2MB, total unpacked ≤ 16MB). Listing in 「豆包推荐」 requires enterprise qualification and platform review; personal use goes through 「上传技能」.
- **Hygiene gate**: `node hygiene.mjs` / `npm run hygiene` checks required files, README language links and required sections, `SKILL.md` metadata, MIT license + neutral attribution and third-party notices, security/licensing/contribution docs, issue/PR templates and their privacy/version/estimate checks, CI staying offline, empty default `repo`, `.gitignore` coverage, `.gitattributes` LF policy, rejects unverified forge URLs in security/contribution docs, and scans repository text for private patterns, forbidden residue, long numeric IDs, secrets, and `.env` files. `npm run check` runs `node --check` on scripts. GitHub Actions (`.github/workflows/ci.yml`) runs both; `npm run hooks` enables `.githooks/pre-commit`.
- **Versioning**: `CHANGELOG.md` records V0.1; version remains fixed until a formal release.
- **Release decision**: neutral product name + unofficial notice; GitHub public repository https://github.com/ZenHG/trace-pane created with Issues enabled; neutral copyright attribution `trace-pane contributors` plus `THIRD_PARTY_NOTICES.md` (no exclusive ownership claimed); auto keep-warm remains off by default with explicit high-risk warnings (public-scope command execution policy pending review; remove or replace with a whitelist template for a store build); public store listing requires enterprise qualification — the current path is an open-source local tool plus a self-contained custom skill.

## Self-test

```powershell
Set-Location <project-directory>
node selftest.mjs
npm run check
npm run hygiene
```

`node selftest.mjs` targets the current Windows host (read-only production service + isolated temporary instances + headless Chromium). Last complete pass on record: **159 passed, 0 failed**; `npm run hygiene`: **28 passed, 0 failed** after this round's changes (icon/display-metadata check added); `npm run check` passes. After this round's changes `node selftest.mjs` returned **154 passed, 6 failed** (160 total with the new icon assertion): the six live assertions (model route, context dual-track, hero summary, hero dual-track, hero model name, model-card sampling comparison) failed by design because the session's latest charged event came from image generation (`Seedream 5.5`, not a chat model and absent from the catalog), so the service honestly reports “model route/switch detected” and “unknown window” instead of the fixed “same model / percentage” expectations. Separately, the process-command-line redaction probe depends on WMI exposing child `CommandLine` (the pre-change baseline here was 158 passed / 1 failed because sandboxed children do not expose it; it passed in this round's run after a restart and remains environment-coupled). The self-test includes optional port fallback/`run\server.port` discovery, launch/report reuse, duplicate-instance protection, fail-fast when disabled, index.html hot-reload cache invalidation, fs.watch listing invalidation timings, card-level DOM reuse, prefs migration, and dynamic effort-level mapping checks. `npm run check` validates script syntax; `npm run hygiene` is an offline hygiene gate with no npm install required. CI runs only `check` and `hygiene`; `selftest.mjs` cannot run in the Ubuntu CI because it requires this Windows host environment and live session state.

## Environment variables (testing or migration)

- `TRACE_PANE_HOME`: self-contained skill/repository directory
- `TRACE_PANE_PORT`: override listening port (default 47831; shared by `launch.ps1`, `server.mjs`, and `report.mjs`; takes precedence over `config.json.port`)
- `TRACE_PANE_PORT_AUTO`: set to `1`/`true` to enable optional bounded auto-increment (overrides `config.json.portAutoIncrement`), or `0`/`false` to disable it
- `config.json` `portAutoIncrement` (default `false`) and `portAutoIncrementMax` (default `20`): auto-increment switch and maximum extra attempts; the actual port is written to `run\server.port`
- `TRACE_PANE_REPO`: explicit monitored repository (none read when unset and `config.json.repo` is empty)
- `TRACE_PANE_DISABLE_KEEP_WARM`: set to `1` to hard-disable auto keep-warm (clears the command; UI/API cannot re-enable it)
- `DOUBAO_PROFILE_DIR`: override the Doubao profile directory
- `DOUBAO_AGENT_WORKSPACE`: override the workspace containing `.sessions`
- `DOUBAO_USER_DATA_DIR`: override the Doubao `User Data` root
- `DOUBAO_SESSIONS_DIR`: override the `.sessions` trajectory root
- `DOUBAO_LOCAL_STORAGE_DIR`: override the Doubao Local Storage directory
- `DOUBAO_FRONTEND_LOG_DIR`: override the frontend log directory
- `DOUBAO_LAUNCHER_IDB_DIR`: override the launcher IndexedDB directory
- `DOUBAO_CATALOG_FIXTURE`: raw menu JSON fixture path (tests only)
- `NODE_EXE`: Node executable path for `launch.ps1`
- `CHROME_PATH`: headless Chromium/Chrome/Edge path for `selftest.mjs`

## Known limits

- Real account balance is not present in frontend logs or local caches; the dashboard marks it as locally unreadable and directs users to Doubao's own quota page.
- Context usage is a local trajectory reconstruction estimate, not a server value; actual usage must be confirmed in Doubao. Over-window display is deliberately conservative and retains the raw estimate; the local estimation start-point shift is an empirical rule, not real Doubao compression/truncation.
- Reference TTL is an empirical local value, not an official Doubao cache duration; hot-cache states are fuzzy warnings only. Auto keep-warm executes a single local executable with arguments without a shell (shell metacharacters rejected; `TRACE_PANE_DISABLE_KEEP_WARM=1` hard-disables it) and requires trusting the command.
- Context reconstruction retains at most the latest 40,000 events (evicting the oldest 10,000) to bound memory; very long sessions may therefore undercount. Concurrent multi-session writes may delay switching due to a 6-second sticky window.
- Security controls target browser cross-origin/CSRF/DNS-rebinding threats; they do not isolate other processes running under the same OS user. `state/` is runtime data and is never packaged.
- Project cold requests enumerate processes through PowerShell `Win32_Process` and may take 2–4s; results are reused for one second.
- Model catalog parsing depends on the local Doubao IndexedDB format; structure validation and stale fallback are provided, but a format change may require a parser update.
- Frontend log coverage is limited to locally retained rolling logs (configured scan limit 14 files); older turns already rolled out of the logs cannot be counted. Frontend logs may contain usage events without a balance field.
- Resource numbers are measured on an idle Windows host over short windows; generation activity or expanded hardware sampling increases CPU. Background pause relies on browser `visibilitychange`.
- `selftest.mjs` is environment-coupled: it expects the production service on the configured port, a Windows host with local Doubao desktop data (Local Storage, frontend logs, trajectory, launcher IndexedDB), headless Chromium/Edge, and live values such as an effort level present in the current model menu. Fixture tests cover deterministic cases; live checks assert structural invariants rather than hard-coded menu levels, but they still assume the latest charged/sent turn belongs to a chat model in the catalog (after an image-generation charge such as Seedream, the dashboard honestly reports “model route/switch detected” and an unknown window, which fails six fixed assertions) and that WMI exposes `CommandLine` for child processes (otherwise the process-command-line redaction probe fails). CI therefore runs only offline `check` and `hygiene` gates.
- Directory-listing caches rely on `fs.watch` events with a 2s TTL fallback; on filesystems where watch events are delayed or lost, new log/model-selection changes may take up to the fallback window instead of the next poll.

## Maintenance red lines

1. Target only the Doubao desktop app; keep the scrub/privacy/long-ID/editor-name guards passing.
2. Keep source and docs in this repository; never commit `state/`, `logs/`, `run/`, `dist/`, temporary files, or private configuration.
3. Keep all sections collapsible; project/models/hardware default closed and lazy; hardware remains at the bottom.
4. Separate read / estimate / stale / unknown honestly; never fabricate balance, context usage, multipliers, or real-time status; keep over-window honest and retain raw estimates; never label reference TTL as an official cache duration.
5. Avoid per-second full reads of large files; keep log offset scanning, signature+TTL catalog gating, per-file model-selection caching with event-invalidated directory listings (`fs.watch` + 2s fallback), stat-keyed `index.html` raw/gzip cache, mtime+15s trajectory discovery, card-level DOM diffing, and default 1s adjustable polling with background pause.
6. After code or doc changes, run `node selftest.mjs`, update both READMEs, `SKILL.md`, `CHANGELOG.md`, `RELEASE_MANIFEST.md`, and the user-level skill; temporary screenshots/directories must be cleaned in `finally`.
7. Before committing, run `npm run check` and `npm run hygiene`; rebuild the package with `npm run pack` when skill files change; do not add runtime npm dependencies or commit secrets/private paths; keep the skill ZIP at 17 flat entries with `SKILL.md` at the root and `assets/icon.png` included.