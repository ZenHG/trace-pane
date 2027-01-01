# 会话轨迹窗 · Trace Pane（V0.2.1）

简体中文 · [English](README.en.md)

面向豆包桌面端的本地只读看板（独立第三方开源工具，非官方）：零 npm 依赖的 Node 本地服务 + 单文件 HTML 页面，仅监听 `127.0.0.1`，在豆包右侧工作区标签里查看当前会话的上下文估算、模型、思考强度、额度消耗、热缓存提示、模型目录与工程/硬件概况。

- **仓库**：[github.com/ZenHG/trace-pane](https://github.com/ZenHG/trace-pane)（默认分支 `main`）
- **下载**：[Releases · v0.2.1](https://github.com/ZenHG/trace-pane/releases/latest)（附件 `trace-pane-skill-V0.2.1.zip`）
- **问题反馈**：[Issues](https://github.com/ZenHG/trace-pane/issues) · **安全问题**：请走 [私有漏洞报告](https://github.com/ZenHG/trace-pane/security/advisories/new)，不要公开披露可利用细节

> **非官方声明**：本项目为独立第三方开源工具，与字节跳动、豆包官方无关联，未获其授权、认可或赞助；「豆包」仅用于客观说明所兼容/读取的桌面端对象，不代表官方产品。产品名与仓库名保持中性，不使用豆包/Doubao 作为产品名、仓库名或 LOGO/图标，也不暗示官方关系。请勿将本项目称为「豆包官方监控」或「豆包监控」。

## 这个工具能看什么、不能看什么

看板把**实读**、**估算**、**过期**、**未知**严格分开标注，不伪造数据：

| 项目 | 口径 | 说明 |
| --- | --- | --- |
| 当前模型、思考强度、发送记录采样（前端日志）、每轮额度消耗、模型目录 | **实读** | 读取本机豆包桌面端的 Local Storage、前端日志、启动器 IndexedDB |
| 当前上下文用量 | **实读优先 + 本地估算兜底** | 优先只读解析豆包多宿主 IndexedDB 消息缓存（聊天 / 技能启动器 / 文本选取）字段 `ext.context_window_usage`（最近一条已同步回复的 `system_prompt / messages / skills / tools`，约 4 秒缓存且文件变化才重读）；尚未收到回复、缓存已淘汰、缓存格式变化或未找到缓存目录时，真值位诚实标「本地不可读」，主数字回退为本地轨迹重建估算（带 `≈`，不是服务端数值） |
| 真实账户余额 | **本地不可读** | 前端日志不含余额；请以豆包「额度管理 / 常用-用量」为准 |
| 剩余额度（套餐 / 赠送） | **弹窗只读实读 + 日志扣减估算** | 豆包不把剩余额度写进任何本地文件；看板用 Windows UI Automation 只读豆包「订阅与额度管理」弹窗（左下头像菜单 → 可用额度）渲染出的合计 / 套餐 / 赠送数字（本机只读、不点击、不联网），读到即记下实读时间与基数并落盘；弹窗关闭后用其后前端日志里新增的每轮消耗按池扣减（活动赠送 → 赠送池；体验套餐 / 付费额度 → 套餐池），有扣减时标「估」、无扣减标「实读」；没读到就诚实标「尚未读到」，不估算不编造 |
| 热缓存状态、参考 TTL、tok/s、上下文构成 | **本地估算 / 经验口径** | 默认参考 TTL 180s、预警 45s 是本地经验值，不是豆包官方缓存时长；热缓存只给模糊状态，不显示精确倒计时；轨迹构成只覆盖本地可见内容（最多 6 类，常见 4–5 类为非零，有图片/附件时也会计入），真值可用时构成卡另列服务端 4 个真实分量 |
| 首字延迟 TTFT | **前端日志实读，缺失时回退本地估算** | 优先取豆包前端日志 `e2e_message_trace.first_token_receive_elapsed_ms`（真实首字耗时，完整回合结束时落盘）；无日志样本或回合进行中时回退为本地轨迹间隔估算并标注口径 |
| 工程构建、CPU / 内存 / 磁盘 / GPU | **按需实读** | 默认关闭，展开对应栏后才采样 |

## 环境要求

- **Windows 10/11 + 豆包桌面端**（目前仅支持 Windows；启动/停止脚本是 PowerShell，进程与硬件采样使用 Windows 原生接口）。
- **Node.js 18 及以上**（服务端零 npm 依赖，不需要 `npm install`）。`launch.ps1` 会自动探测 `PATH`、`Program Files\nodejs`、`%LOCALAPPDATA%\Programs\nodejs`，也可用环境变量 `NODE_EXE` 指定 `node.exe`；缺失或版本过低时会给出中文提示。
- 无头 Chromium / Edge 只在运行开发者自检 `selftest.mjs` 时需要，普通使用不需要。

## 安装（推荐：上传为豆包技能）

1. **下载技能包**：打开 [Releases](https://github.com/ZenHG/trace-pane/releases/latest)，下载 `trace-pane-skill-V0.2.1.zip`（也可以在仓库根目录运行 `npm run pack`，在 `dist\trace-pane\` 与 `dist\trace-pane-skill-V0.2.1.zip` 得到同样的包）。**不要只下载 `SKILL.md` 一个文件**——`launch.ps1`、`server.mjs`、`index.html` 等运行文件缺一不可。
2. **上传到豆包**：打开豆包 → 左侧「插件·技能·伙伴」→「技能」→ 右上角「+ 添加」→「上传技能」→ 把 ZIP 拖进去（或直接选择解压后的 `trace-pane` 文件夹）。ZIP 根目录直接是 `SKILL.md`，符合豆包「压缩包或文件夹需包含 `SKILL.md`，且开头有 YAML 格式的技能名称和描述」的要求。
3. **开始使用**：在任务输入框输入 `/` 或 `@`，搜索「会话轨迹窗」或 `trace-pane` 选中；也可以直接说「打开会话轨迹窗」。技能被调用后会定位或启动本地服务，并在右侧工作区标签打开看板；若提示缺少 Node.js，请先安装 [Node.js LTS](https://nodejs.org/) 再重试。

补充说明：

- **固定入口**：安装后可在豆包「工作台 → 创建/自定义工作台」把「会话轨迹窗」技能加入并保存为个人工作台，之后从工作台列表一键进入。
- **升级 / 重装**：在豆包「技能 → 管理」中替换或删除旧技能，再上传新 ZIP。
- **安装位置（任意盘符）**：不要求装在 C 盘。完整技能包可解压到任意盘符目录（例如 `D:\Tools\trace-pane` 或 `%USERPROFILE%\trace-pane`）；脚本全部按自身所在目录定位，不写死 `C:`，不使用硬链接/符号链接。上传给豆包的技能包由豆包客户端复制到它自己的用户数据目录（默认 `%LOCALAPPDATA%\Doubao\User Data\...`，随豆包数据目录设置变化），这是豆包自身的管理方式；若你希望把运行文件放在其他盘，解压到自定义目录并把用户环境变量 `TRACE_PANE_HOME` 设为该目录即可（`[Environment]::SetEnvironmentVariable('TRACE_PANE_HOME','D:\Tools\trace-pane','User')`，重开终端/豆包后生效）。`install-autostart.ps1` 生成的自启快捷方式指向当前目录，`uninstall-autostart.ps1` 只移除指向当前目录的自启项；以后移动目录或换盘，重新运行一次 `install-autostart.ps1` 更新即可。
- **技能包内容**：共 17 个文件——`SKILL.md`、`assets/icon.png` 与 15 个根目录文件。`metadata.icon` 是豆包技能规范里的可选展示字段（512×512 PNG，≤500KB），不配置图标也能上传和使用。
- **关于豆包技能商店**：上架「豆包推荐」商店需要企业资质与平台审核；个人使用走「上传技能」即可，不依赖商店。技能靠 `SKILL.md` 的名称与描述匹配用户提问，所以请使用 `trace-pane` / 「会话轨迹窗」或「上下文用量、额度消耗、热缓存」等词来触发。

### 常见安装问题

| 现象 | 原因与处理 |
| --- | --- |
| 上传失败，提示缺少 `SKILL.md` | ZIP 根目录必须直接有 `SKILL.md`。直接上传 Release 附件即可，不要解压后再套一层文件夹重新压缩。 |
| 技能列表出现多个相似技能或旧名字 | 正常安装只会有一个 `trace-pane`（显示名「会话轨迹窗」）。`trace-lens`、`local-session-monitor` 是已废弃的开发期旧名，只有装过早期预览才会出现：在「技能 → 管理」删除旧条目并重启豆包客户端；正式发布包不会生成这些重复项。 |
| 选中技能后没打开看板，或调用像卡住 | 先看服务是否已启动：`http://127.0.0.1:47831/api/health` 应返回 `ok: true`。两个常见原因：① 技能目录里只有 `SKILL.md` 没有 `launch.ps1`（只装了技能入口）——用完整 ZIP 重新上传/解压，确保目录含 `launch.ps1` 等全部文件；② 在 Agent 工具里用 `powershell -File launch.ps1` 通过管道调用——Windows PowerShell 5.1 启动的 Node 会继承输出管道，服务其实已起来但命令不返回。处理：在 Agent 的 PowerShell 工具里直接 `& "$mon\launch.ps1"`（`$mon` 为技能包路径），或运行一次 `install-autostart.ps1` 让服务登录后常驻，面板即可秒开。 |
| 技能被调用后提示找不到 Node.js / 版本过低 | 安装 [Node.js LTS](https://nodejs.org/)（18 及以上）后重试，或设置 `NODE_EXE` 指向已有的 `node.exe`。 |
| 技能被调用后没有打开看板 | 看服务是否已在运行：浏览器访问 `http://127.0.0.1:47831/api/health` 应返回 `{"ok":true,...}`。若失败，查看技能包目录下 `logs\server.err.log` 末尾（常见原因：端口被占用、Node 未安装）。 |
| 端口 47831 被占用 | 默认**不会自动顺延**。关闭占用端口的程序，或修改端口（见下文「端口选择与占用」）。 |
| 看板里「窗口未知」 | 当前实际发送/计费模型不在模型目录里（例如图片生成 `Seedream`），服务按设计不给百分比，避免误用当前所选模型的窗口。 |

## 手动运行（开发者 / 不使用豆包技能时）

在技能包目录（或仓库根目录）执行：

```powershell
# 启动（默认 http://127.0.0.1:47831/；自动探测 node，可用 NODE_EXE 覆盖）
powershell -NoProfile -ExecutionPolicy Bypass -File .\launch.ps1
# 可选：登录 Windows 后静默自启，并立即确保服务已启动
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autostart.ps1
# 停止 / 撤销自启
powershell -NoProfile -ExecutionPolicy Bypass -File .\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1
```

然后在浏览器打开 `http://127.0.0.1:47831/`，或在豆包右侧工作区标签页点击 `+` 填入该地址。

### 端口选择与占用

- 默认端口为 `47831`，**默认不会自动顺延**。若端口已被其他程序占用，`server.mjs` 会输出 `[monitor] port 47831 already in use (set config.json portAutoIncrement=true or TRACE_PANE_PORT to use another port)` 并退出码 2；`launch.ps1` 健康检查超时后返回失败，并打印 `logs\server.err.log` 尾部便于排查。
- **手动换端口**：启动前修改 `config.json` 的 `port`，或设置环境变量 `TRACE_PANE_PORT=<新端口>`（环境变量优先于 `config.json`）。
- **可选有界自动顺延**：把 `config.json` 的 `portAutoIncrement` 设为 `true`（或临时设置 `TRACE_PANE_PORT_AUTO=1`），`server.mjs` 会从配置端口起依次尝试后续端口，最多顺延 `portAutoIncrementMax` 次（默认 `20`，最多 100 次且端口不超过 65535）。成功后把实际 `port / basePort / pid / url` 写入 `run\server.port`；`launch.ps1` 输出 `MONITOR_STARTED http://127.0.0.1:<实际端口> pid=<pid>`，`report.mjs` 与已有实例检测自动读取该文件。**发生顺延时，原来指向 `47831` 的标签页/书签不会自动跳转，请用 `launch.ps1` 输出或 `run\server.port` 里的实际地址打开看板。**
- **已有实例**：若目标端口或 `run\server.port` 记录的端口已是运行中的会话轨迹窗（`/api/health` 返回 `service === "trace-pane"` 且 `ok === true`），`launch.ps1` 输出 `MONITOR_ALREADY_RUNNING http://127.0.0.1:<port>` 并退出 0；直接运行 `server.mjs` 也会检测并退出 0，不会重复启动共享 `state/` 的第二实例。其他服务即使返回 `ok: true` 也不会被误认成本工具。
- 本工具只绑定 `127.0.0.1` 回环地址，不监听局域网或公网；切换端口不改变「仅本机可访问」的边界。`server.mjs` 启动时会自行写入 `run\server.pid`，停止时清理 `run\server.pid` 与 `run\server.port`。`stop.ps1` 优先请求本机 `POST /api/shutdown` 让服务优雅退出（落盘状态、关闭监听、清理 run 文件），超时才回退强制结束；即使 `run\server.pid` 缺失或过期（例如用 `npm start` / `node server.mjs` 启动），也会通过 `/api/health` 返回的 PID 反查本目录的服务。重启即依次运行 `stop.ps1` 与 `launch.ps1`，整轮通常 1.5–2 秒。

## 使用说明

### 四个可折叠栏（按页面顺序）

| 分类 | 默认 | 采集方式 | 内容 |
| --- | --- | --- | --- |
| **当前会话 · 实时观测** | 展开 | 常驻轻量只读 | 首卡：模型与状态（模型名后始终带当前选中模型的实读版本后缀，取自模型键 `…-26MMDD`；菜单标称与键后缀不一致时另给警示徽标）、**上下文用量双轨**（优先实读多宿主 IndexedDB 缓存里的豆包真值，主数字如 `220.2K / 300.0K · 73.4%` + 本地重建估算参考行；未命中时真值位标「本地不可读」+ 估算主数字带 `≈`，如 `≈ 11.4K / 300.0K · 3.8%`；超窗显示 `≈ ≥300.0K / 300.0K · 估算超窗`）→ 3 个 KPI（首字延迟 TTFT / 热缓存状态 / 最近计费轮消耗，后者下方附剩余额度：合计 + 套餐 + 赠送）→ 会话细节折叠（模型键、发送采样、模型链路对照、思考强度、模型配置、轨迹）→ 上下文构成（真值 4 分量 + 轨迹可见内容估算）→ 吞吐与首字 → 额度消耗（含「立即同步」实读剩余额度）→ 热缓存守卫（参考 TTL/预警可调 + 自动保温） |
| **工程与构建** | 关闭 | 展开才采集 `project` | Git 状态、推送任务、活动构建进程、最近动态；未配置监测仓库时可在本机面板内填写仓库路径（也支持 `TRACE_PANE_REPO` 或 `config.json.repo`），默认不扫描其他目录 |
| **模型一览** | 关闭 | 展开才读取 `models` | 实时解析豆包本地菜单的模型/对话模式/家族、思考档位与价格倍率；签名 + TTL（默认 300s）保鲜、手动「↻ 刷新目录」；失败标 stale 并保留上次有效目录 |
| **系统与硬件** | 关闭（置底） | 展开才采集 `system` | CPU / 内存 / 磁盘 / GPU |

### 多会话与多面板

多会话是常态：看板顶部有「会话」切换条，列出最近的会话（标题取首条用户消息 + 短 ID，最多显示最近 24 个）。

- **默认打开即固定**：不带参数打开看板时，首次加载会把地址栏改写为 `?session=<首个解析到的会话 ID>` 并固定显示该会话——并行会话再活跃也不会把画面切走。通过技能从某个会话打开时，URL 也会直接带上当前会话的 `?session=`。
- **手动切换或显式跟随最新**：在顶部下拉选择其他会话即可改固定目标（URL 同步更新）；只有主动选择下拉首项「跟随最新活跃（自动切换）」（URL 带 `?follow=1`）才会持续跟随最新活跃会话。可点「新标签 ↗」或「复制链接」为另一个会话再开一个并排面板，各标签互不影响。
- **独立状态**：服务端为每个会话维护独立轨迹读取偏移、上下文重建、步速/工具耗时采样与上下文构成（内存 LRU 最多保留 16 个，历史会话打开时按需重放重建）；切换会话不再清空其他会话的步速采样。
- **共享后台**：前端日志增量扫描、模型目录、工程/系统探测保持服务端单例共享；不同面板的 `/api/snapshot?session=<id>` 只做各自会话的增量读取。`/api/sessions` 返回最近会话列表；不存在的 `?session=` 会回退到默认会话并在看板端自动固定，API 响应标记 `missingId`。
- **历史会话步速说明**：轨迹事件本身不含时间戳，步速（tok/s）只在该会话被实时跟踪期间采样；历史会话首次打开时只重建上下文/构成，步速区会提示「历史轨迹不含时间戳；该会话未在实时跟踪期间采样」，首字延迟（TTFT）仍优先取前端日志实读。

- 点击标题即可开合；收起会清空该栏已渲染内容并停止按需采集，展开偏好保存在浏览器 `localStorage` 的 `tracePane.prefs.v1`。
- 「⚙ 分类设置」可控制显示/展开与恢复默认。
- **刷新频率**：右上角胶囊（默认 `实时 · 1s`）可切换预设（1s / 2s / 5s / 10s / 30s）或自定义 0.5–3600 秒；标签页隐藏时自动暂停刷新，切回立即补刷。

### 推送任务进度（可选）

`report.mjs` 可把构建、测试等进度写入看板「工程与构建」栏：

```powershell
node report.mjs --task "build" --progress 45 --stage "tsc" --detail "编译中" --status running
node report.mjs --task "build" --progress 100 --status done
node report.mjs --clear
```

监测仓库按以下顺序解析：环境变量 `TRACE_PANE_REPO` → `config.json` 的 `repo` → 面板保存的本机 `config.local.json` → **零配置自动识别**（工具自身所在目录、`launch.ps1`/`TRACE_PANE_CWD` 记录的启动时所在目录或进程工作目录位于某个 Git 仓库内时，自动监测该仓库）。以上都没有命中时，工程栏的 Git 区显示「未配置监测仓库」引导：直接在输入框填写本机 Git 仓库的文件夹路径（仓库根目录或任意子目录均可）并点「开始监测」，服务会校验后解析到仓库根目录、立即只读采集并热切换，同时保存到被 `.gitignore` 忽略的 `config.local.json`（不修改受版本控制的 `config.json`，无需重启）；已是监测中的仓库也可展开「更换监测仓库」切换。面板保存的仓库路径只在本机进程内用于执行 git，任何 API 与页面都只回传仓库目录名；默认 `config.json` 的 `repo` 为空，未命中上述情况时不扫描任何目录。

### 热缓存参考与自动保温

- 默认参考 TTL `180s`、预警 `45s` 可以在热缓存卡直接改（预设 60/15、120/30、180/45、300/75 或自定义，TTL 夹取 15–3600s、预警 5–ttl）。
- 状态用模糊措辞：「热 / 温 / 可能将冷 / 可能已冷 / 模型活跃中 / 工具执行中 / 等待首字」，不显示精确倒计时；参考 TTL 是本地经验值，**不是豆包官方缓存时长**。
- **自动保温命令默认关闭**。开启后，服务在热缓存可能变冷时以**无 shell 方式**执行一个本机可执行文件与参数（支持 `{project}`、`{remaining}` 占位符；15s 超时、带冷却与每会话上限；拒绝 `|`、`&`、`;`、`>`、`<`、`$`、反引号等 shell 元字符）。这不是安全沙箱，请只填写你信任的命令；公开或共享环境请保持关闭，或设置 `TRACE_PANE_DISABLE_KEEP_WARM=1` 硬性禁用（此时 UI 与 API 都不能再启用）。

### 卸载与清理

1. 运行 `stop.ps1` 停止服务；如果用过自启，再运行 `uninstall-autostart.ps1`。
2. 在豆包「技能 → 管理」删除「会话轨迹窗」技能。
3. 删除技能包目录（或仓库目录）即可；运行期数据只在其中的 `state/`、`logs/`、`run/`。

## 安全与隐私

- **仅回环监听**：服务只绑定 `127.0.0.1`（默认端口 47831，可手动切换或有界顺延）；所有请求校验 `Host` 必须是 `127.0.0.1:<实际端口>` 或 `localhost:<实际端口>`，防 DNS 重绑定。
- **同源写入门禁**：`POST` 接口要求 `Origin/Referer`（若存在）为本机同源、`Sec-Fetch-Site`（若存在）为 `same-origin` 或 `none`、自定义头 `X-Trace-Pane: 1`、`Content-Type: application/json`；不返回任何 CORS 允许头，`OPTIONS` 预检直接 405。跨站网页无法触发写操作或读取响应。本机退出接口 `POST /api/shutdown`（仅供 `stop.ps1` 调用）同样受这层门禁保护。
- **输入与响应边界**：请求体上限 64KB（超限 413）；非法/空 JSON 或非对象 400；错误 Content-Type 415；未知路由 404；静态路由只提供 `/` 与 `/index.html`，不提供目录映射或状态/日志文件。所有响应带 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Frame-Options: SAMEORIGIN`、`Cross-Origin-Resource-Policy: same-origin` 与 CSP（`default-src 'self'`，允许同页内联脚本/样式）。
- **不联网、不外发**：服务只读本机豆包数据，不访问外网、不写入豆包数据库、不向任何远端发送数据。只有展开「系统与硬件」时才会在本机读取主机名、CPU 型号与资源数值，这些信息不进入默认快照、不写入日志、不外发。
- **隐私脱敏**：`/api/health`、默认快照、模型目录来源、启动日志与页脚不输出本机用户名、Profile 目录、仓库绝对路径或内网地址；默认 `config.json` 的 `repo` 为空，未配置且未自动识别时不读取任何仓库；自动识别只检查工具目录与启动/工作目录本身是否位于 Git 工作树内，不遍历其他目录。工程栏进程命令中的本机绝对路径统一脱敏为 `…\文件名`；任何情况下 API 都只回传仓库目录名（`POST /api/repo` 保存路径时同样只回传目录名，完整路径只保存在本机被忽略的 `config.local.json` 中）。
- **运行期数据**：只写入技能包目录的 `state/`、`logs/`、`run/`（以及在面板保存监测仓库时写入被 `.gitignore` 忽略的 `config.local.json`），均在 `.gitignore` 与发布包排除清单中，不随仓库或技能 ZIP 分发。`state/session-metrics.json` 等文件含本机轨迹路径引用，请勿公开分享。
- **上传技能包 ≠ 上传本地数据**：把 ZIP 上传到豆包技能库时，上传的是技能包里的开源代码与文档（17 个文件），不包含你的 `state/`、`logs/`、会话内容或任何本地数据。
- **安全边界**：以上防护针对浏览器跨站/跨源与 DNS 重绑定；不隔离同一系统用户下的其他本机进程。发现安全问题请走 [私有漏洞报告](https://github.com/ZenHG/trace-pane/security/advisories/new)。

## 发布与开源卫生

- **许可证**：[MIT](LICENSE)；版权主体为中性集体署名 `trace-pane contributors`。许可范围与商标边界见 [LICENSING.md](LICENSING.md)，第三方权利声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- **安全策略**：见 [SECURITY.md](SECURITY.md)（支持 V0.2.1 与 `main` 分支；漏洞走私有报告渠道，不要在公开 Issue 披露可直接利用的细节）。
- **贡献指南**：见 [CONTRIBUTING.md](CONTRIBUTING.md)（零运行时依赖、只监听回环、不改变数据口径、文档同步与提交前检查）。
- **版本记录**：见 [CHANGELOG.md](CHANGELOG.md)（当前公开版本 V0.2.1；版本号按「主.次.修订」正常递增，以 `package.json` 的 `version` 为准，发布时同步到运行版本、文档与打包文件名）。
- **发布包清单**：见 [RELEASE_MANIFEST.md](RELEASE_MANIFEST.md)。自包含技能 ZIP 固定包含 17 个交付文件（`SKILL.md`、`assets/icon.png`、源码、脚本、自动启动脚本、文档与许可证），`SKILL.md` 在 ZIP 根目录；`state/`、`logs/`、`run/`、`dist/`、截图、备份、私有配置与仓库治理文档不进入 ZIP。
- **打包方式**：`npm run pack`（`pack.mjs`，零依赖）读取 `package.json` 的版本号（并与 `server.mjs` 校验一致），把 17 个交付文件复制到 `dist\trace-pane\` 并写出根级 `dist\trace-pane-skill-V0.2.1.zip`，随后逐文件校验一致性；产物被 `.gitignore` 忽略，正式附件随 [GitHub Release v0.2.1](https://github.com/ZenHG/trace-pane/releases/tag/v0.2.1) 提供（历史版本保留在 [Releases](https://github.com/ZenHG/trace-pane/releases)）。
- **豆包技能规范对照**：按豆包开放平台技能开发规范，`name` 为 1–64 字符且全平台唯一（本技能 `trace-pane`），`description` 非空且 ≤300 字符（当前 127 字符）；`metadata.display_name`（≤128 字符）、`metadata.display_description`（≤300 字符）、`metadata.icon`（`./` 开头、包内 PNG/JPG、512×512、≤500KB；当前 `assets/icon.png` 为 512×512 PNG、329,355 字节）为可选展示字段，缺省时使用 `name` / `description`。整包 17 个条目，解压约 1.06 MB（1.01 MiB）、ZIP 约 0.56 MB（0.53 MiB），括号内外分别为十进制与二进制；具体字节数以 `npm run pack` 输出为准，低于豆包上传上限（ZIP ≤16MB、条目 ≤1024、单文件 ≤2MB、解压总量 ≤16MB）。
- **商标与命名边界**：产品名与仓库名保持中性，不使用「豆包/Doubao」作为产品名、仓库名、LOGO 或图标；界面分类标题使用「当前会话 · 实时观测」，页脚显示非官方声明，「豆包」只出现在兼容对象与数据来源说明中。
- **零依赖**：仅使用 Node 内置模块，无 npm 包、无第三方源码拷贝；`package.json` 的 `dependencies` 为空，无需 `npm install`。
- **文档语言**：`README.md`（简体中文）与 `README.en.md`（English）顶部互相链接；治理文档以中英双语或英文提供。本机开发笔记、实测记录与发布决定不进入仓库（见 `.gitignore` 的 `dev-local/`）。
- **文档链接约定**：仓库内所有外部链接使用显式 Markdown 链接（`[文字](URL)`）或尖括号 URL `<https://…>`，不要写裸 URL 紧跟中文标点或全角括号（GitHub 自动链接会把全角字符吞进 href 导致 404）。

## 自检

```powershell
npm run check      # 脚本语法检查（node --check）
npm run hygiene    # 离线开源卫生门禁（零依赖，无需 npm install）
node selftest.mjs  # 全量本机自检（需要 Windows + 豆包桌面端数据 + 无头 Chromium/Edge + 服务在线）
```

- `npm run check` 与 `npm run hygiene` 是离线、跨平台的，GitHub Actions 在 Ubuntu 上运行这两项（见 `.github/workflows/ci.yml`）。
- `node selftest.mjs` 面向当前 Windows 本机环境，覆盖：HTTP 服务与安全/隐私回归、gzip、四分类与懒加载、模型目录 live 解析与 stale 降级、发送记录采样与模型链路对照、额度消耗去重与 `latestCharged`、上下文双轨 10 步重建、端口顺延与已有实例复用、面板内保存监测仓库（输入校验 / 持久化 / 只回传目录名）与零配置自动识别、无头 Chromium 渲染与 CDP 交互、按卡 DOM 复用与偏好迁移等。
- 自检包含**实时断言**，与当前机器状态耦合：要求豆包桌面端数据与当前模型菜单结构可读、本机 WMI 能读到子进程命令行，并要求当前会话最近一次发送/计费属于模型目录里的对话模型。如果最近一笔计费来自图片生成等非对话模型，看板会按设计显示「检测到模型路由/切换」「窗口未知」，对应的 6 项固定断言会失败——这是诚实行为而非代码回归；隔离夹具覆盖其余确定性分支。
- 本项目完整本机自检在 Windows + 豆包桌面端数据 + 无头 Chromium/Edge 环境下通过；本机后续实测记录见本地开发笔记（不入库）。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `TRACE_PANE_HOME` | 技能包/仓库目录（`SKILL.md` 与 `launch.ps1` 所在目录；优先用于技能定位） |
| `TRACE_PANE_PORT` | 覆盖监听端口（默认 47831；`launch.ps1`、`server.mjs`、`report.mjs` 共用，优先于 `config.json.port`） |
| `TRACE_PANE_PORT_AUTO` | `1`/`true` 开启可选有界自动顺延，`0`/`false` 关闭（覆盖 `config.json.portAutoIncrement`） |
| `TRACE_PANE_REPO` | 显式指定「工程与构建」监测的仓库（优先级最高；不设且 `config.json.repo`、`config.local.json` 为空且未自动识别时不读取任何仓库） |
| `TRACE_PANE_CWD` | 可选；`launch.ps1` 自动传入调用时所在目录，用于零配置识别调用处所在的 Git 仓库（直接运行 `server.mjs` 时默认用进程工作目录） |
| `TRACE_PANE_DISABLE_KEEP_WARM` | 设为 `1` 时硬性禁用自动保温命令（清空命令并拒绝 UI/API 重新启用） |
| `NODE_EXE` | `launch.ps1` 指定 `node.exe` 的完整路径 |
| `DOUBAO_PROFILE_DIR` | 覆盖豆包 Profile 目录（默认自动探测本机工作区所属 Profile 或最近活跃的 `Profile *`） |
| `DOUBAO_AGENT_WORKSPACE` / `DOUBAO_USER_DATA_DIR` / `DOUBAO_SESSIONS_DIR` / `DOUBAO_LOCAL_STORAGE_DIR` / `DOUBAO_FRONTEND_LOG_DIR` / `DOUBAO_LAUNCHER_IDB_DIR` / `DOUBAO_CHAT_IDB_DIR` / `DOUBAO_CONTEXT_IDB_DIRS` | 分别覆盖豆包工作区、User Data 根、轨迹目录、Local Storage、前端日志、启动器 IndexedDB、聊天 IndexedDB、上下文真值多宿主 IndexedDB 目录列表（分号分隔；迁移或排查用） |
| `TRACE_PANE_DISABLE_QUOTA_PROBE` | 设为 `1` 时禁用剩余额度 UIA 只读探针（不读豆包弹窗；已有锚点仍可按日志扣减） |
| `DOUBAO_CATALOG_FIXTURE` | 指定 raw menu JSON 夹具（测试用，优先于 live 来源） |
| `CHROME_PATH` | `selftest.mjs` 指定无头 Chromium / Chrome / Edge |

## 已知边界

- **当前模型来源**：首卡大标题与「当前模型键」取 Local Storage 的 `mode_select_value`（`chrome://doubao-chat` 与 `chrome://doubao-launcher` 两个来源按 LevelDB 写入序号 `seq` 取最新一次写入），代表菜单当前选择；标题里的版本后缀取自当前选中模型本身（模型键 `…-26MMDD` 的 `MMDD`），中途切模型、还没发送时也不会丢；模型菜单标签标称的「NNNN 更新」与键后缀不一致时，首卡给出「菜单标称 ≠ 键」警示徽标（以实际键为准，菜单标签只是展示文案）。若最近发送或最近计费模型与它不同，会如实标「检测到模型路由/切换」，上下文窗口优先按最近计费/发送模型重算。豆包前端日志由客户端缓冲写盘，刚发送后「发送记录采样 / 思考强度」可能有短暂延迟才落盘可读。
- **上下文用量双轨（真值实读优先，缺失回退估算）**：豆包「上下文用量」真值缓存在各宿主 IndexedDB 的消息字段 `ext.context_window_usage` 中（`state.mainTaskDataMap[*].receivedMessages[*].extra.ext`，值为 Snappy 压缩 + V8 SSV 序列化，需结构化解码）；「技能 → 用量」界面所在的消息缓存属于技能启动器宿主，因此看板合并扫描聊天 / 技能启动器 / 文本选取三个白名单宿主（各自的 LevelDB 序号互不相通，跨库按消息 ID 单调序取最新回复，同消息流式更新再比用量与序号）。看板按当前会话 ID 匹配最近一条已同步回复，只读解析出 `system_prompt / messages / skills / tools` 与 `total_window_size`（约 4 秒缓存，仅在缓存文件变化时重读；不写豆包数据、不重启豆包）。命中时首卡主数字直接显示真值（不带 `≈`），70% / 85% 阈值也按真值判定；未命中（尚未收到回复、缓存已被豆包淘汰、豆包更改了缓存格式或未找到缓存目录）时真值位诚实标「本地不可读」，主数字回退为本地轨迹重建估算（带 `≈`）。**上下文构成为何常见 4 类**：轨迹估算只统计本地可见内容，最多 6 类（工具结果 / 工具调用参数 / 助手回复 / 用户消息 / 图片 / 其他），只显示非零项，常见 4–5 类（有图片/附件时第 5 类也会出现），且不含系统提示词、技能与工具定义；真值命中时构成卡会额外展示服务端真实的 4 个分量（系统提示词 / 消息内容 / 技能定义 / 工具定义），所以本地估算通常明显小于真值。估算超过当前模型窗口时显示 `≈ ≥W / W · 估算超窗` 并保留原始估算，不做 100% 截平或伪截断；估算起点前移只在更新的用户轮到达时发生，属于本地重建口径，不代表豆包真实压缩或截断。
- **真实余额不可读 / 剩余额度只读弹窗**：豆包前端日志不含余额字段，看板明确显示「真实余额 · 本地不可读（日志不含余额）」，请以豆包「额度管理 / 常用-用量」为准。每轮消耗来自前端日志实读；日志按天滚动，滚出文件的早期轮次无法再统计；「已减免」轮按日志原值只记名义减免点数（不扣余额，也不计入累计消耗）。剩余额度（套餐 / 赠送）不落盘，只在豆包「订阅与额度管理」弹窗（左下头像菜单 → 可用额度）的渲染文本里：看板以 Windows UI Automation 只读该弹窗的数字并记为实读锚点（`state/quota-balance.json`，约每 12–20 秒后台低频探一次，弹窗开着就会自动刷新；也可在「额度消耗」卡点「立即同步」），弹窗关闭后按其后日志中新增的每轮消耗按池扣减并明确标「估」，没读到就标「尚未读到」；已减免 / 每日免费等不扣账户余额的轮次不计入扣减。
- **热缓存是参考**：默认 TTL 与预警均为本地经验值，非豆包官方缓存时长；实际缓存保持时长本地无法验证，状态与余量比例只作提前预警参考，自动保温也基于该参考值触发。
- **模型目录可能过期**：live 解析只读取本机豆包启动器 IndexedDB 的当前内容；若豆包更新了存储格式或菜单结构，看板会做结构校验、给出提示并降级为 stale（保留上次有效目录；从未成功过时退回打包的 `models.json` 基线），此时需更新解析器后点「↻ 刷新目录」。
- **只支持 Windows**：启动/停止/自启脚本为 PowerShell；进程与硬件采样使用 Windows 接口，其他系统不可用。
- **性能与边界**：默认 1s 轮询、后台暂停；展开「系统与硬件」或对话生成中会短暂升高 CPU。轨迹超长会话最多保留最近 40,000 条事件用于重建，极端情况下统计可能偏低（界面会注明）；轨迹文件超过 40 MB 时不整文件重放，构成会标「未完整重建」。工程栏与系统栏采用「先返回上次结果、后台异步刷新」：首次展开即时显示面板，进程探测在后台完成（约 2–4 秒后填入）；快照接口不会被慢探测阻塞。多会话面板各自按需增量读取自己的轨迹，服务端内存 LRU 保留最近 16 个会话状态；历史会话首次打开需重放整份轨迹重建上下文/构成（超大文件同受 40 MB 边界限制）。同一系统用户下的其他本机进程仍可访问回环接口，本工具不提供多用户隔离。

## 许可证

[MIT](LICENSE) © trace-pane contributors。详见 [LICENSING.md](LICENSING.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。