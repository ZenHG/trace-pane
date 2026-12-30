# Changelog / 版本记录

版本号按「主.次.修订」正常递增（不再固定为 V0.1）；`package.json` 的 `version` 是发布版本唯一来源，发布时同步运行版本、UI、文档与打包文件名（`npm run hygiene` 校验一致性）。

## V0.2.1 — 2026-12-31

重启可靠性加固（针对「停止后服务仍存活 / 强杀截断请求 / 重启等待偏慢」三个卡点）：

### 修复与稳定性

- **优雅退出**：`server.mjs` 新增本机 `POST /api/shutdown`（与其它写接口同一层门禁：仅回环 `Host`、同源 `Origin/Referer`、`X-Trace-Pane: 1` + `Content-Type: application/json`）：先返回 `{ ok: true, pid, shuttingDown: true }`，再落盘 `state/` 与缓存守卫状态、关闭监听与连接、清理 `run\server.port` 与 `run\server.pid` 并以退出码 0 结束（400ms 兜底）。`SIGINT` / `SIGTERM` 同样改走优雅退出。`stop.ps1` 先请求该接口并等待进程退出（约 0.3~0.5 秒），超时才回退 `Stop-Process -Force`；只有确认进程退出后才删除 run 文件。
- **PID 自登记与停止兜底**：`run\server.pid` 改由 `server.mjs` 监听成功后自行写入（临时文件 + 替换）并在退出时按 PID 匹配清理，不再依赖 `launch.ps1` 写入；因此无论通过 `launch.ps1`、`npm start` 还是 `node server.mjs` 启动，`stop.ps1` 都能定位并停止。`stop.ps1` 在 `run\server.pid` 缺失或过期时改用 `/api/health` 返回的 `pid`（并校验命令行指向本目录 `server.mjs`，防 PID 复用误杀），仍找不到本目录实例才输出 `MONITOR_NOT_RUNNING`。
- **启动探测提速**：`launch.ps1` 健康检查轮询间隔由 200ms 缩短为 50ms（上限仍为 8 秒），健康探测与 `stop.ps1` 的本机 HTTP 请求改用轻量 .NET `WebRequest`（跳过 PowerShell 模块加载与代理探测），Node 版本探测改为读取一次版本字符串后本地解析主版本号。本机实测：完整重启（`stop.ps1` → `launch.ps1` → `/api/health` 就绪）约 1.5~1.8 秒（`stop.ps1` 约 0.15~0.3 秒、`launch.ps1` 约 1.4 秒），已运行检测 `launch.ps1` 约 20ms。
- **自检**：隔离实例新增断言——`run\server.pid` 自登记且与 `run\server.port` 的 `pid` 一致；`/api/shutdown` 缺 `X-Trace-Pane` 头 403、缺 JSON `Content-Type` 415、跨源 `Origin` 403 且服务不退出；`stop.ps1` 经 `/api/shutdown` 优雅退出（输出 `mode=graceful`、退出码 0、run 文件清理、端口不再响应）。

## V0.2.0 — 2026-12-31

### 新增与改进

- **剩余额度（套餐 / 赠送）只读实读 + 日志扣减估算**：豆包不把剩余额度写盘，新增在 Windows 本机用 UI Automation 只读豆包「订阅与额度管理」弹窗（左下头像菜单 → 可用额度）渲染的合计 / 套餐 / 赠送数字（只读、不点击、不注入、不联网；约每 12–20 秒后台低频探一次，读到即落盘 `state/quota-balance.json` 作实读锚点，可用 `TRACE_PANE_DISABLE_QUOTA_PROBE=1` 禁用）。弹窗关闭后按其后前端日志中新增的每轮消耗按池扣减（活动赠送 → 赠送池；体验套餐 / 付费额度 → 套餐池），无扣减标「实读」、有扣减标「估」；没读到标「尚未读到」、不估算不编造。快照新增 `usage.remaining`（合计 / 套餐 / 赠送 / 读到时间 / 估算标记 / 入口路径），首卡「最近计费轮消耗」卡与额度消耗卡均展示剩余额度（额度消耗卡另给「立即同步」，对应新接口 `POST /api/quota/refresh`），交接摘要同步补充。
- **首卡模型名始终带完整版本后缀**：首卡大标题改为始终使用当前选中模型自身的实读版本后缀（模型键 `…-26MMDD` 的 `MMDD`），中途切换模型、尚未发送时不再丢失；当菜单标签标称的「NNNN 更新」与键后缀不一致（如键 `…-261017`、菜单标称 `1214 更新`）时给出「菜单标称 N ≠ 键 M」警示徽标，以实际键为准。随其后免费/0 点最新轮在首卡与消耗卡中补显该轮模型名，且消息文本已含模型名时不再重复追加「· 模型 X」。
- **多会话默认「打开哪个固定哪个」**：看板不带 `session` 参数打开时，首次拿到快照即把 URL 改写为 `?session=<当前解析会话 ID>` 并固定，不再因并行会话持续活跃而跳走画面；从技能打开看板时也优先带当前会话的 `?session=`。只有主动在下拉选择「跟随最新活跃（自动切换）」（`?follow=1`）才持续跟随；不存在的 `?session=` 回退后同样固定到回退会话。无参 `/api/snapshot` API 仍保留返回当前默认活跃会话的兼容行为。会话标题中的本机路径统一脱敏。

### 修复与稳定性

- **修复当前模型误读（选了 Kimi 却显示旧 DeepSeek 并误报模型路由/切换）**：Local Storage 的 `mode_select_value` 在 `chrome://doubao-chat` 与 `chrome://doubao-launcher` 两个 origin 下都可能存在；旧逻辑写死 launcher 优先级高于 chat，导致 launcher 的旧值压过 chat 的新写入。现改为按 LevelDB 完整用户键跨全部 `.ldb`/`.log` 文件合并最高写入序号（`seq`），再在存活键之间按 `seq` 取最新（`seq` 相同时才按文件修改时间 / chat 优先决胜），模型对象新增 `origin` 字段标明来源 origin。
- **Local Storage LevelDB 语义补齐**：严格限定 `chrome://doubao-chat` 与 `chrome://doubao-launcher` 白名单精确键名（不再用 `endsWith('mode_select_value')` 误匹配办公聊天等其他 origin 的同名键）；识别并跨文件传递删除标记（`type=0` tombstone），已删除的键不再从旧 `.ldb` 文件复活；同一文件内同一键保留最高 `seq` 的全部候选参与跨文件合并，并清理已轮转删除文件的缓存项；原始字节兜底支持 chat 与 launcher 两种来源。
- **采样版本对照与标题脱敏**：无「NNNN 更新」版本标签或跨模型采样导致不可比时，首卡折叠详情如实显示「暂无法对照标称版本」，不再误写「一致：标称 — = 采样键后缀 —」；模型与会话切换自检不再把特定模型（如固定 1017/1214 标签）写死为通过条件，改为校验动态契约自洽；会话标题中的本机路径（盘符路径 / UNC / `file://` / `/Users`、`/home`）在写入快照与下拉前统一脱敏，避免把用户消息里粘贴的私有路径暴露给面板。
- **模型目录缓存来源标识**：重启后从磁盘恢复的实读目录（`sourceKind: cache`）在来源签名核对一致时归为已核对实读目录（`live`），非强制刷新复用时仍保持 `live`；模型栏徽标单独区分 `缓存目录 · cache` 与 `内置基线`，不再把非打包的缓存目录误标为内置基线。
- **豆包上下文真值多宿主缓存合并**：此前只在 `chrome_doubao-chat` IndexedDB 中查找 `ext.context_window_usage`，漏掉了「技能 → 用量」所在的技能启动器宿主（`chrome_doubao-launcher`）与文本选取宿主（`chrome_doubao-text-picker`）的消息缓存，导致这些会话在豆包界面能显示真实上下文、轨迹窗却误报不可读并退回估算。现改为合并扫描上述白名单宿主 IndexedDB，跨库按最新回复消息排序（消息 ID 单调序优先，不混用各库独立的 LevelDB `seq`；同一宿主内同一条消息被流式/压缩覆盖写入时以最新写入的 `seq` 为准，`usedTokens` 变小也照常更新——此前按 `usedTokens` 取大，上下文回落/压缩后旧的大值会永久占位；跨库同消息再比文件时间与 `seq`，用量大小只作最后兜底），并支持按子会话 UUID 别名查询与来源库标签（`dbName` / `sourceLabel`）；无真值时仍如实标不可读、不拿估算冒充。另修复会话标题中 markdown 链接 `[label](<路径>)` 未剥离链接地址导致路径片段残留在标题里的问题。
- **后台进程采集超时过高负载必超时**：WMI/CIM `Win32_Process` 枚举叠加 `powershell.exe` 冷启动在繁忙主机上常需约 5 秒，原先写死 4.5 秒超时会导致后台采样频繁被杀、进程列表一直停留在旧缓存；后台采集超时放宽至 20 秒（不阻塞接口返回）。
- **发送记录模型名与「自动」档位映射**：前端日志 `before_message_sending` 的 `model_name` 经常缺失、少数记录会误写思考档位名（如「自动」）；当缺失或为档位词时按 `model_item_key` 查目录/格式化兜底显示真实模型名（日志缓存版本号升至 5 以重建旧解析缓存），不再显示 `—` 或把「自动」当模型名，链路对照的 `sent.name` 同步使用解析后的名称。带「自动」档位的模型（如 level 8 = 自动）在计算 `isMax` 时排除自动档，`自动` 不再被误判为最高档并写入「已到最高档」。
- **自检加固**：`selftest.mjs` 真实数据模型校验改用独立的 LevelDB 表/WAL 解析与上述最新写入语义（替换旧 launcher 正则）；隔离实例新增真实非压缩 SSTable 与 WAL 夹具，覆盖跨文件新旧倒挂（UTF-16 值）、tombstone 回退、同文件乱序 `seq`、非白名单 origin 过滤、大记录 WAL 分片、同宿主同一条消息后写入更小 `usedTokens` 仍取最新写入（上下文回落回归）及夹具清理后的目录监听缓存失效恢复；CDP 真实浏览器覆盖裸地址自动固定、`?follow=1` 显式跟随与失效会话回退固定。
- **「已减免」口径**：日志中 `deminimis` 等已减免轮此前按原值计入本会话累计消耗，导致累计点数虚高且主数字与类型汇总不自洽；现改为只记名义减免点数（`waived`，不扣账户余额、不计入累计消耗），UI 类型标签标「（名义减免 · 未扣）」，交接摘要同步标明，额度卡类型合计与累计消耗重新自洽。
- **上下文真值不可读原因文案统一**：`readChatContextTruth` 三条不可读原因的措辞统一为「本地不可读」，与自检断言和页面徽标一致；缓存被豆包淘汰时如实说明「可能尚未收到已同步回复，或缓存已淘汰」，不误报解析失败。
- **多宿主真值口径文案统一**：首卡尾注、快照 `note`、前端提示与交接摘要不再写死「聊天 IndexedDB」，统一改为「多宿主 IndexedDB（聊天 / 技能启动器 / 文本选取）消息缓存」；交接摘要的真值来源改用实际来源库标签（`truth.sourceLabel`）；前端剩余额度未读到徽标由「待实读」统一为「尚未读到」，与文档和服务端 `label` 一致。
- **自检适配与新增断言**：自检隔离实例预置剩余额度锚点夹具（`TRACE_PANE_DISABLE_QUOTA_PROBE=1`），覆盖实读 / 扣减估算 / 未读到三态自洽与静态口径；首卡标题按模型键版本后缀动态校验并检查标称不一致徽标；已减免按名义点数排除出累计消耗；思考强度过期判定与上下文窗口期望值改为感知最近的模型路由/切换。

## V0.1.1 — 2026-12-29

在 V0.1 基础上的一次功能与稳定性更新，并正式解除版号锁定。

### 新增与改进

- **工程与构建 · 监测仓库对任何用户可用**：未配置时不再显示「Git 不可用」，而是给出「未配置监测仓库」引导卡片，可直接填写本机 Git 仓库文件夹路径（根目录或任意子目录）并点「开始监测」——新增 `POST /api/repo` 校验目录位于 Git 仓库内、解析到仓库根目录、立即只读采集并热切换，保存到被 `.gitignore` 忽略的 `config.local.json`（不修改受版本控制的 `config.json`，无需重启）；已监测仓库可展开「更换监测仓库」。解析顺序为 `TRACE_PANE_REPO` → `config.json.repo` → `config.local.json` → 零配置自动识别（工具自身目录、`launch.ps1` 传入的 `TRACE_PANE_CWD` 或进程工作目录所在的 Git 工作树）。绝对路径只留在本机进程与本地配置中，API/页面只回传仓库目录名与来源（`env/config/local/auto`），校验失败不回显输入路径。
- **多会话与并行面板**：服务端按 `sessionId` 隔离状态（内存 LRU 16 个会话，轨迹偏移、上下文重建、步速/工具采样与构成互不影响）；新增 `/api/sessions`、`/api/snapshot?session=<id>`、`/api/handoff?session=<id>`；看板顶部会话切换条展示最近 24 个会话，支持跟随最新活跃（粘滞 1.5s）与 `?session=<id>` 固定面板，不存在会话优雅回退并标 `missingId`；历史会话提示无时间戳，切换会话保留各自步速采样。
- **上下文真值实读 + 构成拆解**：只读解析豆包聊天 IndexedDB 的 `ext.context_window_usage`（`system_prompt / messages / skills / tools` 与 `total_window_size`），命中时首卡主数字直接展示真值（无 `≈`）并附本地重建参考行，未命中才回退「本地不可读 + 估算」；构成卡展示服务端 4 个真实分量与轨迹可见内容估算（常见 4 类，最多 6 类），超窗诚实显示「估算超窗」且保留原始估算，不做伪截断。
- **TTFT 改为前端日志实读**：优先取 `e2e_message_trace.first_token_receive_elapsed_ms`，通过 `general_agent_message_id_mapping` 归属当前会话，仅统计完整成功回合；无样本或进行中回合回退本地轨迹估算并标注口径。

### 修复与稳定性

- 修复 Local Storage 的 `mode_select_value` 读取：按 Chromium LevelDB 表/WAL 格式解析并保留原始字节扫描兜底，当前模型/目录命中恢复正常。
- 修复临界百分比四舍五入：估算略低于窗口（如 99.96%）时不再向上取整成误导性的 `100.0%`，真正超窗仍标「估算超窗」。
- Windows 可移植性加固：Git / nvidia-smi / PowerShell / 豆包 User Data 路径由系统环境变量推导，非 C 盘系统或用户目录可用；`stop.ps1` 校验 PID 对应命令行，`uninstall-autostart.ps1` 只移除指向当前目录的自启项。
- 工程栏与系统栏改为先返回上次快照、后台异步采样，展开响应由秒级降至毫秒级；修复 0 字节空轨迹被误判为「轨迹过大」的问题并自动纠正历史错误标记。
- 技能与自检健壮性：`SKILL.md` 路径定位与首次使用顺序、缺失/低版本 Node 中文提示、默认动作先开面板再加载服务、自检临时目录规范化为长路径（避免 Windows 8.3 短 `TEMP` 触发 `fs.watch` 断言）、自检新增面板保存监测仓库与零配置自动识别断言。

### 版本管理与发布

- **解除版号锁定**：从本版 **V0.1.1** 开始正常更新版本号——`package.json`（`0.1.1`）为唯一来源，同步到 `server.mjs` 的 `VERSION`、看板与 `/api/health`、`SKILL.md`、中英文 README、`SECURITY.md`、`RELEASE_MANIFEST.md` 与本文件；`hygiene.mjs` 改为校验上述版本一致性（不再禁止引入新版本号），`pack.mjs` 从 `package.json` 读取版本并校验 `server.mjs` 一致，自动清理旧版 ZIP 并生成 `trace-pane-skill-V0.1.1.zip`；GitHub Release 见 [Releases · v0.1.1](https://github.com/ZenHG/trace-pane/releases/tag/v0.1.1)。

## V0.1 — 2026-12-29

首个公开版本：会话轨迹窗（Trace Pane）。

### 新增

- **三栏一体**：零 npm 依赖的 Node 本地服务（`server.mjs`，仅监听 `127.0.0.1:47831`）+ 单文件看板（`index.html`）+ 自包含技能入口（`SKILL.md`）。
- **当前会话 · 实时观测**：双轨上下文用量（优先实读聊天 IndexedDB 缓存中的 `ext.context_window_usage` 真值；未命中时真值位「本地不可读」+ 带 `≈` 的本地轨迹重建估算，超窗诚实显示「估算超窗」）、上下文构成（真值 4 分量 + 轨迹可见内容估算）、思考强度实读、发送记录采样（前端日志）、模型链路对照、真实额度消耗（按消息去重/分类型/最近计费轮）、吞吐与首字、热缓存参考守卫。
- **工程与构建 / 模型一览 / 系统与硬件**：默认关闭、展开才按需采集；模型目录实时解析豆包本地菜单（签名 + TTL 保鲜、解析器自检、失败 stale 保留上次有效目录）；Git/构建进程与 CPU/内存/磁盘/GPU 仅展开时读取。
- **刷新频率可选**：1s / 2s / 5s / 10s / 30s 预设与 0.5–3600s 自定义；标签页隐藏自动暂停。
- **可选能力**：`report.mjs` 推送任务进度、`install-autostart.ps1` 登录自启、热缓存参考 TTL 调整、自动保温命令（默认关闭）。
- **安全与隐私**：回环 Host 校验、同源写入门禁（`X-Trace-Pane: 1` + JSON）、64KB 请求体上限、无 CORS、CSP 与安全响应头、日志/进程路径脱敏、默认不读取任何仓库。
- **开源发布**：MIT 许可证（中性署名 `trace-pane contributors`）、中英文 README、CONTRIBUTING、SECURITY、LICENSING、THIRD_PARTY_NOTICES、Issue/PR 模板、GitHub Actions（`check` + `hygiene`）、离线卫生门禁、自包含技能包打包脚本 `pack.mjs`（`npm run pack`）。

### 开源发布后查缺补漏（2026-12-29，纳入 V0.1.1）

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

- **体验修复（打开更快 / 新会话构成误报）**：工程栏与系统栏改为「先返回上次快照、后台异步探测」——展开即时响应，快照往返由约 2.7 秒降至毫秒级，进程数据仍在后台约 4 秒刷新一次，首次展开先显示采集提示；修复全新会话的空轨迹文件（0 字节）被误判为「轨迹过大 · 未完整重建」的问题，并自动纠正已持久化的错误标记，同时修正轨迹行数统计（含增量追加）；`SKILL.md` 默认动作改为「先开面板、服务后加载」——冷启动时先 `sidebar_create_tab` 打开面板，服务就绪后用浏览器工具刷新同一标签。
- **TTFT 改为前端日志实读**：首字延迟优先取豆包前端日志 `e2e_message_trace.first_token_receive_elapsed_ms`（通过 `general_agent_message_id_mapping` 的 `message_id` 归属当前会话，仅统计 `status=success` 的完整回合），不再只靠本地轨迹间隔（实测两者可差约 6 倍，如 1.68s vs 11.26s）；无样本或进行中回合回退本地估算并在 UI/摘要标注口径，日志缓存版本升至 4；`pendingUserAt` 一并持久化，重启后当前回合的首字估算不再丢失。
- **多会话常态化落地（并行面板 + 不丢采样）**：服务端由单 `trajState` 改为按 `sessionId` 隔离的状态表（内存 LRU 16 个会话，各自维护轨迹 offset、上下文重建、步速/工具采样与构成；主 agent 轨迹优先 `m_*`），并提供 `/api/sessions` 与 `/api/snapshot?session=<id>`、`/api/handoff?session=<id>`；看板顶部新增「会话」切换条，支持“跟随最新活跃”（默认）与固定到某会话（URL 写入 `?session=`，可「新标签 ↗」/“复制链接”并排打开不同会话）；不存在的 `?session=` 优雅回退并标 `missingId`。修复并发会话来回切换时 `switchToPrimary` 重置 `stepHistory`/`lastEvent` 导致「最近步速分布 暂无采样」的问题：切换会话保留各自状态并增量续读，历史会话明确提示轨迹无时间戳、步速仅在实时跟踪期间采样；默认跟随粘滞由 6s 调为 1.5s。自检新增多会话目录/固定面板/回退/步速保留断言。
- **上下文真值实读（聊天 IndexedDB）+ 构成口径拆解**：发现豆包聊天 IndexedDB（`chrome_doubao-chat_0.indexeddb.leveldb`）的 `state.mainTaskDataMap[*].receivedMessages[*].extra.ext.context_window_usage` 缓存了界面「上下文用量」真值（Snappy + V8 SSV 序列化，原始字节搜索搜不到，需结构化解码）。服务端按当前会话 `conversationId` 匹配最近一条已同步回复，只读解析 `system_prompt / messages / skills / tools` 与 `total_window_size`（约 4 秒缓存 + 文件签名变化才重读，最多保留 16 个会话结果；无新依赖、不写豆包数据）。首卡真值可用时主数字直接采用真值（无 `≈`）、阈值按真值判定，本地重建估算降为参考行；未命中时诚实退回「本地不可读 + 估算」。上下文构成卡明确回答“才 4 类”：轨迹估算只统计本地可见内容（最多 6 类，只展示非零项，常见 4–5 类），不含 system prompt、技能与工具定义；真值可用时另列服务端 4 个真实分量并说明差距。同时修复多会话轮询中用缓存目录里的过期文件大小误判“文件截断”导致重复读取行/步速样本的竞态（`pollTrajState` 现始终以最新 stat 为准）。README（中/英）、`SKILL.md`、看板与自检同步更新。
- **工程栏监测仓库对其他用户更优雅（零配置自动识别 + 面板内保存）**：此前 `repo` 为空时工程栏 Git 显示「不可用」，只有本机设置环境变量才能用，其他用户（尤其把技能包安装到豆包用户目录的用户）会看到不可用的死状态。现在新增：① 未配置时，Git 区显示温和的「未配置监测仓库」引导卡片，可在输入框直接填写本机 Git 仓库文件夹路径（根目录或任意子目录）并点「开始监测」：新增 `POST /api/repo` 校验目录存在且位于 Git 仓库内、解析到仓库根目录、立即热切换为只读采集（无需重启），保存到被 `.gitignore` 忽略的 `config.local.json`（不改动受版本控制的 `config.json`）；已监测仓库也可折叠展开「更换监测仓库」。② 零配置自动识别：解析顺序为 `TRACE_PANE_REPO` → `config.json.repo` → `config.local.json` → 自动识别工具自身所在目录、`launch.ps1` 传入的 `TRACE_PANE_CWD` 或进程工作目录所在的 Git 工作树（例如直接从克隆仓库运行，或从项目目录启动已安装的技能），因此克隆仓库自身默认即可看到 Git 状态。③ 隐私口径不变：绝对路径只在本机进程与本地 `config.local.json` 中使用，API/页面/Git 状态只回传仓库目录名与来源（`env/config/local/auto`），路径校验失败也不会回显用户输入的路径；`launch.ps1` 自动把调用时所在目录写入 `TRACE_PANE_CWD`。`hygiene.mjs` 把 `config.local.json` 纳入忽略规则校验；`selftest.mjs` 增加未配置引导、`/api/repo` 校验/持久化/热切换/不泄露路径、零配置自动识别等隔离测试，并同步 README（中/英）、`SKILL.md` 与本记录；另将自检三个隔离实例的临时目录规范化为长路径，修复 Windows 下 `TEMP` 为 8.3 短路径（如 `C:\Users\ADMINI~1\...`）时子进程 `fs.watch` 触发 libuv 断言、隔离实例 A 中断的问题。

## 更早的预发布记录

正式开仓前的内部迭代记录保留在 Git 历史中；公开仓库只保留面向用户的正式版本记录。