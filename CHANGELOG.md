# Changelog / 版本记录

本项目的公开版本号固定为 **V0.1**；正式发布后的更新再递增版本号。

## V0.1 — 2026-12-29

首个公开版本：会话轨迹窗（Trace Pane）。

### 新增

- **三栏一体**：零 npm 依赖的 Node 本地服务（`server.mjs`，仅监听 `127.0.0.1:47831`）+ 单文件看板（`index.html`）+ 自包含技能入口（`SKILL.md`）。
- **当前会话 · 实时观测**：双轨上下文用量（真值位「本地不可读」+ 带 `≈` 的本地轨迹重建估算，超窗诚实显示「估算超窗」）、思考强度实读、发送记录采样（前端日志）、模型链路对照、真实额度消耗（按消息去重/分类型/最近计费轮）、上下文构成、吞吐与首字、热缓存参考守卫。
- **工程与构建 / 模型一览 / 系统与硬件**：默认关闭、展开才按需采集；模型目录实时解析豆包本地菜单（签名 + TTL 保鲜、解析器自检、失败 stale 保留上次有效目录）；Git/构建进程与 CPU/内存/磁盘/GPU 仅展开时读取。
- **刷新频率可选**：1s / 2s / 5s / 10s / 30s 预设与 0.5–3600s 自定义；标签页隐藏自动暂停。
- **可选能力**：`report.mjs` 推送任务进度、`install-autostart.ps1` 登录自启、热缓存参考 TTL 调整、自动保温命令（默认关闭）。
- **安全与隐私**：回环 Host 校验、同源写入门禁（`X-Trace-Pane: 1` + JSON）、64KB 请求体上限、无 CORS、CSP 与安全响应头、日志/进程路径脱敏、默认不读取任何仓库。
- **开源发布**：MIT 许可证（中性署名 `trace-pane contributors`）、中英文 README、CONTRIBUTING、SECURITY、LICENSING、THIRD_PARTY_NOTICES、Issue/PR 模板、GitHub Actions（`check` + `hygiene`）、离线卫生门禁、自包含技能包打包脚本 `pack.mjs`（`npm run pack`）。

### 开源发布后查缺补漏（2026-12-29，仍属 V0.1）

- **修复 `SKILL.md` 路径定位**：改为直接校验候选目录自身是否包含 `launch.ps1`，顺序为 `TRACE_PANE_HOME` → 当前工作目录（含 `dist\trace-pane`）→ `%USERPROFILE%\trace-pane`（含 `dist\trace-pane`）→ 豆包 `.user_skills\trace-pane` → 工作区 `trace-pane`；移除写死的开发机路径；找不到时给出可执行的补救提示。此前版本在全新克隆或仅安装技能入口时会解析不到技能目录。
- **`SKILL.md` 新增「首次使用（Agent 检查顺序）」**：确认 Windows + Node.js 18+ → 定位技能目录 → 运行 `launch.ps1` 读取实际端口 → 在右侧标签打开并检查 `/api/health`。
- **技能展示信息**：`description` 改为面向用户自然问法的触发描述（127 字符 ≤ 300）；新增 `metadata.display_name / display_description / icon` 与 `assets/icon.png`（512×512 PNG，329,355 字节，中性双栏观测面板图形，不含豆包/Doubao 标识）。
- **`launch.ps1`**：缺失 Node.js 或版本低于 18 时抛出中文错误（`NODE_NOT_FOUND` / `NODE_VERSION_TOO_OLD`），提示安装 Node.js LTS 或设置 `NODE_EXE`。
- **安装文档**：README（中/英）新增「环境要求」「安装（推荐：上传为豆包技能）」「常见安装问题」「卸载与清理」，写明 Releases 下载 ZIP、豆包「插件·技能·伙伴 → 技能 → + 添加 → 上传技能」上传路径（ZIP 或解压文件夹，根目录直接有 `SKILL.md`）与 `/`、`@` 调用方式；修正原先“把 `SKILL.md` 设为预装技能”的歧义表述。
- **打包与发布**：新增 `pack.mjs`（`npm run pack`），生成根级 `trace-pane-skill-V0.1.zip`（17 个交付文件，ZIP 约 0.5MB / 解压约 0.9MB，实际字节数以 `npm run pack` 输出为准），并逐文件校验一致性；GitHub Release `v0.1.0` 附件提供重建后的 ZIP。修复此前“文档指向 `dist` 但公开仓库没有 `dist/` 与生成命令”的断链。
- **中英文名称统一**：中文名由「本地会话观测台」改为「会话轨迹窗」（Trace = 轨迹、Pane = 窗格，与英文名 Trace Pane 一一对应，更简洁），同步更新 README、SKILL.md 的 `display_name`、看板页面标题与品牌位、发布清单与测试文案；`name`（`trace-pane`）与图标不变。
- **文档整理**：README（中/英）重写为面向用户的说明，移除内部实测流水账、性能调优细节与发布决定；本地开发笔记、实测记录与发布决定移入不入库的 `dev-local/`（`.gitignore` 已排除）。`RELEASE_MANIFEST.md` 精简为文件清单与豆包技能规格核对。
- **链接修复**：仓库内所有链接改为显式 Markdown 链接或尖括号 URL，修复 GitHub 自动链接把紧跟其后的全角中文括号吞进 href 导致仓库链接返回 404 的问题；卫生门禁新增对应检查。
- **文案一致**：统一自动保温描述为无 shell 的 `execFile` + 元字符拒绝 + `TRACE_PANE_DISABLE_KEEP_WARM` 硬开关；英文 README 环境变量表补充 `TRACE_PANE_DISABLE_KEEP_WARM`；交付文件数 16 → 17 的表述在 README、清单、贡献指南、PR 模板与门禁中同步。
- **门禁**：`hygiene.mjs` 增加 `pack.mjs`、`assets/icon.png`、SKILL 展示元数据与图标校验、`package.json.pack` 校验、`dev-local/` 跳过与干净 URL 检查；`selftest.mjs` 增加 SKILL 展示元数据与图标合规断言。
- **修复技能调用卡住**：`SKILL.md` 启动/停止命令改为在当前 PowerShell 直接 `& "$mon\launch.ps1"`，避免在 Agent 工具中套 `powershell -File` 时 Node 子进程继承输出管道导致命令不返回；并明确默认动作为选中技能即用 `sidebar_create_tab` 打开看板。完整技能包（17 个文件）同步安装到 `.user_skills\trace-pane`。
- **修复当前模型读取失败（导致首卡「未读到豆包模型 / 窗口未知」）**：`mode_select_value` 改为按 Chromium Local Storage 的 LevelDB 表/WAL 格式解析（并保留旧版原始字节扫描兜底），不再因值长度 varint 中出现可打印字节而漏读；`selftest.mjs` 的同步扫描逻辑一并修正。
- **修复临界百分比四舍五入**：估算用量略低于窗口（如 99.96%）时显示 `99.9%`，不再向上取整成误导性的 `100.0%`（真正超窗仍标「估算超窗」）。
- **安装位置说明（任意盘符）**：README（中/英）与 `SKILL.md` 明确不要求装在 C 盘——脚本按自身目录定位、不写死盘符、不使用硬链接/符号链接；自定义目录（如 `D:\Tools\trace-pane`）可用 `TRACE_PANE_HOME` 指定，移动目录后重跑 `install-autostart.ps1` 更新自启快捷方式。说明豆包客户端自身会把上传的技能放到其用户数据目录（默认在 `%LOCALAPPDATA%`，随豆包设置变化），这是平台行为，不是本工具写死 C 盘。
- **二次查缺补漏**：运行时系统路径（Git / nvidia-smi / PowerShell / 豆包 User Data）改由 `SystemRoot`、`ProgramFiles`、`ProgramFiles(x86)`、`LOCALAPPDATA` 环境变量推导，Windows 或用户目录不在 C 盘时仍可工作；`stop.ps1` 校验 PID 对应的 node 命令行确实运行当前目录 `server.mjs`，避免 PID 复用误杀其他 node 进程；`uninstall-autostart.ps1` 只移除指向当前目录的自启快捷方式；同步修正 README/README.en/发布清单中的图标与包体积、移除 README 中容易过时的自检计数，并在 `hygiene.mjs` 中禁止 README 出现原始自检计数。

## 更早的预发布记录

正式开仓前的内部迭代记录保留在 Git 历史中；V0.1 公开仓库只保留面向用户的版本记录。