# License Scope / 许可范围

## Single license track / 单一许可轨道

| Scope / 范围 | License / 许可 | Notes / 说明 |
| :--- | :--- | :--- |
| Entire repository: `server.mjs`, `index.html`, PowerShell scripts, `report.mjs`, `selftest.mjs`, `hygiene.mjs`, `models.json`, skills, documentation, and configuration | **MIT** (`LICENSE`) | Copyright holder: `local-session-monitor contributors` (placeholder). A real author/organization must replace it before public distribution. / 版权主体当前为通用占位署名，正式公开发布前必须替换为真实作者或组织。 |

## Third-party dependencies / 第三方依赖

- **Zero runtime npm dependencies**: the service, dashboard, CLI, self-test, and hygiene gate use only Node.js built-in modules. `package.json` declares scripts and license only; no vendored third-party source code or binaries are included.
- **No GPL or non-commercial code**: all files in this repository are delivered under the root MIT license unless a future file explicitly states otherwise in its header or adjacent license file.
- **Doubao compatibility data**: `models.json` is a bundled baseline snapshot of local model-menu metadata used only as a fallback when live parsing has never succeeded. It contains no third-party source code or binaries. Product names and trademarks belong to their respective owners; this project is not affiliated with or endorsed by them.
- **Trademark boundary / 商标边界**: the project name, repository name, and dashboard logo remain neutral (`观` / Local Session Monitor). “豆包 / Doubao” is used only for nominative compatibility and data-source descriptions; the project does not use Doubao logos or official marks as its identity and does not imply endorsement. Do not rename the project or repository to use “豆包 / Doubao” as a product name without written permission. / 产品名、仓库名与看板标识保持中性；“豆包 / Doubao”仅用于兼容对象与数据来源的客观说明，不使用其 LOGO 或官方标识作为本项目身份，也不暗示官方认可。未经书面许可，不要将“豆包 / Doubao”作为产品名或仓库名使用。
- **Bundled documentation**: README, SECURITY, LICENSING, CONTRIBUTING, CHANGELOG, and RELEASE_MANIFEST are part of this repository under MIT.