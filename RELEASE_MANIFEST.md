# Release Manifest · Trace Pane V0.1

本文件是公开仓库与发布包的文件清单说明。**技能发布 ZIP 固定包含下表 17 个交付文件（平铺，根目录直接有 `SKILL.md`，图标位于 `assets/icon.png`）**；仓库另含一组治理文件（双语英文 README、安全策略、许可说明、贡献指南、打包脚本、CI 与开源卫生门禁），随 Git 仓库分发但不进入技能 ZIP。运行期 `state/`、`logs/`、`run/`、`dist/` 与私有覆盖配置不得进入 Git 仓库或发布 ZIP。

发布包由 `npm run pack`（`pack.mjs`，零依赖）从当前仓库内容生成：`dist/trace-pane/`（可直接上传的文件夹）与 `dist/trace-pane-skill-V0.1.zip`（可直接上传的 ZIP，条目位于根目录）；两者均已列入 `.gitignore`，正式附件随 GitHub Release 提供。

## 技能发布包应包含（17 个交付文件）

| 文件 | 作用 |
| --- | --- |
| `SKILL.md` | 自包含自定义技能入口（根目录、`name: trace-pane`、`description ≤ 300`、含非官方声明；`metadata.display_name / display_description / icon` 为豆包展示字段） |
| `assets/icon.png` | 技能图标（`metadata.icon: ./assets/icon.png`；PNG、512×512、≤500KB；中性图形，不使用豆包/Doubao 标识） |
| `server.mjs` | 零依赖 Node 本地服务（仅监听 `127.0.0.1` 回环，默认端口 47831，可选有界自动顺延），HTTP API、采集与状态持久化 |
| `index.html` | 单页看板前端（四栏开合、双轨上下文、热缓存、设置） |
| `models.json` | 内置模型目录基线快照（仅在本地菜单解析从未成功时兜底） |
| `config.json` | 默认配置（端口、可选端口顺延开关/上限、TTL、分类；`repo` 为空，不内置本机路径） |
| `launch.ps1` | Windows 启动脚本（自动探测 Node，支持 `NODE_EXE` 覆盖；读取实际端口/`run\server.port`） |
| `stop.ps1` | Windows 停止脚本 |
| `install-autostart.ps1` | 可选：当前用户启动文件夹快捷方式，登录后静默启动服务 |
| `uninstall-autostart.ps1` | 撤销自动启动快捷方式 |
| `report.mjs` | 命令行推送任务进度到 `/api/push` |
| `selftest.mjs` | 自检脚本（真实服务只读 + 临时隔离实例 + 无头 Chromium/CDP） |
| `README.md` | 使用说明、快速打开、口径、接口、安全与隐私、已知边界、非官方声明 |
| `CHANGELOG.md` | 版本变更记录（当前公开版 V0.1） |
| `LICENSE` | MIT 许可证（中性集体署名 `trace-pane contributors`，不主张独占；第三方权利见 `THIRD_PARTY_NOTICES.md`） |
| `.gitignore` | 排除运行期状态、日志、临时文件、`dist/` |
| `RELEASE_MANIFEST.md` | 本发布文件清单与发布决定 |

## 仓库治理文件（随 Git 分发，不进入技能 ZIP）

| 文件 | 作用 |
| --- | --- |
| `README.en.md` | English README（与 `README.md` 顶部互链，覆盖启动、端口占用、口径、接口、安全、开源卫生、自检与已知边界） |
| `SECURITY.md` | 安全策略、私有漏洞报告渠道、范围与硬边界（中英文） |
| `LICENSING.md` | 单一 MIT 许可范围、零第三方运行时依赖与商标边界说明 |
| `THIRD_PARTY_NOTICES.md` | 第三方权利声明、不主张独占与署名/移除渠道（中英文） |
| `CONTRIBUTING.md` | 贡献指南、开发流程、PR 检查清单与维护红线 |
| `package.json` | 零依赖脚本入口（`check` / `hygiene` / `pack` / `hooks` / `start` / `test`）与 MIT 元数据；`dependencies` 为空 |
| `hygiene.mjs` | 离线开源卫生门禁：文件清单、双语文档、SKILL 元数据与图标、许可/安全/贡献文档、默认配置、忽略规则、禁用词/隐私/长数字 ID/密钥扫描 |
| `pack.mjs` | 零依赖打包脚本（`npm run pack`）：把 17 个交付文件复制到 `dist/trace-pane/` 并写出根级 `dist/trace-pane-skill-V0.1.zip`，随后逐文件校验一致性 |
| `.gitattributes` | 统一文本 LF 换行，二进制/压缩包按 binary 处理 |
| `.github/workflows/ci.yml` | GitHub Actions：在 Ubuntu 上执行 `npm run check` 与 `npm run hygiene`（`selftest.mjs` 依赖本机 Windows + 豆包桌面端 + Chromium，不在 CI 中运行） |
| `.github/ISSUE_TEMPLATE/bug_report.yml` | Bug 反馈模板（要求脱敏本机路径/账号信息，安全漏洞引导至 `SECURITY.md`） |
| `.github/ISSUE_TEMPLATE/feature_request.yml` | 功能建议模板（零依赖、仅回环、不把估算写成真值等边界确认） |
| `.github/ISSUE_TEMPLATE/config.yml` | Issue 模板配置（允许空白 Issue；不预填假 URL，仓库与私有报告入口见 `CONTRIBUTING.md`、`SECURITY.md`） |
| `.github/pull_request_template.md` | PR 检查清单（check/hygiene/selftest、双语文档同步、V0.1 版本约束、17 文件 ZIP、隐私与诚实口径） |
| `.githooks/pre-commit` | 可选本地提交前卫生门禁（`npm run hooks` 启用） |

## 应排除（不进入 Git / 压缩包）

- `state/`：运行期缓存（会话指标、目录缓存、日志扫描偏移、热缓存状态与配置），含本机路径/会话轨迹引用，**必须排除**。
- `logs/`：启动器 stdout/stderr 日志，**必须排除**。
- `run/`：PID 文件，**必须排除**。
- `dist/`：本地打包输出（技能目录 / ZIP），已列入 `.gitignore`。
- `.git/`（构建发布 ZIP 时排除；开源仓库本身需要）。
- 任何 `*.log`、`*.tmp`、`*.bak`、`*.zip`、`screenshots/`、浏览器临时用户目录、`node_modules/`。
- `config.local.json` / `*.local`：本机私有覆盖配置（如需配置 `repo` 或 `catalog.sourceDir`，建议使用环境变量或本地覆盖文件，不要改默认 `config.json` 后提交）。

## 自包含技能包（V0.1）

- 生成方式：在仓库根目录执行 `npm run pack`（`pack.mjs`），产物为 `dist\trace-pane\` 文件夹与 `dist\trace-pane-skill-V0.1.zip`；`dist/` 不入库，正式附件随 GitHub Release（`v0.1.0`）提供，也可在仓库页直接下载。
- 上传豆包自定义技能时，使用 `dist\trace-pane\` 文件夹或 `dist\trace-pane-skill-V0.1.zip`（豆包「插件·技能·伙伴 → 技能 → + 添加 → 上传技能」，支持 ZIP 或文件夹）。
- ZIP 根目录必须直接包含 `SKILL.md`（`pack.mjs` 把条目直接写到 ZIP 根，不额外套一层目录），`name: trace-pane`，`description` 129 字符（≤ 300），`metadata.display_name / display_description / icon` 均为字符串，图标 `assets/icon.png` 为 512×512 PNG（约 322KB ≤ 500KB）。整包 17 个条目、解压约 0.92MB、ZIP 约 0.52MB（远低于豆包上限：ZIP ≤ 16MB、条目 ≤ 1024、单文件 ≤ 2MB、解压总量 ≤ 16MB）。仓库治理文件不进入 ZIP。
- 包内 `launch.ps1`、`server.mjs`、`index.html` 等同级平铺，自包含运行；不依赖外部工作区路径。技能按 `TRACE_PANE_HOME` → 当前工作目录 → 用户目录 → 豆包 Profile 的 `.user_skills\trace-pane`、工作区常见位置依次探测 `launch.ps1`；也可由 Agent/用户直接把 `$mon` 指向包目录。

## 首启行为

- 无需预置 `state/`、`logs/`、`run/`：`node server.mjs` 首启只自动创建 `state/` 并正常监听；`logs/`、`run/` 由 `launch.ps1` 按需创建（直接 `node server.mjs` 前台运行时不会生成这两个目录）。
- 无 `models.json` 以外数据时，默认快照仍返回基础结构，模型卡使用打包基线并标明来源；不会伪造豆包实时数据。
- 未配置 `repo` 时不读取任何 Git 仓库，工程栏显示「未配置监测仓库」。

## 发布决定与残余事项

1. **发布路径**：本地开源工具 + 自包含自定义技能（中性名称 + 非官方声明）；公开商店上架需企业资质与 Remote MCP 等要求，暂不走商店提审。
2. **版本号**：当前完全定稿为 **V0.1**；正式发布后的更新再递增版本号。
3. **自动保温命令**：保留该功能但默认关闭，以无 shell 方式执行单个可执行文件与参数（拒绝 `| & ; > < $ \``），界面/文档有「非沙箱」提示、同源/自定义头门禁与 `TRACE_PANE_DISABLE_KEEP_WARM=1` 硬开关；公开商店版本若制作，应移除或改为白名单模板。
4. **`LICENSE` 版权主体**：保留中性集体署名 `trace-pane contributors`，不主张个人独占；`THIRD_PARTY_NOTICES.md` 声明第三方权利与署名/移除渠道，不编造具体来源。
5. **公开仓库地址 / Issues**：https://github.com/ZenHG/trace-pane（默认分支 `main`，已启用 Issues 与 Private vulnerability reporting）；`.github/ISSUE_TEMPLATE/config.yml` 不预填外部链接，入口见 `CONTRIBUTING.md` 与 `SECURITY.md`。
6. **快速打开**：通过 `install-autostart.ps1` 让服务登录后常驻；豆包内使用右侧标签页（按会话恢复）或把已安装的「本地会话观测台」技能加入个人工作台作为固定入口。
7. **图标与展示**：`SKILL.md` 增加 `metadata.icon: ./assets/icon.png`（中性双栏观测面板图形，不含豆包/Doubao 标识），按豆包技能开发规范提供 512×512 PNG（≤500KB）；不配置图标也能上传使用，配置后技能列表/卡片展示更完整。
8. **GitHub Release**：`v0.1.0` Release 附件为 `trace-pane-skill-V0.1.zip`（`npm run pack` 生成）；仓库 Topics 与 About 描述由维护者补充。