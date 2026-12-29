---
name: trace-pane
description: 查看或启停豆包桌面端会话轨迹窗（Trace Pane，非官方独立工具）：当用户问豆包当前上下文用了多少、窗口还剩多少、现在是什么模型、思考强度多少、本轮消耗多少额度点数、额度日志、热缓存是否快过期、模型倍率目录，或要打开/刷新/停止/自检本地看板时使用。
metadata:
  display_name: 会话轨迹窗
  display_description: 零依赖本地只读看板：上下文双轨、模型、额度、缓存与资源占用。
  icon: ./assets/icon.png
---

# 会话轨迹窗（Trace Pane · V0.1）

独立第三方本地工具，适配豆包桌面端；**非官方产品，与字节跳动及豆包官方无关联，未获官方授权或认可**。产品名与仓库名保持中性，不使用豆包/Doubao 作为产品名、仓库名或 LOGO/图标；“豆包”仅用于客观说明兼容的桌面端对象与本地数据来源。

零 npm 依赖：Node 本地服务 + 单文件 HTML 看板，仅监听回环 `127.0.0.1`（默认端口 47831，可在 `config.json` 开启可选有界自动顺延），运行期数据只写本目录的 `state/`、`logs/`、`run/`，不访问外网、不写入其他项目仓库。本技能包是自包含平铺结构：`SKILL.md`、`launch.ps1`、`stop.ps1`、`server.mjs`、`index.html` 等全部位于同一目录，整包解压/上传即可使用。

> **默认动作（仅选中本技能时）**：用户只是选中/调用本技能、没有附带其他任务时，视为“打开看板”。不要先解释、不要反问——直接定位 → 健康检查/启动 → **立即调用右侧工作区标签工具 `sidebar_create_tab`**（`target: { type: "browser", url: "http://127.0.0.1:<实际端口>/" }`，`activate: true`）打开看板，再回复已打开；若已有标签指向该地址，可用 `sidebar_list_tabs` 找到并复用。不要只发一个链接或只启动服务不打开标签。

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

> 若 `.user_skills\trace-pane` 里只有 `SKILL.md` 而没有 `launch.ps1`，说明只复制了技能入口：请从 Releases 下载 `trace-pane-skill-V0.1.zip` 解压到任意盘符的独立目录（例如 `D:\Tools\trace-pane`，不要求 C 盘），再设置用户环境变量 `TRACE_PANE_HOME` 指向该目录（如 `[Environment]::SetEnvironmentVariable('TRACE_PANE_HOME','D:\Tools\trace-pane','User')`，新开终端/重启豆包后生效）。

## 首次使用（Agent 检查顺序）

1. 确认环境：Windows + 豆包桌面端；本机需要 Node.js 18 及以上（`node -v` 检查；缺失时提示用户从 https://nodejs.org/ 安装 LTS，或设置 `NODE_EXE` 指向已有 node.exe）。
2. 按上一节定位 `$mon`，确认 `$mon\launch.ps1` 与 `$mon\server.mjs` 存在。
3. 在当前 PowerShell 里直接运行 `& "$mon\launch.ps1"`，从输出读取实际地址：`MONITOR_STARTED http://127.0.0.1:<实际端口> pid=<pid>` 或 `MONITOR_ALREADY_RUNNING http://127.0.0.1:<实际端口>`；失败时把 `logs\server.err.log` 末尾展示给用户。**不要在 Agent 工具里套一层 `powershell -NoProfile -ExecutionPolicy Bypass -File "$mon\launch.ps1"`（尤其带管道/输出重定向）**：Windows PowerShell 5.1 启动的 Node 子进程会继承工具的输出管道，服务其实已启动，但命令会一直卡住不返回。已启动的服务直接 `GET http://127.0.0.1:<端口>/api/health`（`ok: true`）判断，不必等待。
4. 健康检查通过后**立即调用 `sidebar_create_tab`**（`target: { type: "browser", url: "http://127.0.0.1:<实际端口>/" }`，`activate: true`）在右侧工作区打开看板；先打开看板，再回复用户。

## 何时使用

- 用户要查看豆包当前上下文用量、当前模型、发送记录采样（前端日志）、思考强度、真实额度消耗、模型清单/窗口/档位/倍率、上下文构成、tok/s、TTFT、热缓存或工程/硬件状态；
- 用户要刷新模型目录、调整热缓存参考 TTL、启动、重启、停止或自检看板；
- 用户要推送或清除自定义任务进度（构建、测试、渲染烘焙等）。

## 快速打开（不用每次发指令）

1. **服务常驻**：首次运行 `launch.ps1`；如需每次登录后自动在后台可用，运行一次 `install-autostart.ps1`（在当前用户启动文件夹创建快捷方式，登录后静默启动；`uninstall-autostart.ps1` 可撤销）。
2. **豆包内入口**：服务常驻后，在豆包右侧工作区标签页点击 `+` 打开服务实际地址（默认 `http://127.0.0.1:47831/`；若目录下 `run\server.port` 记录了已通过健康检查的实际端口，则用 `http://127.0.0.1:<该端口>/`）；豆包右侧标签页随会话保留，切换任务会自动恢复。更顺手的固定入口是先在豆包「插件·技能·伙伴 → 技能 → + 添加 → 上传技能」安装完整技能包（ZIP 或文件夹），再在「工作台 → 创建/自定义工作台」把已安装的「会话轨迹窗」技能加入并保存为个人工作台，之后从工作台列表一键进入即可（只上传 SKILL.md 一个文件不会带上 `launch.ps1` 等运行文件）。
3. **被调用时（默认动作）**：只要用户选中本技能或要求看板，立即确保服务运行并用右侧工作区标签工具 `sidebar_create_tab`（`target.type = "browser"`, `url` 取实际地址, `activate: true`）打开/刷新；地址优先取 `launch.ps1` 输出的 `http://127.0.0.1:<实际端口>` 或 `run\server.port`，默认 `47831`。不要先解释、不要反问，也不要只给链接而不打开标签。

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
- 只改 `index.html` 无需重启，刷新页面即可；改 `server.mjs` / `config.json` 需 `stop.ps1` + `launch.ps1`。
- `selftest.mjs` 只读生产服务，并用三个隔离临时实例（目录/日志/轨迹夹具、真实启动器 IndexedDB 副本、端口占用与自动顺延/端口发现）测试去重、增量、目录保鲜与失败降级、上下文重建、模型切换、推送、自动保温、摘要、安全/隐私回归、无头 DOM 与 CDP 真实点击（含 `index.html` 热重载、`fs.watch` 目录失效、按卡 DOM 复用与偏好键迁移）；隔离目录全部在系统临时目录 `trace-pane-*` 并在 `finally` 删除。CI 仅运行离线 `check`/`hygiene`，自检需在本机 Windows 环境执行。

## 四个分类（全部可点击开合）

| 分类 id | 默认 | 内容与采集策略 |
| :--- | :--- | :--- |
| `doubao` 当前会话 · 实时观测 | 展开（基础快照） | 首卡：模型 + 状态 + **上下文用量双轨**（真值位「豆包上下文用量 / 本地不可读」+ 本地重建估算主数字带 `≈`；超窗显示 `≈ ≥W / W · 估算超窗` 并保留原始估算）→ 3 个 KPI（TTFT / 热缓存 / 最近计费轮消耗）→ 会话细节折叠（采样、模型链路对照、思考强度、模型配置、轨迹、估算起点前移（本地重建口径，非豆包真实压缩/截断））→ 上下文构成 → 吞吐与首字 → 额度消耗 → 热缓存守卫（参考 TTL 可调 + 自动保温） |
| `project` 工程与构建 | 收起（懒加载） | Git 分支/同步/改动、构建产物、活动构建/测试进程、自定义推送任务与最近动态；仅展开时采样；未配置 `repo` 时不读取任何仓库 |
| `models` 模型一览 | 收起（懒加载） | 豆包本地菜单实时解析（模型/对话模式/家族、思考档位与倍率）、来源、签名、TTL、刷新按钮、解析器自检；失败标 stale 并保留上次有效目录 |
| `core` 系统与硬件 | 关闭（置底） | CPU/内存/磁盘、NVIDIA GPU；仅展开后按需采样 |

## 关键口径（必须诚实说明）

- **上下文用量双轨**：豆包「上下文用量」真值来自消息 `ext.context_window_usage`，仅存在于聊天页前端内存，本地不可读；首卡固定显示真值位「本地不可读」，主数字是带 `≈` 的本地轨迹重建估算（经验口径），不是服务端数值。超窗显示 `≈ ≥W / W · 估算超窗`，保留 `rawUsedTokens/rawPct`，不做 100% 截平或伪截断计数；估算超过窗口后，仅当更新的用户轮到达才从该最近用户轮重新累计（UI 称「估算起点前移（本地重建口径，非豆包真实压缩/截断）」，折叠说明注明不代表豆包真实压缩/截断）。首卡统计行统一为「窗口内活跃轨迹 N 条 · 整会话共 M 条事件」，明确是轨迹事件而非消息条数；整会话可见内容累计仅用于构成分析，不等于当前上下文窗口用量。若当前选择 / 最近发送 / 最近计费模型不一致，首卡标「检测到模型路由/切换」并展示差异；三方齐全且一致时显示「当前选择、最近发送、最近计费一致」，缺少一方时显示「已核对项一致（缺少：…）」；上下文窗口仍按最近计费/发送模型目录窗口重算（实际模型未命中目录则窗口未知）。
- **思考强度 / 发送记录采样（前端日志） / 真实额度**：来自豆包前端日志实读；发送记录采样（前端日志）按当前会话取最近发送（无记录时按条件回退最近一次并标注），仅代表前端发送记录，不等同服务端实际推理模型；采样键与菜单标称不一致时如实标出；采样与当前选择、计费模型做归一化对照。首卡 KPI 为「最近计费轮消耗」（取本会话最近计费轮 `latestCharged`；其后免费/0 点最新轮仍单独标注）；额度尚未扫描到日志时显示「暂无额度日志」；额度本地估算显示「估算额度点（仅本地换算，非真实点数）」；消耗卡列「全部日志中最近一条（可能属于其它会话）」。真实余额「本地不可读（日志不含余额）」，以豆包「额度管理 / 常用-用量」为准。
- **热缓存与 TTFT**：默认参考 TTL 180s / 预警 45s 是本地经验值（非豆包官方缓存时长），状态使用模糊措辞，不显示精确倒计时；TTFT 为发送到首段回复的本地估算（按用户消息到首条助手消息间隔估算），均非豆包官方指标。
- **自动保温**：默认关闭；开启后以**无 shell 方式**执行单个本机可执行文件与参数（拒绝 `` | & ; > < $ ` `` 等 shell 元字符；15s 超时、带冷却/上限）。不是沙箱，只填信任的命令；商店/公开上架版建议不启用；设置 `TRACE_PANE_DISABLE_KEEP_WARM=1` 可硬性禁用。
- **模型目录**：纯 Node 只读解析豆包启动器 IndexedDB；签名 + TTL 保鲜，失败保留上次有效目录并标 stale，从未成功才退回内置基线。
- **隐私**：默认快照、`/api/health`、摘要与目录来源不输出本机用户名、Profile 目录、仓库绝对路径；按需工程栏进程命令行统一脱敏为 `…\文件名`。
- **本地缓存与偏好（不改变口径）**：Local Storage 与前端日志目录清单由 `fs.watch` 事件失效并在最坏 2 秒兜底重扫，文件内容按 `size:mtime` 与偏移增量读取；`index.html` raw/gzip 按 stat 缓存且修改后刷新即生效；浏览器偏好新键 `tracePane.prefs.v1`（只读兼容上一代键 `traceLens.prefs.v1` 与更早的 `doubaoMonitor.prefs.v6`）；豆包栏按卡 diff 渲染，仅替换变化的卡片。上下文真值仍是本地不可读，主数字仍是带 `≈` 的本地重建估算，不是服务端数值。

## HTTP 接口速查

- `GET /api/health`（`version: "0.1"`、PID、运行时长、`rssMB/heapUsedMB/gzip`；不返回路径）
- `GET /api/modules`、`GET /api/snapshot`（基础快照）、`GET /api/snapshot?modules=models|project|system`（按需组合）
- `POST /api/catalog/refresh`（body `{"force":true}`）
- `POST /api/push`（推送任务进度）
- `POST /api/cache/config`（热缓存参考 TTL、预警、自动保温）
- **写接口门禁**：仅回环 `Host`、同源 `Origin/Referer`、无跨站 `Sec-Fetch-Site`，必须带 `X-Trace-Pane: 1` 与 `Content-Type: application/json`；`OPTIONS` 405，无 CORS 头，请求体上限 64KB。

## 推送任务进度（示例）

```powershell
node "$mon\report.mjs" --task "场景烘焙" --progress 42 --stage "Stage 1b" --detail "光照探针 512px"
node "$mon\report.mjs" --task "场景烘焙" --progress 100 --status done
node "$mon\report.mjs" --clear
```

## 刷新右侧工作区标签

先读 `.skills\browser-operator\SKILL.md` 并用 `tool_search` 重取 `omni_device_use` schema，再绑定当前标签刷新服务实际地址（默认 `http://127.0.0.1:47831/`；若 `run\server.port` 记录了实际端口并健康则用该地址）；或直接用本机 headless Chromium 截图预览。不要将截图放进仓库。

## 更多说明

安装步骤、四个分类的完整说明、安全与隐私边界、数据口径与已知边界见技能目录下的 `README.md`；错误排查见其中「常见安装问题」。