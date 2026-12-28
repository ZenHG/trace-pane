## Summary / 变更摘要

<!-- What changed and why? Link the related issue if one exists. -->

## Scope / 影响范围

- [ ] `server.mjs` (restart required: `stop.ps1` + `launch.ps1`)
- [ ] `index.html` (refresh only)
- [ ] scripts / tests / docs / release package

## Checklist / 提交检查

- [ ] `npm run check` passes
- [ ] `npm run hygiene` passes
- [ ] `node selftest.mjs` reports 0 failed (when server/UI/API changed; attach the RESULT line without private paths)
- [ ] `README.md`, `README.en.md`, `SKILL.md`, `CHANGELOG.md`, `RELEASE_MANIFEST.md` and the user-level skill are synchronized when behavior or wording changes
- [ ] Version remains **V0.1** (do not bump before a formal release)
- [ ] `config.json` still ships with `repo` empty; no `state/`, `logs/`, `run/`, `dist/`, secrets, or private paths are staged
- [ ] Skill release ZIP (if regenerated with `npm run pack`) still has 17 flat files with `SKILL.md` at the root (`assets/icon.png` included)
- [ ] Estimates remain clearly labeled and are never presented as server-side truth; no fabricated balance/context/UI values
- [ ] No runtime npm dependencies added; no deprecated or leftover vendor/editor residue introduced