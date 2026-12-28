# Contributing / 贡献指南

Thanks for improving Trace Pane. / 感谢参与本地会话观测台。

## Ground rules / 基本约定

- Keep the project **zero-runtime-dependency** (Node built-ins only; no npm packages, no vendored third-party code).
- Target only the Doubao desktop app; never add other app sources or generic vendor names.
- Preserve honest labels: read vs estimate vs stale vs unknown must remain explicit; never fabricate balance, context usage, multipliers, or real-time status.
- Do not change collection/calculation/decision logic together with copy-only changes without documenting it in `CHANGELOG.md`.
- Never commit `state/`, `logs/`, `run/`, `dist/`, `.env*`, private keys, local usernames/profile directories, or private repository paths.
- Keep the skill release ZIP structure: 17 flat files (`SKILL.md` + `assets/icon.png` + 15 root files) with `SKILL.md` at the root (see `RELEASE_MANIFEST.md`); rebuild with `npm run pack`.

## Development workflow / 开发流程

```powershell
# 1. Syntax and offline open-source hygiene (no npm install needed)
npm run check
npm run hygiene

# 2. Rebuild the uploadable skill package (dist/trace-pane/ + dist/trace-pane-skill-V0.1.zip)
npm run pack

# 3. Optional local pre-commit hook
npm run hooks

# 4. Full environment self-test on the current Windows host
node selftest.mjs
```

- `npm run check` and `npm run hygiene` are offline and cross-platform; GitHub Actions runs both on Ubuntu (`ci.yml`). `selftest.mjs` is **not** run in CI because it needs a Windows host with the Doubao desktop app installed, a running local service, and headless Chromium — record its `RESULT` line in the PR when you change server/UI/API code.
- After changing `index.html` only: refresh the browser page. Changing `server.mjs` or `config.json`: restart with `stop.ps1` + `launch.ps1` before re-running `selftest.mjs`.
- Update `README.md` and `README.en.md` together, plus `SKILL.md`, `CHANGELOG.md`, `RELEASE_MANIFEST.md`, and the user-level skill when behavior or user-visible wording changes.
- Do not increment the version beyond V0.1 unless a formal release has been made. When in doubt, document the change under V0.1 in `CHANGELOG.md`.
- Use the issue templates in `.github/ISSUE_TEMPLATE/` and the PR checklist in `.github/pull_request_template.md`; redact local usernames, profile directories, and private paths from reports and logs.

## Remote repository / 远程仓库

- Repository / 仓库：https://github.com/ZenHG/trace-pane
- Issues：https://github.com/ZenHG/trace-pane/issues
- Default branch / 默认分支：`main`；`git remote add origin https://github.com/ZenHG/trace-pane.git` then `git push -u origin main`.
- **Issues** and **Private vulnerability reporting** are enabled; `SECURITY.md` points to the private reporting channel. The offline hygiene gate rejects unverified forge URLs in security/contribution docs.
- `LICENSE` and `LICENSING.md` use the neutral collective attribution `trace-pane contributors`; `THIRD_PARTY_NOTICES.md` documents third-party rights and the attribution/removal channel.

## Pull request checklist / 提交检查

- [ ] `npm run check` passes
- [ ] `npm run hygiene` passes
- [ ] `node selftest.mjs` reports 0 failed (when server/UI/API changed)
- [ ] README (both languages) and other affected docs are synchronized
- [ ] No secrets, local paths, runtime state, or build artifacts are staged
- [ ] `config.json` still ships with `repo` empty

## Security / 安全

Do not open public issues for exploitable findings; follow `SECURITY.md` and use private vulnerability reporting.