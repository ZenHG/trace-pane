#!/usr/bin/env node
/**
 * Trace Pane — zero-dependency local dashboard server for Doubao Desktop.
 * Lives inside Doubao's agent workspace (never inside a project repo).
 *
 * Always-on (local read-only): model selection from Doubao Local Storage; thinking effort, sampled
 * model key and per-round real quota consumption from Doubao frontend logs (incremental tail);
 * current-window context usage rebuilt from the session trajectory; cache-watch.
 * On demand only (category opened): project/git data, live model catalog (pure-Node read-only
 * launcher IndexedDB parse, signature + TTL freshness, stale fallback), system/hardware.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import v8 from 'node:v8';
import { execFile, exec, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_STARTED_AT = Date.now();
const VERSION = '0.2.1'; // keep in sync with package.json — verified by hygiene.mjs and pack.mjs

// ---------------------------------------------------------------- config
let fileConfig = {};
try { fileConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch {}
// Local, git-ignored override written by the dashboard's repository setup (never shipped in the ZIP).
const LOCAL_CONFIG_PATH = path.join(__dirname, 'config.local.json');
let localConfig = {};
try {
  const parsedLocal = JSON.parse(fs.readFileSync(LOCAL_CONFIG_PATH, 'utf8'));
  if (parsedLocal && typeof parsedLocal === 'object' && !Array.isArray(parsedLocal)) localConfig = parsedLocal;
} catch {}
function cleanRepoInput(v) {
  let s = typeof v === 'string' ? v.trim() : '';
  if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) s = s.slice(1, -1).trim();
  return s;
}
const ENV_REPO = cleanRepoInput(process.env.TRACE_PANE_REPO);
const CONFIG_REPO = cleanRepoInput(fileConfig.repo);
let LOCAL_REPO = cleanRepoInput(localConfig.repo);
const BASE_PORT = Number(process.env.TRACE_PANE_PORT || fileConfig.port || 47831);
// Default is fail-fast on the configured port. Optional bounded auto-increment
// (config.portAutoIncrement or TRACE_PANE_PORT_AUTO=1) tries the next
// ports on EADDRINUSE and publishes the actual port in run/server.port.
const PORT_AUTO_ENV = process.env.TRACE_PANE_PORT_AUTO;
const PORT_AUTO = PORT_AUTO_ENV !== undefined && String(PORT_AUTO_ENV).length
  ? /^(1|true|yes|on)$/i.test(String(PORT_AUTO_ENV).trim())
  : fileConfig.portAutoIncrement === true;
const PORT_SCAN_MAX = Math.max(0, Math.min(
  Number.isFinite(Number(fileConfig.portAutoIncrementMax)) ? Math.floor(Number(fileConfig.portAutoIncrementMax)) : 20,
  100, Math.max(0, 65535 - BASE_PORT)));
let PORT = BASE_PORT;
const HISTORY_POINTS = Number(fileConfig.historyPoints || 60);
const STATE_DIR = path.join(__dirname, 'state');
const STATE_PATH = path.join(STATE_DIR, 'session-metrics.json');
const RUN_DIR = path.join(__dirname, 'run');
const PORT_FILE_PATH = path.join(RUN_DIR, 'server.port');
const PID_FILE_PATH = path.join(RUN_DIR, 'server.pid');
fs.mkdirSync(STATE_DIR, { recursive: true });
fs.mkdirSync(RUN_DIR, { recursive: true });

// Category registry (single source: config.json). Every category is collapsible;
// only open `lazy` categories trigger their on-demand collectors (shell / git / models / hardware).
const DEFAULT_CATEGORIES = [
  { id: 'doubao', label: '当前会话 · 实时观测', hint: '当前会话 · 思考强度 · 上下文构成 · 吞吐与首字 · 额度消耗 · 热缓存', icon: '✦', defaultOpen: true, lazy: false, modules: [] },
  { id: 'project', label: '工程与构建', hint: 'Git · 构建/测试进程 · 任务进度（展开后才采集）', icon: '▦', defaultOpen: false, lazy: true, modules: ['project'] },
  { id: 'models', label: '模型一览', hint: '豆包模型目录 · 思考档位与倍率 · 对话模式（展开后读取）', icon: '✧', defaultOpen: false, lazy: true, modules: ['models'] },
  { id: 'core', label: '系统与硬件', hint: 'CPU · GPU · 内存 · 磁盘（默认关闭，展开后才读取）', icon: '◈', defaultOpen: false, lazy: true, modules: ['system'] },
];
const CATEGORIES = Array.isArray(fileConfig.categories) && fileConfig.categories.length
  ? fileConfig.categories.map((c) => ({ ...c, id: String(c.id || '').trim(), modules: Array.isArray(c.modules) ? c.modules : [] })).filter((c) => c.id)
  : DEFAULT_CATEGORIES;
const OPTIONAL_MODULES = [...new Set(CATEGORIES.filter((c) => c.lazy).flatMap((c) => c.modules))];

function firstExisting(candidates, fallback) {
  for (const c of candidates) { if (c && fs.existsSync(c)) return c; }
  return fallback;
}
const SYS_ROOT = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
const PROG_FILES = process.env.ProgramFiles || 'C:\\Program Files';
const PROG_FILES_X86 = process.env['ProgramFiles(x86)'] || '';
const GIT_EXE = process.env.GIT_EXE || firstExisting([
  path.join(PROG_FILES, 'Git', 'cmd', 'git.exe'),
  path.join(PROG_FILES, 'Git', 'bin', 'git.exe'),
  PROG_FILES_X86 && path.join(PROG_FILES_X86, 'Git', 'cmd', 'git.exe'),
], 'git');
const NVIDIA_EXE = process.env.NVIDIA_SMI || firstExisting([
  path.join(SYS_ROOT, 'System32', 'nvidia-smi.exe'),
  path.join(PROG_FILES, 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe'),
], 'nvidia-smi');
const PS_EXE = process.env.POWERSHELL_EXE || firstExisting([
  path.join(SYS_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  path.join(SYS_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'pwsh.exe'),
], 'powershell.exe');

// ---------------------------------------------------------------- monitored repository
// Precedence: TRACE_PANE_REPO env > config.json repo > config.local.json repo (saved from the dashboard)
// > zero-config auto-detect of the Git work tree containing this server (clone) or the directory it was
// launched from. No other directory is ever probed; the absolute path stays in-process and is never
// returned by any API (only the repository folder name is exposed). Empty means "not configured" and
// the project/git collectors are skipped.
function detectRepoRoot(dir) {
  if (!dir) return '';
  try {
    const out = execFileSync(GIT_EXE, ['-C', dir, 'rev-parse', '--show-toplevel'], {
      timeout: 1500, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!out) return '';
    const abs = path.resolve(out);
    if (!fs.existsSync(abs)) return '';
    try { return fs.realpathSync.native ? fs.realpathSync.native(abs) : fs.realpathSync(abs); } catch { return abs; }
  } catch { return ''; }
}
function detectInstalledRepo() {
  const seen = new Set();
  const cands = [__dirname, process.env.TRACE_PANE_CWD, process.cwd()];
  for (const dir of cands) {
    if (!dir) continue;
    const key = path.resolve(String(dir)).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const root = detectRepoRoot(dir);
    if (root) return root;
  }
  return '';
}
function resolveRepoSetting() {
  if (ENV_REPO) return { path: ENV_REPO, source: 'env' };
  if (CONFIG_REPO) return { path: CONFIG_REPO, source: 'config' };
  if (LOCAL_REPO) return { path: LOCAL_REPO, source: 'local' };
  const autoRoot = detectInstalledRepo();
  if (autoRoot) return { path: autoRoot, source: 'auto' };
  return { path: '', source: 'none' };
}
const initialRepo = resolveRepoSetting();
let REPO = initialRepo.path;
let REPO_SOURCE = initialRepo.source;
let REPO_LABEL = REPO ? (path.basename(REPO.replace(/[\\/]+$/, '')) || 'repo') : null;
const REPO_SETUP_HINT = '未配置监测仓库（可在下方填写本机 Git 仓库路径，或设置环境变量 TRACE_PANE_REPO / config.json 的 repo）';

// ---------------------------------------------------------------- helpers
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;
const fmtDur = (ms) => {
  if (ms == null) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
};

function run(exe, args, timeout = 4000) {
  return new Promise((resolve) => {
    try {
      execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          error: err ? String(err.message || err) : null,
          stdout: stdout || '',
          stderr: stderr || '',
        });
      });
    } catch (e) {
      resolve({ code: 1, error: String(e.message || e), stdout: '', stderr: '' });
    }
  });
}

// ---------------------------------------------------------------- event feed
const feed = [];
function addEvent(kind, text) {
  const body = String(text);
  const now = Date.now();
  // Collapse identical consecutive events (e.g. repeated session reconnects / cache warnings) within 5s.
  if (feed[0] && feed[0].kind === kind && feed[0].text === body && now - feed[0].t < 5000) { feed[0].t = now; return; }
  feed.unshift({ t: now, kind, text: body });
  if (feed.length > 40) feed.length = 40;
}

// ---------------------------------------------------------------- system
const sysState = {
  cpuPct: 0, cpuHist: [], cores: os.cpus().length, cpuModel: (os.cpus()[0]?.model || '').trim(),
  memTotal: os.totalmem(), memUsed: 0, memPct: 0, disks: [], updatedAt: 0,
};
let prevCpu = null;
function readCpuTimes() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}
function diskInfo(root) {
  try {
    const st = fs.statfsSync(root);
    const total = st.bsize * st.blocks;
    const free = st.bsize * st.bavail;
    return { mount: root, totalGB: round1(total / 1e9), freeGB: round1(free / 1e9), usedPct: total > 0 ? round1(((total - free) / total) * 100) : 0 };
  } catch { return null; }
}
function sampleSystem() {
  const cur = readCpuTimes();
  if (prevCpu) {
    const dT = cur.total - prevCpu.total;
    const dI = cur.idle - prevCpu.idle;
    if (dT > 0) { sysState.cpuPct = clamp(((dT - dI) / dT) * 100, 0, 100); prevCpu = cur; }
  } else { prevCpu = cur; }
  sysState.cpuHist.push(round1(sysState.cpuPct));
  if (sysState.cpuHist.length > HISTORY_POINTS) sysState.cpuHist.shift();
  const free = os.freemem();
  sysState.memTotal = os.totalmem();
  sysState.memUsed = sysState.memTotal - free;
  sysState.memPct = sysState.memTotal > 0 ? round1((sysState.memUsed / sysState.memTotal) * 100) : 0;
  sysState.cores = os.cpus().length;
  const roots = ['C:\\', path.parse(REPO || __dirname).root].filter((v, i, a) => v && a.indexOf(v) === i);
  sysState.disks = roots.map(diskInfo).filter(Boolean);
  sysState.updatedAt = Date.now();
}

// ---------------------------------------------------------------- GPU
let gpuState = { available: false, gpus: [], primary: null, hist: [], memHist: [], updatedAt: 0, checkedAt: 0, error: '尚未采集' };
let gpuBusy = false;
async function sampleGpu() {
  if (gpuBusy) return;
  gpuBusy = true;
  try {
    const r = await run(NVIDIA_EXE, [
      '--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit',
      '--format=csv,noheader,nounits',
    ], 3000);
    gpuState.checkedAt = Date.now();
    if (r.code !== 0) {
      gpuState = { ...gpuState, available: false, error: (r.stderr || r.error || 'nvidia-smi 不可用').trim().slice(0, 200), updatedAt: Date.now() };
      return;
    }
    const num = (v) => { const n = Number(String(v).replace(/[^\d.\-]/g, '')); return Number.isFinite(n) ? n : null; };
    const gpus = r.stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
      const p = line.split(',').map((s) => s.trim());
      return {
        index: num(p[0]) ?? 0, name: p[1] || 'GPU',
        utilPct: num(p[2]), memUsedMB: num(p[3]), memTotalMB: num(p[4]),
        tempC: num(p[5]), powerW: num(p[6]), powerLimitW: num(p[7]),
      };
    });
    if (!gpus.length) {
      gpuState = { ...gpuState, available: false, error: 'nvidia-smi 未返回 GPU 数据', updatedAt: Date.now() };
      return;
    }
    const oldHist = gpuState.hist || [];
    const oldMemHist = gpuState.memHist || [];
    const g = gpus[0];
    const memPct = g.memTotalMB > 0 ? round1((g.memUsedMB / g.memTotalMB) * 100) : null;
    gpuState = {
      available: true, gpus, primary: { ...g, memPct },
      hist: [...oldHist, round1(g.utilPct || 0)].slice(-HISTORY_POINTS),
      memHist: [...oldMemHist, round1(memPct || 0)].slice(-HISTORY_POINTS),
      updatedAt: Date.now(), checkedAt: Date.now(), error: null,
    };
  } finally { gpuBusy = false; }
}

// ---------------------------------------------------------------- git
// 监测仓库只以目录名对外展示；绝对路径仅在本机进程内用于执行 git，不进入任何 API 响应
function gitBaseState(extra) {
  return {
    ok: false, configured: !!REPO, repo: REPO_LABEL, source: REPO_SOURCE, branch: null, upstream: '', detached: false, ahead: 0, behind: 0,
    changes: [], changeTotal: 0, counts: null, commit: null, operation: null, dist: null,
    updatedAt: 0, error: REPO ? '尚未采集' : REPO_SETUP_HINT, ...(extra || {}),
  };
}
let gitState = gitBaseState();
let gitBusy = false;
let gitDir = null;
let lastGitKey = null;
let gitEpoch = 0;
async function sampleGit() {
  if (gitBusy) return;
  const epoch = gitEpoch;
  const repo = REPO, repoLabel = REPO_LABEL, source = REPO_SOURCE;
  if (!repo) {
    if (epoch === gitEpoch) {
      gitState = gitBaseState({ configured: false, repo: null, source: REPO_SOURCE, updatedAt: Date.now(), error: REPO_SETUP_HINT });
    }
    return;
  }
  gitBusy = true;
  try {
    if (!gitDir) {
      const gd = await run(GIT_EXE, ['-C', repo, 'rev-parse', '--absolute-git-dir'], 2500);
      if (epoch !== gitEpoch) return;
      if (gd.code === 0) gitDir = gd.stdout.trim();
    }
    const st = await run(GIT_EXE, ['-C', repo, 'status', '--porcelain=v1', '-b', '--untracked-files=normal'], 5000);
    if (epoch !== gitEpoch) return;
    if (st.code !== 0) {
      gitState = gitBaseState({ repo: repoLabel, source, updatedAt: Date.now(), error: redactCommand((st.stderr || st.error || 'git status 失败').trim()).slice(0, 240) });
      return;
    }
    const lines = st.stdout.split(/\r?\n/).filter(Boolean);
    const head = lines.shift() || '';
    let branch = '', upstream = '', detached = false, ahead = 0, behind = 0;
    if (head.startsWith('## ')) {
      let h = head.slice(3).trim();
      const ab = h.match(/\[(.*?)\]/);
      if (ab) {
        const a = ab[1].match(/ahead (\d+)/); if (a) ahead = Number(a[1]);
        const b = ab[1].match(/behind (\d+)/); if (b) behind = Number(b[1]);
        h = h.replace(/\s*\[.*?\]\s*/g, ' ').trim();
      }
      if (h.startsWith('HEAD (no branch)')) { branch = '(detached)'; detached = true; }
      else {
        const parts = h.split('...');
        branch = (parts[0] || '').trim();
        upstream = (parts[1] || '').trim();
      }
    }
    const changes = lines.map((l) => ({ code: l.slice(0, 2), path: l.slice(3) }));
    const counts = { modified: 0, added: 0, deleted: 0, renamed: 0, untracked: 0, other: 0 };
    for (const c of changes) {
      if (c.code === '??') counts.untracked++;
      else if (c.code.includes('U')) counts.other++;
      else if (c.code.includes('R')) counts.renamed++;
      else if (c.code.includes('D')) counts.deleted++;
      else if (c.code.includes('A')) counts.added++;
      else if (c.code.includes('M') || c.code.includes('T')) counts.modified++;
      else counts.other++;
    }
    let commit = null;
    const lg = await run(GIT_EXE, ['-C', repo, 'log', '-1', '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s'], 3000);
    if (epoch !== gitEpoch) return;
    if (lg.code === 0 && lg.stdout.trim()) {
      const p = lg.stdout.trim().split('\x1f');
      commit = { hash: p[0], short: p[1], author: p[2], date: p[3], subject: p[4] || '' };
    }
    let operation = null;
    if (gitDir) {
      for (const [f, label] of [['MERGE_HEAD', 'merge'], ['REBASE_HEAD', 'rebase'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['BISECT_LOG', 'bisect']]) {
        if (fs.existsSync(path.join(gitDir, f))) { operation = label; break; }
      }
      if (!operation && fs.existsSync(path.join(gitDir, 'rebase-merge'))) operation = 'rebase';
      if (!operation && fs.existsSync(path.join(gitDir, 'rebase-apply'))) operation = 'rebase';
    }
    let dist = null;
    try {
      const di = fs.statSync(path.join(repo, 'dist', 'index.html'));
      dist = { path: 'dist/index.html', mtime: di.mtimeMs, size: di.size };
    } catch {}
    if (epoch !== gitEpoch) return;
    gitState = gitBaseState({
      ok: true, repo: repoLabel, source, error: null,
      branch, upstream, detached, ahead, behind,
      changes: changes.slice(0, 24), changeTotal: changes.length, counts, commit, operation, dist,
      updatedAt: Date.now(),
    });

    const key = `${branch}|${commit?.short || ''}|${changes.length}`;
    if (lastGitKey && lastGitKey !== key) {
      const old = lastGitKey.split('|');
      if (old[0] !== branch || old[1] !== (commit?.short || '')) {
        addEvent('git', `Git → ${branch || '?'} @ ${commit?.short || '—'}${changes.length ? ` · ${changes.length} 处改动` : ' · 工作区干净'}`);
      } else {
        addEvent('git', `Git 改动数 → ${changes.length}`);
      }
    }
    lastGitKey = key;
  } finally { gitBusy = false; }
}
function repoEditLock() {
  if (ENV_REPO) return '监测仓库由环境变量 TRACE_PANE_REPO 指定；请修改该环境变量后重启服务';
  if (CONFIG_REPO) return '监测仓库由 config.json 的 repo 指定；请修改该文件后重启服务';
  return '';
}
async function resolveGitRepoDir(input) {
  const raw = cleanRepoInput(input);
  if (!raw) return { ok: false, status: 400, error: '请输入 Git 仓库的文件夹路径' };
  if (raw.length > 512 || raw.includes('\0')) return { ok: false, status: 400, error: '仓库路径无效' };
  let abs = path.resolve(raw);
  try { if (!fs.statSync(abs).isDirectory()) throw new Error('not dir'); } catch { return { ok: false, status: 400, error: '目录不存在或不是文件夹，请检查路径后重试' }; }
  try { abs = fs.realpathSync.native ? fs.realpathSync.native(abs) : fs.realpathSync(abs); } catch {}
  const top = await run(GIT_EXE, ['-C', abs, 'rev-parse', '--show-toplevel'], 2500);
  if (top.code !== 0 || !top.stdout.trim()) return { ok: false, status: 400, error: '该目录不在 Git 仓库内（未找到 .git），请填写仓库根目录或其中任意子目录' };
  try {
    const topAbs = path.resolve(top.stdout.trim());
    if (!fs.statSync(topAbs).isDirectory()) throw new Error('not dir');
    return { ok: true, path: (fs.realpathSync.native ? fs.realpathSync.native(topAbs) : topAbs) };
  } catch { return { ok: false, status: 400, error: '无法解析该 Git 仓库的根目录' }; }
}
function persistLocalRepo(repoPath) {
  const next = { ...localConfig, repo: repoPath };
  const text = JSON.stringify(next, null, 2) + '\n';
  const tmpPath = `${LOCAL_CONFIG_PATH}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, text, 'utf8');
    try { fs.renameSync(tmpPath, LOCAL_CONFIG_PATH); }
    catch { fs.writeFileSync(LOCAL_CONFIG_PATH, text, 'utf8'); try { fs.unlinkSync(tmpPath); } catch {} }
  } catch (e) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw e;
  }
  localConfig = next;
  LOCAL_REPO = repoPath;
}
function applyRepoChange(repoPath, source) {
  REPO = repoPath;
  REPO_SOURCE = source;
  REPO_LABEL = repoPath ? (path.basename(repoPath.replace(/[\\/]+$/, '')) || 'repo') : null;
  gitDir = null;
  lastGitKey = null;
  gitEpoch += 1;
  gitState = gitBaseState({ configured: !!repoPath, repo: REPO_LABEL, source: REPO_SOURCE, updatedAt: 0, error: repoPath ? '尚未采集' : REPO_SETUP_HINT });
}

// ---------------------------------------------------------------- processes
const KIND_LABELS = { build: '构建', test: '测试', check: '检查', blender: 'Blender', compile: '编译', other: '任务', dev: '开发' };
const procState = { items: [], updatedAt: 0, error: null };
let procBusy = false;
let procFirstRun = true;
let lastProcMap = new Map();

const PS_PROC_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue';",
  "$OutputEncoding = [Text.Encoding]::UTF8; [Console]::OutputEncoding = [Text.Encoding]::UTF8;",
  "$pat = 'vite|tsc|esbuild|rollup|webpack|npm-cli|yarn|pnpm|bun|node_modules|scripts|blender|unittest|pytest|cargo|rustc|nvcc|cmake|make|msbuild|dotnet|gradle|mvn|go-build';",
  "$rows = Get-CimInstance Win32_Process -Filter \"Name='node.exe' OR Name='blender.exe' OR Name='python.exe' OR Name='cargo.exe' OR Name='rustc.exe' OR Name='nvcc.exe' OR Name='cl.exe' OR Name='esbuild.exe' OR Name='npm.exe'\" |",
  "  Where-Object { $_.CommandLine -and $_.CommandLine -match $pat -and $_.CommandLine -notmatch 'trace-pane' } |",
  "  ForEach-Object {",
  "    $gp = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue;",
  "    $cmd = [string]$_.CommandLine; $kind = 'other';",
  "    if ($_.Name -eq 'blender.exe') { $kind = 'blender' }",
  "    elseif ($cmd -match 'unittest|pytest|verify') { $kind = 'test' }",
  "    elseif ($_.Name -in @('cargo.exe','rustc.exe','nvcc.exe','cl.exe')) { $kind = 'compile' }",
  "    elseif ($cmd -match 'vite|build|tsc|esbuild|rollup|webpack') { $kind = 'build' }",
  "    elseif ($cmd -match 'node_modules|scripts') { $kind = 'check' };",
  "    $started = $null; if ($gp -and $gp.StartTime) { try { $started = $gp.StartTime.ToString('o') } catch {} };",
  "    [PSCustomObject]@{ pid = [int]$_.ProcessId; name = [string]$_.Name; command = $cmd; kind = $kind; memMB = $(if ($gp) { [math]::Round($gp.WorkingSet64 / 1MB, 1) } else { 0 }); cpuSec = $(if ($gp) { [math]::Round($gp.CPU, 1) } else { 0 }); startedAt = $started }",
  "  };",
  "if ($null -eq $rows) { '[]' } else { ConvertTo-Json -InputObject @($rows) -Compress -Depth 3 }",
].join(' ');

// 隐私脱敏：命令行里的绝对路径（含本机用户名 / 私有仓库目录）只保留末段文件名
function redactPath(p) {
  const parts = String(p).split(/[\\/]+/).filter(Boolean);
  const tail = parts[parts.length - 1] || '';
  return (p.includes('/') && !p.includes('\\')) ? '…/' + tail : '…\\' + tail;
}
function redactCommand(cmd) {
  if (!cmd) return '';
  let s = String(cmd).replace(/\s+/g, ' ').trim();
  s = s.replace(/"((?:[A-Za-z]:[\\/]|\\\\)[^"]+)"/g, (m, p) => '"' + redactPath(p) + '"');
  s = s.replace(/'((?:[A-Za-z]:[\\/]|\\\\)[^']+)'/g, (m, p) => '"' + redactPath(p) + '"');
  s = s.replace(/(^|[\s=])((?:[A-Za-z]:[\\/]|\\\\)[^\s"']+)/g, (m, pre, p) => pre + redactPath(p));
  s = s.replace(/(^|[\s=])(\/(?:home|Users|root|mnt|opt|var\/folders)\/[^\s"']+)/g, (m, pre, p) => pre + redactPath(p));
  return s;
}
function shortCmd(cmd) {
  if (!cmd) return '';
  let s = redactCommand(cmd);
  // strip common executable prefix noise（可能已被脱敏为 "…\node.exe"）
  s = s.replace(/^(?:"?(?:[A-Za-z]:\\|…\\|\\)[^"]*?)?(?:node|python|blender|npm|cargo|rustc|nvcc|esbuild)\.exe"?\s*/i, '');
  if (s.length > 150) s = s.slice(0, 147) + '…';
  return s || redactCommand(cmd).slice(0, 150);
}
async function sampleProcesses() {
  if (procBusy) return;
  procBusy = true;
  try {
    // CIM Win32_Process enumeration + powershell.exe cold start can take 5s+ on busy hosts; this runs off-request in background.
    const r = await run(PS_EXE, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_PROC_SCRIPT], 20000);
    if (r.code !== 0) {
      procState.error = (r.stderr || r.error || 'process probe failed').trim().slice(0, 200);
      return;
    }
    let text = r.stdout.trim();
    const start = text.indexOf('[');
    if (start > 0) text = text.slice(start);
    let data = [];
    try { data = JSON.parse(text || '[]'); } catch { data = []; }
    if (!Array.isArray(data)) data = data ? [data] : [];
    const items = data.map((p) => ({
      pid: Number(p.pid), name: String(p.name || ''), command: redactCommand(p.command), short: shortCmd(p.command),
      kind: String(p.kind || 'other'), memMB: Number(p.memMB) || 0, cpuSec: Number(p.cpuSec) || 0,
      startedAt: p.startedAt || null,
    })).sort((a, b) => {
      if (a.startedAt && b.startedAt) return String(a.startedAt).localeCompare(String(b.startedAt));
      return a.pid - b.pid;
    });
    const curMap = new Map(items.map((p) => [p.pid, p]));
    if (!procFirstRun) {
      for (const p of items) {
        if (!lastProcMap.has(p.pid)) {
          addEvent('task', `任务启动 · [${KIND_LABELS[p.kind] || p.kind}] ${p.short}`);
        }
      }
      for (const p of lastProcMap.values()) {
        if (!curMap.has(p.pid)) {
          addEvent('task', `任务结束 · ${p.short}`);
        }
      }
    }
    procFirstRun = false;
    lastProcMap = curMap;
    procState.items = items;
    procState.updatedAt = Date.now();
    procState.error = null;
  } catch (e) {
    procState.error = String(e.message || e).slice(0, 200);
  } finally { procBusy = false; }
}

// ---------------------------------------------------------------- pushed tasks
const tasks = new Map();
function pruneTasks() {
  const now = Date.now();
  for (const [id, t] of tasks) {
    if (t.status !== 'running' && now - t.updatedAt > 15 * 60 * 1000) tasks.delete(id);
    else if (now - t.updatedAt > 3 * 60 * 60 * 1000) tasks.delete(id);
  }
}
function handlePush(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'JSON object expected' };
  if (payload.clear) { tasks.clear(); addEvent('task', '已清空面板任务'); return { ok: true, tasks: [] }; }
  if (payload.remove) {
    const id = String(payload.remove);
    if (tasks.delete(id)) { addEvent('task', `已移除任务 · ${id}`); return { ok: true, removed: id }; }
    return { ok: false, error: 'task not found' };
  }
  const title = String(payload.task || payload.title || payload.name || '').trim();
  if (!title) return { ok: false, error: 'field "task" is required' };
  const id = String(payload.id || title);
  const prev = tasks.get(id);
  const now = Date.now();
  let progress = prev?.progress ?? 0;
  if (payload.progress !== undefined && payload.progress !== null && payload.progress !== '') {
    const n = Number(payload.progress);
    if (Number.isFinite(n)) progress = clamp(n, 0, 100);
  }
  let status = ['running', 'done', 'error'].includes(payload.status) ? payload.status : (payload.status === undefined && progress >= 100 ? 'done' : (prev?.status || 'running'));
  if (payload.status === undefined && progress >= 100) status = 'done';
  const t = {
    id, task: title, progress: round1(progress),
    stage: payload.stage !== undefined ? String(payload.stage) : (prev?.stage || ''),
    detail: payload.detail !== undefined ? String(payload.detail) : (prev?.detail || ''),
    status, createdAt: prev?.createdAt || now, updatedAt: now,
  };
  tasks.set(id, t);
  if (!prev) addEvent('task', `任务开始 · ${title}`);
  else if (prev.status !== t.status) addEvent('task', t.status === 'done' ? `任务完成 · ${title}` : t.status === 'error' ? `任务失败 · ${title}` : `任务恢复 · ${title}`);
  return { ok: true, task: t };
}

// ---------------------------------------------------------------- Doubao session metrics
// The code may live in an arbitrary clone / installed skill directory, while Doubao's workspace
// (and its .sessions trajectories) lives under `<Profile N>\.doubao\agent_mode\workspace`.
// Resolve them separately: env override -> legacy nested layout -> most recently active profile workspace.
const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const DEFAULT_DOUBAO_USER_DATA = path.join(LOCAL_APP_DATA, 'Doubao', 'User Data');
const WORKSPACE_DIR = (() => {
  if (process.env.DOUBAO_AGENT_WORKSPACE) return path.resolve(process.env.DOUBAO_AGENT_WORKSPACE);
  const m = /^(.+[\\/]\.doubao[\\/]agent_mode[\\/]workspace)(?:[\\/]|$)/i.exec(__dirname);
  if (m) return m[1];
  const userData = process.env.DOUBAO_USER_DATA_DIR || DEFAULT_DOUBAO_USER_DATA;
  let best = '', bestM = -1;
  try {
    for (const name of fs.readdirSync(userData)) {
      if (!/^Profile( |$)/i.test(name) && name !== 'Default') continue;
      const ws = path.join(userData, name, '.doubao', 'agent_mode', 'workspace');
      if (!fs.existsSync(ws)) continue;
      let mt = -1;
      try { mt = fs.statSync(path.join(ws, '.sessions')).mtimeMs; } catch { try { mt = fs.statSync(ws).mtimeMs; } catch {} }
      if (mt > bestM) { bestM = mt; best = ws; }
    }
  } catch {}
  return best || path.resolve(__dirname, '..');
})();
const SESSIONS_ROOT = process.env.DOUBAO_SESSIONS_DIR || path.join(WORKSPACE_DIR, '.sessions');
function discoverProfileDir() {
  // Env override first, then the profile that hosts this workspace, then the most recently active
  // Doubao profile under the standard User Data directory (works for any Profile N / custom user).
  if (process.env.DOUBAO_PROFILE_DIR) return path.resolve(process.env.DOUBAO_PROFILE_DIR);
  const hostsWorkspace = path.resolve(WORKSPACE_DIR, '..', '..', '..');
  if (fs.existsSync(path.join(hostsWorkspace, 'Local Storage')) || fs.existsSync(path.join(hostsWorkspace, 'IndexedDB'))) return hostsWorkspace;
  const userData = process.env.DOUBAO_USER_DATA_DIR || DEFAULT_DOUBAO_USER_DATA;
  let best = '', bestMtime = -1;
  try {
    for (const name of fs.readdirSync(userData)) {
      if (!/^Profile( |$)/i.test(name) && name !== 'Default') continue;
      const dir = path.join(userData, name);
      let mtime = -1;
      try { mtime = fs.statSync(path.join(dir, 'Local Storage', 'leveldb')).mtimeMs; } catch {}
      if (mtime < 0) { try { mtime = fs.statSync(path.join(dir, 'IndexedDB')).mtimeMs; } catch {} }
      if (mtime > bestMtime) { bestMtime = mtime; best = dir; }
    }
  } catch {}
  return best;
}
const DOUBAO_PROFILE_DIR = discoverProfileDir();
const DOUBAO_USER_DATA_DIR = process.env.DOUBAO_USER_DATA_DIR || (DOUBAO_PROFILE_DIR ? path.dirname(DOUBAO_PROFILE_DIR) : DEFAULT_DOUBAO_USER_DATA);
const LOCAL_STORAGE_DIR = process.env.DOUBAO_LOCAL_STORAGE_DIR || firstExisting([
  DOUBAO_PROFILE_DIR && path.join(DOUBAO_PROFILE_DIR, 'Local Storage', 'leveldb'),
], '');
const CHAT_IDB_DIR = process.env.DOUBAO_CHAT_IDB_DIR || firstExisting([
  DOUBAO_PROFILE_DIR && path.join(DOUBAO_PROFILE_DIR, 'IndexedDB', 'chrome_doubao-chat_0.indexeddb.leveldb'),
], '');
const FRONTEND_LOG_DIR = process.env.DOUBAO_FRONTEND_LOG_DIR || firstExisting([
  path.join(DOUBAO_USER_DATA_DIR, 'sdk_storage', 'log'),
], '');
function displaySourcePath(p, kind) {
  // Never expose the local username / profile directory in API payloads or persisted state.
  if (kind === 'fixture') return 'menu-fixture.json';
  if (kind === 'bundled') return 'models.json';
  return 'IndexedDB\\chrome_doubao-launcher_0.indexeddb.leveldb';
}

function doubaoModelLabel(key) {
  const raw = String(key || '').trim();
  const hit = findCatalogModel(raw);
  if (hit) return hit.name;
  const clean = raw.replace(/^person-/, '').replace(/-\d{6}$/, '');
  const m = /^deepseek-v(\d+)(?:-(\d+))?(?:-([a-z0-9-]+))?$/i.exec(clean);
  if (m) {
    const tailMap = { ga: 'GA', flash: 'Flash', pro: 'Pro', lite: 'Lite', mini: 'Mini', max: 'Max', thinking: 'Thinking' };
    const words = m[3]
      ? m[3].split('-').filter(Boolean).map((w) => tailMap[w.toLowerCase()] || (w[0].toUpperCase() + w.slice(1))).join(' ')
      : '';
    return `DeepSeek V${m[1]}${m[2] ? '.' + m[2] : ''}${words ? ' ' + words : ''}`;
  }
  return raw || null;
}

// Directory listings used on every snapshot (Local Storage folder, frontend log folder) are cached and
// invalidated by fs.watch events; a TTL safety net re-lists the folder even if a watch event is missed
// or fs.watch is unavailable. File contents are still read only when a file's size/mtime changed.
const FS_INDEX_FALLBACK_MS = 2000;
function cachedDirListing(state, dir, scanFn) {
  if (state.dir !== dir) {
    state.dir = dir; state.at = 0; state.dirty = true; state.value = null;
    if (state.watcher) { try { state.watcher.close(); } catch {} state.watcher = null; }
  }
  const now = Date.now();
  if (!state.watcher && dir) {
    try {
      const w = fs.watch(dir, { persistent: false }, () => { state.dirty = true; });
      w.on('error', () => { state.dirty = true; try { w.close(); } catch {} state.watcher = null; });
      state.watcher = w;
    } catch { state.watcher = null; }
  }
  if (state.dirty || !state.value || now - state.at > FS_INDEX_FALLBACK_MS || (!state.watcher && now - state.at > 250)) {
    state.value = scanFn();
    state.at = now;
    state.dirty = false;
  }
  return state.value;
}

// Doubao persists the selected model in Local Storage (`mode_select_value`). Read it directly, read-only.
// Per-file cache keyed by name:size:mtime: unchanged files are never re-read, only a file whose
// size/mtime changed is scanned again (the Local Storage folder can be several MB).
// Chromium stores Local Storage in a LevelDB: parse table/WAL blocks first (handles binary varints of any
// byte value), then fall back to a raw scan for synthetic/legacy fixtures.
const localModelCache = { sig: '', value: null };
const localModelFileCache = new Map();
const localModelListCache = { dir: null, at: 0, dirty: true, watcher: null, value: null };
// Doubao mirrors the selected model in Local Storage `mode_select_value` under the chat and/or launcher
// origin. Both are replicas of one logical setting: the LevelDB sequence number (last write wins) decides
// across origins — never let an older launcher value override a newer chat write via origin priority.
const LS_MODEL_ORIGINS = { 'chrome://doubao-chat': 2, 'chrome://doubao-launcher': 1 };
const LS_MODEL_KEY_TAIL = '\x00\x01mode_select_value';
function localStorageModelOrigin(ks) {
  if (!ks.startsWith('_') || !ks.endsWith(LS_MODEL_KEY_TAIL)) return null;
  const origin = ks.slice(1, ks.length - LS_MODEL_KEY_TAIL.length);
  return Object.prototype.hasOwnProperty.call(LS_MODEL_ORIGINS, origin) ? origin : null;
}
function validLocalModelKey(v) {
  const s = String(v == null ? '' : v).trim();
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(s) ? s : null;
}
function listLocalModelFiles() {
  return cachedDirListing(localModelListCache, LOCAL_STORAGE_DIR, () => {
    try {
      return fs.readdirSync(LOCAL_STORAGE_DIR)
        .filter((name) => /\.(ldb|log)$/i.test(name))
        .map((name) => {
          try {
            const p = path.join(LOCAL_STORAGE_DIR, name);
            const st = fs.statSync(p);
            return { name, path: p, size: st.size, mtimeMs: st.mtimeMs };
          } catch { return null; }
        })
        .filter(Boolean)
        .sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
    } catch { return []; }
  });
}
function decodeLocalStorageValue(buf) {
  if (!buf || !buf.length) return '';
  const body = buf.subarray(1);
  if (buf[0] === 0) return body.toString('utf16le').replace(/\u0000+$/, '');
  if (buf[0] === 1) return body.toString('latin1');
  return buf.toString('utf8');
}
// Returns the newest record per exact model-select key inside one file (including tombstones with type 0
// and key=null, so a newer deletion is never replaced by a stale value from a lower-seq record).
// Falls back to raw byte scanning for synthetic/legacy fixtures without valid LevelDB entries.
function scanLocalStorageModel(f) {
  try {
    const rows = f.path.toLowerCase().endsWith('.log') ? idbParseWal(fs.readFileSync(f.path)) : idbParseTable(f.path);
    const byKey = new Map();
    for (const r of rows) {
      const ks = r.key.toString('latin1');
      const origin = localStorageModelOrigin(ks);
      if (!origin) continue;
      const keyHex = r.key.toString('hex');
      const seq = Number(r.seq) || 0;
      const prev = byKey.get(keyHex);
      if (prev && prev.seq > seq) continue;
      const type = r.type === 1 ? 1 : 0;
      byKey.set(keyHex, {
        key: type === 1 && r.value ? validLocalModelKey(decodeLocalStorageValue(r.value)) : null,
        keyHex, origin, pri: LS_MODEL_ORIGINS[origin], seq, type,
        file: f.name, mtimeMs: f.mtimeMs,
      });
    }
    if (byKey.size) return [...byKey.values()];
  } catch {}
  // Fixture/legacy fallback: raw byte scan; tolerate arbitrary bytes between the key and the value.
  let s; try { s = fs.readFileSync(f.path).toString('latin1'); } catch { return []; }
  const found = [];
  for (const origin of ['chrome://doubao-launcher', 'chrome://doubao-chat']) {
    const shortOrigin = origin.replace('chrome://', '');
    const re = new RegExp(`${shortOrigin}[\\s\\S]{0,48}?mode_select_value[\\s\\S]{1,96}?(person-[a-z0-9.\\-]{4,80}|seed-[a-z0-9.\\-]{2,80}|[a-z][a-z0-9.\\-]{4,80})`, 'g');
    let key = null, m;
    while ((m = re.exec(s))) key = m[1];
    if (key) found.push({ key, keyHex: 'raw:' + origin, origin, pri: LS_MODEL_ORIGINS[origin], seq: 0, type: 1, file: f.name, mtimeMs: f.mtimeMs });
  }
  if (found.length) return found;
  let legacy = null, lm;
  const reOld = /mode_select_value[\x00-\x1f\x80-\xff:\x21]{1,24}?([a-z][a-z0-9.\-]{4,80})/g;
  while ((lm = reOld.exec(s))) legacy = lm[1];
  return legacy ? [{ key: legacy, keyHex: 'raw:legacy', origin: null, pri: 0, seq: 0, type: 1, file: f.name, mtimeMs: f.mtimeMs }] : [];
}
function readDoubaoModelSelection() {
  const now = Date.now();
  const files = listLocalModelFiles();
  const sig = files.map((f) => `${f.name}:${f.size}:${Math.round(f.mtimeMs)}`).join('|');
  if (sig && sig === localModelCache.sig && localModelCache.value) return localModelCache.value;

  // 1) Merge per exact LevelDB user key across all files: highest seq wins, tombstones suppress older values.
  //    Prune per-file cache entries for files that have rotated away.
  const liveNames = new Set(files.map((f) => f.name));
  for (const k of localModelFileCache.keys()) if (!liveNames.has(k)) localModelFileCache.delete(k);
  const byKeyHex = new Map();
  for (const f of files) {
    const fSig = `${f.size}:${Math.round(f.mtimeMs)}`;
    let ent = localModelFileCache.get(f.name);
    if (!ent || ent.sig !== fSig) {
      let found = [];
      try { found = scanLocalStorageModel(f); } catch {}
      ent = { sig: fSig, found };
      localModelFileCache.set(f.name, ent);
    }
    for (const c of ent.found) {
      const prev = byKeyHex.get(c.keyHex);
      if (!prev || c.seq > prev.seq ||
          (c.seq === prev.seq && (c.mtimeMs > prev.mtimeMs || (c.mtimeMs === prev.mtimeMs && c.pri >= prev.pri)))) {
        byKeyHex.set(c.keyHex, c);
      }
    }
  }
  // 2) Among surviving (non-deleted) origin keys, the most recent write (seq) wins; chat breaks exact ties.
  let pick = null;
  for (const c of byKeyHex.values()) {
    if (c.type !== 1 || !c.key) continue;
    if (!pick || c.seq > pick.seq ||
        (c.seq === pick.seq && (c.mtimeMs > pick.mtimeMs || (c.mtimeMs === pick.mtimeMs && c.pri >= pick.pri)))) {
      pick = c;
    }
  }
  const key = pick ? pick.key : null;
  const file = pick ? pick.file : null;
  const updatedAt = pick ? Math.round(pick.mtimeMs) : null;
  const origin = pick ? (pick.origin || null) : null;
  const hit = key ? findCatalogModel(key) : null;
  // Version identity is derived from the selected model itself (not only from a later sampled send):
  // key suffix `person-*-26MMDD` → MMDD, menu tag `NNNN 更新` → declared NNNN. Both may disagree (menu copy vs key date).
  const selVerM = key ? /-(\d{2})(\d{2})(\d{2})$/.exec(key) : null;
  const selKeyVersion = selVerM ? selVerM[2] + selVerM[3] : null;
  const selDeclM = hit ? /(?:^|\s)(\d{4})\s*更新/.exec((hit.tags || []).join(' ')) : null;
  const selDeclaredVersion = selDeclM ? selDeclM[1] : null;
  const value = key
    ? {
        available: true, key, label: hit ? hit.name : doubaoModelLabel(key),
        origin, keyVersion: selKeyVersion, declaredVersion: selDeclaredVersion,
        catalog: hit ? {
          family: hit.family, window: hit.window, windowLabel: hit.windowLabel,
          memoryProfile: hit.memoryProfile, tags: hit.tags, efforts: hit.efforts,
          defaultEffort: hit.defaultEffort, effortLevels: hit.effortLevels || [],
          defaultLevel: hit.defaultLevel ?? null, conversationModes: hit.conversationModes,
          retiring: hit.retiring === true, priceMultiplier: hit.priceMultiplier ?? null,
          isMode: Array.isArray(hit.efforts) && hit.family === '对话模式',
        } : null,
        source: 'doubao-localstorage', sourceLabel: '豆包本地模型选择（实读）',
        file, updatedAt, readAt: now,
      }
    : {
        available: false, key: null, label: null, origin: null, catalog: null, keyVersion: null, declaredVersion: null,
        source: 'doubao-localstorage', sourceLabel: '豆包本地模型选择（实读）',
        file: null, updatedAt: null, readAt: now,
        note: LOCAL_STORAGE_DIR ? '豆包本地存储中暂未找到 mode_select_value' : '未找到豆包本地存储目录',
      };
  localModelCache.sig = sig; localModelCache.value = value;
  return value;
}

// ---------------------------------------------------------------- Doubao frontend log: incremental scanner
// Tails the newest saman_frontend_*.log files by offset (cached in state/usage-log-cache.json) so steady-state
// reads only appended bytes. Extracts two Doubao-native records:
//   1) send events (message_send / before_message_sending): reasoning_effort, model_item_key, conversation id;
//   2) commerce_usage_data_v1 inside agent_runtime_chat_cmd_delivery: per-round real quota consumption.
const LOG_SCAN_PATH = path.join(STATE_DIR, 'usage-log-cache.json');
const LOG_SCAN_MAX_FILES = 14; // Doubao keeps daily frontend logs and prunes old ones itself; 14 caps work while covering normal retention
const LOG_SCAN_VERSION = 5; // bump when parser output changes so stale cached parses are rebuilt once
const USAGE_TYPE_LABELS = { gift: '活动赠送', trial: '体验套餐', dailyFree: '每日免费创作额度', waived: '已减免', paid: '付费额度', other: '其他' };

function pickLogStr(line, key) {
  const m = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`).exec(line);
  return m ? m[1] : null;
}
function pickLogNum(line, key) {
  const m = new RegExp(`"${key}":(\\d+)`).exec(line);
  return m ? Number(m[1]) : null;
}
function hashShort(s) {
  return crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
}

const logScan = {
  loaded: false,
  fileNames: [],
  files: new Map(),     // name -> { offset, partial(Buffer), size, mtimeMs }
  convSends: new Map(), // conversationId -> { count, seenAt: number[], last: sendRecord }
  lastSendAny: null,
  messages: new Map(),  // `${convId}|${messageId}` -> usage message (last update wins)
  msgConv: new Map(),   // query_message_id -> conversationId (from general_agent_message_id_mapping)
  ttftByConv: new Map(), // conversationId -> { samples: [{ t, ms, qid }], lastAt } (from e2e_message_trace end records)
  eventsSeen: 0,
  coverage: { firstAt: null, lastAt: null },
  scannedBytes: 0,
  filesOnDisk: 0,
  dirty: false,
  lastSaveAt: 0,
  lastError: null,
};
let logScanDedupe = false;

function classifyPkgType(label) {
  const s = String(label || '');
  if (/赠送/.test(s)) return 'gift';
  if (/体验/.test(s)) return 'trial';
  if (/每日免费|免费创作/.test(s)) return 'dailyFree';
  if (/减免/.test(s)) return 'waived';
  if (/充值|付费|余额|点数|现金|通用/.test(s)) return 'paid';
  return 'other';
}

function extractModelInfo(modelData) {
  const out = { modelKeys: [], modelNames: [] };
  if (!modelData || typeof modelData !== 'object') return out;
  const tp = modelData.tracking_params || modelData.trackingParams || {};
  // Live commerce_model_data_v1 carries model_keys inside tracking_params and model_names at the top level.
  const keys = Array.isArray(tp.model_keys) ? tp.model_keys : (Array.isArray(modelData.model_keys) ? modelData.model_keys : []);
  const names = Array.isArray(tp.model_names) ? tp.model_names : (Array.isArray(modelData.model_names) ? modelData.model_names : []);
  if (keys.length) out.modelKeys = keys.map(String);
  if (names.length) out.modelNames = names.map(String);
  return out;
}

function parseUsageMessage(usage, recv, convId, messageId, modelData) {
  const summary = usage && usage.summary && typeof usage.summary === 'object' ? usage.summary : {};
  const summaryLabel = String(summary.label || '').trim();
  const summaryValue = summary.value == null ? '' : String(summary.value).trim();
  const packages = [];
  const rawItems = Array.isArray(usage && usage.items) ? usage.items : [];
  for (const it of rawItems) {
    const rawLabel = String(it && it.label != null ? it.label : '').trim();
    const rawVal = it && it.value != null && String(it.value).trim() !== '' ? String(it.value).trim() : '';
    if (!rawLabel && !rawVal) continue;
    if (rawVal && /^\d+(?:\.\d+)?$/.test(rawVal)) {
      packages.push({ type: classifyPkgType(rawLabel), label: rawLabel.replace(/^本轮消耗/, ''), rawLabel, amount: Number(rawVal) });
    } else if (rawLabel) {
      // Multi-package rounds embed amounts inside the label, e.g. "本轮消耗活动赠送 73.94、体验套餐 5.86".
      let embedded = false;
      for (const part of rawLabel.split(/[、;；]/).map((s) => s.trim()).filter(Boolean)) {
        const m = /^(.*?)\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
        if (m && m[1]) { embedded = true; packages.push({ type: classifyPkgType(m[1]), label: m[1].trim().replace(/^本轮消耗/, ''), rawLabel: m[1].trim(), amount: Number(m[2]) }); }
      }
      if (!embedded) packages.push({ type: classifyPkgType(rawLabel), label: rawLabel.replace(/^本轮消耗/, ''), rawLabel, amount: null });
    }
  }
  const compact = Array.isArray(usage && usage.compact_items) ? usage.compact_items : [];
  const compactVal = compact[0] && compact[0].value != null ? String(compact[0].value).trim() : '';
  const compactType = compact[0] && compact[0].value_type != null ? String(compact[0].value_type) : '';
  let total = null;
  if (/^\d+(?:\.\d+)?$/.test(compactVal)) total = Number(compactVal);
  else if (/^\d+(?:\.\d+)?$/.test(summaryValue)) total = Number(summaryValue);
  const pkgSum = packages.reduce((a, p) => a + (p.amount || 0), 0);
  if (total == null && pkgSum > 0) total = round2(pkgSum);
  const zeroConsume = summaryLabel === '免费' || compactType === 'deminimis' || compactType === 'daily';
  if (total == null && zeroConsume) total = 0;
  if (total != null && pkgSum > 0 && total - pkgSum > 0.02) packages.push({ type: 'other', label: '未细分', rawLabel: '未细分', amount: round2(total - pkgSum) });
  const free = total === 0 || summaryLabel === '免费';
  const primary = packages.filter((p) => p.amount != null).sort((a, b) => b.amount - a.amount)[0] || packages[0] || null;
  const primaryType = primary ? primary.type : (zeroConsume ? 'dailyFree' : 'other');
  const models = extractModelInfo(modelData);
  return {
    convId: convId || '', messageId: messageId || '', recv: recv || 0, firstRecv: recv || 0, lastRecv: recv || 0, updates: 0,
    total, free, summaryLabel, compactType,
    primaryType, packages,
    fullText: String((usage && usage.full_text) || usage.compact_full_text || ''),
    modelKeys: models.modelKeys, modelNames: models.modelNames,
  };
}

function applyUsageEvent(recv, convId, messageId, usage, modelData) {
  if (!messageId && !convId) return;
  const key = `${convId || ''}|${messageId || ''}`;
  const prev = logScan.messages.get(key);
  if (prev && recv < prev.lastRecv) return; // ignore stale/out-of-order updates
  const msg = parseUsageMessage(usage, recv, convId, messageId, modelData);
  msg.key = key;
  msg.updates = (prev && prev.updates ? prev.updates : 0) + 1;
  msg.firstRecv = prev && prev.firstRecv ? Math.min(prev.firstRecv, recv) : recv;
  msg.lastRecv = recv;
  logScan.messages.set(key, msg);
  logScan.eventsSeen += 1;
  if (recv) {
    if (!logScan.coverage.firstAt || recv < logScan.coverage.firstAt) logScan.coverage.firstAt = recv;
    if (!logScan.coverage.lastAt || recv > logScan.coverage.lastAt) logScan.coverage.lastAt = recv;
  }
  if (logScan.messages.size > 600) {
    const sorted = [...logScan.messages.entries()].sort((a, b) => a[1].lastRecv - b[1].lastRecv);
    while (sorted.length > 500) { const [k] = sorted.shift(); logScan.messages.delete(k); }
  }
  logScan.dirty = true;
}

function applySendEvent(info) {
  const level = Number.isFinite(info.effortLevel) ? info.effortLevel : null;
  if (level == null && !info.modelKey) return;
  const rec = {
    conversationId: info.conversationId || '', sessionId: info.sessionId || '',
    modelKey: info.modelKey || null, modelName: info.modelName || '',
    effortLevel: level, modeType: info.modeType || '', pageRole: info.pageRole || '',
    sentAt: info.sentAt || 0, source: info.source || '',
  };
  if (rec.sentAt && (!logScan.lastSendAny || rec.sentAt >= logScan.lastSendAny.sentAt)) logScan.lastSendAny = rec;
  if (rec.conversationId && level != null) {
    const cur = logScan.convSends.get(rec.conversationId) || { count: 0, seenAt: [], last: null };
    if (!rec.sentAt || !cur.seenAt.includes(rec.sentAt)) {
      cur.count += 1;
      if (rec.sentAt) { cur.seenAt.push(rec.sentAt); if (cur.seenAt.length > 200) cur.seenAt.shift(); }
    }
    if (!cur.last || rec.sentAt >= cur.last.sentAt) cur.last = rec;
    logScan.convSends.set(rec.conversationId, cur);
    logScan.dirty = true;
  }
}

function applyFrontendTtft(convId, sample) {
  if (!convId || !sample || !sample.qid) return;
  const cur = logScan.ttftByConv.get(convId) || { samples: [], lastAt: 0 };
  if (cur.samples.some((s) => s.qid === sample.qid)) return;
  cur.samples.push({ t: sample.t || 0, ms: sample.ms, qid: sample.qid });
  cur.samples.sort((a, b) => (a.t || 0) - (b.t || 0));
  if (cur.samples.length > 24) cur.samples = cur.samples.slice(-24);
  cur.lastAt = Math.max(cur.lastAt || 0, sample.t || 0);
  logScan.ttftByConv.set(convId, cur);
  if (logScan.ttftByConv.size > 40) {
    const oldest = [...logScan.ttftByConv.entries()].sort((a, b) => (a[1].lastAt || 0) - (b[1].lastAt || 0))[0];
    if (oldest) logScan.ttftByConv.delete(oldest[0]);
  }
  logScan.dirty = true;
}

function parseLogTimestamp(line, fallbackMs) {
  const m = /(\d{2})(\d{2})\/(\d{2})(\d{2})(\d{2})\.(\d{3}):/.exec(String(line || '').slice(0, 120));
  if (!m) return 0;
  const year = new Date(Number.isFinite(fallbackMs) ? fallbackMs : Date.now()).getFullYear();
  return new Date(year, Number(m[1]) - 1, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime();
}

const EFFORT_ONLY_MODEL_NAMES = new Set(['自动', '低', '中', '高', '极高', '最高', 'auto']);
function loggedModelDisplayName(modelKey, rawName) {
  const raw = String(rawName || '').trim();
  const k = String(modelKey || '').trim();
  if (raw && !EFFORT_ONLY_MODEL_NAMES.has(raw)) return raw;
  const cat = k ? findCatalogModel(k) : null;
  if (cat && cat.name) return cat.name;
  return raw || (k ? doubaoModelLabel(k) : '');
}
function handleLogLine(line, fileMtimeMs) {
  if (line.includes('"eventName":"e2e_message_trace"') && line.includes('"metric_scene":"end"')) {
    const status = pickLogStr(line, 'status') || '';
    const ft = pickLogNum(line, 'first_token_receive_elapsed_ms');
    const qid = pickLogStr(line, 'query_message_id') || '';
    if (status === 'success' && qid && ft != null && ft > 0 && ft <= 600000) {
      const convId = logScan.msgConv.get(qid) || '';
      if (convId) applyFrontendTtft(convId, { t: parseLogTimestamp(line, fileMtimeMs), ms: Math.round(ft), qid });
    }
    return;
  }
  if (line.includes('"eventName":"general_agent_message_id_mapping"')) {
    const convId = pickLogStr(line, 'conversationId') || '';
    const messageId = pickLogStr(line, 'message_id') || '';
    if (convId && messageId) {
      logScan.msgConv.set(messageId, convId);
      while (logScan.msgConv.size > 1500) logScan.msgConv.delete(logScan.msgConv.keys().next().value);
      logScan.dirty = true;
    }
    return;
  }
  if (line.includes('commerce_usage_data_v1')) {
    const m = /"commerce_usage_data_v1":"((?:[^"\\]|\\.)*)"/.exec(line);
    if (m) {
      let usage = null;
      try { usage = JSON.parse(JSON.parse('"' + m[1] + '"')); } catch { usage = null; }
      if (usage && typeof usage === 'object') {
        const recv = pickLogNum(line, 'receivedAtMs') || 0;
        const convId = pickLogStr(line, 'conv_id') || '';
        const msgId = pickLogStr(line, 'message_id') || '';
        let modelData = null;
        const md = /"commerce_model_data_v1":"((?:[^"\\]|\\.)*)"/.exec(line);
        if (md) { try { modelData = JSON.parse(JSON.parse('"' + md[1] + '"')); } catch {} }
        applyUsageEvent(recv, convId, msgId, usage, modelData);
      }
    }
    return;
  }
  if (/"eventName":"(before_message_sending|message_send)"/.test(line)) {
    const effortRaw = (pickLogStr(line, 'reasoning_effort') ?? String(pickLogNum(line, 'reasoning_effort') ?? '')).trim();
    const level = effortRaw === '' ? NaN : Number(effortRaw);
    const sendKey = pickLogStr(line, 'model_item_key') || '';
    // 豆包偶尔会写一条字段残缺的精简 before_message_sending（只有 model_item_key 没有 reasoning_effort，或反之）。
    // 这类事件不能覆盖上一条完整发送记录，否则思考强度会变成「档位 0」、模型名变空；直接忽略。
    if (Number.isFinite(level) && sendKey) {
      applySendEvent({
        conversationId: pickLogStr(line, 'conversation_id') || '',
        sessionId: pickLogStr(line, 'chat_session_id') || '',
        modelKey: sendKey,
        modelName: loggedModelDisplayName(sendKey, pickLogStr(line, 'model_name')),
        effortLevel: level,
        modeType: pickLogStr(line, 'mode_type') || '',
        pageRole: pickLogStr(line, 'page_role') || '',
        sentAt: pickLogNum(line, 'query_send_timestamp') || pickLogNum(line, 'receivedAtMs') || 0,
        source: line.includes('before_message_sending') ? 'before_message_sending' : 'message_send',
      });
    }
  }
}

const frontendLogListCache = { dir: null, at: 0, dirty: true, watcher: null, value: null };
function listFrontendLogFiles() {
  if (!FRONTEND_LOG_DIR) return { files: [], total: 0 };
  return cachedDirListing(frontendLogListCache, FRONTEND_LOG_DIR, () => {
    try {
      const names = fs.readdirSync(FRONTEND_LOG_DIR).filter((name) => /^saman_frontend_.*\.log$/i.test(name));
      const all = names
        .map((name) => {
          try {
            const p = path.join(FRONTEND_LOG_DIR, name);
            const st = fs.statSync(p);
            return st.size > 0 ? { name, path: p, size: st.size, mtimeMs: st.mtimeMs } : null;
          } catch { return null; }
        })
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name) || a.mtimeMs - b.mtimeMs);
      return { files: all.slice(-LOG_SCAN_MAX_FILES), total: names.length };
    } catch { return { files: [], total: 0 }; }
  });
}

function resetLogScanData(keepNames) {
  logScan.files.clear();
  logScan.convSends.clear();
  logScan.messages.clear();
  logScan.msgConv.clear();
  logScan.ttftByConv.clear();
  logScan.lastSendAny = null;
  logScan.eventsSeen = 0;
  logScan.coverage = { firstAt: null, lastAt: null };
  logScan.scannedBytes = 0;
  logScan.lastError = null;
  if (keepNames) logScan.fileNames = keepNames;
}

function loadLogScanCache() {
  try {
    const d = JSON.parse(fs.readFileSync(LOG_SCAN_PATH, 'utf8'));
    if (!d || Number(d.version) !== LOG_SCAN_VERSION || !Array.isArray(d.fileNames) || !Array.isArray(d.messages)) { resetLogScanData([]); return; }
    logScan.fileNames = d.fileNames.slice();
    for (const f of Array.isArray(d.files) ? d.files : []) {
      if (!f || !f.name) continue;
      logScan.files.set(f.name, {
        offset: Number(f.offset) || 0, size: Number(f.size) || 0, mtimeMs: Number(f.mtimeMs) || 0,
        partial: f.partialB64 ? Buffer.from(String(f.partialB64), 'base64') : Buffer.alloc(0),
      });
    }
    for (const row of Array.isArray(d.convSends) ? d.convSends : []) {
      if (!Array.isArray(row) || row.length !== 2) continue;
      const v = row[1] || {};
      logScan.convSends.set(String(row[0]), { count: Number(v.count) || 0, seenAt: Array.isArray(v.seenAt) ? v.seenAt : [], last: v.last || null });
    }
    logScan.lastSendAny = d.lastSendAny || null;
    for (const m of d.messages) { if (m && m.key) logScan.messages.set(String(m.key), m); }
    for (const row of Array.isArray(d.msgConv) ? d.msgConv : []) {
      if (Array.isArray(row) && row.length === 2 && row[0] && row[1]) logScan.msgConv.set(String(row[0]), String(row[1]));
    }
    for (const row of Array.isArray(d.ttftByConv) ? d.ttftByConv : []) {
      if (!Array.isArray(row) || row.length !== 2 || !row[0]) continue;
      const v = row[1] || {};
      const samples = (Array.isArray(v.samples) ? v.samples : [])
        .filter((s) => s && Number.isFinite(Number(s.ms)) && s.qid)
        .map((s) => ({ t: Number(s.t) || 0, ms: Number(s.ms), qid: String(s.qid) }));
      logScan.ttftByConv.set(String(row[0]), { samples: samples.slice(-24), lastAt: Number(v.lastAt) || 0 });
    }
    logScan.eventsSeen = Number(d.eventsSeen) || 0;
    logScan.coverage = { firstAt: d.coverage?.firstAt ?? null, lastAt: d.coverage?.lastAt ?? null };
    logScan.scannedBytes = Number(d.scannedBytes) || 0;
  } catch { resetLogScanData([]); }
}

function saveLogScanCache() {
  try {
    const msgs = [...logScan.messages.values()].sort((a, b) => a.lastRecv - b.lastRecv).slice(-500);
    const sends = [...logScan.convSends.entries()].sort((a, b) => ((b[1].last && b[1].last.sentAt) || 0) - ((a[1].last && a[1].last.sentAt) || 0)).slice(0, 100);
    fs.writeFileSync(LOG_SCAN_PATH, JSON.stringify({
      version: LOG_SCAN_VERSION, savedAt: Date.now(), fileNames: logScan.fileNames,
      files: [...logScan.files.entries()].map(([name, e]) => ({ name, offset: e.offset, size: e.size, mtimeMs: e.mtimeMs, partialB64: e.partial.length ? e.partial.toString('base64') : '' })),
      convSends: sends, lastSendAny: logScan.lastSendAny, messages: msgs,
      msgConv: [...logScan.msgConv.entries()].slice(-1500),
      ttftByConv: [...logScan.ttftByConv.entries()].sort((a, b) => (b[1].lastAt || 0) - (a[1].lastAt || 0)).slice(0, 40),
      eventsSeen: logScan.eventsSeen, coverage: logScan.coverage, scannedBytes: logScan.scannedBytes,
    }));
  } catch {}
}

// Incremental scan: only appended bytes of the newest log files are read; unchanged files cost one stat.
function scanFrontendLogs() {
  if (!FRONTEND_LOG_DIR) return;
  if (logScanDedupe) return; // getSnapshot already scanned the log tail for this request
  if (!logScan.loaded) { logScan.loaded = true; loadLogScanCache(); }
  const { files, total } = listFrontendLogFiles();
  logScan.filesOnDisk = total;
  const names = files.map((f) => f.name);
  if (names.join(',') !== logScan.fileNames.join(',')) {
    resetLogScanData(names); // new log day or rotation: rebuild from the files currently on disk
  }
  let changed = false;
  for (const f of files) {
    let ent = logScan.files.get(f.name);
    if (!ent) { ent = { offset: 0, partial: Buffer.alloc(0), size: 0, mtimeMs: 0 }; logScan.files.set(f.name, ent); }
    if (f.size < ent.offset) { ent.offset = 0; ent.partial = Buffer.alloc(0); changed = true; }
    if (f.size === ent.offset) { ent.size = f.size; ent.mtimeMs = f.mtimeMs; continue; }
    let fd;
    try {
      fd = fs.openSync(f.path, 'r');
      const CHUNK = 8 * 1024 * 1024;
      let pos = ent.offset;
      let pending = ent.partial;
      while (pos < f.size) {
        const len = Math.min(CHUNK, f.size - pos);
        const buf = Buffer.allocUnsafe(len);
        const n = fs.readSync(fd, buf, 0, len, pos);
        if (n <= 0) break;
        pos += n;
        logScan.scannedBytes += n;
        changed = true;
        const chunk = pending.length ? Buffer.concat([pending, buf.subarray(0, n)]) : buf.subarray(0, n);
        let start = 0;
        for (let i = 0; i < chunk.length; i++) {
          if (chunk[i] !== 0x0a) continue;
          const seg = chunk.subarray(start, i);
          if (seg.length > 24 && (seg.includes('commerce_usage_data_v1') || seg.includes('before_message_sending') || seg.includes('"eventName":"message_send"') || seg.includes('"eventName":"e2e_message_trace"') || seg.includes('"eventName":"general_agent_message_id_mapping"'))) {
            handleLogLine(seg.toString('utf8'), f.mtimeMs);
          }
          start = i + 1;
        }
        pending = Buffer.from(chunk.subarray(start));
        if (pending.length > 32 * 1024 * 1024) pending = Buffer.alloc(0);
      }
      ent.offset = pos;
      ent.partial = pending;
      ent.size = f.size;
      ent.mtimeMs = f.mtimeMs;
    } catch (e) {
      logScan.lastError = String(e.message || e).slice(0, 200);
    } finally {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    }
  }
  if (changed && Date.now() - logScan.lastSaveAt > 4000) { logScan.lastSaveAt = Date.now(); logScan.dirty = false; saveLogScanCache(); }
}

function publicUsageMessage(m) {
  if (!m) return null;
  return {
    messageId: m.messageId, convId: m.convId, recv: m.lastRecv, firstRecv: m.firstRecv, updates: m.updates,
    total: m.total, free: m.free, summaryLabel: m.summaryLabel, primaryType: m.primaryType,
    primaryTypeLabel: USAGE_TYPE_LABELS[m.primaryType] || '其他',
    packages: (m.packages || []).map((p) => ({ type: p.type, typeLabel: USAGE_TYPE_LABELS[p.type] || '其他', label: p.label, amount: p.amount })),
    fullText: m.fullText || '', modelNames: m.modelNames || [], modelKeys: m.modelKeys || [],
  };
}

function buildUsageAggregate(list) {
  const byType = { gift: 0, trial: 0, dailyFree: 0, waived: 0, paid: 0, other: 0 };
  const typeCounts = {};
  let total = 0, chargedCount = 0, freeCount = 0, unknownCount = 0, latest = null, latestCharged = null;
  for (const m of list) {
    if (m.total == null) unknownCount++;
    else { total += m.total; if (m.total > 0) chargedCount++; else freeCount++; }
    for (const p of m.packages || []) {
      if (p.amount == null) continue;
      byType[p.type] = round2((byType[p.type] || 0) + p.amount);
      typeCounts[p.type] = (typeCounts[p.type] || 0) + 1;
    }
    if (!latest || m.lastRecv >= latest.lastRecv) latest = m;
    if (m.total != null && m.total > 0 && (!latestCharged || m.lastRecv >= latestCharged.lastRecv)) latestCharged = m;
  }
  const types = Object.keys(USAGE_TYPE_LABELS)
    .filter((t) => (byType[t] || 0) > 0 || (typeCounts[t] || 0) > 0)
    .map((t) => ({ type: t, label: USAGE_TYPE_LABELS[t], amount: round2(byType[t] || 0), count: typeCounts[t] || 0 }));
  return { messageCount: list.length, chargedCount, freeCount, unknownCount, total: round2(total), byType, types, latest: publicUsageMessage(latest), latestCharged: publicUsageMessage(latestCharged) };
}

function buildUsageSnapshot(cid, now = Date.now()) {
  scanFrontendLogs();
  const all = [...logScan.messages.values()];
  const curList = cid ? all.filter((m) => m.convId === cid) : [];
  let latestAny = null;
  for (const m of all) if (!latestAny || m.lastRecv >= latestAny.lastRecv) latestAny = m;
  const latest = publicUsageMessage(latestAny);
  if (latest) latest.outsideCurrent = !cid || latest.convId !== cid;
  const filesOnDisk = logScan.filesOnDisk;
  return {
    available: logScan.eventsSeen > 0,
    real: true, estimated: false,
    source: 'doubao-frontend-log-commerce', sourceLabel: '豆包前端日志 commerce_usage_data_v1（实读）',
    current: { convId: cid || null, ...buildUsageAggregate(curList) },
    latest,
    coverage: {
      files: logScan.fileNames.slice(), fileCount: logScan.fileNames.length,
      filesOnDisk, maxFiles: LOG_SCAN_MAX_FILES,
      firstAt: logScan.coverage.firstAt, lastAt: logScan.coverage.lastAt,
      messageCount: logScan.messages.size, eventUpdates: logScan.eventsSeen, scannedBytes: logScan.scannedBytes,
    },
    typeLabels: USAGE_TYPE_LABELS,
    balance: { available: false, label: '真实余额 · 本地不可读（日志不含余额）', note: '豆包前端日志只记录每轮消耗事件（commerce_usage_data_v1），不含账户余额字段；本机 subscription / discount 缓存库为空，/alice/commerce 余额与配额汇总接口只在日志里留下超时/请求记录、没有响应值落盘。请在豆包「额度管理 / 常用-用量」查看真实余额。' },
    lastError: logScan.lastError,
    lastScanAt: now,
    note: '实读豆包前端日志 agent_runtime_chat_cmd_delivery 中的 commerce_usage_data_v1：同一 message_id 的多次进度更新按最新值合并去重（忽略更早的乱序旧值），按 conv_id 归属会话并按消耗类型（活动赠送 / 体验套餐 / 每日免费创作额度 / 已减免 / 付费）拆分。「最近计费轮消耗」取本会话最近一条计费轮；若其后还有免费/减免消息会单独标注。免费/减免轮记 0 点；「已减免」按日志原值记名义减免点数（不扣账户余额、不计入累计消耗）。只覆盖本机保留的前端日志文件（豆包按天滚动、旧文件由客户端自行清理；后端 saman_*.log 不含额度事件），不是账单接口。',
  };
}

// ---------------------------------------------------------------- 剩余额度（套餐 / 赠送）
// 豆包不把「剩余额度」写进任何本地文件：前端日志 commerce_usage_data_v1 只有每轮消耗，Local Storage / IndexedDB 也没有余额字段。
// 本机唯一可见的真值在豆包「订阅与额度管理」弹窗（头像菜单 → 可用额度）的渲染文本里：「可用额度 1,719 套餐 1,521 赠送 198」。
// 这里用 Windows UI Automation 只读枚举豆包进程窗口的文本（不注入、不点击、不读取凭证、不联网）；读到即记为实读锚点并持久化，
// 之后用前端日志里晚于锚点的真实消耗按池扣减（扣减部分明确标注为估算），不会用推测值冒充接口直连余额。
const QUOTA_BALANCE_PATH = path.join(STATE_DIR, 'quota-balance.json');
const QUOTA_PROBE_DISABLED = process.env.TRACE_PANE_DISABLE_QUOTA_PROBE === '1';
const QUOTA_PROBE_EVERY_MS = 12000; // 上次探针读到弹窗：常驻低频自动刷新
const QUOTA_PROBE_EVERY_MISS_MS = 20000; // 上次没读到弹窗：降低轮询频率
const QUOTA_PROBE_TIMEOUT_MS = 9000;
const quotaProbe = { loaded: false, anchor: null, lastProbeAt: 0, lastProbeOk: false, lastReason: '', probing: null };

// 纯 ASCII 的 UI Automation 只读脚本（经 pwsh -EncodedCommand 以 UTF-16LE 传入，避免中文在命令行编码往返里被破坏）。
// 「套餐」「赠送」用 [char] 码位拼出：0x5957=套 0x9910=餐；0x8d60=赠 0x9001=送。只读取窗口内文本控件的 Name，不点击、不写任何东西。
const QUOTA_UIA_PS = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$tc = [string][char]0x5957 + [string][char]0x9910
$gc = [string][char]0x8d60 + [string][char]0x9001
$ids = @(Get-Process -Name Doubao -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
if ($ids.Count -eq 0) { Write-Output '{"ok":false,"reason":"no-doubao-process"}'; exit 0 }
$root = [System.Windows.Automation.AutomationElement]::RootElement
$tops = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$hit = ''
foreach ($w in $tops) {
  if ($ids -notcontains $w.Current.ProcessId) { continue }
  if ($w.Current.ClassName -notlike 'Chrome_WidgetWin*') { continue }
  $all = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $flat = New-Object System.Collections.Generic.List[string]
  foreach ($c in $all) {
    try {
      $n = $c.Current.Name
      if ($n) { $t = $n.Trim(); if ($t) { $flat.Add($t) } }
    } catch {}
  }
  for ($i = 2; $i -lt $flat.Count - 2; $i++) {
    if ($flat[$i] -ne $tc) { continue }
    $tot = $flat[$i - 1] -replace ',', ''
    $plan = $flat[$i + 1] -replace ',', ''
    $gname = $flat[$i + 2]
    $gift = $flat[$i + 3] -replace ',', ''
    if ($gname -eq $gc -and $tot -match '^[0-9]+([.][0-9]+)?$' -and $plan -match '^[0-9]+([.][0-9]+)?$' -and $gift -match '^[0-9]+([.][0-9]+)?$') {
      $hit = '{"ok":true,"total":' + $tot + ',"plan":' + $plan + ',"gift":' + $gift + '}'
      break
    }
  }
  if ($hit) { break }
}
if ($hit) { Write-Output $hit } else { Write-Output '{"ok":false,"reason":"quota-page-not-open"}' }
`;

function quotaProbeEnabled() {
  return process.platform === 'win32' && !QUOTA_PROBE_DISABLED;
}

function loadQuotaAnchor() {
  if (quotaProbe.loaded) return;
  quotaProbe.loaded = true;
  try {
    const raw = JSON.parse(fs.readFileSync(QUOTA_BALANCE_PATH, 'utf8'));
    const nums = raw ? [raw.totalRemaining, raw.planRemaining, raw.giftRemaining].map(Number) : [];
    if (nums.length === 3 && nums.every((v) => Number.isFinite(v) && v >= 0) && Number(raw.readAt) > 0) {
      quotaProbe.anchor = { totalRemaining: nums[0], planRemaining: nums[1], giftRemaining: nums[2], readAt: Number(raw.readAt), source: 'doubao-quota-page-uia' };
    }
  } catch {}
}

function saveQuotaAnchor() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(QUOTA_BALANCE_PATH, JSON.stringify({ ...quotaProbe.anchor, savedAt: Date.now() }, null, 2));
  } catch {}
}

async function probeQuotaBalanceOnce() {
  if (!quotaProbeEnabled()) return { ok: false, reason: 'probe-unavailable' };
  if (quotaProbe.probing) return quotaProbe.probing;
  quotaProbe.probing = (async () => {
    let out = { ok: false, reason: 'no-output' };
    try {
      const enc = Buffer.from(QUOTA_UIA_PS, 'utf16le').toString('base64');
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], QUOTA_PROBE_TIMEOUT_MS);
      const text = `${r.stdout || ''}\n${r.stderr || ''}`;
      const m = /\{"ok":(?:true|false)[^}]*\}/.exec(text);
      if (m) { try { out = JSON.parse(m[0]); } catch {} }
      if (out.ok) {
        const anchor = { totalRemaining: Number(out.total), planRemaining: Number(out.plan), giftRemaining: Number(out.gift), readAt: Date.now(), source: 'doubao-quota-page-uia' };
        if ([anchor.totalRemaining, anchor.planRemaining, anchor.giftRemaining].every((v) => Number.isFinite(v) && v >= 0)) {
          quotaProbe.anchor = anchor;
          saveQuotaAnchor();
          quotaProbe.lastReason = '';
        } else out = { ok: false, reason: 'bad-numbers' };
      } else quotaProbe.lastReason = String(out.reason || 'unparsed').slice(0, 60);
    } catch (e) {
      out = { ok: false, reason: String((e && e.message) || e).slice(0, 80) };
      quotaProbe.lastReason = out.reason;
    } finally {
      quotaProbe.lastProbeAt = Date.now();
      quotaProbe.lastProbeOk = !!out.ok;
      quotaProbe.probing = null;
    }
    return out;
  })();
  return quotaProbe.probing;
}

// 在快照接口里按门控间隔触发（不 await）：探针是异步的，接口响应不被它阻塞。
function maybeProbeQuotaBalance(now = Date.now()) {
  if (!quotaProbeEnabled() || quotaProbe.probing) return;
  const gap = quotaProbe.lastProbeOk ? QUOTA_PROBE_EVERY_MS : QUOTA_PROBE_EVERY_MISS_MS;
  if (!quotaProbe.lastProbeAt || now - quotaProbe.lastProbeAt >= gap) {
    quotaProbe.lastProbeAt = now;
    probeQuotaBalanceOnce().catch(() => null);
  }
}

function buildQuotaBalanceSnapshot(now = Date.now()) {
  loadQuotaAnchor();
  const anchor = quotaProbe.anchor;
  const out = {
    available: false, estimated: false, exact: false, source: 'doubao-quota-page-uia',
    sourceLabel: '豆包「订阅与额度管理」弹窗（Windows UI Automation 只读）',
    entryPath: '豆包左下头像菜单 → 可用额度（弹窗标题「订阅与额度管理」）',
    probeEnabled: quotaProbeEnabled(), probeOk: quotaProbe.lastProbeOk, probeReason: quotaProbe.lastReason || '',
    readAt: anchor ? anchor.readAt : null,
    totalRemaining: null, planRemaining: null, giftRemaining: null,
    anchor: anchor ? { totalRemaining: anchor.totalRemaining, planRemaining: anchor.planRemaining, giftRemaining: anchor.giftRemaining, readAt: anchor.readAt } : null,
    sinceRead: null,
    label: '', note: '',
  };
  if (!anchor) {
    if (!quotaProbeEnabled()) {
      out.label = '剩余额度 · 当前环境不支持只读（仅 Windows 本机可读豆包弹窗）';
      out.note = '剩余额度不落盘：只存在于豆包「订阅与额度管理」弹窗（头像菜单 → 可用额度）的渲染文本里。轨迹窗只在 Windows 本机上用 UI Automation 只读该弹窗；当前环境不是 Windows 或探针被禁用，因此不读、不估算、不编造。';
      return out;
    }
    out.label = '剩余额度 · 尚未读到（在豆包打开「订阅与额度管理」弹窗后自动实读）';
    out.note = '豆包不把剩余额度写入本地磁盘：前端日志 commerce_usage_data_v1 只记录每轮消耗，Local Storage / IndexedDB 也没有余额字段。轨迹窗以 Windows UI Automation 只读豆包「头像菜单 → 可用额度」弹窗渲染出的「套餐 / 赠送」数字（本机只读、不点击、不联网）；读到后记下实读时间与基数，未读到前如实标注，不估算、不编造。';
    return out;
  }
  const since = { messages: 0, total: 0, plan: 0, gift: 0, other: 0 };
  for (const m of logScan.messages.values()) {
    if (!m || m.total == null || m.total <= 0) continue;
    if (!(Number(m.lastRecv) > anchor.readAt)) continue;
    since.messages += 1;
    let pk = 0;
    for (const p of m.packages || []) {
      if (p.amount == null) continue;
      pk += p.amount;
      if (p.type === 'gift') since.gift += p.amount;
      else if (p.type === 'trial' || p.type === 'paid') since.plan += p.amount;
      else since.other += p.amount;
    }
    if (m.total - pk > 0) since.other += m.total - pk;
    since.total += m.total;
  }
  const planUsed = round2(since.plan), giftUsed = round2(since.gift), otherUsed = round2(since.other);
  const deducted = round2(planUsed + giftUsed);
  const exact = since.messages === 0;
  out.available = true;
  out.exact = exact;
  out.estimated = !exact;
  out.readAt = anchor.readAt;
  out.totalRemaining = round2(Math.max(0, anchor.totalRemaining - deducted));
  out.planRemaining = round2(Math.max(0, anchor.planRemaining - planUsed));
  out.giftRemaining = round2(Math.max(0, anchor.giftRemaining - giftUsed));
  out.sinceRead = { messages: since.messages, total: round2(since.total), plan: planUsed, gift: giftUsed, other: otherUsed, deducted };
  out.label = exact ? '剩余额度 · 豆包「订阅与额度管理」实读' : '剩余额度 · 实读基数 + 其后日志消耗扣减（估算）';
  const at = new Date(anchor.readAt).toLocaleTimeString('zh-CN', { hour12: false });
  out.note = `实读基数取自豆包「订阅与额度管理」弹窗（头像菜单 → 可用额度）：合计 ${anchor.totalRemaining} · 套餐 ${anchor.planRemaining} · 赠送 ${anchor.giftRemaining}（读到于 ${at}）` +
    (exact
      ? '；其后日志里暂无新的计费消耗，数字与弹窗一致。'
      : `；其后日志里新增 ${since.messages} 条计费消耗 ${round2(since.total)} 点，按池扣减（活动赠送 → 赠送池；体验套餐 / 付费额度 → 套餐池）后为 合计 ${out.totalRemaining} · 套餐 ${out.planRemaining} · 赠送 ${out.giftRemaining}——这部分是本地估算，不是服务端实时余额。`) +
    (otherUsed > 0 ? `另有 ${otherUsed} 点未归类消耗（每日免费创作额度 / 其他）未计入扣减。` : '') +
    (Math.abs(anchor.totalRemaining - (anchor.planRemaining + anchor.giftRemaining)) > 0.009 ? ' 弹窗里「可用额度」合计与套餐 + 赠送不相等，如实保留原值。' : '') +
    ' 重新打开该弹窗会自动刷新为新的实读基数。';
  return out;
}

function buildFrontendTtftSnapshot(convId, now = Date.now()) {
  scanFrontendLogs();
  const cur = convId ? logScan.ttftByConv.get(convId) : null;
  const samples = cur ? cur.samples.slice(-16) : [];
  const avgMs = samples.length ? Math.round(samples.reduce((a, b) => a + b.ms, 0) / samples.length) : null;
  const last = samples.length ? samples[samples.length - 1] : null;
  return {
    available: samples.length > 0,
    real: true, estimated: false,
    source: 'doubao-frontend-log-e2e-ttft', sourceLabel: '豆包前端日志实读',
    metric: 'e2e_message_trace.first_token_receive_elapsed_ms',
    conversationId: convId || null,
    samples: samples.map((s) => ({ t: s.t, ms: s.ms })),
    count: samples.length, lastMs: last ? last.ms : null, avgMs,
    lastAt: last ? last.t : null, updatedAt: now,
    note: samples.length
      ? '首字延迟取自豆包前端日志 e2e_message_trace 的 first_token_receive_elapsed_ms（真实首字耗时，非本地轨迹间隔估算）；记录在完整回合结束时落盘，当前进行中的回合尚未计入。'
      : '当前会话暂无已完成的前端首字耗时记录（e2e_message_trace 在完整回合结束时落盘）；回退显示本地轨迹估算。',
  };
}

function readFrontendSendHistory(cid) {
  scanFrontendLogs();
  const file = logScan.fileNames.length ? logScan.fileNames[logScan.fileNames.length - 1] : null;
  if (!cid) return { available: false, file, last: null, recentSends: 0 };
  const rec = logScan.convSends.get(cid);
  if (!rec || !rec.last) return { available: false, file, last: null, recentSends: rec ? rec.count : 0 };
  return { available: true, file, last: rec.last, recentSends: rec.count };
}

// Normalize model keys/names across sources: catalog keys look like person-deepseek-v4-1-flash-261017,
// billing keys look like deepseek-v4.1-flash, and labels look like "DeepSeek V4.1 Flash".
function normalizeModelToken(v) {
  return String(v == null ? '' : v).trim().toLowerCase()
    .replace(/^person[_-]?/, '')
    .replace(/[-_.]?\d{6}$/, '')
    .replace(/[^a-z0-9]+/g, '');
}
function modelTokenSet(keys, names) {
  const out = new Set();
  const push = (v) => {
    const raw = String(v == null ? '' : v).trim().toLowerCase();
    if (raw) out.add(raw);
    const norm = normalizeModelToken(v);
    if (norm) out.add('n:' + norm);
  };
  for (const v of Array.isArray(keys) ? keys : [keys]) push(v);
  for (const v of Array.isArray(names) ? names : [names]) push(v);
  return out;
}
function sameModelIdentity(aKeys, aNames, bKeys, bNames) {
  const a = modelTokenSet(aKeys, aNames);
  const b = modelTokenSet(bKeys, bNames);
  if (!a.size || !b.size) return false;
  for (const t of a) if (b.has(t)) return true;
  return false;
}
function findCatalogMatch(keys, names) {
  const cat = catalogState.catalog || readBundledCatalog();
  const list = Array.isArray(cat.models) ? cat.models : [];
  const ks = (Array.isArray(keys) ? keys : [keys]).map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
  let hit = ks.length ? list.find((m) => ks.includes(m.key)) : null;
  if (!hit) hit = list.find((m) => sameModelIdentity([m.key], [m.name], keys, names));
  return hit || null;
}
function latestUsageModelForConversation(cid) {
  if (!cid) return { available: false, note: '当前会话未知，无法读取计费模型' };
  let latest = null, charged = null;
  for (const m of logScan.messages.values()) {
    if (!m || m.convId !== cid) continue;
    const keys = Array.isArray(m.modelKeys) ? m.modelKeys : [];
    const names = Array.isArray(m.modelNames) ? m.modelNames : [];
    if (!keys.length && !names.length) continue;
    if (!latest || (m.lastRecv || 0) >= (latest.lastRecv || 0)) latest = m;
    const isCharged = m.total != null && Number(m.total) > 0 && !m.free;
    if (isCharged && (!charged || (m.lastRecv || 0) >= (charged.lastRecv || 0))) charged = m;
  }
  const pick = charged || latest;
  if (!pick) return { available: false, note: '当前会话前端日志暂无模型计费字段（commerce_model_data_v1）' };
  const keys = Array.isArray(pick.modelKeys) ? pick.modelKeys.slice() : [];
  const names = Array.isArray(pick.modelNames) ? pick.modelNames.slice() : [];
  return {
    available: true, modelKeys: keys, modelNames: names,
    modelKey: keys[0] || null, modelName: names[0] || null,
    recv: pick.lastRecv || null, messageId: pick.messageId || null,
    fromCharged: pick === charged, free: !!pick.free, total: pick.total != null ? pick.total : null,
    note: pick === charged ? '取本会话最近计费轮' : '本会话暂无计费轮，取最近一条消耗轮',
  };
}
function buildModelRouteSnapshot(modelSel, sample, now = Date.now(), cid = currentConversationId()) {
  const selCat = modelSel && modelSel.available && modelSel.key ? findCatalogModel(modelSel.key) : null;
  const selKeys = modelSel && modelSel.available && modelSel.key ? [modelSel.key] : [];
  const selNames = [selCat && selCat.name, modelSel && modelSel.label].filter(Boolean);
  const selectedReady = !!(modelSel && modelSel.available && modelSel.key);
  const sent = sample && sample.available ? {
    key: sample.modelKey || null, name: sample.modelName || null,
    sentAt: sample.sentAt || null, conversationId: sample.conversationId || null,
    scope: sample.sampleScope || null,
  } : null;
  const billing = latestUsageModelForConversation(cid);
  const sentCat = sent ? findCatalogMatch([sent.key], [sent.name]) : null;
  const billingCat = billing.available ? findCatalogMatch(billing.modelKeys, billing.modelNames) : null;
  // *VsSelected / billingVsSent are MISMATCH flags (true = differs), kept by these names for API compatibility.
  const sentVsSelected = !!(selectedReady && sent && !sameModelIdentity(selKeys, selNames, [sent.key], [sent.name]));
  const billingVsSelected = !!(selectedReady && billing.available && !sameModelIdentity(selKeys, selNames, billing.modelKeys, billing.modelNames));
  const billingVsSent = !!(sent && billing.available && !sameModelIdentity([sent.key], [sent.name], billing.modelKeys, billing.modelNames));
  const detected = !!(sentVsSelected || billingVsSelected);
  let effectiveCatalog = selCat || null;
  let windowSource = 'selected';
  let windowModelName = selCat && selCat.name ? selCat.name : (modelSel && modelSel.label) || null;
  let windowModelKey = selCat && selCat.key ? selCat.key : (modelSel && modelSel.key) || null;
  if (detected) {
    const actualCat = billingVsSelected ? billingCat : (sentVsSelected ? sentCat : null);
    if (selCat && Number(selCat.window) > 0 && actualCat) {
      effectiveCatalog = actualCat;
      windowSource = billingVsSelected ? 'billing' : 'sent';
      windowModelName = actualCat.name || null;
      windowModelKey = actualCat.key || null;
    } else if (selCat && Number(selCat.window) > 0) {
      // The user selected a known model, but the actual routed/billed model is not in the catalog:
      // do not silently keep using the selected model's window for an unknown actual model.
      effectiveCatalog = null;
      windowSource = 'route-unknown';
      windowModelName = billingVsSelected ? (billing.modelName || billing.modelKey || null) : (sent ? (sent.name || sent.key || null) : null);
      windowModelKey = billingVsSelected ? (billing.modelKey || null) : (sent ? (sent.key || null) : null);
    } else {
      // The selected entry itself is unknown in the catalog: keep the honest unknown-window behavior.
      effectiveCatalog = null;
      windowSource = 'selected-unknown';
      windowModelName = selCat && selCat.name ? selCat.name : (modelSel && modelSel.label) || null;
      windowModelKey = modelSel && modelSel.key ? modelSel.key : null;
    }
  }
  const selLabel = (modelSel && (modelSel.label || modelSel.key)) || (selCat && (selCat.name || selCat.key)) || '—';
  const parts = [];
  if (sentVsSelected && sent) parts.push(`最近发送「${sent.name || sent.key || '—'}」与当前选择「${selLabel}」不一致`);
  if (billingVsSelected && billing.available) parts.push(`最近计费「${billing.modelName || billing.modelKey || '—'}」与当前选择「${selLabel}」不一致`);
  if (billingVsSent && sent && billing.available) parts.push(`最近计费「${billing.modelName || billing.modelKey || '—'}」与最近发送「${sent.name || sent.key || '—'}」不一致`);
  let note;
  if (detected) {
    let tail = '';
    if (windowSource === 'billing' || windowSource === 'sent') tail = `；上下文窗口改按${windowSource === 'billing' ? '最近计费模型' : '最近发送模型'}目录条目重算`;
    else if (windowSource === 'route-unknown') tail = '；实际模型未命中模型目录，上下文窗口保持未知（不误用当前选择）';
    else if (windowSource === 'selected-unknown') tail = '；当前所选模型未命中模型目录，窗口保持未知';
    note = parts.join('；') + tail;
  } else if (selectedReady && sent && billing.available) note = '当前选择、最近发送与最近计费模型一致';
  else if (selectedReady && sent) note = '当前选择与最近发送模型一致；本会话暂无可核对的计费模型字段';
  else if (selectedReady && billing.available) note = '当前选择与最近计费模型一致；本会话暂无发送采样记录';
  else note = '暂无可核对的发送/计费模型记录';
  const missing = [];
  if (!selectedReady) missing.push('当前选择');
  if (!sent) missing.push('最近发送');
  if (!billing.available) missing.push('最近计费');
  const comparedCount = (selectedReady ? 1 : 0) + (sent ? 1 : 0) + (billing.available ? 1 : 0);
  let label;
  if (detected) label = '检测到模型路由/切换';
  else if (missing.length === 0) label = '当前选择、最近发送、最近计费一致';
  else if (comparedCount === 0) label = `暂无可核对项（缺少：${missing.join('、')}）`;
  else label = `已核对项一致（缺少：${missing.join('、')}）`;
  const actualModel = detected ? {
    name: billingVsSelected && billing.available ? (billing.modelName || billing.modelKey || null) : (sent ? (sent.name || sent.key || null) : null),
    catalogKey: (windowSource === 'billing' || windowSource === 'sent') ? (effectiveCatalog && effectiveCatalog.key) || null : (billingVsSelected ? (billingCat && billingCat.key) || null : (sentCat && sentCat.key) || null),
    window: effectiveCatalog && effectiveCatalog.window ? effectiveCatalog.window : null,
    catalogFound: !!(effectiveCatalog || (billingVsSelected ? billingCat : sentCat)),
  } : null;
  return {
    detected, severity: detected ? 'warn' : 'ok', label: label, missing,
    sentVsSelected, billingVsSelected, billingVsSent,
    selected: { key: modelSel && modelSel.key || null, name: selCat && selCat.name || (modelSel && modelSel.label) || null, catalogKey: selCat && selCat.key || null, window: selCat && selCat.window || null, catalogFound: !!selCat },
    sent: sent ? { ...sent, catalogKey: sentCat && sentCat.key || null, window: sentCat && sentCat.window || null, catalogFound: !!sentCat } : null,
    billing: billing.available ? { ...billing, catalogKey: billingCat && billingCat.key || null, window: billingCat && billingCat.window || null, catalogFound: !!billingCat } : { ...billing },
    actualModel,
    windowSource, windowModelKey, windowModelName,
    effectiveCatalogKey: effectiveCatalog && effectiveCatalog.key || null,
    effectiveCatalogWindow: effectiveCatalog && effectiveCatalog.window || null,
    note, readAt: now,
  };
}

function buildRealSampleSnapshot(modelSel, now = Date.now(), st = currentDefaultState()) {
  scanFrontendLogs();
  const curKey = modelSel && modelSel.available && modelSel.key ? modelSel.key : null;
  const cur = curKey ? findCatalogModel(curKey) : null;
  const cid = currentConversationId(st);
  const hist = readFrontendSendHistory(cid);
  let last = hist.last || null;
  let sampleScope = last ? 'current-conversation' : 'none';
  let fallbackToLatest = false;
  if (!last && logScan.lastSendAny) {
    const any = logScan.lastSendAny;
    if (!any.conversationId || !curKey || any.modelKey === curKey) {
      last = any; sampleScope = 'latest-any'; fallbackToLatest = true;
    }
  }
  const tags = cur && Array.isArray(cur.tags) ? cur.tags : [];
  const declaredM = /(?:^|\s)(\d{4})\s*更新/.exec(tags.join(' '));
  const declared = declaredM ? declaredM[1] : null;
  const key = last && last.modelKey ? String(last.modelKey) : null;
  const suffixM = key ? /-(\d{2})(\d{2})(\d{2})$/.exec(key) : null;
  const keyMMDD = suffixM ? suffixM[2] + suffixM[3] : null;
  const sameModel = !!(key && curKey && key === curKey);
  // Only comparable when the sampled key IS the currently selected catalog entry and both sides carry a version.
  const comparable = !!(declared && keyMMDD && sameModel);
  const mismatch = comparable && declared !== keyMMDD;
  const status = mismatch ? 'mismatch' : (comparable ? 'match' : 'unverifiable');
  let note;
  if (mismatch) note = `菜单标签标称「${declared} 更新」，但最近发送实际采样的模型键为 ${key}（日期后缀 ${keyMMDD}）`;
  else if (status === 'match') note = `最近发送采样键 ${key} 的日期后缀 ${keyMMDD} 与菜单标称版本一致`;
  else if (last && curKey && key && key !== curKey) note = `最近一次发送采样的是 ${key}，与当前所选模型 ${curKey} 不一致（切换模型后尚未发送，或发生模型路由/切换），暂无法与当前菜单标称版本对照`;
  else if (last && !declared) note = `当前菜单条目没有「NNNN 更新」版本标签，无法与采样键后缀对照（采样键 ${key || '—'}）`;
  else note = '最近发送采样键与菜单标称版本一致或无法比较';
  if (fallbackToLatest) note = '当前会话尚无发送记录，回退最近一次发送：' + note;
  const base = {
    available: !!last,
    source: 'doubao-frontend-log', sourceLabel: '豆包前端日志 before_message_sending（实读）',
    sentAt: last ? last.sentAt : null, modelKey: key, modelName: last ? last.modelName : null,
    effortLevel: last ? last.effortLevel : null, conversationId: last ? last.conversationId : null,
    sampleScope, fallbackToLatest, recentSends: hist.recentSends || 0,
    scopeLabel: sampleScope === 'current-conversation' ? '当前会话最近发送' : (sampleScope === 'latest-any' ? '回退最近一次发送' : '无发送记录'),
    catalogKey: curKey, catalogTags: tags, sameModel, comparable, status,
    declaredVersion: declared, keyVersion: keyMMDD, mismatch, note,
    readAt: now,
  };
  base.route = buildModelRouteSnapshot(modelSel, base, now, cid);
  return base;
}
function currentConversationId(st = currentDefaultState()) {
  if (st && st.sessionId) return st.sessionId;
  const p = st && st.trackedPath;
  if (!p) return null;
  const parts = String(p).split(/[\\/]/);
  const i = parts.lastIndexOf('agents');
  return i > 0 ? parts[i - 1] : null;
}
function buildEffortSnapshot(modelSel, st = currentDefaultState()) {
  const cur = modelSel && modelSel.available && modelSel.key ? findCatalogModel(modelSel.key) : null;
  const levels = Array.isArray(cur && cur.effortLevels) ? cur.effortLevels : [];
  const defaultLevel = cur && cur.defaultLevel != null ? Number(cur.defaultLevel) : null;
  const defRow = levels.find((l) => Number(l.level) === defaultLevel);
  const defaultName = defRow ? defRow.name : (cur && cur.defaultEffort) || null;
  const hist = readFrontendSendHistory(currentConversationId(st));
  let last = hist.last || null;
  let fallbackToLatest = false;
  if (!last && logScan.lastSendAny) {
    // New conversations send with an empty conversation_id before the session id appears in logs.
    const any = logScan.lastSendAny;
    if (!any.conversationId || !modelSel || !modelSel.key || any.modelKey === modelSel.key) { last = any; fallbackToLatest = true; }
  }
  const base = {
    available: false, level: null, name: null, label: '未读到', isMax: null, isDefault: null,
    defaultLevel, defaultName, levels, levelsCount: levels.length || (cur && cur.efforts ? cur.efforts.length : 0),
    stale: false, lastSent: null, recentSends: hist.recentSends || 0, logFile: hist.file || null,
    source: 'doubao-frontend-log', sourceLabel: '豆包前端日志（最近发送实读）',
    note: '尚未在豆包前端日志中定位到当前会话的发送记录；默认档位来自模型菜单，不代表当前选择。',
  };
  if (!last) return base;
  const row = levels.find((l) => Number(l.level) === Number(last.effortLevel));
  const name = row ? row.name : (Number(last.effortLevel) === defaultLevel && defaultName ? defaultName : `档位 ${last.effortLevel}`);
  // Auto mode (e.g. level 8 = 自动) is an automatic routing toggle, not the highest thinking tier.
  const nonAutoLevels = levels.filter((l) => !/自动/.test(String(l.name || '')));
  const maxLevel = nonAutoLevels.length ? Math.max(...nonAutoLevels.map((l) => Number(l.level))) : null;
  const isAutoLevel = !!(row && /自动/.test(String(row.name || '')));
  const stale = !!(last.modelKey && modelSel && modelSel.key ? last.modelKey !== modelSel.key : (last.modelName && modelSel && modelSel.label && last.modelName !== modelSel.label));
  return {
    ...base, available: true, level: Number(last.effortLevel), name, label: name,
    isMax: isAutoLevel ? false : (maxLevel != null ? Number(last.effortLevel) === maxLevel : null),
    isDefault: defaultLevel != null ? Number(last.effortLevel) === defaultLevel : null,
    stale, fallbackToLatest, lastSent: { ...last, effortName: name },
    recentSends: fallbackToLatest ? 1 : hist.recentSends,
    note: fallbackToLatest
      ? '当前会话尚无带会话 ID 的发送记录，回退展示最近一次发送的 reasoning_effort（豆包前端日志 before_message_sending 实读）；以豆包界面为准。'
      : '思考强度取自豆包前端日志中最近一次发送记录的 reasoning_effort，按当前模型菜单档位映射；切换模型或未发送时以豆包界面为准。',
  };
}
function buildQuotaSnapshot(modelSel, comp, effort) {
  const cur = modelSel && modelSel.available && modelSel.key ? findCatalogModel(modelSel.key) : null;
  const multRaw = cur && cur.priceMultiplier != null ? Number(cur.priceMultiplier) : null;
  const mult = multRaw != null && Number.isFinite(multRaw) ? multRaw : null;
  const tokensEst = comp && comp.available ? Number(comp.totalTokens) || 0 : 0;
  const weightedEst = mult != null && tokensEst > 0 ? Math.round(tokensEst * mult) : null;
  const last = (effort && effort.lastSent) || null;
  return {
    estimated: true, available: mult != null || tokensEst > 0,
    modelName: (modelSel && modelSel.label) || (cur && cur.name) || null,
    priceMultiplier: mult, tokensEst, weightedEst,
    recentSends: effort ? effort.recentSends : null,
    lastSent: last ? { sentAt: last.sentAt, modelName: last.modelName, effortLevel: last.effortLevel, effortName: last.effortName || (effort && effort.name) || null, modeType: last.modeType } : null,
    realQuotaAvailable: false,
    source: 'doubao-local-estimate', sourceLabel: '模型菜单倍率 × 当前会话可见内容估算',
    note: '辅助估算（非账单）：可见内容估算 tokens × 模型菜单倍率，仅作本地换算辅助；真实每轮消耗与分类型累计见「额度消耗」卡的日志实读（commerce_usage_data_v1），真实余额本地不可读（日志不含余额）。',
  };
}

function estimateTokens(s) {
  if (!s) return 0;
  let cjk = 0, otherNonAscii = 0, ascii = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x3400 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff)) cjk++;
    else if (cp > 127) otherNonAscii++;
    else ascii++;
  }
  return Math.max(1, Math.round(cjk * 0.9 + otherNonAscii * 0.6 + ascii / 3.8));
}

function parseTrajEvent(o, t) {
  const role = String(o.role || 'unknown');
  let chars = 0, tools = [], summary = '';
  const parts = { toolResult: 0, toolCall: 0, assistant: 0, user: 0, image: 0, other: 0 };
  const toolCalls = [];
  const add = (bucket, s) => {
    if (!s) return 0;
    const str = String(s);
    chars += str.length;
    const tk = estimateTokens(str);
    parts[bucket] += tk;
    return tk;
  };
  let tokensEst = 0;
  if (role === 'assistant') {
    if (typeof o.content === 'string') { tokensEst += add('assistant', o.content); summary = o.content.slice(0, 90); }
    else if (Array.isArray(o.content)) { tokensEst += add('assistant', JSON.stringify(o.content)); }
    if (Array.isArray(o.tool_calls)) {
      for (const tc of o.tool_calls) {
        const fn = tc?.function?.name || tc?.name || 'tool';
        tools.push(String(fn));
        const args = tc?.function?.arguments;
        const tk = add('toolCall', typeof args === 'string' ? args : JSON.stringify(args ?? {}));
        tokensEst += tk;
        toolCalls.push({ id: tc?.id != null ? String(tc.id) : null, name: String(fn), tokens: tk });
      }
      if (tools.length) summary = `调用 ${tools.join(' / ')}`;
    }
  } else if (role === 'tool') {
    const s = typeof o.content === 'string' ? o.content : JSON.stringify(o.content ?? '');
    tokensEst += add('toolResult', s);
    summary = `工具返回 ${chars} 字符`;
  } else if (role === 'user') {
    const s = typeof o.content === 'string' ? o.content : JSON.stringify(o.content ?? '');
    tokensEst += add('user', s);
    summary = s.slice(0, 70);
  } else {
    const s = typeof o.content === 'string' ? o.content : JSON.stringify(o.content ?? '');
    tokensEst += add('other', s);
    summary = s.slice(0, 70);
  }
  const images = Array.isArray(o.image_link_list) ? o.image_link_list : [];
  if (images.length) add('image', JSON.stringify(images));
  const tokenTotal = parts.toolResult + parts.toolCall + parts.assistant + parts.user + parts.image + parts.other;
  return {
    t, role, chars, tokensEst, tokenTotal, tools, summary, hasToolCalls: tools.length > 0,
    parts, toolCalls, toolCallId: o.tool_call_id != null ? String(o.tool_call_id) : null, imageCount: images.length,
  };
}

// ---------------------------------------------------------------- current-window context reconstruction (truth + estimate)
// Doubao's real context usage lives in the chat IndexedDB message cache (store `default-chat-im-protocol-store`):
// `state.mainTaskDataMap[*].receivedMessages[*].extra.ext.context_window_usage` is a JSON string with
// { system_prompt, messages, skills, tools, total_window_size }, stored in Snappy-compressed V8 SSV records.
// We read it read-only from a bounded in-memory cache (rescan when files change, at most once every 4s).
// The estimate below stays as an explicit experience heuristic / composition reference (never presented as server truth):
//   - sum visible-content token estimates; if the sum exceeds the current model window and a newer
//     user turn exists, re-anchor the boundary to that user turn ("boundary reset", locally counted);
//   - inside a single turn we no longer drop old events or expose a "truncation" counter: if the raw
//     estimate still exceeds W, overWindow=true, usedTokens = W (conservative floor) and rawUsedTokens /
//     rawPct keep the full uncapped estimate, so the UI can label it "估算超窗" instead of showing 100%;
//   - window changes (catalog update) replay all events with the new window; a new session clears state.
function emptyContextState() {
  return {
    evToks: [], userIdx: [], totalTokens: 0, processed: 0, windowUsed: undefined,
    boundary: 0, rawTokens: 0, overWindow: false, boundaryResets: 0, lastResetAt: null,
  };
}
function pushContextEvent(ev, st = currentDefaultState()) {
  const ctx = st.context;
  const tok = Math.max(0, Math.round(Number(ev.tokenTotal) || 0));
  ctx.evToks.push(tok);
  if (ev.role === 'user') ctx.userIdx.push(ctx.evToks.length - 1);
  ctx.totalTokens += tok;
  if (ctx.evToks.length > 40000) { // bound memory for pathological sessions
    const drop = ctx.evToks.length - 30000;
    ctx.evToks.splice(0, drop);
    ctx.userIdx = ctx.userIdx.map((i) => i - drop).filter((i) => i >= 0);
    ctx.boundary = Math.max(0, ctx.boundary - drop);
    ctx.processed = Math.max(0, ctx.processed - drop);
  }
}
function stepContext(i, W, st = currentDefaultState()) {
  const ctx = st.context;
  ctx.rawTokens += ctx.evToks[i];
  ctx.processed = i + 1;
  if (!W || W <= 0) { ctx.overWindow = false; return; }
  if (ctx.rawTokens > W) {
    const lastUser = ctx.userIdx.length ? ctx.userIdx[ctx.userIdx.length - 1] : -1;
    if (lastUser > ctx.boundary) {
      // Heuristic re-anchor: when the accumulated estimate exceeds W and a newer user turn exists,
      // count the window from that user turn onward (local reconstruction bookkeeping only).
      ctx.boundary = lastUser; ctx.boundaryResets += 1;
      ctx.rawTokens = 0;
      for (let k = ctx.boundary; k <= i; k++) ctx.rawTokens += ctx.evToks[k];
    }
  }
  // Never drop events inside a turn: keep the full estimate and mark over-window if it exceeds W.
  ctx.overWindow = ctx.rawTokens > W;
}
function recomputeContext(W, st = currentDefaultState()) {
  const ctx = st.context;
  ctx.boundary = 0; ctx.rawTokens = 0; ctx.overWindow = false;
  ctx.boundaryResets = 0; ctx.lastResetAt = null; ctx.processed = 0; ctx.windowUsed = W;
  for (let i = 0; i < ctx.evToks.length; i++) stepContext(i, W, st);
}
function ensureContextForWindow(W, now, st = currentDefaultState()) {
  const ctx = st.context;
  if (ctx.windowUsed !== W) { recomputeContext(W, st); return; }
  if (ctx.processed < ctx.evToks.length) {
    const r0 = ctx.boundaryResets;
    for (let i = ctx.processed; i < ctx.evToks.length; i++) stepContext(i, W, st);
    if (ctx.boundaryResets > r0) ctx.lastResetAt = now;
  }
}
const CHAT_TRUTH_REFRESH_MS = 4000;
const chatTruthCache = { sigKey: '', sig: '', at: 0, byConv: new Map(), error: '' };
const CONTEXT_IDB_SPECS = [
  { prefix: 'chrome_doubao-chat', dbName: 'chrome_doubao-chat_0', label: '豆包聊天' },
  { prefix: 'chrome_doubao-launcher', dbName: 'chrome_doubao-launcher_0', label: '豆包技能/启动器' },
  { prefix: 'chrome_doubao-text-picker', dbName: 'chrome_doubao-text-picker_0', label: '豆包文本选取' },
];
// 「技能 → 用量」界面运行在 launcher 宿主下，消息与 ext.context_window_usage 缓存在各自的 IndexedDB 库中。
// 仅扫描上述白名单 origin（以及显式指定的 CHAT_IDB_DIR），只读。
function contextIdbStores() {
  const stores = [];
  const seen = new Set();
  const addStore = (dir) => {
    if (!dir) return;
    const abs = path.resolve(dir);
    const low = abs.toLowerCase();
    if (seen.has(low)) return;
    const base = path.basename(abs);
    const spec = CONTEXT_IDB_SPECS.find((s) => base.startsWith(s.prefix + '_')) || null;
    seen.add(low);
    stores.push({ dir: abs, dbName: base.replace(/\.leveldb$/i, ''), label: spec ? spec.label : '豆包子应用' });
  };
  const envDirs = String(process.env.DOUBAO_CONTEXT_IDB_DIRS || '').split(/[;|]/).map((s) => s.trim()).filter(Boolean);
  if (envDirs.length) {
    envDirs.forEach(addStore);
    addStore(CHAT_IDB_DIR);
    return stores;
  }
  addStore(CHAT_IDB_DIR);
  const idbRoot = process.env.DOUBAO_INDEXEDDB_DIR || (CHAT_IDB_DIR ? path.dirname(CHAT_IDB_DIR) : (DOUBAO_PROFILE_DIR ? path.join(DOUBAO_PROFILE_DIR, 'IndexedDB') : ''));
  if (idbRoot) {
    try {
      const names = fs.readdirSync(idbRoot).filter((n) => /^chrome_doubao-(?:chat|launcher|text-picker)_\d+\.indexeddb\.leveldb$/i.test(n));
      names.sort();
      for (const n of names) addStore(path.join(idbRoot, n));
    } catch {}
  }
  for (const spec of CONTEXT_IDB_SPECS) {
    const p = idbRoot ? path.join(idbRoot, spec.dbName + '.indexeddb.leveldb') : '';
    if (p) addStore(p);
  }
  return stores.filter((s) => { try { return fs.statSync(s.dir).isDirectory(); } catch { return false; } });
}
function chatIdbFileList(dir = CHAT_IDB_DIR) {
  if (!dir) return [];
  try {
    return fs.readdirSync(dir)
      .filter((n) => /\.(ldb|log|sst)$/i.test(n))
      .map((name) => {
        const p = path.join(dir, name);
        try { const st = fs.statSync(p); return { name, path: p, size: st.size, mtimeMs: st.mtimeMs }; } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch { return []; }
}
function windowLabelFromTokens(w) {
  const n = Number(w) || 0;
  if (!n) return null;
  if (n % 1000000 === 0) return `${n / 1000000}M`;
  if (n % 1000 === 0) return `${n / 1000}K`;
  return String(n);
}
// Cross-store recency cannot compare LevelDB seq (each LevelDB database has an independent seq counter).
// Message IDs (receivedMessages key) are snowflake-like and monotonic; same message streamed tool chunks tie-break by used tokens then seq.
function compareContextRank(a, b) {
  if (!b) return 1;
  try {
    const ra = BigInt(String(a.midRankStr || '0')), rb = BigInt(String(b.midRankStr || '0'));
    if (ra !== rb) return ra > rb ? 1 : -1;
  } catch {}
  if (a.messageTime != null && b.messageTime != null && a.messageTime !== b.messageTime) return a.messageTime > b.messageTime ? 1 : -1;
  // 同一条消息会被流式/压缩更新覆盖写入：同一宿主内以最新 LevelDB seq 为准，
  // 不能按 usedTokens 大小取胜，否则上下文回落（压缩/窗口重置）后旧的大值会永久占位。
  if ((a.dbName || '') === (b.dbName || '') && (a.seq || 0) !== (b.seq || 0)) return (a.seq || 0) > (b.seq || 0) ? 1 : -1;
  if ((a.fileMtimeMs || 0) !== (b.fileMtimeMs || 0)) return (a.fileMtimeMs || 0) > (b.fileMtimeMs || 0) ? 1 : -1;
  if ((a.seq || 0) !== (b.seq || 0)) return (a.seq || 0) > (b.seq || 0) ? 1 : -1;
  return (a.usedTokens || 0) >= (b.usedTokens || 0) ? 1 : -1;
}
// Decode only SSV values >= 2KB: the mainTaskDataMap state record is ~40-60KB, while hundreds of small
// settings/index records never contain message extensions. Read-only.
function scanChatContextTruth(now) {
  const found = new Map();
  let filesSeen = 0;
  const putBest = (map, key, cand) => {
    if (!key) return;
    const prev = map.get(key);
    if (!prev || compareContextRank(cand, prev) > 0) map.set(key, cand);
  };
  for (const store of contextIdbStores()) {
    for (const f of chatIdbFileList(store.dir)) {
      filesSeen += 1;
      let rows;
      try {
        rows = f.name.toLowerCase().endsWith('.log') ? idbParseWal(fs.readFileSync(f.path)) : idbParseTable(f.path);
      } catch { continue; }
      for (const r of rows) {
        if (r.type !== 1 || !r.value || r.value.length < 256) continue;
        const val = decodeIdbSsv(r.value);
        const tm = val && val.state && val.state.mainTaskDataMap;
        if (!tm || typeof tm !== 'object') continue;
        for (const [taskKey, task] of Object.entries(tm)) {
          const msgs = task && task.receivedMessages;
          if (!msgs || typeof msgs !== 'object') continue;
          for (const [mid, m] of Object.entries(msgs)) {
            if (!m || typeof m !== 'object') continue;
            const ext = m.extra && m.extra.ext;
            const raw = ext && ext.context_window_usage;
            if (!raw) continue;
            let obj = raw;
            if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch { continue; } }
            if (!obj || typeof obj !== 'object') continue;
            const parts = {}; let used = 0;
            for (const [k, v] of Object.entries(obj)) {
              if (k === 'total_window_size') continue;
              const n = Number(v);
              if (Number.isFinite(n) && n >= 0) { parts[k] = n; used += n; }
            }
            const win = Number(obj.total_window_size) || 0;
            if (!(used > 0) || !(win > 0)) continue;
            const cid = String(m.conversationId || '');
            const subSessionId = String(m.sessionId || taskKey || '');
            if (!cid && !subSessionId) continue;
            const cand = {
              seq: Number(r.seq) || 0, midRankStr: (() => { try { return BigInt(String(mid)).toString(); } catch { return '0'; } })(),
              usedTokens: Math.round(used), windowTokens: Math.round(win), pct: used / win, parts,
              readAt: now, messageTime: Number(ext.create_time) || Number(m.create_time) || Number(m.update_time) || null,
              dbName: store.dbName, dbLabel: store.label, fileMtimeMs: Math.round(f.mtimeMs || 0),
            };
            if (cid) putBest(found, cid, cand);
            if (subSessionId) putBest(found, subSessionId, cand);
          }
        }
      }
    }
  }
  return { found, filesSeen };
}
// Real context-window usage lives in Doubao chat/launcher/text-picker IndexedDB message caches:
// state.mainTaskDataMap[*].receivedMessages[*].extra.ext.context_window_usage (JSON string).
// Returns nulls + reason when no cached reply for the target conversation is found; never filled with estimates.
function readChatContextTruth(convId, now = Date.now()) {
  const unavailable = (reason) => ({
    available: false, source: 'doubao-chat-indexeddb', field: 'ext.context_window_usage', dbName: null, sourceLabel: '豆包 IndexedDB 消息缓存',
    usedTokens: null, windowTokens: null, windowLabel: null, pct: null, readAt: null,
    reason, note: reason,
  });
  if (!convId) return unavailable('当前会话尚未建立，聊天缓存暂不可用；以豆包「上下文用量」为准');
  const stores = contextIdbStores();
  if (!stores.length) return unavailable('未找到豆包聊天/技能启动器 IndexedDB 目录（可用 DOUBAO_CHAT_IDB_DIR 或 DOUBAO_PROFILE_DIR 指定）；本地不可读，以豆包「上下文用量」为准');
  const storeFiles = stores.map((s) => ({ store: s, files: chatIdbFileList(s.dir) }));
  const sig = storeFiles.map((sf) => `${sf.store.dir}|` + sf.files.map((f) => `${f.name}:${f.size}:${Math.round(f.mtimeMs)}`).join(',')).join('|');
  const sigKey = stores.map((s) => s.dir).join(';');
  const cache = chatTruthCache;
  if (cache.sigKey !== sigKey) { cache.sigKey = sigKey; cache.sig = ''; cache.at = 0; cache.byConv.clear(); cache.error = ''; }
  const changed = sig !== cache.sig;
  if (!cache.at || (changed && now - cache.at >= CHAT_TRUTH_REFRESH_MS)) {
    try {
      const res = scanChatContextTruth(now);
      if (res.filesSeen > 0) {
        for (const [cid, tr] of res.found) {
          const prev = cache.byConv.get(cid);
          if (!prev || compareContextRank(tr, prev) > 0) cache.byConv.set(cid, tr);
        }
        if (cache.byConv.size > 64) {
          const sorted = [...cache.byConv.entries()].sort((a, b) => {
            try { const ra = BigInt(a[1].midRankStr || '0'), rb = BigInt(b[1].midRankStr || '0'); if (ra !== rb) return ra > rb ? -1 : 1; } catch {}
            return (b[1].seq || 0) - (a[1].seq || 0);
          });
          cache.byConv = new Map(sorted.slice(0, 48));
        }
        cache.error = '';
      } else cache.error = 'no-chat-idb-files';
    } catch (e) { cache.error = String((e && e.message) || e).slice(0, 80); }
    cache.sig = sig; cache.at = now;
  }
  const hit = cache.byConv.get(String(convId));
  if (!hit) {
    const reason = (cache.error === 'no-chat-idb-files' || !storeFiles.some((sf) => sf.files.length))
      ? '未找到豆包 IndexedDB 消息缓存文件；本地不可读，以豆包「上下文用量」为准'
      : '当前会话在豆包聊天/技能启动器等 IndexedDB 消息缓存中均尚未出现 ext.context_window_usage（可能尚未收到已同步回复，或缓存已淘汰）；本地不可读，以豆包「上下文用量」为准';
    return unavailable(reason);
  }
  const sourceLabel = `${hit.dbLabel || '豆包聊天'} IndexedDB 消息缓存`;
  return {
    available: true, source: 'doubao-chat-indexeddb', sourceLabel, field: 'ext.context_window_usage', dbName: hit.dbName || null,
    usedTokens: hit.usedTokens, windowTokens: hit.windowTokens, windowLabel: windowLabelFromTokens(hit.windowTokens),
    pct: hit.pct, readAt: hit.readAt, messageTime: hit.messageTime, parts: hit.parts,
    note: `实读自${sourceLabel}的消息字段 ext.context_window_usage（最近一条已同步回复；跨聊天/技能启动器等宿主缓存合并，不混比各库独立序号）`,
    reason: '',
  };
}

function buildContextSnapshot(modelSel, now = Date.now(), route = null, st = currentDefaultState()) {
  const selectedCat = modelSel && modelSel.available && modelSel.key ? findCatalogModel(modelSel.key) : null;
  let eff = selectedCat || null;
  let windowSource = 'selected';
  let windowModelName = selectedCat && selectedCat.name ? selectedCat.name : (modelSel && modelSel.label) || null;
  let windowModelKey = selectedCat && selectedCat.key ? selectedCat.key : (modelSel && modelSel.key) || null;
  if (route && (route.windowSource === 'billing' || route.windowSource === 'sent')) {
    eff = route.effectiveCatalogKey ? findCatalogModel(route.effectiveCatalogKey) : null;
    windowSource = route.windowSource;
    windowModelName = (eff && eff.name) || route.windowModelName || null;
    windowModelKey = (eff && eff.key) || route.windowModelKey || null;
  } else if (route && (route.windowSource === 'route-unknown' || route.windowSource === 'selected-unknown')) {
    eff = null;
    windowSource = route.windowSource;
    windowModelName = route.windowModelName || null;
    windowModelKey = route.windowModelKey || null;
  }
  const W = eff && Number(eff.window) > 0 ? Number(eff.window) : null;
  const ctx = st.context;
  ensureContextForWindow(W, now, st);
  const available = !!st.trackedPath;
  const rawUsed = available ? ctx.rawTokens : 0;
  const used = available && W ? Math.min(rawUsed, W) : rawUsed;
  const rawPct = available && W ? rawUsed / W : null;
  const pct = available && W ? used / W : null;
  const overWindow = !!(available && W && rawUsed > W);
  const truth = readChatContextTruth(currentConversationId(st), now);
  let state = 'waiting';
  if (truth.available) {
    const tp = Number(truth.pct) || 0;
    state = tp >= 0.85 ? 'high' : tp >= 0.7 ? 'warn' : 'ok';
  } else if (available) {
    if (!W) state = 'unknown-window';
    else if (overWindow) state = 'over';
    else if (pct >= 0.85) state = 'high';
    else if (pct >= 0.7) state = 'warn';
    else state = 'ok';
  }
  const windowSourceLabel = windowSource === 'billing' ? '最近计费模型目录'
    : windowSource === 'sent' ? '最近发送模型目录'
    : windowSource === 'route-unknown' ? '实际模型（未命中目录）'
    : windowSource === 'selected-unknown' ? '当前模型目录（未命中）'
    : '当前模型目录';
  const windowNote = windowSource === 'selected' ? '分母取当前模型目录窗口'
    : windowSource === 'billing' ? `分母按最近计费模型「${windowModelName || '—'}」的目录窗口重算（检测到模型路由/切换，不沿用当前所选模型窗口）`
    : windowSource === 'sent' ? `分母按最近发送模型「${windowModelName || '—'}」的目录窗口重算（检测到模型路由/切换，不沿用当前所选模型窗口）`
    : windowSource === 'route-unknown' ? '实际路由/计费模型未命中模型目录，分母窗口未知（不误用当前所选模型窗口）'
    : '当前所选模型未命中模型目录，窗口未知';
  const noteLead = truth.available
    ? `双轨口径：豆包「上下文用量」真值已从${truth.sourceLabel || '多宿主 IndexedDB 消息缓存'}的消息字段 ext.context_window_usage 实读（主数字；跨聊天 IndexedDB 与技能启动器等宿主缓存合并取最近一条已同步回复的 system_prompt + messages + skills + tools，随豆包同步刷新）；以下为本地重建估算（经验口径，非服务端数值，仅作构成与参考）`
    : '双轨口径：当前未在豆包聊天 IndexedDB 或技能启动器等宿主消息缓存中读到本会话的 ext.context_window_usage（可能尚未收到已同步回复或缓存已淘汰），以下为本地重建估算（经验口径，非服务端数值）';
  return {
    estimated: true, available,
    // Real value from Doubao's chat IndexedDB message cache when present; nulls + reason otherwise. Never filled with estimates.
    truth,
    windowKnown: !!W, windowTokens: W, windowLabel: eff && eff.windowLabel ? eff.windowLabel : null,
    modelKey: windowModelKey || (modelSel && modelSel.available ? modelSel.key : null),
    selectedModelKey: modelSel && modelSel.available ? modelSel.key : null,
    selectedMatched: !!selectedCat, matched: !!eff,
    windowSource, windowSourceLabel, windowModelKey, windowModelName, routeDetected: !!(route && route.detected),
    usedTokens: used, rawUsedTokens: rawUsed, totalTokens: ctx.totalTokens,
    pct, rawPct, barPct: pct != null ? Math.min(1, Math.max(0, pct)) : 0,
    state, overWindow, thresholds: { warn: 0.7, high: 0.85 },
    activeEvents: ctx.evToks.length - ctx.boundary, sessionEvents: ctx.evToks.length, boundaryIdx: ctx.boundary,
    boundaryResets: ctx.boundaryResets, lastResetAt: ctx.lastResetAt,
    source: 'doubao-trajectory-reconstruction', sourceLabel: '豆包轨迹本地重建估算',
    note: `${noteLead}：逐条累加当前会话可见内容估算 tokens；累计超过窗口且存在更新的用户轮时，按经验口径从该用户轮重新计起（即「估算起点前移」，本地重建口径，不代表豆包真实压缩/截断）；单轮仍超窗时不丢弃事件，只标「估算超窗」——usedTokens 取窗口值作保守下界，rawUsedTokens / rawPct 保留完整估算。${windowNote}；未命中模型时为窗口未知、不给百分比。估算起点前移为本地重建口径（非豆包真实压缩/截断）；totalTokens 为整会话可见内容累计（仅用于构成分析，不等于当前上下文窗口用量）。极端超长会话仅保留最近事件用于内存控量（最多 40000 条，超出时淘汰最早 10000 条），窗口事件数可能因此偏低。`,
    readAt: now,
  };
}

// ------------------------------------------------ multi-session registry (one independent state per session)
// Every session (one trajectory dir under .sessions/<sessionId>/agents/<agentId>) gets its own reader
// offset, metrics, composition and context reconstruction. Panels pin a session with ?session=<id>;
// without it the default view follows the latest active session with a short sticky window.
// Keeping states in a Map means concurrent sessions no longer reset each other's tps/step samples.
const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const SESSION_STATE_MAX = 16; // in-memory states kept (LRU); files stay on disk and rebuild on demand
const SESSION_LIST_MAX = 24;  // sessions exposed in the picker
const sessionStates = new Map(); // sessionId -> state
const sessionTitleCache = new Map(); // sessionId -> { path, mtimeMs, title, at }
let defaultSessionId = null; // follow-latest target
let persistTimer = null;
let persistLastBody = '';

function emptySessionState(sessionId = null) {
  return {
    sessionId: sessionId || null,
    agentId: null,
    title: '',
    trackedPath: null,
    offset: 0,
    partialBuf: Buffer.alloc(0),
    lineCount: 0,
    fileMtime: 0,
    primarySize: 0,
    primaryMtime: 0,
    files: [],
    lastScanAt: 0,
    lastAccessAt: 0,
    lastEvent: null,
    pendingUserAt: null,
    lastTTFT: null,
    ttftHistory: [],
    stepHistory: [],
    lastStep: null,
    tpsHistory: [],
    lastTool: null,
    toolHistory: [],
    totals: { userEvents: 0, assistantSteps: 0, toolEvents: 0, tokensEst: 0 },
    composition: emptyComposition(),
    context: emptyContextState(),
    callNames: new Map(),
  };
}
const placeholderState = emptySessionState();
function currentDefaultState() { return defaultSessionId ? sessionStates.get(defaultSessionId) || placeholderState : placeholderState; }
function sessionIdFromPath(p) {
  if (!p) return null;
  const parts = String(p).split(/[\\/]/);
  const i = parts.lastIndexOf('agents');
  const sid = i > 0 ? parts[i - 1] : null;
  return sid && SESSION_ID_RE.test(sid) ? sid : null;
}
function agentIdFromPath(p) {
  const parts = String(p || '').split(/[\\/]/);
  const i = parts.lastIndexOf('agents');
  return i >= 0 && parts[i + 1] ? parts[i + 1] : null;
}
function redactTitlePaths(s) {
  return String(s || '')
    .replace(/file:\/\/\/[^\s<>()\[\]"']*/gi, (m) => '…/' + String(m.split('/').filter(Boolean).pop() || '').slice(0, 24))
    .replace(/(?<![A-Za-z0-9])(?:[A-Za-z]:[\\/]|\\\\)[^\s<>()\[\]"']*/g, (m) => {
      const parts = m.split(/[\\/]/).filter(Boolean);
      return '…\\' + String(parts[parts.length - 1] || '').slice(0, 24);
    })
    .replace(/\/(?:Users|home)\/[^\s<>()\[\]"']*/gi, (m) => {
      const parts = m.split('/').filter(Boolean);
      return '…/' + String(parts[parts.length - 1] || '').slice(0, 24);
    });
}
function normalizeSessionTitle(content) {
  let s = '';
  if (typeof content === 'string') s = content;
  else if (Array.isArray(content)) s = content.map((x) => (typeof x === 'string' ? x : (x && (x.text || x.content)) || '')).join(' ');
  else if (content && typeof content === 'object') s = content.text || content.content || '';
  s = String(s || '')
    .replace(/\[([^\]]*)\]\(\s*<[^>]*>\s*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ');
  s = redactTitlePaths(s).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > 44 ? s.slice(0, 44) + '…' : s;
}
function readSessionTitleFromHead(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(2 * 1024 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const lines = buf.subarray(0, n).toString('utf8').split('\n');
      for (const l of lines.slice(0, 600)) {
        if (!l.includes('"role":"user"')) continue;
        try {
          const o = JSON.parse(l);
          if (o && o.role === 'user') {
            const title = normalizeSessionTitle(o.content);
            if (title) return title;
          }
        } catch {}
      }
    } finally { fs.closeSync(fd); }
  } catch {}
  return '';
}
function sessionTitleFor(filePath, sessionId, mtimeMs = 0) {
  if (!sessionId || !filePath) return '';
  const hit = sessionTitleCache.get(sessionId);
  if (hit && hit.path === filePath && hit.title) return hit.title;
  if (hit && hit.path === filePath && hit.mtimeMs === mtimeMs && Date.now() - hit.at < 30000) return '';
  const title = readSessionTitleFromHead(filePath);
  sessionTitleCache.set(sessionId, { path: filePath, mtimeMs, title, at: Date.now() });
  return title;
}

function persistState(st = currentDefaultState()) {
  if (!st || !st.trackedPath || st !== currentDefaultState()) return; // legacy state file persists the default/follow session
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const cur = currentDefaultState();
    if (!cur || !cur.trackedPath) return;
    try {
      const { trackedPath, sessionId, agentId, offset, lineCount, pendingUserAt, ttftHistory, stepHistory, toolHistory, lastTTFT, lastStep, lastTool, totals, fileMtime, composition, context } = cur;
      const body = JSON.stringify({
        savedAt: Date.now(), trackedPath, sessionId, agentId, offset, lineCount, fileMtime, pendingUserAt,
        ttftHistory, stepHistory, toolHistory, lastTTFT, lastStep, lastTool, totals, composition,
        context: { evToks: context.evToks, userIdx: context.userIdx },
      }, null, 2);
      // Skip writes when nothing but savedAt would change (idle session → no disk churn).
      const stable = body.slice(body.indexOf('"trackedPath"'));
      if (stable === persistLastBody) return;
      persistLastBody = stable;
      fs.writeFileSync(STATE_PATH, body);
    } catch {}
  }, 1200);
}

function loadPersistedState() {
  try {
    const d = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (!(d && d.trackedPath && fs.existsSync(d.trackedPath) && Number.isFinite(Number(d.offset)))) return;
    const sid = sessionIdFromPath(d.trackedPath);
    if (!sid) return;
    const st = emptySessionState(sid);
    st.trackedPath = d.trackedPath;
    st.agentId = agentIdFromPath(d.trackedPath);
    st.offset = Number(d.offset);
    st.lineCount = Number(d.lineCount) || 0;
    st.fileMtime = Number(d.fileMtime) || 0;
    st.ttftHistory = Array.isArray(d.ttftHistory) ? d.ttftHistory.slice(-24) : [];
    st.pendingUserAt = Number.isFinite(Number(d.pendingUserAt)) && Number(d.pendingUserAt) > 0 ? Number(d.pendingUserAt) : null;
    st.stepHistory = Array.isArray(d.stepHistory) ? d.stepHistory.slice(-30) : [];
    st.toolHistory = Array.isArray(d.toolHistory) ? d.toolHistory.slice(-16) : [];
    st.lastTTFT = d.lastTTFT ?? null;
    st.lastStep = d.lastStep || null;
    st.lastTool = d.lastTool || null;
    st.totals = { ...st.totals, ...(d.totals || {}) };
    if (d.composition && typeof d.composition === 'object') {
      const base = emptyComposition();
      const savedTools = d.composition.tools && typeof d.composition.tools === 'object' ? d.composition.tools : {};
      const tools = {};
      for (const [name, t] of Object.entries(savedTools)) {
        if (!t || typeof t !== 'object') continue;
        tools[name] = {
          name: String(t.name || name),
          calls: Number(t.calls) || 0,
          callTokens: Number(t.callTokens) || 0,
          resultTokens: Number(t.resultTokens) || 0,
        };
      }
      st.composition = {
        ...base,
        tokens: { ...base.tokens, ...(d.composition.tokens || {}) },
        counts: { ...base.counts, ...(d.composition.counts || {}) },
        tools,
        updatedAt: Number(d.composition.updatedAt) || 0,
        complete: d.composition.complete !== false,
      };
    } else {
      return; // older state without composition: rebuild from the trajectory instead
    }
    if (!(d.context && Array.isArray(d.context.evToks))) return; // older state without context events: rebuild instead
    const ctx = emptyContextState();
    ctx.evToks = d.context.evToks.map((n) => Math.max(0, Math.round(Number(n) || 0)));
    ctx.userIdx = Array.isArray(d.context.userIdx) ? d.context.userIdx.map(Number).filter((i) => i >= 0 && i < ctx.evToks.length) : [];
    ctx.totalTokens = ctx.evToks.reduce((a, b) => a + b, 0);
    st.context = ctx;
    // Older builds mistook a just-created empty trajectory ('' raw text) for an oversized one and
    // persisted complete:false. If the cached file is still within the readable size limit, restore
    // the flag (the empty file contained no events to lose, so the accumulated composition is whole).
    if (st.composition.complete === false) {
      try { if (fs.statSync(st.trackedPath).size <= 40 * 1024 * 1024) st.composition.complete = true; } catch {}
    }
    const fst = (() => { try { return fs.statSync(st.trackedPath); } catch { return null; } })();
    st.primarySize = fst ? fst.size : 0;
    st.primaryMtime = fst ? fst.mtimeMs : 0;
    st.title = sessionTitleFor(st.trackedPath, sid, fst ? fst.mtimeMs : 0);
    st.lastAccessAt = Date.now();
    sessionStates.set(sid, st);
    defaultSessionId = sid;
  } catch {}
}

function resetSessionMetrics(st = currentDefaultState()) {
  st.lastEvent = null;
  st.pendingUserAt = null;
  st.lastTTFT = null;
  st.ttftHistory = [];
  st.stepHistory = [];
  st.lastStep = null;
  st.lastTool = null;
  st.toolHistory = [];
  st.tpsHistory = [];
  st.totals = { userEvents: 0, assistantSteps: 0, toolEvents: 0, tokensEst: 0 };
  st.composition = emptyComposition();
  st.context = emptyContextState();
  st.callNames = new Map();
  st.partialBuf = Buffer.alloc(0);
}

// Walking the whole sessions tree is costly when many conversations exist, so the directory walk is
// cached: it only reruns when the sessions root mtime changes (a conversation was added/removed) or
// every 15s as a safety net. Between walks only the known trajectory files are stat'ed.
const trajScan = { rootMtime: -1, entries: [], fullAt: 0, listAt: 0, list: [] };
function refreshTrajectoryEntries() {
  const now = Date.now();
  let rootMtime = -1;
  try { rootMtime = fs.statSync(SESSIONS_ROOT).mtimeMs; } catch {}
  if (rootMtime === trajScan.rootMtime && now - trajScan.fullAt <= 15000) return;
  const found = [];
  (function walk(dir, depth) {
    if (depth > 6) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile() && e.name === 'trajectory.jsonl') {
        const rel = path.relative(SESSIONS_ROOT, p).split(path.sep);
        const sid = rel[0];
        const ai = rel.indexOf('agents');
        const agentId = ai >= 0 ? rel[ai + 1] : '';
        if (sid && SESSION_ID_RE.test(sid)) found.push({ path: p, sessionId: sid, agentId });
      }
    }
  })(SESSIONS_ROOT, 0);
  trajScan.entries = found;
  trajScan.rootMtime = rootMtime;
  trajScan.fullAt = now;
}

// One primary trajectory per session (prefer main agent `m_*`, else newest), sorted by activity.
// Shared across panels within a short window so N open panels don't multiply stat/read work.
function findSessionFiles(force = false) {
  const now = Date.now();
  refreshTrajectoryEntries();
  if (!force && now - trajScan.listAt < 400) return trajScan.list;
  const bySession = new Map();
  for (const ent of trajScan.entries) {
    let s;
    try { s = fs.statSync(ent.path); } catch { continue; }
    if (!s.isFile()) continue;
    const row = { ...ent, size: s.size, mtimeMs: s.mtimeMs };
    const cur = bySession.get(ent.sessionId);
    if (!cur) { bySession.set(ent.sessionId, row); continue; }
    const curMain = /^m_/.test(cur.agentId || ''), rowMain = /^m_/.test(row.agentId || '');
    if (rowMain !== curMain) { if (rowMain) bySession.set(ent.sessionId, row); }
    else if (row.mtimeMs > cur.mtimeMs) bySession.set(ent.sessionId, row);
  }
  const list = [...bySession.values()].sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, SESSION_LIST_MAX);
  trajScan.listAt = now;
  trajScan.list = list;
  return list;
}
function findTrajectoryFiles() { return findSessionFiles(); } // backwards-compatible name

function applyTrajEvent(ev, st = currentDefaultState()) {
  accumulateComposition(ev, st);
  const prev = st.lastEvent;
  if (ev.role === 'user') {
    st.pendingUserAt = ev.t;
    st.totals.userEvents++;
  } else if (ev.role === 'assistant') {
    st.totals.assistantSteps++;
    st.totals.tokensEst += ev.tokensEst;
    if (st.pendingUserAt != null) {
      const ms = Math.max(0, Math.round(ev.t - st.pendingUserAt));
      st.lastTTFT = ms;
      st.ttftHistory.push({ t: ev.t, ms });
      if (st.ttftHistory.length > 24) st.ttftHistory.shift();
      st.pendingUserAt = null;
    }
    if (prev && prev.t) {
      const dur = ev.t - prev.t;
      if (dur >= 80 && dur <= 60000 && ev.tokensEst > 0) {
        const tps = round1(ev.tokensEst / (dur / 1000));
        st.lastStep = { t: ev.t, durationMs: Math.round(dur), tokensEst: ev.tokensEst, chars: ev.chars, tps, tools: ev.tools };
        st.stepHistory.push({ ...st.lastStep });
        if (st.stepHistory.length > 30) st.stepHistory.shift();
        st.tpsHistory.push({ t: ev.t, tps });
        if (st.tpsHistory.length > 30) st.tpsHistory.shift();
      }
    }
  } else if (ev.role === 'tool') {
    st.totals.toolEvents++;
    if (prev && prev.role === 'assistant' && prev.tools?.length) {
      const dur = Math.max(0, Math.round(ev.t - prev.t));
      const name = prev.tools[0];
      st.lastTool = { t: ev.t, name, ms: dur };
      st.toolHistory.push({ t: ev.t, name, ms: dur });
      if (st.toolHistory.length > 16) st.toolHistory.shift();
    }
  }
  st.lastEvent = ev;
  st.fileMtime = Date.now();
  persistState(st);
}

function countLinesOfFile(p) {
  try {
    const buf = fs.readFileSync(p);
    let n = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a) n++;
    if (buf.length && buf[buf.length - 1] !== 0x0a) n++;
    return n;
  } catch { return 0; }
}

function switchToPrimary(primary, st = currentDefaultState()) {
  const now = Date.now();
  const fresh = primary.mtimeMs > now - 8000;
  resetSessionMetrics(st);
  st.sessionId = primary.sessionId || sessionIdFromPath(primary.path) || st.sessionId;
  st.agentId = primary.agentId || agentIdFromPath(primary.path);
  st.trackedPath = primary.path;
  st.title = sessionTitleFor(primary.path, st.sessionId, primary.mtimeMs) || '';
  st.partialBuf = Buffer.alloc(0);
  let raw = null;
  try { if (primary.size <= 40 * 1024 * 1024) raw = fs.readFileSync(primary.path, 'utf8'); } catch {}
  const lines = raw !== null ? raw.split('\n').filter((s) => s.trim()) : [];
  if (fresh && lines.length > 0 && lines.length <= 12) {
    // Newly created / just-active session: replay existing lines as live so the first TTFT can be measured.
    st.offset = primary.size;
    st.lineCount = lines.length;
    for (const l of lines) {
      try {
        const o = JSON.parse(l);
        if (o && o.role) {
          if (!st.title && o.role === 'user') st.title = normalizeSessionTitle(o.content);
          applyTrajEvent(parseTrajEvent(o, Date.now()), st);
        }
      } catch {}
    }
  } else {
    st.offset = primary.size;
    st.lineCount = lines.length || countLinesOfFile(primary.path);
    if (raw !== null) {
      const mt = primary.mtimeMs || Date.now();
      for (const l of lines) {
        try {
          const o = JSON.parse(l);
          if (o && typeof o === 'object' && o.role) {
            if (!st.title && o.role === 'user') st.title = normalizeSessionTitle(o.content);
            accumulateComposition(parseTrajEvent(o, mt), st);
          }
        } catch {}
      }
    } else {
      // Only an unreadable or oversized (>40 MB) trajectory is marked incomplete — an empty file
      // (`raw === ''`) is a valid freshly-created session, not a truncated reconstruction.
      st.composition.complete = false;
    }
  }
  st.primarySize = primary.size;
  st.primaryMtime = primary.mtimeMs;
  st.lastAccessAt = now;
  addEvent('session', '已连接当前会话轨迹');
  persistState(st);
}

function readNewTrajLines(filePath, size, st) {
  if (size <= st.offset) return [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(size - st.offset);
    const n = fs.readSync(fd, buf, 0, buf.length, st.offset);
    st.offset += n;
    const chunk = Buffer.concat([st.partialBuf, buf.subarray(0, n)]);
    let lastNl = -1;
    for (let i = chunk.length - 1; i >= 0; i--) if (chunk[i] === 0x0a) { lastNl = i; break; }
    if (lastNl < 0) { st.partialBuf = chunk; return []; }
    const complete = chunk.subarray(0, lastNl).toString('utf8');
    st.partialBuf = Buffer.from(chunk.subarray(lastNl + 1));
    return complete.split('\n').map((s) => s.trim()).filter(Boolean);
  } finally { fs.closeSync(fd); }
}

function pollTrajState(file, st, now = Date.now()) {
  if (!file || !st) return;
  // Always stat the active file here: a cached directory listing can carry an older size (e.g. a pinned
  // panel just read a newly appended line), and treating that stale size as truncation would reset the
  // offset backwards and re-consume already-counted lines/steps.
  let fsize = Number(file.size) || 0, fmtime = Number(file.mtimeMs) || 0;
  try { const s = fs.statSync(file.path); if (s.isFile()) { fsize = s.size; fmtime = s.mtimeMs; } } catch {}
  st.lastScanAt = now;
  st.primarySize = fsize;
  st.primaryMtime = fmtime;
  if (!st.trackedPath || st.trackedPath !== file.path) { switchToPrimary({ ...file, size: fsize, mtimeMs: fmtime }, st); return; }
  if (fsize < st.offset) {
    // File truncated/rotated: restart from its current end.
    st.offset = fsize;
    st.partialBuf = Buffer.alloc(0);
    return;
  }
  if (fsize === st.offset) return;
  const newLines = readNewTrajLines(file.path, fsize, st);
  for (const l of newLines) {
    st.lineCount++;
    try {
      const o = JSON.parse(l);
      if (o && typeof o === 'object' && o.role) {
        if (!st.title && o.role === 'user') st.title = normalizeSessionTitle(o.content);
        applyTrajEvent(parseTrajEvent(o, Date.now()), st);
      }
    } catch {}
  }
}

function evictSessionStates(keepId) {
  if (sessionStates.size <= SESSION_STATE_MAX) return;
  const rows = [...sessionStates.entries()]
    .filter(([id]) => id !== keepId && id !== defaultSessionId)
    .sort((a, b) => (a[1].lastAccessAt || 0) - (b[1].lastAccessAt || 0));
  while (sessionStates.size > SESSION_STATE_MAX && rows.length) {
    const [id] = rows.shift();
    sessionStates.delete(id);
  }
}

function getOrCreateSessionState(file) {
  let st = sessionStates.get(file.sessionId);
  if (!st) { st = emptySessionState(file.sessionId); sessionStates.set(file.sessionId, st); }
  st.lastAccessAt = Date.now();
  if (!st.trackedPath) {
    let f = file;
    try { const s = fs.statSync(file.path); f = { ...file, size: s.size, mtimeMs: s.mtimeMs }; } catch {}
    switchToPrimary(f, st);
  } else {
    // On-demand incremental refresh from the pinned session's own file (fresh stat, no catalog wait).
    try {
      const s = fs.statSync(st.trackedPath);
      pollTrajState({ path: st.trackedPath, sessionId: st.sessionId, agentId: st.agentId, size: s.size, mtimeMs: s.mtimeMs }, st);
    } catch {}
  }
  evictSessionStates(file.sessionId);
  return st;
}

// Poll cadence is 500ms; the directory walk stays cached (root mtime / 15s safety net), but active
// session files are stat'ed on every poll so appended events appear within ~0.5s.
// Hysteresis: keep following the current session only while it was just active (1.5s), then hop to
// the newest active file. Per-session states live in sessionStates, so hopping never resets samples.
const TRAJ_STICKY_MS = 1500;
function pollTraj() {
  const now = Date.now();
  const files = findSessionFiles();
  const newest = files[0];
  if (!newest) return;
  let primary = newest;
  if (defaultSessionId && newest.sessionId !== defaultSessionId) {
    const curFile = files.find((f) => f.sessionId === defaultSessionId);
    if (curFile && now - curFile.mtimeMs < TRAJ_STICKY_MS) primary = curFile;
  }
  let st = sessionStates.get(primary.sessionId);
  if (!st) { st = emptySessionState(primary.sessionId); sessionStates.set(primary.sessionId, st); }
  if (defaultSessionId !== primary.sessionId) {
    defaultSessionId = primary.sessionId;
    st.lastAccessAt = now;
    if (!st.trackedPath || st.trackedPath !== primary.path) switchToPrimary(primary, st);
    else pollTrajState(primary, st, now);
    evictSessionStates(primary.sessionId);
    return;
  }
  st.lastAccessAt = now;
  if (!st.trackedPath || st.trackedPath !== primary.path) switchToPrimary(primary, st);
  else pollTrajState(primary, st, now);
}

function derivePhaseInfo(now = Date.now(), st = currentDefaultState()) {
  const ev = st.lastEvent;
  let phase = 'idle', phaseSince = null, statusText = '等待轨迹';
  if (st.trackedPath) {
    statusText = '已连接，等待活动';
    if (ev) {
      phaseSince = ev.t;
      const age = now - ev.t;
      if (ev.role === 'user') { phase = 'waiting_first'; statusText = '等待首字'; }
      else if (ev.role === 'tool') { phase = 'generating'; statusText = '模型生成中'; }
      else if (ev.role === 'assistant' && ev.hasToolCalls) { phase = 'tool'; statusText = `工具执行中 · ${ev.tools.join(' / ')}`; }
      else if (ev.role === 'assistant') { phase = 'idle'; statusText = '已回复'; }
      if (age > 15 * 60 * 1000) { phase = 'idle'; statusText = '空闲'; }
    }
  }
  return { phase, phaseSince, statusText };
}

function buildDoubaoSnapshot(st = currentDefaultState()) {
  const now = Date.now();
  const ev = st.lastEvent;
  const { phase, phaseSince, statusText } = derivePhaseInfo(now, st);
  const steps = st.stepHistory || [];
  const recent = steps.slice(-10);
  const tpsAvg = recent.length ? round1(recent.reduce((a, b) => a + b.tps, 0) / recent.length) : null;
  const ttfts = st.ttftHistory || [];
  const ttftAvg = ttfts.length ? Math.round(ttfts.reduce((a, b) => a + b.ms, 0) / ttfts.length) : null;
  const tools = st.toolHistory || [];
  const toolAvg = tools.length ? Math.round(tools.reduce((a, b) => a + b.ms, 0) / tools.length) : null;
  const model = readDoubaoModelSelection();
  const composition = buildCompositionSnapshot(now, st);
  const cid = currentConversationId(st);
  const usage = buildUsageSnapshot(cid, now);
  maybeProbeQuotaBalance(now);
  usage.remaining = buildQuotaBalanceSnapshot(now);
  const ttftFrontend = buildFrontendTtftSnapshot(cid, now);
  const effort = buildEffortSnapshot(model, st);
  const realSample = buildRealSampleSnapshot(model, now, st);
  const context = buildContextSnapshot(model, now, realSample.route || null, st);
  return {
    ok: !!st.trackedPath,
    estimated: true,
    note: '模型选择/思考强度/发送记录采样键（前端日志）/每轮额度消耗取自豆包本地数据与前端日志（实读；发送记录采样仅代表前端发送记录，不等同服务端实际推理模型）；当前上下文用量为双轨口径：优先实读多宿主 IndexedDB（聊天 / 技能启动器 / 文本选取）消息缓存中的 ext.context_window_usage（system_prompt + messages + skills + tools，缺失时标「本地不可读」并由本地轨迹重建估算兜底）；本地轨迹重建估算（经验口径，非服务端数值，单轮超窗时如实标「估算超窗」并保留原始估算，不截平、不伪造截断或压缩计数）、整会话可见内容构成、token/s 与热缓存（参考 TTL 为本地经验值、非豆包官方缓存时长）为本地估算；TTFT 首字延迟优先取自豆包前端日志 e2e_message_trace.first_token_receive_elapsed_ms（实读），无样本时回退本地轨迹间隔估算；前端日志不含余额字段（usage.balance 仍标本地不可读），剩余额度改为只读豆包「订阅与额度管理」弹窗实读（套餐 / 赠送，见 usage.remaining，读不到如实标未读到、不估算）',
    session: {
      id: st.sessionId || null,
      shortId: st.sessionId ? String(st.sessionId).slice(-6) : null,
      agentId: st.agentId || null,
      title: st.title || (st.sessionId && st.trackedPath ? sessionTitleFor(st.trackedPath, st.sessionId, st.primaryMtime) : '') || '',
      available: !!st.trackedPath,
    },
    model, effort, usage, ttftFrontend, context, realSample, quota: buildQuotaSnapshot(model, composition, effort),
    phase, phaseSince, statusText,
    lastEvent: ev, lastEventAt: ev?.t || null,
    idleSec: ev ? round1((now - ev.t) / 1000) : null,
    lastTTFT: st.lastTTFT, ttftAvgMs: ttftAvg, ttftHistory: ttfts.slice(-16),
    lastStep: st.lastStep, tpsAvg, stepHistory: steps.slice(-24),
    lastTool: st.lastTool, toolAvgMs: toolAvg, toolHistory: tools.slice(-12),
    totals: st.totals, lineCount: st.lineCount,
    composition,
    fileUpdatedAt: st.primaryMtime || null,
  };
}

// ---------------------------------------------------------------- Doubao-native derived views (models · composition · trend)
// Model catalog stays fresh without reading the menu on every snapshot:
//   source signature (file name:size:mtime) + TTL gate → only re-parse when the launcher IndexedDB actually changed;
//   parsing is read-only pure Node (LevelDB table/WAL + Snappy + V8 deserialize), never touches the running app's lock/DB;
//   on failure the last valid catalog is kept and marked stale; bundled models.json is the final baseline.
const MODELS_PATH = path.join(__dirname, 'models.json');
const CATALOG_STATE_PATH = path.join(STATE_DIR, 'catalog-state.json');
const CATALOG_DEFAULTS = { autoRefresh: true, refreshTtlSec: 300, sourceDir: '', fixtureFile: '' };
const CATALOG_CFG = (() => {
  const src = { ...CATALOG_DEFAULTS, ...(fileConfig.catalog && typeof fileConfig.catalog === 'object' ? fileConfig.catalog : {}) };
  const o = {
    autoRefresh: src.autoRefresh !== false,
    refreshTtlSec: clamp(Math.round(Number(src.refreshTtlSec) || 300), 1, 86400),
    sourceDir: typeof src.sourceDir === 'string' ? src.sourceDir : '',
    fixtureFile: typeof src.fixtureFile === 'string' ? src.fixtureFile : '',
  };
  if (process.env.DOUBAO_CATALOG_FIXTURE) o.fixtureFile = process.env.DOUBAO_CATALOG_FIXTURE;
  if (process.env.DOUBAO_LAUNCHER_IDB_DIR) o.sourceDir = process.env.DOUBAO_LAUNCHER_IDB_DIR;
  return o;
})();
const CATALOG_FIXTURE_FILE = CATALOG_CFG.fixtureFile;
const LAUNCHER_IDB_DIR = CATALOG_CFG.sourceDir || (DOUBAO_PROFILE_DIR ? path.join(DOUBAO_PROFILE_DIR, 'IndexedDB', 'chrome_doubao-launcher_0.indexeddb.leveldb') : '');
const CONV_MODE_LABELS = { office: '办公', creation: '创作', chat: '对话' };
const CATALOG_FAMILY_ORDER = ['豆包', 'DeepSeek', 'Kimi', 'Qwen', 'GLM', 'MiniMax', 'MiMo', 'Step', '其他'];

const modelCatalogCache = { key: '', value: null };
function normalizeCatalog(raw) {
  const models = Array.isArray(raw && raw.models) ? raw.models : [];
  const modes = Array.isArray(raw && raw.modes) ? raw.modes : [];
  const meta = raw && raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
  const families = Array.isArray(meta.families) && meta.families.length
    ? meta.families
    : [...new Set(models.map((m) => m.family))].map((name) => ({ name, count: models.filter((m) => m.family === name).length }));
  return { meta: { ...meta, modelCount: models.length, modeCount: modes.length, families }, models, modes };
}
function readBundledCatalog() {
  try {
    const st = fs.statSync(MODELS_PATH);
    const key = `${st.size}:${st.mtimeMs}`;
    if (modelCatalogCache.value && modelCatalogCache.key === key) return modelCatalogCache.value;
    const val = normalizeCatalog(JSON.parse(fs.readFileSync(MODELS_PATH, 'utf8')));
    val.meta.title = val.meta.title || '豆包模型一览';
    val.meta.source = 'bundled';
    val.meta.sourceLabel = '内置模型目录基线（models.json 打包快照）';
    val.meta.sourceDetail = 'models.json';
    val.meta.note = '当前显示的是打包基线快照；等待豆包本地菜单解析成功后会替换为实时目录。';
    modelCatalogCache.key = key;
    modelCatalogCache.value = val;
    return val;
  } catch (e) {
    return { meta: { title: '豆包模型一览', source: 'missing', sourceLabel: '模型目录缺失', modelCount: 0, modeCount: 0, families: [], note: 'models.json 不可读：' + String(e.message || e) }, models: [], modes: [] };
  }
}

const catalogState = {
  catalog: null, sourceKind: 'bundled', sourceSig: null, sourceSigShort: null, sourceDetail: '',
  sourceLabel: '', refreshedAt: null, lastCheckAt: 0, lastAttemptAt: null, lastError: null,
  parseNote: '', stale: false, refreshCount: 0, lastDurationMs: null, refreshing: false, refreshPromise: null,
};
let catalogModelIndex = new Map();
let catalogModeIndex = new Map();
function setActiveCatalog(cat) {
  catalogState.catalog = cat;
  catalogModelIndex = new Map();
  catalogModeIndex = new Map();
  if (cat) {
    for (const m of cat.models || []) if (m && m.key) catalogModelIndex.set(String(m.key), m);
    for (const m of cat.modes || []) if (m && m.key) catalogModeIndex.set(String(m.key), m);
  }
}
// Bump when the menu parser / validation changes: old cached catalogs are re-parsed once on next check.
const CATALOG_PARSER_VERSION = 2;
(function initCatalogState() {
  const bundled = readBundledCatalog();
  setActiveCatalog(bundled);
  catalogState.sourceLabel = bundled.meta.sourceLabel || '内置模型目录基线';
  catalogState.sourceDetail = bundled.meta.sourceDetail || 'models.json';
  try {
    const saved = JSON.parse(fs.readFileSync(CATALOG_STATE_PATH, 'utf8'));
    if (saved && saved.parserVersion === CATALOG_PARSER_VERSION && saved.catalog && Array.isArray(saved.catalog.models) && saved.catalog.models.length) {
      setActiveCatalog(normalizeCatalog(saved.catalog));
      catalogState.sourceKind = 'cache';
      catalogState.sourceSig = saved.sourceSig || null;
      catalogState.sourceSigShort = saved.sourceSigShort || (saved.sourceSig ? hashShort(saved.sourceSig) : null);
      catalogState.sourceDetail = saved.sourceDetail || '';
      catalogState.sourceLabel = saved.sourceLabel || '豆包本地菜单缓存（上次成功刷新）';
      // Old state files may contain an absolute local path; scrub it on load.
      const isFixtureSrc = /夹具/.test(catalogState.sourceLabel);
      const scrubDetail = (v) => (!v || path.isAbsolute(v) || /^[A-Za-z]:[\\/]/.test(v)) ? displaySourcePath('', isFixtureSrc ? 'fixture' : 'live') : v;
      catalogState.sourceDetail = scrubDetail(catalogState.sourceDetail);
      if (catalogState.catalog && catalogState.catalog.meta) catalogState.catalog.meta.sourceDetail = catalogState.sourceDetail;
      catalogState.refreshedAt = saved.refreshedAt || null;
      catalogState.refreshCount = Number(saved.refreshCount) || 0;
      catalogState.lastDurationMs = saved.lastDurationMs ?? null;
      catalogState.parseNote = saved.parseNote || (saved.catalog.meta && saved.catalog.meta.parseNote) || '';
      catalogState.lastError = saved.lastError || null;
    }
  } catch {}
})();
function persistCatalogState() {
  try {
    if (!catalogState.catalog || catalogState.sourceKind === 'bundled') return;
    fs.writeFileSync(CATALOG_STATE_PATH, JSON.stringify({
      savedAt: Date.now(), parserVersion: CATALOG_PARSER_VERSION, catalog: catalogState.catalog,
      sourceSig: catalogState.sourceSig, sourceSigShort: catalogState.sourceSigShort, sourceDetail: catalogState.sourceDetail,
      sourceLabel: catalogState.sourceLabel, refreshedAt: catalogState.refreshedAt, refreshCount: catalogState.refreshCount,
      lastDurationMs: catalogState.lastDurationMs, parseNote: catalogState.parseNote, lastError: catalogState.lastError,
    }));
  } catch {}
}

function computeCatalogSourceSig() {
  if (CATALOG_FIXTURE_FILE) {
    try {
      const st = fs.statSync(CATALOG_FIXTURE_FILE);
      const sig = `fixture:${st.size}:${Math.round(st.mtimeMs)}`;
      return { ok: true, sig, short: hashShort(sig), detail: CATALOG_FIXTURE_FILE, label: '目录夹具文件（fixture 测试源）', fileCount: 1, totalBytes: st.size };
    } catch (e) {
      return { ok: false, sig: `fixture-missing:${displaySourcePath(CATALOG_FIXTURE_FILE, 'fixture')}`, short: hashShort('fixture-missing'), detail: displaySourcePath(CATALOG_FIXTURE_FILE, 'fixture'), label: '目录夹具文件', fileCount: 0, totalBytes: 0, error: '夹具文件不可读：' + String(e.code || 'unreadable') };
    }
  }
  try {
    const names = fs.readdirSync(LAUNCHER_IDB_DIR).filter((n) => /\.(ldb|log|sst)$/i.test(n)).sort();
    let total = 0;
    const segs = [];
    for (const n of names) {
      try {
        const st = fs.statSync(path.join(LAUNCHER_IDB_DIR, n));
        total += st.size;
        segs.push(`${n}:${st.size}:${Math.round(st.mtimeMs)}`);
      } catch {}
    }
    if (!segs.length) throw Object.assign(new Error('未找到菜单 IndexedDB 数据文件'), { code: 'ENOENT' });
    const sig = `idb:${segs.join('|')}`;
    return { ok: true, sig, short: hashShort(sig), detail: displaySourcePath(LAUNCHER_IDB_DIR, 'live'), label: '豆包启动器菜单 IndexedDB', fileCount: segs.length, totalBytes: total };
  } catch (e) {
    return { ok: false, sig: `idb-error:${String(e.code || e.message || e)}`, short: hashShort('idb-error'), detail: displaySourcePath(LAUNCHER_IDB_DIR, 'live'), label: '豆包启动器菜单 IndexedDB', fileCount: 0, totalBytes: 0, error: '菜单目录不可读：' + String(e.code || 'unreadable') };
  }
}

function catalogFamilyOf(name, key) {
  if (/^豆包/.test(name) || /^seed-/.test(key)) return '豆包';
  const m = /^(DeepSeek|Kimi|Qwen|GLM|MiniMax|MiMo|Step)/i.exec(name);
  if (!m) return '其他';
  const hit = { deepseek: 'DeepSeek', kimi: 'Kimi', qwen: 'Qwen', glm: 'GLM', minimax: 'MiniMax', mimo: 'MiMo', step: 'Step' }[m[1].toLowerCase()];
  return hit || m[1];
}

function parseCatalogFromMenuData(raw) {
  const st = raw && typeof raw === 'object' ? raw : {};
  const ms = st.state && st.state.modeSelectData ? st.state.modeSelectData : (st.modeSelectData || null);
  if (!ms || typeof ms !== 'object') throw new Error('菜单数据结构不符：缺少 state.modeSelectData（顶层字段：' + (Object.keys(st).slice(0, 6).join(', ') || '无') + '）— 豆包菜单格式可能已变化，需要更新解析器');
  const cfg = ms.modeSelectConfig || {};
  const list = Array.isArray(cfg.menu_item_list) ? cfg.menu_item_list : [];
  if (!list.length) throw new Error('菜单数据结构不符：modeSelectConfig.menu_item_list 为空或缺失（modeSelectConfig 字段：' + (Object.keys(cfg).slice(0, 6).join(', ') || '无') + '）— 豆包菜单格式可能已变化，需要更新解析器');
  const models = [], modes = [];
  let skipped = 0;
  for (const m of list) {
    if (!m || typeof m !== 'object') { skipped += 1; continue; }
    const key = String(m.model_item_key ?? '').trim();
    if (!key) { skipped += 1; continue; }
    const extra = m.model_extra_params || {};
    const windowSize = Number(extra.total_window_size) || null;
    const tags = (Array.isArray(m.tag_list) ? m.tag_list : []).map((t) => String(t && t.text != null ? t.text : '').trim()).filter(Boolean);
    const rec = m.reasoning_effort_config || {};
    const options = (Array.isArray(rec.option_list) ? rec.option_list : []).map((o) => ({ level: o.level, name: o.name }));
    const defLevel = rec.default_level ?? null;
    const defOpt = options.find((o) => o.level === defLevel);
    const base = {
      key, name: String(m.name || key || '未命名'), tags, window: windowSize,
      windowLabel: windowSize ? (windowSize % 1000 === 0 ? (windowSize / 1000) + 'k' : String(windowSize)) : null,
      memoryProfile: extra.memory_profile || null,
      efforts: options.map((o) => o.name), effortLevels: options,
      defaultEffort: defOpt ? defOpt.name : null, defaultLevel: defLevel,
      conversationModes: (Array.isArray(m.conversation_mode_list) ? m.conversation_mode_list : []).map((x) => CONV_MODE_LABELS[x] || x),
      needLogin: m.need_login === true, itemId: m.item_id ?? null, menuType: m.menu_type ?? null,
    };
    if (Number(m.agent_mode) === 2) {
      modes.push({ ...base, family: '对话模式' });
    } else {
      const multM = /([0-9]+(?:\.[0-9]+)?)\s*[xX]/.exec(tags.join(' '));
      models.push({ ...base, family: catalogFamilyOf(base.name, base.key), priceMultiplier: multM ? Number(multM[1]) : null, retiring: tags.some((t) => t.includes('下线')) });
    }
  }
  if (!models.length) throw new Error(`菜单结构校验失败：menu_item_list 共 ${list.length} 项，但未解析出任何模型（跳过 ${skipped} 项无效条目）— 可能字段名已变更，需要更新解析器`);
  const noWindow = models.filter((m) => !m.window).length;
  const noEfforts = models.filter((m) => !m.efforts.length).length;
  if (noWindow === models.length && noEfforts === models.length) throw new Error(`菜单结构校验失败：${models.length} 个模型条目都缺少窗口与思考档位字段 — 可能豆包菜单字段已变更，需要更新解析器`);
  const parseNote = `结构校验通过：menu_item_list ${list.length} 项 → ${models.length} 模型 / ${modes.length} 模式${skipped ? `（跳过 ${skipped} 项缺键条目）` : ''}${noWindow ? ` · ${noWindow} 个缺窗口字段` : ''}`;
  const families = CATALOG_FAMILY_ORDER.map((name) => ({ name, count: models.filter((m) => m.family === name).length })).filter((f) => f.count > 0);
  return normalizeCatalog({
    meta: {
      title: '豆包模型一览', source: 'doubao-local-model-menu',
      parseNote,
      sourceLabel: CATALOG_FIXTURE_FILE ? '豆包模型目录夹具（测试源）' : '豆包本地模型选择菜单（IndexedDB 实时解析）',
      sourceDetail: displaySourcePath(CATALOG_FIXTURE_FILE || LAUNCHER_IDB_DIR, CATALOG_FIXTURE_FILE ? 'fixture' : 'live'),
      defaultModeSelectValue: ms.defaultModeSelectValue ?? null,
      note: '模型清单与价格倍率/下线标注来自豆包本地模型选择菜单缓存，是本地快照而非服务端实时配额或计费；当前选中模型以 Local Storage 的 mode_select_value 实读为准。',
    },
    models, modes,
  });
}

// ---- Pure-Node reader for the launcher IndexedDB menu record (no Chrome, no writes to the DB)
// Chromium stores each IndexedDB value as a SerializedScriptValue wire blob: [varint prefix][0xFF 0x11][flags][payload],
// where flags=2 means the payload is a Snappy-compressed V8-serialized object (small values are stored plain).
// The V8 payload itself starts with the standard 0xFF 0x0F header and is decoded with node:v8.
function snappyDecompress(buf) {
  let p = 0, len = 0, shift = 0, b;
  do { if (p >= buf.length) throw new Error('snappy: truncated length'); b = buf[p++]; len |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
  const out = Buffer.allocUnsafe(len);
  let o = 0;
  while (p < buf.length && o < len) {
    const tag = buf[p++], t = tag & 3;
    if (t === 0) {
      let l = tag >> 2;
      if (l < 60) l += 1;
      else { const n = l - 59; l = 0; for (let i = 0; i < n; i++) l |= buf[p++] << (8 * i); l = (l >>> 0) + 1; }
      if (p + l > buf.length) l = buf.length - p;
      buf.copy(out, o, p, p + l); p += l; o += l;
    } else {
      let l, off;
      if (t === 1) { l = ((tag >> 2) & 7) + 4; off = ((tag & 0xe0) << 3) | buf[p++]; }
      else if (t === 2) { l = (tag >> 2) + 1; off = buf.readUInt16LE(p); p += 2; }
      else { l = (tag >> 2) + 1; off = buf.readUInt32LE(p); p += 4; }
      if (!off || off > o) throw new Error('snappy: bad back-reference');
      for (let i = 0; i < l && o < len; i++) { out[o] = out[o - off]; o++; }
    }
  }
  return out.subarray(0, Math.min(o, len));
}
function readVarint(buf, p) { let r = 0, s = 0, b; do { b = buf[p++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return [r, p]; }

function idbParseBlock(blk) {
  if (blk.length < 8) return [];
  const nRestart = blk.readUInt32LE(blk.length - 4);
  const end = blk.length - 4 - nRestart * 4;
  if (end <= 0 || end > blk.length) return [];
  let p = 0, prev = Buffer.alloc(0); const out = [];
  while (p < end) {
    let shared, nShared, nVal;
    [shared, p] = readVarint(blk, p); [nShared, p] = readVarint(blk, p); [nVal, p] = readVarint(blk, p);
    if (p + nShared + nVal > blk.length) break;
    const key = Buffer.concat([prev.subarray(0, Math.min(shared, prev.length)), blk.subarray(p, p + nShared)]);
    p += nShared; prev = key;
    out.push({ key, value: blk.subarray(p, p + nVal) }); p += nVal;
  }
  return out;
}
// LevelDB table (.ldb): footer → index block → data blocks; returns IDB entries {key(user key), seq, type, value}.
function idbParseTable(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 48) return [];
  const ft = buf.subarray(buf.length - 48);
  let p = 0, a, b, c, mSize;
  [a, p] = readVarint(ft, p); [b, p] = readVarint(ft, p); [c, p] = readVarint(ft, p); [mSize, p] = readVarint(ft, p);
  const readBlock = (off, size) => { const raw = buf.subarray(off, off + size); return off + size < buf.length && buf[off + size] === 1 ? snappyDecompress(raw) : raw; };
  const out = [];
  for (const idx of idbParseBlock(readBlock(c, mSize))) {
    let bo, q, bs; [bo, q] = readVarint(idx.value, 0); [bs] = readVarint(idx.value, q);
    if (bo + bs > buf.length || bs === 0) continue;
    for (const kv of idbParseBlock(readBlock(bo, bs))) {
      if (kv.key.length < 8) continue;
      const tail = kv.key.readBigUInt64LE(kv.key.length - 8);
      out.push({ key: kv.key.subarray(0, kv.key.length - 8), type: Number(tail & 0xffn), seq: Number(tail >> 8n), value: kv.value });
    }
  }
  return out;
}
// LevelDB write-ahead log (.log): 32KB blocks, 7-byte record headers, WriteBatch records.
function idbParseWal(buf) {
  const recs = []; let pos = 0, acc = null;
  while (pos + 7 <= buf.length) {
    const left = 32768 - (pos % 32768);
    if (left < 7) { pos += left; continue; }
    const len = buf.readUInt16LE(pos + 4), type = buf[pos + 6];
    if (len === 0 && type === 0) { pos += left; continue; }
    if (type < 1 || type > 4 || pos + 7 + len > buf.length) break;
    const data = buf.subarray(pos + 7, pos + 7 + len); pos += 7 + len;
    if (type === 1) recs.push(data);
    else if (type === 2) acc = Buffer.from(data);
    else if (type === 3) { if (acc) acc = Buffer.concat([acc, data]); }
    else if (type === 4 && acc) { recs.push(Buffer.concat([acc, data])); acc = null; }
  }
  const out = [];
  for (const r of recs) {
    if (r.length < 12) continue;
    const seq0 = Number(r.readBigUInt64LE(0)), count = r.readUInt32LE(8); let p = 12;
    for (let i = 0; i < count && p < r.length; i++) {
      const tag = r[p++]; let kl; [kl, p] = readVarint(r, p);
      const key = r.subarray(p, p + kl); p += kl;
      if (tag === 1) { let vl; [vl, p] = readVarint(r, p); out.push({ key, type: 1, seq: seq0 + i, value: r.subarray(p, p + vl) }); p += vl; }
      else if (tag === 0) out.push({ key, type: 0, seq: seq0 + i, value: null });
    }
  }
  return out;
}
function decodeIdbSsv(v) {
  if (!v || v.length < 16) return null;
  let inner = v;
  const m = v.indexOf(Buffer.from('ff1102', 'hex'));
  if (m >= 0) { try { inner = snappyDecompress(v.subarray(m + 3)); } catch { return null; } }
  let i = inner.indexOf(Buffer.from('ff0f', 'hex'));
  while (i >= 0) {
    try { return v8.deserialize(inner.subarray(i)); } catch { i = inner.indexOf(Buffer.from('ff0f', 'hex'), i + 2); }
  }
  return null;
}

// Reads all .ldb/.log segments of the launcher IndexedDB, keeps the newest record per key and returns the newest menu object.
// Throws descriptive Errors (with scan stats) when files are missing, unreadable, undecodable or the menu shape changed,
// so the caller can keep the last valid catalog, mark it stale and tell the user to update the parser.
function extractMenuViaIdb() {
  try {
    if (!fs.existsSync(LAUNCHER_IDB_DIR)) throw new Error('未找到豆包启动器菜单 IndexedDB 目录（可用 DOUBAO_LAUNCHER_IDB_DIR 或 config.json catalog.sourceDir 指定）');
    const names = fs.readdirSync(LAUNCHER_IDB_DIR).filter((n) => /\.(ldb|log|sst)$/i.test(n)).sort();
    if (!names.length) throw new Error('菜单 IndexedDB 目录中没有 .ldb/.log 数据文件（豆包可能尚未初始化或已更换存储位置）');
    const byKey = new Map();
    let records = 0, filesOk = 0, errors = 0, firstErr = '';
    for (const n of names) {
      let rows;
      try { rows = n.toLowerCase().endsWith('.log') ? idbParseWal(fs.readFileSync(path.join(LAUNCHER_IDB_DIR, n))) : idbParseTable(path.join(LAUNCHER_IDB_DIR, n)); }
      catch (e) { errors++; if (!firstErr) firstErr = `${n}: ${String((e && e.message) || e).slice(0, 80)}`; continue; }
      filesOk += 1;
      records += rows.length;
      for (const r of rows) {
        const k = r.key.toString('hex'); const cur = byKey.get(k);
        if (cur == null || r.seq > cur.seq) byKey.set(k, r);
      }
    }
    const live = [...byKey.values()].filter((e) => e.type === 1 && e.value && e.value.length >= 256).sort((a, b) => b.seq - a.seq);
    let decoded = 0, shapeIssues = 0;
    for (const e of live) {
      const val = decodeIdbSsv(e.value);
      if (!val || typeof val !== 'object') continue;
      decoded += 1;
      const ms = val.state && val.state.modeSelectData ? val.state.modeSelectData : val.modeSelectData;
      if (!ms || typeof ms !== 'object') continue;
      if (!ms.modeSelectConfig || !Array.isArray(ms.modeSelectConfig.menu_item_list) || !ms.modeSelectConfig.menu_item_list.length) { shapeIssues += 1; continue; }
      return val;
    }
    const diag = `数据文件 ${names.length} 个（可读 ${filesOk}${errors ? ` / 解析失败 ${errors}：${firstErr}` : ''}）、去重记录 ${byKey.size} 条、候选 ${live.length} 条、已解码 ${decoded} 条${shapeIssues ? `、结构不符 ${shapeIssues} 条` : ''}`;
    const hint = '可能豆包更新了模型菜单的存储格式或字段结构，需要更新解析器；期间继续沿用上次有效目录（stale）。';
    if (!live.length) throw new Error(`IndexedDB 中没有可解码的菜单候选记录（${diag}）。${hint}`);
    if (!decoded) throw new Error(`IndexedDB 菜单记录存在但无法解码（${diag}）。${hint}`);
    throw new Error(`IndexedDB 记录中未解码出 menu_item_list 结构（${diag}）。${hint}`);
  } catch (e) {
    return Promise.reject(e);
  }
}

function catalogFreshness() {
  const ttlMs = CATALOG_CFG.refreshTtlSec * 1000;
  return {
    sourceKind: catalogState.sourceKind,
    sourceLabel: catalogState.sourceLabel,
    sourceDetail: catalogState.sourceDetail,
    sourceSig: catalogState.sourceSigShort,
    refreshedAt: catalogState.refreshedAt,
    lastCheckAt: catalogState.lastCheckAt || null,
    lastAttemptAt: catalogState.lastAttemptAt,
    nextCheckAt: catalogState.lastCheckAt ? catalogState.lastCheckAt + ttlMs : null,
    ttlSec: CATALOG_CFG.refreshTtlSec,
    autoRefresh: CATALOG_CFG.autoRefresh,
    refreshCount: catalogState.refreshCount,
    lastDurationMs: catalogState.lastDurationMs,
    parseNote: catalogState.parseNote || null,
    stale: catalogState.stale,
    staleReason: catalogState.stale ? (catalogState.lastError || '刷新失败') : null,
    lastError: catalogState.lastError,
    refreshing: catalogState.refreshing,
    fixture: !!CATALOG_FIXTURE_FILE,
    baseline: catalogState.sourceKind === 'bundled',
  };
}

function refreshCatalog({ reason = 'manual', forceReparse = false } = {}) {
  if (catalogState.refreshPromise) return catalogState.refreshPromise;
  const started = Date.now();
  catalogState.lastAttemptAt = started;
  catalogState.refreshing = true;
  const p = (async () => {
    const sigInfo = computeCatalogSourceSig();
    if (!forceReparse && catalogState.sourceKind !== 'bundled' && !catalogState.stale && sigInfo.ok && sigInfo.sig === catalogState.sourceSig) {
      // Source signature unchanged: do not re-read or rebuild the catalog. A disk-restored catalog whose
      // live source signature still matches is verified live-source content (reuse only skips decoding).
      if (catalogState.sourceKind === 'cache') catalogState.sourceKind = 'live';
      catalogState.lastCheckAt = Date.now(); catalogState.stale = false; catalogState.lastError = null;
      catalogState.refreshing = false;
      return { ok: true, changed: false, reused: true, sig: sigInfo.short, freshness: catalogFreshness() };
    }
    try {
      const raw = CATALOG_FIXTURE_FILE ? JSON.parse(fs.readFileSync(CATALOG_FIXTURE_FILE, 'utf8')) : await extractMenuViaIdb();
      const built = parseCatalogFromMenuData(raw);
      built.meta.sourceLabel = CATALOG_FIXTURE_FILE ? '豆包模型目录夹具（测试源）' : '豆包本地模型选择菜单（IndexedDB 实时解析）';
      built.meta.sourceDetail = sigInfo.detail;
      const now = Date.now();
      setActiveCatalog(built);
      catalogState.sourceKind = 'live';
      catalogState.sourceSig = sigInfo.sig;
      catalogState.sourceSigShort = sigInfo.short;
      catalogState.sourceDetail = sigInfo.detail;
      catalogState.sourceLabel = built.meta.sourceLabel;
      catalogState.refreshedAt = now;
      catalogState.lastCheckAt = now;
      catalogState.lastError = null;
      catalogState.parseNote = built.meta.parseNote || '';
      catalogState.stale = false;
      catalogState.refreshCount += 1;
      catalogState.lastDurationMs = now - started;
      catalogState.refreshing = false;
      persistCatalogState();
      addEvent('info', `模型目录已刷新：${built.models.length} 个模型 / ${built.modes.length} 个模式 · 签名 ${sigInfo.short}${reason ? ` · ${reason}` : ''}`);
      return { ok: true, changed: true, reused: false, sig: sigInfo.short, freshness: catalogFreshness() };
    } catch (e) {
      const now = Date.now();
      catalogState.lastCheckAt = now;
      catalogState.lastError = String((e && e.message) || e).slice(0, 300);
      catalogState.stale = true;
      catalogState.refreshing = false;
      persistCatalogState();
      addEvent('info', `模型目录刷新失败，保留上次有效目录（stale）：${catalogState.lastError}`);
      return { ok: false, changed: false, reused: false, error: catalogState.lastError, stale: true, freshness: catalogFreshness() };
    }
  })();
  catalogState.refreshPromise = p;
  p.finally(() => { if (catalogState.refreshPromise === p) catalogState.refreshPromise = null; });
  return p;
}

// TTL-gated signature check; spawns a refresh only when the launcher IndexedDB signature changed.
function autoCheckCatalog({ wait = false } = {}) {
  if (!CATALOG_CFG.autoRefresh) return Promise.resolve(null);
  const ttlMs = CATALOG_CFG.refreshTtlSec * 1000;
  const now = Date.now();
  if (catalogState.refreshPromise) return wait ? catalogState.refreshPromise : Promise.resolve(null);
  if (catalogState.lastCheckAt && now - catalogState.lastCheckAt < ttlMs) return Promise.resolve(null);
  catalogState.lastCheckAt = now;
  const sigInfo = computeCatalogSourceSig();
  if (!catalogState.stale && sigInfo.ok && sigInfo.sig === catalogState.sourceSig) {
    if (catalogState.sourceKind === 'cache') catalogState.sourceKind = 'live';
    return Promise.resolve({ ok: true, changed: false, reused: true, sigChecked: true, sig: sigInfo.short, freshness: catalogFreshness() });
  }
  const p = refreshCatalog({ reason: 'auto', forceReparse: false });
  return wait ? p : Promise.resolve(null);
}

function readModelCatalog() {
  const cat = catalogState.catalog || readBundledCatalog();
  return { meta: { ...cat.meta, freshness: catalogFreshness() }, models: cat.models, modes: cat.modes };
}

function findCatalogModel(key) {
  const raw = String(key || '').trim();
  if (!raw) return null;
  const hit = catalogModelIndex.get(raw) || catalogModeIndex.get(raw);
  if (hit) return hit;
  if (catalogState.catalog) return null;
  const cat = readBundledCatalog();
  return cat.models.find((m) => m.key === raw) || cat.modes.find((m) => m.key === raw) || null;
}

function buildDoubaoModelsSnapshot(modelSel, st = currentDefaultState()) {
  const cat = readModelCatalog();
  const currentKey = modelSel && modelSel.available ? modelSel.key : null;
  const current = currentKey ? (cat.models.find((m) => m.key === currentKey) || null) : null;
  const currentMode = currentKey && !current ? (cat.modes.find((m) => m.key === currentKey) || null) : null;
  return {
    meta: cat.meta,
    models: cat.models.map((m) => ({ ...m, isCurrent: m.key === currentKey })),
    modes: cat.modes.map((m) => ({ ...m, isCurrent: m.key === currentKey })),
    currentKey, current, currentMode, matched: !!(current || currentMode),
    realSample: buildRealSampleSnapshot(modelSel, Date.now(), st),
  };
}

const COMP_IDS = ['toolResult', 'toolCall', 'assistant', 'user', 'image', 'other'];
const COMP_LABELS = {
  toolResult: '工具结果', toolCall: '工具调用参数', assistant: '助手回复',
  user: '用户输入', image: '图片 / 附件', other: '其他角色',
};

function emptyComposition() {
  return {
    tokens: { toolResult: 0, toolCall: 0, assistant: 0, user: 0, image: 0, other: 0 },
    counts: { toolResult: 0, toolCall: 0, assistant: 0, user: 0, image: 0, other: 0 },
    tools: {},
    updatedAt: 0,
    complete: true,
  };
}

function accumulateComposition(ev, st = currentDefaultState()) {
  const comp = st.composition;
  if (!comp) return;
  const parts = ev.parts || {};
  for (const id of COMP_IDS) {
    const n = Number(parts[id]) || 0;
    if (n > 0) comp.tokens[id] = (comp.tokens[id] || 0) + n;
  }
  if (ev.role === 'tool') comp.counts.toolResult += 1;
  else if (ev.role === 'user') comp.counts.user += 1;
  else if (ev.role !== 'assistant') comp.counts.other += 1;
  if (parts.assistant > 0) comp.counts.assistant += 1;
  if (ev.imageCount > 0) comp.counts.image += ev.imageCount;
  const tcList = Array.isArray(ev.toolCalls) ? ev.toolCalls : [];
  comp.counts.toolCall += tcList.length;
  for (const tc of tcList) {
    const name = String(tc.name || 'tool');
    if (!comp.tools[name]) comp.tools[name] = { name, calls: 0, callTokens: 0, resultTokens: 0 };
    comp.tools[name].calls += 1;
    comp.tools[name].callTokens += Number(tc.tokens) || 0;
    if (tc.id && st.callNames) {
      st.callNames.set(String(tc.id), name);
      if (st.callNames.size > 4000) {
        const firstKey = st.callNames.keys().next().value;
        if (firstKey !== undefined) st.callNames.delete(firstKey);
      }
    }
  }
  if (ev.role === 'tool') {
    const name = (ev.toolCallId && st.callNames && st.callNames.get(String(ev.toolCallId))) || '其他工具';
    if (!comp.tools[name]) comp.tools[name] = { name, calls: 0, callTokens: 0, resultTokens: 0 };
    comp.tools[name].resultTokens += Number(parts.toolResult) || 0;
  }
  comp.updatedAt = ev.t || comp.updatedAt || Date.now();
  pushContextEvent(ev, st);
}

function buildCompositionSnapshot(now = Date.now(), st = currentDefaultState()) {
  const comp = st.composition || emptyComposition();
  const groups = COMP_IDS.map((id) => ({
    id,
    label: COMP_LABELS[id],
    tokens: Number(comp.tokens[id]) || 0,
    count: Number(comp.counts[id]) || 0,
  })).filter((g) => g.tokens > 0);
  const total = groups.reduce((a, g) => a + g.tokens, 0);
  for (const g of groups) g.pct = total > 0 ? g.tokens / total : 0;
  groups.sort((a, b) => b.tokens - a.tokens);
  const top = groups[0] ? { id: groups[0].id, label: groups[0].label, tokens: groups[0].tokens, pct: groups[0].pct, count: groups[0].count } : null;
  const tools = Object.values(comp.tools || {}).map((t) => {
    const callTokens = Number(t.callTokens) || 0;
    const resultTokens = Number(t.resultTokens) || 0;
    const tokens = callTokens + resultTokens;
    return { name: t.name, calls: Number(t.calls) || 0, callTokens, resultTokens, tokens, pct: total > 0 ? tokens / total : 0 };
  }).filter((t) => t.tokens > 0).sort((a, b) => b.tokens - a.tokens);
  return {
    estimated: true,
    available: !!st.trackedPath,
    source: 'doubao-trajectory',
    totalTokens: total,
    lineCount: st.lineCount,
    updatedAt: comp.updatedAt || st.primaryMtime || null,
    complete: comp.complete !== false,
    top,
    groups,
    tools: tools.slice(0, 16),
    toolCount: tools.length,
    note: '整会话可见内容累计（本地估算，CJK ×0.9 + 其他非 ASCII ×0.6 + ASCII ÷3.8 ≈ tokens；图片仅按链接字符估算），仅用于构成分析，不等于当前上下文窗口用量——当前窗口用量见首卡「当前上下文用量」。不代表服务端 usage 或计费口径。',
    readAt: now,
  };
}

async function buildHandoff(st = currentDefaultState()) {
  if (REPO && (!gitState.updatedAt || Date.now() - gitState.updatedAt > 4000)) { try { await sampleGit(); } catch {} }
  const d = buildDoubaoSnapshot(st);
  const cw = buildCacheWatchSnapshot(undefined, undefined, st);
  const taskList = [...tasks.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  const when = new Date().toLocaleString('zh-CN', { hour12: false });
  const lines = [];
  lines.push(`# 进度摘要 · ${when}`);
  lines.push('');
  lines.push(`- 项目：${REPO ? `已配置监测仓库（${REPO_SOURCE === 'auto' ? '自动识别' : '已配置'}，路径不输出）` : '未配置（可在看板「工程与构建」填写仓库路径，或设置 TRACE_PANE_REPO / config.json 的 repo）'}`);
  if (!REPO) {
    lines.push('- Git：未配置监测仓库，未采集');
  } else if (gitState.ok) {
    const state = gitState.changeTotal ? `${gitState.changeTotal} 项改动` : '工作区干净';
    lines.push(`- Git：${gitState.branch || '—'}${gitState.ahead ? ` ↑${gitState.ahead}` : ''}${gitState.behind ? ` ↓${gitState.behind}` : ''} · ${state} · ${gitState.commit?.short || '—'} ${gitState.commit?.subject || ''}`);
    if (gitState.changes?.length) lines.push(`- 改动文件：${gitState.changes.slice(0, 12).map((c) => `${c.code.trim() || '?'} ${c.path}`).join('；')}`);
  } else {
    lines.push(`- Git：暂不可用（${gitState.error || '未采集'}）`);
  }
  const totals = d.totals || {};
  const modelTxt = d.model?.available ? `${d.model.label}（${d.model.key} · 豆包本地模型选择实读）` : '未读到豆包本地模型选择';
  lines.push(`- 豆包模型：${modelTxt}`);
  const ef = d.effort || {};
  if (ef.available) {
    const sentTxt = ef.lastSent?.sentAt ? ` · 最近发送 ${new Date(ef.lastSent.sentAt).toLocaleTimeString('zh-CN', { hour12: false })}` : '';
    lines.push(`- 思考强度：${ef.label}（level ${ef.level} / 默认 ${ef.defaultName || '—'}${ef.isMax ? ' · 已到最高档' : ''}${sentTxt}）${ef.stale ? ' · 当前模型与最近发送模型不一致，待下次发送确认' : ''}`);
  } else {
    lines.push(`- 思考强度：未读到最近发送记录（菜单默认 ${ef.defaultName || '—'}，不代表当前选择）`);
  }
  const ctx = d.context || {};
  if (ctx.available) {
    const ctxStateTxt = { ok: '余量充足', warn: '接近 70% 提醒阈值', high: '高位（≥85%）', over: '估算超窗（单轮可见内容估算已超过窗口，不再按 100% 展示）', 'unknown-window': '未命中目录模型，窗口未知' }[ctx.state] || ctx.state;
    const ctxUsed = ctx.windowTokens
      ? (ctx.overWindow
        ? `≈ ≥${Math.round(ctx.windowTokens / 100) / 10}K/${Math.round(ctx.windowTokens / 1000)}K · 估算超窗（原始 ~${Math.round(ctx.rawUsedTokens)} tok，约 ${(ctx.rawPct * 100).toFixed(1)}% 窗口）`
        : `${Math.round(ctx.usedTokens / 100) / 10}K/${Math.round(ctx.windowTokens / 1000)}K${ctx.pct != null ? ` · ${(ctx.pct * 100).toFixed(1)}%` : ''}`)
      : `~${ctx.usedTokens} tok · 窗口未知`;
    const ctxResetTxt = ctx.boundaryResets ? ` · 估算起点前移 ${ctx.boundaryResets} 次（本地重建口径，非豆包真实压缩/截断）` : '';
    const truthTxt = ctx.truth?.available
      ? ` · 豆包「上下文用量」真值（${ctx.truth.sourceLabel || '多宿主 IndexedDB 消息缓存'}实读）：${Math.round(ctx.truth.usedTokens / 100) / 10}K/${Math.round(ctx.truth.windowTokens / 1000)}K · ${(ctx.truth.pct * 100).toFixed(1)}%`
      : ' · 豆包「上下文用量」真值：本地不可读';
    lines.push(`- 当前上下文用量（本地轨迹重建估算，非服务端数值）：${ctxUsed} · ${ctxStateTxt}${ctxResetTxt} · 整会话可见内容累计 ~${ctx.totalTokens} tok（仅用于构成分析，不等于当前上下文窗口用量）${truthTxt}${ctx.windowSource && ctx.windowSource !== 'selected' ? ` · 窗口来源：${ctx.windowSourceLabel || ctx.windowSource}` : ''}`);
  }
  const usage = d.usage || {};
  if (usage.available) {
    const uc = usage.current || {};
    const latestFree = uc.latest && uc.latestCharged && uc.latest.messageId !== uc.latestCharged.messageId && uc.latest.recv >= uc.latestCharged.recv ? uc.latest : null;
    const head = uc.latestCharged || uc.latest;
    if (head) lines.push(`- ${uc.latestCharged ? '最近计费轮消耗' : '最近一轮消耗（本会话暂无计费轮）'}（前端日志 commerce_usage_data_v1 实读${uc.latestCharged ? '，最近计费轮' : ''}）：${head.free ? '免费/减免 0 点' : `${head.total ?? '—'} 点`}（${head.primaryTypeLabel}${head.updates > 1 ? ` · ${head.updates} 次更新合并` : ''}${head.modelNames?.length ? ` · ${head.modelNames.join('/')}` : ''}）`);
    else lines.push('- 最近计费轮消耗：当前会话暂无额度事件（新会话或日志尚未落盘）');
    if (latestFree) lines.push(`- 其后最新一条消息为${latestFree.free ? '免费/减免 0 点' : `${latestFree.total ?? '未知'} 点`}（${latestFree.primaryTypeLabel}${latestFree.fullText ? ` · ${latestFree.fullText}` : ''}${latestFree.modelNames?.length ? ` · ${latestFree.modelNames.join('/')}` : ''}${latestFree.recv ? ` · ${new Date(latestFree.recv).toLocaleTimeString('zh-CN', { hour12: false })}` : ''}）`);
    const split = (uc.types || []).map((t) => `${t.label} ${t.amount} 点${t.type === 'waived' ? '（名义减免 · 未扣）' : ''}`).join(' / ');
    lines.push(`- 本会话累计真实消耗（按消息去重）：${uc.total ?? 0} 点 · ${uc.messageCount} 条消息（计费 ${uc.chargedCount} / 免费或减免 ${uc.freeCount}）${split ? ` · 拆分：${split}` : ''}`);
    if (usage.latest) lines.push(`- 全部日志中最近一条（可能属于其它会话）：${usage.latest.free ? '免费/减免' : `${usage.latest.total ?? '—'} 点`}（${usage.latest.primaryTypeLabel}${usage.latest.fullText ? ` · ${usage.latest.fullText}` : ''}${usage.latest.outsideCurrent ? ' · 非当前会话' : ''}）`);
    lines.push(`- 真实余额：${usage.balance?.label || '真实余额 · 本地不可读（日志不含余额）'}（日志不含余额字段，请以豆包「额度管理」为准）`);
  } else {
    lines.push('- 额度消耗（日志实读）：尚未在前端日志中读到 commerce_usage_data_v1 事件；真实余额本地不可读（日志不含余额）');
  }
  const rem = usage.remaining || {};
  if (rem.available) {
    lines.push(`- 剩余额度（${rem.exact ? '豆包「订阅与额度管理」弹窗实读' : '实读基数 + 其后日志消耗扣减（估算）'}）：合计 ${rem.totalRemaining} 点 · 套餐 ${rem.planRemaining} 点 · 赠送 ${rem.giftRemaining} 点${rem.readAt ? ` · 实读于 ${new Date(rem.readAt).toLocaleTimeString('zh-CN', { hour12: false })}` : ''}${rem.estimated ? ' · 扣减部分为本地估算，非服务端实时余额' : ''}`);
  } else {
    lines.push('- 剩余额度：尚未读到（在豆包打开「订阅与额度管理」弹窗即可自动实读，不估算）');
  }
  const rs = d.realSample || {};
  if (rs.available && rs.modelKey) {
    lines.push(`- 发送记录采样（前端日志 before_message_sending 实读）：${rs.modelName || '—'} · 键 ${rs.modelKey}${rs.mismatch ? ` · ⚠ 菜单标称「${rs.declaredVersion} 更新」与实际采样键日期 ${rs.keyVersion} 不一致` : ''}${rs.fallbackToLatest ? ' · 回退最近一次发送（当前会话尚无发送记录）' : ''} · 仅代表前端发送记录，不等同服务端实际推理模型`);
  }
  if (rs.route) {
    lines.push(`- 模型链路（当前选择 / 最近发送 / 最近计费）：${rs.route.detected ? '⚠ ' + (rs.route.label || '检测到模型路由/切换') : (rs.route.label || '—')}${rs.route.note ? ` · ${rs.route.note}` : ''}${ctx.windowSource === 'billing' || ctx.windowSource === 'sent' ? ` · 上下文窗口来源：${ctx.windowSourceLabel || ctx.windowSource}` : ''}`);
  }
  const quota = d.quota || {};
  if (quota.priceMultiplier != null || quota.weightedEst != null) {
    lines.push(`- 额度本地估算（辅助，非账单）：模型倍率 ${quota.priceMultiplier != null ? quota.priceMultiplier + 'x' : '—'} × 整会话可见内容 ~${quota.tokensEst ?? '—'} tok ≈ ${quota.weightedEst ?? '—'} 估算额度点（仅本地换算，非真实点数）`);
  }
  const comp = d.composition || {};
  if (comp.top) lines.push(`- 上下文构成（整会话可见内容累计，仅用于构成分析，不等于当前上下文窗口用量）：${comp.top.label}占比最高 ${Math.round(comp.top.pct * 100)}% · 整会话累计 ~${comp.totalTokens} tok`);
  const catalog = buildDoubaoModelsSnapshot(d.model);
  const fr = catalog.meta.freshness || {};
  lines.push(`- 豆包模型目录：${catalog.meta.modelCount} 个模型 / ${catalog.meta.modeCount} 个对话模式 · 来源 ${fr.sourceLabel || catalog.meta.sourceLabel || '—'} · ${fr.stale ? 'stale（刷新失败，保留上次有效目录）' : '有效'} · 最近刷新 ${fr.refreshedAt ? new Date(fr.refreshedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '—'} · 签名 ${fr.sourceSig || '—'}`);
  const ttftTxt = d.ttftFrontend && d.ttftFrontend.available
    ? `TTFT（前端日志实读） ${d.ttftFrontend.lastMs ?? '—'} ms`
    : `TTFT（发送到首段回复的本地估算） ${d.lastTTFT ?? '—'} ms`;
  lines.push(`- 豆包会话：${d.statusText || '—'} · 估算累计 ${totals.assistantSteps || 0} 步 / ~${totals.tokensEst || 0} tok · 最近步 ${d.lastStep?.tps ?? '—'} tok/s · ${ttftTxt}`);
  lines.push(`- 热缓存（本地估算，参考 TTL 可调、本地经验值、非豆包官方缓存时长）：${cw.label}${cw.remainingSec != null ? ` · 参考余量约 ${Math.round(cw.remainingSec)}s / ${cw.ttlSec}s` : ''} · 自动保温 ${cw.autoKeepWarm ? (cw.configured ? '已开启' : '已开启但未配置命令') : '关闭'}`);
  if (taskList.length) {
    lines.push(`- 推送任务：${taskList.map((t) => `${t.task} ${t.progress ?? 0}% ${t.status}${t.stage ? `（${t.stage}）` : ''}`).join('；')}`);
  } else {
    lines.push('- 推送任务：无');
  }
  const procs = procState.items || [];
  const procsFresh = procState.updatedAt && Date.now() - procState.updatedAt < 15000;
  lines.push(`- 活动构建进程：${procsFresh ? (procs.length ? procs.map((p) => `${p.label || p.kind}:${p.short || p.name}`).slice(0, 6).join('；') : '无') : '未展开工程面板（按需采集）'}`);
  const recent = feed.slice(0, 8);
  if (recent.length) {
    lines.push('', '## 最近动态');
    for (const e of recent) lines.push(`- ${new Date(e.t).toLocaleTimeString('zh-CN', { hour12: false })} · ${e.text}`);
  }
  lines.push('', '> 由 Trace Pane 一键整理；可直接粘贴到新会话作为继续工作的上下文。');
  return lines.join('\n');
}

// ---------------------------------------------------------------- on-demand sampling
// Stale-while-revalidate: system/process probes are slow on Windows (PowerShell spawn + WMI can take
// seconds), so HTTP snapshots never wait for a background refresh once a collector has been kicked.
// The first system request waits once so the initial payload has real CPU/GPU numbers; later polls
// return the latest completed sample immediately while a new sample runs in the background.
let sysEnsurePromise = null;
let sysAttemptAt = 0;
function kickSystemRefresh() {
  if (sysEnsurePromise) return sysEnsurePromise;
  sysAttemptAt = Date.now();
  sysEnsurePromise = (async () => {
    try {
      if (!sysState.updatedAt) { sampleSystem(); await new Promise((r) => setTimeout(r, 120)); }
      sampleSystem();
      await sampleGpu();
    } finally { sysEnsurePromise = null; }
  })();
  return sysEnsurePromise;
}
async function ensureSystemSample() {
  const now = Date.now();
  if (!sysAttemptAt) return kickSystemRefresh();
  if (now - sysAttemptAt >= 700 && !sysEnsurePromise) kickSystemRefresh();
  return;
}

let projectEnsurePromise = null;
let projectGitPromise = null;
let projectAttemptAt = 0;
let projectDoneAt = 0;
function kickProjectRefresh() {
  if (projectEnsurePromise) return projectEnsurePromise;
  projectAttemptAt = Date.now();
  // sampleGit() runs synchronously up to its first await, so the repo-less branch is visible immediately.
  const gp = sampleGit();
  const pp = sampleProcesses();
  projectGitPromise = gp;
  const p = Promise.allSettled([gp, pp]).then((rs) => {
    projectDoneAt = Date.now();
    if (projectEnsurePromise === p) projectEnsurePromise = null;
    return rs;
  });
  projectEnsurePromise = p;
  return p;
}
async function ensureProjectSample() {
  const now = Date.now();
  if (!projectAttemptAt) {
    // First project request: wait only for the fast git probe; the process probe continues in the background.
    kickProjectRefresh();
    try { await projectGitPromise; } catch {}
    return;
  }
  const lastDone = projectDoneAt || projectAttemptAt;
  if (!projectEnsurePromise && now - lastDone >= 1000) kickProjectRefresh();
  return;
}

// ---------------------------------------------------------------- cache watch (continuous, in-memory)
const CACHE_CONFIG_PATH = path.join(STATE_DIR, 'cache-watch.json');
const CACHE_STATE_PATH = path.join(STATE_DIR, 'cache-watch-state.json');
const CACHE_DEFAULTS = { enabled: true, ttlSec: 180, warnBeforeSec: 45, autoKeepWarm: false, cooldownSec: 60, maxPerSession: 3, command: '', commandTimeoutSec: 15 };
const KEEP_WARM_DISABLED = process.env.TRACE_PANE_DISABLE_KEEP_WARM === '1';
function parseWarmArgv(cmd) {
  const argv = [];
  let cur = '', quote = null, hasToken = false;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && cmd[i + 1] === '"') cur += cmd[++i];
      else cur += c;
    } else if (c === '"' || c === "'") { quote = c; hasToken = true; }
    else if (/\s/.test(c)) { if (hasToken) { argv.push(cur); cur = ''; hasToken = false; } }
    else if ('|&;<>$`'.includes(c)) return null;
    else { cur += c; hasToken = true; }
  }
  if (quote || hasToken) argv.push(cur);
  return argv.length ? argv : null;
}
function sanitizeCacheCfg(src) {
  const o = { ...CACHE_DEFAULTS, ...(src && typeof src === 'object' ? src : {}) };
  o.enabled = o.enabled !== false;
  o.autoKeepWarm = !KEEP_WARM_DISABLED && o.autoKeepWarm === true;
  if (KEEP_WARM_DISABLED) o.command = '';
  o.ttlSec = clamp(Math.round(Number(o.ttlSec) || 180), 15, 3600);
  o.warnBeforeSec = clamp(Math.round(Number(o.warnBeforeSec) || 45), 5, o.ttlSec);
  o.cooldownSec = clamp(Math.round(Number(o.cooldownSec) || 60), 5, 3600);
  o.maxPerSession = clamp(Math.round(Number(o.maxPerSession) || 0), 0, 50);
  o.commandTimeoutSec = clamp(Math.round(Number(o.commandTimeoutSec) || 15), 3, 120);
  o.command = typeof o.command === 'string' ? o.command.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 2000) : '';
  return o;
}
let cacheWatchCfg = sanitizeCacheCfg(fileConfig.cacheWatch || {});
try { cacheWatchCfg = sanitizeCacheCfg({ ...cacheWatchCfg, ...JSON.parse(fs.readFileSync(CACHE_CONFIG_PATH, 'utf8')) }); } catch {}
const cacheWatchState = {
  lastModelEventT: null, lastSeenUserT: null, lastModelAt: null,
  warmCount: 0, lastWarmAt: 0, lastWarmResult: null, warming: false, lastWarnLogAt: 0,
};
try {
  const saved = JSON.parse(fs.readFileSync(CACHE_STATE_PATH, 'utf8'));
  if (saved && typeof saved === 'object') {
    for (const k of ['lastModelEventT', 'lastSeenUserT', 'lastModelAt', 'warmCount', 'lastWarmAt', 'lastWarmResult']) {
      if (saved[k] !== undefined) cacheWatchState[k] = saved[k];
    }
  }
} catch {}
function persistCacheWatchConfig() {
  try { fs.writeFileSync(CACHE_CONFIG_PATH, JSON.stringify(cacheWatchCfg, null, 2), 'utf8'); } catch {}
}
function persistCacheWatchState() {
  try {
    fs.writeFileSync(CACHE_STATE_PATH, JSON.stringify({
      lastModelEventT: cacheWatchState.lastModelEventT, lastSeenUserT: cacheWatchState.lastSeenUserT,
      lastModelAt: cacheWatchState.lastModelAt, warmCount: cacheWatchState.warmCount,
      lastWarmAt: cacheWatchState.lastWarmAt, lastWarmResult: cacheWatchState.lastWarmResult,
    }), 'utf8');
  } catch {}
}

function computeCacheInfo(now = Date.now(), phaseOverride, st = currentDefaultState()) {
  const ev = st.lastEvent;
  const isDefault = st === currentDefaultState();
  const ttl = cacheWatchCfg.ttlSec;
  const warn = cacheWatchCfg.warnBeforeSec;
  // Phase is derived directly from the selected session state: never rebuild the full Doubao snapshot from a cache tick.
  const phase = phaseOverride || derivePhaseInfo(now, st).phase;
  let state = 'unknown', label = '未知', ageSec = null, remainingSec = null, anchorAt = null, anchorSource = 'none';
  if (phase === 'generating' || phase === 'tool' || phase === 'waiting_first') {
    state = 'active';
    label = phase === 'tool' ? '工具执行中' : (phase === 'waiting_first' ? '等待首字' : '模型活跃中');
    anchorAt = (ev && ev.t) || now;
    ageSec = 0; remainingSec = ttl; anchorSource = 'in-flight';
  } else {
    const modelAt = isDefault ? cacheWatchState.lastModelAt : null;
    anchorAt = modelAt || (ev && ev.role === 'assistant' ? ev.t : null) || (ev && ev.t) || st.primaryMtime || (isDefault ? cacheWatchState.lastSeenUserT : null) || null;
    anchorSource = modelAt ? 'assistantEvent' : (ev ? 'lastEvent' : (st.primaryMtime ? 'fileMtime' : 'none'));
    if (anchorAt) {
      ageSec = Math.max(0, (now - anchorAt) / 1000);
      remainingSec = Math.max(0, ttl - ageSec);
      // Fuzzy wording: the reference TTL is an editable local assumption, not a server guarantee.
      if (remainingSec <= 0) { state = 'cold'; label = '可能已冷'; }
      else if (remainingSec <= warn) { state = 'cooling'; label = '可能将冷'; }
      else if (ageSec <= ttl * 0.4) { state = 'hot'; label = '热'; }
      else { state = 'warm'; label = '温'; }
    }
  }
  const pct = remainingSec != null && ttl > 0 ? clamp(remainingSec / ttl, 0, 1) : null;
  return {
    state, label,
    ageSec: ageSec == null ? null : round1(ageSec),
    remainingSec: remainingSec == null ? null : round1(remainingSec),
    ttlSec: ttl, warnBeforeSec: warn, ttlSource: 'config-experience',
    pct: pct == null ? null : round2(pct),
    anchorAt, anchorSource, activePhase: phase,
  };
}

function runWarmCommand(info) {
  return new Promise((resolve) => {
    cacheWatchState.warming = true;
    cacheWatchState.warmCount += 1;
    cacheWatchState.lastWarmAt = Date.now();
    const n = cacheWatchState.warmCount;
    const cmd = String(cacheWatchCfg.command)
      .replaceAll('{project}', REPO)
      .replaceAll('{remaining}', String(Math.round(info.remainingSec ?? 0)));
    const argv = parseWarmArgv(cmd);
    if (!argv) {
      cacheWatchState.warming = false;
      cacheWatchState.lastWarmResult = { ok: false, at: Date.now(), message: '已拒绝：仅支持单个可执行文件与参数，不支持 shell 语法', attempt: n };
      addEvent('cache', '自动保温已拒绝：命令含 shell 元字符或引号未闭合');
      persistCacheWatchState();
      resolve();
      return;
    }
    addEvent('cache', `自动保温触发（${n}/${cacheWatchCfg.maxPerSession}）· 参考状态「${info.label}」· 参考余量约 ${Math.round(info.remainingSec ?? 0)}s（估算）`);
    execFile(argv[0], argv.slice(1), { timeout: cacheWatchCfg.commandTimeoutSec * 1000, windowsHide: true, maxBuffer: 256 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      const ok = !err;
      const detail = String(ok ? (stdout || 'ok') : (stderr || err.message || 'failed')).trim().slice(0, 180);
      cacheWatchState.warming = false;
      cacheWatchState.lastWarmResult = { ok, at: Date.now(), message: detail, attempt: n };
      addEvent('cache', ok ? `自动保温完成（${n}/${cacheWatchCfg.maxPerSession}）` : `自动保温失败：${detail}`);
      persistCacheWatchState();
      resolve();
    });
  });
}

function cacheWatchTick() {
  const now = Date.now();
  const def = currentDefaultState();
  const ev = def.lastEvent;
  if (ev) {
    if (ev.role === 'user' && ev.t !== cacheWatchState.lastSeenUserT) {
      cacheWatchState.lastSeenUserT = ev.t;
      cacheWatchState.warmCount = 0;
      cacheWatchState.lastWarnLogAt = 0;
    }
    if (ev.role === 'assistant' && ev.t !== cacheWatchState.lastModelEventT) {
      cacheWatchState.lastModelEventT = ev.t;
      cacheWatchState.lastModelAt = ev.t;
    }
  }
  if (!cacheWatchCfg.enabled || !cacheWatchCfg.autoKeepWarm || cacheWatchState.warming || !def.trackedPath) return;
  const info = computeCacheInfo(now, undefined, def);
  if (info.state !== 'cooling' && info.state !== 'cold') return;
  if (!cacheWatchCfg.command) {
    if (now - cacheWatchState.lastWarnLogAt > 60000) {
      cacheWatchState.lastWarnLogAt = now;
      addEvent('cache', '缓存参考状态进入「可能将冷/可能已冷」：已开启自动保温，但未配置保温命令');
    }
    return;
  }
  if (cacheWatchState.warmCount >= cacheWatchCfg.maxPerSession) {
    if (now - cacheWatchState.lastWarnLogAt > 60000) {
      cacheWatchState.lastWarnLogAt = now;
      addEvent('cache', `缓存参考状态进入「可能将冷/可能已冷」：本会话自动保温已达上限 ${cacheWatchCfg.maxPerSession} 次`);
    }
    return;
  }
  if (now - cacheWatchState.lastWarmAt < cacheWatchCfg.cooldownSec * 1000) return;
  runWarmCommand(info).catch(() => { cacheWatchState.warming = false; });
}

function buildCacheWatchSnapshot(now = Date.now(), phaseOverride, st = currentDefaultState()) {
  const info = computeCacheInfo(now, phaseOverride, st);
  const ev = st.lastEvent;
  return {
    ...info,
    estimated: true,
    enabled: cacheWatchCfg.enabled,
    autoKeepWarm: cacheWatchCfg.autoKeepWarm,
    disabledByEnv: KEEP_WARM_DISABLED,
    configured: !!cacheWatchCfg.command,
    cooldownSec: cacheWatchCfg.cooldownSec,
    maxPerSession: cacheWatchCfg.maxPerSession,
    warmCount: cacheWatchState.warmCount,
    lastWarmAt: cacheWatchState.lastWarmAt || null,
    lastWarmResult: cacheWatchState.lastWarmResult || null,
    warming: cacheWatchState.warming,
    command: cacheWatchCfg.command,
    lastActivityAt: ev?.t || null,
    note: '本地估算：参考 TTL 为本地可调经验值（非豆包官方缓存时长），热度按最近一次模型活动时间与参考热窗模糊推算（热/温/可能将冷/可能已冷），真实提示缓存时长可能随模型、负载与后端策略变化，仅作提前预警参考；自动保温在“可能将冷/可能已冷”时调用 cacheWatch.command（支持 {project} / {remaining} 占位符，{remaining} 为按参考 TTL 推算的秒数），新用户消息会重置次数',
  };
}

// ---------------------------------------------------------------- snapshot
function parseModuleSet(u) {
  const raw = u.searchParams.get('modules');
  if (!raw) return new Set();
  return new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
}

function resolveRequestState(sessionParam) {
  let requested = null, missingId = null;
  if (sessionParam) {
    if (SESSION_ID_RE.test(String(sessionParam))) requested = String(sessionParam);
    else missingId = String(sessionParam).slice(0, 40);
  }
  if (requested) {
    const existing = sessionStates.get(requested);
    if (existing && existing.trackedPath) {
      existing.lastAccessAt = Date.now();
      try {
        const s = fs.statSync(existing.trackedPath);
        pollTrajState({ path: existing.trackedPath, sessionId: existing.sessionId, agentId: existing.agentId, size: s.size, mtimeMs: s.mtimeMs }, existing);
      } catch {}
      return { st: existing, pinned: true, missingId: null };
    }
    let file = findSessionFiles().find((f) => f.sessionId === requested);
    if (!file) file = findSessionFiles(true).find((f) => f.sessionId === requested);
    if (file) return { st: getOrCreateSessionState(file), pinned: true, missingId: null };
    missingId = requested;
  }
  if (!defaultSessionId || Date.now() - (currentDefaultState().lastScanAt || 0) > 1200) { try { pollTraj(); } catch {} }
  return { st: currentDefaultState(), pinned: false, missingId };
}

function buildSessionsSnapshot(selectedSt, pinned, missingId, now = Date.now()) {
  const files = findSessionFiles();
  const selectedId = selectedSt && selectedSt.sessionId || null;
  const items = files.map((f) => {
    const st = sessionStates.get(f.sessionId);
    let phase = 'idle', statusText = '', live = false;
    if (st && st.trackedPath) {
      const ph = derivePhaseInfo(now, st);
      phase = ph.phase; statusText = ph.statusText;
      live = phase === 'generating' || phase === 'tool' || phase === 'waiting_first';
    }
    const title = (st && st.title) || sessionTitleFor(f.path, f.sessionId, f.mtimeMs) || '';
    return {
      id: f.sessionId, shortId: String(f.sessionId).slice(-6), title: title || '',
      agentId: f.agentId || null, mtime: f.mtimeMs, loaded: !!(st && st.trackedPath),
      phase, statusText, live,
      isFollow: f.sessionId === defaultSessionId, isSelected: f.sessionId === selectedId,
    };
  });
  if (selectedSt && selectedSt.sessionId && !items.some((i) => i.id === selectedSt.sessionId)) {
    items.unshift({
      id: selectedSt.sessionId, shortId: String(selectedSt.sessionId).slice(-6), title: selectedSt.title || '',
      agentId: selectedSt.agentId || null, mtime: selectedSt.primaryMtime || 0, loaded: true,
      phase: derivePhaseInfo(now, selectedSt).phase, statusText: derivePhaseInfo(now, selectedSt).statusText, live: false,
      isFollow: selectedSt.sessionId === defaultSessionId, isSelected: true,
    });
  }
  return {
    selectedId, followId: defaultSessionId || (files[0] && files[0].sessionId) || null,
    pinned: !!pinned, missingId: missingId || null, items, count: items.length,
    note: '多会话常态：?session=<id> 固定会话、互不干扰；看板打开不带参数时默认固定首个解析到的会话（URL 写入 ?session=<id>），仅显式选择「跟随最新活跃」（?follow=1）时持续跟随；无参 API 请求返回当前默认活跃会话。',
  };
}

async function getSnapshot(moduleSet = new Set(), opts = {}) {
  pruneTasks();
  const cfgObj = typeof fileConfig === 'object' ? fileConfig : {};
  const wantAnd = (name) => moduleSet.has(name) || moduleSet.has('all');
  // Catalog freshness: TTL-gated signature check. Models requests wait for a refresh; base snapshots never block.
  if (wantAnd('models')) await autoCheckCatalog({ wait: true }).catch(() => null);
  else autoCheckCatalog({ wait: false }).catch(() => null);
  // Resolve the panel's session BEFORE scanning/updating: ?session=<id> pins one session; absent = follow latest.
  const resolved = resolveRequestState(opts.sessionId || null);
  const st = resolved.st;
  // Scan the frontend-log tail once per request; usage/real-sample/effort rebuilds reuse the same result.
  logScanDedupe = false;
  scanFrontendLogs();
  logScanDedupe = true;
  let doubao;
  try { doubao = buildDoubaoSnapshot(st); } finally { logScanDedupe = false; }
  const now = Date.now();
  if (doubao.session) {
    doubao.session.pinned = resolved.pinned;
    doubao.session.missingId = resolved.missingId || null;
    doubao.session.followId = defaultSessionId || null;
  }
  const snap = {
    ts: now,
    server: {
      port: PORT, repoConfigured: !!REPO, pid: process.pid, version: VERSION,
      startedAt: SERVER_STARTED_AT, uptimeSec: Math.round(process.uptime()),
      config: { pollMs: Number(cfgObj.pollMs || 1000), historyPoints: HISTORY_POINTS },
      categories: CATEGORIES, optionalModules: OPTIONAL_MODULES,
    },
    tasks: [...tasks.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    doubao,
    sessions: buildSessionsSnapshot(st, resolved.pinned, resolved.missingId, now),
    cacheWatch: buildCacheWatchSnapshot(now, undefined, st),
    events: feed.slice(0, 30),
  };
  if (wantAnd('models')) snap.models = buildDoubaoModelsSnapshot(doubao.model, st);
  const pending = [];
  const wantSystem = wantAnd('system');
  const wantProject = wantAnd('project');
  if (wantSystem) pending.push(ensureSystemSample().then(() => {
    snap.system = {
      cpuPct: round1(sysState.cpuPct), cpuHist: sysState.cpuHist.slice(-HISTORY_POINTS),
      cores: sysState.cores, cpuModel: sysState.cpuModel,
      memTotalGB: round1(sysState.memTotal / 1e9), memUsedGB: round1(sysState.memUsed / 1e9),
      memPct: sysState.memPct, uptimeSec: Math.round(os.uptime()), host: os.hostname(),
      platform: `${os.type()} ${os.release()}`, disks: sysState.disks, updatedAt: sysState.updatedAt,
    };
    snap.gpu = gpuState;
  }));
  if (wantProject) pending.push(ensureProjectSample().then(() => {
    snap.git = gitState;
    snap.processes = { items: procState.items, updatedAt: procState.updatedAt, error: procState.error };
  }));
  if (pending.length) await Promise.all(pending);
  return snap;
}

// ---------------------------------------------------------------- HTTP
const indexHtmlPath = path.join(__dirname, 'index.html');
// index.html is edited during development and picked up on the next browser refresh without a restart:
// key the raw + gzip cache on stat(mtimeMs,size) so an unchanged file costs one stat instead of a
// 120 KB read + gzip on every page load.
const indexHtmlCache = { key: '', buf: null, gz: null };
function loadIndexHtml() {
  const st = fs.statSync(indexHtmlPath);
  const key = `${st.mtimeMs}:${st.size}`;
  if (indexHtmlCache.key !== key) {
    const buf = fs.readFileSync(indexHtmlPath);
    indexHtmlCache.key = key;
    indexHtmlCache.buf = buf;
    indexHtmlCache.gz = null;
  }
  return indexHtmlCache;
}
// JSON API payloads are ~16 KB and polled repeatedly by every open tab: gzip shrinks them ~4x.
// Only bodies >= 1 KB are compressed and only when the client accepts gzip.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
};
function encodedHeaders(contentType) {
  return { ...SECURITY_HEADERS, 'Content-Type': contentType, 'Cache-Control': 'no-store', 'Vary': 'Accept-Encoding' };
}
function sendEncoded(req, res, code, contentType, body) {
  const ae = String((req && req.headers && req.headers['accept-encoding']) || '');
  const headers = encodedHeaders(contentType);
  let out = body;
  if (body.length >= 1024 && /\bgzip\b/i.test(ae)) {
    try { out = zlib.gzipSync(body, { level: 4 }); headers['Content-Encoding'] = 'gzip'; } catch {}
  }
  headers['Content-Length'] = out.length;
  res.writeHead(code, headers);
  res.end(out);
}
function sendIndexHtml(req, res) {
  let entry;
  try { entry = loadIndexHtml(); } catch {
    sendJson(res, 500, { ok: false, error: 'index.html missing' });
    return;
  }
  const ae = String((req && req.headers && req.headers['accept-encoding']) || '');
  const headers = encodedHeaders('text/html; charset=utf-8');
  let out = entry.buf;
  if (entry.buf.length >= 1024 && /\bgzip\b/i.test(ae)) {
    try {
      if (!entry.gz) entry.gz = zlib.gzipSync(entry.buf, { level: 4 });
      out = entry.gz;
      headers['Content-Encoding'] = 'gzip';
    } catch {}
  }
  headers['Content-Length'] = out.length;
  res.writeHead(200, headers);
  res.end(out);
}
function sendJson(res, code, obj) {
  sendEncoded(res.req, res, code, 'application/json; charset=utf-8', Buffer.from(JSON.stringify(obj), 'utf8'));
}
const MAX_BODY_BYTES = 64 * 1024;
function httpError(statusCode, message) { return Object.assign(new Error(message), { statusCode }); }
function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const cl = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(cl) && cl > limit) { try { req.resume(); } catch {} reject(httpError(413, `payload too large (limit ${Math.round(limit / 1024)}KB)`)); return; }
    const chunks = [];
    let total = 0, done = false;
    const fail = (code, msg) => { if (done) return; done = true; try { req.resume(); } catch {} reject(httpError(code, msg)); };
    req.on('data', (c) => {
      if (done) return;
      total += c.length;
      if (total > limit) { fail(413, `payload too large (limit ${Math.round(limit / 1024)}KB)`); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (done) return; done = true; resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (e) => { if (done) return; done = true; reject(e); });
  });
}
async function readJsonObjectBody(req) {
  const ct = String(req.headers['content-type'] || '');
  if (!/^application\/json\s*(;|$)/i.test(ct.trim())) throw httpError(415, 'Content-Type must be application/json');
  const raw = await readBody(req);
  if (!raw.trim()) throw httpError(400, 'empty JSON body');
  let payload;
  try { payload = JSON.parse(raw); } catch { throw httpError(400, 'invalid JSON'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw httpError(400, 'JSON body must be an object');
  return payload;
}
function isAllowedHostHeader(h) {
  const v = String(h || '').trim().toLowerCase();
  return v === `127.0.0.1:${PORT}` || v === `localhost:${PORT}`;
}
function isSameLocalOrigin(urlValue) {
  try {
    const o = new URL(urlValue);
    return o.protocol === 'http:' && (o.hostname === '127.0.0.1' || o.hostname === 'localhost') && Number(o.port || 80) === Number(PORT);
  } catch { return false; }
}
// Local-only write gate: loopback Host required (DNS-rebinding defense), any Origin/Referer must be
// same-origin, cross-site fetch metadata rejected, and every write API needs a custom header that a
// cross-site browser request cannot send without a CORS preflight (preflights are refused here).
function requestAllowed(req) {
  if (!isAllowedHostHeader(req.headers.host)) return 'forbidden host';
  const origin = req.headers.origin;
  if (origin && !isSameLocalOrigin(origin)) return 'forbidden origin';
  const referer = req.headers.referer;
  if (referer && !isSameLocalOrigin(referer)) return 'forbidden referer';
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return 'forbidden cross-site request';
  return null;
}
function isWriteRequest(req) {
  return req.method !== 'GET' && req.method !== 'HEAD';
}
function writeGate(req) {
  if (!isWriteRequest(req)) return null;
  if (req.method === 'OPTIONS') return { status: 405, error: 'method not allowed' };
  if (req.headers['x-trace-pane'] !== '1') return { status: 403, error: 'missing X-Trace-Pane header' };
  const ct = String(req.headers['content-type'] || '');
  if (!/^application\/json\s*(;|$)/i.test(ct.trim())) return { status: 415, error: 'Content-Type must be application/json' };
  return null;
}

const server = http.createServer(async (req, res) => {
  try {
    const denied = requestAllowed(req);
    if (denied) { sendJson(res, 403, { ok: false, error: denied }); return; }
    const gate = writeGate(req);
    if (gate) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
    const u = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
      sendIndexHtml(req, res);
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/health') {
      const mem = process.memoryUsage();
      sendJson(res, 200, {
        ok: true, service: 'trace-pane', version: VERSION, pid: process.pid, uptimeSec: Math.round(process.uptime()), port: PORT,
        rssMB: Math.round(mem.rss / 1048576), heapUsedMB: Math.round(mem.heapUsed / 1048576), gzip: true,
      });
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/modules') {
      sendJson(res, 200, { ok: true, version: VERSION, categories: CATEGORIES, optionalModules: OPTIONAL_MODULES });
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/sessions') {
      if (!defaultSessionId) { try { pollTraj(); } catch {} }
      const resolved = resolveRequestState(null);
      sendJson(res, 200, { ok: true, ts: Date.now(), ...buildSessionsSnapshot(resolved.st, false, null, Date.now()) });
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/snapshot') {
      const sidParam = u.searchParams.get('session');
      sendJson(res, 200, await getSnapshot(parseModuleSet(u), { sessionId: sidParam }));
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/handoff') {
      const th = resolveRequestState(u.searchParams.get('session') || null);
      const markdown = await buildHandoff(th.st);
      if (u.searchParams.get('format') === 'text') {
        sendEncoded(req, res, 200, 'text/markdown; charset=utf-8', Buffer.from(markdown, 'utf8'));
      } else {
        sendJson(res, 200, { ok: true, generatedAt: Date.now(), markdown });
      }
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/catalog/refresh') {
      const payload = await readJsonObjectBody(req);
      const force = payload.force === true || u.searchParams.get('force') === '1';
      const sigInfo = computeCatalogSourceSig();
      let out;
      if (!force && !catalogState.stale && catalogState.sourceKind !== 'bundled' && sigInfo.ok && sigInfo.sig === catalogState.sourceSig) {
        // Signature unchanged: reuse the current catalog without re-reading the menu.
        catalogState.lastCheckAt = Date.now();
        out = { ok: true, changed: false, reused: true, sig: sigInfo.short, freshness: catalogFreshness() };
      } else {
        out = await refreshCatalog({ reason: 'manual', forceReparse: force });
      }
      const doubao = buildDoubaoSnapshot(currentDefaultState());
      sendJson(res, 200, { ...out, models: buildDoubaoModelsSnapshot(doubao.model, currentDefaultState()), doubao });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/quota/refresh') {
      // 立即同步：只读跑一次 UIA 探针（自带超时），返回最新剩余额度快照；不写豆包、不点击、不联网。
      loadQuotaAnchor();
      const probe = quotaProbeEnabled() ? await probeQuotaBalanceOnce() : { ok: false, reason: 'probe-unavailable' };
      sendJson(res, 200, { ok: !!probe.ok, probed: !!probe.ok, reason: probe.reason || '', remaining: buildQuotaBalanceSnapshot(Date.now()) });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/cache/config') {
      const payload = await readJsonObjectBody(req);
      if (KEEP_WARM_DISABLED && (payload.autoKeepWarm !== undefined || payload.command !== undefined)) {
        sendJson(res, 403, { ok: false, error: '自动保温已由 TRACE_PANE_DISABLE_KEEP_WARM=1 禁用' });
        return;
      }
      if (typeof payload.command === 'string' && payload.command.trim() && !parseWarmArgv(payload.command)) {
        sendJson(res, 400, { ok: false, error: '保温命令仅支持单个可执行文件与参数，不支持 shell 元字符（| & ; > < $ `）' });
        return;
      }
      cacheWatchCfg = sanitizeCacheCfg({ ...cacheWatchCfg, ...payload });
      persistCacheWatchConfig();
      addEvent('cache', `热缓存守卫配置更新 · 自动保温 ${cacheWatchCfg.autoKeepWarm ? '开启' : '关闭'}`);
      sendJson(res, 200, { ok: true, cacheWatch: buildCacheWatchSnapshot() });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/repo') {
      const payload = await readJsonObjectBody(req);
      const lock = repoEditLock();
      if (lock) { sendJson(res, 409, { ok: false, error: lock }); return; }
      const resolved = await resolveGitRepoDir(payload.repo);
      if (!resolved.ok) { sendJson(res, resolved.status, { ok: false, error: resolved.error }); return; }
      // Let an in-flight probe for the previous repository finish before swapping, then re-sample synchronously.
      const waitStart = Date.now();
      while (gitBusy && Date.now() - waitStart < 6000) await new Promise((r) => setTimeout(r, 50));
      try { persistLocalRepo(resolved.path); } catch {
        sendJson(res, 500, { ok: false, error: '写入本地配置失败（config.local.json），请检查技能目录写权限' });
        return;
      }
      applyRepoChange(resolved.path, 'local');
      await sampleGit();
      addEvent('git', `已切换监测仓库 · ${REPO_LABEL || 'repo'}`);
      sendJson(res, 200, {
        ok: true, git: gitState,
        processes: { items: procState.items, updatedAt: procState.updatedAt, error: procState.error },
      });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/push') {
      const payload = await readJsonObjectBody(req);
      sendJson(res, 200, handlePush(payload));
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/shutdown') {
      // Local graceful stop used by stop.ps1: same write gate as every other POST (Host loopback, same-origin
      // Origin/Referer, X-Trace-Pane: 1, application/json). Responds first, then flushes state, closes the
      // server and exits so run/server.port, run/server.pid and the listening socket are released cleanly.
      await readJsonObjectBody(req);
      sendJson(res, 200, { ok: true, pid: process.pid, shuttingDown: true });
      setTimeout(() => gracefulShutdown('api'), 40);
      return;
    }
    if (req.method === 'OPTIONS') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'not found' });
  } catch (e) {
    const code = Number(e && e.statusCode) || 500;
    try { sendJson(res, code, { ok: false, error: String(e.message || e) }); } catch {}
  }
});

function startPolling(fn, ms) {
  const tick = () => { Promise.resolve().then(fn).catch((e) => console.error('[poll]', e?.message || e)); };
  tick();
  setInterval(tick, ms);
}

// ---------------------------------------------------------------- boot
function writePortFile() {
  const data = JSON.stringify({
    port: PORT, basePort: BASE_PORT, pid: process.pid, autoIncrement: PORT_AUTO,
    url: `http://127.0.0.1:${PORT}`, startedAt: new Date().toISOString(),
  }) + '\n';
  const tmpPath = `${PORT_FILE_PATH}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, data, 'utf8');
    try { fs.renameSync(tmpPath, PORT_FILE_PATH); }
    catch { fs.writeFileSync(PORT_FILE_PATH, data, 'utf8'); try { fs.unlinkSync(tmpPath); } catch {} }
  } catch (e) {
    try { fs.unlinkSync(tmpPath); } catch {}
    console.error('[monitor] failed to write run/server.port:', e?.message || e);
  }
}
function cleanupPortFile() {
  try {
    const cur = JSON.parse(fs.readFileSync(PORT_FILE_PATH, 'utf8'));
    if (cur?.pid === process.pid) fs.unlinkSync(PORT_FILE_PATH);
  } catch {}
}
function writePidFile() {
  try {
    const tmpPath = `${PID_FILE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, String(process.pid) + '\n', 'utf8');
    try { fs.renameSync(tmpPath, PID_FILE_PATH); }
    catch { fs.writeFileSync(PID_FILE_PATH, String(process.pid) + '\n', 'utf8'); try { fs.unlinkSync(tmpPath); } catch {} }
  } catch (e) {
    console.error('[monitor] failed to write run/server.pid:', e?.message || e);
  }
}
function cleanupPidFile() {
  try {
    const cur = parseInt(String(fs.readFileSync(PID_FILE_PATH, 'utf8')).trim(), 10);
    if (cur === process.pid) fs.unlinkSync(PID_FILE_PATH);
  } catch {}
}
// Graceful exit: flush persisted state, close the listener (and any keep-alive sockets), release run files, exit 0.
let shutdownStarted = false;
function gracefulShutdown(reason) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  try { addEvent('system', `看板收到停止请求（${reason}），正在优雅退出`); } catch {}
  try { persistState(); } catch {}
  try { persistCacheWatchState(); } catch {}
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try { cleanupPortFile(); } catch {}
    try { cleanupPidFile(); } catch {}
    process.exit(0);
  };
  try { server.close(finish); } catch { finish(); }
  try { server.closeIdleConnections?.(); } catch {}
  setTimeout(() => { try { server.closeAllConnections?.(); } catch {} }, 60);
  setTimeout(finish, 400).unref?.();
}
function probeExistingMonitor(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 4096) body += c; });
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          resolve(j?.ok === true && j?.service === 'trace-pane' ? j : null);
        } catch { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}
process.on('exit', () => { try { cleanupPortFile(); } catch {} try { cleanupPidFile(); } catch {} });

let listenIndex = 0;
let handlingAddrInUse = false;
function startApp() {
  loadPersistedState();
  addEvent('system', `看板已启动 · v${VERSION} · http://127.0.0.1:${PORT}`);
  startPolling(pollTraj, 500);
  startPolling(cacheWatchTick, 1000);
  setTimeout(() => { autoCheckCatalog({ wait: false }).catch(() => null); }, 150);
  setInterval(() => { autoCheckCatalog({ wait: false }).catch(() => null); }, 5000);
  setInterval(() => { try { persistState(); persistCacheWatchState(); } catch {} }, 15000);
  setInterval(pruneTasks, 30000);
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !handlingAddrInUse) {
    handlingAddrInUse = true;
    const busyPort = PORT;
    probeExistingMonitor(busyPort).then((existing) => {
      handlingAddrInUse = false;
      if (existing) {
        console.log(`[monitor] already running at http://127.0.0.1:${busyPort} pid=${existing.pid}`);
        process.exit(0);
      }
      if (PORT_AUTO && listenIndex < PORT_SCAN_MAX) {
        listenIndex += 1;
        const nextPort = BASE_PORT + listenIndex;
        console.error(`[monitor] port ${busyPort} already in use, trying ${nextPort}`);
        PORT = nextPort;
        server.listen(PORT, '127.0.0.1');
        return;
      }
      if (PORT_AUTO) console.error(`[monitor] ports ${BASE_PORT}-${BASE_PORT + PORT_SCAN_MAX} already in use (set config.json portAutoIncrementMax or TRACE_PANE_PORT)`);
      else console.error(`[monitor] port ${busyPort} already in use (set config.json portAutoIncrement=true or TRACE_PANE_PORT to use another port)`);
      process.exit(2);
    }).catch((e) => {
      console.error('[monitor] failed to resolve port conflict:', e?.message || e);
      process.exit(2);
    });
    return;
  }
  console.error('[monitor] server error:', err);
});
server.on('listening', () => {
  writePortFile();
  writePidFile();
  console.log(`[monitor] pid=${process.pid} listening http://127.0.0.1:${PORT} version=${VERSION}`);
  startApp();
});
server.listen(PORT, '127.0.0.1');
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
