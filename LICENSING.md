# License Scope / 许可范围

## Single license track / 单一许可轨道

| Scope / 范围 | License / 许可 | Notes / 说明 |
| :--- | :--- | :--- |
| Entire repository: `server.mjs`, `index.html`, PowerShell scripts, `report.mjs`, `selftest.mjs`, `hygiene.mjs`, `models.json`, skills, documentation, and configuration | **MIT** (`LICENSE`) | Copyright holder: `local-session-monitor contributors`. Replace with a real author/organization before formal publication if desired. / 版权主体当前为通用贡献者署名，正式发布前可替换为真实作者或组织。 |

## Third-party dependencies / 第三方依赖

- **Zero runtime npm dependencies**: the service, dashboard, CLI, self-test, and hygiene gate use only Node.js built-in modules. `package.json` declares scripts and license only; no vendored third-party source code or binaries are included.
- **No GPL or non-commercial code**: all files in this repository are delivered under the root MIT license unless a future file explicitly states otherwise in its header or adjacent license file.
- **Doubao compatibility data**: `models.json` is a bundled baseline snapshot of local model-menu metadata used only as a fallback when live parsing has never succeeded. It contains no third-party source code or binaries. Product names and trademarks belong to their respective owners; this project is not affiliated with or endorsed by them.
- **Bundled documentation**: README, SECURITY, LICENSING, CONTRIBUTING, CHANGELOG, and RELEASE_MANIFEST are part of this repository under MIT.