---
name: trace-pane
description: 查看或启停豆包桌面端会话轨迹窗（Trace Pane，非官方独立工具）：当用户问豆包当前上下文用了多少、窗口还剩多少、现在是什么模型、思考强度多少、本轮消耗多少额度点数、额度日志、热缓存是否快过期、模型倍率目录，或要打开/刷新/停止/自检本地看板时使用。
metadata:
  display_name: 会话轨迹窗
  display_description: 零依赖本地只读看板：上下文双轨、模型、额度、缓存与资源占用。
  icon: ./assets/icon.png
---

# 会话轨迹窗（Trace Pane · V0.2.1）

独立第三方本地工具，适配豆包桌面端；**非官方产品，与字节跳动及豆包官方无关联，未获官方授权或认可**。产品名与仓库名保持中性，不使用豆包/Doubao 作为产品名、仓库名或 LOGO/图标；“豆包”仅用于客观说明兼容的桌面端对象与本地数据来源。

零 npm 依赖：Node 本地服务 + 单文件 HTML 看板，仅监听回环 `127.0.0.1`（默认端口 47831，可在 `config.json` 开启可选有界自动顺延），运行期数据只写本目录的 `state/`、`logs/`、`run/`，不访问外网、不写入其他项目仓库。本技能包是自包含平铺结构：`SKILL.md`、`launch.ps1`、`stop.ps1`、`server.mjs`、`index.html` 等全部位于同一目录，整包解压/上传即可使用。

> **默认动作（仅选中本技能时）**：用户只是选中/调用本技能、没有附带其他任务时，视为“打开看板”。不要先解释、不要反问——**先开面板、服务后加载**：① 立即调用右侧工作区标签工具 `sidebar_create_tab`（`target: { type: "browser", url: "http://127.0.0.1:<实际端口>/?session=<当前会话ID>" }`（取不到当前会话 ID 时用 `http://127.0.0.1:<实际端口>/`），`activate: true`；默认 `47831`，`run\server.port` 已记录且健康时用该端口）先把面板打开，冷启动瞬间页面可能显示连接被拒/空白，属正常；② 随后再定位目录并运行 `& "$mon\launch.ps1"`（已常驻会立即返回 `MONITOR_ALREADY_RUNNING`），轮询 `GET /api/health` 到 `ok: true`；③ 若面板仍是错误页/空白（冷启动时），按「刷新右侧工作区标签」用浏览器工具对同一标签 `goto` 实际地址刷新一次——不要重复调用 `sidebar_create_tab`（会多开标签）；若打开时服务已在运行、`sidebar_list_tabs` 里标题已是「会话轨迹窗 · Trace Pane」，则无需刷新。最后回复已打开。若已有标签指向该地址，可先 `sidebar_list_tabs` 复用。不要只发链接或只启动服务不打开标签。

## 路径定位

优先用环境变量 `TRACE_PANE_HOME`（可指向任意盘符/目录，例如 `D:\Tools\trace-pane`）；若技能加载时给出了本 `SKILL.md` 的绝对路径，先把其所在目录作为第一个候选（完整安装时该目录就有 `launch.ps1`）；否则按顺序探测本机常见位置。**每个候选目录都必须自身包含 `launch.ps1`**（不是它的子目录）。若完整技能包被解压/安装到其它目录（不要求 C 盘），把 `$mon` 直接设为**同时包含本 SKILL.md 与 `launch.ps1` 的目录**；探测不到时向用户确认技能包/仓库所在目录，不要反复盲试。

```powershell
# 豆包工作 PowerShell 可能不继承系统 PATH，先合并注册表 PATH
$env:PATH = ((@([Environment]::GetEnvironmentVariable('Path','Machine'),[Environment]::GetEnvironmentVariable('Path','User')) | Where-Object { $_ }) -join ';') + ';' + $env:PATH

$mon = $env:TRACE_PANE_HOME
if ($mon -and -not (Test-Path -LiteralPath (Join-Path $mon 'launch.ps1'))) { $mon = $null }
if (-not $mon) {
  $cands = @(
    # 若已知本 SKILL.md 的绝对路径（任何盘符，如 D:\Tools\trace-pane\SKILL.md），把 (Split-Path '<该 SKILL.md 路径>' -Parent) 放在这里最前
    (Get-Location).Path,
    (Join-Path (Get-Location).Path 'dist\trace-pane'),
    (Join-Path $env:USERPROFILE 'trace-pane'),
    (Join-Path $env:USERPROFILE 'trace-pane\dist\trace-pane'),
    "$env:LOCALAPPDATA\Doubao\User Data\Profile *\.doubao\agent_mode\workspace\.user_skills\trace-pane",
    "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\trace-pane",
    "$env:LOCALAPPDATA\Doubao\User Data\Profile *\.doubao\agent_mode\workspace\trace-pane",
    "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\trace-pane",
    "$env:LOCALAPPDATA\Doubao\User Data\Profile *\.doubao\agent_mode\workspace\trace-pane\dist\trace-pane",
    "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\trace-pane\dist\trace-pane"
  )
  foreach ($c in $cands) {
    foreach ($d in @(Get-Item -Path $c -ErrorAction SilentlyContinue)) {
      if ($d -and (Test-Path -LiteralPath (Join-Path $d.FullName 'launch.ps1'))) { $mon = $d.FullName; break }
    }
    if ($mon) { break }
  }
}
if (-not $mon) { throw '未定位到会话轨迹窗目录：请把完整技能包（含 SKILL.md 与 launch.ps1，来自 Releases 的 ZIP 或仓库 dist\trace-pane）解压到任意盘符目录（例如 D:\Tools\trace-pane 或 %USERPROFILE%\trace-pane），再设置 TRACE_PANE_HOME 或把 $mon 设为该目录' }
```

> 若 `.user_skills\trace-pane` 里只有 `SKILL.md` 而没有 `launch.ps1`，说明只复制了技能入口：请从 Releases 下载 `trace-pane-skill-V0.2.1.zip` 解压到任意盘符的独立目录（例如 `D:\Tools\trace-pane`，不要求 C 盘），再设置用户环境变量 `TRACE_PANE_HOME` 指向该目录（如 `[Environment]::SetEnvironmentVariable('TRACE_PANE_HOME','D:\Tools\trace-pane','User')`，新开终端/重启豆包后生效）。

## 首次使用（Agent 检查顺序）

1. 确认环境：Windows + 豆包桌面端；本机需要 Node.js 18 及以上（`node -v` 检查；缺失时提示用户从 https://nodejs.org/ 安装 LTS，或设置 `NODE_EXE` 指向已有 node.exe）。
2. **先开面板**：立即调用 `sidebar_create_tab`（`target: { type: "browser", url: "http://127.0.0.1:47831/?session=<当前会话ID>" }`，`activate: true`；当前会话 ID 取当前 workspace 路径 `.sessions\<sessionId>\` 段，取不到则用不带参数的基础地址，前端首开也会自动固定首个会话；若已知实际端口则替换端口）在右侧工作区打开看板——服务尚未启动时页面会暂时显示连接被拒/空白，不要等，继续下一步让服务在后面加载。
3. 再按上一节定位 `$mon`，确认 `$mon\launch.ps1` 与 `$mon\server.mjs` 存在，在当前 PowerShell 里直接运行 `& "$mon\launch.ps1"`，从输出读取实际地址：`MONITOR_STARTED http://127.0.0.1:<实际端口> pid=<pid>` 或 `MONITOR_ALREADY_RUNNING http://127.0.0.1:<实际端口>`；失败时把 `logs\server.err.log` 末尾展示给用户。**不要在 Agent 工具里套一层 `powershell -NoProfile -ExecutionPolicy Bypass -File "$mon\launch.ps1"`（尤其带管道/输出重定向）**：Windows PowerShell 5.1 启动的 Node 子进程会继承工具的输出管道，服务其实已启动，但命令会一直卡住不返回。已启动的服务直接 `GET http://127.0.0.1:<端口>/api/health`（`ok: true`）判断，不必等待。
4. 健康检查通过后确认面板：`sidebar_list_tabs` 中标题已是「会话轨迹窗 · Trace Pane」（且端口与第 3 步一致）就完成；若仍是「新标签页」或连接错误页，按「刷新右侧工作区标签」用浏览器工具对该标签 `goto` 实际地址即可（不要重复 `sidebar_create_tab`）。先看到看板，再回复用户。

## 何时使用

- 用户要查看豆包当前上下文用量、当前模型、发送记录采样（前端日志）、思考强度、真实额度消耗、模型清单/窗口/档位/倍率、上下文构成、tok/s、TTFT、热缓存或工程/硬件状态；
- 用户要刷新模型目录、调整热缓存参考 TTL、启动、重启、停止或自检看板；
- 用户要推送或清除自定义任务进度（构建、测试、渲染烘焙等）。

## 快速打开（不用每次发指令）

1. **服务常驻**：首次运行 `launch.ps1`；如需每次登录后自动在后台可用，运行一次 `install-autostart.ps1`（在当前用户启动文件夹创建快捷方式，登录后静默启动；`uninstall-autostart.ps1` 可撤销）。
2. **豆包内入口**：服务常驻后，在豆包右侧工作区标签页点击 `+` 打开服务实际地址（默认 `http://127.0.0.1:47831/`；若目录下 `run\server.port` 记录了已通过健康检查的实际端口，则用 `http://127.0.0.1:<该端口>/`）；豆包右侧标签页随会话保留，切换任务会自动恢复。更顺手的固定入口是先在豆包「插件·技能·伙伴 → 技能 → + 添加 → 上传技能」安装完整技能包（ZIP 或文件夹），再在「工作台 → 创建/自定义工作台」把已安装的「会话轨迹窗」技能加入并保存为个人工作台，之后从工作台列表一键进入即可（只上传 SKILL.md 一个文件不会带上 `launch.ps1` 等运行文件）。
3. **被调用时（默认动作）**：只要用户选中本技能或要求看板，立即用右侧工作区标签工具 `sidebar_create_tab`（`target.type = "browser"`, `url` 取实际地址, `activate: true`）**先打开面板**，再运行 `launch.ps1` 让服务在后面加载；健康检查通过后若面板仍是错误页/空白，用浏览器工具刷新同一标签。地址优先取 `launch.ps1` 输出的 `http://127.0.0.1:<实际端口>` 或 `run\server.port`，默认 `47831`。不要先解释、不要反问，也不要只给链接而不打开标签。

## 启动 / 停止 / 自检

```powershell
# 在 Agent 的 PowerShell 工具（pwsh 7）中直接调用，1~3 秒返回；不要用 powershell -File 套一层
& "$mon\launch.ps1"
& "$mon\stop.ps1"
& "$mon\install-autostart.ps1"
node "$mon\selftest.mjs"
```

- **为什么不能套 `powershell -File`**：在 Agent 工具中，`powershell.exe`（Windows PowerShell 5.1）用 `Start-Process` 启动的 Node 会继承工具的 stdout/stderr 管道；即使 `launch.ps1` 已输出 `MONITOR_STARTED` 并退出，工具仍会等管道关闭而一直卡住。直接在 pwsh 7 里 `&` 调用无此问题。普通用户终端里 `powershell -NoProfile -ExecutionPolicy Bypass -File .\launch.ps1` 仍可正常使用。
- `launch.ps1` 成功输出 `MONITOR_STARTED http://127.0.0.1:<实际端口> pid=<pid>`；若已有本工具实例则输出 `MONITOR_ALREADY_RUNNING http://127.0.0.1:<实际端口>`。默认端口 47831 被占用时默认快速失败并写 `logs\server.err.log`；在 `config.json` 设 `portAutoIncrement: true`（或 `TRACE_PANE_PORT_AUTO=1`）可让 `server.mjs` 有界顺延并写 `run\server.port`，`launch.ps1` / `report.mjs` 会自动发现实际端口。可选手动设置 `TRACE_PANE_PORT` 覆盖端口；自动探测 node（可用 `NODE_EXE` 覆盖）。
- 只改 `index.html` 无需重启，刷新页面即可；改 `server.mjs` / `config.json` 需 `stop.ps1` + `launch.ps1`（整轮约 1.5~2 秒）。
- `stop.ps1` 优先向本机 `POST /api/shutdown` 请求优雅退出（先落盘状态，再关闭监听并清理 `run\server.pid` / `run\server.port`，退出码 0），超时才回退 `Stop-Process -Force`；`run\server.pid` 由 `server.mjs` 启动时自写，缺失或过期时 `stop.ps1` 会用 `/api/health` 的 PID（校验命令行指向本目录 `server.mjs`）兜底。
- `selftest.mjs` 只读生产服务，并用三个隔离临时实例（目录/日志/轨迹夹具、真实启动器 IndexedDB 副本、端口占用与自动顺延/端口发现）测试去重、增量、目录保鲜与失败降级、上下文重建、模型切换、推送、自动保温、摘要、安全/隐私回归、无头 DOM 与 CDP 真实点击（含 `index.html` 热重载、`fs.watch` 目录失效、按卡 DOM 复用与偏好键迁移）；隔离目录全部在系统临时目录 `trace-pane-*` 并在 `finally` 删除。CI 仅运行离线 `check`/`hygiene`，自检需在本机 Windows 环境执行。

## 四个分类（全部可点击开合）

| 分类 id | 默认 | 内容与采集策略 |
| :--- | :--- | :--- |
| `doubao` 当前会话 · 实时观测 | 展开（基础快照） | 首卡：模型（名后始终带当前选中模型的实读版本后缀，菜单标称与键后缀不一致时给警示徽标）+ 状态 + **上下文用量双轨**（优先实读多宿主 IndexedDB 缓存中的豆包真值并作为主数字，同时显示本地重建估算参考行；未命中时真值位标「本地不可读」+ 本地估算主数字带 `≈`；超窗显示 `≈ ≥W / W · 估算超窗` 并保留原始估算）→ 3 个 KPI（TTFT / 热缓存 / 最近计费轮消耗，后者下方附剩余额度：合计 + 套餐 + 赠送）→ 会话细节折叠（采样、模型链路对照、思考强度、模型配置、轨迹、估算起点前移（本地重建口径，非豆包真实压缩/截断））→ 上下文构成（真值 4 分量 + 轨迹可见内容估算）→ 吞吐与首字 → 额度消耗（含剩余额度行与「立即同步」）→ 热缓存守卫（参考 TTL 可调 + 自动保温） |
| `project` 工程与构建 | 收起（懒加载） | Git 分支/同步/改动、构建产物、活动构建/测试进程、自定义推送任务与最近动态；仅展开时采样；监测仓库解析顺序：`TRACE_PANE_REPO` → `config.json.repo` → `config.local.json`（面板内填写路径并保存，不改受版本控制的 `config.json`）→ 零配置自动识别（工具目录 / `launch.ps1` 传入的启动目录 / 进程工作目录所在的 Git 工作树）；都未命中时显示「未配置监测仓库」引导而不会读取其他目录 |
| `models` 模型一览 | 收起（懒加载） | 豆包本地菜单实时解析（模型/对话模式/家族、思考档位与倍率）、来源、签名、TTL、刷新按钮、解析器自检；失败标 stale 并保留上次有效目录 |
| `core` 系统与硬件 | 关闭（置底） | CPU/内存/磁盘、NVIDIA GPU；仅展开后按需采样 |

## 关键口径（必须诚实说明）

- **上下文用量双轨**：豆包「上下文用量」真值缓存在多宿主 IndexedDB（聊天 / 技能启动器 / 文本选取，即 `chrome_doubao-chat_0`、`chrome_doubao-launcher_0`、`chrome_doubao-text-picker_0`；「技能 → 用量」界面的消息在技能启动器宿主）的消息字段 `ext.context_window_usage`（`state.mainTaskDataMap[*].receivedMessages[*].extra.ext`，Snappy + V8 SSV 序列化；只读解析，约 4 秒缓存且文件变化才重读；可用 `DOUBAO_CHAT_IDB_DIR` / `DOUBAO_CONTEXT_IDB_DIRS` 覆盖目录）。各宿主 LevelDB 序号互不相通，跨库按消息 ID 单调序取最新回复（同消息流式更新再比用量与序号）。按当前会话 ID 匹配最近一条已同步回复，读出 `system_prompt / messages / skills / tools` 与 `total_window_size`。命中时首卡主数字直接显示真值（不带 `≈`），70%/85% 阈值按真值判定；未命中（尚未收到回复、缓存已被豆包淘汰、缓存格式变化或未找到目录）时真值位标「本地不可读」，主数字回退为带 `≈` 的本地轨迹重建估算（经验口径），不是服务端数值。**上下文构成常见 4 类**：轨迹估算只统计本地可见内容（最多 6 类，只展示非零项，常见 4–5 类：工具结果/工具调用/助手/用户，有图片/附件时图片/附件也会计入；不含 system prompt、技能与工具定义）；真值可用时构成卡额外展示服务端 4 个真实分量。超窗显示 `≈ ≥W / W · 估算超窗`，保留 `rawUsedTokens/rawPct`，不做 100% 截平或伪截断计数；估算超过窗口后，仅当更新的用户轮到达才从该最近用户轮重新累计（UI 称「估算起点前移（本地重建口径，非豆包真实压缩/截断）」）。首卡统计行统一为「窗口内活跃轨迹 N 条 · 整会话共 M 条事件」，明确是轨迹事件而非消息条数；整会话可见内容累计仅用于构成分析，不等于当前上下文窗口用量。若当前选择 / 最近发送 / 最近计费模型不一致，首卡标「检测到模型路由/切换」并展示差异；三方齐全且一致时显示「当前选择、最近发送、最近计费一致」，缺少一方时显示「已核对项一致（缺少：…）」；上下文窗口仍按最近计费/发送模型目录窗口重算（实际模型未命中目录则窗口未知）。
- **当前模型（`model`）**：Local Storage `mode_select_value` 在 `chrome://doubao-chat` 与 `chrome://doubao-launcher` 两个 origin 下按 LevelDB 完整键合并后取最新 `seq`（删除标记生效、忽略其他 origin 同名键，`origin` 字段标明来源），代表菜单当前选择而非服务端实际推理模型；首卡标题的版本后缀始终取自当前选中模型本身（模型键 `…-26MMDD` 的 `MMDD`，中途切模型未发送也不丢），菜单标签标称的「NNNN 更新」与键后缀不一致时给「菜单标称 ≠ 键」警示徽标（以实际键为准）；与最近发送/最近计费不一致时通过 `realSample.route` 标「检测到模型路由/切换」（`sentVsSelected` 等字段为“不一致”布尔标记）。
- **思考强度 / 发送记录采样（前端日志） / 真实额度**：来自豆包前端日志实读；发送记录采样（前端日志）按当前会话取最近发送（无记录时按条件回退最近一次并标注），仅代表前端发送记录，不等同服务端实际推理模型；采样键与菜单标称不一致时如实标出；采样与当前选择、计费模型做归一化对照。首卡 KPI 为「最近计费轮消耗」（取本会话最近计费轮 `latestCharged`；其后免费/0 点最新轮仍单独标注，并带该轮模型名）；额度尚未扫描到日志时显示「暂无额度日志」；额度本地估算显示「估算额度点（仅本地换算，非真实点数）」；消耗卡列「全部日志中最近一条（可能属于其它会话）」。「已减免」轮按日志原值只记名义减免点数（不扣余额、不计入累计消耗）。真实余额「本地不可读（日志不含余额）」，以豆包「额度管理 / 常用-用量」为准。
- **剩余额度（套餐 / 赠送）**：豆包不把剩余额度写盘（Local Storage / IndexedDB / 缓存 / 前端日志都没有）；只在豆包「订阅与额度管理」弹窗（左下头像菜单 → 可用额度）的渲染文本里。看板在 Windows 本机用 UI Automation 只读该弹窗数字（合计 / 套餐 / 赠送，不点击、不注入、不联网；约每 12–20 秒后台低频探一次，弹窗开着即自动刷新），读到即记为实读锚点并落盘 `state/quota-balance.json`；弹窗关闭后按其后前端日志中新增的每轮消耗按池扣减（活动赠送 → 赠送池；体验套餐 / 付费额度 → 套餐池），有扣减标「估」，无扣减标「实读」；没读到标「尚未读到」、不估算不编造。`TRACE_PANE_DISABLE_QUOTA_PROBE=1` 可禁用探针。
- **热缓存与 TTFT**：默认参考 TTL 180s / 预警 45s 是本地经验值（非豆包官方缓存时长），状态使用模糊措辞，不显示精确倒计时；TTFT 优先取自豆包前端日志 `e2e_message_trace.first_token_receive_elapsed_ms`（真实首字耗时，完整回合结束时落盘，经 `general_agent_message_id_mapping` 的 `message_id` 映射到当前会话），暂无日志样本或进行中的回合回退为本地轨迹估算（按用户消息到首条助手消息间隔估算）；热缓存仍为本地估算，均非豆包官方指标。
- **多会话与多面板**：服务端按 `sessionId` 维护独立状态（内存 LRU 16 个会话；轨迹读取偏移、上下文重建、步速/工具采样与构成互不影响），主 agent 轨迹优先 `m_*`。看板顶部「会话」切换条展示最近 24 个会话（首条用户消息标题 + 短 ID）；**默认打开即固定**（URL 不带 `session` 时首次加载即写入 `?session=<首个会话ID>`，打开哪个会话就固定显示哪个会话，不随并行会话跳走），下拉切换固定目标；仅手动选「跟随最新活跃（自动切换）」（`?follow=1`）才持续跟随最新活跃；可用「新标签 ↗」/“复制链接”并排打开其它会话；不存在的 `?session=` 回退并自动固定到回退会话，API 标 `missingId`（无参 API 请求仍返回当前默认活跃会话）。轨迹事件不含时间戳，步速采样只在该会话被实时跟踪期间产生；历史会话首次打开按需重放重建上下文/构成，步速区提示「历史轨迹不含时间戳；该会话未在实时跟踪期间采样」。
- **自动保温**：默认关闭；开启后以**无 shell 方式**执行单个本机可执行文件与参数（拒绝 `` | & ; > < $ ` `` 等 shell 元字符；15s 超时、带冷却/上限）。不是沙箱，只填信任的命令；商店/公开上架版建议不启用；设置 `TRACE_PANE_DISABLE_KEEP_WARM=1` 可硬性禁用。
- **模型目录**：纯 Node 只读解析豆包启动器 IndexedDB；签名 + TTL 保鲜，失败保留上次有效目录并标 stale，从未成功才退回内置基线。
- **隐私**：默认快照、`/api/health`、摘要与目录来源不输出本机用户名、Profile 目录、仓库绝对路径（任何接口只回传仓库目录名与来源 `env/config/local/auto`）；`/api/repo` 校验失败不回显用户输入的路径；按需工程栏进程命令行统一脱敏为 `…\文件名`。
- **本地缓存与偏好（不改变口径）**：Local Storage 与前端日志目录清单由 `fs.watch` 事件失效并在最坏 2 秒兜底重扫，文件内容按 `size:mtime` 与偏移增量读取；多宿主 IndexedDB 真值按文件签名（名称:大小:mtime）变化且距上次扫描 ≥4 秒时重扫，仅保留最近的约 48–64 个会话结果；`index.html` raw/gzip 按 stat 缓存且修改后刷新即生效；浏览器偏好新键 `tracePane.prefs.v1`（只读兼容上一代键 `traceLens.prefs.v1` 与更早的 `doubaoMonitor.prefs.v6`）；豆包栏按卡 diff 渲染，仅替换变化的卡片；剩余额度锚点持久化在 `state/quota-balance.json`（只存数字与读到时间）。上下文真值命中时主数字为 IndexedDB 缓存实读，未命中时回退带 `≈` 的本地重建估算（非服务端数值）。

## HTTP 接口速查

- `GET /api/health`（`version: "0.2.1"`、PID、运行时长、`rssMB/heapUsedMB/gzip`；不返回路径）
- `POST /api/shutdown`（本机优雅退出：先返回 `{ ok: true, pid, shuttingDown: true }`，随后落盘状态、关闭监听并清理 `run\server.pid` / `run\server.port`；仅供 `stop.ps1` 调用，同受写接口门禁保护）
- `GET /api/modules`、`GET /api/snapshot`（基础快照）、`GET /api/snapshot?modules=models|project|system`（按需组合）、`GET /api/snapshot?session=<id>`（固定会话，可叠加 `modules`）
- `GET /api/sessions`（最近 24 个会话列表、`selectedId/followId/missingId`）、`GET /api/handoff?session=<id>`（指定会话的进度摘要）
- `POST /api/catalog/refresh`（body `{"force":true}`）
- `POST /api/quota/refresh`（立即实读一次豆包「订阅与额度管理」弹窗，返回最新 `remaining` 剩余额度快照）
- `POST /api/push`（推送任务进度）
- `POST /api/repo`（body `{"repo":"<本机 Git 仓库路径>"}`：校验目录在 Git 仓库内并解析到根目录 → 只读立即采集并热切换 → 写入被 `.gitignore` 忽略的 `config.local.json`；响应只回传目录名；当仓库由 `TRACE_PANE_REPO` 或 `config.json.repo` 指定时返回 409，请改对应配置；面板内「未配置监测仓库」引导卡即调用此接口）
- `POST /api/cache/config`（热缓存参考 TTL、预警、自动保温）
- **写接口门禁**：仅回环 `Host`、同源 `Origin/Referer`、无跨站 `Sec-Fetch-Site`，必须带 `X-Trace-Pane: 1` 与 `Content-Type: application/json`；`OPTIONS` 405，无 CORS 头，请求体上限 64KB。

## 推送任务进度（示例）

```powershell
node "$mon\report.mjs" --task "场景烘焙" --progress 42 --stage "Stage 1b" --detail "光照探针 512px"
node "$mon\report.mjs" --task "场景烘焙" --progress 100 --status done
node "$mon\report.mjs" --clear
```

## 刷新右侧工作区标签

先读 `.skills\browser-operator\SKILL.md` 并用 `tool_search` 重取 `omni_device_use` schema，再绑定当前标签刷新服务实际地址（默认 `http://127.0.0.1:47831/`；若 `run\server.port` 记录了实际端口并健康则用该地址）。预开标签在服务未就绪时可能是「新标签页」或连接错误页（`标题=127.0.0.1`），刷新步骤：`await gcu.listTabs({ browserId: 'bib' })` 找到该 URL 的标签 → `tab = await gcu.getTab(id, { browserId: 'bib' })` → `await tab.goto('http://127.0.0.1:<端口>/')`；`goto` 瞬间快照偶尔报错可忽略，重新 `listTabs` 确认标题变为「会话轨迹窗 · Trace Pane」即可。或直接用本机 headless Chromium 截图预览。不要将截图放进仓库。

## 更多说明

安装步骤、四个分类的完整说明、安全与隐私边界、数据口径与已知边界见技能目录下的 `README.md`；错误排查见其中「常见安装问题」。