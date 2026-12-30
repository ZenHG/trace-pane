# Security Policy / 安全策略

## Supported versions / 支持版本

`V0.2.0` (current latest release) and the `main` branch. / 当前支持 `V0.2.0`（最新发布）与 `main` 分支。

## Reporting a vulnerability / 漏洞报告

Use GitHub's **Report a vulnerability** (private vulnerability reporting) channel: [Private vulnerability report](https://github.com/ZenHG/trace-pane/security/advisories/new). Do not open a public issue for exploitable findings. Include reproduction steps, affected file/line, and impact; expect an initial response within 7 days.

请通过 GitHub 的 **Report a vulnerability（私有漏洞报告）** 渠道提交：[提交私有漏洞报告](https://github.com/ZenHG/trace-pane/security/advisories/new)。不要在公开 Issue 中披露可直接利用的细节。请附复现步骤、受影响文件/行号与影响范围；我们会在 7 天内给出首次响应。一般问题请开 [Issue](https://github.com/ZenHG/trace-pane/issues)。

## Scope and hard boundaries / 范围与安全边界

- The server binds only to `127.0.0.1` and validates the loopback `Host` header; write APIs require same-origin `Origin`/`Referer`, `Sec-Fetch-Site`, `X-Trace-Pane: 1`, and `Content-Type: application/json`. No CORS headers are returned.
- `/api/health`, default snapshots, `/api/handoff`, model `sourceDetail`, startup logs, and footer must not expose usernames, profile directories, repository absolute paths, or internal addresses. Process command paths are redacted to `…\filename`.
- Do not commit secrets, tokens, private keys, personal emails, local machine paths, `.env*` files, or runtime state (`state/`, `logs/`, `run/`, `dist/`). `npm run hygiene` enforces the offline checks.
- Auto keep-warm is disabled by default. When enabled, the saved command runs as a single local executable with arguments **without a shell** (`execFile`), with a 15s timeout, cooldown, and per-session limit; shell metacharacters (`` | & ; > < $ ` ``) are rejected at both config time and execution time. This is user-authorized local command execution, not a sandbox; only configure trusted commands. For public/shared deployments, keep it off or set `TRACE_PANE_DISABLE_KEEP_WARM=1` to hard-disable it (UI and API cannot re-enable; config/API updates to `autoKeepWarm` or `command` return 403). The saved command lives only in `state/cache-watch.json`, which is excluded from Git and release packages.
- Model catalog parsing is read-only against the local Doubao launcher IndexedDB. The dashboard never fetches external URLs, never starts remote services, and never writes to the Doubao database.
- Security controls protect against browser cross-origin/CSRF/DNS-rebinding threats; they do not isolate other processes running as the same OS user.

## Release hygiene / 发布卫生

Report any private-path leakage, forbidden residue, credential exposure, or dependency/license contamination through the same private reporting channel. See [LICENSING.md](LICENSING.md) for license scope and [CONTRIBUTING.md](CONTRIBUTING.md) for contribution rules.

如发现私有路径泄漏、禁用词残留、凭据暴露或许可/依赖污染，也请通过同一私有渠道报告。许可范围见 [LICENSING.md](LICENSING.md)，贡献规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。