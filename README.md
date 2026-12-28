# 本地会话观测台 · Trace Pane（V0.1）

简体中文 · [English](README.en.md)

独立第三方本地看板，适配豆包桌面端：零 npm 依赖的 Node 服务 + 单文件 HTML 看板，仅监听 `127.0.0.1`（默认端口 `47831`，可选有界自动顺延）。**V0.1 为当前唯一公开版本号；正式发布后的更新才递增版本号。**

- **仓库**：https://github.com/ZenHG/trace-pane（默认分支 `main`） · **Issues**：https://github.com/ZenHG/trace-pane/issues

> **非官方声明**：本项目为独立第三方开源工具，与字节跳动、豆包官方无关联，未获其授权、认可或赞助；“豆包”仅用于客观说明所兼容/读取的桌面端对象，不代表官方产品。产品名与仓库名保持中性，不使用豆包/Doubao 作为产品名、仓库名或 LOGO/图标，也不暗示官方关系。请勿将本项目称为“豆包官方监控”或“豆包监控”。

源码与文档保存在本仓库；运行期数据只写本目录 `state/`、`logs/`、`run/`（已排除在 Git 与发布包外），不访问外网、不写入其他项目仓库。

## 环境要求

- **Windows 10/11 + 豆包桌面端**：启动/停止脚本为 PowerShell，进程与硬件采样使用 Windows 原生接口（非 Windows 不可用）。
- **Node.js 18 及以上**：服务端零 npm 依赖，但需要 Node 运行时；`launch.ps1` 会自动探测 `PATH`、`ProgramFiles\nodejs`、`%LOCALAPPDATA%\Programs\nodejs`，也可用 `NODE_EXE` 指定 `node.exe`。缺失或版本过低时会给出中文提示。
- 无需 `npm install`；无头 Chromium/Edge 只在运行 `selftest.mjs` 时需要。

## 普通用户：3 步安装（推荐）

1. **下载技能包**：打开 [Releases](https://github.com/ZenHG/trace-pane/releases/latest) 下载 `trace-pane-skill-V0.1.zip`（也可以克隆仓库后执行 `npm run pack`，在 `dist\trace-pane\` 与 `dist\trace-pane-skill-V0.1.zip` 得到同样的包）。**不要只下载 `SKILL.md` 一个文件**——`launch.ps1`、`server.mjs`、`index.html` 等运行文件缺一不可。
2. **上传到豆包**：打开豆包 → 左侧「插件·技能·伙伴」→「技能」→ 右上角「+ 添加」→「上传技能」→ 把 ZIP 拖进去（或直接选择解压后的 `trace-pane` 文件夹）。ZIP 根目录直接是 `SKILL.md`，符合豆包“压缩包或文件夹需包含 `SKILL.md`，且开头有 YAML 格式的技能名称和描述”的要求。
3. **开始使用**：在任务输入框输入 `/` 或 `@`，搜索「本地会话观测台」或 `trace-pane` 选中（也可以直接说“打开本地会话观测台”）。技能被调用后会定位或启动本地服务，并把实际地址在右侧工作区标签打开；若提示缺少 Node.js，请先安装 [Node.js LTS](https://nodejs.org/) 再重试。

> 升级或重装：在豆包「技能 → 管理」中替换或删除旧技能后重新上传新 ZIP。技能包共 17 个文件（`SKILL.md`、`assets/icon.png` 与 15 个根目录文件），`metadata.icon` 为可选的 512×512 PNG 图标；不配置图标也能上传和使用。

## 启动、快速打开与自动启动

> 以下是**手动运行 / 开发者方式**；普通用户按上面 3 步上传技能即可，不需要自己敲命令。

```powershell
# 启动（默认端口 47831；自动探测 node，可用 NODE_EXE 覆盖）
powershell -NoProfile -ExecutionPolicy Bypass -File .\launch.ps1
# 可选：登录 Windows 后静默自启，并立即确保服务已启动
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autostart.ps1
# 停止 / 撤销自启
powershell -NoProfile -ExecutionPolicy Bypass -File .\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1
```

浏览器打开 `http://127.0.0.1:47831/`，或在豆包右侧工作区标签中直接查看。

### 端口选择与占用

- 默认端口为 `47831`，**默认不会自动顺延**。若端口已被其他程序占用，`server.mjs` 会输出 `[monitor] port 47831 already in use (set config.json portAutoIncrement=true or TRACE_PANE_PORT to use another port)` 并退出 2；`launch.ps1` 健康检查超时后返回失败，并打印 `logs\server.err.log` 尾部便于排查。
- **可选有界自动顺延**：把 `config.json` 的 `portAutoIncrement` 设为 `true`（或临时设置环境变量 `TRACE_PANE_PORT_AUTO=1`），`server.mjs` 会从配置端口起依次尝试后续端口，最多顺延 `portAutoIncrementMax` 个（默认 `20`，上限 100 且不超过 65535）。成功监听后把实际 `port / basePort / pid / url` 写入 `run\server.port`；`launch.ps1` 输出 `MONITOR_STARTED http://127.0.0.1:<实际端口> pid=<pid>`，`report.mjs` 与已有实例检测自动读取该文件。
- 若目标端口或 `run\server.port` 记录的端口已是运行中的本地会话观测台（`/api/health` 的 `service === "trace-pane"` 且 `ok === true`），`launch.ps1` 输出 `MONITOR_ALREADY_RUNNING http://127.0.0.1:<port>` 并退出 0；直接运行 `server.mjs` 也会检测到已有实例并退出 0，不会重复启动共享 `state/` 的第二实例。其他服务即使返回 `ok: true` 也不会被误认成本工具。
- 需要手动换端口时，在启动前修改 `config.json` 的 `port`，或设置环境变量 `TRACE_PANE_PORT=<新端口>`（环境变量优先于 config）。`launch.ps1`、`server.mjs`、`report.mjs` 与页面同源请求共用实际端口；Host/Origin 写入门禁也绑定实际端口。**发生自动顺延时，原来指向 `47831` 的标签页/书签不会自动跳转，请用 `launch.ps1` 输出或 `run\server.port` 中的实际地址打开看板。**
- 本工具只绑定 `127.0.0.1` 回环地址，不监听局域网或公网；切换端口不会改变“仅本机可访问”的边界。`stop.ps1` 会清理 `run\server.pid` 与 `run\server.port`。

**不用每次发指令打开看板**：

1. 首次运行 `launch.ps1`；需要长期免启动命令时运行一次 `install-autostart.ps1`，之后登录即后台可用（仅当前用户启动文件夹快捷方式，`uninstall-autostart.ps1` 可撤销）。
2. 服务常驻后，豆包右侧工作区标签页点击 `+` 输入 `http://127.0.0.1:47831/` 打开；豆包右侧标签页按会话保留，切换任务会自动恢复。
3. 更顺手的固定入口：先在豆包「插件·技能·伙伴 → 技能 → + 添加 → 上传技能」安装完整技能包，再在「工作台 → 创建/自定义工作台」把已安装的「本地会话观测台」技能加入并保存为个人工作台，之后从工作台列表一键进入（只上传 `SKILL.md` 一个文件不会带上 `launch.ps1` 等运行文件）。
4. 把 `npm run pack` 生成的 `dist\trace-pane\`（或 `dist\trace-pane-skill-V0.1.zip`，或 Releases 附件）上传为豆包自定义技能后，技能会引导 Agent 在需要时自动定位/启动服务并打开右侧标签，无需用户手输启动指令（发布目录只含 17 个技能交付文件，不包含仓库治理文档）。

`report.mjs` 可推送构建/测试进度：

```powershell
node report.mjs --task "build" --progress 45 --stage "tsc" --detail "编译中" --status running
node report.mjs --clear
```

> 未配置监测仓库时，「工程与构建」栏的 Git 区显示「未配置监测仓库」，不读取任何仓库。需要时通过环境变量 `TRACE_PANE_REPO` 或 `config.json` 的 `repo` 显式指定（默认 `config.json` 中 `repo` 为空）。

## 分类结构（按页面顺序）

| 分类 | 默认 | 采集方式 | 内容 |
| :--- | :--- | :--- | :--- |
| **当前会话 · 实时观测** | 展开 | 常驻轻量只读 | 当前会话首卡：模型 + 状态 + **当前上下文用量双轨**（真值位「豆包上下文用量 / 本地不可读」+ 本地重建估算主数字带 `≈`，如 `≈ 11.4K / 300.0K · 3.8%`；超窗显示 `≈ ≥300.0K / 300.0K · 估算超窗` + 斜纹进度条 + 70%/85% 阈值刻度）→ 3 个 KPI（首字延迟 TTFT / 热缓存状态 / 最近计费轮消耗）→ 会话细节折叠（模型键、发送记录采样（前端日志）、模型链路对照、思考强度实读、模型配置、轨迹、本地重建估算起点前移口径）→ 上下文构成 → 吞吐与首字 → 额度消耗（前端日志实读）→ 热缓存守卫（参考 TTL/预警可调 + 自动保温） |
| **工程与构建** | 关闭 | 展开才采集 `project` | Git 状态、推送任务、活动构建进程、最近动态 |
| **模型一览** | 关闭 | 展开才读取 `models` | 豆包本地菜单实时解析（近期实测 20 个模型 / 2 个对话模式 / 8 个家族，随豆包菜单更新而变化），含思考档位 level 映射与价格倍率；来源签名 + TTL（默认 300s）保鲜、手动「↻ 刷新目录」、失败标 stale 并保留上次有效目录；发送记录采样（前端日志）对照框 |
| **系统与硬件** | 关闭 | 展开才采集 `system` | CPU / 内存 / 磁盘 / GPU（页面最底部） |

- **所有大栏都可点击标题开合**；收起即清空已渲染内容并停止该栏的按需采集，展开状态记在浏览器 `tracePane.prefs.v1`（兼容只读上一代键 `traceLens.prefs.v1` 与更早的 `doubaoMonitor.prefs.v6`，保存只写新键、不删除旧键）。
- 「⚙ 分类设置」支持显示/展开开关与恢复默认；豆包首栏收起后摘要胶囊只保留 模型 / 上下文（`≈X%`、`估算超窗` 或 `窗口未知`）/ 热缓存参考状态（不再放思考强度、倍率与精确倒计时）。
- 首卡已降噪：思考强度仍实读，但只出现在首卡的「会话细节」折叠与模型卡里，不再占 KPI；首卡模型名后直接显示当前模型的实读采样版本（如 `DeepSeek V4.1 Flash 1017`，仅在最近发送采样键就是当前所选模型时附加），去掉不一致告警徽标，折叠详情与模型卡仍保留标称/采样对照。

## 采样频率与资源占用

**刷新频率可选 / 自由填写**：点击右上角胶囊（默认 `实时 · 1s`）打开面板，内置 5 个预设（`1s 实时` / `2s` / `5s 省资源` / `10s` / `30s 极省`）与自定义输入（0.5–3600 秒，越界拒绝并提示），偏好写入 `localStorage` 的 `rateMs`（同一新键 `tracePane.prefs.v1`；上一代键 `traceLens.prefs.v1` 与更早的 `doubaoMonitor.prefs.v6` 仅作只读兜底）。胶囊随档位显示 `实时 · 1s` / `轮询 · 3s` / `省资源 · 10s`，面板内实时显示「上次快照大小 · 往返 ms · 约 KB/分（本机回环）」。

- **后台自动暂停**：标签页隐藏（切到别的标签 / 最小化）时停止定时器并显示 `后台暂停`，切回后立即补一次刷新并恢复原频率；一次只允许一个在途请求（`setTimeout` 串行 + `AbortController` 8 秒超时），不会重叠堆积请求。
- **服务端减负（不改变采集/计算/口径语义）**：
  - 模型选择读取：Local Storage 目录清单（`readdir` + 每文件 `stat`）改为 **`fs.watch` 事件失效 + 2 秒 TTL 兜底**，活跃轮询且文件未变时不再每个请求扫描目录；单文件内容仍按 `size:mtime` 缓存，未变文件不重读（此前签名变化时会重读整个 7.35MB 目录）。切换模型由 watch 事件立即使缓存失效，隔离夹具实测下次 250ms 轮询即命中（约 0.28s）。
  - 前端日志尾部扫描：一次 `/api/snapshot` 只扫描一次（usage / realSample / effort 共享结果）；`listFrontendLogFiles` 目录清单同样改为 `fs.watch` 事件失效 + 2 秒兜底，未变化时不再每请求 `readdir/stat`；追加或滚动事件触发后按偏移只读新增字节（隔离夹具实测追加感知约 0.23s）。若 watcher 不可用或漏事件，最坏退化到 2 秒内重扫，不会永久读旧清单。
  - 模型目录索引：模型/模式按 `key` 建 `Map` 索引，快照内的多次目录命中查询由线性查找改为 O(1)；目录内容与签名/TTL 保鲜逻辑不变。
  - 轨迹发现：目录树遍历结果缓存，只在 `.sessions` 根目录 mtime 变化（新增/移除会话）或每 15 秒兜底全量重扫；**当前跟踪轨迹文件每次 500ms 轮询都会 `stat` 一次**（只 stat 已知路径，不重读大文件），追加事件约 0.5 秒内被服务端发现；6 秒粘滞窗口避免并发会话之间来回切换，5 秒内相同事件去重。实测当前主机约 17 个轨迹文件，单次轮询的 `stat` 成本约 0.1ms 量级，暂不为它引入递归 watch。
  - 状态持久化：防抖 600ms → 1200ms，内容未变跳过写盘（空闲时不反复写 `state/session-metrics.json`）。
  - 静态页面缓存：`index.html` 的原始 Buffer 与 gzip 结果按 `stat(mtimeMs,size)` 键控缓存，页面未变时只需一次 `stat`（不再每请求读 120KB + 压缩）；编辑 `index.html` 后下一次刷新仍立即生效，无需重启。
  - 传输：`/api/snapshot`、`/` 等 ≥1KB 的响应在客户端支持时启用 gzip（level 4）。实测快照约 14–19KB → gzip 约 5.8–7KB，首页约 120KB → 约 34KB；`Accept-Encoding: identity` 时仍返回明文。快照 JSON 每次内容变化，仍逐请求同步压缩（实测约 0.25ms/次；level 1 只快约 0.05ms 但体积大约 6%，故保留 level 4）。
  - 前端渲染：豆包栏改为**按卡 diff**（首卡 hero / 上下文构成 / 吞吐与首字 / 额度消耗 / 热缓存守卫各自比较 HTML，仅替换变化的卡，未变化卡保留原 DOM 节点）；分类摘要、页脚与页头文本同值不重写。输入焦点保护收窄为文本类 `input` / `textarea` / `select` / `contenteditable`，复选框点击后不再冻结整栏刷新。
  - `/api/health` 自报 `rssMB` / `heapUsedMB` / `gzip`。
  - **本轮实测（临时隔离副本，同机 keep-alive 回环，连续 120–200 次请求中位数；仅用于前后对比，不是生产服务长期统计）**：`/api/snapshot` identity **2.89ms → 0.59ms**、gzip **2.95ms → 0.76ms**，`/` gzip **2.42ms → 0.64ms**；200 次快照 + 30 次首页的 CPU profile 非空闲采样约 **947ms → 484ms**，主要节省来自去掉每请求 `readdir/stat` 与首页读取/压缩。`/api/health` 保持约 0.35ms 基线。
- **本机实测（Windows 本机，右侧 1s 轮询标签在线、未展开懒加载栏，连续两个 20 秒窗口）**：CPU 约 0.20s / 20s ≈ **1.0% 单核**；Working Set **约 71–72MB**，Private Memory 约 44MB，句柄 265；单次 `/api/snapshot` 客户端往返中位数约 5.4ms（同机 `/api/health` 中位数 0.3ms，差值主要是快照组装与传输），不同时刻实测波动约 5–25ms。以上为主机实测值，随活动量（对话生成中 / 展开硬件栏）会上升。
- **磁盘与临时文件**：运行期缓存位于 `state\`，最多 5 个 JSON（`session-metrics` / `catalog-state` / `usage-log-cache` / `cache-watch-state` / `cache-watch`，按需生成，实测约 15–75KB），原地覆盖、不随运行时长累积；`state\`、`logs\`、`run\` 已列入 `.gitignore` 与发布排除清单，不进入发布包。`selftest.mjs` 的隔离服务目录、截图与浏览器用户目录统一放入系统临时目录 `trace-pane-selftest-*` / `trace-pane-ui-*`，结束在 `finally` 中删除；自检后复查 `%TEMP%\trace-pane*` 为 0。
- **取舍与边界**：服务端感知轨迹追加最多约 0.5 秒，前端按当前刷新频率（默认 1s）呈现；模型选择/前端日志目录依赖 `fs.watch` 事件失效，事件不可用或丢失时最慢 2 秒兜底重扫（`fs.watch` 行为随操作系统/文件系统而异，失败自动回退轮询）；新建会话因 `.sessions` 根目录 mtime 变化会立即被发现，嵌套目录内新增文件最慢 15 秒兜底；gzip 仅省传输字节；硬件栏、工程栏、模型目录仍默认不采集，展开才按需读取；热缓存状态每秒直接从轨迹状态推导，不再重建整份豆包快照；浏览器端按卡 diff 只避免未变化卡片的 DOM 重建，首卡与热缓存卡含相对时间字段，活动或空闲计时变化时仍会按秒更新。

## 上下文用量双轨与「用量」来源

- **豆包 UI 真值来自哪里**：豆包前端资源里「上下文用量」按钮读取的是消息扩展字段 `ext.context_window_usage`（结构 `{valid, parts:{system_prompt,messages,skills,tools}, used, fromLastMessage}`；优先取最近一条带 `reply_id` 消息的该字段，否则回退前序用户轮），并据此显示 `used/total` 与分类占比。该字段由服务端随消息下发，至多随每轮回复更新；具体刷新时刻本地无从验证。
- **为什么本机读不到**：实测当前会话 `trajectory.jsonl` 的全部记录只有 `role/content/tool_calls/tool_call_id/image_link_list`，无任何 token/usage 元数据；对当前豆包 Profile 目录（自动探测，可用 `DOUBAO_PROFILE_DIR` 覆盖；UTF-8 与 UTF-16LE，含 `chrome_doubao-chat_0` IndexedDB、Local Storage、WebStorage、Session Storage、shell DB）以及 `saman_frontend_*.log` / `saman_*.log` 全量检索 `context_window_usage` / `used_token` / `total_token` / `usage_percent` 均无真实数值（日志只有 feature flag 与 `usage_percent` 资源压力扫描）。结论：豆包「上下文用量」数值只存在于聊天页前端内存，不落盘、不写日志，本地看板无法实读，只能保留明确标注的轨迹重建估算。
- **双轨展示**：`/api/snapshot` 的 `context` 常驻 `truth` 真值槽（当前 `available:false, source:'doubao-message-ext', field:'ext.context_window_usage', usedTokens:null, reason:'仅存在于聊天页前端内存，不落盘也不写日志，本地不可读…'`）；首卡固定显示「豆包上下文用量 / 本地不可读」（不再用易被误解为缓存过期可恢复的「未缓存」），主数字为本地重建估算并带 `≈`（如 `≈ 11.4K / 300.0K · 3.8%`）。未来真值可用时（`truth.available:true`）自动切为无 `≈` 主数字、本地估算降为「参考，经验口径」次级行（已通过 CDP 网络边界合成快照实测）。
- **诚实超窗，不再截平/伪造截断**：本地重建不丢弃事件、不计 `truncations` / `resets` / `compacted` 等伪计数。当单轮重建原始值 `rawUsedTokens` 超过当前模型窗口时，`usedTokens` 封顶窗口、`pct=1`、`state='over'`、`overWindow:true`，首卡主数字显示 `≈ ≥300.0K / 300.0K · 估算超窗`（不写 `100.0%`，保留完整估算 `rawUsedTokens` / `rawPct`，提示原始约 X / 约 Y% 窗口）；只有之后出现新的用户轮且仍超窗，才把本地重建估算起点前移到最近用户轮并 `boundaryResets+1`（折叠细节注明「本地重建口径，非豆包真实压缩/截断」）。模型窗口切换时全量重放；切换新会话清零重建；未命中模型标「窗口未知」且不给百分比。
- **统计行高亮**：首卡底部只保留「窗口内活跃轨迹 N 条 · 整会话共 M 条事件」两个 `<b class="stat-n">` 高亮数字（青色等宽 + 淡青底色描边），尾注「口径：本地轨迹重建估算，非服务端数值（经验口径；豆包真值仅在聊天页前端内存、本地不可读）」；估算起点前移/最近前移/当前估算起点作为次级细节收在「会话细节」折叠里。
- **额度余额本地不可读（日志不含余额）**：`commerce_subscription_db`、`discount_infos_db`、`discounts_db` 只有空的 `LOCK/LOG` 文件；日志里 `/alice/commerce/marketing/card/balance/` 与 `/alice/commerce/sale/subscription/quota/summary/` 只有超时/请求记录，没有响应值落盘；前端日志另有 694 条 `sidebar_plugin_points_notification`（`ui_points_snapshot`）事件，但其中的 `points` 都是空数组 `[]`，没有余额数值。界面继续标「真实余额 · 本地不可读（日志不含余额）」并提示以豆包「额度管理 / 常用-用量」为准；每轮真实消耗仍来自前端日志 `commerce_usage_data_v1` 实读。
- **热缓存参考 TTL 可调 + 模糊状态**：默认参考 TTL 180s / 预警 45s 只是本地经验值（非豆包官方缓存时长，豆包实际缓存时长非固定且本地不可验证），可在热缓存卡直接输入或点预设（60/15、120/30、180/45、300/75）保存到 `POST /api/cache/config`（TTL 夹取 15–3600s、预警 5–ttl）；状态改为模糊措辞「热 / 温 / 可能将冷 / 可能已冷 / 模型活跃中 / 工具执行中 / 等待首字」，不再显示精确倒计时，进度条下注明「参考余量比例（按参考 TTL 推算）/ 参考预警提前 Xs」与「参考 TTL 为本地经验值（非豆包官方缓存时长）」，`cacheWatch.ttlSource='config-experience'`。

## 数据口径（哪些实读、哪些估算、哪些未知）

| 指标 | 来源 | 口径与边界 |
| :--- | :--- | :--- |
| 当前模型 | 豆包 Local Storage `mode_select_value` | 本机实读；按文件 `size:mtime` 增量缓存，签名不变不再重读任一 LevelDB 文件，仅变更文件重新扫描；未收录键标“未命中目录”，不伪造名称/倍率 |
| **当前上下文用量** | 双轨：真值槽 `ext.context_window_usage`（本地不可读）+ 当前会话 `trajectory.jsonl` 本地重建估算 | **双轨标注**：首卡固定显示「豆包上下文用量 / 本地不可读」（豆包真值来自消息 `ext.context_window_usage`，只存在于前端内存、不落盘不写日志，本地无法读取）；主数字为**本地重建估算（经验口径）**，带 `≈`，界脚与 `context.note` 明示非服务端数值。逐条累加窗口内事件（不丢事件）；单轮重建原始值 `rawUsedTokens > 窗口 W` 时 `usedTokens` 封顶 W、`state='over'`、`overWindow=true`，主数字显示 `≈ ≥W / W · 估算超窗`（保留 `rawUsedTokens` / `rawPct`，不写 100% 截平）；仅当出现更新的用户轮且仍超窗，才将本地重建估算起点前移到该用户轮并计 `boundaryResets`（本地重建口径，非豆包真实压缩/截断）。分母优先取当前模型目录窗口（当前 300k）；若模型链路检测到路由/切换且实际模型可命目录，则按最近计费/发送模型窗口重算并标 `windowSource`；实际模型未命中目录时标「窗口未知」且不给百分比（不误用当前选择窗口）；窗口切换全量重放；新会话清零。极端超长会话只保留最近事件用于内存控量（最多 40000 条，超出淘汰最早 10000 条），此时窗口事件数可能偏低（`context.note` 已注明）。阈值 70% 提醒 / 85% 偏高。**不是服务端数值** |
| 思考强度 | 豆包前端日志 `sdk_storage\log\saman_frontend_*.log` 发送事件 | 取当前会话最近一次**完整**发送（`before_message_sending` / `message_send`，同时带 `reasoning_effort` 与 `model_item_key`）的 `reasoning_effort`，用模型目录 `effortLevels` 映射名称；残缺精简事件（如只有 model_item_key、无 reasoning_effort）会被忽略，不覆盖上一条完整记录。当前实测 level 7 = **最高**（菜单默认 level 5 = 高）。当前会话无带会话 ID 的发送记录时回退最近一次发送并注明；切换模型后标“待下次发送确认” |
| **发送记录采样（前端日志）** | 同上日志的 `model_item_key` / `model_name` | **按当前会话取最近发送**（无当前会话记录时按条件回退最近一次并标记 `fallbackToLatest`）；当前实测最近发送 `person-deepseek-v4-1-flash-261017`（日期后缀 **1017**），而菜单标签写「1214 更新 0.01x」→ `mismatch:true`，首卡、模型卡与进度摘要都显式标出「声明 1214 ≠ 实际 1017」。仅当采样键就是当前所选目录条目时才对照标称版本，否则标「暂无法对照标称版本」。同时对比「当前选中（Local Storage）/ 最近发送（前端日志）/ 最近计费（`commerce_model_data_v1`）」三方，键名做归一化匹配（去 `person-`、日期后缀与标点）；不一致时首卡显示「检测到模型路由/切换」并在会话细节列出差异与窗口来源；实际模型能命中目录且窗口不同则按实际模型窗口重算上下文估算 |
| **真实额度消耗** | 同上日志 `agent_runtime_chat_cmd_delivery` 事件内 `commerce_usage_data_v1` | **实读**。同一 `message_id` 的多次进度更新按最新值合并去重（忽略更早 `receivedAtMs` 的乱序旧值）；按 `conv_id` 归属会话；按类型拆分（活动赠送 / 体验套餐 / 每日免费创作额度 / 已减免 / 付费额度 / 其他）。**「最近计费轮消耗」取本会话最近一条计费轮**（`current.latestCharged`，>0 点；与豆包前端「本轮消耗…」口径一致）；若其后又有免费/已减免消息（`current.latest`，0 点），在首卡小字、消耗卡与摘要里单独标注「其后最新一条为免费/减免 0 点」，不会把主数字冲成 0。面板展示：最近计费轮消耗、本会话累计（点 · 计费/免费轮数 · 分类型）、全部日志中最近一条（可能属于其它会话）（跨会话时标 outsideCurrent）、日志覆盖（文件 / 消息数 / 事件数 / 已扫描字节 / 本机文件数是否全部覆盖）。数值随当前跟踪的豆包会话日志实时变化：若当前跟踪会话尚无计费/免费事件，`current` 显示 0 且不伪造；隔离夹具自检覆盖了同消息多次进度更新合并、多套餐拆分、最新 0 点已减免轮之后 `latestCharged` 仍取最近计费轮等边界。**真实余额本地不可读（日志不含余额）**：日志不含余额字段，本机 commerce 相关缓存库为空、余额接口只有超时/请求日志，界面明确显示「真实余额 · 本地不可读（日志不含余额）」，请以豆包「额度管理 / 常用-用量」为准 |
| 额度本地估算（辅助） | 模型菜单倍率 × 整会话可见内容估算 tokens | 折叠在消耗卡底部，标「非账单口径，不与真实消耗混用或相加」；例如 0.01x × ~194K ≈ 1942 估算额度点（仅本地换算，非真实点数）（随当前会话内容变化） |
| 上下文构成 | 当前会话 `trajectory.jsonl` 本地估算 | 工具结果 / 工具调用 / 助手回复 / 用户输入 / 图片附件 5 类，含“占比最高”与按工具细分（前 12 项）。**整会话可见内容累计**（当前会话实测约 19 万 tokens），`totalTokens` 是整会话可见内容累计，仅用于构成分析，不等于当前上下文窗口用量，窗口用量看首卡 |
| token/s 与 TTFT | 轨迹事件时间戳 | 相邻助手事件估算可见输出速率；TTFT 为发送到首段回复的本地估算（按用户消息到首条助手消息间隔估算），仅新事件到达时采样 |
| 热缓存 | 轨迹最近活动时间 + 可调参考 TTL | 持续检测 + 可选自动保温命令（默认关）；默认参考 180s / 预警 45s，可在 UI 输入或选预设并经 `POST /api/cache/config` 保存（TTL 夹取 15–3600s、预警 5–ttl，`ttlSource='config-experience'`）；状态为模糊措辞「热 / 温 / 可能将冷 / 可能已冷 / 模型活跃中 / 工具执行中 / 等待首字」，**参考 TTL 为本地经验值并非豆包官方缓存时长**，不显示精确倒计时；支持 `{project}` / `{remaining}` 占位符、冷却时间与每会话上限；未配置命令只告警 |
| Git / 构建进程 / 任务 | 本机 git / 进程探测 / `report.mjs` | 仅展开「工程与构建」时采集 |
| CPU / GPU / 内存 / 磁盘 | 本机系统采样 / nvidia-smi | 仅展开「系统与硬件」时采集；默认关闭且不读 |

## 模型目录与保鲜（live 解析 + 签名 + TTL + 失败降级）

- **来源**：纯 Node 只读解析豆包启动器 `IndexedDB\chrome_doubao-launcher_0.indexeddb.leveldb` 的 LevelDB `.ldb` / `.log`（Snappy 解压 + V8 `deserialize` 解码 IndexedDB 记录），取出 `menu_item_list`。不启动外部进程、不写豆包数据库；Profile 目录自动探测（`DOUBAO_PROFILE_DIR` 可覆盖），`catalog.sourceDir` / `DOUBAO_LAUNCHER_IDB_DIR` 可指向副本，`fixtureFile` / `DOUBAO_CATALOG_FIXTURE` 可指向 raw menu JSON 夹具（测试/自检用）。接口与状态中的 `sourceDetail` 只显示相对来源标识（如 `IndexedDB\chrome_doubao-launcher_0.indexeddb.leveldb`），不暴露本机绝对路径。
- **保鲜策略**：以来源文件签名（文件名 + 大小 + mtime）+ TTL（`config.json` → `catalog.refreshTtlSec`，默认 300s，`autoRefresh:true`）为门槛：
  - 基础快照只做非阻塞的签名/TTL 检查，不读目录大文件；
  - 展开模型栏（`?modules=models`）时若已过 TTL 且签名变化才重读重建，签名未变直接复用；
  - 手动「↻ 刷新目录」按钮 → `POST /api/catalog/refresh`，无 `force` 时签名未变即复用（`reused:true`），`{force:true}` 强制重解析。
- **解析器自检与降级**：读取时统计「数据文件数 / 可读与解析失败 / 去重记录 / 候选 / 已解码 / 结构不符」，菜单结构校验要求 `modeSelectData.modeSelectConfig.menu_item_list` 存在、能解析出模型、且模型不是全部缺窗口与思考档位；成功时给出 `meta.parseNote`（如「结构校验通过：menu_item_list 22 项 → 20 模型 / 2 模式」）并随状态持久化，UI 显示为「解析器自检：…」；失败时 `error` 带扫描统计与「可能豆包更新了模型菜单的存储格式或字段结构，需要更新解析器」提示，界面 stale 区块同时给出排查指引（未找到 / 未解码 / 结构不符 → 更新解析器后再点「↻ 刷新目录」）。
- **失败降级**：解析失败时保留上次有效目录，`stale:true` + `staleReason/lastError`，UI 显示「stale · 保留上次有效目录」并展示原因；从未成功过才退回打包的 `models.json` 基线。不伪造刷新时间与实时性。目录状态带解析器版本号（`CATALOG_PARSER_VERSION`），解析/校验逻辑升级后旧缓存会自动重解析一次以拿到新的自检信息。
- **界面展示**：来源标签（实时解析 · live / stale / 内置基线 / 夹具测试源）、来源、最近刷新时间、用时 ms、刷新次数、TTL、来源签名、数据文件路径、下次检查时间；模型卡里的「发送记录采样（前端日志）」框对照菜单标签与最近发送键。
- 当前 live（2026-12-29 重启后实测）：20 个模型（豆包 4 / DeepSeek 2 / Kimi 3 / Qwen 3 / GLM 3 / MiniMax 2 / MiMo 2 / Step 1）+ 2 个对话模式（快速 key `0` / 专家 key `3`），`parseNote` 为「结构校验通过：menu_item_list 22 项 → 20 模型 / 2 模式」，单次解析约 20–40ms（本次 33ms）；打包基线 `models.json` 为 21 个模型（上一版快照，仅在从未成功解析时兜底）。

## 本地接口

| 接口 | 说明 |
| :--- | :--- |
| `GET /api/health` | 版本（0.1）、PID、运行时长、进程自报 `rssMB / heapUsedMB`、`gzip: true`（不返回仓库路径） |
| `GET /api/modules` | 分类清单、按需模块列表 |
| `GET /api/snapshot` | 默认快照：`tasks` / `doubao`（含 `model` / `effort` / `realSample` / `context` / `usage` / `quota` / `composition` / `cacheWatch` 等）/ `cacheWatch` / `events`；`server` 仅含 `port / repoConfigured / pid / version / startedAt / uptimeSec / config / categories / optionalModules`，不含 `repo`；`context` 含 `truth` 真值槽（当前 `available:false, field:'ext.context_window_usage'`）、`state`（`ok/warn/high/over/waiting/unknown-window`）、`overWindow`、`rawUsedTokens`/`rawPct`、`boundaryResets` 等，已移除 `capped/resets/truncations/compacted`；`cacheWatch` 含 `label/ttlSec/warnBeforeSec/ttlSource/note`；响应 ≥1KB 且客户端支持时 gzip |
| `GET /api/snapshot?modules=models` | 追加模型目录（含 `meta.freshness`、`realSample`）；`project` 追加 Git/进程（未配置 `repo` 时不执行 git）；`system` 追加 CPU/GPU；可逗号组合 |
| `POST /api/catalog/refresh` | 手动刷新模型目录；需写入门禁头；body `{"force":true}` 强制重解析（`{}` 为签名未变复用）；返回 `ok/changed/reused/freshness/models/doubao`，失败时 `ok:false, stale:true, error` 且保留上次有效目录 |
| `GET /api/handoff` | Markdown 进度摘要（含上下文双轨说明/估算超窗、最近计费轮/本会话真实消耗、发送记录采样（前端日志）不一致、真实余额本地不可读（日志不含余额）、额度估算辅助、目录 freshness、思考强度、构成、TTFT、热缓存参考状态、Git；不输出本机绝对路径） |
| `POST /api/push` | `report.mjs` 写入/更新推送任务（写入门禁：`X-Trace-Pane: 1` + `Content-Type: application/json`） |
| `POST /api/cache/config` | 更新热缓存参考 TTL（`ttlSec` 15–3600）、提前预警（`warnBeforeSec` 5–`ttlSec`）、自动保温开关、命令与冷却约束（服务端夹取；命令清理 CR/LF/NUL 并限长 2000；非法 JSON 返回 400） |

### 写接口调用示例（自定义脚本）

`report.mjs` 已内置写入门禁头；直接调用接口时需带上 `X-Trace-Pane: 1` 与 `Content-Type: application/json`：

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:47831/api/push `
  -Headers @{ 'X-Trace-Pane' = '1' } -ContentType 'application/json' `
  -Body '{"task":"demo","progress":10,"stage":"init","status":"running"}'
```

## 安全与隐私（V0.1）

- **仅回环监听**：服务只绑定 `127.0.0.1`（默认端口 47831，可选手动切换或有界顺延）；所有请求校验 `Host` 必须为 `127.0.0.1:<实际端口>` 或 `localhost:<实际端口>`（防 DNS 重绑定）。
- **同源写入门禁**：`POST` 接口要求 `Origin/Referer`（若存在）为本机同源、`Sec-Fetch-Site` 若存在必须为 `same-origin/none`、自定义头 `X-Trace-Pane: 1`、`Content-Type: application/json`；不返回任何 CORS 允许头，`OPTIONS` 预检直接 405。跨站网页无法用简单请求/表单/预检触发写操作或读取响应。
- **输入与响应边界**：请求体上限 64KB（超限 413）、非法/空 JSON 或非对象 400、错误 Content-Type 415、未知路由 404；静态路由只提供 `/` 与 `/index.html`，不提供目录映射或状态/日志文件。所有响应带 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Frame-Options: SAMEORIGIN`、`Cross-Origin-Resource-Policy: same-origin` 与 CSP（`default-src 'self'`，允许同页内联脚本/样式）。
- **隐私**：`/api/health`、`/api/snapshot`、模型目录 `sourceDetail`、启动日志与 footer 不输出本机用户名、Profile 目录、仓库路径或内网地址；默认 `config.json` 的 `repo` 为空，未配置时不读取/探测任何仓库。按需采集的工程栏进程列表中，`command` 与 `short` 的本机绝对路径（反斜杠、正斜杠盘符与 POSIX 主目录）统一脱敏为 `…\文件名`，仅保留脚本名用于识别任务；已配置 `repo` 时 API 的 `git.repo` 也只回传目录名而不回传绝对路径。`state/` 与 `logs/` 属运行期数据（其中 `state/session-metrics.json` 含本机轨迹路径引用），不含在发布包与 Git 中。
- **按需上报的主机信息**：仅展开「系统与硬件」时，服务端才读取并返回主机名、CPU 型号、平台、CPU/内存/磁盘/GPU 数值；这些信息不会进入默认快照、不会写入日志，也不会外发到本机以外。
- **CSP 现状**：页面为单文件内联脚本与样式，CSP 保留 `script-src 'self' 'unsafe-inline'` / `style-src 'self' 'unsafe-inline'`；因此 XSS 防线以 `esc()` 转义与 `textContent` 渲染为主（自检对任务、事件、模型、豆包、热缓存、Git、进程等字段做了合成注入实测），CSP 作为纵深防御限制外部脚本与跨源连接。后续版本可再收敛为 nonce/hash。
- **自动保温命令的执行边界**：开启自动保温并保存命令后，服务会在触发「可能将冷 / 可能已冷」时**以无 shell 方式执行单个本机可执行文件与参数**（支持 `{project}` / `{remaining}`，超时 15s，带冷却与每会话上限）；拒绝 `| & ; > < $ \`` 等 shell 元字符，不支持管道/链式语法。这是用户显式授权的本机命令能力，不是沙箱：请只填写你信任的命令，不要粘贴来自网页/聊天/不可信来源的命令；公开仓库场景建议保持关闭，或设置 `TRACE_PANE_DISABLE_KEEP_WARM=1` 硬性禁用（此时 UI 与 API 均不能再启用）。默认关闭，清空命令或关闭开关即停用。
- **状态文件**：`state/` 仅本机使用、原地覆盖不累积（最多 5 个 JSON）；发布/提交前由 `.gitignore` 与 `RELEASE_MANIFEST.md` 排除。

## 发布与开源卫生

- **许可证**：MIT（见 `LICENSE`）；版权主体为中性集体署名 `trace-pane contributors`，不主张独占。`LICENSING.md` 说明单许可证范围、零第三方运行时依赖与商标边界；`THIRD_PARTY_NOTICES.md` 说明第三方权利声明与署名/移除渠道。
- **安全策略**：见 `SECURITY.md`：漏洞请通过 https://github.com/ZenHG/trace-pane/security/advisories/new 私有报告，不要在公开 Issue 中披露可直接利用的细节；支持版本为 V0.1 及 `main` 分支。
- **贡献指南**：见 `CONTRIBUTING.md`：零 npm 依赖、仅回环监听、不改采集/计算口径、改文案或接口需同步 README（中英文）/SKILL/CHANGELOG/selftest，并运行 `npm run check`、`npm run hygiene`、`node selftest.mjs`。
- **双语文档**：`README.md`（简体中文）与 `README.en.md`（English）顶部互相链接；英文版覆盖启动、端口占用、分类、口径、接口、安全、开源卫生、自检与环境变量。
- **商标与命名边界**：产品名与仓库名保持中性，不使用“豆包/Doubao”作为产品名、仓库名、LOGO 或图标；界面分类标题使用「当前会话 · 实时观测」，页脚显示非官方声明，“豆包”只出现在兼容对象与数据来源说明中。若未来进入豆包商店/插件审核，需企业账号与隐私政策 URL；自动保温的本机命令执行能力不建议进入商店版（当前开源本地版默认关闭、禁用 shell 语法并有环境变量硬开关）。
- **版本记录**：见 `CHANGELOG.md`（当前公开版 V0.1；正式发布后的更新再递增版本号）。
- **发布包清单**：见 `RELEASE_MANIFEST.md`（自包含技能 ZIP 保持 17 个交付文件：`SKILL.md`、`assets/icon.png`、源码/脚本/自动启动脚本/文档/许可证；排除 `state/`、`logs/`、`run/`、`dist/`、临时/截图/备份/私有配置）。仓库治理文件（`README.en.md`、`SECURITY.md`、`LICENSING.md`、`THIRD_PARTY_NOTICES.md`、`CONTRIBUTING.md`、`package.json`、`hygiene.mjs`、`pack.mjs`、`.gitattributes`、`.github/workflows/ci.yml`、`.github/ISSUE_TEMPLATE/`、`.github/pull_request_template.md`、`.githooks/pre-commit`）随 Git 仓库分发，不改变技能 ZIP 的运行文件集合。
- **自包含技能包**：`npm run pack`（`pack.mjs`，零依赖）把 17 个交付文件复制到 `dist\trace-pane\` 并写出根级 `dist\trace-pane-skill-V0.1.zip`（`SKILL.md` 在 ZIP 根，`name: trace-pane`，`description` 129 字符 ≤ 300，`metadata.display_name / display_description / icon` 齐全；图标 `assets/icon.png` 为 512×512 PNG、约 322KB ≤ 500KB；整包 17 个条目、解压约 0.92MB、ZIP 约 0.52MB，低于豆包上限 ZIP ≤ 16MB、条目 ≤ 1024、单文件 ≤ 2MB、解压总量 ≤ 16MB）。ZIP 不入库，正式附件随 [GitHub Release v0.1.0](https://github.com/ZenHG/trace-pane/releases) 提供；不要在 ZIP 里再套一层目录，也不要把仓库根目录的治理文档打进去。
- **豆包技能规范对照**：按豆包开放平台技能开发规范，`name` 1–64 字符且全平台唯一，`description` 非空且 ≤ 300 字符；`metadata.display_name`（≤128 字符）、`metadata.display_description`（≤300 字符）、`metadata.icon`（`./` 开头、包内 PNG/JPG、512×512、≤500KB）为可选展示字段，缺省时使用 `name` / `description`。`icon` 不影响上传与运行，仅在技能列表/卡片上展示更完整；上架「豆包推荐」商店需要企业资质与平台审核，个人使用走「上传技能」即可。
- **纯本地零依赖**：仅使用 Node 内置模块（`http/https/fs/path/os/zlib/crypto/child_process` 等），无 npm 包、无第三方源码拷贝；`package.json` 仅声明脚本与许可证，`dependencies` 为空，无需 `npm install`；无头 Chromium 仅用于自检（不随发布包分发）。
- **开源卫生门禁**：`hygiene.mjs`（`npm run hygiene`）检查必需文件、双语 README 互链与章节、`SKILL.md` 元数据、MIT 许可证与中性署名及第三方权利声明、安全/许可/贡献文档、Issue/PR 模板与隐私/版本检查项、CI 仅执行离线门禁、`config.json` 默认 `repo` 为空、`.gitignore` 排除规则、`.gitattributes` 统一 LF、无 `.env`/私钥/私有模式与长数字 ID 残留，并拒绝在安全/贡献文档里出现未经验证的托管平台 URL；本地可用 `npm run hooks` 启用 `.githooks/pre-commit`，GitHub Actions（`.github/workflows/ci.yml`）在 Ubuntu 执行 `npm run check` 与 `npm run hygiene`（`selftest.mjs` 依赖 Windows 本机 + 豆包桌面端 + 无头 Chromium，不在 CI 运行）。Issue 模板位于 `.github/ISSUE_TEMPLATE/`（允许空白 Issue，不预填假链接），PR 检查清单位于 `.github/pull_request_template.md`。
- **洗净与隐私扫描**：`selftest.mjs` 对全部 16 个文本交付文件（含 `SKILL.md`、`LICENSE`、`CHANGELOG.md`、`.gitignore`、`RELEASE_MANIFEST.md`、自动启动脚本）执行非豆包痕迹扫描（词表 base64 存放）与本机隐私模式扫描，并单独校验 `assets/icon.png` 的格式、尺寸与体积；`hygiene.mjs` 另对仓库治理文件与根目录文本做同类扫描，目录级做全量零命中复核。
- **发布决定与残余事项**：已采用中性名称「本地会话观测台 / Trace Pane」+ 非官方声明；GitHub 公开仓库 https://github.com/ZenHG/trace-pane 已建立并启用 Issues；版权采用中性署名 `trace-pane contributors` + `THIRD_PARTY_NOTICES.md` 第三方权利声明，不主张独占；自动保温保留但默认关闭并有高风险提示/门禁（公开商店上架版建议移除或改为白名单模板，公开范围的命令执行策略待评估）；公开上架技能或插件需企业资质，当前路径为本地开源工具 + 自包含自定义技能。

## 自检

```powershell
Set-Location <本目录>
node selftest.mjs
npm run check
npm run hygiene
```

`node selftest.mjs` 面向当前 Windows 本机环境（只读生产服务 + 临时隔离实例 + 无头 Chromium）；`npm run check` 做脚本语法检查，`npm run hygiene` 做离线开源卫生门禁（零 npm 依赖，无需 `npm install`）。CI 只跑 `check` 与 `hygiene`；`selftest.mjs` 需要本机 Windows、豆包桌面端数据/Chromium 与已运行服务，不能在 Ubuntu CI 中替代。

历史完整通过实测：**159 passed, 0 failed**（当时的 `npm run hygiene`：**27 passed, 0 failed**）。本轮改动后实测：`npm run check` 通过、`npm run hygiene` **28 passed, 0 failed**（新增 SKILL 展示元数据与图标校验）；`node selftest.mjs` 为 **154 passed, 6 failed**（总数因新增图标断言 +1 为 160）：
- 6 项均为实时数据耦合断言（模型链路、上下文双轨、首栏摘要、首卡双轨上下文、首卡模型名、模型卡采样对照）：测试时本会话最近一笔计费来自图片生成（`Seedream 5.5`，非对话模型、不在模型目录内），服务按设计输出「检测到模型路由/切换」「窗口未知」，因此不满足「同模型不误报 / 占比 ≤100%」的固定断言；当前会话恢复为对话模型计费后应回到通过，不是代码回归。
- 另需留意「进程命令行脱敏」探针依赖 WMI 能读到子进程 `CommandLine`：改动前基线为 158 passed / 1 failed（受限于该环境的沙箱子进程不暴露命令行），本轮重启服务后该项通过，仍属环境耦合项。

覆盖：

- 生产服务：health 0.1（含 `rssMB / heapUsedMB / gzip`）、安全与隐私回归（无 repo 字段/无本机路径、安全响应头、非法 Host 403、跨站 Origin 403、OPTIONS 405 且无 CORS 头、写接口缺少 `X-Trace-Pane` 403、非 JSON 415、200KB 请求体 413 且服务仍健康、路径穿越/state/logs 404、`doubao.note` 不含旧「100% 截平/估算触顶/capped/截断/压缩」口径）、gzip 实测（`/api/snapshot` 明文回退、gzip 明显更小、`Vary: Accept-Encoding`、首页 gzip）、四分类策略与默认快照轻量（不读硬件/工程/模型目录）、模型实读、发送记录采样（前端日志：1214 vs 1017）、思考强度（最高 level 7；档位映射按 `levels` 动态校验，isMax/isDefault 不硬编码，避免实时菜单变化导致误报）、真实额度消耗（按消息去重、分类型、余额本地不可读（日志不含余额）、覆盖率、`latestCharged` 最近计费轮不被其后的免费轮冲成 0、覆盖 `filesOnDisk/maxFiles`）、当前上下文用量双轨口径（`truth.available=false` + `field='ext.context_window_usage'` + `usedTokens=null`、`overWindow` / `state='over'`、`rawUsedTokens`/`rawPct` 保留、`boundaryResets` 整数、旧字段 `capped/resets/truncations/compacted` 已移除）、上下文构成、按需接口互不泄漏、live 模型目录（来源 / 签名 / 刷新 / 用时 / 解析器自检 `parseNote` / 发送记录采样（前端日志）对照 / 手动刷新 API）、16 个文本交付文件洗净与隐私回归守卫 + `SKILL.md` 展示元数据（`display_name / display_description / icon`）与图标合规校验（PNG 512×512 ≤500KB）+ 其余守卫（含 `.gitignore` 排除项与默认 `config.json` repo 为空、`SKILL.md` 包结构基础校验：`name=trace-pane`、`description ≤ 300`、含非官方声明）+ 合成禁用词正反自检 + 除 CSS 指针属性外无 IDE 编辑器名残留守卫 + 长数字会话/消息 ID 守卫 + 可读性文案统一守卫（旧歧义文案清除、最近计费轮消耗/估算起点前移/发送记录采样（前端日志）/暂无额度日志/估算额度点/全部日志中最近一条等新口径落地）+ 模型链路按数据完整度输出 `route.label/missing` + 新增对抗用例（分块无 Content-Length 的 100KB 请求 413、JSON 顶层数组 400、真实子进程命令行反斜杠/正斜杠绝对路径脱敏、已配置 repo 时 API 只回传目录名且 git 错误/进程命令行不含绝对路径、隔离 A 轨迹追加感知延迟 ≤2.5s 实测约 0.47s）、头部版本徽标与 footer 均显示 V0.1、footer 含非官方/无关联声明；商标合规文案守卫（分类标题保持中性、真值徽标为「界面真值实读」、页头适配声明）。
- 无头 Chromium 实测：footbar 显示「本机回环只读」且不泄露私有路径；宽版 1280 首卡 3 个 KPI（首字延迟 TTFT / 热缓存窗口 / 最近计费轮消耗，TTFT 注明发送到首段回复的本地估算）、摘要无思考/倍率、折叠细节含思考强度、`hero-more` 默认关闭且重绘保持展开、首卡模型名后直接显示实读采样版本 `DeepSeek V4.1 Flash 1017` 且无告警徽标；首卡双轨上下文含「豆包上下文用量 / 本地不可读」、`≈` 主数字、进度条与 70%/85% 阈值、统计行「窗口内活跃轨迹 N 条 · 整会话共 M 条事件」仅两个 `.stat-n` 高亮（无「次截断 / 最近压缩 / 截平」）、折叠说明「估算超过窗口后从最近用户轮重新累计（估算起点前移），不代表豆包真实压缩/截断」、发送记录采样（前端日志）注明仅代表前端发送记录不等同服务端实际推理模型；热缓存守卫含 `data-cache-ttl` / `data-cache-warn` 输入与 4 个预设、模糊状态文案、口径含「非豆包官方缓存时长」、命令执行边界提示且无精确倒计时；**CDP 网络边界合成快照实测**：超窗渲染显示 `≈ ≥300.0K / 300.0K · 估算超窗`（无 100% / 截断计数 / 截平、真值标本地不可读、2 个统计数），真值 58.7K/300K 合成时切换为无 `≈` 主数字 19.6% 且本地估算 11.4K/3.8% 降为参考行；**CDP 热缓存面板实测**：点击 120s 预设拦截到 POST `{ttlSec:120,warnBeforeSec:30}`（带 `X-Trace-Pane: 1`）、回填输入框 120、toast「参考热窗已更新」；CDP 真实点击四栏开合与懒加载、点击「刷新目录」按钮并出现 toast、模型卡 8 家族、「解析器自检：结构校验通过」与发送记录采样（前端日志）对照框；**采样频率面板实测**：默认胶囊 `实时 · 1s` 且面板收起 → 点击打开（5 预设 + 自定义 + 应用 + 资源统计）→ 点预设 2s（胶囊 `轮询 · 2s`、`prefs.rateMs=2000`、toast）→ 自定义填 3 秒生效并持久化 → 越界 0.1 / 9999 被拒绝且频率与 prefs 不变 → 拦截 `fetch` 计数：3s 档 3.4 秒内仅 1 次 `/api/snapshot`、1s 档 3.4 秒内 3 次 → 点面板外 / Esc 收起 → 模拟后台隐藏：胶囊 `后台暂停`、2.3 秒内 0 请求，切回恢复 `实时 · 1s` 并立即补刷；宽 1280 / 390 窄版四栏全开无横向溢出（窄版 `.kpis` 3 列、`.usage-grid` 单列）；**渲染优化与偏好迁移实测**：合成冻结快照连续轮询 ≥2 次后，未变化的上下文构成 / 额度 / 趋势卡仍保留原 DOM 节点（按卡 diff，不整栏重建）且 `details` 折叠保持；仅旧键 `doubaoMonitor.prefs.v6` 或上一代键 `traceLens.prefs.v1` 存在时仍恢复展开与频率，任一设置变更后写入新键 `tracePane.prefs.v1` 且不删除旧值；截图改存 `%TEMP%\trace-pane-ui-*` 并在 `finally` 删除。
- 隔离实例 A（目录夹具 + 日志夹具 + 轨迹夹具）：`index.html` 修改后无需重启即生效（raw/gzip 缓存随 stat 失效，gzip 与明文均返回新内容）且保持 `no-store` / `Vary`；目录夹具 live 解析、采样不一致（1214 vs 1017）、思考强度取当前会话最新**完整**发送并忽略残缺事件、额度去重（同消息 4.28→39.35 取最新）、多套餐拆分（活动赠送 + 体验套餐）、免费轮 + 已减免轮、付费额度、最新消息为 0 点已减免轮（M6）时 `latest=M6` 而 `latestCharged=M3`（12.5 点付费）、跨会话隔离与 outsideCurrent、增量扫描只读新增字节后 `latest/latestCharged` 同步指向 M5 且 fs.watch 失效下追加感知约 0.2–0.3s（断言 ≤1.8s）、乱序旧更新被忽略；目录签名未变复用 → 夹具变更（新增模型 + 倍率 0.08x→0.15x）自动刷新 → force 强制重读 → **结构不符夹具（条目缺键 / 有键但全缺窗口与档位）ok:false + 结构校验提示 + 保留 4 模型 / Kimi 0.15x + stale** → 损坏 JSON 夹具 stale 保留 → 恢复后 0.02x 且 `parseNote` 恢复；模型切换（Kimi 窗口 1k、思考强度 stale、采样对照降为「暂无法对照」，Local Storage 目录清单 fs.watch 失效约 0.3s 感知）；推送与摘要（含最近计费轮 + 其后免费轮单列 + 真值本地不可读）；未知模型键（不伪造倍率/版本）；**模型链路对照**：当前会话发送 + 最近计费模型与当前选择一致不误报；切换模型但未发送/计费 → 检测到模型路由/切换并按最近计费模型窗口（DeepSeek 500）重算；本会话发送+计费确认 Kimi 后恢复一致并切到 Kimi 1000；**热缓存参考 TTL**：`ttlSource='config-experience'`、下限夹取 15/5、上界夹取 3600/3600、状态 `warm/cooling/cold` 对应模糊标签「温 / 可能将冷 / 可能已冷」且注明非豆包官方缓存时长、自动保温命令实际执行落盘；**上下文 10 步**（① 100/500=20% ok；② +300 → 400=80% warn；③ 单轮超窗 raw 700 → used=500、state=over、overWindow=true、不丢事件、4 活跃；④ 追加用户轮 → 估算起点前移到 #4、100/500=20%、boundaryResets=1；⑤ 同轮 250/500=50%；⑥ 同轮超窗 raw 1250 → used=500、rawPct=250%、over、活跃 3、整会话 1950；⑦ 切 Kimi 1000 重放 → 1000/1000、raw 1250、rawPct=125%、over、重置 1 次；⑦b 再追加用户轮 → 25/1000=2.5%、重置 2 次解除；⑧ 未命中模型窗口未知、pct=null、保留整会话 1975；⑨ 新会话清空 25 tok、额度隔离；⑩ 切回 DeepSeek 窗口 500 → 25/500=5% ok）。
- 可选端口顺延与发现：端口被非本工具服务占用（即使返回 `ok:true`）时自动顺延到下一端口并写 `run/server.port`；`report.mjs` 读取端口文件推送；`launch.ps1` 识别已运行实例并输出实际端口；`server.mjs` 不重复启动同工具实例；关闭自动顺延时快速失败退出 2。
- 隔离实例 B（真实启动器 IndexedDB 副本，不写原目录）：live 来源解析 20 模型 / 2 模式（约 20–40ms）、`parseNote` 自检通过、`sourceDetail` 为脱敏相对标识（不含本机绝对路径）、签名未变复用、数据文件被移除时 `ok:false, stale:true` 且保留上次有效目录、**写入乱码 `.ldb` 时优雅降级（扫描统计 + 更新解析器提示、保留 20 模型与上次 parseNote）**、恢复后刷新成功解除 stale 并刷新 `parseNote`。

## 环境变量（测试或迁移用）

- `TRACE_PANE_HOME`：自包含技能包/仓库目录（`SKILL.md` 与 `launch.ps1` 所在目录；用于技能定位）
- `TRACE_PANE_PORT`：覆盖监听端口（默认 47831；`launch.ps1`、`server.mjs`、`report.mjs` 共用；环境变量优先于 `config.json.port`）
- `TRACE_PANE_PORT_AUTO`：设为 `1`/`true` 时开启可选有界顺延（覆盖 `config.json.portAutoIncrement`），设为 `0`/`false` 时关闭
- `config.json` 的 `portAutoIncrement`（默认 `false`）与 `portAutoIncrementMax`（默认 `20`）：自动顺延开关与最大尝试次数；实际端口写入 `run\server.port`
- `TRACE_PANE_REPO`：显式指定监测仓库（不设且 `config.json.repo` 为空时不读取任何仓库）
- `TRACE_PANE_DISABLE_KEEP_WARM`：设为 `1` 时硬性禁用自动保温命令（清空命令并拒绝 UI/API 重新启用）
- `DOUBAO_PROFILE_DIR`：覆盖豆包 Profile 目录（默认自动探测本机工作区所属 Profile 或最近活跃的 `Profile *`）
- `DOUBAO_AGENT_WORKSPACE`：覆盖豆包 Agent 工作区（含 `.sessions`；默认自动探测本机工作区所属 Profile 或最近活跃的 `Profile *\.doubao\agent_mode\workspace`，适配源码放在任意仓库/技能目录）
- `DOUBAO_USER_DATA_DIR`：覆盖豆包 `User Data` 根
- `DOUBAO_SESSIONS_DIR`：覆盖 `.sessions` 轨迹根
- `DOUBAO_LOCAL_STORAGE_DIR`：覆盖豆包 Local Storage 目录
- `DOUBAO_FRONTEND_LOG_DIR`：覆盖豆包前端日志目录
- `DOUBAO_LAUNCHER_IDB_DIR`：覆盖启动器 IndexedDB 目录（模型目录 live 来源；测试指向副本）
- `DOUBAO_CATALOG_FIXTURE`：指定 raw menu JSON 夹具文件（测试用，优先级高于 live 来源）
- `NODE_EXE`：`launch.ps1` 指定 node 可执行文件
- `CHROME_PATH`：`selftest.mjs` 指定无头 Chromium / Chrome / Edge
- `report.mjs` 默认读取 `config.json.port`；开启 `portAutoIncrement` 时优先读取 `run\server.port` 中的实际端口；设置 `TRACE_PANE_PORT` 时强制使用该端口

## 已知边界（未实测 / 无法本地验证）

- 真实账户余额：豆包前端日志不含余额字段，本机 commerce 缓存库为空、余额接口只有超时/请求记录，本地读不到；面板明确标「真实余额 · 本地不可读（日志不含余额）」，以豆包「额度管理 / 常用-用量」为准。
- 当前上下文用量：为本地轨迹重建**估算**，采用经验口径（界脚与 note 已声明）；豆包「上下文用量」真值来自消息 `ext.context_window_usage`，只存在于聊天页前端内存，不落盘也不写日志，本地不可读，也无法验证其刷新频率/延迟（只能确定随每轮回复消息更新）；首卡已保留「豆包上下文用量 / 本地不可读」真值位与未来接入分支，当前以 `≈` 估算为主。超过当前模型窗口时按 `≈ ≥W / W · 估算超窗` 展示（保留 `rawUsedTokens`/`rawPct`，不做 100% 截平，也不计伪截断）；本地重建的估算起点前移只在出现更新用户轮时发生，属于经验判断而非豆包真实压缩/截断，重建值可能高于豆包真实策略，真实用量以豆包「上下文用量」为准。
- 热缓存参考 TTL：默认 180s / 预警 45s 与 UI 可调值都是本地经验参考，非豆包官方缓存时长；实际缓存保持时长本地无法验证，状态与余量比例仅作提前预警参考，自动保温命令也基于该参考值触发。**自动保温命令以无 shell 方式执行单个本机可执行文件与参数**：属于用户显式配置的本机能力，不是安全沙箱；只填信任的命令并保持默认关闭，公开仓库场景可用 `TRACE_PANE_DISABLE_KEEP_WARM=1` 硬性禁用。
- 轨迹与事件上限：上下文重建仅保留最近 40000 条事件（超出淘汰最早 10000 条）以控制内存；极端超长会话统计可能偏低，`context.note` 已注明。并发多会话同时写入时，6 秒粘滞窗口可能让当前会话切换略有延迟。
- 安全边界：防护针对浏览器跨站/跨源与 DNS 重绑定（Host/Origin/写入门禁/无 CORS/请求体 64KB 上限）；本机同用户的其他进程仍可调用接口，不提供多用户隔离。`state/` 为运行期本地数据（含本机轨迹路径引用），不随发布包分发。
- 工程栏冷请求耗时：进程列表通过 PowerShell `Win32_Process` 探测，`?modules=project` 冷请求约 2–4s，1 秒内重复请求复用上次样本；默认快照与其它栏不受影响。
- 模型目录 live 解析只读取本机 IndexedDB 当前内容；若豆包版本更换存储格式或菜单结构，解析器会做结构校验并在失败时给出扫描统计与「需要更新解析器」提示，目录降级为 stale（保留上次有效目录 / 打包基线），此时需要更新解析器后点「↻ 刷新目录」。
- 额度日志覆盖面：实测本机 `User Data` 当前存在 4 个前端日志（`saman_frontend_2026.1227.0.log` / `1228.0` / `1229.0` / `1229.1`，豆包按天滚动并可能同日分卷、旧文件由客户端自行清理），已全部扫描（`coverage.filesOnDisk === fileCount`）；后端 `saman_*.log` 中 `commerce_usage_data_v1` 命中数为 0，额度事件只在日志尾部或前端日志中可读，日志很早的轮次若已滚出文件就无法再统计（不是查不到，而是本机只保留了这些）。扫描文件上限已放宽到 14 个（`LOG_SCAN_MAX_FILES`），UI 会显示「已全部覆盖」或「仅扫描最近 N 个（上限 M）」。
- 资源占用数字是在本机空闲态 20 秒与 25 次请求上实测的，不是长期平均值；对话生成中（前端日志持续追加、轨迹频繁写入）或展开硬件栏采样时 CPU 会短暂升高。后台暂停依赖浏览器 `visibilitychange`（标准行为，无头环境用覆盖 `document.hidden` + 派发事件模拟验证）。轨迹嵌套目录新增文件最多延迟 15 秒兜底发现；若未来豆包把新建会话放进不改根目录 mtime 的嵌套路径，可调低兜底扫描间隔。
- 目录清单缓存依赖 `fs.watch` 事件失效（2 秒 TTL 兜底）；在事件延迟或丢失的文件系统上，新日志/模型选择变化最慢可能在兜底窗口内才被感知。`selftest.mjs` 与本机环境耦合明显：要求生产服务在线、Windows 本机豆包数据（Local Storage/前端日志/轨迹/启动器 IndexedDB）、无头 Chromium/Edge 以及当前模型菜单与实时日志结构；隔离夹具保证确定性分支，实时断言只校验结构不变量，但仍依赖当前会话最近一次计费/发送为对话模型（若最近计费来自图片生成等非对话模型，会按设计显示「检测到模型路由/切换」「窗口未知」并让 6 项固定断言失败），也依赖 Windows WMI 能读到子进程命令行（受限环境下「进程命令行脱敏」探针会失败）。CI 因此仅运行离线 `check` + `hygiene`。

## 维护红线

1. 适配对象仅为豆包桌面端：不出现任何非豆包来源；源码 / 文档 / 自检统一由洗净守卫与隐私守卫扫描（16 个文本交付文件 + 图标校验 + 目录全量零命中；词表以 base64 存放，避免把禁用名写回源码）。
2. 源码与文档保存在本开源仓库；运行期 `state/`、`logs/`、`run/`、`dist/` 不入库；默认不读取或写入任何其他项目仓库。
3. 所有大栏可点击开合；工程 / 模型 / 硬件默认关闭，展开才读取；硬件始终置底。
4. 实读与估算分开标注：实读（模型选择、思考强度、发送记录采样（前端日志）、前端日志额度事件）/ 估算（当前上下文用量、上下文构成、速率、TTFT、热缓存）/ 过期（stale）/ 未知（窗口未知、余额本地不可读（日志不含余额）、未命中目录）都必须明确标注，不伪造余额、上下文、倍率或实时性；上下文超窗诚实显示「估算超窗」并保留原始估算，不做 100% 截平或伪截断/压缩计数；热缓存明确标注参考 TTL 为本地经验值、非豆包官方缓存时长。
5. 不增加每秒大文件全量读取：日志走偏移增量扫描，目录走签名 + TTL 门槛，模型选择走 per-file 签名缓存与目录清单事件缓存（`fs.watch` + 2s 兜底），`index.html` 按 stat 缓存 raw/gzip，轨迹目录遍历走 mtime + 15s 兜底；前端默认 1s 轮询可调（0.5–3600s）且后台暂停，豆包栏按卡 diff 避免整栏 DOM 重建。
6. 改完代码或文档运行 `node selftest.mjs`，并同步本文件（中英文）、`SKILL.md`、`CHANGELOG.md`、`RELEASE_MANIFEST.md` 与用户级 Skill；自检产生的截图/隔离目录必须落系统临时目录并在 `finally` 清理，不得在 `%TEMP%` 或工作区留下固定截图/垃圾文件。
7. 提交前运行 `npm run check` 与 `npm run hygiene`；不要引入 npm 运行时依赖，不要提交 `state/`、`logs/`、`run/`、`dist/`、`.env*`、私钥或本机私有路径；技能发布 ZIP 继续保持根目录直接包含 `SKILL.md` 的 16 文件平铺结构。