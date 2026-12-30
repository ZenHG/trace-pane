# Contributing / 贡献指南

Thanks for improving Trace Pane. / 感谢参与会话轨迹窗。

- Repository / 仓库：[github.com/ZenHG/trace-pane](https://github.com/ZenHG/trace-pane)（默认分支 `main`）
- Issues：[github.com/ZenHG/trace-pane/issues](https://github.com/ZenHG/trace-pane/issues)
- 安全问题：请按 [SECURITY.md](SECURITY.md) 走私有的 [Report a vulnerability](https://github.com/ZenHG/trace-pane/security/advisories/new) 渠道，不要开公开 Issue 披露可直接利用的细节。

## Ground rules / 基本约定

- Keep the project **zero-runtime-dependency** (Node built-ins only; no npm packages, no vendored third-party code).
- Target only the Doubao desktop app; never add other app sources or generic vendor names.
- Preserve honest labels: read vs estimate vs stale vs unknown must remain explicit; never fabricate balance, context usage, multipliers, or real-time status. Never flatten over-window context to 100% or add fake truncation counters.
- Do not change collection/calculation/decision logic together with copy-only changes without documenting it in `CHANGELOG.md`.
- Never commit `state/`, `logs/`, `run/`, `dist/`, `.env*`, private keys, local usernames/profile directories, private repository paths, screenshots, or local dev notes (`dev-local/` is git-ignored).
- Keep the skill release ZIP structure: 17 flat files (`SKILL.md` + `assets/icon.png` + 15 root files) with `SKILL.md` at the root (see [RELEASE_MANIFEST.md](RELEASE_MANIFEST.md)); rebuild with `npm run pack`.
- Keep UI behavior: every panel is collapsible; Project / Models / Hardware stay collapsed and are sampled only on expand; hardware stays at the bottom; refresh rate is 0.5–3600s with background pause.

## 开源文档 vs 本地开发文档

- **开源文档（入库）**：`README.md`、`README.en.md`、`CONTRIBUTING.md`、`SECURITY.md`、`LICENSING.md`、`THIRD_PARTY_NOTICES.md`、`CHANGELOG.md`、`RELEASE_MANIFEST.md`、`SKILL.md`。面向用户与贡献者，只写产品事实、使用方法与公开约定；不写本机路径、个人账号、实测流水账或内部发布决定。
- **本地开发文档（不入库）**：`dev-local/`（本机笔记、测试记录、发布决定、旧版归档）。该目录已在 `.gitignore` 中排除，`hygiene.mjs` 遍历时跳过；请勿强制 `git add -f`。
- **链接写法**：外部链接一律用显式 Markdown 链接 `[文字](URL)` 或尖括号 URL `<https://…>`。不要把裸 URL 紧跟在中文标点（如 `（`、`，`、`。`）前面——GitHub 自动链接会把全角标点吞进 href，导致点击 404。`npm run hygiene` 会拒绝这类写法。

## Development workflow / 开发流程

```powershell
# 1. Syntax and offline open-source hygiene (no npm install needed)
npm run check
npm run hygiene

# 2. Rebuild the uploadable skill package (dist/trace-pane/ + dist/trace-pane-skill-V<version>.zip; currently V0.2.1)
npm run pack

# 3. Optional local pre-commit hook
npm run hooks

# 4. Full environment self-test on the current Windows host
node selftest.mjs
```

- `npm run check` and `npm run hygiene` are offline and cross-platform; GitHub Actions runs both on Ubuntu (`.github/workflows/ci.yml`). `selftest.mjs` is **not** run in CI because it needs a Windows host with the Doubao desktop app installed, a running local service, and headless Chromium — record its `RESULT` line in the PR when you change server/UI/API code, and say whether failures are live-data coupled.
- After changing `index.html` only: refresh the browser page. Changing `server.mjs` or `config.json`: restart with `stop.ps1` + `launch.ps1` before re-running `selftest.mjs`.
- Update `README.md` and `README.en.md` together, plus `SKILL.md`, `CHANGELOG.md`, `RELEASE_MANIFEST.md`, and the user-level skill when behavior or user-visible wording changes.
- **Versioning (no longer locked)**: `package.json` `version` (`X.Y.Z`) is the single release source of truth. At release time sync it with `server.mjs` `VERSION`, the default version in `index.html`, `SKILL.md`, `README.md`, `README.en.md`, `SECURITY.md`, `RELEASE_MANIFEST.md`, and the version section in `CHANGELOG.md`; `npm run hygiene` verifies the match, and `npm run pack` derives `trace-pane-skill-V<version>.zip` from `package.json`. Document changes under the next version section (or an Unreleased draft) in `CHANGELOG.md`, then tag `vX.Y.Z` and create the GitHub Release with the rebuilt ZIP. Current version: **V0.2.1**.
- **版本号规则（已解除锁定）**：`package.json` 的 `version`（`X.Y.Z`）是发布版本唯一来源；发布时同步更新 `server.mjs` 的 `VERSION`、`index.html` 默认版本、`SKILL.md`、`README.md`、`README.en.md`、`SECURITY.md`、`RELEASE_MANIFEST.md` 与 `CHANGELOG.md` 的版本段落，`npm run hygiene` 会校验一致，`npm run pack` 自动按版本生成 `trace-pane-skill-V<version>.zip`。未发布改动记入 `CHANGELOG.md` 的下一版本草稿；发布时打 `vX.Y.Z` tag 并创建附带 ZIP 的 GitHub Release。当前版本：**V0.2.1**。
- Use the issue templates in `.github/ISSUE_TEMPLATE/` and the PR checklist in `.github/pull_request_template.md`; redact local usernames, profile directories, and private paths from reports and logs.
- 维护红线：只服务豆包桌面端；`selftest.mjs` 的洗净/隐私/长数字 ID/编辑器名守卫必须通过；临时文件与截图只能放系统临时目录并在 `finally` 清理，不得留在 `%TEMP%` 或工作区。

## Repository notes / 仓库说明

- Default branch / 默认分支：`main`。`git remote add origin https://github.com/ZenHG/trace-pane.git` then `git push -u origin main`.
- **Issues** and **Private vulnerability reporting** are enabled; [SECURITY.md](SECURITY.md) points to the private reporting channel. The offline hygiene gate rejects unverified forge URLs in security/contribution docs.
- [LICENSE](LICENSE) and [LICENSING.md](LICENSING.md) use the neutral collective attribution `trace-pane contributors`; [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) documents third-party rights and the attribution/removal channel.

## Pull request checklist / 提交检查

- [ ] `npm run check` passes
- [ ] `npm run hygiene` passes
- [ ] `node selftest.mjs` reports 0 failed (when server/UI/API changed; explain any live-data-coupled failures)
- [ ] README (both languages) and other affected docs are synchronized; no local dev notes or machine-specific details leaked into tracked docs
- [ ] All links use explicit Markdown links and resolve correctly
- [ ] No secrets, local paths, runtime state, or build artifacts are staged (`git status --ignored` shows `dev-local/`, `dist/`, `state/`, `logs/`, `run/` as ignored)
- [ ] Release version is synchronized across `package.json`, `server.mjs`, `index.html`, `SKILL.md`, README, `SECURITY.md`, `RELEASE_MANIFEST.md`, and `CHANGELOG.md` when cutting a release
- [ ] `config.json` still ships with `repo` empty

## Security / 安全

Do not open public issues for exploitable findings; follow [SECURITY.md](SECURITY.md) and use private vulnerability reporting.