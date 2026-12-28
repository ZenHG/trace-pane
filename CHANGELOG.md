# Changelog

当前公开版本号固定为 **V0.1**；正式发布后的更新再递增版本号。

## 开源发布后查缺补漏（2026-12-29，仍属 V0.1）

### 安装与发现

- **修复 `SKILL.md`「路径定位」代码块**：原实现把候选目录当父目录枚举子项再拼接 `launch.ps1`，在全新克隆、`dist\trace-pane` 布局以及开发机上均解析不到 `$mon`（实测 `RESOLVED_MON=[]`）；现改为直接校验候选目录自身是否包含 `launch.ps1`，顺序为 `TRACE_PANE_HOME` → 当前工作目录（含 `dist\trace-pane`）→ `%USERPROFILE%\trace-pane`（含 `dist\trace-pane`）→ 豆包 `.user_skills\trace-pane` → 工作区 `trace-pane`；移除写死的开发机路径 `H:\trace-pane`；探测失败时抛出可执行的补救提示，并注明 `.user_skills` 只有 `SKILL.md` 时的处理方法。
- **`SKILL.md` 新增「首次使用（Agent 检查顺序）」**：确认 Windows + Node.js 18+（缺失时引导从 nodejs.org 安装 LTS 或设置 `NODE_EXE`）→ 定位 `$mon` → 运行 `launch.ps1` 读取 `MONITOR_STARTED` / `MONITOR_ALREADY_RUNNING` 实际端口 → 在右侧标签打开并用 `/api/health` 确认。
- **`SKILL.md` frontmatter**：`description` 改为面向用户自然问法的触发描述（129 字符 ≤ 300，保留「非官方独立工具」），新增 `metadata.icon: ./assets/icon.png`；新增 `assets/icon.png`（512×512 PNG，约 322KB，透明圆角，中性双栏观测面板图形，不含豆包/Doubao 标识）。
- **`launch.ps1`**：缺失 Node.js 或主版本低于 18 时抛出中文错误（`NODE_NOT_FOUND` / `NODE_VERSION_TOO_OLD`），提示从 https://nodejs.org/ 安装或设置 `NODE_EXE`。
- **README（中/英）** 新增「环境要求」「普通用户：3 步安装（推荐）」：写明 Windows + Node.js 18+ 先决条件、Releases 下载 ZIP、豆包「插件·技能·伙伴 → 技能 → + 添加 → 上传技能」上传路径（ZIP 或解压文件夹，根目录直接有 `SKILL.md`）与 `/`、`@` 调用方式；更正原「把 `SKILL.md` 设为预装技能」的歧义表述为「把已安装的本地会话观测台技能加入工作台」。
- **新增 `pack.mjs`（`npm run pack`）**：零依赖把 17 个交付文件复制到 `dist/trace-pane/` 并写出根级 `dist/trace-pane-skill-V0.1.zip`，随后逐文件校验一致性；修复「文档指向 `dist\trace-pane-skill-V0.1.zip`，但公开仓库既没有 `dist/` 也没有生成命令」的断链。
- **GitHub Release `v0.1.0`**：附件提供重建后的 `trace-pane-skill-V0.1.zip`（17 个条目、解压约 0.92MB、ZIP 约 0.52MB；此前的本地旧 ZIP 早于最后两次提交，含旧版 `server.mjs` / `index.html` 与过期文档，已作废重建）。

### 文档一致性与门禁

- 修正 `CHANGELOG.md`、`README.en.md`、`SKILL.md` 中残存的「通过本机 shell 执行自动保温」旧表述，统一为无 shell 的 `execFile` + 元字符拒绝 + `TRACE_PANE_DISABLE_KEEP_WARM` 硬开关；`README.en.md` 环境变量表补充 `TRACE_PANE_DISABLE_KEEP_WARM` 与自动保温无 shell 边界。
- 交付文件数 16 → 17（新增 `assets/icon.png`），同步 `README.md`、`README.en.md`、`RELEASE_MANIFEST.md`、`CONTRIBUTING.md`、`.github/pull_request_template.md`、`hygiene.mjs`、`selftest.mjs`；`package.json` 增补 `pack` 脚本，`check` 纳入 `pack.mjs`。
- `hygiene.mjs` 新增/更新门禁：`pack.mjs` 与 `assets/icon.png` 必需文件、`metadata.display_name / display_description / icon` 与图标 PNG 512×512 ≤500KB 校验、`package.json` 需有 `pack` 脚本、发布清单 17 文件校验；`selftest.mjs` 新增 SKILL 展示元数据与图标合规断言。
- 自检结果如实记录：本轮 `npm run check` 通过；`npm run hygiene` 28 passed / 0 failed；`node selftest.mjs` 为 **154 passed / 6 failed**——6 项实时断言（模型链路、上下文双轨、首栏摘要、首卡双轨上下文、首卡模型名、模型卡采样对照）因测试时本会话最近一笔计费来自图片生成（`Seedream 5.5`，不在模型目录内）按设计输出「检测到模型路由/切换 / 窗口未知」，不满足「同模型不误报 / 占比 ≤100%」的固定断言；属实时数据耦合，不是代码回归。另：改动前基线为 158 passed / 1 failed（「进程命令行脱敏」探针因受限环境 WMI 读不到沙箱子进程 `CommandLine`），本轮重启服务后该探针通过；历史完整通过为 159 passed / 0 failed。

## V0.1 — 2026-12-29

首个公开版本（本地开源工具 + 自包含自定义技能）。

### 产品命名与发布形态

- 公开名称定为 **本地会话观测台 / Trace Pane**，仓库与技能标识 `trace-pane`；移除“豆包监控 / Doubao Monitor”产品名，新增非官方声明（与字节跳动、豆包官方无关联）。
- 仓库与技能标识二次更名：由 `trace-lens` 迁移为 `trace-pane`，英文产品名由 **Trace Lens** 改为 **Trace Pane**；写入门禁头、环境变量、服务标识、启动项名称、发布目录与 ZIP 名称同步更新（`X-Trace-Pane`、`TRACE_PANE_*`、`service: trace-pane`、`dist\trace-pane\`、`dist\trace-pane-skill-V0.1.zip`）。
- 商标与命名边界收紧：产品名与仓库名保持中性，不使用豆包/Doubao 作为产品名、仓库名或 LOGO/图标；首栏标题由「豆包 · 实时观测」改为「当前会话 · 实时观测」，真值徽标/提示由「豆包实读」改为「界面真值实读」，页头改为「适配豆包桌面端（非官方）」，页脚新增「非官方独立工具 · 与字节跳动 / 豆包无关联、未获官方授权或认可」；README / README.en / SKILL / LICENSING 同步商标边界与版权主体占位必须替换说明。
- 交付结构为自包含平铺技能包：`SKILL.md` 位于根目录，与 `launch.ps1`、`server.mjs`、`index.html` 等同级；`name: trace-pane`、`description` 143 字符（≤ 300），可直接上传豆包工作作为自定义技能。
- 写入门禁头与本地环境变量中性化：`X-Trace-Pane: 1`、`TRACE_PANE_PORT` / `TRACE_PANE_REPO` / `TRACE_PANE_URL`，服务标识 `trace-pane`。
- 新增 `install-autostart.ps1` / `uninstall-autostart.ps1`：可选把启动脚本注册到当前用户启动文件夹，登录后静默拉起服务，配合豆包右侧标签页/自定义工作台实现免指令快速打开。

### 安全

- 本地服务增加回环 Host 校验（仅 `127.0.0.1:<port>` / `localhost:<port>`），拒绝 DNS 重绑定。
- 写接口（`POST /api/push`、`/api/cache/config`、`/api/catalog/refresh`）强制同源 `Origin/Referer`、`Sec-Fetch-Site` 校验、自定义头 `X-Trace-Pane: 1` 与 `Content-Type: application/json`，`OPTIONS` 预检直接 405 且不返回通配 CORS 头。
- 请求体超限返回 413，非法 JSON/非对象返回 400，错误 Content-Type 返回 415。
- 所有响应增加 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Frame-Options: SAMEORIGIN`、`Cross-Origin-Resource-Policy: same-origin` 与 CSP。
- 自动保温命令默认关闭；保存时清理 CR/LF/NUL 并限长 2000；UI 与文档均明确提示「非沙箱，仅填写信任的命令」，并说明不是沙箱。（注：后续「自动保温命令执行收敛」已改为无 shell 的 `execFile` 方式，见下文；以该节为准。）

### 隐私与开源卫生

- 移除 `config.json` 与 `server.mjs` 中的本机私有仓库路径：`repo` 改为环境变量或 `config.json` 显式配置，未配置时不读取任何仓库。
- `/api/health`、`/api/snapshot.server` 不返回仓库路径；启动日志与事件不写入仓库/工作区路径；看板 footer 仅显示 `127.0.0.1:47831 · 本机回环只读`。
- 模型目录 `sourceDetail` 与错误信息去除本机绝对路径（旧状态文件载入时自动洗净）。
- 自动探测豆包 Profile、Local Storage、启动器 IndexedDB 与无头 Chromium；支持 `DOUBAO_PROFILE_DIR` / `DOUBAO_LOCAL_STORAGE_DIR` / `DOUBAO_LAUNCHER_IDB_DIR` / `CHROME_PATH` 覆盖。
- 按需工程栏进程 `command` / `short` 的本机绝对路径（反斜杠、正斜杠盘符、UNC 与 POSIX 主目录）统一脱敏为 `…\文件名`；`git` 错误信息同样脱敏；已配置 `repo` 时 API 的 `git.repo` 仅回传目录名。
- 自检夹具中的长数字会话 ID 全部替换为合成值（`fixture-conv-*`），并新增「15 位以上疑似长数字 ID」隐私守卫。
- 新增 `LICENSE`（MIT）、`CHANGELOG.md`、`.gitignore`、`RELEASE_MANIFEST.md`、`SKILL.md`；`selftest.mjs` 洗净/隐私守卫覆盖全部 16 个交付文件，并新增 `SKILL.md` 技能包结构基础校验。
- 开源治理补强：新增英文 `README.en.md`（与中文 `README.md` 顶部互链）、`SECURITY.md`（私有漏洞报告与安全边界）、`LICENSING.md`（单一 MIT 与零第三方运行时依赖）、`CONTRIBUTING.md`、`package.json`（零依赖脚本）、`hygiene.mjs` 离线卫生门禁、`.gitattributes`（统一 LF）、`.github/workflows/ci.yml` 与 `.githooks/pre-commit`；`.gitignore` 补充 `.env*` / `*.pem` / `*.key`；`RELEASE_MANIFEST.md` 明确技能 ZIP 16 文件与仓库治理文件边界。
- README 增加「端口选择与占用」：明确默认 47831 **不会自动顺延**，端口被其他程序占用时启动失败并提示日志；可通过 `config.json.port` 或 `TRACE_PANE_PORT` 修改，`launch.ps1` / `server.mjs` / `report.mjs` 与同源门禁共用该端口；若已有同一看板实例则输出 `MONITOR_ALREADY_RUNNING`。
- 可选端口占用优雅降级：`config.json` 新增 `portAutoIncrement: false` 与 `portAutoIncrementMax: 20`（或环境变量 `TRACE_PANE_PORT_AUTO=1/0` 覆盖）；开启后 `server.mjs` 遇 `EADDRINUSE` 只在后续端口有界顺延（上限 100），成功后把实际 `port/basePort/pid/url` 写入 `run\server.port`；`launch.ps1` 按实际端口做健康检查并输出 `MONITOR_STARTED http://127.0.0.1:<实际端口>`，`report.mjs` 自动读取端口文件；已有同工具实例（`/api/health.service === "trace-pane"`）时 `launch.ps1` / `server.mjs` 直接复用或退出 0，不重复启动共享 `state/` 的第二实例；仅返回 `ok:true` 的其他服务不会被误认。默认仍快速失败退出 2；`stop.ps1` 同步清理 `run\server.pid` 与 `run\server.port`。

### 功能与口径

- 模型选择实读兼容 Chromium Local Storage 新版序列化格式，继续从 `mode_select_value` 读取当前选中模型（不改写本地存储）。

- `doubao.note` 统一为「估算超窗并保留原始估算」，移除旧「100% 截平 / 估算触顶」文案。
- 轨迹轮询：已知轨迹文件每 500ms stat，追加事件约 0.5s 内可见；6s 粘滞窗口避免多会话并发时来回切换，并合并 5s 内相同事件。
- 热缓存状态直接从轨迹状态推导，不再每秒重建整份豆包快照；上下文注记补充超长会话事件槽上限（40000 条 / 淘汰最早 10000 条）的边界说明。
- 修复输入框/复选框聚焦时轮询重绘导致输入被打断；修复 GPU/内存/磁盘数值未转义的防御性缺口。
- 新增 `:focus-visible` 样式、Toast 的 `role="status" aria-live="polite"`；`<head>` 增加空 `data:` 图标声明，消除 `/favicon.ico` 404 噪声。
- 修复头部版本徽标截断，统一显示 `V0.1` 与 `/api/health` 的 `version: "0.1"`；修复 `report.mjs` 在 Windows 上立即退出偶发异常退出码（改为 `process.exitCode`）。
- 页面 header/footer 与文档统一为 `V0.1`；README 增加快速打开、自包含技能包、非官方声明与发布决定说明。
- 上下文真值位文案从易误解的「未缓存」改为「本地不可读」（豆包 `ext.context_window_usage` 只存在前端内存，并非缓存过期可恢复）；首卡仍以带 `≈` 的本地重建估算为主数字。
- 发送记录采样（前端日志）改为优先取当前会话最近发送（无记录时按条件回退最近一次并标记 `fallbackToLatest`）；新增「当前选择 / 最近发送 / 最近计费（`commerce_model_data_v1`）」三方模型链路对照（键名归一化匹配），不一致时首卡标「检测到模型路由/切换」，并在会话细节列出差异；若实际模型命中目录且窗口不同，按实际模型窗口重算上下文估算并标注 `windowSource`（未命中则窗口未知，不误用当前选择窗口）。
- 可读性 / 歧义梳理（仅用户可见文案，不改采集、计算与判断逻辑）：  - 首卡 KPI「本轮真实消耗」改为「最近计费轮消耗」（仍取 `latestCharged`，其后免费/0 点最新轮单独标注）。
  - 模型链路按数据完整度输出：三方齐全且一致为「当前选择、最近发送、最近计费一致」，缺项为「已核对项一致（缺少：…）」，不一致保留「检测到模型路由/切换」并展示差异（`route.label` / `route.missing`）。
  - 上下文统计行改为「窗口内活跃轨迹 N 条 · 整会话共 M 条事件」，明确为轨迹事件；「边界重置」UI 改为「估算起点前移（本地重建口径，非豆包真实压缩/截断）」并解释估算超窗后从最近用户轮重新累计。
  - 「真实模型采样」统一改为「发送记录采样（前端日志）」，并注明仅代表前端发送记录、不等同服务端实际推理模型。
  - 余额与额度语义统一：真实余额显示「真实余额 · 本地不可读（日志不含余额）」，额度未扫到日志显示「暂无额度日志」；本地估算统一为「估算额度点（仅本地换算，非真实点数）」；消耗卡列「全部日志中最近一条（可能属于其它会话）」。
  - 整会话构成明确「整会话可见内容累计，仅用于构成分析，不等于当前上下文窗口用量」；TTFT 注明发送到首段回复的本地估算；参考 TTL 注明本地经验值、非豆包官方缓存时长。

### 代码效能与热路径优化（保持采集/计算/口径语义不变）

- 先测量再优化：在临时隔离副本上用 keep-alive 本机回环与 CPU profile 测得每请求 `readdir/stat`（模型选择目录 + 前端日志目录）与首页每次读取/压缩是主要开销；优化后同机对比 `/api/snapshot` 中位 2.89ms → 0.59ms（identity）、2.95ms → 0.76ms（gzip），`/` gzip 2.42ms → 0.64ms；200 次快照 + 30 次首页的非空闲 CPU 采样约 947ms → 484ms（短窗口实测，仅作前后对比）。
- 目录清单事件缓存：Local Storage 模型选择与前端日志文件清单改为 `fs.watch` 事件失效 + 2 秒 TTL 兜底重扫（`cachedDirListing`）；文件内容仍按 `size:mtime` / 日志偏移增量读取，未变文件不重读；watcher 不可用或漏事件时最坏 2 秒内恢复重扫；隔离夹具实测追加日志与切换模型下次轮询即生效（约 0.2–0.3s）。
- `index.html` raw + gzip 缓存：按 `stat(mtimeMs,size)` 键控，未变时仅一次 stat；编辑 `index.html` 后下一次刷新仍立即生效、无需重启，`Cache-Control: no-store` / `Vary: Accept-Encoding` / 安全响应头保持。
- 模型目录查询改用 `Map` 索引（`catalogModelIndex` / `catalogModeIndex`），目录替换时同步重建；快照 JSON 仍逐请求 gzip level 4（实测 level 1 仅省约 0.05ms 但体积大约 6%，未改）。
- 前端豆包栏改为按卡 diff（`patchDoubaoInner`）：上下文构成 / 吞吐与首字 / 额度消耗 / 热缓存守卫 / 首卡分别比较 HTML，仅替换变化卡，未变化卡保留原 DOM 节点与折叠状态；分类摘要、页脚与页头同值不重写；其他栏也按整栏 HTML 相同则跳过。输入焦点保护收窄为文本类 `input` / `textarea` / `select` / `contenteditable`，复选框点击后不再冻结整栏刷新。
- 轨迹轮询实测约 17 个已知轨迹文件、单次 stat 成本约 0.1ms 量级，保持 500ms stat + 6s 粘滞窗口不引入递归 watch；模型目录内容缓存、上下文重建/估算起点前移、模型链路判断与额度计算逻辑均未改动。

### 开源治理与命名补全（本轮）

- 浏览器偏好键统一为 `tracePane.prefs.v1`：`loadPrefs` 优先读新键，缺失时只读回退上一代键 `traceLens.prefs.v1` 与更早的 `doubaoMonitor.prefs.v6`（不删除旧值），保存只写新键；README / README.en / SKILL 与自检同步，并新增旧键迁移实测。
- 新增 GitHub 开源治理模板：`.github/ISSUE_TEMPLATE/bug_report.yml`、`feature_request.yml`、`config.yml`（允许空白 Issue，不预填假 URL）与 `.github/pull_request_template.md`（检查清单含 check/hygiene/selftest、V0.1 版本约束、16 文件 ZIP、隐私与诚实口径）；`hygiene.mjs` 增补文件清单与模板/CI/占位署名/禁止编造 URL 检查。
- `CONTRIBUTING.md` 新增「远程仓库（发布者待补充）」：`git remote` 当前为空，发布者创建远程仓库后自行添加、启用 Issues 与 Private vulnerability reporting，并替换 `LICENSE` 占位著作权人；`RELEASE_MANIFEST.md` 更新治理文件表、`LICENSE` 占位提示与残余事项 4/5；CI 明确仅跑离线 `check` + `hygiene`，`selftest.mjs` 需 Windows 本机环境不在 CI 运行。
- 测试环境依赖修复：生产服务思考强度断言原硬编码 `level 1..5` / `isMax === level 7`，当前菜单档位为 3–7、实发最高档 7 时会误报；改为依据 `levels` 映射动态校验 `level/label/isMax/isDefault/defaultName`，隔离夹具继续严格覆盖固定档位。实时额度卡断言兼容「接口快照之后页面渲染之前恰好到达免费/0 点轮」的时序变化（接受同一结构的空会话或免费轮状态）。可选端口顺延自检为「空闲端口对探测 → 子进程绑定」之间的 TOCTOU 竞争增加最多 3 次重试（单次等待 6s），不再因外部抢占端口偶发失败。README 已知边界记录 `selftest.mjs` 的环境耦合与 fs.watch 2s 兜底限制；本轮实测 `node selftest.mjs` 159 passed / 0 failed，`npm run hygiene` 27 passed / 0 failed。

### 自检

- 覆盖生产服务健康/安全/隐私回归、写入门禁、请求体上限、路径穿越、gzip、四分类懒加载、模型与日志实读、上下文双轨与超窗渲染、热缓存面板与预设点击、采样频率面板与后台暂停、模型目录解析与 stale 降级、真实子进程路径脱敏、`SKILL.md` 结构校验、交付文件洗净/隐私/长数字 ID/编辑器名守卫。
- 新增可选端口顺延测试实例：其他服务返回 `ok:true` 不被误认、自动顺延到下一端口并写 `run/server.port`、`report.mjs` 与 `launch.ps1` 按端口文件工作、`server.mjs` 不重复启动同工具实例、显式关闭自动顺延时快速失败退出 2。
- 新增离线 `hygiene.mjs`（`npm run hygiene`）与 `npm run check`：校验双语文档互链与必需章节、SKILL 元数据、MIT 许可/安全/贡献文档、默认 `repo` 为空、忽略规则、LF 策略，以及仓库文本的禁用词、隐私模式、长数字 ID、密钥与 `.env` 扫描；CI 执行语法检查与卫生门禁。
- 自检兼容当前会话实时状态变化：仅有免费/0 点轮时 `latestCharged` 保持为空且卡片显示「最近一轮实读（本会话暂无计费轮）」；已发生估算起点前移时统计断言仍匹配「估算起点前移 N 次（本地重建口径…）」文案。有计费轮时的主数字与隔离夹具覆盖不变。
- 最终实测：见 README「自检」章节（真实 passed / failed 与耗时）。

### GitHub 建仓与推送（本轮）

- 在个人账号 `ZenHG` 下创建公开仓库 https://github.com/ZenHG/trace-pane（默认分支 `main`，启用 Issues，未创建 Release/Tag/GitHub Pages，不做 Gitee 与 npm 发布），添加 `origin` 并推送 `main`；仓库描述采用「本地会话观测台 / Trace Pane：面向豆包桌面端（非官方）的本地只读会话观测工具」。
- 版权口径定为**中性集体署名 `trace-pane contributors` + `THIRD_PARTY_NOTICES.md` 第三方权利声明**：不主张独占，不编造具体第三方来源，提供署名/移除联系渠道；MIT 仅覆盖本仓库原创贡献。`LICENSE`、`LICENSING.md`、`README.md`、`README.en.md`、`SECURITY.md`、`CONTRIBUTING.md`、`RELEASE_MANIFEST.md`、`package.json` 与 `hygiene.mjs` 同步真实仓库 URL 和该口径。
- `hygiene.mjs` 增补 `THIRD_PARTY_NOTICES.md` 清单项，将版权栅格改为校验中性署名与第三方声明，并将安全/贡献文档的 URL 检查改为「只允许已核实的真实仓库 URL」；治理文件数 13 → 14。
- 本轮实测：`npm run check` 通过；`npm run hygiene` 27 passed / 0 failed；`node selftest.mjs` 158 passed / 1 failed（失败项为「进程命令行脱敏」探针进程未出现在项目快照，非本轮文档改动引起，基线 159/0 未在本次本机环境复现）。

### 自动保温命令执行收敛（本轮）

- 公开仓库命令执行策略收敛：`server.mjs` 由 `exec(shell:true)` 改为带引号感知的 argv 解析 + `execFile(shell:false)`，拒绝 `| & ; > < $ \`` 等 shell 元字符（配置时返回 400、执行时兜底拒绝），仅执行单个本机可执行文件与参数；新增 `TRACE_PANE_DISABLE_KEEP_WARM=1` 硬开关（清空命令、快照 `disabledByEnv=true`、UI 控件禁用、UI/API 再启用返回 403）。
- `index.html`、`README.md`、`README.en.md`、`SECURITY.md`、`RELEASE_MANIFEST.md` 同步无 shell 边界与公开仓库策略；环境变量表补 `TRACE_PANE_DISABLE_KEEP_WARM`。
- 服务按 `stop.ps1` + `launch.ps1` 重启，`/api/health` 正常、页面标题「本地会话观测台 · Trace Pane」；`npm run check` 通过、`npm run hygiene` 27 passed / 0 failed、`node selftest.mjs` 158 passed / 1 failed（同一「进程命令行脱敏」环境耦合失败，自动保温命令执行断言通过）；隔离实例实测 shell 元字符返回 400、环境变量硬开关返回 403。