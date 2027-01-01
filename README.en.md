# Trace Pane (V0.2.1) · 会话轨迹窗

[简体中文](README.md) · English

A local, read-only dashboard for the Doubao desktop app (an independent third-party open-source tool, not affiliated with Doubao): a zero-dependency Node service plus a single-file HTML page, listening only on `127.0.0.1`. Open it in a Doubao right-side workspace tab to see the current session's context estimate, model, reasoning effort, quota usage, hot-cache hint, model catalog, and optional project/hardware details.

- **Repository**: [github.com/ZenHG/trace-pane](https://github.com/ZenHG/trace-pane) (default branch `main`)
- **Download**: [Releases · v0.2.1](https://github.com/ZenHG/trace-pane/releases/latest) (asset `trace-pane-skill-V0.2.1.zip`)
- **Feedback**: [Issues](https://github.com/ZenHG/trace-pane/issues) · **Security**: use [private vulnerability reporting](https://github.com/ZenHG/trace-pane/security/advisories/new); do not disclose exploitable details publicly

> **Unofficial notice**: This is an independent third-party open-source tool. It is not affiliated with, authorized, endorsed, or sponsored by ByteDance or Doubao. "Doubao" is used only to describe the desktop app it is compatible with and reads data from. The product and repository names stay neutral; Neither "Doubao" nor "豆包" is used as the product name, repository name, logo, or icon. Do not call this project "official Doubao monitoring" or "Doubao Monitor".

## What it shows — and what it cannot

The dashboard separates **read**, **estimated**, **stale**, and **unknown** values and never fabricates data:

| Item | Accuracy | Notes |
| --- | --- | --- |
| Current model, reasoning effort, send-record sample (frontend log), per-turn quota events, model catalog | **Read** | Read from your local Doubao desktop Local Storage, frontend logs, and launcher IndexedDB |
| Current context usage | **Read-first + local estimate fallback** | Read-only parsing of the Doubao multi-host IndexedDB message caches (chat / launcher / text-picker) field `ext.context_window_usage` (the latest synced reply's `system_prompt / messages / skills / tools`; ~4s cache, re-read only when files change). If no reply is cached yet, the cache was evicted, the cache format changed, or the cache dir is missing, the truth indicator honestly reads "not readable locally" and the headline falls back to the local trajectory reconstruction prefixed `≈` (not a server value) |
| Real account balance | **Not readable locally** | Frontend logs contain no balance; check Doubao's "额度管理 / 常用-用量" page instead |
| Remaining quota (plan / gift) | **Read-only from the Doubao quota dialog + log-deduction estimate** | Doubao never writes remaining quota to disk; Trace Pane reads the totals rendered in Doubao's "订阅与额度管理" dialog (avatar menu → 可用额度) with Windows UI Automation (local, read-only, no clicks, no network), persists the reading time and base numbers, then deducts later per-turn consumption from the frontend log by pool (activity gift → gift pool; trial plan / paid quota → plan pool). Deducted values are marked as estimates, untouched values as read; when nothing has been read yet it says so honestly instead of estimating |
| Hot-cache state, reference TTL, tok/s, context composition | **Local estimate / heuristic** | The default reference TTL 180s / warning 45s is an empirical local value, not an official Doubao cache TTL; hot-cache states are fuzzy wording with no exact countdown; trajectory composition only covers locally visible content (up to 6 categories, commonly 4–5 non-zero, including images/attachments when present), and the composition card also lists the 4 real server-side components when truth is available |
| Time-to-first-token (TTFT) | **Frontend log read, local fallback** | Prefers `e2e_message_trace.first_token_receive_elapsed_ms` from Doubao frontend logs (real first-token latency, written when the full turn ends); falls back to the local trajectory-gap estimate (clearly labeled) when no log sample exists or a turn is still running |
| Project/build, CPU / memory / disk / GPU | **Read on demand** | Off by default; sampled only after you expand the corresponding panel |

## Requirements

- **Windows 10/11 + the Doubao desktop app** (Windows only: the start/stop scripts are PowerShell and process/hardware sampling uses Windows APIs).
- **Node.js 18 or newer** (the server has zero npm dependencies and no `npm install` is needed). `launch.ps1` auto-detects `PATH`, `Program Files\nodejs`, and `%LOCALAPPDATA%\Programs\nodejs`, or you can set `NODE_EXE`; it prints a clear Chinese message when Node is missing or too old.
- Headless Chromium/Edge is only needed for the developer self-test `selftest.mjs`, not for regular use.

## Install (recommended: upload as a Doubao skill)

1. **Download the skill package** from [Releases](https://github.com/ZenHG/trace-pane/releases/latest): `trace-pane-skill-V0.2.1.zip` (or run `npm run pack` in the repository root, which produces the same package in `dist\trace-pane\` and `dist\trace-pane-skill-V0.2.1.zip`). **Do not download only `SKILL.md`** — the runtime files (`launch.ps1`, `server.mjs`, `index.html`, etc.) are required.
2. **Upload it to Doubao**: open Doubao →「插件·技能·伙伴」→「技能」→「+ 添加」→「上传技能」→ drop the ZIP in (or select the extracted `trace-pane` folder). `SKILL.md` sits at the ZIP root, matching Doubao's requirement that the archive/folder contains `SKILL.md` with a YAML name and description at the top.
3. **Start using it**: type `/` or `@` in the task box and pick「会话轨迹窗」or `trace-pane`, or say「打开会话轨迹窗」(open Trace Pane). When invoked, the skill locates or starts the local service and opens the dashboard in a right-side workspace tab; if Node.js is missing, install [Node.js LTS](https://nodejs.org/) and retry.

More details:

- **Pinned entry**: after installing, add and save the「会话轨迹窗」skill as a personal workbench in「工作台 → 创建/自定义工作台」, then enter it in one click from the workbench list.
- **Upgrade / reinstall**: use「技能 → 管理」to replace or remove the old skill, then upload the new ZIP.
- **Install location (any drive)**: C: is not required. Extract the full package to any drive/folder (for example `D:\Tools\trace-pane` or `%USERPROFILE%\trace-pane`); every script resolves paths relative to its own folder, with no hardcoded `C:` and no hard links or symlinks. When you upload a skill, the Doubao client copies it into its own user-data directory (default `%LOCALAPPDATA%\Doubao\User Data\...`, following your Doubao data-directory setting); that is Doubao's own management. If you prefer to keep the runtime files on another drive, extract them to a custom folder and set the user environment variable `TRACE_PANE_HOME` to that folder (`[Environment]::SetEnvironmentVariable('TRACE_PANE_HOME','D:\Tools\trace-pane','User')`, then reopen the terminal/Doubao). The shortcut created by `install-autostart.ps1` points to the current folder and `uninstall-autostart.ps1` only removes a shortcut that targets the current folder; rerun `install-autostart.ps1` after moving the folder or switching drives.
- **What is in the package**: 17 files — `SKILL.md`, `assets/icon.png`, and 15 root files. `metadata.icon` is an optional display field in Doubao's skill spec (512×512 PNG, ≤500KB); the skill uploads and runs without an icon.
- **About the Doubao skill store**: listing in「豆包推荐」requires enterprise qualification and platform review; personal use goes through「上传技能」and does not depend on the store. Matching relies on the name and description in `SKILL.md`, so trigger the skill with `trace-pane` /「会话轨迹窗」or phrases like「上下文用量」,「额度消耗」, or「热缓存」.

### Installation troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Upload fails saying `SKILL.md` is missing | The ZIP root must contain `SKILL.md` directly. Upload the Release asset as-is; do not re-zip inside an extra folder. |
| Multiple similar skills or old names in the skill list | A normal install creates only one `trace-pane` (shown as「会话轨迹窗」). `trace-lens` and `local-session-monitor` are retired development names and appear only if an early preview was installed: remove the old entries in「技能 → 管理」and restart Doubao. Release packages do not create these duplicates. |
| Selecting the skill does not open the dashboard, or the call seems stuck | First check whether the service is up: `http://127.0.0.1:47831/api/health` should return `ok: true`. Two common causes: (1) the skill folder contains only `SKILL.md` without `launch.ps1` (entry file only) — reinstall from the full ZIP so `launch.ps1` and the other runtime files are present; (2) an agent runs `powershell -File launch.ps1` through a piped tool call — Node launched by Windows PowerShell 5.1 inherits the output pipe, so the service actually starts but the command never returns. Fix: inside the agent's PowerShell tool, call `& "$mon\launch.ps1"` directly (`$mon` is the skill folder path), or run `install-autostart.ps1` once so the service is already running at logon and the dashboard opens instantly. |
| Skill says Node.js is missing or too old | Install [Node.js LTS](https://nodejs.org/) (18+) and retry, or set `NODE_EXE` to an existing `node.exe`. |
| Skill runs but no dashboard opens | Check whether the service is running: `http://127.0.0.1:47831/api/health` should return `{"ok":true,...}`. On failure, inspect the end of `logs\server.err.log` in the skill folder (common causes: port in use, Node not installed). |
| Port 47831 is already in use | By default it **does not auto-increment**. Free the port or change it (see "Port selection and conflicts" below). |
| The dashboard says "窗口未知" (unknown window) | The actual sending/billed model is not in the model catalog (for example image generation `Seedream`), so the service intentionally shows no percentage instead of reusing the selected model's window. |

## Manual run (developers / without the Doubao skill)

From the skill folder (or the repository root):

```powershell
# Start (default http://127.0.0.1:47831/; auto-detects node, override with NODE_EXE)
powershell -NoProfile -ExecutionPolicy Bypass -File .\launch.ps1
# Optional: start silently at Windows logon and ensure the service is running now
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autostart.ps1
# Stop / remove autostart
powershell -NoProfile -ExecutionPolicy Bypass -File .\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1
```

Then open `http://127.0.0.1:47831/` in a browser, or click `+` in a Doubao right-side workspace tab and enter that address.

### Port selection and conflicts

- The default port is `47831` and it **does not auto-increment** by default. If the port is occupied by another program, `server.mjs` prints `[monitor] port 47831 already in use (set config.json portAutoIncrement=true or TRACE_PANE_PORT to use another port)` and exits with code 2; `launch.ps1` reports failure after its health-check timeout and prints the tail of `logs\server.err.log` for troubleshooting.
- **Manual port change**: edit `port` in `config.json` before starting, or set `TRACE_PANE_PORT=<new port>` (the environment variable wins over `config.json`).
- **Optional bounded auto-increment**: set `portAutoIncrement` to `true` in `config.json` (or temporarily `TRACE_PANE_PORT_AUTO=1`). `server.mjs` then tries subsequent ports up to `portAutoIncrementMax` times (default `20`, capped at 100 attempts and port 65535). On success it writes the actual `port / basePort / pid / url` to `run\server.port`; `launch.ps1` prints `MONITOR_STARTED http://127.0.0.1:<actual port> pid=<pid>`, and `report.mjs` and the already-running check read that file. **After auto-increment, an existing tab or bookmark pointing at `47831` does not redirect — open the dashboard with the address printed by `launch.ps1` or stored in `run\server.port`.**
- **Existing instance**: if the target port or the port recorded in `run\server.port` already serves Trace Pane (`/api/health` returns `service === "trace-pane"` and `ok === true`), `launch.ps1` prints `MONITOR_ALREADY_RUNNING http://127.0.0.1:<port>` and exits 0. Running `server.mjs` directly also detects it and exits 0, so a second instance sharing the same `state/` is never started. Other services returning `ok: true` are not mistaken for this tool.
- The server binds only to `127.0.0.1`; switching ports does not change the "local machine only" boundary. `server.mjs` writes `run\server.pid` itself on startup and cleans up `run\server.pid` and `run\server.port` on exit. `stop.ps1` first asks the local server to exit gracefully via `POST /api/shutdown` (flush state, close listener, clean run files) and only falls back to a forced kill on timeout; even if `run\server.pid` is missing or stale (for example after starting with `npm start` / `node server.mjs`), it resolves this folder's process through the PID in `/api/health`. To restart, run `stop.ps1` then `launch.ps1`; a full restart typically takes 1.5–2 seconds.

## Usage

### Four collapsible panels (page order)

| Panel | Default | Collection | Contents |
| --- | --- | --- | --- |
| **当前会话 · 实时观测** | Expanded | Always-on lightweight read-only | Hero card: model and status (the model name always carries the selected model's actually-read version suffix from the model key `…-26MMDD`, plus a warning badge when the menu tag disagrees with the key suffix), **dual-track context usage** (read-first truth from the multi-host IndexedDB caches, e.g. `220.2K / 300.0K · 73.4%` plus a local-estimate reference line; when unavailable the truth slot says "not readable locally" and the estimate headline is prefixed `≈`, e.g. `≈ 11.4K / 300.0K · 3.8%`; over-window shows `≈ ≥300.0K / 300.0K · 估算超窗`) → 3 KPIs (TTFT / hot-cache state / latest charged turn, with remaining quota beneath: total + plan + gift) → collapsible session details (model key, send sample, model-route comparison, reasoning effort, model config, trajectory) → context composition (4 truth components + trajectory visible-content estimate) → throughput & TTFT → quota usage (with "立即同步" to read remaining quota) → hot-cache guard (adjustable reference TTL/warning + auto keep-warm) |
| **工程与构建** | Collapsed | `project` collected on expand | Git state, pushed tasks, active build processes, recent activity; when no repository is configured you can enter its folder right in the local panel (or use `TRACE_PANE_REPO` / `config.json.repo`); other directories are never scanned |
| **模型一览** | Collapsed | `models` read on expand | Live parse of the local Doubao menu (models / chat modes / families, reasoning levels, price multipliers); signature + TTL (default 300s) freshness, manual "↻ 刷新目录"; failures mark stale and keep the last valid catalog |
| **系统与硬件** | Collapsed (bottom) | `system` collected on expand | CPU / memory / disk / GPU |

- Click any panel header to toggle it; collapsing clears its rendered content and stops on-demand collection. Expanded state is stored in `localStorage` under `tracePane.prefs.v1`.
- "⚙ 分类设置" toggles visibility/expansion and restores defaults.
- **Refresh rate**: the pill at the top right (default `实时 · 1s`) offers presets (1s / 2s / 5s / 10s / 30s) or a custom 0.5–3600s interval; polling pauses while the tab is hidden and refreshes immediately when it becomes visible again.

### Multiple sessions and side-by-side panels

Multiple sessions are the norm: the session bar at the top lists recent sessions (title from the first user message + short ID, up to 24).

- **Pinned on open (default)**: opening the dashboard without a `session` query resolves the first session and immediately rewrites the address bar to `?session=<session-id>` so parallel sessions never steal the view. Opening through the skill from a conversation also includes `?session=` directly.
- **Switch or explicitly follow latest**: pick another session in the dropdown to re-pin the panel. Only the dropdown's first item, "跟随最新活跃（自动切换）" (`?follow=1`), keeps following the newest active session. Use "新标签 ↗" (New tab) or "复制链接" (Copy link) to open another session in a side-by-side panel; each tab is independent.
- **Independent state**: the server keeps per-session reader offsets, context reconstruction, tok/s and tool-duration samples and composition (in-memory LRU of 16; historical sessions are rebuilt on demand). Switching sessions no longer resets another session's tok/s samples.
- **Shared background work**: frontend-log tailing, model catalog and project/system probes remain server-wide singletons; `/api/snapshot?session=<id>` only incrementally reads the requested session. `/api/sessions` lists recent sessions; an unknown `?session=` falls back to the default session (the UI pins to that fallback) and reports `missingId` in the API.
- **Historical tok/s note**: trajectory events have no timestamps, so step speed (tok/s) is sampled only while a session is tracked live. When a historical session is first opened, the speed area states「历史轨迹不含时间戳；该会话未在实时跟踪期间采样」; TTFT still prefers the frontend-log measurement.

### Pushing task progress (optional)

`report.mjs` writes build/test progress into the "工程与构建" panel:

```powershell
node report.mjs --task "build" --progress 45 --stage "tsc" --detail "compiling" --status running
node report.mjs --task "build" --progress 100 --status done
node report.mjs --clear
```

The monitored repository is resolved in this order: `TRACE_PANE_REPO` → `config.json.repo` → the local `config.local.json` saved from the panel → **zero-config auto-detection** (when the tool directory itself, the launch directory passed by `launch.ps1`/`TRACE_PANE_CWD`, or the process working directory is inside a Git work tree). If none applies, the Git area shows a calm "未配置监测仓库" onboarding card: type the folder path of a local Git repository (root or any subfolder) and click "开始监测"; the server validates it, resolves the repository root, starts read-only collection immediately, hot-switches without a restart, and remembers it in the git-ignored `config.local.json` (the tracked `config.json` stays untouched). An already monitored repository also offers a collapsed "更换监测仓库" form. The saved folder path is used only in the local process for git commands; every API response and the page expose only the repository folder name. `config.json` ships with `repo` empty and nothing is scanned when neither explicit configuration nor auto-detection applies.

### Hot-cache reference and auto keep-warm

- The default reference TTL `180s` and warning `45s` can be edited in the hot-cache card (presets 60/15, 120/30, 180/45, 300/75, or custom; TTL clamped to 15–3600s, warning to 5–TTL).
- States use fuzzy wording (Chinese labels in the UI): 热 (hot) / 温 (warm) / 可能将冷 (may cool soon) / 可能已冷 (may be cold) / 模型活跃中 (model active) / 工具执行中 (tool running) / 等待首字 (awaiting first token), with no exact countdown. The reference TTL is an empirical local value, **not an official Doubao cache duration**.
- **Auto keep-warm is off by default.** When enabled, the service runs a single local executable with arguments **without a shell** when the cache may be getting cold (supports `{project}` / `{remaining}` placeholders; 15s timeout, cooldown, and per-session limit; rejects shell metacharacters (`|`, `&`, `;`, `>`, `<`, `$`, and backticks)). This is not a sandbox — only configure commands you trust. For public or shared setups keep it off or set `TRACE_PANE_DISABLE_KEEP_WARM=1` to hard-disable it (neither the UI nor the API can re-enable it then).

### Uninstall and cleanup

1. Run `stop.ps1` to stop the service; if you enabled autostart, also run `uninstall-autostart.ps1`.
2. Remove the「会话轨迹窗」skill in Doubao via「技能 → 管理」.
3. Delete the skill folder (or repository checkout). Runtime data lives only in its `state/`, `logs/`, and `run/` folders.

## Security and privacy

- **Loopback only**: the server binds to `127.0.0.1` only (default port 47831, manually changeable or with optional bounded auto-increment); every request validates that `Host` is `127.0.0.1:<actual port>` or `localhost:<actual port>`, preventing DNS rebinding.
- **Same-origin write gate**: `POST` endpoints require `Origin`/`Referer` (when present) to be same-origin, `Sec-Fetch-Site` (when present) to be `same-origin` or `none`, the custom header `X-Trace-Pane: 1`, and `Content-Type: application/json`. No CORS allow headers are returned and `OPTIONS` preflight gets 405, so cross-site pages cannot write or read responses. The local exit endpoint `POST /api/shutdown` (used only by `stop.ps1`) is protected by the same gate.
- **Input and response boundaries**: request body limit 64KB (413); invalid/empty JSON or non-object body 400; wrong Content-Type 415; unknown routes 404; static routes serve only `/` and `/index.html`, never directory listings or state/log files. Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, `Cross-Origin-Resource-Policy: same-origin`, and CSP (`default-src 'self'`, allowing same-page inline script/style).
- **No network, no exfiltration**: the service only reads local Doubao data; it never accesses the internet, never writes to the Doubao database, and never sends data anywhere. Only when you expand "系统与硬件" does it read the hostname, CPU model, and resource values locally; those never enter the default snapshot, never go to logs, and are never sent off-machine.
- **Privacy redaction**: `/api/health`, default snapshots, catalog source details (`sourceDetail`), startup logs, and the footer never expose the local username, profile directory, repository absolute path, or internal addresses; `config.json` ships with `repo` empty and nothing is read unless explicitly configured or auto-detected. Auto-detection only checks whether the tool directory and the launch/working directory themselves are inside a Git work tree — it never walks other directories. Absolute paths in project-panel process commands are redacted to `…\filename`; in all cases the API returns only the repository folder name (`POST /api/repo` likewise echoes only the folder name; the full path is stored locally only in the git-ignored `config.local.json`).
- **Runtime data**: written only to `state/`, `logs/`, and `run/` inside the skill folder (plus the git-ignored `config.local.json` when a repository is saved from the panel); all are excluded by `.gitignore` and from release packages. Files such as `state/session-metrics.json` contain local trajectory path references — do not share them publicly.
- **Uploading the skill is not uploading your data**: uploading the ZIP to Doubao uploads the skill's open-source code and docs (17 files) only; it does not include your `state/`, `logs/`, session content, or any local data.
- **Security boundary**: the protections above target browser cross-site/cross-origin and DNS-rebinding threats; they do not isolate other local processes running as the same OS user. Report security issues through [private vulnerability reporting](https://github.com/ZenHG/trace-pane/security/advisories/new).

## Release and open-source hygiene

- **License**: [MIT](LICENSE), with neutral collective attribution `trace-pane contributors`. License scope and trademark boundary are in [LICENSING.md](LICENSING.md); third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Security policy**: see [SECURITY.md](SECURITY.md) (V0.2.1 and `main` are supported; report vulnerabilities privately and do not disclose exploitable details in public issues).
- **Contributing**: see [CONTRIBUTING.md](CONTRIBUTING.md) (zero runtime dependencies, loopback only, do not change data semantics, keep docs in sync, run checks before committing).
- **Changelog**: see [CHANGELOG.md](CHANGELOG.md) (current public version V0.2.1; versions follow major.minor.patch, with `package.json` `version` as the release source of truth and runtime/UI/docs/archive names synchronized at release).
- **Release manifest**: see [RELEASE_MANIFEST.md](RELEASE_MANIFEST.md). The self-contained skill ZIP contains exactly 17 delivered files (`SKILL.md`, `assets/icon.png`, source, scripts, autostart scripts, docs, license) with `SKILL.md` at the ZIP root; `state/`, `logs/`, `run/`, `dist/`, screenshots, backups, private config, and repository-governance docs are not included.
- **Packaging**: `npm run pack` (`pack.mjs`, zero dependencies) reads the version from `package.json` (and verifies it matches `server.mjs`), copies the 17 delivered files to `dist\trace-pane\`, and writes a root-level `dist\trace-pane-skill-V0.2.1.zip`, then verifies each file. Outputs are git-ignored; the official asset is attached to [GitHub Release v0.2.1](https://github.com/ZenHG/trace-pane/releases/tag/v0.2.1) (older versions remain under [Releases](https://github.com/ZenHG/trace-pane/releases)).
- **Doubao skill spec checklist**: `name` is 1–64 chars and globally unique (`trace-pane`), `description` is non-empty and ≤300 chars (currently 127); `metadata.display_name` (≤128), `metadata.display_description` (≤300), and `metadata.icon` (`./`-prefixed, bundled PNG/JPG, 512×512, ≤500KB; `assets/icon.png` is 512×512 PNG, 329,355 bytes) are optional display fields that fall back to `name` / `description`. The package has 17 entries, about 1.06 MB (1.01 MiB) unpacked and 0.56 MB (0.53 MiB) zipped (decimal / binary — exact bytes are printed by `npm run pack`), well under Doubao's upload limits (ZIP ≤16MB, ≤1024 entries, single file ≤2MB, total unpacked ≤16MB).
- **Trademark and naming boundary**: the product and repository names stay neutral; Doubao marks are not used as the product name, repository name, logo, or icon; the first category title is "当前会话 · 实时观测" and the footer shows the unofficial notice; "Doubao" appears only in compatibility and data-source descriptions.
- **Zero dependencies**: Node built-ins only; no npm packages or vendored third-party code; `package.json` has empty `dependencies` and no `npm install` is required.
- **Docs language**: `README.md` (Simplified Chinese) and `README.en.md` (English) link to each other at the top; governance docs are bilingual or English. Local dev notes, raw test records, and release decisions are not committed (see `dev-local/` in `.gitignore`).
- **Link convention**: all external links in the repository use explicit Markdown links (`[text](URL)`) or angle-bracket URLs `<https://…>`. Never put a bare URL directly before Chinese punctuation — GitHub's autolinker swallows full-width parentheses or punctuation into the href and produces a broken link.

## Self-test

```powershell
npm run check      # syntax check (node --check)
npm run hygiene    # offline open-source hygiene gate (zero dependencies, no npm install)
node selftest.mjs  # full host self-test (needs Windows + Doubao desktop data + headless Chromium/Edge + service online)
```

- `npm run check` and `npm run hygiene` are offline and cross-platform; GitHub Actions runs both on Ubuntu (see `.github/workflows/ci.yml`).
- `node selftest.mjs` targets the current Windows host and covers HTTP service and security/privacy regressions, gzip, the four panels and lazy loading, live catalog parsing and stale fallback, send-record sampling and model-route comparison, quota dedup and `latestCharged`, the 10-step dual-track context reconstruction, port fallback and existing-instance reuse, headless Chromium rendering and CDP interaction, card-level DOM reuse and preference migration, and more.
- The self-test includes **live assertions coupled to host state**: it expects readable Doubao desktop data and current model-menu structure, WMI access to child command lines, and a latest send/billing turn that belongs to a chat model in the catalog. If the latest charge came from a non-chat model such as image generation, the dashboard honestly shows "model route/switch detected" and "unknown window", and six fixed assertions fail by design — that is honest behavior, not a regression. Fixture tests cover the deterministic branches.
- The full host self-test passes on Windows with Doubao desktop data and a headless Chromium/Edge; later local measurements live in the local dev notes (not committed).

## Environment variables

| Variable | Purpose |
| --- | --- |
| `TRACE_PANE_HOME` | Skill/repository directory (where `SKILL.md` and `launch.ps1` live; preferred for skill lookup) |
| `TRACE_PANE_PORT` | Override the listening port (default 47831; shared by `launch.ps1`, `server.mjs`, `report.mjs`; wins over `config.json.port`) |
| `TRACE_PANE_PORT_AUTO` | `1`/`true` enables optional bounded auto-increment, `0`/`false` disables it (overrides `config.json.portAutoIncrement`) |
| `TRACE_PANE_REPO` | Explicit repository monitored by "工程与构建" (highest priority; nothing is read when unset, `config.json.repo` / `config.local.json` are empty, and auto-detection finds nothing) |
| `TRACE_PANE_CWD` | Optional; `launch.ps1` passes the caller's working directory so a Git repository the dashboard was launched from is auto-detected (when running `server.mjs` directly the process working directory is used) |
| `TRACE_PANE_DISABLE_KEEP_WARM` | Set to `1` to hard-disable auto keep-warm (clears the command and blocks re-enabling via UI/API) |
| `NODE_EXE` | Explicit `node.exe` path for `launch.ps1` |
| `DOUBAO_PROFILE_DIR` | Override the Doubao profile directory (default: auto-detect the active workspace's profile or the most recently active `Profile *`) |
| `DOUBAO_AGENT_WORKSPACE` / `DOUBAO_USER_DATA_DIR` / `DOUBAO_SESSIONS_DIR` / `DOUBAO_LOCAL_STORAGE_DIR` / `DOUBAO_FRONTEND_LOG_DIR` / `DOUBAO_LAUNCHER_IDB_DIR` / `DOUBAO_CHAT_IDB_DIR` / `DOUBAO_CONTEXT_IDB_DIRS` | Override the Doubao workspace, User Data root, session trajectories, Local Storage, frontend logs, launcher IndexedDB, chat IndexedDB, or the list of multi-host IndexedDB dirs for context truth (semicolon-separated; migration/troubleshooting) |
| `TRACE_PANE_DISABLE_QUOTA_PROBE` | Set to `1` to disable the remaining-quota UIA read-only probe (never reads the Doubao dialog; an existing anchor can still be reduced by log consumption) |
| `DOUBAO_CATALOG_FIXTURE` | Raw menu JSON fixture for tests (takes precedence over the live source) |
| `CHROME_PATH` | Headless Chromium / Chrome / Edge path for `selftest.mjs` |

## Known limits

- **Current model source**: the hero title and current model key read Local Storage `mode_select_value` from `chrome://doubao-chat` and `chrome://doubao-launcher`, picking the most recent LevelDB sequence number (`seq`) across both sources. It represents the menu selection; the version suffix in the hero title comes from the selected model itself (the `MMDD` end of the model key `…-26MMDD`), so it stays visible after switching models before the next send; when the menu tag's claimed "NNNN 更新" disagrees with the key suffix, the hero shows a "菜单标称 ≠ 键" warning badge (the key is authoritative; the menu tag is display copy). When the latest send or billed model differs, the card honestly flags a model route/switch and bases the context window on the latest sent/billed model. Doubao buffers frontend log writes, so a fresh send sample or reasoning effort may take a short while to appear on disk.
- **Context usage is dual-track (read-first, estimate fallback)**: Doubao's true "context usage" is cached in each host's IndexedDB message field `ext.context_window_usage` (`state.mainTaskDataMap[*].receivedMessages[*].extra.ext`, serialized with Snappy + V8 SSV and structurally decoded); the messages behind the "技能 → 用量" page live in the launcher host, so Trace Pane merges the chat / launcher / text-picker whitelisted hosts (each LevelDB has its own sequence counter, so cross-host recency is ordered by monotonic message ID, with same-message streaming updates tie-broken by usage and sequence). The dashboard matches the current session ID to its latest synced reply and reads `system_prompt / messages / skills / tools` plus `total_window_size` (~4s cache, re-read only when cache files change; read-only, never writes Doubao data or restarts the app). When found, the headline uses the real value (no `≈`) and the 70% / 85% thresholds use it too; when not found (no reply yet, cache evicted by Doubao, format changed, or cache dir missing), the truth indicator honestly reads "not readable locally" and the headline falls back to the local trajectory reconstruction prefixed `≈`. **Why composition often shows only 4 categories**: the trajectory estimate only counts locally visible content, with at most 6 categories (tool results / tool-call arguments / assistant replies / user messages / images / other) — only non-zero items are shown, commonly 4–5 categories (images/attachments add the 5th when present) — and excludes system prompts, skill definitions, and tool schemas; when truth is available the composition card also shows the real 4 server-side components (system prompt / messages / skills / tools), which is why the local estimate is usually much smaller. When the estimate exceeds the current model window, it shows `≈ ≥W / W · 估算超窗` and keeps the raw value, never flattening to 100% or faking truncation; the estimation start moves forward only when a newer user turn arrives, a local reconstruction convention, not real Doubao compression or truncation.
- **Real balance is not readable; remaining quota is read from the Doubao dialog**: frontend logs do not contain balance fields; the dashboard says "真实余额 · 本地不可读（日志不含余额）". Use Doubao's "额度管理 / 常用-用量" page. Per-turn consumption is read from frontend logs; logs roll over by day, so turns that already rotated out cannot be counted, and "已减免" (waived) turns are recorded at their nominal waived amount without being subtracted from the balance or counted into charged consumption. Remaining quota (plan / gift) is never written to disk — it only exists in the rendered "订阅与额度管理" dialog (avatar menu → 可用额度). Trace Pane reads those numbers read-only via Windows UI Automation and persists the anchor (`state/quota-balance.json`, low-frequency background probe every ~12–20s, auto-refreshing while the dialog is open; you can also click "立即同步" in the quota card). After the dialog closes, later per-turn log consumption is deducted by pool and marked as an estimate; when nothing has been read yet it says "尚未读到"; waived / daily-free turns that do not touch the balance are not deducted.
- **Hot cache is a reference**: default TTL and warning are empirical local values, not official Doubao cache durations; real cache lifetime cannot be verified locally, so states and remaining ratios are only advance hints, and auto keep-warm is based on that reference too.
- **The model catalog may go stale**: live parsing reads the current Doubao launcher IndexedDB; if Doubao changes its storage format or menu structure, the dashboard validates the structure, shows a hint, and falls back to stale (keeping the last valid catalog, or the bundled `models.json` baseline if parsing never succeeded). Update the parser and click "↻ 刷新目录".
- **Windows only**: start/stop/autostart scripts are PowerShell; process and hardware sampling use Windows APIs, so other operating systems are not supported.
- **Performance and limits**: default 1s polling with background pause; expanding "系统与硬件" or generating a reply may briefly raise CPU. Very long sessions keep at most the latest 40,000 events for reconstruction, so extreme cases may read low (noted in the UI); trajectories larger than 40 MB are not fully replayed and the composition is marked「未完整重建」(not fully rebuilt). The project and system panels return the last result immediately and refresh in the background: the panel appears instantly on first expand, process probes fill in about 2–4 seconds later, and snapshot requests are never blocked by slow probes. Other local processes running as the same OS user can still reach the loopback API; there is no multi-user isolation.

## License

[MIT](LICENSE) © trace-pane contributors. See [LICENSING.md](LICENSING.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).