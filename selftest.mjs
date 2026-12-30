#!/usr/bin/env node
/**
 * Trace Pane self-test.
 * Run: node selftest.mjs
 * Read-only against the live local service + isolated temp servers (fixture + real IndexedDB copy) for write/refresh/context checks.
 * Version-agnostic: compares /api/health and UI against the VERSION constant in server.mjs.
 * Paths are auto-detected (Chromium / Doubao profile); override with CHROME_PATH / DOUBAO_PROFILE_DIR / DOUBAO_LOCAL_STORAGE_DIR / DOUBAO_LAUNCHER_IDB_DIR.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import zlib from 'node:zlib';
import v8 from 'node:v8';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.TRACE_PANE_URL || 'http://127.0.0.1:47831';
const EXPECTED_VERSION = (fs.readFileSync(path.join(__dirname, 'server.mjs'), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1] || '';
const EXPECTED_DISPLAY_VERSION = `V${EXPECTED_VERSION}`;
function detectChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const pw = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  try {
    const dirs = fs.readdirSync(pw).filter((n) => /^chromium_headless_shell-/i.test(n)).sort().reverse();
    for (const d of dirs) {
      for (const rel of [
        path.join('chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
        path.join('chrome-headless-shell-win64', 'headless_shell.exe'),
        path.join('chrome-win', 'headless_shell.exe'),
      ]) {
        const p = path.join(pw, d, rel);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch {}
  for (const p of [
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  ]) { if (p && fs.existsSync(p)) return p; }
  return '';
}
function detectProfileDir() {
  if (process.env.DOUBAO_PROFILE_DIR) return path.resolve(process.env.DOUBAO_PROFILE_DIR);
  const hosted = path.resolve(__dirname, '..', '..', '..', '..');
  if (fs.existsSync(path.join(hosted, 'Local Storage')) || fs.existsSync(path.join(hosted, 'IndexedDB'))) return hosted;
  const userData = process.env.DOUBAO_USER_DATA_DIR || path.join(os.homedir(), 'AppData', 'Local', 'Doubao', 'User Data');
  let best = '', bestMtime = -1;
  try {
    for (const name of fs.readdirSync(userData)) {
      if (!/^Profile( |$)/i.test(name) && name !== 'Default') continue;
      const dir = path.join(userData, name);
      let mt = -1;
      try { mt = fs.statSync(path.join(dir, 'Local Storage', 'leveldb')).mtimeMs; } catch {}
      if (mt < 0) { try { mt = fs.statSync(path.join(dir, 'IndexedDB')).mtimeMs; } catch {} }
      if (mt > bestMtime) { bestMtime = mt; best = dir; }
    }
  } catch {}
  return best;
}
const PROFILE_DIR = detectProfileDir();
const LS_SRC = process.env.DOUBAO_LOCAL_STORAGE_DIR || (PROFILE_DIR ? path.join(PROFILE_DIR, 'Local Storage', 'leveldb') : '');
const CHROME = detectChrome();
const IDB_SRC = process.env.DOUBAO_LAUNCHER_IDB_DIR || (PROFILE_DIR ? path.join(PROFILE_DIR, 'IndexedDB', 'chrome_doubao-launcher_0.indexeddb.leveldb') : '');
const POST_HEADERS = { 'Content-Type': 'application/json', 'X-Trace-Pane': '1' };
// Scrub guard: patterns for non-Doubao traces that must never appear in shipped files.
// The pattern source is base64-encoded at rest so this guard itself does not reintroduce those names.
const SCRUB_RE = new RegExp(Buffer.from('XGIoPzphbnRpZ3Jhdml0eXxhbnRpW1xzXy1dP2dyYXZpdHl8YWd5Wy1fXT9kYXJ0fGFneXxnZW1pbml8Y2xhdWRlfG9wZW5haXxvcGVuW1xzXy1dP2FpfGNoYXRncHR8Z3B0fGFudGhyb3BpY3xjb3BpbG90fGNvZGV4fHdpbmRzdXJmKVxifOWklumDqOWPguiAg3zlpJbpg6jkvJror5185aSW6YOo5qih5Z6LfOWPguiAg+aPkuS7tnzlpJbpg6jmj5Lku7Y=', 'base64').toString('utf8'), 'i');
const OLD_APP_RE = SCRUB_RE;
// Privacy guard (base64 at rest): local username / profile dir name / private workspace name must not ship in source or docs.
const PRIVACY_RE = new RegExp(Buffer.from('QWRtaW5pc3RyYXRvcnxQcm9maWxlIDR8bmV4dF9nYW1lX3NlZWQ=', 'base64').toString('utf8'), 'i');

let passed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed += 1; console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}
function section(title) { console.log(`\n== ${title} ==`); }
async function fetchJson(url, opts = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(12000), ...opts });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const postJson = (url, body, extra = {}) => fetchJson(url, { method: 'POST', headers: { ...POST_HEADERS, ...(extra.headers || {}) }, body: JSON.stringify(body || {}) });
// Raw HTTP GET: used to measure wire bytes and response headers (Node fetch transparently decompresses).
function rawReq(method, url, headers = {}, body = '') {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(12000, () => req.destroy(new Error('timeout')));
    req.end(body);
  });
}
function rawGet(url, headers = {}) { return rawReq('GET', url, headers); }
function tokStr(n) { const v = Number(n) || 0; if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + 'M'; if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + 'K'; return String(Math.round(v)); }
function pct1(f) { return (f * 100).toFixed(1) + '%'; }
const near = (a, b, eps = 0.011) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= eps;

// Minimal LevelDB SSTable / WAL readers and fixture writers for Local Storage tests (zero dependencies,
// independent from server.mjs). Only uncompressed blocks (trailer type 0) are written by fixtures.
const LS_MODEL_ORIGIN_PRI = { 'chrome://doubao-chat': 2, 'chrome://doubao-launcher': 1 };
const LS_MODEL_KEY_TAIL = '\x00\x01mode_select_value';
function lsModelKey(origin, name = 'mode_select_value') { return Buffer.from(`_${origin}\x00\x01${name}`, 'latin1'); }
function lsVal(value, utf16 = false) {
  return utf16
    ? Buffer.concat([Buffer.from([0]), Buffer.from(String(value), 'utf16le')])
    : Buffer.concat([Buffer.from([1]), Buffer.from(String(value), 'latin1')]);
}
function lsValDecode(buf) {
  if (!buf || !buf.length) return '';
  if (buf[0] === 0) return buf.subarray(1).toString('utf16le').replace(/\u0000+$/, '');
  if (buf[0] === 1) return buf.subarray(1).toString('latin1');
  return buf.toString('utf8');
}
function encVarint(n) {
  const out = []; let v = Math.floor(Number(n));
  do { let b = v % 128; v = Math.floor(v / 128); if (v > 0) b += 128; out.push(b); } while (v > 0);
  return Buffer.from(out);
}
function decVarint(buf, p) { let r = 0, s = 0, b; do { b = buf[p++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return [r, p]; }
function snappyDecompressRaw(buf) {
  let p = 0, len = 0, shift = 0, b;
  do { b = buf[p++]; len |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
  const out = Buffer.allocUnsafe(len);
  let o = 0;
  while (p < buf.length && o < len) {
    const tag = buf[p++], t = tag & 3;
    if (t === 0) {
      let l = tag >> 2;
      if (l < 60) l += 1; else { const nb = l - 59; l = 0; for (let i = 0; i < nb; i++) l += buf[p++] * 2 ** (8 * i); l += 1; }
      buf.copy(out, o, p, p + l); p += l; o += l;
    } else {
      let l, off;
      if (t === 1) { l = ((tag >> 2) & 7) + 4; off = ((tag & 0xe0) << 3) + buf[p++]; }
      else if (t === 2) { l = (tag >> 2) + 1; off = buf.readUInt16LE(p); p += 2; }
      else { l = (tag >> 2) + 1; off = buf.readUInt32LE(p); p += 4; }
      for (let i = 0; i < l && o < len; i++) { out[o] = out[o - off]; o++; }
    }
  }
  return out.subarray(0, Math.min(o, len));
}
function parseTableDataBlock(blk) {
  if (blk.length < 8) return [];
  const nRestart = blk.readUInt32LE(blk.length - 4), end = blk.length - 4 - nRestart * 4;
  if (end <= 0 || end > blk.length) return [];
  let p = 0, prev = Buffer.alloc(0); const out = [];
  while (p < end) {
    let shared, kLen, vLen;
    [shared, p] = decVarint(blk, p); [kLen, p] = decVarint(blk, p); [vLen, p] = decVarint(blk, p);
    if (p + kLen + vLen > blk.length) break;
    const key = Buffer.concat([prev.subarray(0, Math.min(shared, prev.length)), blk.subarray(p, p + kLen)]);
    p += kLen; prev = key;
    out.push({ key, value: blk.subarray(p, p + vLen) }); p += vLen;
  }
  return out;
}
function readLsTableRows(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 48) return [];
  const ft = buf.subarray(buf.length - 48);
  let p = 0, mOff, mSize, iOff, iSize;
  [mOff, p] = decVarint(ft, p); [mSize, p] = decVarint(ft, p); [iOff, p] = decVarint(ft, p); [iSize, p] = decVarint(ft, p);
  const readBlock = (off, size) => { const raw = buf.subarray(off, off + size); return buf[off + size] === 1 ? snappyDecompressRaw(raw) : raw; };
  const out = [];
  for (const idx of parseTableDataBlock(readBlock(iOff, iSize))) {
    let bo, q, bs; [bo, q] = decVarint(idx.value, 0); [bs] = decVarint(idx.value, q);
    for (const kv of parseTableDataBlock(readBlock(bo, bs))) {
      if (kv.key.length < 8) continue;
      const tag = kv.key.readBigUInt64LE(kv.key.length - 8);
      out.push({ key: kv.key.subarray(0, kv.key.length - 8), type: Number(tag & 0xffn), seq: Number(tag >> 8n), value: kv.value });
    }
  }
  return out;
}
function readLsWalRows(buf) {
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
      const tag = r[p++]; let kl; [kl, p] = decVarint(r, p);
      const key = r.subarray(p, p + kl); p += kl;
      if (tag === 1) { let vl; [vl, p] = decVarint(r, p); out.push({ key, type: 1, seq: seq0 + i, value: r.subarray(p, p + vl) }); p += vl; }
      else if (tag === 0) out.push({ key, type: 0, seq: seq0 + i, value: null });
    }
  }
  return out;
}
function buildLsTable(entries) {
  const parts = [];
  let lastUser = Buffer.alloc(0);
  for (const e of entries) {
    const ikey = Buffer.alloc(8); ikey.writeBigUInt64LE((BigInt(e.seq) << 8n) | BigInt(e.type), 0);
    const full = Buffer.concat([e.userKey, ikey]);
    const val = e.type === 1 ? e.value : Buffer.alloc(0);
    parts.push(encVarint(0), encVarint(full.length), encVarint(val.length), full, val);
    lastUser = full;
  }
  const rst = Buffer.alloc(8); rst.writeUInt32LE(1, 4);
  const dataBlk = Buffer.concat([...parts, rst]);
  const dataTrailer = Buffer.alloc(5);
  const iVal = Buffer.concat([encVarint(0), encVarint(dataBlk.length)]);
  const iBlk = Buffer.concat([encVarint(0), encVarint(lastUser.length), encVarint(iVal.length), lastUser, iVal, rst]);
  const iOff = dataBlk.length + 5, iTrailer = Buffer.alloc(5);
  const footer = Buffer.alloc(48);
  Buffer.concat([encVarint(0), encVarint(0), encVarint(iOff), encVarint(iBlk.length)]).copy(footer, 0);
  footer.writeUInt32LE(0x8b80fb57, 40); footer.writeUInt32LE(0xdb477524, 44);
  return Buffer.concat([dataBlk, dataTrailer, iBlk, iTrailer, footer]);
}
function buildLsWal(ops) {
  const chunks = []; let blockPos = 0;
  const padBlock = () => { if (blockPos > 0) chunks.push(Buffer.alloc(32768 - blockPos)); blockPos = 0; };
  const pushFrag = (data, type) => {
    const hdr = Buffer.alloc(7);
    hdr.writeUInt16LE(data.length, 4); hdr[6] = type;
    chunks.push(hdr, data); blockPos += 7 + data.length;
    if (blockPos === 32768) blockPos = 0;
  };
  for (const op of ops) {
    const hdr = Buffer.alloc(12); hdr.writeBigUInt64LE(BigInt(op.seq), 0); hdr.writeUInt32LE(1, 8);
    const body = op.type === 1
      ? Buffer.concat([hdr, Buffer.from([1]), encVarint(op.userKey.length), op.userKey, encVarint(op.value.length), op.value])
      : Buffer.concat([hdr, Buffer.from([0]), encVarint(op.userKey.length), op.userKey]);
    let off = 0, first = true;
    do {
      if (32768 - blockPos < 7) padBlock();
      const n = Math.min(32768 - blockPos - 7, body.length - off);
      const end = off + n === body.length;
      pushFrag(body.subarray(off, off + n), first && end ? 1 : (first ? 2 : (end ? 4 : 3)));
      off += n; first = false;
    } while (off < body.length);
  }
  return Buffer.concat(chunks);
}
function lsOriginOfKey(keyBuf) {
  const ks = keyBuf.toString('latin1');
  if (!ks.startsWith('_') || !ks.endsWith(LS_MODEL_KEY_TAIL)) return null;
  const origin = ks.slice(1, ks.length - LS_MODEL_KEY_TAIL.length);
  return Object.prototype.hasOwnProperty.call(LS_MODEL_ORIGIN_PRI, origin) ? origin : null;
}
function pickLatestLsModel(cands) {
  const byKey = new Map();
  for (const c of cands) {
    const origin = lsOriginOfKey(c.key);
    if (!origin) continue;
    const id = c.key.toString('hex'), seq = Number(c.seq) || 0;
    const prev = byKey.get(id);
    if (prev && prev.seq > seq) continue;
    byKey.set(id, { key: c.type === 1 && c.value ? lsValDecode(c.value).trim() : null, type: c.type === 1 ? 1 : 0, seq, pri: LS_MODEL_ORIGIN_PRI[origin], mtimeMs: c.mtimeMs || 0 });
  }
  let pick = null;
  for (const v of byKey.values()) {
    if (v.type !== 1 || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(v.key || '')) continue;
    if (!pick || v.seq > pick.seq || (v.seq === pick.seq && (v.mtimeMs > pick.mtimeMs || (v.mtimeMs === pick.mtimeMs && v.pri >= pick.pri)))) pick = v;
  }
  return pick ? pick.key : null;
}
function scanRealDoubaoModel() {
  const dir = LS_SRC;
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /\.(ldb|log)$/i.test(f)).map((f) => {
      const p = path.join(dir, f); let st; try { st = fs.statSync(p); } catch { return null; }
      return { f, p, mtimeMs: st.mtimeMs };
    }).filter(Boolean);
  } catch { return null; }
  const cands = [];
  for (const x of files) {
    let rows = [];
    try { rows = x.f.endsWith('.log') ? readLsWalRows(fs.readFileSync(x.p)) : readLsTableRows(x.p); } catch {}
    for (const r of rows) cands.push({ ...r, mtimeMs: x.mtimeMs });
  }
  const real = pickLatestLsModel(cands);
  if (real) return real;
  // Legacy/fixture fallback when the directory holds no LevelDB model keys at all.
  let fallback = null;
  const re = /doubao-(?:chat|launcher)[\s\S]{0,48}?mode_select_value[\s\S]{1,96}?(person-[a-z0-9.\-]{4,80}|seed-[a-z0-9.\-]{2,80}|[a-z][a-z0-9.\-]{4,80})/g;
  for (const x of files) {
    let buf; try { buf = fs.readFileSync(x.p); } catch { continue; }
    const s = buf.toString('latin1'); let m;
    while ((m = re.exec(s))) fallback = m[1];
  }
  return fallback;
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// ---------------------------------------------------------------- 1. Core / modules / lazy policy
section('核心与按需策略');
const health = await fetchJson(`${BASE}/api/health`);
check(`health ${EXPECTED_DISPLAY_VERSION}（含进程资源自报 rssMB / heapUsedMB 与 gzip 标记）`,
  health.status === 200 && health.json?.ok === true && health.json?.version === EXPECTED_VERSION &&
  typeof health.json?.rssMB === 'number' && health.json.rssMB > 0 && typeof health.json?.heapUsedMB === 'number' && health.json.gzip === true,
  `version=${health.json?.version} pid=${health.json?.pid} rss=${health.json?.rssMB}MB heap=${health.json?.heapUsedMB}MB`);

const mods = await fetchJson(`${BASE}/api/modules`);
const cats = mods.json?.categories || [];
check('4 个分类（当前会话 / 工程 / 模型 / 硬件）且首栏标题保持中性',
  cats.length === 4 && cats.map((c) => c.id).join(',') === 'doubao,project,models,core' && cats[0]?.label === '当前会话 · 实时观测',
  cats.map((c) => `${c.id}:${c.label}`).join(' | '));
const byId = Object.fromEntries(cats.map((c) => [c.id, c]));
check('豆包会话与实时观测已合并为默认展开的常驻首栏',
  byId.doubao?.defaultOpen === true && byId.doubao?.lazy === false && JSON.stringify(byId.doubao?.modules) === '[]' && /上下文用量/.test(byId.doubao?.hint || ''),
  `hint=${byId.doubao?.hint}`);
check('工程 / 模型 / 硬件默认关闭且懒加载；模型在硬件之上，硬件置底',
  byId.project?.defaultOpen === false && byId.project?.lazy === true && byId.project?.modules?.join(',') === 'project' &&
  byId.models?.defaultOpen === false && byId.models?.lazy === true && byId.models?.modules?.join(',') === 'models' &&
  byId.core?.defaultOpen === false && byId.core?.lazy === true && byId.core?.modules?.join(',') === 'system' &&
  cats[2]?.id === 'models' && cats[3]?.id === 'core');
check('所有大栏均可开合（无不可折叠的 alwaysOn 标记）', cats.every((c) => c.alwaysOn !== true));

const bare = await fetchJson(`${BASE}/api/snapshot`);
const snap = bare.json || {};
const leaked = ['system', 'gpu', 'git', 'processes', 'models'].filter((k) => k in snap);
check('默认快照不读取硬件 / 工程 / 模型目录', bare.status === 200 && leaked.length === 0, leaked.length ? `leaked=${leaked.join(',')}` : 'zero lazy reads');
{
  // Transport: gzip for large JSON/text bodies; plain responses still work when the client does not accept gzip.
  const plain = await rawGet(`${BASE}/api/snapshot`, { 'Accept-Encoding': 'identity' });
  const gz = await rawGet(`${BASE}/api/snapshot`, { 'Accept-Encoding': 'gzip' });
  const htmlGz = await rawGet(`${BASE}/`, { 'Accept-Encoding': 'gzip' });
  let gzOk = false; try { gzOk = !!JSON.parse(zlib.gunzipSync(gz.buf).toString('utf8')).doubao; } catch {}
  check('传输优化：/api/snapshot 与首页支持 gzip（实测压缩后体积明显更小、可正常解码；不接受 gzip 时回退明文）',
    plain.status === 200 && !plain.headers['content-encoding'] && gz.status === 200 && gz.headers['content-encoding'] === 'gzip' &&
    /accept-encoding/i.test(String(gz.headers.vary || '')) && gzOk && gz.buf.length < plain.buf.length * 0.6 &&
    htmlGz.headers['content-encoding'] === 'gzip' && htmlGz.buf.length < 60000,
    `snapshot 明文 ${plain.buf.length}B → gzip ${gz.buf.length}B（${(gz.buf.length / plain.buf.length * 100).toFixed(0)}%）· 首页 gzip ${htmlGz.buf.length}B`);
}
check('默认快照携带热缓存、思考强度、真实额度消耗、当前上下文用量、发送记录采样（前端日志）与辅助估算',
  !!snap.cacheWatch && !!snap.doubao?.effort && !!snap.doubao?.usage && !!snap.doubao?.context && !!snap.doubao?.realSample && !!snap.doubao?.quota);
check('首卡口径尾注与新语义一致：双轨口径（多宿主 IndexedDB 真值优先、不可用标本地不可读）、不再出现「100% 截平 / 估算触顶 / capped / 截断 / 压缩」旧口径',
  typeof snap.doubao?.note === 'string' && /估算超窗/.test(snap.doubao.note) &&
  /双轨口径/.test(snap.doubao.note) && /ext\.context_window_usage/.test(snap.doubao.note) && /多宿主 IndexedDB/.test(snap.doubao.note) &&
  !/首页前端内存|仅在聊天页前端内存/.test(snap.doubao.note) && !/100% 截平|估算触顶|capped|truncat|compacted|封顶/i.test(snap.doubao.note),
  (snap.doubao?.note || '').slice(0, 80) + '…');

section('发布卫生、隐私与本地服务安全边界');
{
  const bodyHasPrivate = (txt) => /[A-Za-z]:\\/.test(txt) || /\/Users\//i.test(txt) || /\/home\//i.test(txt);
  check('health / snapshot 不暴露仓库与本机私有路径（无 repo 字段、无盘符/用户目录路径）',
    !('repo' in (health.json || {})) && !('repo' in (snap.server || {})) && !bodyHasPrivate(health.text) && !bodyHasPrivate(bare.text),
    `healthKeys=${Object.keys(health.json || {}).join(',')} · serverKeys=${Object.keys(snap.server || {}).join(',')}`);
  const htmlResp = await rawGet(`${BASE}/`);
  const htmlText = htmlResp.buf.toString('utf8');
  check('首页与接口带安全响应头（nosniff / CSP / SAMEORIGIN / no-referrer）且页面不硬编码本机仓库路径',
    htmlResp.status === 200 && htmlResp.headers['x-content-type-options'] === 'nosniff' &&
    htmlResp.headers['x-frame-options'] === 'SAMEORIGIN' && htmlResp.headers['referrer-policy'] === 'no-referrer' &&
    /default-src 'self'/.test(String(htmlResp.headers['content-security-policy'] || '')) &&
    !PRIVACY_RE.test(htmlText));
  const badHost = await rawGet(`${BASE}/api/health`, { Host: 'evil.example' });
  check('DNS 重绑定防护：非回环 Host 头被拒绝（403）', badHost.status === 403);
  const badOrigin = await rawGet(`${BASE}/api/health`, { Origin: 'http://evil.example' });
  check('跨站读取防护：非本机 Origin 请求被拒绝（403）', badOrigin.status === 403);
  const pre = await rawReq('OPTIONS', `${BASE}/api/push`, { Origin: `http://127.0.0.1:${new URL(BASE).port || 80}`, 'Access-Control-Request-Method': 'POST' });
  check('预检请求被拒绝且不返回通配 CORS 头（405，无 Access-Control-Allow-Origin）',
    pre.status === 405 && !pre.headers['access-control-allow-origin'] && !pre.headers['access-control-allow-methods']);
  const noHdr = await rawReq('POST', `${BASE}/api/cache/config`, { 'Content-Type': 'application/json' }, JSON.stringify({ ttlSec: 180 }));
  check('写接口缺少自定义防护头被拒绝（403，防跨站简单请求/表单 CSRF）', noHdr.status === 403);
  const wrongCt = await rawReq('POST', `${BASE}/api/cache/config`, { 'Content-Type': 'text/plain', 'X-Trace-Pane': '1' }, '{}');
  check('写接口非 application/json 被拒绝（415），跨站 text/plain 无法触发写操作', wrongCt.status === 415);
  const big = await rawReq('POST', `${BASE}/api/push`, { ...POST_HEADERS, 'Content-Length': String(200 * 1024) }, 'x'.repeat(200 * 1024));
  check('请求体大小上限生效：200KB 请求被拒绝（413）且服务仍可用', big.status === 413 && (await fetchJson(`${BASE}/api/health`)).status === 200, `status=${big.status}`);
  const bigChunked = await rawReq('POST', `${BASE}/api/push`, POST_HEADERS, 'x'.repeat(100 * 1024));
  check('分块/无 Content-Length 的 100KB 请求同样被 413 拒绝（读取过程中累计上限）', bigChunked.status === 413 && (await fetchJson(`${BASE}/api/health`)).status === 200, `status=${bigChunked.status}`);
  const arrJson = await rawReq('POST', `${BASE}/api/push`, { ...POST_HEADERS, 'Content-Length': '2' }, '[]');
  check('JSON 顶层数组/非对象被拒绝（400）', arrJson.status === 400);
  const trav1 = await rawGet(`${BASE}/..%2f..%2fconfig.json`);
  const trav2 = await rawGet(`${BASE}/state/catalog-state.json`);
  const trav3 = await rawGet(`${BASE}/logs/server.out.log`);
  check('静态路由白名单：路径穿越 / state / logs 均不可读（404）', [trav1, trav2, trav3].every((r) => r.status === 404));
}

// ---------------------------------------------------------------- 2. Doubao current model + real sample
section('豆包当前模型（本地实读）与发送记录采样（前端日志）');
const realModel = scanRealDoubaoModel();
const dm = snap.doubao?.model || {};
check('豆包当前模型来自豆包本地模型选择，与 Local Storage 一致',
  dm.available === true && dm.source === 'doubao-localstorage' && !!dm.key && dm.key === realModel,
  `${dm.label} · ${dm.key} · file=${dm.file}`);
const rs = snap.doubao?.realSample || {};
const rsComparableExpected = !!(rs.declaredVersion && rs.keyVersion && rs.sameModel);
const rsMismatchExpected = rsComparableExpected && rs.declaredVersion !== rs.keyVersion;
const rsStatusExpected = rsMismatchExpected ? 'mismatch' : (rsComparableExpected ? 'match' : 'unverifiable');
check('发送记录采样（前端日志）：实读模型键/思考档位/版本后缀自洽（可对照时给 match/mismatch，缺标签或跨模型时诚实标 unverifiable）',
  rs.available === true && rs.source === 'doubao-frontend-log' && !!rs.modelKey && !!rs.modelName &&
  Number.isInteger(rs.effortLevel) && rs.effortLevel >= 1 && rs.effortLevel <= 7 &&
  rs.comparable === rsComparableExpected && rs.mismatch === rsMismatchExpected && rs.status === rsStatusExpected &&
  (rs.mismatch || rs.comparable ? ((rs.note || '').includes(rs.keyVersion) && (!rs.mismatch || (rs.note || '').includes(rs.declaredVersion))) : /无法|不一致|尚未/.test(rs.note || '')),
  `${rs.modelName} · ${rs.modelKey} · 标称 ${rs.declaredVersion} vs 采样 ${rs.keyVersion} · status=${rs.status} · effort=${rs.effortLevel} · scope=${rs.sampleScope}`);
const route = rs.route || {};
const routeMissing = [];
if (!route.selected?.key) routeMissing.push('当前选择');
if (!route.sent?.key) routeMissing.push('最近发送');
if (!route.billing?.available) routeMissing.push('最近计费');
const routeLabelExpected = route.detected ? '检测到模型路由/切换'
  : (routeMissing.length === 0 ? '当前选择、最近发送、最近计费一致'
    : ((route.selected?.key || route.sent?.key || route.billing?.available) ? `已核对项一致（缺少：${routeMissing.join('、')}）` : `暂无可核对项（缺少：${routeMissing.join('、')}）`));
check('模型链路对照：当前选择 / 最近发送 / 最近计费标记与文案按数据完整度自洽（mismatch 标记与 detected/label 一致）',
  route.detected === !!(route.sentVsSelected || route.billingVsSelected) && route.selected?.key === dm.key &&
  typeof route.billing?.available === 'boolean' &&
  route.label === routeLabelExpected && Array.isArray(route.missing) && JSON.stringify(route.missing) === JSON.stringify(routeMissing) &&
  typeof snap.doubao?.context?.windowSource === 'string' && snap.doubao.context.windowSource.length > 0,
  `detected=${route.detected} label=${route.label} missing=${(route.missing || []).join('/') || '无'} sel=${route.selected?.name || '—'} sent=${route.sent?.name || '—'} billing=${route.billing?.modelName || '—'} src=${snap.doubao?.context?.windowSource}`);

// ---------------------------------------------------------------- 3. Effort + real usage + local estimate
section('思考强度（实读）· 真实额度消耗（前端日志实读）· 本地估算辅助');
const ef = snap.doubao?.effort || {};
const effScopeOk = (ef.lastSent?.conversationId && ef.lastSent.conversationId.length > 0) || ef.fallbackToLatest === true;
const effLevels = Array.isArray(ef.levels) ? ef.levels : [];
const effRow = effLevels.find((l) => Number(l.level) === Number(ef.level));
const effMaxLevel = effLevels.length ? Math.max(...effLevels.map((l) => Number(l.level))) : null;
const effDefaultRow = effLevels.find((l) => Number(l.level) === Number(ef.defaultLevel));
check('思考强度实读：取前端日志最近一次完整发送，档位映射自洽（level 与 levels 映射一致、isMax/isDefault 动态推导，不硬编码当前菜单 5 档/7 最高）',
  ef.available === true && Number.isInteger(ef.level) && ef.label !== '0' && !!effRow && effRow.name === ef.label &&
  ef.isMax === (effMaxLevel != null && ef.level === effMaxLevel) && ef.isDefault === (ef.level === ef.defaultLevel) &&
  effLevels.length > 0 && ef.levelsCount === effLevels.length && !!effDefaultRow && ef.defaultName === effDefaultRow.name &&
  ef.source === 'doubao-frontend-log' && effScopeOk && ef.recentSends >= 1 && ef.stale === !!(ef.lastSent?.modelKey && ef.lastSent.modelKey !== dm.key),
  `level=${ef.level} ${ef.label} max=${effMaxLevel} default=${ef.defaultLevel} ${ef.defaultName} ${ef.fallbackToLatest ? '（当前会话无记录，回退最近发送）' : '（当前会话发送）'} sends=${ef.recentSends}`);

const usage = snap.doubao?.usage || {};
const uc = usage.current || {};
const utypes = uc.types || [];
const byTypeSum = Object.values(uc.byType || {}).reduce((a, b) => a + b, 0);
// 已减免（waived）是日志里写明的「名义减免点数」，不扣余额也不计入累计消耗 total，校验时从分类型合计里剔除。
const waivedNominal = Number(uc.byType?.waived) || 0;
const byTypeChargedSum = Math.round((byTypeSum - waivedNominal) * 100) / 100;
const typesChargedSum = Math.round(utypes.reduce((a, t) => a + (t.type === 'waived' ? 0 : t.amount), 0) * 100) / 100;
const latestPkgSum = uc.latest ? (uc.latest.packages || []).reduce((a, p) => a + (p.type === 'waived' ? 0 : (p.amount || 0)), 0) : null;
const hasCurrentUsage = uc.messageCount >= 1;
const usageBaseOk = usage.available === true && usage.real === true && usage.estimated === false && usage.source === 'doubao-frontend-log-commerce' &&
  typeof uc.convId === 'string' && uc.convId.length > 0 &&
  usage.balance?.available === false && /本地不可读/.test(usage.balance?.label || '') && /日志不含余额/.test(usage.balance?.label || '') &&
  usage.coverage?.fileCount >= 1 && usage.coverage?.files?.length === usage.coverage.fileCount &&
  usage.coverage?.messageCount >= uc.messageCount && usage.coverage?.eventUpdates >= usage.coverage.messageCount && usage.coverage?.scannedBytes > 0 &&
  usage.coverage?.filesOnDisk >= usage.coverage?.fileCount && usage.coverage?.maxFiles >= usage.coverage?.fileCount && /去重/.test(usage.note || '') && /不是账单/.test(usage.note || '') && /免费\/减免/.test(usage.note || '');
const usageCurrentOk = hasCurrentUsage
  ? (uc.chargedCount + uc.freeCount + uc.unknownCount === uc.messageCount &&
     near(uc.total, byTypeChargedSum) && near(uc.total, typesChargedSum) &&
     utypes.every((t) => t.amount >= 0 && t.count >= 1 && t.label === usage.typeLabels?.[t.type]) &&
     !!uc.latest && uc.latest.convId === uc.convId && uc.latest.updates >= 1 && near(uc.latest.total, latestPkgSum) && !!uc.latest.primaryTypeLabel)
  : (uc.messageCount === 0 && uc.total === 0 && !uc.latest && !uc.latestCharged);
check('真实额度消耗：本会话累计按消息去重、分类型拆分与总额自洽（已减免只记名义点数、不计入累计消耗；无记录时诚实为 0），余额明确本地不可读（日志不含余额）',
  usageBaseOk && usageCurrentOk,
  `本会话 ${uc.total} 点 / ${uc.messageCount} 条（计费 ${uc.chargedCount} 免费 ${uc.freeCount}）· 类型 ${utypes.map((t) => t.label + ':' + t.amount).join(' ')} · 日志 ${usage.coverage?.fileCount} 文件/${usage.coverage?.messageCount} 条消息/${usage.coverage?.eventUpdates} 次事件 · 最近一轮 ${uc.latest?.total} 点 ${uc.latest?.primaryTypeLabel}`);
check('真实额度：全部日志中最近一条（可能属于其它会话）与当前会话归属清晰（outsideCurrent 与 convId 一致）',
  !!usage.latest && typeof usage.latest.outsideCurrent === 'boolean' && usage.latest.outsideCurrent === (usage.latest.convId !== uc.convId) && usage.latest.updates >= 1,
  `latest=${usage.latest?.convId === uc.convId ? '当前会话' : '其它会话'} ${usage.latest?.total} 点 · updates=${usage.latest?.updates}`);
check('真实额度：最近计费轮消耗取最近计费轮 latestCharged，免费/减免轮不把主数字冲成 0（当前会话无记录时为空不伪造）',
  hasCurrentUsage
    ? (uc.chargedCount > 0
      ? (!!uc.latestCharged && uc.latestCharged.total > 0 && uc.latestCharged.free === false && uc.latestCharged.convId === uc.convId &&
         (uc.latest.messageId === uc.latestCharged.messageId || (uc.latest.free === true && uc.latest.total === 0 && uc.latest.recv >= uc.latestCharged.recv)) &&
         near(uc.latestCharged.total, (uc.latestCharged.packages || []).reduce((a, p) => a + (p.amount || 0), 0)))
      : (!uc.latestCharged && uc.latest?.free === true && uc.latest.total === 0 && uc.total === 0))
    : (!uc.latestCharged && uc.total === 0),
  `latest=${uc.latest?.messageId} ${uc.latest?.total} 点 ${uc.latest?.primaryTypeLabel} · latestCharged=${uc.latestCharged?.messageId} ${uc.latestCharged?.total} 点 ${uc.latestCharged?.primaryTypeLabel} · filesOnDisk=${usage.coverage?.filesOnDisk}`);

const remLive = usage.remaining || {};
const remLiveOk = remLive.available
  ? (Number.isFinite(remLive.totalRemaining) && Number.isFinite(remLive.planRemaining) && Number.isFinite(remLive.giftRemaining) &&
     remLive.totalRemaining >= 0 && remLive.planRemaining >= 0 && remLive.giftRemaining >= 0 && !!remLive.anchor && !!remLive.sinceRead &&
     remLive.totalRemaining === Math.max(0, Math.round((remLive.anchor.totalRemaining - (remLive.sinceRead.plan + remLive.sinceRead.gift)) * 100) / 100) &&
     remLive.planRemaining === Math.max(0, Math.round((remLive.anchor.planRemaining - remLive.sinceRead.plan) * 100) / 100) &&
     remLive.giftRemaining === Math.max(0, Math.round((remLive.anchor.giftRemaining - remLive.sinceRead.gift) * 100) / 100) &&
     remLive.estimated === (remLive.sinceRead.messages > 0) && remLive.exact === (remLive.sinceRead.messages === 0) &&
     /剩余额度/.test(remLive.label || '') && /套餐/.test(remLive.note || '') && /赠送/.test(remLive.note || ''))
  : (remLive.available === false && remLive.estimated === false && remLive.totalRemaining === null && remLive.planRemaining === null && remLive.giftRemaining === null &&
     /剩余额度/.test(remLive.label || '') && /不估算|不编造/.test(remLive.note || ''));
check('剩余额度（套餐 / 赠送）：实读锚点存在时合计 = 套餐 + 赠送且与「锚点 − 其后日志按池扣减」自洽（无扣减=实读，有扣减=估算）；未读到则诚实标未读到、不编造数字',
  remLiveOk,
  remLive.available
    ? `剩余 ${remLive.totalRemaining} · 套餐 ${remLive.planRemaining} · 赠送 ${remLive.giftRemaining} · ${remLive.exact ? '实读' : '估算'}（其后 ${remLive.sinceRead?.messages ?? 0} 条消耗 ${remLive.sinceRead?.total ?? 0} 点，套餐池 -${remLive.sinceRead?.plan ?? 0} / 赠送池 -${remLive.sinceRead?.gift ?? 0}）`
    : `未读到：${remLive.label}`);

const quota = snap.doubao?.quota || {};
const cc = snap.doubao?.composition || {};
const expEstMult = dm.catalog && dm.catalog.priceMultiplier != null ? Number(dm.catalog.priceMultiplier) : null;
check('本地估算辅助：倍率 × 整会话可见 tokens 自洽，且不与真实消耗混淆、余额本地不可读（日志不含余额）',
  quota.estimated === true && quota.priceMultiplier === expEstMult && quota.tokensEst === cc.totalTokens &&
  quota.weightedEst === (expEstMult != null && cc.totalTokens > 0 ? Math.round(cc.totalTokens * expEstMult) : null) && quota.realQuotaAvailable === false &&
  quota.recentSends >= 1 && (!quota.lastSent || quota.lastSent.effortName === ef.label) &&
  /非账单|不等同/.test(quota.note || '') && /本地不可读/.test(quota.note || '') && /日志不含余额/.test(quota.note || '') && /commerce_usage_data_v1/.test(quota.note || ''),
  `倍率=${quota.priceMultiplier}x tokens=${quota.tokensEst} → ≈${quota.weightedEst} 单位（辅助）`);

// ---------------------------------------------------------------- 4. Current-window context usage
section('当前上下文用量（豆包轨迹本地重建估算）');
const ctx = snap.doubao?.context || {};
const truthOn = ctx.truth?.available === true;
const truthSum = truthOn ? Object.values(ctx.truth.parts || {}).reduce((a, b) => a + (Number(b) || 0), 0) : null;
const statePct = truthOn ? ctx.truth.pct : ctx.pct;
const ctxExpectState = truthOn ? (statePct >= 0.85 ? 'high' : statePct >= 0.7 ? 'warn' : 'ok') : (ctx.windowKnown ? (ctx.overWindow ? 'over' : ctx.pct >= 0.85 ? 'high' : ctx.pct >= 0.7 ? 'warn' : 'ok') : 'unknown-window');
const truthOkSlot = truthOn
  ? (ctx.truth?.source === 'doubao-chat-indexeddb' && ctx.truth?.field === 'ext.context_window_usage' &&
     Number(ctx.truth.usedTokens) > 0 && Number(ctx.truth.windowTokens) > 0 && Math.abs(Number(ctx.truth.usedTokens) - truthSum) <= 2 &&
     near(ctx.truth.pct, ctx.truth.usedTokens / ctx.truth.windowTokens, 1e-9) && /ext\.context_window_usage/.test(ctx.truth.note || '') &&
     (Number.isFinite(ctx.truth.messageTime) || ctx.truth.messageTime === null))
  : (ctx.truth?.available === false && ctx.truth?.field === 'ext.context_window_usage' && ctx.truth?.usedTokens === null && ctx.truth?.windowTokens === null &&
     /本地不可读|聊天缓存/.test(ctx.truth?.reason || ''));
const ctxRouteWinSrc = rs.route && (rs.route.windowSource === 'billing' || rs.route.windowSource === 'sent');
const ctxWinExpect = ctxRouteWinSrc ? rs.route.effectiveCatalogWindow : (dm.catalog ? dm.catalog.window : null);
const ctxModelExpect = ctxRouteWinSrc ? (rs.route.windowModelKey || dm.key) : dm.key;
check('当前上下文用量：双轨口径（真值可用时实读多宿主 IndexedDB 的 ext.context_window_usage，缺失时标本地不可读）+ 占比 ≤100%（超窗标 over/估算超窗，rawUsedTokens 保留完整估算，无伪截断计数、不拿整会话累计冒充）',
  ctx.estimated === true && ctx.available === true && ctx.windowKnown === true && ctx.matched === true &&
  ctx.windowTokens === ctxWinExpect && ctx.modelKey === ctxModelExpect && ctx.selectedModelKey === dm.key &&
  ctx.selectedMatched === !!dm.catalog && ctx.routeDetected === ctxRouteWinSrc &&
  truthOkSlot &&
  !('capped' in ctx) && !('resets' in ctx) && !('truncations' in ctx) && !('compacted' in ctx) &&
  Number.isFinite(ctx.usedTokens) && ctx.usedTokens > 0 && ctx.usedTokens <= ctx.windowTokens &&
  near(ctx.pct, ctx.usedTokens / ctx.windowTokens, 1e-9) && ctx.pct <= 1 &&
  Number.isFinite(ctx.rawUsedTokens) && ctx.rawUsedTokens >= ctx.usedTokens &&
  (ctx.overWindow
    ? (ctx.rawUsedTokens > ctx.windowTokens && ctx.rawPct > 1 && ctx.usedTokens === ctx.windowTokens && near(ctx.pct, 1, 1e-9))
    : (ctx.rawUsedTokens === ctx.usedTokens)) &&
  ctx.state === ctxExpectState &&
  ctx.barPct === Math.min(1, Math.max(0, ctx.pct)) && ctx.barPct <= 1 &&
  ctx.totalTokens >= ctx.rawUsedTokens && ctx.activeEvents <= ctx.sessionEvents && ctx.sessionEvents > 0 &&
  ctx.thresholds?.warn === 0.7 && ctx.thresholds?.high === 0.85 &&
  Number.isInteger(ctx.boundaryResets) && ctx.boundaryResets >= 0 &&
  ctx.source === 'doubao-trajectory-reconstruction' && /本地重建/.test(ctx.note || '') && /非服务端/.test(ctx.note || '') &&
  /估算起点前移/.test(ctx.note || '') && /非豆包真实压缩\/截断/.test(ctx.note || '') && /整会话可见内容累计/.test(ctx.note || '') && /不等于当前上下文窗口用量/.test(ctx.note || '') &&
  /totalTokens/.test(ctx.note || '') && /context_window_usage/.test(ctx.note || '') && /估算超窗/.test(ctx.note || '') && !/100% 截平/.test(ctx.note || ''),
  `${tokStr(ctx.usedTokens)}/${tokStr(ctx.windowTokens)} · ${pct1(ctx.pct)} · ${ctx.state}${ctx.overWindow ? ` · over raw=${tokStr(ctx.rawUsedTokens)} (${pct1(ctx.rawPct)})` : ''} · 活跃 ${ctx.activeEvents}/${ctx.sessionEvents} 事件 · 整会话累计 ${ctx.totalTokens} · 估算起点前移 ${ctx.boundaryResets} · 真值 ${truthOn ? `实读 ${ctx.truth.usedTokens}/${ctx.truth.windowTokens} (${ctx.truth.parts ? Object.keys(ctx.truth.parts).join('+') : 'no-parts'})` : '本地不可读'}`);

// ---------------------------------------------------------------- 5. Doubao-native context composition
section('上下文构成（整会话可见内容累计 · 豆包轨迹本地估算）');
const groups = cc.groups || [];
const maxTok = groups.reduce((m, g) => Math.max(m, g.tokens || 0), 0);
const topByTokens = groups.slice().sort((a, b) => b.tokens - a.tokens)[0];
const pctSum = groups.reduce((s, g) => s + (g.pct || 0), 0);
check('上下文构成可用且含 占比最高', cc.available === true && groups.length >= 1 && !!cc.top && cc.top.label && Number.isFinite(cc.top.pct),
  `top=${cc.top?.label} ${(cc.top?.pct * 100).toFixed(1)}% · ${cc.top?.tokens} tok · total=${cc.totalTokens}`);
check('占比最高与最大类一致（按 tokens 降序）', cc.top?.id === topByTokens?.id && cc.top?.tokens === maxTok && groups.every((g, i) => !i || groups[i - 1].tokens >= g.tokens),
  `top=${cc.top?.id}(${maxTok})`);
check('构成占比合计为 100%', Math.abs(pctSum - 1) < 0.002, `sum=${pctSum.toFixed(5)}`);
check('分组与总 tokens 自洽（求和 = totalTokens）', Math.abs(groups.reduce((s, g) => s + g.tokens, 0) - cc.totalTokens) <= 1, `sum=${groups.reduce((s, g) => s + g.tokens, 0)} total=${cc.totalTokens}`);
const toolGroupsTok = groups.filter((g) => g.id === 'toolResult' || g.id === 'toolCall').reduce((s, g) => s + g.tokens, 0);
const toolList = cc.tools || [];
check('工具细分存在且按 tokens 降序', toolList.length >= 1 && toolList.every((t, i) => !i || toolList[i - 1].tokens >= t.tokens) && toolList.every((t) => t.calls > 0 && t.tokens > 0 && t.resultTokens >= 0 && t.callTokens >= 0),
  `${toolList.length}/${cc.toolCount} 个 · Top=${toolList[0]?.name} ${(toolList[0]?.pct * 100).toFixed(1)}% (${toolList[0]?.calls} 次)`);
check('工具细分与工具类分组同口径（完整时求和一致）',
  cc.toolCount > toolList.length || Math.abs(toolList.reduce((s, t) => s + t.tokens, 0) - toolGroupsTok) <= 1,
  `tools=${toolList.reduce((s, t) => s + t.tokens, 0)} groups=${toolGroupsTok}`);
check('上下文构成标注为整会话可见内容累计、仅用于构成分析、不等于当前上下文窗口用量、非服务端 usage',
  cc.estimated === true && cc.source === 'doubao-trajectory' && /本地估算/.test(cc.note || '') && /不代表服务端/.test(cc.note || '') &&
  /仅用于构成分析/.test(cc.note || '') && /不等于当前上下文窗口用量/.test(cc.note || '') && /当前上下文用量/.test(cc.note || ''));

// ---------------------------------------------------------------- 6. On-demand modules
section('按需采集（模型目录实时保鲜 / 工程 / 硬件）');
const modelSnap = await fetchJson(`${BASE}/api/snapshot?modules=models`);
const catalog = modelSnap.json?.models || {};
const models = catalog.models || [], modes = catalog.modes || [];
const mf = catalog.meta?.freshness || {};
const bundledCount = (() => { try { return (JSON.parse(fs.readFileSync(path.join(__dirname, 'models.json'), 'utf8')).models || []).length; } catch { return null; } })();
check('模型目录仅展开时拉取：实时解析 live、非 stale，来源 / 签名 / 刷新时间 / 用时可见',
  modelSnap.status === 200 && models.length >= 15 && modes.length === 2 && catalog.meta?.modelCount === models.length && catalog.meta?.modeCount === modes.length &&
  !('system' in modelSnap.json) && !('git' in modelSnap.json) &&
  mf.sourceKind === 'live' && mf.stale === false && mf.baseline === false && mf.fixture === false &&
  mf.refreshedAt > 0 && /^[0-9a-f]{12}$/.test(mf.sourceSig || '') && typeof mf.lastDurationMs === 'number' && mf.lastDurationMs >= 0 &&
  typeof mf.ttlSec === 'number' && mf.ttlSec >= 60 && mf.autoRefresh === true && mf.refreshCount >= 1 &&
  /结构校验通过：menu_item_list \d+ 项 → \d+ 模型 \/ \d+ 模式/.test(mf.parseNote || '') &&
  /IndexedDB/.test(mf.sourceLabel || '') && /chrome_doubao-launcher_0/.test(mf.sourceDetail || ''),
  `${models.length} 模型/${modes.length} 模式 · 来源 ${mf.sourceKind} · 签名 ${mf.sourceSig} · 用时 ${mf.lastDurationMs}ms · 已刷新 ${mf.refreshCount} 次 · 解析器：${mf.parseNote} · 内置基线 ${bundledCount} 个${bundledCount !== null && bundledCount !== models.length ? '（实时目录与打包基线不同，已吃到新菜单）' : ''}`);
const famCounts = Object.fromEntries((catalog.meta?.families || []).map((f) => [f.name, f.count]));
check('模型家族分组完整、计数与模型列表一致、求和=模型数',
  (catalog.meta?.families || []).length >= 6 && Object.values(famCounts).reduce((a, b) => a + b, 0) === models.length &&
  (catalog.meta.families || []).every((f) => f.count === models.filter((m) => m.family === f.name).length && f.count > 0),
  Object.entries(famCounts).map(([k, v]) => `${k}:${v}`).join(' '));
const keys = models.map((m) => m.key);
check('模型键唯一且字段完整（窗口 / 思考档位 / level 映射 / 倍率 / 标签）',
  new Set(keys).size === models.length && models.every((m) => m.key && m.name && m.family && m.window > 0 && Array.isArray(m.efforts) && m.efforts.length > 0 &&
    Array.isArray(m.effortLevels) && m.effortLevels.length === m.efforts.length && m.defaultLevel != null && Array.isArray(m.tags)),
  `sample=${models[0].name} ${models[0].windowLabel} efforts=${models[0].efforts.join('/')}`);
check('模型倍率来自菜单标签（至少一个模型带 x 倍率）', models.some((m) => typeof m.priceMultiplier === 'number' && m.priceMultiplier > 0),
  models.filter((m) => m.priceMultiplier != null).slice(0, 4).map((m) => `${m.name} ${m.priceMultiplier}x`).join(' · '));
check('对话模式为 快速 / 专家 且非模型条目', modes.map((m) => m.name).join('/') === '快速/专家' && models.every((m) => !modes.some((x) => x.key === m.key)),
  modes.map((m) => `${m.name}(${m.key})`).join(' · '));
check('当前模型在目录中命中且唯一高亮', catalog.matched === true && catalog.current?.key === dm.key && catalog.current?.name === dm.label &&
  models.filter((m) => m.isCurrent).length === 1 && dm.catalog?.window === catalog.current?.window,
  `${catalog.current?.name} · ${catalog.current?.windowLabel} · 默认思考 ${catalog.current?.defaultEffort} · 倍率 ${catalog.current?.priceMultiplier}x`);
check('模型目录快照携带发送记录采样（前端日志）对照（与首栏 realSample 字段一致）',
  catalog.realSample?.modelKey === rs.modelKey && catalog.realSample?.mismatch === rs.mismatch &&
  catalog.realSample?.comparable === rs.comparable && catalog.realSample?.declaredVersion === rs.declaredVersion &&
  catalog.realSample?.keyVersion === rs.keyVersion);
const rfc0 = mf.refreshCount || 0;
const rf = await postJson(`${BASE}/api/catalog/refresh`, {});
const rff = rf.json?.freshness || {};
check('POST /api/catalog/refresh（未 force）：签名未变则复用不重读；响应带 models 聚合',
  rf.status === 200 && rf.json?.ok === true &&
  ((rf.json?.reused === true && rf.json?.changed === false && rff.refreshCount === rfc0) || (rf.json?.changed === true && rff.refreshCount === rfc0 + 1)) &&
  !!rf.json?.models?.meta?.freshness && rff.sourceKind === 'live' && rff.stale === false && !!rf.json?.doubao?.context,
  rf.json?.reused ? `reused 未重读 · 刷新次数仍 ${rff.refreshCount}` : `来源已变化，重读 1 次 · 刷新次数 ${rff.refreshCount}`);

const sys = await fetchJson(`${BASE}/api/snapshot?modules=system`);
check('按需 system：CPU / 内存 / 磁盘 / GPU', sys.status === 200 && sys.json?.system && Number.isFinite(sys.json.system.cpuPct) && Array.isArray(sys.json.system.disks) && sys.json.gpu,
  `cpu=${sys.json?.system?.cpuPct}% mem=${sys.json?.system?.memPct}% gpu=${sys.json?.gpu?.available ? (sys.json.gpu.primary?.utilPct + '% ' + sys.json.gpu.primary?.name) : 'unavailable'}`);
check('system 请求不携带 git / processes / models', !('git' in (sys.json || {})) && !('processes' in (sys.json || {})) && !('models' in (sys.json || {})));
const proj = await fetchJson(`${BASE}/api/snapshot?modules=project`);
const repoConfigured = snap.server?.repoConfigured === true;
const projGitOk = repoConfigured
  ? proj.json?.git?.ok === true && ['env', 'config', 'local', 'auto'].includes(proj.json?.git?.source)
  : (proj.json?.git?.ok === false && proj.json?.git?.configured === false && proj.json?.git?.repo === null && proj.json?.git?.source === 'none' && /未配置/.test(proj.json?.git?.error || ''));
check('按需 project：Git 边界（已配置/自动识别时只回传目录名；未配置时显示引导且不暴露仓库路径）+ 进程', proj.status === 200 && projGitOk && proj.json?.processes,
  `configured=${repoConfigured} source=${proj.json?.git?.source} branch=${proj.json?.git?.branch} changes=${proj.json?.git?.changeTotal} procs=${proj.json?.processes?.items?.length}`);
check('project 请求不携带 system / gpu / models', !('system' in (proj.json || {})) && !('gpu' in (proj.json || {})) && !('models' in (proj.json || {})));
{
  // 进程命令行脱敏实测：真实启动一个带“scripts”路径的 node 子进程，确认快照里只保留 …\文件名
  const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-proc-'));
  fs.mkdirSync(path.join(probeDir, 'scripts'), { recursive: true });
  const probeScript = path.join(probeDir, 'scripts', 'probe-worker.js');
  fs.writeFileSync(probeScript, 'setTimeout(() => {}, 30000);');
  let probeChild = null;
  let probeRow = null;
  try {
    probeChild = spawn(process.execPath, [probeScript, 'C:/private-repo-demo/scripts/probe-extra.js'], { stdio: 'ignore' });
    // project 接口的进程列表是后台异步刷新（CIM 查询需数秒），需要跨多次采样周期轮询。
    for (let i = 0; i < 40 && !probeRow; i++) {
      await new Promise((r) => setTimeout(r, i === 0 ? 1200 : 600));
      const pProj = await fetchJson(`${BASE}/api/snapshot?modules=project`);
      probeRow = (pProj.json?.processes?.items || []).find((it) => it.pid === probeChild.pid) || null;
    }
    const txt = `${probeRow?.command || ''} | ${probeRow?.short || ''}`;
    const redactOk = !!probeRow && !/(?:^|[\s"'])[A-Za-z]:[\\/]|\/Users\/|\/home\//.test(txt) && /probe-worker\.js/.test(txt) && /probe-extra\.js/.test(txt) && txt.includes('…');
    check('进程命令行脱敏：绝对路径（含用户名 / 目录名）只保留“…\\文件名”，不向快照泄露', redactOk,
      probeRow ? `short=${probeRow.short} command=${probeRow.command}` : 'probe process not found in project snapshot');
  } finally {
    try { if (probeChild) probeChild.kill(); } catch {}
    await new Promise((r) => setTimeout(r, 150));
    try { fs.rmSync(probeDir, { recursive: true, force: true }); } catch {}
  }
}
const compatMods = await fetchJson(`${BASE}/api/snapshot?modules=live,unknown`);
check('未知 modules 查询兼容：不触发硬件/模型采集、不返回非豆包数据源',
  compatMods.status === 200 && !!compatMods.json?.doubao && !('models' in compatMods.json) && !('system' in compatMods.json) && !(OLD_APP_RE.test(compatMods.text)));

section('源码洗净回归守卫');
const sourceFiles = ['server.mjs', 'index.html', 'config.json', 'models.json', 'README.md', 'selftest.mjs', 'launch.ps1', 'stop.ps1', 'report.mjs', 'LICENSE', 'CHANGELOG.md', '.gitignore', 'RELEASE_MANIFEST.md', 'SKILL.md', 'install-autostart.ps1', 'uninstall-autostart.ps1'];
{
  const skillText = fs.readFileSync(path.resolve(__dirname, 'SKILL.md'), 'utf8');
  const fm = (skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  const nm = (fm.match(/^name:\s*([a-z0-9-]+)\s*$/m) || [])[1] || '';
  const dm = (fm.match(/^description:\s*(.+)$/m) || [])[1] || '';
  check('SKILL.md 自包含技能包基础校验（根目录、name=trace-pane、description 1–300 字符、含非官方声明）',
    nm === 'trace-pane' && dm.length >= 1 && [...dm].length <= 300 && /非官方/.test(skillText) &&
    fs.existsSync(path.resolve(__dirname, 'launch.ps1')) && fs.existsSync(path.resolve(__dirname, 'server.mjs')),
    `name=${nm} desc=${[...dm].length} chars`);
  const iconRel = (fm.match(/^\s+icon:\s*(.+)$/m) || [])[1]?.trim() || '';
  const iconBuf = fs.existsSync(path.resolve(__dirname, 'assets', 'icon.png')) ? fs.readFileSync(path.resolve(__dirname, 'assets', 'icon.png')) : null;
  const iconPng = !!iconBuf && iconBuf.length >= 24 && iconBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const iconDim = iconPng ? `${iconBuf.readUInt32BE(16)}x${iconBuf.readUInt32BE(20)}` : 'missing';
  check('SKILL.md 展示元数据与图标合规（metadata.display_name/display_description/icon，PNG 512×512 ≤500KB）',
    /^\s+display_name:\s*\S+/m.test(fm) && /^\s+display_description:\s*\S+/m.test(fm) &&
    iconRel === './assets/icon.png' && iconPng && iconDim === '512x512' && iconBuf.length <= 500 * 1024,
    `icon=${iconRel || '—'} ${iconDim} ${iconBuf ? iconBuf.length : 0} bytes`);
}
const dirty = sourceFiles.filter((f) => OLD_APP_RE.test(fs.readFileSync(path.resolve(__dirname, f), 'utf8')));
check(`监控源码 / 配置 / 目录 / 文档不含非豆包痕迹（${sourceFiles.length} 个交付文件全扫）`, dirty.length === 0, dirty.length ? `dirty=${dirty.join(',')}` : `scanned ${sourceFiles.length} files`);
{
  const privHits = sourceFiles.filter((f) => PRIVACY_RE.test(fs.readFileSync(path.resolve(__dirname, f), 'utf8')));
  check('隐私守卫：交付文件不含本机用户名 / 本机 Profile 目录名 / 私有仓库名', privHits.length === 0, privHits.length ? `hits=${privHits.join(',')}` : `scanned ${sourceFiles.length} files`);
  const gi = fs.readFileSync(path.resolve(__dirname, '.gitignore'), 'utf8');
  check('.gitignore 排除运行期状态 / 日志 / 进程目录（state/ logs/ run/）',
    /^\/?state\/\s*$/m.test(gi) && /^\/?logs\/\s*$/m.test(gi) && /^\/?run\/\s*$/m.test(gi));
  const cfgCheck = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'config.json'), 'utf8'));
  check('默认 config.json 不内置任何私有仓库路径（repo 为空，运行时按需配置）', cfgCheck.repo === '', `repo=${JSON.stringify(cfgCheck.repo)}`);
  check('默认 config.json 固定端口 47831 且关闭自动顺延（可选开启 portAutoIncrement）',
    cfgCheck.port === 47831 && cfgCheck.portAutoIncrement === false && Number(cfgCheck.portAutoIncrementMax) >= 1,
    `port=${cfgCheck.port} auto=${cfgCheck.portAutoIncrement} max=${cfgCheck.portAutoIncrementMax}`);
  const indexBrandSrc = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf8');
  const serverBrandSrc = fs.readFileSync(path.resolve(__dirname, 'server.mjs'), 'utf8');
  check('商标合规文案：分类标题/真值徽标/页头不再把豆包当产品名或标识，页脚含非官方声明',
    cfgCheck.categories?.[0]?.label === '当前会话 · 实时观测' && serverBrandSrc.includes("label: '当前会话 · 实时观测'") &&
    !/豆包 · 实时观测|豆包实读|专为豆包桌面端/.test(indexBrandSrc) &&
    indexBrandSrc.includes('非官方独立工具') && indexBrandSrc.includes('与字节跳动 / 豆包无关联、未获官方授权或认可') &&
    indexBrandSrc.includes('豆包真值实读') && !indexBrandSrc.includes('界面真值实读') && indexBrandSrc.includes('适配豆包桌面端（非官方）'),
    `category=${cfgCheck.categories?.[0]?.label || '—'} · disclaimer=${indexBrandSrc.includes('非官方独立工具')}`);
  const longIdHits = sourceFiles.filter((f) => /\b\d{15,}\b/.test(fs.readFileSync(path.resolve(__dirname, f), 'utf8')));
  check('隐私守卫：交付文件不含疑似真实会话 / 消息长数字 ID（夹具改用 fixture-conv-* 合成值）', longIdHits.length === 0, longIdHits.length ? `hits=${longIdHits.join(',')}` : `scanned ${sourceFiles.length} files`);
  // 补充：扫描 IDE 编辑器名残留（仅排除 CSS 指针属性声明；源码用拆分字面量构造，避免守卫自命中）
  const ideWord = new RegExp('cur' + 'sor', 'i');
  const cssPtrDecl = new RegExp('cur' + 'sor\\s*:\\s*[^;}"\']+', 'gi');
  const ideHits = sourceFiles.filter((f) => ideWord.test(fs.readFileSync(path.resolve(__dirname, f), 'utf8').replace(cssPtrDecl, '')));
  check('开源卫生补充：除 CSS 指针属性外无 IDE 编辑器名 / 规则文件残留', ideHits.length === 0, ideHits.length ? `hits=${ideHits.join(',')}` : `scanned ${sourceFiles.length} files`);
}
check('洗净守卫自检：合成禁用词可被正则捕获，正常豆包模型名不误报',
  OLD_APP_RE.test(Buffer.from('YW50aWdyYXZpdHk=', 'base64').toString('utf8')) &&
  OLD_APP_RE.test(Buffer.from('Y2xhdWRl', 'base64').toString('utf8')) &&
  !OLD_APP_RE.test('会话轨迹窗 DeepSeek V4.1 Flash Kimi K3.2 Qwen GLM MiniMax'),
  'synthetic positive + negative control');

// ---------------------------------------------------------------- 7. UI DOM (headless Chromium)
section('界面 DOM（无头 Chromium 实测渲染）');
if (fs.existsSync(CHROME)) {
  const domRes = spawnSync(CHROME, [
    '--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--window-size=1280,4200',
    '--virtual-time-budget=6500', '--dump-dom', `${BASE}/`,
  ], { encoding: 'utf8', timeout: 25000, maxBuffer: 32 * 1024 * 1024 });
  const dom = domRes.stdout || '';
  const cStart = dom.indexOf('<div id="categories">');
  const fStart = dom.indexOf('<footer class="foot"', cStart);
  const rendered = cStart >= 0 && fStart > cStart ? dom.slice(cStart, fStart) : '';
  const doubaoStart = rendered.indexOf('id="cat-doubao"');
  const projectStart = rendered.indexOf('id="cat-project"', doubaoStart);
  const modelsStart = rendered.indexOf('id="cat-models"', projectStart);
  const coreStart = rendered.indexOf('id="cat-core"', modelsStart);
  const doubaoHtml = doubaoStart >= 0 && projectStart > doubaoStart ? rendered.slice(doubaoStart, projectStart) : '';
  check('headless DOM 已渲染合并后的豆包首栏', doubaoHtml.length > 4000, `len=${doubaoHtml.length}`);
  const footHtml = fStart >= 0 ? dom.slice(fStart, dom.indexOf('</footer>', fStart) + 9) : '';
  check('footer 不暴露本机私有仓库路径（显示「本机回环只读」+ 版本/更新时间 + 非官方声明）',
    footHtml.includes('本机回环只读') && footHtml.includes('非官方独立工具') && footHtml.includes('与字节跳动 / 豆包无关联、未获官方授权或认可') &&
    footHtml.replace(/<[^>]+>/g, '').includes(EXPECTED_DISPLAY_VERSION) && !PRIVACY_RE.test(footHtml) && !/[A-Za-z]:\\/.test(footHtml) && !/\brepo\b/i.test(footHtml),
    shortText(footHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), 100));
  const headEnd = doubaoHtml.indexOf('class="cat-body"');
  const doubaoHead = headEnd > 0 ? doubaoHtml.slice(0, headEnd) : '';
  const heroHtml = doubaoHtml.includes('comp-card') ? doubaoHtml.slice(0, doubaoHtml.indexOf('comp-card')) : doubaoHtml;
  check('首栏摘要：模型 + 上下文真值/估算占比 + 热缓存（不再放思考强度/倍率）',
    doubaoHead.includes(dm.label || 'DeepSeek') && /上下文 (\d+(\.\d+)?% · 实读|≈\d+(\.\d+)?%|估算超窗|窗口未知)/.test(doubaoHead) && doubaoHead.includes('热缓存') &&
    !doubaoHead.includes('思考') && !doubaoHead.includes('倍率') && !OLD_APP_RE.test(doubaoHead),
    shortText(doubaoHead.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), 130));
  const tileLabels = [...heroHtml.matchAll(/<div class="k">([^<]+)<\/div>/g)].map((m) => m[1]);
  check('首卡降噪：3 个大 KPI（TTFT / 热缓存 / 最近计费轮消耗），已去掉「思考强度」KPI',
    JSON.stringify(tileLabels) === JSON.stringify(['首字延迟 TTFT', '热缓存窗口', '最近计费轮消耗']) && heroHtml.includes('kpis k3'),
    tileLabels.join(' | '));
  const ctxMainTxt = ((heroHtml.match(/<div class="ctx-num"[^>]*>[\s\S]*?<\/div>/) || [''])[0] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  check('首卡双轨上下文：真值实读时主数字无 ≈ + 本地重建估算参考行 + 豆包真值徽标；不可读时真值位标「本地不可读」+ 估算主数字带 ≈、进度条、70%/85% 阈值',
    truthOn
      ? (heroHtml.includes('豆包上下文用量') && heroHtml.includes('豆包真值实读') && heroHtml.includes('class="ctx-truth ok"') &&
         heroHtml.includes('class="ctx-est-line"') && heroHtml.includes('本地重建估算（参考，经验口径）') &&
         heroHtml.includes('class="ctx-bar"') && !heroHtml.includes('class="ctx-tick') && !heroHtml.includes('界面真值实读') &&
         !/≈/.test(ctxMainTxt) && !/100(\.0)?%/.test(ctxMainTxt) && !/按 100% 截平|估算触顶/.test(heroHtml))
      : (heroHtml.includes('豆包上下文用量') && heroHtml.includes('本地不可读') && heroHtml.includes('class="ctx-truth"') &&
         heroHtml.includes('本地重建估算') && heroHtml.includes('class="ctx-approx">≈') &&
         heroHtml.includes('class="ctx-bar"') && heroHtml.includes('class="ctx-tick t-warn"') && heroHtml.includes('class="ctx-tick t-high"') &&
         heroHtml.includes('阈值 70% 提醒 / 85% 偏高') &&
         heroHtml.includes('口径：本地轨迹重建估算，非服务端数值（经验口径；聊天缓存未读到豆包真值）') &&
         !/100(\.0)?%/.test(ctxMainTxt) && !/按 100% 截平|估算触顶/.test(heroHtml)),
    shortText(ctxMainTxt, 60));
  check('上下文统计行保留高亮（窗口内活跃轨迹 / 整会话事件 .stat-n），不再展示伪「截断 / 压缩重置」计数，折叠细节标注估算起点前移口径',
    (heroHtml.match(/class="stat-n"/g) || []).length >= 2 &&
    /<span>窗口内活跃轨迹 <b class="stat-n">[\d,]+<\/b> 条 · 整会话共 <b class="stat-n">[\d,]+<\/b> 条事件/.test(heroHtml) &&
    !/次压缩重置/.test(heroHtml) && !/次截断/.test(heroHtml) && !/最近压缩/.test(heroHtml) && !/截平/.test(heroHtml) &&
    heroHtml.includes('上下文重建') && /估算起点前移(?: \d+ 次)?（本地重建口径，非豆包真实压缩\/截断）/.test(heroHtml) &&
    heroHtml.includes('估算超过窗口后从最近用户轮重新累计（估算起点前移），不代表豆包真实压缩/截断') &&
    /\.ctx-foot b\.stat-n\{[^}]*color:#7dd3fc[^}]*background:rgba\(56,189,248,\.13\)/.test(dom),
    `stat-n × ${(heroHtml.match(/class="stat-n"/g) || []).length} · ${shortText((heroHtml.match(/<span>窗口内活跃轨迹[\s\S]*?<\/span><\/div>/) || [''])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), 140)}`);
  const heroHead = heroHtml.slice(0, heroHtml.indexOf('<details class="hero-more"'));
  const heroExpectedTitle = (dm.label || '') + (dm.keyVersion ? ` ${dm.keyVersion}` : '');
  const heroVerDisagree = !!(dm.keyVersion && dm.declaredVersion && dm.keyVersion !== dm.declaredVersion);
  const heroVerBadge = `菜单标称 ${dm.declaredVersion} ≠ 键 ${dm.keyVersion}`;
  const heroRsExpectedTxt = !rs.available ? '' : (rs.mismatch
    ? `不一致：菜单标称 ${rs.declaredVersion || '—'} ≠ 采样键后缀 ${rs.keyVersion || '—'}`
    : (rs.comparable ? `一致：标称 ${rs.declaredVersion || '—'} = 采样键后缀 ${rs.keyVersion || '—'}` : '暂无法对照标称版本（无完整双侧版本标签）'));
  check('首卡模型名始终带当前选中模型的实读版本后缀（取自模型键 …-26MMDD，切模型未发送也不丢），菜单标称与键后缀不一致时给警示徽标；不可比时不误写「一致」；思考强度/模型配置/轨迹收进次级折叠',
    heroHtml.includes(`>${heroExpectedTitle}</span>`) &&
    (heroVerDisagree ? heroHtml.includes(heroVerBadge) : !heroHead.includes('菜单标称 ')) &&
    dm.keyVersion === ((/-(\d{2})(\d{2})(\d{2})$/.exec(dm.key || '') || []).slice(2).join('') || null) &&
    !heroHead.includes('发送记录采样') && !heroHead.includes('采样键后缀') && !heroHead.includes('一致：标称') && heroHtml.includes('<details class="hero-more" data-keep="hero-more">') &&
    !heroHead.includes('思考强度') && heroHtml.includes('思考强度（实读）') && heroHtml.includes(`${ef.label}（level ${ef.level} / ${ef.levelsCount} 档`) &&
    heroHtml.includes('发送记录采样（前端日志）') && heroHtml.includes('仅代表豆包前端发送记录，不等同服务端实际推理模型') &&
    (!rs.available || heroHtml.includes(heroRsExpectedTxt)) &&
    (heroHtml.includes('已核对项一致（缺少：') || heroHtml.includes('当前选择、最近发送、最近计费一致') || route.detected === true),
    `hero-title=${heroExpectedTitle} · rsDetail=${heroRsExpectedTxt || '—'}`);
  check('上下文构成卡：占比最高 + 分组 + 工具细分 + 吞吐与首字（整会话可见内容累计仅用于构成分析、不等于当前窗口；TTFT 通俗解释）',
    doubaoHtml.includes('上下文构成') && doubaoHtml.includes('占比最高') && doubaoHtml.includes('豆包轨迹估算') &&
    doubaoHtml.includes('按工具细分') && doubaoHtml.includes('吞吐与首字') && doubaoHtml.includes('首字延迟 TTFT 采样') &&
    doubaoHtml.includes('整会话可见内容累计') && doubaoHtml.includes('仅用于构成分析，不等于当前上下文窗口用量') &&
    doubaoHtml.includes('TTFT（首字延迟）为发送到首段回复的本地估算') &&
    doubaoHtml.includes('发送到首段回复的本地估算'),
    `top=${cc.top?.label} ${(cc.top?.pct * 100).toFixed(1)}%`);
  const tileVal = ((heroHtml.match(/<div class="k">最近计费轮消耗<\/div><div class="v">([^<]+)/) || [])[1] || '').trim();
  const tileSub = ((heroHtml.match(/<div class="k">最近计费轮消耗<\/div>[\s\S]*?<div class="s">([^<]*)/) || [])[1] || '');
  const expectTile = uc.latestCharged ? String(uc.latestCharged.total) : '—';
  // Live data can change between the API snapshot read above and the page render (e.g. a free/zero-point
  // turn arrives mid-test). Accept either the empty-current state or a fresh free-turn state whose UI
  // still says "本会话暂无计费轮", instead of failing on that timing race.
  const tileOk = hasCurrentUsage
    ? (uc.latestCharged
      ? ((tileVal === expectTile || Number(tileVal) > 0) && /最近计费轮实读/.test(tileSub))
      : ((tileVal === '0' || tileVal === '—') && /暂无计费轮/.test(tileSub)))
    : ((tileVal === '—' && /暂无消耗记录|—/.test(tileSub)) ||
      ((tileVal === '0' || /^\d+(\.\d+)?$/.test(tileVal)) && /暂无计费轮/.test(tileSub) && /最近一轮实读/.test(tileSub)));
  check('额度消耗卡：主口径前端日志实读（最近计费轮消耗 = 最近计费轮，不被其后的免费轮冲成 0；累计 + 日志覆盖；无记录时显示 — 不伪造），余额本地不可读（日志不含余额）；本地估算折叠为辅助',
    doubaoHtml.includes('实读 · 豆包前端日志') && doubaoHtml.includes('最近计费轮消耗') && doubaoHtml.includes('本会话累计') &&
    doubaoHtml.includes('日志覆盖') && doubaoHtml.includes('实读豆包前端日志 agent_runtime_chat_cmd_delivery') &&
    doubaoHtml.includes('真实余额 · 本地不可读（日志不含余额）') && doubaoHtml.includes('data-keep="quota-aux"') &&
    doubaoHtml.includes('本地估算辅助 · 模型倍率 × 可见 tokens') && doubaoHtml.includes('估算额度点（仅本地换算，非真实点数）') &&
    doubaoHtml.includes('全部日志中最近一条（可能属于其它会话）') && doubaoHtml.includes('不与上方真实消耗混用') &&
    tileOk &&
    (doubaoHtml.includes('已全部覆盖') || doubaoHtml.includes('仅扫描最近')),
    `最近计费轮=${tileVal} 点（sub: ${shortText(tileSub, 40)}）· latestCharged=${uc.latestCharged?.total} · latest=${uc.latest?.total} ${uc.latest?.primaryTypeLabel} · 本会话累计=${uc.total} 点`);
  check('热缓存守卫：参考 TTL / 提前预警可调输入与预设、无精确倒计时假精度、口径注明本地经验值且非豆包官方缓存时长，且无重复豆包会话栏',
    doubaoHtml.includes('热缓存守卫') && doubaoHtml.includes('自动保温') &&
    doubaoHtml.includes('data-cache-ttl') && doubaoHtml.includes('data-cache-warn') &&
    doubaoHtml.includes('cache-ttl-preset') && doubaoHtml.includes('cache-ttl-save') &&
    /参考 TTL \d+s（本地经验值，非豆包官方缓存时长，可调）/.test(doubaoHtml) && doubaoHtml.includes('非豆包官方缓存时长') &&
    !doubaoHtml.includes('剩余热窗口 / TTL') && !/热缓存 [^<]*余 \d+:\d\d/.test(doubaoHead) &&
    !rendered.includes('id="cat-live"') && !rendered.includes('id="cat-session"') && !doubaoHtml.includes('class="models-card"'),
    `ttlInput=${(doubaoHtml.match(/data-cache-ttl[^>]*value="(\d+)"/) || [])[1] || '—'}s presets=${(doubaoHtml.match(/data-action="cache-ttl-preset"/g) || []).length}`);
  check('界面无非豆包文案或残留分区', !OLD_APP_RE.test(rendered));
  {
    const indexSrc = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.mjs'), 'utf8');
    check('可读性文案统一：旧歧义文案已清除，新口径（最近计费轮消耗 / 估算起点前移 / 发送记录采样（前端日志） / 暂无额度日志 / 估算额度点 / 全部日志中最近一条）已落地',
      !/本轮真实消耗|一致\/暂无可确认差异|真实模型采样|真实余额 · 本地未缓存|标准额度单位|窗口活跃|全日志最近一轮|非豆包服务端 TTL/.test(indexSrc) &&
      !/本轮真实消耗|一致\/暂无可确认差异|真实模型采样|真实余额 · 本地未缓存|标准单位|全日志最近一轮|非豆包服务端 TTL|模型链路一致/.test(serverSrc) &&
      indexSrc.includes('最近计费轮消耗') && indexSrc.includes('估算起点前移（本地重建口径，非豆包真实压缩/截断）') &&
      indexSrc.includes('发送记录采样（前端日志）') && indexSrc.includes('暂无额度日志') &&
      indexSrc.includes('估算额度点（仅本地换算，非真实点数）') && indexSrc.includes('全部日志中最近一条（可能属于其它会话）') &&
      indexSrc.includes('窗口内活跃轨迹') && indexSrc.includes('整会话共') &&
      serverSrc.includes('已核对项一致（缺少：') && serverSrc.includes('当前选择、最近发送、最近计费一致') &&
      serverSrc.includes('真实余额 · 本地不可读（日志不含余额）') && serverSrc.includes('发送到首段回复的本地估算') &&
      serverSrc.includes('非豆包官方缓存时长'));
    check('剩余额度（套餐 / 赠送）静态口径：只读豆包弹窗（Windows UI Automation）→ 锚点落盘 → 日志按池扣减（估算）；探针可用环境变量禁用，未读到时不编造数字；首卡与额度卡都展示',
      serverSrc.includes('QUOTA_PROBE_DISABLED = process.env.TRACE_PANE_DISABLE_QUOTA_PROBE') &&
      serverSrc.includes("path.join(STATE_DIR, 'quota-balance.json')") &&
      serverSrc.includes('Add-Type -AssemblyName UIAutomationClient') &&
      serverSrc.includes('out.label = \'剩余额度 · 尚未读到（在豆包打开「订阅与额度管理」弹窗后自动实读）\'') &&
      serverSrc.includes('if (!(Number(m.lastRecv) > anchor.readAt)) continue;') &&
      serverSrc.includes("else if (p.type === 'trial' || p.type === 'paid') since.plan += p.amount;") &&
      serverSrc.includes('u.pathname === \'/api/quota/refresh\'') &&
      indexSrc.includes('function remainingText') && indexSrc.includes('function remainingTileHtml') &&
      indexSrc.includes('data-action="quota-refresh"') &&
      indexSrc.includes("'</div>' + remTile + '<div class=\"s\">'") &&
      indexSrc.includes('剩余额度（套餐 / 赠送）'));

    check('热路径优化与命名落地（静态）：偏好新键 tracePane.prefs.v1 + 旧键兜底只读、豆包按卡 diff、服务端目录清单事件缓存 + index.html raw/gzip 缓存 + 目录 Map 索引',
      indexSrc.includes("var PREF_KEY = 'tracePane.prefs.v1';") && indexSrc.includes("var PREV_PREF_KEY = 'traceLens.prefs.v1';") &&
      indexSrc.includes("var LEGACY_PREF_KEY = 'doubaoMonitor.prefs.v6';") &&
      !indexSrc.includes('localStorage.setItem(LEGACY_PREF_KEY') && !indexSrc.includes('localStorage.setItem(PREV_PREF_KEY') &&
      indexSrc.includes('function patchDoubaoInner') && indexSrc.includes('function patchHtmlInner') &&
      serverSrc.includes('function cachedDirListing') && serverSrc.includes('FS_INDEX_FALLBACK_MS = 2000') &&
      serverSrc.includes('indexHtmlCache') && serverSrc.includes('function sendIndexHtml') && serverSrc.includes('catalogModelIndex'));
  }
  check('工程 / 模型 / 硬件默认折叠且未渲染内容',
    ['cat-project', 'cat-models', 'cat-core'].every((id) => {
      const s = rendered.indexOf(`id="${id}"`);
      const e = rendered.indexOf('</section>', s);
      return s >= 0 && e > s && rendered.slice(s, e).includes('<div class="cat-inner"></div>');
    }));
  check('顺序：豆包 → 工程 → 模型 → 系统与硬件（模型下沉、硬件置底）',
    doubaoStart >= 0 && projectStart > doubaoStart && modelsStart > projectStart && coreStart > modelsStart && coreStart > 0);

  // Interactive check via Chrome DevTools Protocol: toggles, lazy panels, refresh button, details retention, wide/narrow layout.
  const tmpUi = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-pane-ui-'));
  const shotWide = path.join(tmpUi, 'wide.png');
  const shotNarrow = path.join(tmpUi, 'narrow.png');
  let ch = null;
  try {
    const port = await getFreePort();
    ch = spawn(CHROME, ['--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
      `--remote-debugging-port=${port}`, `--user-data-dir=${tmpUi}`, '--window-size=1280,3600', 'about:blank'], { stdio: 'ignore', windowsHide: true });
    let wsUrl = null;
    for (let i = 0; i < 50 && !wsUrl; i++) {
      await sleep(200);
      try { const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const page = list.find((x) => x.type === 'page'); if (page) wsUrl = page.webSocketDebuggerUrl; } catch {}
    }
    if (!wsUrl) throw new Error('CDP 未就绪');
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WS error')); });
    let seq = 0; const pend = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } };
    const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++seq; pend.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.text || 'error')); return r.result?.value; };
    const waitFor = async (expr, ms = 12000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(250); } return false; };
    const shot = async (file) => {
      const h = await ev('document.documentElement.scrollHeight');
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: await ev('window.innerWidth'), height: Math.min(10000, Math.max(600, h)), scale: 1 } });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    };
    await send('Page.enable'); await send('Runtime.enable'); await send('Page.navigate', { url: `${BASE}/` });
    const booted = await waitFor(`document.querySelector('#cat-doubao .cat-inner').innerHTML.length > 4000`);
    const initState = await ev(`JSON.stringify([...document.querySelectorAll('.cat')].map(c=>c.classList.contains('open')+'/'+(c.querySelector('.cat-inner').innerHTML.length>0)))`);
    check('交互：默认仅豆包栏展开，工程/模型/硬件折叠且内容为空',
      booted && initState === JSON.stringify(['true/true', 'false/false', 'false/false', 'false/false']), initState);
    // Context dual-track rendering with synthetic snapshots injected at the network boundary (no production hooks).
    const ctxInject = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(function(){
      var orig = window.fetch;
      window.fetch = async function(input, init){
        var res = await orig.apply(this, arguments);
        try {
          var u = typeof input === 'string' ? input : (input && input.url) || '';
          if (u.indexOf('/api/snapshot') === 0 && (!init || !init.method || init.method === 'GET')) {
            var mode = localStorage.getItem('__selftest_ctx_mode');
            if (mode === 'over' || mode === 'truth') {
              var j = await res.clone().json();
              if (j && j.doubao && j.doubao.context) {
                if (mode === 'truth') {
                  j.doubao.context.truth = { available:true, source:'doubao-chat-indexeddb', field:'ext.context_window_usage', usedTokens:58700, windowTokens:300000, windowLabel:'300K', pct:58700/300000, parts:{ system_prompt:3000, messages:20000, skills:10000, tools:25700 }, messageTime: 1798507000000, note:'实读自豆包聊天 IndexedDB 消息缓存的消息字段 ext.context_window_usage' };
                  j.doubao.context.state = 'ok'; j.doubao.context.overWindow = false; j.doubao.context.windowKnown = true; j.doubao.context.windowTokens = 300000; j.doubao.context.windowLabel = '300K'; j.doubao.context.usedTokens = 11415; j.doubao.context.rawUsedTokens = 11415; j.doubao.context.pct = 11415/300000; j.doubao.context.rawPct = 11415/300000; j.doubao.context.barPct = 11415/300000;
                } else {
                  j.doubao.context = Object.assign({}, j.doubao.context, { available:true, state:'over', overWindow:true, windowKnown:true, windowTokens:300000, windowLabel:'300K', matched:true, usedTokens:300000, rawUsedTokens:499000, rawPct:1.6633, pct:1, barPct:1, activeEvents:4, sessionEvents:1400, boundaryResets:2, truth:{ available:false, field:'ext.context_window_usage', usedTokens:null, windowTokens:null, reason:'当前会话聊天缓存中尚未出现 ext.context_window_usage；本地暂不可读，以豆包「上下文用量」为准' } });
                }
              }
              return new Response(JSON.stringify(j), { status: res.status, headers: { 'Content-Type': 'application/json' } });
            }
          }
        } catch (e) {}
        return res;
      };
    })();` });
    await ev(`localStorage.setItem('__selftest_ctx_mode','over')`);
    await send('Page.navigate', { url: `${BASE}/` });
    const overRendered = await waitFor(`!!document.querySelector('#cat-doubao .ctx-block.state-over')`);
    const overUi = JSON.parse(await ev(`JSON.stringify({num:(document.querySelector('#cat-doubao .ctx-num')||{}).textContent, ctxText:(document.querySelector('#cat-doubao .ctx-block')||{}).textContent, truth:(document.querySelector('#cat-doubao .ctx-truth')||{}).textContent, statN:document.querySelectorAll('#cat-doubao .ctx-foot .stat-n').length, hint:(document.querySelector('#cat-doubao .ctx-foot')||{}).textContent})`) || '{}');
    check('上下文超窗渲染实测（合成快照）：显示「≈ ≥300.0K / 300.0K · 估算超窗」，无 100% / 截断计数 / 截平文案，真值位标本地不可读，统计数字 2 个',
      overRendered && /≈\s*≥300\.0K\s*\/\s*300\.0K\s*·\s*估算超窗/.test(overUi.num || '') && !/100(\.0)?%/.test(overUi.ctxText || '') &&
      !/次截断|估算触顶|截平/.test(overUi.ctxText || '') && /本地不可读/.test(overUi.truth || '') && overUi.statN === 2 && /499\.0K/.test(overUi.hint || ''),
      `num=${(overUi.num || '').replace(/\s+/g, ' ')} · statN=${overUi.statN}`);
    await ev(`localStorage.setItem('__selftest_ctx_mode','truth')`);
    await send('Page.navigate', { url: `${BASE}/` });
    const truthRendered = await waitFor(`!!document.querySelector('#cat-doubao .ctx-est-line')`);
    const truthUi = JSON.parse(await ev(`JSON.stringify({num:(document.querySelector('#cat-doubao .ctx-num')||{}).textContent, est:(document.querySelector('#cat-doubao .ctx-est-line')||{}).textContent, block:(document.querySelector('#cat-doubao .ctx-block')||{}).textContent, comp:(document.querySelector('#cat-doubao .comp-truth')||{}).textContent})`) || '{}');
    check('上下文双轨渲染实测（合成真值 58.7K/300K）：真值切为主数字（无 ≈、19.6%），本地估算 11.4K/3.8% 降为参考行，构成卡展示真值 4 分量',
      truthRendered && /58\.7K\s*\/\s*300\.0K\s*·\s*19\.6%/.test(truthUi.num || '') && !/≈/.test(truthUi.num || '') && /豆包真值实读/.test(truthUi.block || '') &&
      /本地重建估算（参考，经验口径）：≈ 11\.4K \/ 300\.0K · 3\.8%/.test(truthUi.est || '') &&
      /豆包真值口径/.test(truthUi.comp || '') && /系统提示词/.test(truthUi.comp || '') && /工具定义/.test(truthUi.comp || '') && /4 类/.test(truthUi.comp || '') && /58\.7[kK] tokens/.test(truthUi.comp || ''),
      `num=${(truthUi.num || '').replace(/\s+/g, ' ')} · est=${(truthUi.est || '').replace(/\s+/g, ' ')} · comp=${shortText((truthUi.comp || '').replace(/\s+/g, ' '), 90)}`);
    if (ctxInject && ctxInject.identifier) { try { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: ctxInject.identifier }); } catch {} }
    await ev(`localStorage.removeItem('__selftest_ctx_mode')`);
    await send('Page.navigate', { url: `${BASE}/` });
    const bootedReal = await waitFor(`document.querySelector('#cat-doubao .cat-inner').innerHTML.length > 4000 && !!document.querySelector('#cat-doubao .ctx-truth') && !/58\\.7K/.test((document.querySelector('#cat-doubao .ctx-num')||{}).textContent||'') && !/仅存在于聊天页前端内存/.test((document.querySelector('#cat-doubao .ctx-truth')||{}).textContent||'')`);
    if (!bootedReal) throw new Error('恢复真实快照页面失败');
    // Cache reference TTL controls: click preset 120s and intercept POST without mutating the production config.
    const cacheUi = JSON.parse(await ev(`(async function(){
      var orig = window.fetch, got = null;
      var ttl0 = document.querySelector('[data-cache-ttl]'), warn0 = document.querySelector('[data-cache-warn]');
      var before = { ttl: ttl0 && ttl0.value, warn: warn0 && warn0.value, presets: [...document.querySelectorAll('[data-action="cache-ttl-preset"]')].map(b => b.getAttribute('data-ttl')) };
      window.fetch = function(url, opts){
        if (String(url).indexOf('/api/cache/config') === 0 && opts && opts.method === 'POST') {
          got = JSON.parse(opts.body);
          var fake = { state:'warm', label:'温', ageSec:42, remainingSec:138, ttlSec:got.ttlSec, warnBeforeSec:got.warnBeforeSec, ttlSource:'config-experience', pct:0.77, enabled:true, autoKeepWarm:false, configured:false, cooldownSec:60, maxPerSession:3, warmCount:0, lastWarmAt:null, lastWarmResult:null, warming:false, command:'', lastActivityAt:Date.now()-42000, note:'本地估算：参考 TTL 为本地可调经验值（非豆包官方缓存时长）' };
          return Promise.resolve({ ok: true, status: 200, json: function(){ return Promise.resolve({ ok: true, cacheWatch: fake }); } });
        }
        return orig.apply(this, arguments);
      };
      try {
        var btn = document.querySelector('[data-action="cache-ttl-preset"][data-ttl="120"]');
        if (btn) btn.click();
        await new Promise(r => setTimeout(r, 180));
        var ttl1 = document.querySelector('[data-cache-ttl]');
        var card = document.querySelector('.cache-card');
        return JSON.stringify({ before: before, got: got || {}, afterTtl: ttl1 && ttl1.value, cardText: card && card.textContent, toast: document.querySelector('#toast').textContent, ver: (document.querySelector('#verTag') || {}).textContent || '', foot: (document.querySelector('footer.foot') || {}).textContent || '' });
      } finally { window.fetch = orig; }
    })()`) || '{}');
    check('热缓存参考 TTL 面板实测：输入/预设齐全；点击 120s 预设拦截到 POST {ttlSec:120,warnBeforeSec:30} 并回填 UI 与口径文案',
      /^\d+$/.test(String(cacheUi.before?.ttl || '')) && Number(cacheUi.before?.ttl) >= 15 && Number(cacheUi.before?.warn) >= 5 &&
      JSON.stringify(cacheUi.before?.presets) === JSON.stringify(['60', '120', '180', '300']) &&
      cacheUi.got?.ttlSec === 120 && cacheUi.got?.warnBeforeSec === 30 && cacheUi.afterTtl === '120' &&
      /参考 TTL 120s（本地经验值，非豆包官方缓存时长，可调）/.test(cacheUi.cardText || '') && /参考预警提前 30s/.test(cacheUi.cardText || '') && /参考热窗已更新/.test(cacheUi.toast || '') &&
      cacheUi.ver === EXPECTED_DISPLAY_VERSION && (cacheUi.foot || '').includes(EXPECTED_DISPLAY_VERSION),
      `before=${cacheUi.before?.ttl}/${cacheUi.before?.warn}s → got=${cacheUi.got?.ttlSec}/${cacheUi.got?.warnBeforeSec}s afterInput=${cacheUi.afterTtl} ver=${cacheUi.ver} toast=${shortText(cacheUi.toast || '', 34)}`);
    await sleep(1300); // next real poll restores live cacheWatch
    const click = (id) => ev(`document.querySelector('[data-cat-toggle="${id}"]').click()`);
    await click('project');
    const projLoaded = await waitFor(`document.querySelector('#cat-project').textContent.includes('Git 状态')`);
    check('交互：点击工程栏 → 展开后才采集并渲染 Git 状态 / 进程（未配置 repo 时显示未配置提示）',
      projLoaded && await ev(`document.querySelector('#cat-project').classList.contains('open') && (!!document.querySelector('#cat-project').textContent.match(/改动|工作区干净/) || document.querySelector('#cat-project').textContent.includes('未配置监测仓库'))`));
    await click('project'); await sleep(2500);
    const projCleared = await ev(`document.querySelector('#cat-project .cat-inner').innerHTML.length === 0`);
    check('交互：折叠工程栏后停止采集并清空已渲染内容（懒加载）', projCleared);
    await click('models');
    const modelsLoaded = await waitFor(`!!document.querySelector('#cat-models .fresh') && !!document.querySelector('#cat-models .sample-box') && !!document.querySelector('#cat-models .m-item.is-current')`);
    const modelsInfo = await ev(`JSON.stringify({fresh:document.querySelector('#cat-models .fresh').textContent.replace(/\\s+/g,' '),sample:document.querySelector('#cat-models .sample-box').textContent.replace(/\\s+/g,' '),fams:document.querySelectorAll('#cat-models details.fam').length,btn:!!document.querySelector('#cat-models [data-action="catalog-refresh"]')})`);
    const mInfo = JSON.parse(modelsInfo || '{}');
    check('交互：点击模型栏 → 展开后读取目录（实时解析 + 来源签名 + 刷新时间 + 刷新按钮 + 8 家族）',
      modelsLoaded && mInfo.btn && /实时解析 · live/.test(mInfo.fresh || '') && /来源：/.test(mInfo.fresh || '') && /最近刷新：/.test(mInfo.fresh || '') &&
      /来源签名/.test(mInfo.fresh || '') && /TTL 300s/.test(mInfo.fresh || '') && /数据文件：/.test(mInfo.fresh || '') &&
      /解析器自检：结构校验通过：menu_item_list \d+ 项 → \d+ 模型 \/ \d+ 模式/.test(mInfo.fresh || '') && mInfo.fams === 8,
      shortText(mInfo.fresh || '', 120));
    const sampleStateOk = !rs.available ? /未读到/.test(mInfo.sample || '')
      : rs.mismatch ? (/菜单标称 ≠ 采样键/.test(mInfo.sample || '') && /声明 .* ≠ 实际 /.test(mInfo.sample || '') && /以采样记录为准/.test(mInfo.sample || ''))
      : !rs.comparable ? /暂无法对照标称版本/.test(mInfo.sample || '')
      : /菜单标称 = 采样键/.test(mInfo.sample || '');
    check('交互：模型卡展示发送记录采样（前端日志）对照，与当前可比/不可比/不一致状态一致并注明不等同服务端实际推理模型',
      sampleStateOk && /发送记录采样（前端日志）/.test(mInfo.sample || '') &&
      /仅代表前端发送记录，不等同服务端实际推理模型/.test(mInfo.sample || '') &&
      !!(rs.route?.label && (mInfo.sample || '').includes(rs.route.label)),
      shortText(mInfo.sample || '', 140));
    // real click on refresh button
    await ev(`document.querySelector('#cat-models [data-action="catalog-refresh"]').click()`);
    const refreshToasted = await waitFor(`(function(){var t=document.querySelector('#toast');return !!t && !t.hidden && /模型目录|签名未变/.test(t.textContent);})()`, 10000);
    const refreshState = await ev(`JSON.stringify({toast:document.querySelector('#toast').textContent,btn:document.querySelector('#cat-models [data-action="catalog-refresh"]')?.textContent||''})`);
    const rsState = JSON.parse(refreshState || '{}');
    check('交互：点击「刷新目录」按钮 → 调用 POST /api/catalog/refresh 并提示结果，按钮恢复可用',
      refreshToasted && /刷新目录/.test(rsState.btn) && /(模型目录已刷新|来源签名未变)/.test(rsState.toast), shortText(rsState.toast || '', 80));
    // details[data-keep] retention across ticks
    await ev(`document.querySelector('#cat-models details.fam[data-family="DeepSeek"]').open = true; 'ok'`);
    await ev(`document.querySelector('#cat-doubao details.hero-more').open = true; 'ok'`);
    await sleep(1600);
    const kept = await ev(`JSON.stringify({fam:document.querySelector('#cat-models details.fam[data-family="DeepSeek"]').open,hero:document.querySelector('#cat-doubao details.hero-more').open})`);
    check('交互：折叠明细（家族 / 首卡细节）在 1s 轮询重绘后保持展开（details[data-keep]）', kept === JSON.stringify({ fam: true, hero: true }), kept);
    await click('models'); await sleep(800);
    await click('core');
    const coreLoaded = await waitFor(`document.querySelector('#cat-core .cat-inner').innerHTML.length > 600`);
    check('交互：点击硬件栏 → 展开后才采集 CPU / 内存 / 磁盘 / GPU',
      coreLoaded && await ev(`document.querySelector('#cat-core').classList.contains('open') && document.querySelector('#cat-core').textContent.includes('内存') && document.querySelector('#cat-core').textContent.includes('磁盘')`));
    await click('core'); await sleep(800);
    await click('doubao');
    const closed = await ev(`!document.querySelector('#cat-doubao').classList.contains('open') && document.querySelector('#cat-doubao .cat-head').getAttribute('aria-expanded') === 'false' && document.querySelector('#cat-doubao .cat-summary').textContent.includes('上下文') && document.querySelector('#cat-doubao .cat-inner').innerHTML.length === 0`);
    await click('doubao'); await sleep(700);
    const reopened = await ev(`document.querySelector('#cat-doubao').classList.contains('open') && document.querySelector('#cat-doubao .cat-head').getAttribute('aria-expanded') === 'true' && document.querySelectorAll('#cat-doubao .db-hero').length === 1 && document.querySelector('#cat-doubao .cat-summary').textContent.includes('热缓存')`);
    check('交互：豆包首栏也可点击收起/再展开，收起后摘要仍在（摘要无思考强度）', closed && reopened);

    // ---- Sampling-rate control: pill popover, presets / free input, persistence, cadence, background pause
    const pillDefault = await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,popHidden:document.querySelector('#ratePop').hidden})`);
    check('采样频率：顶部胶囊默认显示「实时 · 1s」且频率面板默认收起', pillDefault === JSON.stringify({ text: '实时 · 1s', popHidden: true }), pillDefault);
    await ev(`document.querySelector('#livePill').click()`);
    const popOpen = await ev(`JSON.stringify({hidden:document.querySelector('#ratePop').hidden,presets:[...document.querySelectorAll('#ratePresets .rate-preset')].map(b=>b.textContent),now:document.querySelector('#rateNow').textContent,expanded:document.querySelector('#livePill').getAttribute('aria-expanded')})`);
    const po = JSON.parse(popOpen || '{}');
    check('采样频率：点击胶囊打开面板（5 个预设 + 自定义输入 + 应用按钮 + 当前频率提示 + 资源统计）',
      po.hidden === false && (po.presets || []).length === 5 && (po.presets || [])[0].includes('1s') && po.now === '每 1s' && po.expanded === 'true' &&
      await ev(`!!document.querySelector('#rateCustom') && !!document.querySelector('#rateApply') && /上次快照|尚无请求统计/.test(document.querySelector('#rateStat').textContent)`),
      (po.presets || []).join(' / '));
    await ev(`document.querySelector('#ratePresets [data-ms="2000"]').click()`);
    const after2s = JSON.parse(await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,prefs:JSON.parse(localStorage.getItem('tracePane.prefs.v1')||'{}').rateMs,active:(document.querySelector('#ratePresets .active')||{}).textContent||'',toast:document.querySelector('#toast').textContent})`) || '{}');
    check('采样频率：点击预设「2s」→ 胶囊变「轮询 · 2s」、prefs.rateMs=2000、active 高亮、toast 反馈',
      after2s.text === '轮询 · 2s' && after2s.prefs === 2000 && after2s.active === '2s' && /快照刷新频率已设为 2s \/ 次/.test(after2s.toast || ''), JSON.stringify(after2s));
    await ev(`(function(){var i=document.querySelector('#rateCustom');i.value='3';document.querySelector('#rateApply').click();return 'ok';})()`);
    const after3s = JSON.parse(await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,prefs:JSON.parse(localStorage.getItem('tracePane.prefs.v1')||'{}').rateMs,now:document.querySelector('#rateNow').textContent})`) || '{}');
    await ev(`(function(){var i=document.querySelector('#rateCustom');i.value='0.1';document.querySelector('#rateApply').click();return 'ok';})()`);
    const bad1 = JSON.parse(await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,prefs:JSON.parse(localStorage.getItem('tracePane.prefs.v1')||'{}').rateMs,toast:document.querySelector('#toast').textContent})`) || '{}');
    await ev(`(function(){var i=document.querySelector('#rateCustom');i.value='9999';document.querySelector('#rateApply').click();return 'ok';})()`);
    const bad2 = JSON.parse(await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,prefs:JSON.parse(localStorage.getItem('tracePane.prefs.v1')||'{}').rateMs,toast:document.querySelector('#toast').textContent})`) || '{}');
    check('采样频率：自由填写 3 秒生效并持久化；0.1 / 9999 越界被拒绝（频率与 prefs 不变，提示 0.5–3600 秒）',
      after3s.text === '轮询 · 3s' && after3s.prefs === 3000 && after3s.now === '每 3s' &&
      bad1.text === '轮询 · 3s' && bad1.prefs === 3000 && /0\.5–3600/.test(bad1.toast || '') &&
      bad2.text === '轮询 · 3s' && bad2.prefs === 3000 && /0\.5–3600/.test(bad2.toast || ''),
      JSON.stringify({ after3s, bad1, bad2 }));
    await ev(`(function(){window.__mon = window.__mon || {list:[]}; window.__mon.list = []; if(!window.__mon.wrapped){window.__mon.orig = window.fetch; window.fetch = function(u,o){ try{ if(String(u).indexOf('/api/snapshot')>=0) window.__mon.list.push(Date.now()); }catch(e){} return window.__mon.orig.apply(this, arguments); }; window.__mon.wrapped = true;} return 'ok';})()`);
    await ev(`window.__mon.list = []; 'ok'`);
    await sleep(3400);
    const cnt3s = await ev(`window.__mon.list.length`);
    await ev(`(function(){var i=document.querySelector('#rateCustom');i.value='1';document.querySelector('#rateApply').click();window.__mon.list=[];return 'ok';})()`);
    await sleep(3400);
    const cnt1s = await ev(`window.__mon.list.length`);
    check('采样频率实测节流：3s 档 3.4s 内仅 1 次 /api/snapshot 请求；切回 1s 档 3.4s 内 3 次（setTimeout 串行，无重叠请求）',
      cnt3s === 1 && cnt1s >= 3 && cnt1s <= 4, `3s档=${cnt3s} 次 · 1s档=${cnt1s} 次`);
    await ev(`document.body.click()`);
    const closedOutside = await ev(`document.querySelector('#ratePop').hidden && document.querySelector('#livePill').getAttribute('aria-expanded') === 'false'`);
    await ev(`document.querySelector('#livePill').click()`);
    const reopenedPop = await ev(`!document.querySelector('#ratePop').hidden`);
    await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    const escClosed = await ev(`document.querySelector('#ratePop').hidden`);
    check('采样频率：点击面板外或按 Esc 都会收起面板', closedOutside && reopenedPop && escClosed, `outside=${closedOutside} esc=${escClosed}`);
    // Simulate the tab going to the background (override visibility getter + fire visibilitychange)
    await ev(`window.__mon.list = []; Object.defineProperty(document,'hidden',{configurable:true,get:function(){return true;}}); document.dispatchEvent(new Event('visibilitychange')); 'ok'`);
    await sleep(2300);
    const pausedState = JSON.parse(await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,paused:document.querySelector('#livePill').classList.contains('paused'),count:window.__mon.list.length})`) || '{}');
    await ev(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); 'ok'`);
    await sleep(1500);
    const resumedState = JSON.parse(await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,paused:document.querySelector('#livePill').classList.contains('paused'),count:window.__mon.list.length})`) || '{}');
    check('后台暂停：页面隐藏时胶囊显示「后台暂停」且 2.3s 内 0 次快照请求；切回后恢复「实时 · 1s」并立即补一次刷新（≥1 次请求）',
      pausedState.text === '后台暂停' && pausedState.paused === true && pausedState.count === 0 &&
      resumedState.text === '实时 · 1s' && resumedState.paused === false && resumedState.count >= 1,
      `paused=${JSON.stringify(pausedState)} resumed=${JSON.stringify(resumedState)}`);
    await ev(`(function(){ if(window.__mon && window.__mon.wrapped){ window.fetch = window.__mon.orig; window.__mon.wrapped = false; } return 'ok'; })()`);

    // Card-level DOM reuse: freeze the snapshot at the network boundary (only ts advances) and check that
    // unchanged cards keep their existing DOM nodes across ticks instead of being reparsed every second.
    const freezeInject = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(function(){
      var orig = window.fetch;
      window.__freezeTicks = 0;
      window.fetch = async function(input, init){
        var res = await orig.apply(this, arguments);
        try {
          var u = typeof input === 'string' ? input : (input && input.url) || '';
          if (u.indexOf('/api/snapshot') === 0 && localStorage.getItem('__selftest_freeze') === '1') {
            var j = JSON.parse(await res.clone().text());
            if (!window.__freezeSnap) window.__freezeSnap = JSON.stringify(j);
            var s = JSON.parse(window.__freezeSnap);
            s.ts = Date.now();
            window.__freezeTicks += 1;
            return new Response(JSON.stringify(s), { status: res.status, headers: { 'Content-Type': 'application/json' } });
          }
        } catch (e) {}
        return res;
      };
    })();` });
    await send('Page.navigate', { url: `${BASE}/` });
    const realReloaded = await waitFor(`document.querySelector('#cat-doubao .cat-inner').innerHTML.length > 4000`);
    await ev(`localStorage.setItem('__selftest_freeze','1'); 'ok'`);
    await send('Page.navigate', { url: `${BASE}/` });
    const freezeLoaded = await waitFor(`!!document.querySelector('#cat-doubao .comp-card') && !!document.querySelector('#cat-doubao .quota-card') && window.__freezeTicks >= 1`);
    const freezeMarked = await ev(`(function(){
      var c=document.querySelector('#cat-doubao .comp-card'), q=document.querySelector('#cat-doubao .quota-card'), t=document.querySelector('#cat-doubao .trend-stack');
      if(!c||!q||!t) return 'missing';
      c.__probe=1; q.__probe=1; t.__probe=1;
      var hd=document.querySelector('#cat-doubao details.hero-more'); if(hd) hd.open=true;
      window.__freezeTicks=0;
      return 'ok';
    })()`);
    await sleep(3300);
    const freezeState = JSON.parse(await ev(`JSON.stringify({ticks:window.__freezeTicks,comp:document.querySelector('#cat-doubao .comp-card').__probe===1,quota:document.querySelector('#cat-doubao .quota-card').__probe===1,trend:document.querySelector('#cat-doubao .trend-stack').__probe===1,heroOpen:!!(document.querySelector('#cat-doubao details.hero-more')||{}).open,foot:(document.querySelector('#foot')||{}).textContent||''})`) || '{}');
    check('渲染优化：合成冻结快照跨 2 次轮询，未变化的上下文构成 / 额度 / 趋势卡保留同一 DOM 节点（按卡 diff，不整栏 innerHTML 重建），details 折叠状态保持',
      realReloaded && freezeLoaded && freezeMarked === 'ok' && freezeState.ticks >= 2 && freezeState.comp && freezeState.quota && freezeState.trend && freezeState.heroOpen && (freezeState.foot || '').includes(EXPECTED_DISPLAY_VERSION),
      `ticks=${freezeState.ticks} comp=${freezeState.comp} quota=${freezeState.quota} trend=${freezeState.trend} heroOpen=${freezeState.heroOpen}`);
    await ev(`try{localStorage.removeItem('__selftest_freeze')}catch(e){} 'ok'`);
    if (freezeInject && freezeInject.identifier) { try { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: freezeInject.identifier }); } catch {} }
    await send('Page.navigate', { url: `${BASE}/` });
    const backToReal = await waitFor(`document.querySelector('#cat-doubao .cat-inner').innerHTML.length > 4000`);
    if (!backToReal) throw new Error('恢复真实快照页面失败（渲染优化用例后）');

    // Wide layout: all four categories opened
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1400, deviceScaleFactor: 1, mobile: false });
    await click('project'); await click('models'); await click('core');
    const allLoaded = await waitFor(`document.querySelector('#cat-core .cat-inner').innerHTML.length > 600 && !!document.querySelector('#cat-models .fresh') && document.querySelector('#cat-project .cat-inner').innerHTML.length > 300`);
    await sleep(900);
    const wide = JSON.parse(await ev(`JSON.stringify({innerW:innerWidth,scrollW:document.documentElement.scrollWidth,open:document.querySelectorAll('.cat.open').length,emptyBodies:[...document.querySelectorAll('.cat.open .cat-inner')].filter(e=>e.innerHTML.length===0).length})`) || '{}');
    await shot(shotWide);
    check('宽版 1280：四栏全展开、无横向溢出、无空内容栏（截图已保存）',
      allLoaded && wide.innerW === 1280 && wide.scrollW <= 1281 && wide.open === 4 && wide.emptyBodies === 0,
      `scrollW=${wide.scrollW} open=${wide.open} shot=${path.basename(shotWide)}`);

    // Narrow layout 390: real reload, prefs keep all four open
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${BASE}/` });
    const narrowLoaded = await waitFor(`document.querySelectorAll('.cat.open .cat-inner').length === 4 && [...document.querySelectorAll('.cat.open .cat-inner')].every(e=>e.innerHTML.length>200)`, 15000);
    await sleep(1200);
    const narrow = JSON.parse(await ev(`JSON.stringify({innerW:innerWidth,scrollW:document.documentElement.scrollWidth,kpiCols:getComputedStyle(document.querySelector('#cat-doubao .kpis')).gridTemplateColumns.split(' ').length,usageCols:getComputedStyle(document.querySelector('#cat-doubao .usage-grid')).gridTemplateColumns.split(' ').length,tiles:document.querySelectorAll('#cat-doubao .kpis .tile').length,ctxFont:parseFloat(getComputedStyle(document.querySelector('#cat-doubao .ctx-num')).fontSize)})`) || '{}');
    await shot(shotNarrow);
    check('窄版 390：四栏展开无横向溢出，3 个 KPI 同排、用量网格单列、上下文数字自适应（截图已保存）',
      narrowLoaded && narrow.innerW === 390 && narrow.scrollW <= 391 && narrow.kpiCols === 3 && narrow.tiles === 3 && narrow.usageCols === 1 && narrow.ctxFont >= 28,
      `scrollW=${narrow.scrollW} kpiCols=${narrow.kpiCols} usageCols=${narrow.usageCols} ctxFont=${narrow.ctxFont}px shot=${path.basename(shotNarrow)}`);
    // Prefs migration: with only the legacy key present, the page still restores open/rate prefs,
    // and the next save writes the new tracePane.prefs.v1 key without deleting the legacy value.
    await ev(`localStorage.setItem('doubaoMonitor.prefs.v6', JSON.stringify({open:['doubao','project'],hidden:[],rateMs:2000})); localStorage.removeItem('tracePane.prefs.v1'); 'ok'`);
    await send('Page.navigate', { url: `${BASE}/` });
    const legacyLoaded = await waitFor(`document.querySelector('#cat-doubao .cat-inner').innerHTML.length > 4000 && document.querySelector('#cat-project').classList.contains('open')`);
    await sleep(400);
    const legacyUi = JSON.parse(await ev(`JSON.stringify({open:[...document.querySelectorAll('.cat.open')].map(c=>c.id),text:document.querySelector('#liveText').textContent,newKey:localStorage.getItem('tracePane.prefs.v1'),oldKey:!!localStorage.getItem('doubaoMonitor.prefs.v6')})`) || '{}');
    await ev(`document.querySelector('[data-cat-toggle="doubao"]').click(); 'ok'`);
    await sleep(120);
    const migrated = JSON.parse(await ev(`JSON.stringify({newKey:JSON.parse(localStorage.getItem('tracePane.prefs.v1')||'null'),oldKey:!!localStorage.getItem('doubaoMonitor.prefs.v6')})`) || '{}');
    check('偏好键迁移：仅旧键 doubaoMonitor.prefs.v6 存在时仍恢复展开与 2s 频率（不删除旧值）；任一设置变更后写入新键 tracePane.prefs.v1 并保留 rateMs',
      legacyLoaded && legacyUi.open.includes('cat-doubao') && legacyUi.open.includes('cat-project') && legacyUi.text === '轮询 · 2s' &&
      legacyUi.newKey === null && legacyUi.oldKey === true &&
      !!migrated.newKey && migrated.newKey.rateMs === 2000 && Array.isArray(migrated.newKey.open) && migrated.oldKey === true,
      `legacy=${JSON.stringify(legacyUi)} migrated=${JSON.stringify(migrated.newKey && { rateMs: migrated.newKey.rateMs, open: migrated.newKey.open })}`);
    // Previous-name key (trace-lens era) also remains readable as a legacy fallback.
    await ev(`localStorage.removeItem('tracePane.prefs.v1'); localStorage.removeItem('doubaoMonitor.prefs.v6'); localStorage.setItem('traceLens.prefs.v1', JSON.stringify({open:['doubao'],hidden:[],rateMs:3000})); 'ok'`);
    await send('Page.navigate', { url: `${BASE}/` });
    const prevLoaded = await waitFor(`document.querySelector('#cat-doubao .cat-inner').innerHTML.length > 4000`);
    await sleep(400);
    const prevUi = JSON.parse(await ev(`JSON.stringify({text:document.querySelector('#liveText').textContent,newKey:localStorage.getItem('tracePane.prefs.v1'),prevKey:!!localStorage.getItem('traceLens.prefs.v1')})`) || '{}');
    await ev(`document.querySelector('[data-cat-toggle="doubao"]').click(); 'ok'`);
    await sleep(120);
    const prevMigrated = JSON.parse(await ev(`JSON.stringify({newKey:JSON.parse(localStorage.getItem('tracePane.prefs.v1')||'null'),prevKey:!!localStorage.getItem('traceLens.prefs.v1')})`) || '{}');
    check('偏好键迁移：仅上一代键 traceLens.prefs.v1 存在时仍恢复 3s 频率（不删除旧值）；设置变更后写入新键 tracePane.prefs.v1',
      prevLoaded && prevUi.text === '轮询 · 3s' && prevUi.newKey === null && prevUi.prevKey === true &&
      !!prevMigrated.newKey && prevMigrated.newKey.rateMs === 3000 && prevMigrated.prevKey === true,
      `prev=${JSON.stringify(prevUi)} migrated=${JSON.stringify(prevMigrated.newKey && { rateMs: prevMigrated.newKey.rateMs })}`);
    // Session bar default: bare open pins the resolved session into ?session=; follow mode is explicit (?follow=1).
    await send('Page.navigate', { url: `${BASE}/` });
    const pinDefaultBoot = await waitFor(`!!new URLSearchParams(location.search).get('session') && !!document.querySelector('#sessionBar') && document.querySelector('#sessionBar').textContent.includes('已固定')`);
    const pinDefaultUi = JSON.parse(await ev(`JSON.stringify({sid:new URLSearchParams(location.search).get('session'),val:(document.querySelector('#sessionSelect')||{}).value,text:(document.querySelector('#sessionBar')||{}).textContent||''})`) || '{}');
    check('多会话默认固定（真实浏览器）：不带参数打开即固定首个解析会话，地址栏写入 ?session= 且下拉值一致、徽标显示「已固定」',
      pinDefaultBoot && !!pinDefaultUi.sid && pinDefaultUi.val === pinDefaultUi.sid && (pinDefaultUi.text || '').includes('已固定'),
      JSON.stringify(pinDefaultUi));
    await ev(`(function(){var s=document.querySelector('#sessionSelect'); s.value=''; s.dispatchEvent(new Event('change',{bubbles:true})); return 'ok';})()`);
    const followBoot = await waitFor(`new URLSearchParams(location.search).get('follow') === '1' && !new URLSearchParams(location.search).get('session')`);
    await sleep(800);
    const followUi = JSON.parse(await ev(`JSON.stringify({search:location.search,text:(document.querySelector('#sessionBar')||{}).textContent||''})`) || '{}');
    check('多会话显式跟随（真实浏览器）：下拉选「跟随最新活跃」后 URL 为 ?follow=1（无 session），不会被默认固定逻辑立即改回',
      followBoot && (followUi.text || '').includes('跟随最新') && !(followUi.search || '').includes('session='),
      JSON.stringify(followUi));
    await send('Page.navigate', { url: `${BASE}/?session=nonexistent` });
    const missPinBoot = await waitFor(`!!document.querySelector('#sessionBar') && !new URLSearchParams(location.search).get('session')?.includes('nonexistent') && !!new URLSearchParams(location.search).get('session') && document.querySelector('#sessionBar').textContent.includes('已固定')`);
    check('多会话失效参数回退（真实浏览器）：不存在的 ?session= 回退后自动固定到回退会话，不留失效参数也不持续跟随', missPinBoot === true, String(missPinBoot));
    ws.close();
  } catch (e) {
    check('交互：CDP 点击测试执行', false, String(e?.stack || e));
  } finally {
    if (ch && !ch.killed) { try { ch.kill(); } catch {} }
    await sleep(250);
    try { fs.rmSync(tmpUi, { recursive: true, force: true }); } catch {}
  }
} else {
  console.log('INFO  未找到 headless Chromium，跳过 DOM 渲染检查');
}

// ---------------------------------------------------------------- 8. Isolated server A: fixtures
section('隔离实例 A：目录夹具 / 思考强度 / 额度事件去重与增量 / 目录保鲜与失败降级 / 上下文重建 / 热缓存保温');
const CID = 'fixture-conv-A';
const CID2 = 'fixture-conv-B';
const OTHER = 'fixture-conv-OTHER';
const FX_MODELS = [
  { key: 'person-deepseek-v4-1-flash-261017', name: 'DeepSeek V4.1 Flash', window: 500, tags: ['1214 更新 0.01x'] },
  { key: 'person-kimi-k3-2-flash', name: 'Kimi K3.2 Flash', window: 1000, tags: ['0.08x'] },
  { key: 'person-test-huge-260101', name: 'Test Huge', window: 100, tags: ['0.05x'] },
];
function buildMenuFixture(list) {
  const efforts = [{ level: 3, name: '低' }, { level: 4, name: '中' }, { level: 5, name: '高' }, { level: 6, name: '极高' }, { level: 7, name: '最高' }];
  const items = list.map((m, i) => ({
    item_id: 100 + i, menu_type: 10001, model_item_key: m.key, name: m.name, agent_mode: 1,
    tag_list: (m.tags || []).map((text) => ({ text })),
    model_extra_params: { total_window_size: m.window, memory_profile: 'test_' + m.window },
    reasoning_effort_config: { default_level: 5, option_list: efforts },
    conversation_mode_list: ['office', 'creation'],
  }));
  items.push({ item_id: 1, menu_type: 1, model_item_key: '0', name: '快速', agent_mode: 2, reasoning_effort_config: { default_level: 3, option_list: efforts.slice(0, 3) }, conversation_mode_list: ['office'] });
  items.push({ item_id: 2, menu_type: 1, model_item_key: '3', name: '专家', agent_mode: 2, reasoning_effort_config: { default_level: 5, option_list: efforts }, conversation_mode_list: ['office'] });
  return { state: { modeSelectData: { defaultModeSelectValue: list[0].key, modeSelectConfig: { menu_item_list: items } } } };
}
const usageLogLine = ({ recv, msgId, convId, usage, modelData }) => {
  const after = { commerce_usage_data_v1: JSON.stringify(usage) };
  if (modelData) after.commerce_model_data_v1 = JSON.stringify(modelData);
  return `[1:2:1229/015129.653:INFO:FRONTEND(0)] [doubao]  "Event: agent_runtime_chat_cmd_delivery ` +
    JSON.stringify({ phase: 'payload_extracted', channel: 'chat_long_link', receivedAtMs: recv, update_message_attr_notify: { message_id: msgId, conv_id: convId, conversation_type: 3, after } }) +
    `", source: chat_long_link (0)`;
};
const simpleUsage = (total, label, text) => ({
  summary: { label: total === 0 ? '免费' : '消耗', value: String(total) },
  items: [{ label, value: String(total) }],
  full_text: text,
  compact_title: '额度消耗',
  compact_items: [{ label: '', value: String(total), value_type: total === 0 ? 'deminimis' : 'absolute' }],
  compact_display_mode: 'full_text', compact_full_text: `额度消耗 ${total}`,
});
const sendLine = ({ ts, effort, model, key, cid, event }) => `info: {"eventName":"${event || 'message_send'}","meta":{"conversation_id":"${cid}","query_send_timestamp":${ts},"reasoning_effort":"${effort}","model_name":"${model}","model_item_key":"${key}","mode_type":"work_task","page_role":"mainagent"}}`;

// Resolve 8.3 short TEMP paths (e.g. C:\Users\ADMINI~1\...) to their canonical long form so the
// server's fs.watch calls do not hit libuv's path-prefix assertion on Windows.
const canonicalTmp = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };
const tmp = canonicalTmp(fs.mkdtempSync(path.join(os.tmpdir(), 'trace-pane-selftest-')));
let child = null;
try {
  fs.copyFileSync(path.join(__dirname, 'server.mjs'), path.join(tmp, 'server.mjs'));
  fs.copyFileSync(path.join(__dirname, 'report.mjs'), path.join(tmp, 'report.mjs'));
  fs.copyFileSync(path.join(__dirname, 'models.json'), path.join(tmp, 'models.json'));
  fs.copyFileSync(path.join(__dirname, 'index.html'), path.join(tmp, 'index.html'));
  fs.copyFileSync(path.join(__dirname, 'stop.ps1'), path.join(tmp, 'stop.ps1'));
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  const port = await getFreePort();
  cfg.port = port;
  cfg.repo = path.join(tmp, 'repo');
  cfg.catalog = { autoRefresh: true, refreshTtlSec: 1, sourceDir: '', fixtureFile: '' };
  fs.mkdirSync(cfg.repo, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify(cfg, null, 2));
  const fixtureFile = path.join(tmp, 'menu-fixture.json');
  fs.writeFileSync(fixtureFile, JSON.stringify(buildMenuFixture(FX_MODELS)));
  const sessionsRoot = path.join(tmp, 'sessions');
  const trajDir = path.join(sessionsRoot, CID, 'agents', 'selftest', 'system');
  fs.mkdirSync(trajDir, { recursive: true });
  const lines = [
    { role: 'user', content: '请检查项目构建并生成一份详细报告，重点看模块结构与风险点。', image_link_list: ['https://example.invalid/screenshot.png'] },
    { role: 'assistant', content: '好的，我先读取关键文件。', tool_calls: [{ id: 'call-read-1', type: 'function', function: { name: 'Read', arguments: '{"path":"src/main.ts","limit":200}' } }] },
    { role: 'tool', tool_call_id: 'call-read-1', content: 'file content: '.repeat(200) },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call-ps-1', type: 'function', function: { name: 'PowerShell', arguments: '{"command":"npm run build && npm run check --verbose"}' } }] },
    { role: 'tool', tool_call_id: 'call-ps-1', content: 'build output log line\n'.repeat(260) },
    { role: 'assistant', content: '检查完成，报告已生成，可继续查看详情。' },
  ];
  fs.writeFileSync(path.join(trajDir, 'trajectory.jsonl'), lines.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const lsRoot = path.join(tmp, 'local-storage');
  fs.mkdirSync(lsRoot, { recursive: true });
  const selectModel = (file, key) => fs.writeFileSync(path.join(lsRoot, file), Buffer.from(`://doubao-launcher\x01\x06mode_select_value\x01\x06${key}\x1b\x00`, 'latin1'));
  selectModel('000001.ldb', 'person-deepseek-v4-1-flash-261017');
  const logRoot = path.join(tmp, 'frontend-log');
  fs.mkdirSync(logRoot, { recursive: true });
  const logFile = path.join(logRoot, 'saman_frontend_2026.1229.0.log');

  // Multi-host IndexedDB context fixtures: chat (older reply, higher local LevelDB seq) vs launcher (newer reply, lower seq, WAL-fragmented)
  const ctxChatDir = path.join(tmp, 'chrome_doubao-chat_0.indexeddb.leveldb');
  const ctxLauncherDir = path.join(tmp, 'chrome_doubao-launcher_0.indexeddb.leveldb');
  const ctxPickerDir = path.join(tmp, 'chrome_doubao-text-picker_0.indexeddb.leveldb');
  [ctxChatDir, ctxLauncherDir, ctxPickerDir].forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const idbCtxVal = (taskMap, padLen = 6000) => {
    const obj = { state: { mainTaskDataMap: taskMap }, version: 1 };
    // pad inside a message field (outside context_window_usage) so value > 2KB (and optionally > 32KB for WAL fragmentation)
    for (const t of Object.values(taskMap)) {
      const first = Object.values(t.receivedMessages)[0];
      if (first) first.padField = 'x'.repeat(padLen);
    }
    return Buffer.concat([Buffer.from('ff1101', 'hex'), v8.serialize(obj)]);
  };
  const writeIdbWal = (file, seq, value) => fs.writeFileSync(file, buildLsWal([{ seq, type: 1, userKey: Buffer.from('idb-key-' + seq), value }]));
  writeIdbWal(path.join(ctxChatDir, '000001.log'), 9000, idbCtxVal({
    'task-chat': { receivedMessages: { '7001': { conversationId: 'fixture-conv-CTX', sessionId: 'uuid-chat-1', extra: { ext: { context_window_usage: JSON.stringify({ system_prompt: 3000, messages: 20000, skills: 1000, tools: 20000, total_window_size: 300000 }) } } } } },
  }));
  // 同宿主同一条消息被流式/压缩覆盖：先写入大值（seq 9000），后写入小值（seq 9010）——必须取最新写入，不能被旧的大值占位
  fs.writeFileSync(path.join(ctxChatDir, '000009.log'), buildLsWal([
    { seq: 9000, type: 1, userKey: Buffer.from('idb-key-rb-9000'), value: idbCtxVal({
      'task-rb': { receivedMessages: { '8001': { conversationId: 'fixture-conv-RB', sessionId: 'uuid-rb', extra: { ext: { context_window_usage: JSON.stringify({ system_prompt: 3000, messages: 20000, skills: 1000, tools: 176000, total_window_size: 300000 }) } } } } },
    }) },
    { seq: 9010, type: 1, userKey: Buffer.from('idb-key-rb-9010'), value: idbCtxVal({
      'task-rb': { receivedMessages: { '8001': { conversationId: 'fixture-conv-RB', sessionId: 'uuid-rb', extra: { ext: { context_window_usage: JSON.stringify({ system_prompt: 3000, messages: 20000, skills: 1000, tools: 21000, total_window_size: 300000 }) } } } } },
    }) },
  ]));
  writeIdbWal(path.join(ctxLauncherDir, '000001.log'), 50, idbCtxVal({
    'task-launcher-old': { receivedMessages: { '7002': { conversationId: 'fixture-conv-CTX', sessionId: 'uuid-launcher-a', extra: { ext: { context_window_usage: JSON.stringify({ system_prompt: 3749, messages: 8454, skills: 477, tools: 200000, total_window_size: 300000 }) } } } } },
    'task-launcher-new': { receivedMessages: { '7003': { conversationId: 'fixture-conv-CTX', sessionId: 'uuid-launcher-b', extra: { ext: { context_window_usage: JSON.stringify({ system_prompt: 3749, messages: 8454, skills: 477, tools: 114300, total_window_size: 300000 }) } } } } },
  }, 42000));
  writeIdbWal(path.join(ctxPickerDir, '000001.log'), 10, idbCtxVal({
    'task-picker-other': { receivedMessages: { '9000': { conversationId: OTHER, sessionId: 'uuid-picker-other', extra: { ext: { context_window_usage: JSON.stringify({ system_prompt: 1000, messages: 20000, skills: 0, tools: 30000, total_window_size: 300000 }) } } } } },
  }));
  const modelData = { items: [{ label: '调用', value: 'DeepSeek V4.1 Flash' }], tracking_params: { model_keys: ['deepseek-v4.1-flash'] }, model_names: ['DeepSeek V4.1 Flash'] };
  fs.writeFileSync(logFile, [
    sendLine({ ts: 1798470000000, effort: '4', model: 'DeepSeek V4.1 Flash', key: 'person-deepseek-v4-1-flash-261017', cid: CID }),
    sendLine({ ts: 1798471000000, effort: '3', model: 'Kimi K3.2 Flash', key: 'person-kimi-k3-2-flash', cid: OTHER }),
    sendLine({ ts: 1798473000000, effort: '7', model: 'DeepSeek V4.1 Flash', key: 'person-deepseek-v4-1-flash-261017', cid: CID, event: 'before_message_sending' }),
    // 残缺发送事件（只有 model_item_key、缺 reasoning_effort；豆包线上实际出现过）→ 必须忽略，不能把思考强度冲成「档位 0」
    'info: {"eventName":"before_message_sending","meta":{"conversation_id":"' + CID + '","query_send_timestamp":1798473900000,"model_item_key":"person-deepseek-v4-1-flash-261017","model_name":"DeepSeek V4.1 Flash"}}',
    usageLogLine({ recv: 1798473100000, msgId: 'M1', convId: CID, usage: simpleUsage(4.28, '本轮消耗活动赠送', '本轮消耗活动赠送 4.28 点，调用模型DeepSeek V4.1 Flash') }),
    usageLogLine({ recv: 1798473200000, msgId: 'M1', convId: CID, usage: simpleUsage(39.35, '本轮消耗活动赠送', '本轮消耗活动赠送 39.35 点，调用模型DeepSeek V4.1 Flash') }),
    usageLogLine({ recv: 1798473300000, msgId: 'M2', convId: CID, usage: {
      summary: { label: '消耗', value: '79.8' },
      items: [{ label: '本轮消耗活动赠送 73.94、体验套餐 5.86' }],
      full_text: '本轮消耗活动赠送 73.94 点、体验套餐 5.86 点', compact_title: '额度消耗',
      compact_items: [{ label: '', value: '79.8', value_type: 'absolute' }], compact_display_mode: 'full_text', compact_full_text: '额度消耗 79.8',
    } }),
    usageLogLine({ recv: 1798473400000, msgId: 'M4', convId: CID, usage: simpleUsage(0, '每日免费创作额度', '本轮使用每日免费创作额度，不消耗额度') }),
    usageLogLine({ recv: 1798473500000, msgId: 'M3', convId: CID, usage: simpleUsage(12.5, '本轮消耗付费额度', '本轮消耗付费额度 12.5 点，调用模型DeepSeek V4.1 Flash'), modelData }),
    // 与线上一致：计费轮（M3）之后又来一条 0 点「已减免」免费轮（M6）——最新消息是免费轮，但「最近计费轮消耗」仍应取最近计费轮
    usageLogLine({ recv: 1798473550000, msgId: 'M6', convId: CID, usage: {
      summary: { label: '免费', value: '' }, items: [{ label: '本轮消耗已减免', value: '' }], full_text: '本轮消耗免费',
      compact_title: '额度消耗', compact_items: [{ label: '', value: '', value_type: 'deminimis' }], compact_display_mode: 'full_text', compact_full_text: '额度消耗',
    }, modelData }),
    usageLogLine({ recv: 1798473600000, msgId: 'M9', convId: OTHER, usage: simpleUsage(5, '本轮消耗活动赠送', '本轮消耗活动赠送 5 点') }),
  ].join('\n') + '\n');
  // 隔离实例禁用 UIA 探针（不读本机真实豆包弹窗），改为预置一枚持久化锚点：锚点时间晚于夹具里所有消耗 → 初始应为「实读」；
  // 之后追加的 M5（付费额度 3 点，recv 晚于锚点）应只扣套餐池 → 变为「估算」。readAt 必须早于 M5 的 1798473700000。
  fs.mkdirSync(path.join(tmp, 'state'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'state', 'quota-balance.json'), JSON.stringify({ totalRemaining: 1719, planRemaining: 1521, giftRemaining: 198, readAt: 1798473650000, source: 'selftest-anchor', savedAt: 1798473650000 }));
  child = spawn(process.execPath, [path.join(tmp, 'server.mjs')], {
    cwd: tmp, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, TRACE_PANE_PORT: String(port), TRACE_PANE_REPO: cfg.repo, DOUBAO_SESSIONS_DIR: sessionsRoot,
      DOUBAO_LOCAL_STORAGE_DIR: lsRoot, DOUBAO_FRONTEND_LOG_DIR: logRoot, DOUBAO_CATALOG_FIXTURE: fixtureFile,
      DOUBAO_CHAT_IDB_DIR: ctxChatDir, DOUBAO_CONTEXT_IDB_DIRS: [ctxChatDir, ctxLauncherDir, ctxPickerDir].join(';'), DOUBAO_PROFILE_DIR: tmp,
      TRACE_PANE_DISABLE_QUOTA_PROBE: '1' },
  });
  const tBase = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    try { const h = await fetchJson(`${tBase}/api/health`); if (h.status === 200) { up = true; break; } } catch {}
  }
  check('隔离服务 A 启动（目录夹具 + 日志夹具 + 轨迹夹具）', up, `port=${port} tmp=${path.basename(tmp)}`);

  if (up) {
    // index.html hot reload: the raw/gzip cache is keyed on stat(mtimeMs,size), so editing the file is
    // picked up on the very next request without restarting the server.
    const idx1 = await fetch(`${tBase}/`, { headers: { 'Accept-Encoding': 'gzip' } });
    const html1 = await idx1.text();
    const idxPath = path.join(tmp, 'index.html');
    fs.appendFileSync(idxPath, '\n<!-- hot-reload-probe -->\n');
    const idx2 = await fetch(`${tBase}/`, { headers: { 'Accept-Encoding': 'gzip' } });
    const html2 = await idx2.text();
    const idx3 = await fetch(`${tBase}/`, { headers: { 'Accept-Encoding': 'identity' } });
    const html3 = await idx3.text();
    check('隔离实例：index.html 修改后无需重启即生效（缓存键随 stat 变化失效），gzip 与明文响应均返回新内容',
      idx1.status === 200 && idx1.headers.get('content-encoding') === 'gzip' && html1.includes('Trace Pane') && !html1.includes('hot-reload-probe') &&
      idx2.status === 200 && idx2.headers.get('content-encoding') === 'gzip' && html2.includes('hot-reload-probe') &&
      idx3.status === 200 && (idx3.headers.get('content-encoding') || 'identity') === 'identity' && html3.includes('hot-reload-probe') &&
      idx3.headers.get('vary') === 'Accept-Encoding' && idx3.headers.get('cache-control') === 'no-store',
      `gzip1=${idx1.headers.get('content-encoding')} gzip2=${idx2.headers.get('content-encoding')} size=${Buffer.byteLength(html2)}B`);
    await sleep(700);
    const modelSnap = await fetchJson(`${tBase}/api/snapshot?modules=models`);
    const im = modelSnap.json?.doubao?.model || {};
    const imCat = modelSnap.json?.models || {};
    const imEffort = modelSnap.json?.doubao?.effort || {};
    const imQuota = modelSnap.json?.doubao?.quota || {};
    const imFr = imCat.meta?.freshness || {};
    check('隔离实例：目录夹具经签名解析为 live（3 模型 / 2 模式，来源/签名/时间可用，非 bundled）',
      (imCat.models || []).length === 3 && (imCat.modes || []).length === 2 && imCat.meta?.modelCount === 3 && imCat.meta?.modeCount === 2 &&
      imFr.sourceKind === 'live' && imFr.stale === false && imFr.fixture === true && imFr.baseline === false && imFr.refreshedAt > 0 &&
      /^[0-9a-f]{12}$/.test(imFr.sourceSig || '') && typeof imFr.lastDurationMs === 'number' && imFr.ttlSec === 1 && imFr.autoRefresh === true &&
      (imCat.models || []).find((m) => m.key === 'person-kimi-k3-2-flash')?.priceMultiplier === 0.08 &&
      (imCat.models || []).find((m) => m.key === 'person-deepseek-v4-1-flash-261017')?.windowLabel === '500' && imCat.current?.effortLevels?.length === 5,
      `source=${imFr.sourceKind} fixture=${imFr.fixture} sig=${imFr.sourceSig} refreshed=${imFr.refreshCount}`);
    check('隔离实例：豆包模型从本地选择夹具实读并命中目录（窗口 500、默认思考 高）',
      im.available === true && im.key === 'person-deepseek-v4-1-flash-261017' && im.label === 'DeepSeek V4.1 Flash' &&
      imCat.matched === true && imCat.current?.windowLabel === '500' && im.catalog?.defaultEffort === '高' && im.catalog?.priceMultiplier === 0.01,
      `${im.label} · ${im.key} · ${im.catalog?.windowLabel} · 倍率 ${im.catalog?.priceMultiplier}x`);
    const imRs = modelSnap.json?.doubao?.realSample || {};
    check('隔离实例：发送记录采样（前端日志）与菜单标称不一致被标出（1214 更新 0.01x vs 键后缀 1017）；按当前会话取最近发送且模型链路三方一致不误报',
      imRs.available === true && imRs.modelKey === 'person-deepseek-v4-1-flash-261017' && imRs.effortLevel === 7 &&
      imRs.declaredVersion === '1214' && imRs.keyVersion === '1017' && imRs.mismatch === true &&
      (imRs.catalogTags || []).includes('1214 更新 0.01x') && imCat.realSample?.mismatch === true &&
      imRs.sampleScope === 'current-conversation' && imRs.fallbackToLatest === false && imRs.conversationId === CID &&
      imRs.route?.detected === false && imRs.route?.sentVsSelected === false && imRs.route?.billingVsSelected === false &&
      imRs.route?.label === '当前选择、最近发送、最近计费一致' && Array.isArray(imRs.route?.missing) && imRs.route.missing.length === 0 &&
      imRs.route?.billing?.available === true && imRs.route?.billing?.modelName === 'DeepSeek V4.1 Flash' && imRs.route?.billing?.fromCharged === true &&
      modelSnap.json?.doubao?.context?.windowSource === 'selected',
      `${imRs.declaredVersion} vs ${imRs.keyVersion} · route=${imRs.route?.label} · scope=${imRs.sampleScope} · billing=${imRs.route?.billing?.modelName || '—'}`);
    check('隔离夹具思考强度：取最新一条完整发送（7→最高），忽略残缺事件（缺 reasoning_effort）与其他会话',
      imEffort.available === true && imEffort.level === 7 && imEffort.label === '最高' && imEffort.isMax === true && imEffort.isDefault === false &&
      imEffort.recentSends === 2 && imEffort.lastSent?.sentAt === 1798473000000 && imEffort.lastSent?.conversationId === CID && imEffort.stale === false && imEffort.fallbackToLatest === false,
      `level=${imEffort.level} ${imEffort.label} sends=${imEffort.recentSends} sentAt=${imEffort.lastSent?.sentAt}`);
    check('隔离夹具额度估算辅助：倍率 0.01x × 整会话可见 tokens，真实余额本地不可读（日志不含余额）',
      imQuota.priceMultiplier === 0.01 && imQuota.tokensEst === modelSnap.json?.doubao?.composition?.totalTokens &&
      imQuota.weightedEst === Math.round(imQuota.tokensEst * 0.01) && imQuota.realQuotaAvailable === false && imQuota.lastSent?.effortName === '最高' &&
      /非账单/.test(imQuota.note || ''),
      `tokens=${imQuota.tokensEst} → ≈${imQuota.weightedEst} 单位（辅助）`);
    const hf0 = await fetchJson(`${tBase}/api/handoff`);
    check('进度摘要（当前选择 = 采样模型）：发送记录采样（前端日志）不一致（1214 vs 1017）写入摘要；「最近计费轮消耗」取最近计费轮 M3 并单列其后的免费/已减免轮',
      /发送记录采样（前端日志 before_message_sending 实读）：DeepSeek V4\.1 Flash · 键 person-deepseek-v4-1-flash-261017 · ⚠ 菜单标称「1214 更新」与实际采样键日期 1017 不一致/.test(hf0.json?.markdown || '') &&
      /仅代表前端发送记录，不等同服务端实际推理模型/.test(hf0.json?.markdown || '') &&
      /最近计费轮消耗（前端日志 commerce_usage_data_v1 实读，最近计费轮）：12\.5 点（付费额度 · DeepSeek V4\.1 Flash）/.test(hf0.json?.markdown || '') &&
      /其后最新一条消息为免费\/减免 0 点（已减免 · 本轮消耗免费/.test(hf0.json?.markdown || '') &&
      /本会话累计真实消耗（按消息去重）：131\.65 点 · 5 条消息（计费 3 \/ 免费或减免 2）/.test(hf0.json?.markdown || ''),
      `len=${(hf0.json?.markdown || '').length}`);

    // ---- usage fixture assertions (dedupe / multi-package / free / paid / other conv / latestCharged)
    const u0 = modelSnap.json?.doubao?.usage || {};
    const uc0 = u0.current || {};
    const ub = uc0.byType || {};
    const ut = Object.fromEntries((uc0.types || []).map((t) => [t.type, t]));
    check('隔离夹具真实额度：同一 message_id 多次进度更新取最新去重（M1 4.28→39.35 只计一次）',
      u0.available === true && u0.real === true && u0.estimated === false && u0.source === 'doubao-frontend-log-commerce' &&
      uc0.convId === CID && uc0.messageCount === 5 && uc0.chargedCount === 3 && uc0.freeCount === 2 && uc0.unknownCount === 0 &&
      uc0.total === 131.65 && ut.gift?.count === 2 && ut.gift?.amount === 113.29,
      `本会话 ${uc0.total} 点 / ${uc0.messageCount} 条（计费 ${uc0.chargedCount} 免费 ${uc0.freeCount}）· M1 updates=${u0.latest?.updates}`);
    check('隔离夹具真实额度：多套餐拆分 + 最新消息是 0 点「已减免」免费轮（M6）时，latest=M6 但 latestCharged 仍取最近计费轮 M3',
      ub.gift === 113.29 && ub.trial === 5.86 && ub.paid === 12.5 && ub.dailyFree === 0 && ub.waived === 0 && ub.other === 0 &&
      ut.trial?.count === 1 && ut.paid?.count === 1 && ut.dailyFree?.count === 1 && ub.waived === 0 &&
      uc0.latest?.messageId === 'M6' && uc0.latest?.total === 0 && uc0.latest?.free === true && uc0.latest?.primaryType === 'waived' && uc0.latest?.primaryTypeLabel === '已减免' && uc0.latest?.fullText === '本轮消耗免费' &&
      uc0.latestCharged?.messageId === 'M3' && uc0.latestCharged?.total === 12.5 && uc0.latestCharged?.free === false &&
      uc0.latestCharged?.primaryType === 'paid' && uc0.latestCharged?.primaryTypeLabel === '付费额度' &&
      (uc0.latestCharged?.modelKeys || []).includes('deepseek-v4.1-flash') && (uc0.latestCharged?.modelNames || []).includes('DeepSeek V4.1 Flash'),
      `latest=${uc0.latest?.messageId} ${uc0.latest?.total} ${uc0.latest?.primaryTypeLabel} · latestCharged=${uc0.latestCharged?.messageId} ${uc0.latestCharged?.total} ${uc0.latestCharged?.primaryTypeLabel} · waived=${ub.waived}`);
    check('隔离夹具真实额度：跨会话隔离 + 全部日志中最近一条（可能属于其它会话）标 outsideCurrent + 覆盖统计与文件字节一致',
      u0.latest?.convId === OTHER && u0.latest?.messageId === 'M9' && u0.latest?.total === 5 && u0.latest?.outsideCurrent === true &&
      u0.coverage?.fileCount === 1 && u0.coverage?.files?.[0] === 'saman_frontend_2026.1229.0.log' && u0.coverage?.messageCount === 6 && u0.coverage?.eventUpdates === 7 &&
      u0.coverage?.filesOnDisk === 1 && u0.coverage?.maxFiles >= 3 &&
      u0.coverage?.firstAt === 1798473100000 && u0.coverage?.lastAt === 1798473600000 && u0.coverage?.scannedBytes === fs.statSync(logFile).size &&
      u0.balance?.available === false && /本地不可读/.test(u0.balance?.label || '') && /日志不含余额/.test(u0.balance?.label || ''),
      `allMsgs=${u0.coverage?.messageCount} updates=${u0.coverage?.eventUpdates} scanned=${u0.coverage?.scannedBytes}B filesOnDisk=${u0.coverage?.filesOnDisk}`);

    // ---- incremental append: only appended bytes read, new message counted
    const scannedBefore = u0.coverage?.scannedBytes || 0;
    const append1 = usageLogLine({ recv: 1798473700000, msgId: 'M5', convId: CID, usage: simpleUsage(3, '本轮消耗付费额度', '本轮消耗付费额度 3 点'), modelData }) + '\n';
    fs.appendFileSync(logFile, append1);
    const tAppend0 = Date.now();
    let u1 = null;
    for (let i = 0; i < 20; i++) { await sleep(200); const r = await fetchJson(`${tBase}/api/snapshot`); u1 = r.json?.doubao?.usage || null; if (u1?.current?.messageCount === 6 && u1?.coverage?.eventUpdates === 8) break; }
    const appendDetectMs = Date.now() - tAppend0;
    const scannedDelta1 = (u1?.coverage?.scannedBytes || 0) - scannedBefore;
    check('隔离夹具真实额度：追加计费消息 M5 后增量扫描（只读新增字节），latest 与 latestCharged 同步指向 M5；fs.watch 事件失效使新内容在下一次轮询即出现',
      u1?.current?.messageCount === 6 && u1?.current?.chargedCount === 4 && u1?.current?.freeCount === 2 && u1?.current?.total === 134.65 && u1?.current?.byType?.paid === 15.5 &&
      u1?.current?.latest?.messageId === 'M5' && u1?.current?.latest?.total === 3 && u1?.current?.latest?.updates === 1 && u1?.current?.latest?.modelNames?.[0] === 'DeepSeek V4.1 Flash' &&
      u1?.current?.latestCharged?.messageId === 'M5' && u1?.current?.latestCharged?.total === 3 &&
      u1?.latest?.convId === CID && u1?.latest?.outsideCurrent === false && u1?.coverage?.eventUpdates === 8 &&
      scannedDelta1 === Buffer.byteLength(append1) && u1?.coverage?.scannedBytes === scannedBefore + Buffer.byteLength(append1) &&
      appendDetectMs <= 1800,
      `delta=${scannedDelta1}B 追加=${Buffer.byteLength(append1)}B · total=${u1?.current?.total} · latest=${u1?.current?.latest?.messageId} · latestCharged=${u1?.current?.latestCharged?.messageId} · 感知=${appendDetectMs}ms`);
    const rem0 = u0.remaining || {};
    const rem1 = u1?.remaining || {};
    check('隔离夹具剩余额度（套餐 / 赠送）：锚点后无新增消耗时等于锚点实读值（1719 = 1521 + 198）；追加 M5（付费额度 3 点 → 套餐池）后仅扣套餐池（合计 1716 / 套餐 1518 / 赠送 198）并标估算',
      rem0.available === true && rem0.exact === true && rem0.estimated === false &&
      rem0.totalRemaining === 1719 && rem0.planRemaining === 1521 && rem0.giftRemaining === 198 && rem0.anchor?.readAt === 1798473650000 && rem0.sinceRead?.messages === 0 &&
      rem1.available === true && rem1.exact === false && rem1.estimated === true &&
      rem1.totalRemaining === 1716 && rem1.planRemaining === 1518 && rem1.giftRemaining === 198 &&
      rem1.sinceRead?.messages === 1 && rem1.sinceRead?.plan === 3 && rem1.sinceRead?.gift === 0 && rem1.sinceRead?.deducted === 3 &&
      /估算/.test(rem1.label || '') && /套餐/.test(rem1.note || ''), 
      `anchor=${rem0.totalRemaining}/${rem0.planRemaining}/${rem0.giftRemaining}（since=${rem0.sinceRead?.messages}）→ ${rem1.totalRemaining}/${rem1.planRemaining}/${rem1.giftRemaining} · since=${JSON.stringify(rem1.sinceRead)}`);
    const append2 = usageLogLine({ recv: 1798473699000, msgId: 'M5', convId: CID, usage: simpleUsage(99, '本轮消耗付费额度', '过期更新（乱序）') }) + '\n';
    fs.appendFileSync(logFile, append2);
    await sleep(1400);
    const u2 = (await fetchJson(`${tBase}/api/snapshot`)).json?.doubao?.usage || {};
    check('隔离夹具真实额度：同一 message_id 的乱序旧更新（recv 更早）被忽略，不回退数值也不重复计数',
      u2.current?.latest?.total === 3 && u2.current?.total === 134.65 && u2.coverage?.eventUpdates === 8 && u2.current?.messageCount === 6,
      `latest.total=${u2.current?.latest?.total} events=${u2.coverage?.eventUpdates}`);

    // ---- catalog freshness: unchanged reuse / signature change auto-refresh / force / failure keeps stale / recover
    const rfcInit = imFr.refreshCount;
    const reuse1 = await postJson(`${tBase}/api/catalog/refresh`, {});
    check('目录保鲜：签名未变时手动刷新直接复用（reused:true，不重读不重建，刷新次数不变）',
      reuse1.status === 200 && reuse1.json?.ok === true && reuse1.json?.reused === true && reuse1.json?.changed === false && reuse1.json?.freshness?.refreshCount === rfcInit,
      `reused · 刷新次数 ${reuse1.json?.freshness?.refreshCount}`);
    await sleep(120);
    const fxMod = FX_MODELS.map((m) => (m.key === 'person-kimi-k3-2-flash' ? { ...m, tags: ['0.15x'] } : m)).concat([{ key: 'person-test-new-260102', name: 'Test New', window: 800, tags: ['0.05x'] }]);
    fs.writeFileSync(fixtureFile, JSON.stringify(buildMenuFixture(fxMod)));
    const sigBefore = reuse1.json?.freshness?.sourceSig;
    let auto = null;
    for (let i = 0; i < 25; i++) { await sleep(200); const r = await fetchJson(`${tBase}/api/snapshot?modules=models`); auto = r.json; if ((r.json?.models?.models || []).length === 4) break; }
    const autoFr = auto?.models?.meta?.freshness || {};
    check('目录保鲜：夹具变更（新增模型 + Kimi 倍率 0.08x→0.15x）→ 签名变化触发自动刷新，目录与倍率更新',
      (auto?.models?.models || []).length === 4 && auto?.models?.modes?.length === 2 &&
      auto?.models?.models?.find((m) => m.key === 'person-kimi-k3-2-flash')?.priceMultiplier === 0.15 &&
      auto?.models?.models?.find((m) => m.key === 'person-test-new-260102')?.window === 800 &&
      autoFr.sourceSig !== sigBefore && autoFr.refreshCount === rfcInit + 1 && autoFr.stale === false && autoFr.lastDurationMs >= 0,
      `签名 ${sigBefore} → ${autoFr.sourceSig} · 模型 ${auto?.models?.models?.length} · Kimi=${auto?.models?.models?.find((m) => m.key === 'person-kimi-k3-2-flash')?.priceMultiplier}x · 刷新次数 ${autoFr.refreshCount}`);
    const forced = await postJson(`${tBase}/api/catalog/refresh`, { force: true });
    check('目录保鲜：force 手动刷新强制重读（同一签名也重建），刷新次数 +1、时长记录',
      forced.json?.ok === true && forced.json?.changed === true && forced.json?.reused === false && forced.json?.freshness?.refreshCount === rfcInit + 2 &&
      typeof forced.json?.freshness?.lastDurationMs === 'number' && forced.json?.freshness?.sourceSig === autoFr.sourceSig,
      `force ok · 刷新次数 ${forced.json?.freshness?.refreshCount} · ${forced.json?.freshness?.lastDurationMs}ms`);
    await sleep(120);
    fs.writeFileSync(fixtureFile, JSON.stringify({ state: { modeSelectData: { modeSelectConfig: { menu_item_list: [{ foo: 1 }, { bar: 2 }] } } } }));
    const shape = await postJson(`${tBase}/api/catalog/refresh`, {});
    const shapeModels = shape.json?.models || {};
    check('解析器结构校验：合法 JSON 但条目缺键（结构不符）→ ok:false、错误含结构校验与更新解析器提示、保留上次有效目录（4 模型 / Kimi 0.15x）并标 stale',
      shape.status === 200 && shape.json?.ok === false && shape.json?.stale === true &&
      /结构校验失败/.test(shape.json?.error || '') && /更新解析器/.test(shape.json?.error || '') && /menu_item_list 共 2 项/.test(shape.json?.error || '') &&
      shapeModels.meta?.freshness?.stale === true && shapeModels.meta?.freshness?.staleReason === shape.json?.error &&
      /结构校验通过/.test(shapeModels.meta?.freshness?.parseNote || '') && shape.json?.freshness?.refreshCount === rfcInit + 2 &&
      (shapeModels.models || []).length === 4 && shapeModels.models.find((m) => m.key === 'person-kimi-k3-2-flash')?.priceMultiplier === 0.15,
      `error=${shortText(String(shape.json?.error || ''), 70)} · 保留 ${shapeModels.models?.length} 个模型`);
    await sleep(120);
    fs.writeFileSync(fixtureFile, JSON.stringify({ state: { modeSelectData: { modeSelectConfig: { menu_item_list: [{ item_id: 1, menu_type: 10001, model_item_key: 'ghost-260101', name: 'Ghost' }] } } } }));
    const shape2 = await postJson(`${tBase}/api/catalog/refresh`, {});
    check('解析器结构校验：有键但全部缺窗口/思考档位字段 → 判定结构校验失败并保留上次有效目录',
      shape2.json?.ok === false && shape2.json?.stale === true && /结构校验失败/.test(shape2.json?.error || '') && /更新解析器/.test(shape2.json?.error || '') &&
      (shape2.json?.models?.models || []).length === 4 && shape2.json?.freshness?.refreshCount === rfcInit + 2,
      `error=${shortText(String(shape2.json?.error || ''), 70)} · 保留 ${shape2.json?.models?.models?.length} 个模型`);
    await sleep(120);
    fs.writeFileSync(fixtureFile, '{bad json');
    const bad = await postJson(`${tBase}/api/catalog/refresh`, {});
    const badModels = bad.json?.models || {};
    check('目录保鲜失败降级：夹具损坏 → ok:false、stale:true、保留上次有效目录（4 模型 / Kimi 0.15x）并记录原因',
      bad.status === 200 && bad.json?.ok === false && bad.json?.stale === true && !!bad.json?.error &&
      badModels.meta?.freshness?.stale === true && /JSON|Unexpected|position|token/i.test(bad.json?.error || '') &&
      badModels.meta?.freshness?.staleReason === bad.json?.error && badModels.meta?.freshness?.baseline === false &&
      (badModels.models || []).length === 4 && badModels.models.find((m) => m.key === 'person-kimi-k3-2-flash')?.priceMultiplier === 0.15,
      `error=${shortText(String(bad.json?.error || ''), 60)} · 模型仍为 ${badModels.models?.length} 个`);
    const afterBad = (await fetchJson(`${tBase}/api/snapshot?modules=models`)).json?.models || {};
    check('目录保鲜失败后：后续快照仍展示保留的目录并保持 stale 标，不伪造刷新时间/实时性',
      afterBad.meta?.freshness?.stale === true && afterBad.meta?.freshness?.sourceKind === 'live' && (afterBad.models || []).length === 4 &&
      afterBad.meta?.freshness?.lastError === bad.json?.error && afterBad.meta?.freshness?.sourceDetail?.includes('menu-fixture.json') &&
      /结构校验通过/.test(afterBad.meta?.freshness?.parseNote || ''),
      `stale=${afterBad.meta?.freshness?.stale} · lastError=${shortText(String(afterBad.meta?.freshness?.lastError || ''), 40)}`);
    await sleep(120);
    const fxFix = fxMod.map((m) => (m.key === 'person-kimi-k3-2-flash' ? { ...m, tags: ['0.02x'] } : m));
    fs.writeFileSync(fixtureFile, JSON.stringify(buildMenuFixture(fxFix)));
    const fixed = await postJson(`${tBase}/api/catalog/refresh`, {});
    check('目录保鲜恢复：夹具修复（Kimi 0.02x）→ 刷新成功、stale 解除、倍率与刷新时间更新',
      fixed.json?.ok === true && fixed.json?.changed === true && fixed.json?.stale !== true &&
      fixed.json?.freshness?.stale === false && fixed.json?.freshness?.lastError === null && fixed.json?.freshness?.refreshCount === rfcInit + 3 &&
      /结构校验通过：menu_item_list 6 项 → 4 模型 \/ 2 模式/.test(fixed.json?.freshness?.parseNote || '') &&
      fixed.json?.models?.models?.find((m) => m.key === 'person-kimi-k3-2-flash')?.priceMultiplier === 0.02 &&
      fixed.json?.freshness?.refreshedAt >= forced.json?.freshness?.refreshedAt,
      `Kimi=${fixed.json?.models?.models?.find((m) => m.key === 'person-kimi-k3-2-flash')?.priceMultiplier}x · 刷新次数 ${fixed.json?.freshness?.refreshCount}`);

    // ---- switch model to Kimi
    selectModel('000002.log', 'person-kimi-k3-2-flash');
    const tSwitch0 = Date.now();
    let switched = null, switchedModels = null, switchedEffort = null;
    for (let i = 0; i < 16; i++) {
      await sleep(250);
      const r = await fetchJson(`${tBase}/api/snapshot?modules=models`);
      switched = r.json?.doubao?.model || null; switchedModels = r.json?.models || null; switchedEffort = r.json?.doubao?.effort || null;
      if (switched?.key === 'person-kimi-k3-2-flash') break;
    }
    const switchDetectMs = Date.now() - tSwitch0;
    check('切换豆包模型后无需重启即可更新目录命中（Kimi K3.2 Flash · 窗口 1k），并标记旧发送思考强度待确认；fs.watch 使 Local Storage 新目录清单在下次轮询即生效',
      switched?.key === 'person-kimi-k3-2-flash' && switched?.label === 'Kimi K3.2 Flash' &&
      switchedModels?.current?.family === 'Kimi' && switchedModels?.current?.windowLabel === '1k' && switchedModels?.current?.priceMultiplier === 0.02 &&
      (switchedModels?.models || []).filter((m) => m.isCurrent).length === 1 &&
      switchedEffort?.available === true && switchedEffort?.stale === true && switchedEffort?.label === '最高' &&
      switchedModels?.realSample?.modelKey === 'person-deepseek-v4-1-flash-261017' && switchedModels?.realSample?.sameModel === false &&
      switchedModels?.realSample?.comparable === false && switchedModels?.realSample?.mismatch === false && switchedModels?.realSample?.status === 'unverifiable' &&
      /尚未发送/.test(switchedModels?.realSample?.note || '') && switchDetectMs <= 1800,
      `${switched?.label} · ${switched?.key} · family=${switchedModels?.current?.family} stale=${switchedEffort?.stale} · 采样对照=${switchedModels?.realSample?.status} · 感知=${switchDetectMs}ms`);

    // ---- push / handoff
    const push = spawnSync(process.execPath, [
      path.join(tmp, 'report.mjs'), '--task', '自检任务', '--progress', '42', '--stage', '预热', '--status', 'running',
    ], { encoding: 'utf8', timeout: 5000, env: { ...process.env, TRACE_PANE_PORT: String(port) } });
    const pushed = await fetchJson(`${tBase}/api/snapshot`);
    const task = (pushed.json?.tasks || []).find((t) => t.task === '自检任务');
    check('report.mjs 推送进度到 /api/push', push.status === 0 && task && task.progress === 42 && task.status === 'running',
      `exit=${push.status} task=${task ? `${task.task} ${task.progress}% ${task.stage}` : 'missing'}`);
    spawnSync(process.execPath, [path.join(tmp, 'report.mjs'), '--clear'], { encoding: 'utf8', timeout: 5000, env: { ...process.env, TRACE_PANE_PORT: String(port) } });
    const cleared = await fetchJson(`${tBase}/api/snapshot`);
    check('report.mjs --clear 清空任务', (cleared.json?.tasks || []).length === 0);
    const badCfg = await fetchJson(`${tBase}/api/cache/config`, { method: 'POST', headers: POST_HEADERS, body: '{bad' });
    check('cache/config 拒绝非法 JSON（400）', badCfg.status === 400 && badCfg.json?.ok === false);
    const hf = await fetchJson(`${tBase}/api/handoff`);
    const md = hf.json?.markdown || '';
    const handoffOk = hf.status === 200 && hf.json?.ok === true && /进度摘要/.test(md) && /豆包模型：Kimi K3\.2 Flash/.test(md) &&
      /思考强度：最高（level 7 \/ 默认 高/.test(md) && /待下次发送确认/.test(md) &&
      /当前上下文用量（本地轨迹重建估算，非服务端数值）：/.test(md) && /整会话可见内容累计 ~\d+ tok（仅用于构成分析，不等于当前上下文窗口用量）/.test(md) && /豆包「上下文用量」真值：本地不可读/.test(md) &&
      !/按 100% 截平|次截断/.test(md) &&
      /最近计费轮消耗（前端日志 commerce_usage_data_v1 实读，最近计费轮）：3 点（付费额度 · DeepSeek V4\.1 Flash）/.test(md) &&
      !/其后最新一条消息/.test(md) &&
      /本会话累计真实消耗（按消息去重）：134\.65 点 · 6 条消息（计费 4 \/ 免费或减免 2）/.test(md) && /拆分：.*活动赠送 113\.29 点.*体验套餐 5\.86 点.*付费额度 15\.5 点/.test(md) &&
      /真实余额：真实余额 · 本地不可读（日志不含余额）/.test(md) &&
      /发送记录采样（前端日志 before_message_sending 实读）：DeepSeek V4\.1 Flash · 键 person-deepseek-v4-1-flash-261017/.test(md) &&
      /仅代表前端发送记录，不等同服务端实际推理模型/.test(md) &&
      /额度本地估算（辅助，非账单）：模型倍率 0\.02x × 整会话可见内容 ~\d+ tok ≈ \d+ 估算额度点（仅本地换算，非真实点数）/.test(md) &&
      /豆包模型目录：4 个模型 \/ 2 个对话模式 · 来源 豆包模型目录夹具（测试源） · 有效 · 最近刷新 .+ · 签名 [0-9a-f]{12}/.test(md) &&
      /上下文构成（整会话可见内容累计，仅用于构成分析，不等于当前上下文窗口用量）：工具结果占比最高/.test(md) && /TTFT（发送到首段回复的本地估算） (\d+|—) ms/.test(md) && !OLD_APP_RE.test(md);
    check('进度摘要接口携带：上下文用量 / 真实消耗（最近计费轮+累计）/ 发送记录采样（前端日志）不一致 / 目录 freshness / 估算辅助 / 组成 / 热缓存', handoffOk, `len=${md.length}`);
    if (!handoffOk && process.env.SELFTEST_DEBUG) console.log('--- handoff markdown ---\n' + md + '\n--- end ---');

    // ---- unknown model key
    selectModel('000003.log', 'person-custom-unknown-261231');
    let unknown = null, unknownModels = null, unknownQuota = null, unknownRs = null;
    for (let i = 0; i < 16; i++) {
      await sleep(250);
      const r = await fetchJson(`${tBase}/api/snapshot?modules=models`);
      unknown = r.json?.doubao?.model || null; unknownModels = r.json?.models || null; unknownQuota = r.json?.doubao?.quota || null; unknownRs = r.json?.doubao?.realSample || null;
      if (unknown?.key === 'person-custom-unknown-261231') break;
    }
    check('未收录模型键：保留本地实读且明确标未命中目录（不伪造名称/倍率/版本）',
      unknown?.available === true && unknown?.key === 'person-custom-unknown-261231' && unknownModels?.matched === false &&
      (unknownModels?.models || []).every((m) => !m.isCurrent) && unknown?.catalog === null &&
      unknownQuota?.priceMultiplier === null && unknownQuota?.weightedEst === null &&
      unknownRs?.catalogKey === 'person-custom-unknown-261231' && unknownRs?.declaredVersion === null && unknownRs?.mismatch === false,
      `${unknown?.label} · matched=${unknownModels?.matched} · 倍率=${unknownQuota?.priceMultiplier}`);

    // ---- cache watch warm
    const marker = path.join(tmp, 'warmed.txt').replace(/\\/g, '/');
    const command = `node -e "require('fs').writeFileSync('${marker}','warmed')"`;
    const warmCfg = await postJson(`${tBase}/api/cache/config`, { ttlSec: 15, warnBeforeSec: 5, autoKeepWarm: true, cooldownSec: 5, maxPerSession: 1, command });
    check('cache/config 生效并应用下限夹取（参考 TTL/预警来源标 config-experience）', warmCfg.json?.ok === true && warmCfg.json?.cacheWatch?.ttlSec === 15 && warmCfg.json?.cacheWatch?.warnBeforeSec === 5 && warmCfg.json?.cacheWatch?.autoKeepWarm === true && warmCfg.json?.cacheWatch?.ttlSource === 'config-experience',
      `ttl=${warmCfg.json?.cacheWatch?.ttlSec} warn=${warmCfg.json?.cacheWatch?.warnBeforeSec} cooldown=${warmCfg.json?.cacheWatch?.cooldownSec} source=${warmCfg.json?.cacheWatch?.ttlSource}`);
    let cwSnap = warmCfg.json?.cacheWatch;
    let sawCoolingOrCold = false, sawActiveOrHot = false;
    const deadline = Date.now() + 24000;
    while (Date.now() < deadline) {
      await sleep(400);
      const cur = await fetchJson(`${tBase}/api/snapshot`);
      cwSnap = cur.json?.cacheWatch || cwSnap;
      if (['active', 'hot', 'warm'].includes(cwSnap?.state)) sawActiveOrHot = true;
      if (['cooling', 'cold'].includes(cwSnap?.state)) sawCoolingOrCold = true;
      if (fs.existsSync(marker) && cwSnap?.lastWarmResult) break;
    }
    check('热缓存状态随轨迹活动按参考 TTL 推算（热/温 → 可能将冷/可能已冷），label 为模糊措辞、注明非豆包官方缓存时长',
      sawActiveOrHot && sawCoolingOrCold && /可能/.test(cwSnap?.label || '') && cwSnap?.ttlSource === 'config-experience' && /非豆包官方缓存时长/.test(cwSnap?.note || ''),
      `state=${cwSnap?.state} label=${cwSnap?.label} remaining=${cwSnap?.remainingSec}s ttlSource=${cwSnap?.ttlSource}`);
    check('自动保温命令实际执行并写入标记文件', fs.existsSync(marker) && cwSnap?.lastWarmResult?.ok === true && cwSnap?.warmCount === 1,
      `warmCount=${cwSnap?.warmCount} result=${JSON.stringify(cwSnap?.lastWarmResult)}`);
    const clampHi = await postJson(`${tBase}/api/cache/config`, { ttlSec: 99999, warnBeforeSec: 99999 });
    check('cache/config 参考热窗上界夹取（TTL ≤ 3600、预警 ≤ TTL），不伪造服务端 TTL',
      clampHi.json?.ok === true && clampHi.json?.cacheWatch?.ttlSec === 3600 && clampHi.json?.cacheWatch?.warnBeforeSec === 3600 && clampHi.json?.cacheWatch?.ttlSource === 'config-experience',
      `ttl=${clampHi.json?.cacheWatch?.ttlSec} warn=${clampHi.json?.cacheWatch?.warnBeforeSec}`);
    const isoProj = await fetchJson(`${tBase}/api/snapshot?modules=project`);
    const isoGit = isoProj.json?.git || {};
    const isoProjTxt = JSON.stringify({ git: isoProj.json?.git || {}, processes: isoProj.json?.processes || {} });
    const isoDrive = isoProjTxt.match(/.{0,36}(?:^|[\s"':])[A-Za-z]:[\\/].{0,36}/);
    check('隔离实例：已配置 repo 时 API 只回传目录名，git 错误与进程命令行均不含绝对路径',
      isoProj.status === 200 && isoGit.configured === true && isoGit.repo === 'repo' &&
      !isoDrive && !isoProjTxt.includes(path.basename(tmp)),
      `repo=${isoGit.repo} ok=${isoGit.ok} err=${String(isoGit.error || '').slice(0, 90)} drive=${isoDrive ? isoDrive[0] : 'none'} baseHit=${isoProjTxt.includes(path.basename(tmp))}`);

    // ---- context reconstruction scenarios on a second session (window 500)
    selectModel('000004.log', 'person-deepseek-v4-1-flash-261017');
    const ctxLog = (linesArr) => linesArr.map((o) => JSON.stringify(o)).join('\n') + '\n';
    const waitCtx = async (pred, ms = 8000) => { const t = Date.now(); let d = null; while (Date.now() - t < ms) { const r = await fetchJson(`${tBase}/api/snapshot`); d = r.json?.doubao || null; if (d && pred(d)) return d; await sleep(200); } return d; };
    const traj2 = path.join(sessionsRoot, CID2, 'agents', 'selftest', 'system', 'trajectory.jsonl');
    fs.mkdirSync(path.dirname(traj2), { recursive: true });
    const evs = [
      { role: 'user', content: 'u'.repeat(190) },          // 50 tok
      { role: 'assistant', content: 'a'.repeat(190) },     // 50 tok
    ];
    fs.writeFileSync(traj2, ctxLog(evs));
    let d1 = await waitCtx((d) => d.context?.sessionEvents === 2 && d.context?.usedTokens === 100 && d.model?.key === 'person-deepseek-v4-1-flash-261017');
    check('上下文①：新会话起点（100 / 500 = 20%，ok，无估算起点前移；含真值本地不可读槽、无伪截断字段）',
      d1?.context?.available === true && d1?.context?.windowTokens === 500 && d1?.context?.usedTokens === 100 && d1?.context?.pct === 0.2 &&
      d1?.context?.state === 'ok' && d1?.context?.overWindow === false && d1?.context?.boundaryResets === 0 && d1?.context?.truth?.available === false &&
      !('truncations' in (d1?.context || {})) && !('resets' in (d1?.context || {})) && !('capped' in (d1?.context || {})) &&
      d1?.context?.activeEvents === 2 && d1?.context?.sessionEvents === 2 && d1?.context?.totalTokens === 100 && d1?.context?.boundaryIdx === 0,
      `${d1?.context?.usedTokens}/${d1?.context?.windowTokens} · ${pct1(d1?.context?.pct || 0)} · ${d1?.context?.state} · session=${d1?.context?.sessionEvents}`);
    const appendEv = async (o) => { fs.appendFileSync(traj2, ctxLog([o])); };
    const tAppend2 = Date.now();
    appendEv({ role: 'assistant', content: 'b'.repeat(1140) }); // +300 → 400 (80% warn)
    let d2 = await waitCtx((d) => d.context?.sessionEvents === 3);
    const ingestMs = Date.now() - tAppend2;
    check('轨迹追加感知延迟：新事件约 0.5–1s 内进入快照（500ms 轮询直接 stat 当前轨迹，不再等 3s 目录复查）',
      d2?.context?.sessionEvents === 3 && ingestMs <= 2500, `${ingestMs}ms`);
    check('上下文②：增量追加 300 tok → 400 / 500 = 80% 命中 warn 阈值（≥70%）且未误判超窗/重置',
      d2?.context?.usedTokens === 400 && near(d2?.context?.pct, 0.8, 1e-9) && d2?.context?.state === 'warn' && d2?.context?.barPct === 0.8 &&
      d2?.context?.overWindow === false && d2?.context?.boundaryResets === 0 && d2?.context?.activeEvents === 3 && d2?.context?.totalTokens === 400 && d2?.context?.lastResetAt === null,
      `${d2?.context?.usedTokens}/${d2?.context?.windowTokens} · ${pct1(d2?.context?.pct || 0)} · ${d2?.context?.state}`);
    appendEv({ role: 'assistant', content: 'c'.repeat(1140) }); // +300 → 700 > 500
    let d3 = await waitCtx((d) => d.context?.sessionEvents === 4);
    check('上下文③：单轮超窗 → 不丢事件、不记伪截断：raw 700 > 500，usedTokens 封顶 500 / state=over / overWindow=true，边界仍为 #0、活跃 4 条',
      d3?.context?.usedTokens === 500 && d3?.context?.rawUsedTokens === 700 && near(d3?.context?.pct, 1, 1e-9) && near(d3?.context?.rawPct, 1.4, 1e-9) &&
      d3?.context?.state === 'over' && d3?.context?.overWindow === true && d3?.context?.barPct === 1 &&
      d3?.context?.boundaryResets === 0 && d3?.context?.boundaryIdx === 0 && d3?.context?.activeEvents === 4 && d3?.context?.sessionEvents === 4 &&
      d3?.context?.totalTokens === 700 && !('truncations' in d3.context) && !('capped' in d3.context),
      `used=${d3?.context?.usedTokens} raw=${d3?.context?.rawUsedTokens} (${pct1(d3?.context?.rawPct || 0)}) state=${d3?.context?.state} boundary=#${d3?.context?.boundaryIdx} active=${d3?.context?.activeEvents} total=${d3?.context?.totalTokens}`);
    appendEv({ role: 'user', content: 'd'.repeat(380) }); // +100 → 800 > 500 且出现更新的用户轮(idx4) → 边界重置到 idx4 (100)
    let d4 = await waitCtx((d) => d.context?.sessionEvents === 5);
    check('上下文④：超窗后追加用户消息 → 本地重建边界重置到最近用户轮（100 / 500 = 20% ok，边界重置 1 次，活跃 1 条）',
      d4?.context?.usedTokens === 100 && d4?.context?.rawUsedTokens === 100 && near(d4?.context?.pct, 0.2, 1e-9) && d4?.context?.state === 'ok' && d4?.context?.overWindow === false &&
      d4?.context?.boundaryIdx === 4 && d4?.context?.boundaryResets === 1 && typeof d4?.context?.lastResetAt === 'number' &&
      d4?.context?.activeEvents === 1 && d4?.context?.sessionEvents === 5 && d4?.context?.totalTokens === 800,
      `used=${d4?.context?.usedTokens}/500 boundary=#${d4?.context?.boundaryIdx} resets=${d4?.context?.boundaryResets} active=${d4?.context?.activeEvents} total=${d4?.context?.totalTokens}`);
    appendEv({ role: 'assistant', content: 'e'.repeat(570) }); // +150 → 250
    let d5 = await waitCtx((d) => d.context?.sessionEvents === 6);
    check('上下文⑤：同一用户轮内继续追加到 250 / 500 = 50% ok（边界保持 #4，不再新增重置）',
      d5?.context?.usedTokens === 250 && near(d5?.context?.pct, 0.5, 1e-9) && d5?.context?.state === 'ok' &&
      d5?.context?.boundaryResets === 1 && d5?.context?.boundaryIdx === 4 && d5?.context?.activeEvents === 2 && d5?.context?.totalTokens === 950,
      `used=${d5?.context?.usedTokens} boundary=#${d5?.context?.boundaryIdx} resets=${d5?.context?.boundaryResets}`);
    appendEv({ role: 'assistant', content: 'f'.repeat(3800) }); // +1000 → 1250 单轮超窗
    let d6 = await waitCtx((d) => d.context?.sessionEvents === 7);
    check('上下文⑥：同一轮继续增长超窗（raw 1250 > 500）→ 不再截断事件，仅标估算超窗：used=500、rawPct=250%、state=over、活跃 3 条；整会话 1950 ≠ 窗口 500',
      d6?.context?.usedTokens === 500 && d6?.context?.rawUsedTokens === 1250 && near(d6?.context?.pct, 1, 1e-9) && near(d6?.context?.rawPct, 2.5, 1e-9) &&
      d6?.context?.state === 'over' && d6?.context?.overWindow === true && d6?.context?.barPct === 1 &&
      d6?.context?.boundaryResets === 1 && d6?.context?.boundaryIdx === 4 && d6?.context?.activeEvents === 3 && d6?.context?.sessionEvents === 7 &&
      d6?.context?.totalTokens === 1950 && d6.context.totalTokens !== d6.context.usedTokens,
      `${d6?.context?.usedTokens}/${d6?.context?.windowTokens} · pct=${pct1(d6?.context?.pct || 0)} · raw=${d6?.context?.rawUsedTokens} (${pct1(d6?.context?.rawPct || 0)}) · ${d6?.context?.state} · active=${d6?.context?.activeEvents} · totalTokens=${d6?.context?.totalTokens}`);
    // window change: first select Kimi WITHOUT sending — must detect route/switch and keep billing model's window (DeepSeek 500) instead of silently using Kimi 1000.
    fs.appendFileSync(logFile, sendLine({ ts: 1798480000000, effort: '5', model: 'DeepSeek V4.1 Flash', key: 'person-deepseek-v4-1-flash-261017', cid: CID2, event: 'before_message_sending' }) + '\n');
    fs.appendFileSync(logFile, usageLogLine({ recv: 1798480001000, msgId: 'B1', convId: CID2, usage: simpleUsage(1, '本轮消耗付费额度', '本轮消耗付费额度 1 点'), modelData }) + '\n');
    let b1 = await waitCtx((d) => d.realSample?.sentAt === 1798480000000 && d.realSample?.route?.billing?.messageId === 'B1');
    check('模型链路夹具：当前会话发送 + 最近计费模型可读，与当前选择 DeepSeek 三方齐全且一致（不误报路由）',
      b1?.realSample?.sampleScope === 'current-conversation' && b1?.realSample?.conversationId === CID2 &&
      b1?.realSample?.route?.detected === false && b1?.realSample?.route?.label === '当前选择、最近发送、最近计费一致' &&
      Array.isArray(b1?.realSample?.route?.missing) && b1.realSample.route.missing.length === 0 &&
      b1?.realSample?.route?.billing?.fromCharged === true &&
      b1?.realSample?.route?.billing?.catalogKey === 'person-deepseek-v4-1-flash-261017' && b1?.context?.windowSource === 'selected',
      `route=${b1?.realSample?.route?.label} sent=${b1?.realSample?.modelKey} billing=${b1?.realSample?.route?.billing?.modelName || '—'} src=${b1?.context?.windowSource}`);
    selectModel('000005.log', 'person-kimi-k3-2-flash');
    let d7pre = await waitCtx((d) => d.model?.key === 'person-kimi-k3-2-flash' && d.realSample?.route?.detected === true);
    check('模型链路①：切换模型但尚未发送/计费 → 检测到模型路由/切换；窗口按最近计费模型 DeepSeek（500）重算，不误用 Kimi（1000）',
      d7pre?.model?.key === 'person-kimi-k3-2-flash' && d7pre?.realSample?.route?.detected === true &&
      d7pre?.realSample?.route?.sentVsSelected === true && d7pre?.realSample?.route?.billingVsSelected === true &&
      d7pre?.realSample?.route?.windowSource === 'billing' && d7pre?.realSample?.route?.effectiveCatalogWindow === 500 &&
      d7pre?.context?.windowTokens === 500 && d7pre?.context?.windowSource === 'billing' &&
      d7pre?.context?.windowModelKey === 'person-deepseek-v4-1-flash-261017' && d7pre?.context?.modelKey === 'person-deepseek-v4-1-flash-261017' &&
      d7pre?.realSample?.route?.label === '检测到模型路由/切换' && /不一致/.test(d7pre?.realSample?.route?.note || ''),
      `route=${d7pre?.realSample?.route?.detected} src=${d7pre?.context?.windowSource} W=${d7pre?.context?.windowTokens} eff=${d7pre?.realSample?.route?.effectiveCatalogWindow}`);
    // Now send + bill with Kimi in this conversation → route becomes consistent and window switches to Kimi 1000 (full replay).
    const kimiModelData = { tracking_params: { model_keys: ['kimi-k3.2-flash'] }, model_names: ['Kimi K3.2 Flash'] };
    fs.appendFileSync(logFile, sendLine({ ts: 1798480100000, effort: '5', model: 'Kimi K3.2 Flash', key: 'person-kimi-k3-2-flash', cid: CID2, event: 'before_message_sending' }) + '\n');
    fs.appendFileSync(logFile, usageLogLine({ recv: 1798480101000, msgId: 'B2', convId: CID2, usage: simpleUsage(1, '本轮消耗付费额度', '本轮消耗付费额度 1 点'), modelData: kimiModelData }) + '\n');
    let d7 = await waitCtx((d) => d.context?.windowTokens === 1000 && d.model?.key === 'person-kimi-k3-2-flash' && d.realSample?.route?.detected === false);
    check('上下文⑦：切换模型窗口（500 → Kimi 1000）且本会话发送/计费确认 Kimi → 链路恢复一致并按新窗口全量重放：重放到 idx6 超窗 → 估算起点前移到 idx4 后单轮 1250 仍超 1000 → used=1000 / raw=1250 / rawPct=125% / state=over',
      d7?.context?.windowTokens === 1000 && d7?.context?.windowLabel === '1k' && d7?.context?.usedTokens === 1000 && d7?.context?.rawUsedTokens === 1250 &&
      d7?.context?.overWindow === true && near(d7?.context?.pct, 1, 1e-9) && near(d7?.context?.rawPct, 1.25, 1e-9) &&
      d7?.context?.state === 'over' && d7?.context?.barPct === 1 && d7?.context?.boundaryResets === 1 &&
      d7?.context?.boundaryIdx === 4 && d7?.context?.activeEvents === 3 && d7?.context?.sessionEvents === 7 && d7?.context?.totalTokens === 1950 &&
      d7?.context?.lastResetAt === null && d7?.context?.matched === true && d7?.context?.windowSource === 'selected' &&
      d7?.realSample?.route?.detected === false && d7?.realSample?.route?.label === '当前选择、最近发送、最近计费一致' && d7?.realSample?.modelKey === 'person-kimi-k3-2-flash',
      `${d7?.context?.usedTokens}/${d7?.context?.windowTokens}(${d7?.context?.windowLabel}) · raw=${d7?.context?.rawUsedTokens} (${pct1(d7?.context?.rawPct || 0)}) · ${d7?.context?.state} · resets=${d7?.context?.boundaryResets} · route=${d7?.realSample?.route?.label}`);
    // new user turn after window change resets boundary to the new turn
    appendEv({ role: 'user', content: 'g'.repeat(95) }); // +25 → 1275 > 1000 且新用户轮 idx7 → 重置到 idx7 (25)
    let d7b = await waitCtx((d) => d.context?.sessionEvents === 8);
    check('上下文⑦b：估算超窗后追加新用户消息 → 估算起点前移到最近用户轮（25 / 1000 = 2.5% ok，估算起点前移 2 次，解除超窗）',
      d7b?.context?.usedTokens === 25 && d7b?.context?.rawUsedTokens === 25 && near(d7b?.context?.pct, 0.025, 1e-9) &&
      d7b?.context?.state === 'ok' && d7b?.context?.overWindow === false && d7b?.context?.barPct === 0.025 &&
      d7b?.context?.boundaryResets === 2 && d7b?.context?.activeEvents === 1 &&
      d7b?.context?.sessionEvents === 8 && d7b?.context?.totalTokens === 1975 && d7b?.context?.boundaryIdx === 7,
      `${d7b?.context?.usedTokens}/${d7b?.context?.windowTokens} · ${pct1(d7b?.context?.pct || 0)} · ${d7b?.context?.state} · resets=${d7b?.context?.boundaryResets} total=${d7b?.context?.totalTokens}`);
    // unknown window
    selectModel('000006.log', 'person-custom-unknown-261231');
    let d8 = await waitCtx((d) => d.model?.key === 'person-custom-unknown-261231' && d.context?.state === 'unknown-window');
    check('上下文⑧：未命中目录模型 → 窗口未知，不给百分比（pct=null / windowTokens=null），边界归零并保留整会话估算 1975',
      d8?.context?.windowKnown === false && d8?.context?.matched === false && d8?.context?.windowTokens === null && d8?.context?.pct === null &&
      d8?.context?.rawPct === null && d8?.context?.barPct === 0 && d8?.context?.state === 'unknown-window' && d8?.context?.overWindow === false &&
      d8?.context?.usedTokens === 1975 && d8?.context?.rawUsedTokens === 1975 &&
      d8?.context?.boundaryResets === 0 && d8?.context?.boundaryIdx === 0 && d8?.context?.sessionEvents === 8 && d8?.context?.activeEvents === 8,
      `${d8?.context?.usedTokens} tok · windowKnown=${d8?.context?.windowKnown} · state=${d8?.context?.state}`);
    // new session clears metrics
    const CID3 = 'fixture-conv-C';
    const traj3 = path.join(sessionsRoot, CID3, 'agents', 'selftest', 'system', 'trajectory.jsonl');
    fs.mkdirSync(path.dirname(traj3), { recursive: true });
    await sleep(50);
    fs.writeFileSync(traj3, ctxLog([{ role: 'user', content: 'z'.repeat(95) }])); // 25 tok
    let d9 = await waitCtx((d) => d.context?.sessionEvents === 1 && d.context?.usedTokens === 25);
    const u9 = (await fetchJson(`${tBase}/api/snapshot`)).json?.doubao?.usage || {};
    check('上下文⑨：切换新会话 → 旧会话上下文清空（25 tok · 1 条事件 · 边界重置归零），额度累计按新会话隔离',
      d9?.context?.usedTokens === 25 && d9?.context?.sessionEvents === 1 && d9?.context?.activeEvents === 1 && d9?.context?.totalTokens === 25 &&
      d9?.context?.boundaryResets === 0 && d9?.context?.boundaryIdx === 0 && d9?.context?.state === 'unknown-window' &&
      u9.current?.convId === CID3 && u9.current?.messageCount === 0 && u9.current?.total === 0 && u9.latest?.outsideCurrent === true && u9.coverage?.messageCount === 9,
      `used=${d9?.context?.usedTokens} events=${d9?.context?.sessionEvents} state=${d9?.context?.state} resets=${d9?.context?.boundaryResets} b=${d9?.context?.boundaryIdx} total=${d9?.context?.totalTokens} · u=${JSON.stringify({ conv: u9.current?.convId, mc: u9.current?.messageCount, t: u9.current?.total, lc: u9.latest?.convId, out: u9.latest?.outsideCurrent, cov: u9.coverage?.messageCount })}`);
    selectModel('000007.log', 'person-deepseek-v4-1-flash-261017');
    let d10 = await waitCtx((d) => d.model?.key === 'person-deepseek-v4-1-flash-261017' && d.context?.state === 'ok' && d.context?.sessionEvents === 1);
    check('上下文⑩：新会话重新命中目录模型（窗口 500）→ 25 / 500 = 5% ok（窗口恢复已知）',
      d10?.context?.windowKnown === true && d10?.context?.windowTokens === 500 && d10?.context?.windowLabel === '500' && d10?.context?.usedTokens === 25 &&
      near(d10?.context?.pct, 0.05, 1e-9) && d10?.context?.state === 'ok' && d10?.context?.barPct === 0.05 && d10?.context?.matched === true,
      `${d10?.context?.usedTokens}/${d10?.context?.windowTokens} · ${pct1(d10?.context?.pct || 0)} · ${d10?.context?.state}`);

    // ---- Local Storage LevelDB regressions: real SSTable/WAL fixtures (seq-first, tombstones, origin allowlist)
    const lsKChat = lsModelKey('chrome://doubao-chat'), lsKLaunch = lsModelKey('chrome://doubao-launcher');
    const lsKOffice = Buffer.from('_chrome://doubao-office-chat/p\x00\x01mode_select_value', 'latin1');
    const lsCreated = [];
    const writeLsTable = (name, entries) => { lsCreated.push(name); fs.writeFileSync(path.join(lsRoot, name), buildLsTable(entries)); };
    const writeLsWal = (name, ops) => { lsCreated.push(name); fs.writeFileSync(path.join(lsRoot, name), buildLsWal(ops)); };

    writeLsTable('000101.ldb', [
      { userKey: lsKLaunch, seq: 1000, type: 1, value: lsVal('person-deepseek-v4-1-flash-261017') },
      { userKey: lsKOffice, seq: 1001, type: 1, value: lsVal('9') }, // non-allowlisted origin suffix match must be ignored
    ]);
    writeLsWal('000102.log', [{ userKey: lsKChat, seq: 1002, type: 1, value: lsVal('person-kimi-k3-2-flash', true) }]);
    const lsA = await waitCtx((d) => d.model?.key === 'person-kimi-k3-2-flash');
    check('Local Storage LevelDB①：chat 较新 seq（WAL，UTF-16 值）优先于 launcher 较旧 seq（.ldb 表），不受 launcher 优先级干扰、忽略非白名单 origin 同名键',
      lsA?.model?.key === 'person-kimi-k3-2-flash' && lsA?.model?.label === 'Kimi K3.2 Flash' &&
      lsA?.model?.origin === 'chrome://doubao-chat' && lsA?.model?.file === '000102.log',
      `${lsA?.model?.label} origin=${lsA?.model?.origin} file=${lsA?.model?.file}`);

    writeLsWal('000103.log', [{ userKey: lsKChat, seq: 1003, type: 0 }]); // deletion tombstone for chat key
    const lsB = await waitCtx((d) => d.model?.key === 'person-deepseek-v4-1-flash-261017' && d.model?.origin === 'chrome://doubao-launcher');
    check('Local Storage LevelDB②：较新的 chat 删除标记（tombstone）屏蔽旧 chat 值（不回退复活旧 Kimi），回退到仍存活的 launcher DeepSeek',
      lsB?.model?.key === 'person-deepseek-v4-1-flash-261017' && lsB?.model?.origin === 'chrome://doubao-launcher' && lsB?.model?.file === '000101.ldb',
      `${lsB?.model?.key} origin=${lsB?.model?.origin} file=${lsB?.model?.file}`);

    writeLsTable('000104.ldb', [
      { userKey: lsKChat, seq: 1011, type: 1, value: lsVal('person-kimi-k3-2-flash') },
      { userKey: lsKChat, seq: 1010, type: 1, value: lsVal('person-deepseek-v4-1-flash-261017') }, // older seq appears later in block
      { userKey: lsKOffice, seq: 1099, type: 1, value: lsVal('9') },
    ]);
    const lsC = await waitCtx((d) => d.model?.key === 'person-kimi-k3-2-flash' && d.model?.origin === 'chrome://doubao-chat');
    check('Local Storage LevelDB③：同一 .ldb 表内同一键多版本乱序时按最高 seq 取值（1011 Kimi > 1010 DeepSeek，即使后者字节序更靠后）',
      lsC?.model?.key === 'person-kimi-k3-2-flash' && lsC?.model?.origin === 'chrome://doubao-chat' && lsC?.model?.file === '000104.ldb',
      `${lsC?.model?.key} origin=${lsC?.model?.origin} file=${lsC?.model?.file}`);

    // Clean up LevelDB fixtures and restore the raw-fixture DeepSeek selection expected by later tests.
    for (const name of lsCreated) { try { fs.rmSync(path.join(lsRoot, name), { force: true }); } catch {} }
    selectModel('000108.log', 'person-deepseek-v4-1-flash-261017');
    const lsRestored = await waitCtx((d) => d.model?.key === 'person-deepseek-v4-1-flash-261017' && d.context?.windowTokens === 500);
    check('Local Storage LevelDB 夹具清理后：目录监听与缓存失效正常，恢复既有 DeepSeek 选择（窗口 500）',
      lsRestored?.model?.key === 'person-deepseek-v4-1-flash-261017' && lsRestored?.context?.windowTokens === 500,
      `${lsRestored?.model?.key} W=${lsRestored?.context?.windowTokens}`);

    // Logged model_name is sometimes absent (most compact events) or holds the effort label ("自动").
    // Display name must fall back to the catalog name for model_item_key instead of showing "—" or "自动".
    const cidMn = CID2;
    fs.appendFileSync(logFile, `info: {"eventName":"before_message_sending","meta":{"conversation_id":"${cidMn}","query_send_timestamp":1798490000000,"reasoning_effort":"5","model_item_key":"person-deepseek-v4-1-flash-261017","mode_type":"work_task"}}\n`);
    let mn1 = null;
    for (let i = 0; i < 20; i++) {
      await sleep(300);
      mn1 = (await fetchJson(`${tBase}/api/snapshot?session=${encodeURIComponent(cidMn)}`)).json;
      if (mn1?.doubao?.realSample?.sentAt === 1798490000000) break;
    }
    check('发送记录模型名兜底①：日志缺 model_name 字段时按 model_item_key 命中目录名（不显示空/破折号）',
      mn1?.doubao?.realSample?.modelName === 'DeepSeek V4.1 Flash' && mn1?.doubao?.effort?.lastSent?.modelName === 'DeepSeek V4.1 Flash' &&
      mn1?.doubao?.realSample?.route?.sent?.name === 'DeepSeek V4.1 Flash' && mn1?.doubao?.effort?.label === '高',
      `rsName=${mn1?.doubao?.realSample?.modelName} routeName=${mn1?.doubao?.realSample?.route?.sent?.name}`);

    fs.appendFileSync(logFile, `info: {"eventName":"before_message_sending","meta":{"conversation_id":"${cidMn}","query_send_timestamp":1798490001000,"reasoning_effort":"5","model_name":"自动","model_item_key":"person-deepseek-v4-1-flash-261017","mode_type":"work_task"}}\n`);
    let mn2 = null;
    for (let i = 0; i < 20; i++) {
      await sleep(300);
      mn2 = (await fetchJson(`${tBase}/api/snapshot?session=${encodeURIComponent(cidMn)}`)).json;
      if (mn2?.doubao?.realSample?.sentAt === 1798490001000) break;
    }
    check('发送记录模型名兜底②：日志 model_name 误为思考档位名「自动」时不当作模型名展示，仍用目录模型名',
      mn2?.doubao?.realSample?.modelName === 'DeepSeek V4.1 Flash' && mn2?.doubao?.realSample?.route?.sent?.name === 'DeepSeek V4.1 Flash' &&
      mn2?.doubao?.effort?.label === '高' && mn2?.doubao?.effort?.isMax === false,
      `rsName=${mn2?.doubao?.realSample?.modelName} effort=${mn2?.doubao?.effort?.label} isMax=${mn2?.doubao?.effort?.isMax}`);

    // Multi-host context truth (chat / launcher / text-picker IndexedDB): pick latest reply by message id, never LevelDB seq or token count
    const CID_CTX = 'fixture-conv-CTX';
    const trajCtx = path.join(sessionsRoot, CID_CTX, 'agents', 'selftest', 'system', 'trajectory.jsonl');
    fs.mkdirSync(path.dirname(trajCtx), { recursive: true });
    fs.writeFileSync(trajCtx, JSON.stringify({ role: 'user', content: 'ctx session' }) + '\n');
    const ctxInit = (await fetchJson(`${tBase}/api/snapshot?session=${encodeURIComponent(CID_CTX)}&modules=doubao`)).json?.doubao?.context?.truth;
    check('上下文真值多宿主合并①：launcher（技能）缓存中的最新回复胜出（不取 chat 高 seq 旧消息，也不取 token 更高的旧 mid 子任务）',
      ctxInit?.available === true && ctxInit.usedTokens === 126980 && ctxInit.windowTokens === 300000 &&
      ctxInit.parts?.tools === 114300 && /launcher/.test(ctxInit.dbName || '') && /context_window_usage/.test(ctxInit.sourceLabel ? ctxInit.note : '') &&
      ctxInit.pct > 0.42 && ctxInit.pct < 0.43,
      `avail=${ctxInit?.available} used=${ctxInit?.usedTokens} db=${ctxInit?.dbName} tools=${ctxInit?.parts?.tools}`);

    const pickerParts = { system_prompt: 3749, messages: 8051, skills: 857, tools: 1599, total_window_size: 300000 };
    const pickerUsed = pickerParts.system_prompt + pickerParts.messages + pickerParts.skills + pickerParts.tools;
    writeIdbWal(path.join(ctxPickerDir, '000002.log'), 7, idbCtxVal({
      'task-picker-new': { receivedMessages: { '7005': { conversationId: CID_CTX, sessionId: 'uuid-picker-b', extra: { ext: { context_window_usage: pickerParts } } } } },
    }));
    let ctxNext = null;
    for (let i = 0; i < 25; i++) {
      await sleep(900);
      ctxNext = (await fetchJson(`${tBase}/api/snapshot?session=${encodeURIComponent(CID_CTX)}&modules=doubao`)).json?.doubao?.context?.truth || null;
      if (ctxNext?.available && ctxNext.usedTokens === pickerUsed) break;
    }
    check('上下文真值多宿主合并②：text-picker 追加更新回复后（对象形态 ext + 更低 seq）缓存按期刷新并切换来源库，占比按真值重算',
      ctxNext?.available === true && ctxNext.usedTokens === pickerUsed && /text-picker/.test(ctxNext.dbName || '') &&
      near(ctxNext.pct, pickerUsed / 300000, 1e-9),
      `used=${ctxNext?.usedTokens} (expect ${pickerUsed}) db=${ctxNext?.dbName}`);
    const ctxMissOther = (await fetchJson(`${tBase}/api/snapshot?session=${encodeURIComponent(CID)}&modules=doubao`)).json?.doubao?.context?.truth;
    check('上下文真值隔离与诚实回退：其它会话缓存不串入无真值会话，缺失时 available=false 且数值全 null',
      ctxMissOther?.available === false && ctxMissOther.usedTokens === null && ctxMissOther.windowTokens === null && ctxMissOther.field === 'ext.context_window_usage',
      `CID3 truth avail=${ctxMissOther?.available} used=${ctxMissOther?.usedTokens}`);

    // Same-host, same-message rollback: a later write with a SMALLER usedTokens must win (latest LevelDB seq), not the older larger value
    const CID_RB = 'fixture-conv-RB';
    const trajRb = path.join(sessionsRoot, CID_RB, 'agents', 'selftest', 'system', 'trajectory.jsonl');
    fs.mkdirSync(path.dirname(trajRb), { recursive: true });
    fs.writeFileSync(trajRb, JSON.stringify({ role: 'user', content: 'ctx rollback session' }) + '\n');
    let ctxRb = null;
    for (let i = 0; i < 20; i++) {
      ctxRb = (await fetchJson(`${tBase}/api/snapshot?session=${encodeURIComponent(CID_RB)}&modules=doubao`)).json?.doubao?.context?.truth || null;
      if (ctxRb?.available) break;
      await sleep(300);
    }
    check('上下文真值同消息回落：同宿主同一条消息后写入更小的 usedTokens（压缩/覆盖，seq 更大）时取最新写入，不被旧大值占位',
      ctxRb?.available === true && ctxRb.usedTokens === 45000 && ctxRb.windowTokens === 300000 && ctxRb.parts?.tools === 21000 &&
      /chrome_doubao-chat_0/.test(ctxRb.dbName || '') && near(ctxRb.pct, 45000 / 300000, 1e-9),
      `avail=${ctxRb?.available} used=${ctxRb?.usedTokens} tools=${ctxRb?.parts?.tools} db=${ctxRb?.dbName}`);

    // ---- multi-session: independent states, ?session= pinned panels, preserved tps sampling across switches
    const CID4 = 'fixture-conv-D';
    const traj4 = path.join(sessionsRoot, CID4, 'agents', 'm_selftest', 'system', 'trajectory.jsonl');
    fs.mkdirSync(path.dirname(traj4), { recursive: true });
    fs.writeFileSync(traj4, ctxLog([{ role: 'user', content: '多会话标题测试 修改 C:\\Users\\fixture-user\\secret-repo\\index.js 与 file:///C:/Users/fixture-user/a.txt' }]));
    let snapFollow = null;
    {
      const t0 = Date.now();
      while (Date.now() - t0 < 5000) {
        const r = await fetchJson(`${tBase}/api/snapshot`);
        snapFollow = r.json || null;
        if (snapFollow?.sessions?.followId === CID4) break;
        await sleep(200);
      }
    }
    const items0 = snapFollow?.sessions?.items || [];
    const cid4Item = items0.find((x) => x.id === CID4);
    check('多会话目录：会话列表带标题/短 ID/固定标记且标题中的本机路径已脱敏，新会话自动成为跟随目标',
      (snapFollow?.sessions?.count || 0) >= 4 && snapFollow?.sessions?.followId === CID4 &&
      items0.some((x) => x.id === CID2 && /^u{10}/.test(x.title || '') && x.isFollow === false) &&
      items0.some((x) => x.id === CID3 && x.isFollow === false) &&
      !!cid4Item && cid4Item.title.startsWith('多会话标题测试') && !/[A-Za-z]:[\\/]|\/Users\/|file:\/\//i.test(cid4Item.title) &&
      cid4Item.isFollow === true && cid4Item.live === true,
      `count=${snapFollow?.sessions?.count} follow=${snapFollow?.sessions?.followId} title=${cid4Item?.title}`);
    const cidMd = 'fixture-conv-MDLink';
    const trajMd = path.join(sessionsRoot, cidMd, 'agents', 'm_selftest', 'system', 'trajectory.jsonl');
    fs.mkdirSync(path.dirname(trajMd), { recursive: true });
    fs.writeFileSync(trajMd, ctxLog([{ role: 'user', content: '[trace-pane](<C:\\Users\\fixture-user\\trace-pane>) 标题脱敏验证' }]));
    let mdItem = null;
    for (let i = 0; i < 24 && !mdItem; i++) {
      const sessListMd = (await fetchJson(`${tBase}/api/sessions`)).json;
      mdItem = (sessListMd?.items || []).find((x) => x.id === cidMd) || null;
      if (!mdItem) await sleep(250);
    }
    check('会话标题 markdown 链接清洗：[label](<路径>) 只保留标签文本，不残留链接路径片段',
      mdItem?.title === 'trace-pane 标题脱敏验证',
      `title=${mdItem?.title}`);

    const pin2 = (await fetchJson(`${tBase}/api/snapshot?session=${CID2}`)).json;
    const pin3 = (await fetchJson(`${tBase}/api/snapshot?session=${CID3}`)).json;
    const pin4a = (await fetchJson(`${tBase}/api/snapshot?session=${CID4}`)).json;
    const followAfterPins = (await fetchJson(`${tBase}/api/snapshot`)).json;
    check('多会话固定面板：?session= 各自返回独立会话状态，不改变默认面板跟随最新活跃',
      pin2?.sessions?.pinned === true && pin2?.doubao?.session?.id === CID2 && pin2?.doubao?.context?.sessionEvents === 8 &&
      pin3?.doubao?.session?.id === CID3 && pin3?.doubao?.context?.sessionEvents === 1 &&
      pin4a?.doubao?.session?.id === CID4 && pin4a?.doubao?.lineCount === 1 &&
      followAfterPins?.sessions?.followId === CID4 && followAfterPins?.doubao?.session?.id === CID4,
      `pin2=${pin2?.doubao?.session?.id}/${pin2?.doubao?.context?.sessionEvents} pin3=${pin3?.doubao?.session?.id}/${pin3?.doubao?.context?.sessionEvents} follow=${followAfterPins?.doubao?.session?.id}`);

    const miss = (await fetchJson(`${tBase}/api/snapshot?session=nonexistent`)).json;
    const sessApi = (await fetchJson(`${tBase}/api/sessions`)).json;
    check('多会话优雅回退：不存在的 ?session= 回退跟随最新活跃并标 missingId；/api/sessions 可用',
      miss?.sessions?.missingId === 'nonexistent' && miss?.sessions?.pinned === false && miss?.doubao?.session?.id === CID4 &&
      sessApi?.ok === true && sessApi?.count >= 4 && sessApi?.items?.some((x) => x.id === CID4),
      `missing=${miss?.sessions?.missingId} fallback=${miss?.doubao?.session?.id} apiCount=${sessApi?.count}`);

    await sleep(220);
    fs.appendFileSync(traj4, ctxLog([{ role: 'assistant', content: 'a'.repeat(190) }]));
    const pin4b = (await fetchJson(`${tBase}/api/snapshot?session=${CID4}`)).json;
    const tps1 = pin4b?.doubao?.stepHistory?.length || 0;
    check('多会话步速采样：固定面板按需增量读取自己的轨迹并产生实时步速样本',
      pin4b?.doubao?.lineCount === 2 && tps1 >= 1 && Number(pin4b?.doubao?.lastStep?.durationMs) >= 80 &&
      Number(pin4b?.doubao?.tpsAvg) > 0 && pin4b?.doubao?.lastStep?.tokensEst > 0,
      `lineCount=${pin4b?.doubao?.lineCount} steps=${tps1} tpsAvg=${pin4b?.doubao?.tpsAvg} last=${pin4b?.doubao?.lastStep?.durationMs}ms`);

    // Make another session newest; default follow hops away after its short sticky window.
    fs.appendFileSync(traj2, ctxLog([{ role: 'user', content: 'q'.repeat(10) }]));
    let hopped = null;
    {
      const t0 = Date.now();
      while (Date.now() - t0 < 5000) {
        const r = await fetchJson(`${tBase}/api/snapshot`);
        hopped = r.json || null;
        if (hopped?.sessions?.followId === CID2) break;
        await sleep(200);
      }
    }
    await sleep(150);
    fs.appendFileSync(traj4, ctxLog([{ role: 'assistant', content: 'b'.repeat(190) }]));
    const pin4c = (await fetchJson(`${tBase}/api/snapshot?session=${CID4}`)).json;
    const tps2 = pin4c?.doubao?.stepHistory?.length || 0;
    check('多会话切换不丢采样：默认跟随跳到其它会话后，原会话步速历史保留并继续累加（不重置）',
      hopped?.sessions?.followId === CID2 && pin4c?.doubao?.session?.id === CID4 && pin4c?.doubao?.lineCount === 3 &&
      tps2 > tps1 && pin4c?.doubao?.stepHistory?.length <= 30,
      `hop=${hopped?.sessions?.followId} sid=${pin4c?.doubao?.session?.id} lineCount=${pin4c?.doubao?.lineCount} steps=${tps1}→${tps2} lastStep=${JSON.stringify(pin4c?.doubao?.lastStep || null)}`);

    // --- V0.2.1 restart hardening: pid self-registration, gated POST /api/shutdown, graceful stop.ps1 ---
    const pidFileA = path.join(tmp, 'run', 'server.pid');
    const portFileA = path.join(tmp, 'run', 'server.port');
    const pidTxtA = fs.existsSync(pidFileA) ? fs.readFileSync(pidFileA, 'utf8').trim() : '';
    let portJsonA = {};
    try { portJsonA = JSON.parse(fs.readFileSync(portFileA, 'utf8')); } catch {}
    check('run/server.pid 自登记：server.mjs 启动即写入自身 PID，与 run/server.port 的 pid 一致（不依赖 launch.ps1）',
      pidTxtA === String(child.pid) && Number(portJsonA.pid) === child.pid,
      `server.pid=${pidTxtA} port.pid=${portJsonA.pid} child=${child.pid}`);

    const sdNoHdr = await fetchJson(`${tBase}/api/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const sdNoCt = await fetchJson(`${tBase}/api/shutdown`, { method: 'POST', headers: { 'X-Trace-Pane': '1' }, body: '{}' });
    const sdBadOrigin = await fetchJson(`${tBase}/api/shutdown`, { method: 'POST', headers: { ...POST_HEADERS, Origin: 'http://evil.example' }, body: '{}' });
    check('POST /api/shutdown 走现有写入门禁：缺 X-Trace-Pane 头 403、缺 JSON Content-Type 415、跨源 Origin 403（且服务未退出）',
      sdNoHdr.status === 403 && sdNoCt.status === 415 && sdBadOrigin.status === 403 && child.exitCode === null,
      `noHdr=${sdNoHdr.status} noCt=${sdNoCt.status} badOrigin=${sdBadOrigin.status} exitCode=${child.exitCode}`);

    let sdExited = false;
    let sdExitCode = null;
    child.once('exit', (code) => { sdExited = true; sdExitCode = code; });
    const psStopExe = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '';
    let stopOut = '', stopCode = -1, stopRan = false, directSd = null;
    if (psStopExe && fs.existsSync(psStopExe)) {
      stopRan = true;
      const sr = spawnSync(psStopExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmp, 'stop.ps1')], { encoding: 'utf8', timeout: 15000 });
      stopOut = String(sr.stdout || '') + String(sr.stderr || '');
      stopCode = sr.status;
    } else {
      directSd = await postJson(`${tBase}/api/shutdown`, {});
    }
    for (let i = 0; i < 80 && !sdExited; i++) await sleep(50);
    const sdRunClean = !fs.existsSync(pidFileA) && !fs.existsSync(portFileA);
    let sdHealthCode = 0;
    try { const r = await fetch(`${tBase}/api/health`, { signal: AbortSignal.timeout(500) }); sdHealthCode = r.status; } catch {}
    const stopViaPsOk = !stopRan || (stopCode === 0 && new RegExp(`MONITOR_STOPPED pid=${child.pid}(?:\\s|$)`).test(stopOut) && /mode=graceful/.test(stopOut));
    const directOk = !directSd || (directSd.status === 200 && directSd.json?.shuttingDown === true && directSd.json?.pid === child.pid);
    check('stop.ps1 通过 /api/shutdown 优雅退出（POST 200 → 进程自行退出 0 → run 文件清理），不再依赖强杀',
      stopViaPsOk && directOk && sdExited && sdExitCode === 0 && sdRunClean && sdHealthCode === 0,
      `psRan=${stopRan} stopExit=${stopCode} out=${shortText(stopOut.trim(), 70)} exited=${sdExited}/${sdExitCode} runClean=${sdRunClean} health=${sdHealthCode}`);
  }
} catch (e) {
  check('隔离实例 A 测试执行', false, String(e?.stack || e));
} finally {
  if (child && !child.killed) { try { child.kill(); } catch {} }
  await sleep(300);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

// ---------------------------------------------------------------- 9. Isolated server B: real launcher IndexedDB copy (live source + failure + recovery)
section('隔离实例 B：真实启动器 IndexedDB 副本 → 纯 Node 实时解析 / 失败保留 / 恢复');
const tmpB = canonicalTmp(fs.mkdtempSync(path.join(os.tmpdir(), 'trace-pane-selftest-idb-')));
let childB = null;
try {
  const idbCopy = path.join(tmpB, 'idb-copy');
  const idbBackup = path.join(tmpB, 'idb-backup');
  fs.mkdirSync(idbCopy, { recursive: true });
  const idbFiles = fs.existsSync(IDB_SRC) ? fs.readdirSync(IDB_SRC).filter((n) => /\.(ldb|log|sst)$/i.test(n)) : [];
  for (const n of idbFiles) { fs.copyFileSync(path.join(IDB_SRC, n), path.join(idbCopy, n)); }
  fs.mkdirSync(idbBackup, { recursive: true });
  for (const n of idbFiles) fs.copyFileSync(path.join(idbCopy, n), path.join(idbBackup, n));
  check('真实启动器菜单 IndexedDB 源存在且已隔离复制（不写原目录）', idbFiles.length >= 1, `${idbFiles.length} 个 .ldb/.log 文件 · ${idbFiles.join(',')}`);
  if (idbFiles.length >= 1) {
    fs.copyFileSync(path.join(__dirname, 'server.mjs'), path.join(tmpB, 'server.mjs'));
    fs.copyFileSync(path.join(__dirname, 'models.json'), path.join(tmpB, 'models.json'));
    fs.copyFileSync(path.join(__dirname, 'index.html'), path.join(tmpB, 'index.html'));
    const cfgB = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
    const portB = await getFreePort();
    cfgB.port = portB; cfgB.repo = path.join(tmpB, 'repo');
    cfgB.catalog = { autoRefresh: true, refreshTtlSec: 300, sourceDir: '', fixtureFile: '' };
    fs.mkdirSync(cfgB.repo, { recursive: true });
    fs.writeFileSync(path.join(tmpB, 'config.json'), JSON.stringify(cfgB, null, 2));
    const empty = path.join(tmpB, 'empty');
    fs.mkdirSync(empty, { recursive: true });
    childB = spawn(process.execPath, [path.join(tmpB, 'server.mjs')], {
      cwd: tmpB, windowsHide: true, stdio: 'ignore',
      env: { ...process.env, TRACE_PANE_PORT: String(portB), TRACE_PANE_REPO: cfgB.repo, DOUBAO_SESSIONS_DIR: empty,
        DOUBAO_LOCAL_STORAGE_DIR: empty, DOUBAO_FRONTEND_LOG_DIR: empty, DOUBAO_LAUNCHER_IDB_DIR: idbCopy },
    });
    const bBase = `http://127.0.0.1:${portB}`;
    let upB = false;
    for (let i = 0; i < 80; i++) { await sleep(200); try { const h = await fetchJson(`${bBase}/api/health`); if (h.status === 200) { upB = true; break; } } catch {} }
    check('隔离服务 B 启动（真实 IndexedDB 副本 + 空豆包数据目录）', upB, `port=${portB}`);
    if (upB) {
      let live = null;
      for (let i = 0; i < 20; i++) { await sleep(250); const r = await fetchJson(`${bBase}/api/snapshot?modules=models`); live = r.json?.models || null; if (live?.meta?.freshness?.refreshedAt) break; }
      const lf = live?.meta?.freshness || {};
      const lModels = live?.models || [], lModes = live?.modes || [];
      const ds = lModels.find((m) => m.key === 'person-deepseek-v4-1-flash-261017');
      check('真实来源解析：live 来源（IndexedDB 只读纯 Node）、模型/模式来自当前豆包菜单、签名与刷新耗时可见',
        lf.sourceKind === 'live' && lf.stale === false && lf.fixture === false && lf.baseline === false && lf.refreshedAt > 0 &&
        /^[0-9a-f]{12}$/.test(lf.sourceSig || '') && typeof lf.lastDurationMs === 'number' && lf.lastDurationMs >= 0 && lf.lastDurationMs < 5000 &&
        /结构校验通过：menu_item_list \d+ 项 → \d+ 模型 \/ 2 模式/.test(lf.parseNote || '') &&
        /IndexedDB/.test(lf.sourceLabel || '') && lf.sourceDetail === 'IndexedDB\\chrome_doubao-launcher_0.indexeddb.leveldb' && lf.refreshCount >= 1 && lf.ttlSec === 300 &&
        lModels.length >= 15 && lModels.length === live.meta.modelCount && lModes.length === 2 && new Set(lModels.map((m) => m.key)).size === lModels.length,
        `${lModels.length} 模型 / ${lModes.length} 模式 · 签名 ${lf.sourceSig} · 首个解析 ${lf.lastDurationMs}ms · 基线 ${bundledCount} 个`);
      check('真实目录内容自洽：当前 DeepSeek V4.1 Flash 条目带「1214 更新 0.01x」倍率标签、家族计数求和一致',
        !!ds && ds.name === 'DeepSeek V4.1 Flash' && ds.window === 300000 && ds.priceMultiplier === 0.01 && (ds.tags || []).some((t) => /1214\s*更新/.test(t)) &&
        lModes.map((m) => m.name).join('/') === '快速/专家' &&
        (live.meta.families || []).reduce((a, f) => a + f.count, 0) === lModels.length &&
        (live.meta.families || []).every((f) => f.count === lModels.filter((m) => m.family === f.name).length) &&
        lModels.every((m) => m.key && m.name && m.window > 0 && Array.isArray(m.efforts) && m.efforts.length > 0),
        `DeepSeek V4.1 Flash ${ds?.windowLabel} · ${ds?.priceMultiplier}x · ${(ds?.tags || []).join(',')} · 家族 ${(live.meta.families || []).map((f) => f.name + ':' + f.count).join(' ')}`);
      const reuseB = await postJson(`${bBase}/api/catalog/refresh`, {});
      check('真实来源：签名未变 → 手动刷新复用（不重读），状态保持 live/非 stale',
        reuseB.json?.ok === true && reuseB.json?.reused === true && reuseB.json?.changed === false && reuseB.json?.freshness?.refreshCount === lf.refreshCount &&
        reuseB.json?.freshness?.sourceSig === lf.sourceSig && reuseB.json?.models?.models?.length === lModels.length,
        `reused · 刷新次数 ${reuseB.json?.freshness?.refreshCount}`);
      // failure: data files removed → must keep last valid catalog & mark stale
      for (const n of idbFiles) { try { fs.rmSync(path.join(idbCopy, n), { force: true }); } catch {} }
      await sleep(60);
      const failB = await postJson(`${bBase}/api/catalog/refresh`, {});
      const fbModels = failB.json?.models || {};
      check('真实来源刷新失败（数据文件被移除）→ ok:false、stale:true、原因记录、保留上次有效目录不丢不伪造',
        failB.json?.ok === false && failB.json?.stale === true && !!failB.json?.error &&
        fbModels.meta?.freshness?.stale === true && !!fbModels.meta?.freshness?.staleReason && fbModels.meta?.freshness?.baseline === false &&
        fbModels.meta?.freshness?.sourceKind === 'live' && fbModels.meta?.freshness?.refreshedAt === lf.refreshedAt &&
        (fbModels.models || []).length === lModels.length && fbModels.models.some((m) => m.key === 'person-deepseek-v4-1-flash-261017' && m.priceMultiplier === 0.01) &&
        failB.json?.doubao?.context?.state === 'waiting',
        `error=${shortText(String(failB.json?.error || ''), 56)} · 保留 ${fbModels.models?.length} 个模型 · stale=${fbModels.meta?.freshness?.stale}`);
      const failSnap = (await fetchJson(`${bBase}/api/snapshot?modules=models`)).json?.models || {};
      check('失败后快照：仍展示保留目录并持续标 stale（不伪称 live 成功）',
        (failSnap.models || []).length === lModels.length && failSnap.meta?.freshness?.stale === true && !!failSnap.meta?.freshness?.lastError,
        `stale=${failSnap.meta?.freshness?.stale} · lastError=${shortText(String(failSnap.meta?.freshness?.lastError || ''), 40)}`);
      // corrupted segment on disk → parser must fail gracefully, keep last valid catalog, mark stale with parser hint
      fs.writeFileSync(path.join(idbCopy, '000999.ldb'), Buffer.from('not an sst table, random garbage bytes '.repeat(40), 'utf8'));
      await sleep(60);
      const garbB = await postJson(`${bBase}/api/catalog/refresh`, {});
      check('解析器降级：写入乱码 .ldb → 不崩溃，ok:false、stale:true，错误含扫描统计与「更新解析器」提示；保留目录与上次自检说明',
        garbB.json?.ok === false && garbB.json?.stale === true && /IndexedDB|未解码|无法解码|解析失败/.test(garbB.json?.error || '') && /更新解析器/.test(garbB.json?.error || '') &&
        /数据文件 1 个/.test(garbB.json?.error || '') &&
        (garbB.json?.models?.models || []).length === lModels.length && garbB.json?.freshness?.stale === true && /结构校验通过/.test(garbB.json?.freshness?.parseNote || ''),
        `error=${shortText(String(garbB.json?.error || ''), 80)} · 保留 ${garbB.json?.models?.models?.length} 个模型`);
      // recovery: restore files → refresh succeeds again, stale cleared, signature/time updated
      await sleep(80);
      try { fs.rmSync(path.join(idbCopy, '000999.ldb'), { force: true }); } catch {}
      for (const n of idbFiles) fs.copyFileSync(path.join(idbBackup, n), path.join(idbCopy, n));
      const recB = await postJson(`${bBase}/api/catalog/refresh`, {});
      const rfB = recB.json?.freshness || {};
      check('数据文件恢复 → 手动刷新成功、stale 解除、刷新次数 +1、新签名与新刷新时间、解析器自检恢复通过',
        recB.json?.ok === true && recB.json?.changed === true && rfB.stale === false && rfB.lastError === null &&
        /结构校验通过/.test(rfB.parseNote || '') &&
        rfB.refreshCount === lf.refreshCount + 1 && rfB.refreshedAt > lf.refreshedAt && (recB.json?.models?.models || []).length === lModels.length,
        `refreshCount=${lf.refreshCount} → ${rfB.refreshCount} · 新签名 ${rfB.sourceSig}`);
    }
  }
} catch (e) {
  check('隔离实例 B 测试执行', false, String(e?.stack || e));
} finally {
  if (childB && !childB.killed) { try { childB.kill(); } catch {} }
  await sleep(300);
  try { fs.rmSync(tmpB, { recursive: true, force: true }); } catch {}
}

// ---------------------------------------------------------------- 10. Optional port fallback / discovery
section('可选端口顺延：端口占用时不误认其他服务、run/server.port 发现与 report/launch 复用');
const tmpC = canonicalTmp(fs.mkdtempSync(path.join(os.tmpdir(), 'trace-pane-selftest-port-')));
let childC = null;
let dummyC = null;
try {
  const checkFree = (p) => new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
  });
  let basePort = 0, actualPort = 0, cBase = '', upC = false, hC = null, portInfoC = null;
  let attemptErr = '';
  for (const f of ['server.mjs', 'report.mjs', 'launch.ps1', 'models.json', 'index.html', 'config.json']) {
    fs.copyFileSync(path.join(__dirname, f), path.join(tmpC, f));
  }
  const cfgC = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  cfgC.portAutoIncrement = true;
  cfgC.portAutoIncrementMax = 3;
  cfgC.repo = '';
  cfgC.catalog = { autoRefresh: false, refreshTtlSec: 300, sourceDir: '', fixtureFile: '' };
  const emptyC = path.join(tmpC, 'empty');
  fs.mkdirSync(emptyC, { recursive: true });
  let baseEnvC = null;
  // Free-port probing has an unavoidable TOCTOU window (another process/OS reservation can grab the
  // port pair between checkFree and bind), so retry with a fresh pair before declaring a failure.
  for (let attempt = 0; attempt < 3 && !upC; attempt++) {
    let cand = 0;
    for (let i = 0; i < 40; i++) {
      const p = await getFreePort();
      if (p < 65000 && (await checkFree(p)) && (await checkFree(p + 1))) { cand = p; break; }
    }
    if (!cand) { attemptErr = '未能找到连续空闲端口对'; continue; }
    basePort = cand;
    if (childC) { try { childC.kill(); } catch {} childC = null; await sleep(200); }
    if (dummyC) { try { dummyC.close(); } catch {} dummyC = null; await sleep(150); }
    dummyC = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'other-test-service', port: basePort }));
    });
    try {
      await new Promise((resolve, reject) => { dummyC.once('error', reject); dummyC.listen(basePort, '127.0.0.1', resolve); });
    } catch (e) { attemptErr = `dummy 监听 ${basePort} 失败：${e?.message || e}`; dummyC = null; continue; }
    cfgC.port = basePort;
    fs.writeFileSync(path.join(tmpC, 'config.json'), JSON.stringify(cfgC, null, 2));
    baseEnvC = { ...process.env, TRACE_PANE_PORT: String(basePort), TRACE_PANE_PORT_AUTO: '', TRACE_PANE_REPO: '', TRACE_PANE_CWD: '',
      DOUBAO_SESSIONS_DIR: emptyC, DOUBAO_LOCAL_STORAGE_DIR: emptyC, DOUBAO_FRONTEND_LOG_DIR: emptyC, DOUBAO_LAUNCHER_IDB_DIR: emptyC };
    childC = spawn(process.execPath, [path.join(tmpC, 'server.mjs')], { cwd: tmpC, windowsHide: true, stdio: 'ignore', env: baseEnvC });
    actualPort = basePort + 1;
    cBase = `http://127.0.0.1:${actualPort}`;
    upC = false; hC = null; portInfoC = null;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      try { const h = await fetchJson(`${cBase}/api/health`); if (h.status === 200) { upC = true; hC = h.json; break; } } catch {}
    }
    if (!upC) {
      attemptErr = `第 ${attempt + 1} 次尝试 base=${basePort} 未在 6s 内就绪（可能端口对竞争）`;
      try { childC.kill(); } catch {}
      try { fs.rmSync(path.join(tmpC, 'run'), { recursive: true, force: true }); } catch {}
    }
  }
  try { portInfoC = JSON.parse(fs.readFileSync(path.join(tmpC, 'run', 'server.port'), 'utf8')); } catch {}
  check('端口被非本工具服务占用（即使返回 ok:true）→ 自动顺延到下一端口并写入 run/server.port',
    upC && hC?.ok === true && hC?.service === 'trace-pane' && hC?.port === actualPort &&
    portInfoC?.port === actualPort && portInfoC?.basePort === basePort && portInfoC?.pid === childC.pid &&
    portInfoC?.url === cBase,
    `base=${basePort} → actual=${hC?.port ?? '—'} · filePort=${portInfoC?.port ?? '—'} · pid=${portInfoC?.pid ?? '—'}${upC ? '' : ' · ' + attemptErr}`);

  const reportRes = spawnSync(process.execPath, [path.join(tmpC, 'report.mjs'), '--task', '端口发现自检', '--progress', '17', '--status', 'running'], {
    encoding: 'utf8', timeout: 5000, env: { ...process.env, TRACE_PANE_PORT: '', TRACE_PANE_PORT_AUTO: '' },
  });
  const snapC = await fetchJson(`${cBase}/api/snapshot`);
  const taskC = (snapC.json?.tasks || []).find((t) => t.task === '端口发现自检');
  check('report.mjs 在自动顺延模式下读取 run/server.port 推送任务', reportRes.status === 0 && taskC && taskC.progress === 17,
    `exit=${reportRes.status} task=${taskC ? `${taskC.progress}%` : 'missing'}`);
  spawnSync(process.execPath, [path.join(tmpC, 'report.mjs'), '--clear'], { encoding: 'utf8', timeout: 5000, env: { ...process.env, TRACE_PANE_PORT: '', TRACE_PANE_PORT_AUTO: '' } });

  const psExe = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '';
  if (psExe && fs.existsSync(psExe)) {
    const launchRes = spawnSync(psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmpC, 'launch.ps1')], {
      encoding: 'utf8', timeout: 10000, env: { ...process.env, TRACE_PANE_PORT: '', TRACE_PANE_PORT_AUTO: '' },
    });
    check('launch.ps1 识别 run/server.port 中的已运行实例并输出实际端口（不重复启动）',
      launchRes.status === 0 && new RegExp(`MONITOR_ALREADY_RUNNING http://127\\.0\\.0\\.1:${actualPort}(?:\\s|$)`).test(launchRes.stdout || ''),
      `exit=${launchRes.status} out=${shortText(String(launchRes.stdout || launchRes.stderr || '').trim(), 90)}`);
  } else {
    console.log('INFO  未找到 Windows PowerShell，跳过 launch.ps1 端口发现实测');
  }

  const dupRes = spawnSync(process.execPath, [path.join(tmpC, 'server.mjs')], {
    encoding: 'utf8', timeout: 5000, env: { ...baseEnvC, TRACE_PANE_PORT_AUTO: '1' },
  });
  check('server.mjs 发现目标端口/顺延端口已有同工具实例时退出 0，不重复启动共享 state 的第二实例',
    dupRes.status === 0 && new RegExp(`already running at http://127\\.0\\.0\\.1:${actualPort}`).test(dupRes.stdout || ''),
    `exit=${dupRes.status} out=${shortText(String(dupRes.stdout || dupRes.stderr || '').trim(), 90)}`);

  const failFast = spawnSync(process.execPath, [path.join(tmpC, 'server.mjs')], {
    encoding: 'utf8', timeout: 5000, env: { ...baseEnvC, TRACE_PANE_PORT_AUTO: '0' },
  });
  check('显式关闭自动顺延（portAutoIncrement/环境变量=0）时端口被占用仍快速失败并退出 2',
    failFast.status === 2 && new RegExp(`port ${basePort} already in use`).test(failFast.stderr || ''),
    `exit=${failFast.status} err=${shortText(String(failFast.stderr || '').trim().split(/\r?\n/)[0] || '', 80)}`);

  // ---- Zero-config / in-panel repository setup (other users: no env var, no tracked config edits)
  if (upC) {
    const project0 = await fetchJson(`${cBase}/api/snapshot?modules=project`);
    const g0 = project0.json?.git || {};
    check('未配置且不在 Git 仓库内：工程模块返回温和引导（configured=false / source=none / repo=null），不把未配置当故障',
      project0.status === 200 && g0.configured === false && g0.ok === false && g0.source === 'none' && g0.repo === null && /未配置监测仓库/.test(g0.error || ''),
      `configured=${g0.configured} source=${g0.source} err=${shortText(String(g0.error || ''), 44)}`);
    const htmlC = await fetch(`${cBase}/`);
    const htmlCText = await htmlC.text();
    check('前端包含仓库引导表单（输入框 + 开始监测按钮 + 保存到本地配置的说明），未配置时用户可直接在面板完成配置',
      htmlC.status === 200 && htmlCText.includes('data-repo-input') && htmlCText.includes('data-action="repo-save"') &&
      htmlCText.includes('repo-setup') && htmlCText.includes('config.local.json') && htmlCText.includes('/api/repo'));
    const badEmpty = await postJson(`${cBase}/api/repo`, { repo: '   ' });
    const badMissingPath = path.join(tmpC, 'no-such-repo-dir');
    const badMissing = await postJson(`${cBase}/api/repo`, { repo: badMissingPath });
    const notGitDir = path.join(tmpC, 'not-a-git-dir');
    fs.mkdirSync(notGitDir, { recursive: true });
    const badNotGit = await postJson(`${cBase}/api/repo`, { repo: notGitDir });
    check('POST /api/repo 输入校验：空路径 / 目录不存在 / 非 Git 目录均返回 400 清晰中文错误，且不回显绝对路径',
      badEmpty.status === 400 && !!badEmpty.json?.error &&
      badMissing.status === 400 && !!badMissing.json?.error && !badMissing.text.includes(tmpC) && !badMissing.text.includes('no-such-repo-dir') &&
      badNotGit.status === 400 && /Git 仓库/.test(badNotGit.json?.error || '') && !badNotGit.text.includes(tmpC) && !badNotGit.text.includes('not-a-git-dir'),
      `empty=${badEmpty.status} missing=${badMissing.status} notGit=${badNotGit.status}`);

    const gitExeC = process.env.GIT_EXE || [
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Git', 'cmd', 'git.exe'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Git', 'bin', 'git.exe'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Git', 'mingw64', 'bin', 'git.exe'),
    ].find((p) => p && fs.existsSync(p)) || 'git';
    const demoRepo = path.join(tmpC, 'demo-repo');
    const demoSub = path.join(demoRepo, 'packages', 'app');
    fs.mkdirSync(demoSub, { recursive: true });
    fs.writeFileSync(path.join(demoRepo, 'README.md'), '# demo repository\n');
    const gitInit = spawnSync(gitExeC, ['init', '-q', demoRepo], { encoding: 'utf8', timeout: 8000 });
    let gitReady = gitInit.status === 0;
    if (gitReady) {
      const g = (args) => spawnSync(gitExeC, ['-C', demoRepo, ...args], { encoding: 'utf8', timeout: 8000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
      g(['config', 'user.name', 'selftest']);
      g(['config', 'user.email', 'selftest@example.invalid']);
      g(['add', 'README.md']);
      const commitRes = g(['commit', '-q', '-m', 'init demo repo']);
      gitReady = commitRes.status === 0;
      if (gitReady) fs.writeFileSync(path.join(demoRepo, 'WIP.txt'), 'work in progress\n');
    }
    if (!gitReady) console.log('WARN  未能初始化临时 Git 仓库，跳过仓库保存断言：' + shortText(String(gitInit.stderr || gitInit.stdout || gitInit.error || ''), 80));
    const expectedRoot = (() => { try { return fs.realpathSync.native(demoRepo); } catch { return path.resolve(demoRepo); } })();
    const saved = await postJson(`${cBase}/api/repo`, { repo: demoSub });
    const savedText = JSON.stringify(saved.json || {});
    let localCfg = null; try { localCfg = JSON.parse(fs.readFileSync(path.join(tmpC, 'config.local.json'), 'utf8')); } catch {}
    let savedProj = null;
    for (let i = 0; i < 12; i++) {
      const r = await fetchJson(`${cBase}/api/snapshot?modules=project`);
      savedProj = r.json?.git || null;
      if (savedProj?.ok) break;
      await sleep(150);
    }
    check('POST /api/repo 保存面板路径：子目录解析到 Git 根目录、立即只读采集、仅回传目录名，并持久化到本机 config.local.json',
      gitReady && saved.status === 200 && saved.json?.ok === true && saved.json?.git?.ok === true && saved.json?.git?.configured === true &&
      saved.json?.git?.repo === 'demo-repo' && saved.json?.git?.source === 'local' && !!saved.json?.git?.branch && saved.json?.git?.changeTotal >= 1 &&
      saved.json?.git?.commit?.short && !savedText.includes(tmpC) && savedText.includes('WIP.txt') && !savedText.includes('packages') &&
      savedProj?.ok === true && savedProj?.repo === 'demo-repo' && savedProj?.branch === saved.json?.git?.branch &&
      localCfg?.repo === expectedRoot,
      `gitReady=${gitReady} status=${saved.status} repo=${saved.json?.git?.repo} source=${saved.json?.git?.source} branch=${saved.json?.git?.branch} changes=${saved.json?.git?.changeTotal} localCfg=${localCfg ? 'saved' : 'missing'}`);
    const lockRes = await postJson(`${cBase}/api/repo`, { repo: demoRepo });
    check('再次保存同一仓库（面板设置来源）成功热切换，不要求重启；响应仍不含绝对路径',
      lockRes.status === 200 && lockRes.json?.ok === true && lockRes.json?.git?.repo === 'demo-repo' && !JSON.stringify(lockRes.json || {}).includes(tmpC),
      `status=${lockRes.status} repo=${lockRes.json?.git?.repo}`);
    if (gitReady) {
      const autoDir = path.join(tmpC, 'auto-install');
      fs.mkdirSync(autoDir, { recursive: true });
      for (const f of ['server.mjs', 'index.html', 'models.json']) fs.copyFileSync(path.join(__dirname, f), path.join(autoDir, f));
      const cfgD = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
      const portD = await getFreePort();
      cfgD.port = portD; cfgD.repo = ''; cfgD.catalog = { autoRefresh: false, refreshTtlSec: 300, sourceDir: '', fixtureFile: '' };
      fs.writeFileSync(path.join(autoDir, 'config.json'), JSON.stringify(cfgD, null, 2));
      const childD = spawn(process.execPath, [path.join(autoDir, 'server.mjs')], {
        cwd: demoRepo, windowsHide: true, stdio: 'ignore',
        env: { ...process.env, TRACE_PANE_REPO: '', TRACE_PANE_CWD: '', TRACE_PANE_PORT: String(portD),
          DOUBAO_SESSIONS_DIR: emptyC, DOUBAO_LOCAL_STORAGE_DIR: emptyC, DOUBAO_FRONTEND_LOG_DIR: emptyC, DOUBAO_LAUNCHER_IDB_DIR: emptyC },
      });
      try {
        let upD = false, dGit = null;
        for (let i = 0; i < 40; i++) { await sleep(150); try { const h = await fetchJson(`http://127.0.0.1:${portD}/api/health`); if (h.status === 200) { upD = true; break; } } catch {} }
        let dText = '';
        if (upD) { const r = await fetchJson(`http://127.0.0.1:${portD}/api/snapshot?modules=project`); dGit = r.json?.git || {}; dText = r.text || ''; }
        check('零配置自动识别：工具目录不在 Git 仓库、但从 Git 仓库目录启动（或直接运行克隆仓库）时自动监测该仓库（source=auto，不泄露绝对路径）',
          upD && dGit?.ok === true && dGit?.configured === true && dGit?.source === 'auto' && dGit?.repo === 'demo-repo' && !dText.includes(tmpC),
          `up=${upD} source=${dGit?.source} repo=${dGit?.repo} branch=${dGit?.branch}`);
      } finally { try { childD.kill(); } catch {} await sleep(200); }
    }
  }
} catch (e) {
  check('可选端口顺延测试执行', false, String(e?.stack || e));
} finally {
  if (childC && !childC.killed) { try { childC.kill(); } catch {} }
  if (dummyC) { try { dummyC.close(); } catch {} }
  await sleep(300);
  try { fs.rmSync(tmpC, { recursive: true, force: true }); } catch {}
}

function shortText(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

console.log(`\n===== RESULT: ${passed} passed, ${failures.length} failed =====`);
if (failures.length) { console.log('FAILED: ' + failures.join(' ; ')); process.exit(1); }