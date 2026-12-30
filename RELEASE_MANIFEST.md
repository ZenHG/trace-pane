# Release Manifest / 发布清单

本文件说明公开仓库与发布包各包含什么。**技能发布 ZIP 固定包含下表 17 个交付文件**，全部位于 ZIP 根目录（图标在 `assets/icon.png`），根目录直接有 `SKILL.md`；仓库另含一组治理文件，随 Git 仓库分发但不进入技能 ZIP。运行期 `state/`、`logs/`、`run/`、`dist/`、`dev-local/` 与私有覆盖配置不进入 Git 仓库或发布 ZIP。

- 打包命令：`npm run pack`（`pack.mjs`，零依赖）→ `dist/trace-pane/`（可直接上传的文件夹）与 `dist/trace-pane-skill-V0.2.1.zip`（可直接上传的 ZIP；版本号取自 `package.json`，并与 `server.mjs` 的 `VERSION` 校验一致）。
- 仓库：[github.com/ZenHG/trace-pane](https://github.com/ZenHG/trace-pane) · 发布附件：[Releases](https://github.com/ZenHG/trace-pane/releases/latest) · 问题反馈：[Issues](https://github.com/ZenHG/trace-pane/issues)

## 技能发布包应包含（17 个交付文件）

| 文件 | 作用 |
| --- | --- |
| `SKILL.md` | 自包含自定义技能入口（根目录、`name: trace-pane`、`description` 127 字符 ≤ 300、含非官方声明；`metadata.display_name / display_description / icon` 为豆包展示字段） |
| `assets/icon.png` | 技能图标（`metadata.icon: ./assets/icon.png`；PNG、512×512、≤500KB；中性图形，不使用豆包/Doubao 标识） |
| `server.mjs` | 零依赖 Node 本地服务（仅监听 `127.0.0.1` 回环，默认端口 47831，可选有界自动顺延）：HTTP API、采集与状态持久化；启动时自写 `run\server.pid`、维护 `run\server.port`，退出时清理，提供受写入门禁保护的本机优雅退出 `POST /api/shutdown` |
| `index.html` | 单页看板前端（四栏开合、双轨上下文、热缓存、设置） |
| `models.json` | 模型目录内置基线（仅在 live 解析从未成功时兜底） |
| `config.json` | 默认配置（默认端口 47831、`portAutoIncrement: false`、`repo: ""`、`autoKeepWarm: false` 等）；在面板保存监测仓库时写入被忽略的 `config.local.json`，不修改本文件 |
| `launch.ps1` | Windows 启动脚本（探测 Node 18+、合并 PATH、启动服务或识别已运行实例、传入 `TRACE_PANE_CWD` 供零配置识别启动目录所在 Git 仓库、50ms 间隔健康检查并输出实际 URL） |
| `stop.ps1` | 优雅停止服务：优先 `POST /api/shutdown`（超时才强制结束），`run\server.pid` 缺失或过期时用 `/api/health` 的 PID 反查本目录 `server.mjs` 进程；确认退出后才清理 `run\server.pid`、`run\server.port` |
| `install-autostart.ps1` | 可选的当前用户启动文件夹快捷方式（登录后静默自启） |
| `uninstall-autostart.ps1` | 撤销上面的自启快捷方式 |
| `report.mjs` | 推送构建/测试进度到看板「工程与构建」栏（零依赖，内置写入门禁头） |
| `selftest.mjs` | 环境自检（Windows 本机 + 豆包桌面端数据 + 无头 Chromium/Edge；只读生产服务 + 临时隔离实例；含面板保存监测仓库与零配置自动识别断言） |
| `README.md` | 使用说明（安装、手动运行、使用、安全与隐私、已知边界、环境变量、非官方声明） |
| `CHANGELOG.md` | 版本记录 |
| `LICENSE` | MIT 许可证（中性集体署名 `trace-pane contributors`） |
| `.gitignore` | 运行期数据、构建产物、本机开发文档等的忽略规则 |
| `RELEASE_MANIFEST.md` | 本文件（发布包与仓库治理文件清单） |

## 仓库治理文件（随 Git 分发，不进入技能 ZIP）

| 文件 | 作用 |
| --- | --- |
| `README.en.md` | 英文 README（与中文版顶部互链） |
| `SECURITY.md` | 安全策略与私有漏洞报告渠道 |
| `LICENSING.md` | MIT 许可范围、零第三方运行时依赖与商标边界 |
| `THIRD_PARTY_NOTICES.md` | 第三方权利声明与署名/移除渠道 |
| `CONTRIBUTING.md` | 贡献指南与提交前检查 |
| `package.json` | 零依赖脚本入口（`check` / `hygiene` / `pack` / `hooks` / `start` / `test`）与 MIT 元数据；`dependencies` 为空；`version`（当前 `0.2.1`）是发布版本号来源，`hygiene.mjs` 与 `pack.mjs` 校验其与运行版本、文档和 ZIP 文件名一致 |
| `hygiene.mjs` | 离线开源卫生门禁：文件清单、双语文档、SKILL 元数据与图标、许可/安全/贡献文档、默认配置、忽略规则、干净 URL 约定、禁用词/隐私/长数字 ID/密钥扫描 |
| `pack.mjs` | 零依赖打包脚本（`npm run pack`）：读取 `package.json` 版本号、清理旧版 ZIP、复制 17 个交付文件到 `dist/trace-pane/` 并写出根级 `dist/trace-pane-skill-V0.2.1.zip`，随后逐文件校验一致性 |
| `.gitattributes` | 统一文本换行（LF）并标记二进制文件 |
| `.github/workflows/ci.yml` | GitHub Actions：在 Ubuntu 运行 `npm run check` 与 `npm run hygiene` |
| `.github/ISSUE_TEMPLATE/bug_report.yml` | Bug 反馈模板（提醒脱敏与走私有渠道报告安全问题） |
| `.github/ISSUE_TEMPLATE/feature_request.yml` | 功能建议模板 |
| `.github/ISSUE_TEMPLATE/config.yml` | 允许空白 Issue，不预填外部链接 |
| `.github/pull_request_template.md` | PR 检查清单（check/hygiene/selftest、双语文档同步、版本号同步、17 文件 ZIP、隐私与诚实口径） |
| `.githooks/pre-commit` | 可选的本地 pre-commit 钩子（`npm run hooks` 启用） |

## 明确不进入发布包 / 仓库的内容

- `state/`、`logs/`、`run/`：运行期状态、日志与端口/PID 文件（可能含本机轨迹路径）。
- `dist/`、`*.zip`、`screenshots/`、`*.log`、`*.tmp`、`*.bak`：构建产物、临时文件与截图。
- `dev-local/`：本机开发笔记、实测记录与发布决定（`.gitignore` 排除，`hygiene.mjs` 跳过）。
- `.env*`、`*.pem`、`*.key`、`config.local.json`、`*.local`：私密配置与密钥。

## 豆包技能包规格核对（V0.2.1）

| 项目 | 本包 | 豆包规范 / 上限 |
| --- | --- | --- |
| `name` | `trace-pane`（11 字符，全平台唯一） | 1–64 字符，全平台唯一 |
| `description` | 127 字符（含「非官方独立工具」） | 非空，≤300 字符 |
| `metadata.display_name` | `会话轨迹窗` | 可选，≤128 字符 |
| `metadata.display_description` | 简体中文短简介 | 可选，≤300 字符 |
| `metadata.icon` | `./assets/icon.png`，PNG 512×512，329,355 字节 | 可选，`./` 开头，包内 PNG/JPG，512×512，≤500KB |
| 包结构 | ZIP 根目录直接含 `SKILL.md`，共 17 个条目 | ZIP ≤16MB、条目 ≤1024、单文件 ≤2MB、解压总量 ≤16MB |
| 实际体积 | ZIP 约 0.56MB、解压约 1.06MB（十进制；约 0.53 / 1.01MiB），最大代码文件 `server.mjs` 约 218KB（图标 `assets/icon.png` 约 322KB），字节数以 `npm run pack` 输出为准 | 均远低于上限（ZIP ≤16MB、单文件 ≤2MB、解压总量 ≤16MB） |

- 子目录 `assets/` 仅存放图标；其余交付文件平铺在根目录，符合“目录结构可按任务需要组织”。
- 图标不影响上传与运行；不配置图标时豆包使用 `name` / `description` 作为展示信息。上架「豆包推荐」商店需要企业资质与平台审核，个人使用走「上传技能」即可。
- 上传自己的技能包不等于上传本地数据：ZIP 只含上表的开源代码与文档，不含 `state/`、`logs/` 或个人会话内容。