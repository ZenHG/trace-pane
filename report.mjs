#!/usr/bin/env node
/** Push custom task progress into the Local Session Monitor dashboard. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cfgPort = 47831;
let cfgAuto = false;
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  cfgPort = Number(cfg.port) || cfgPort;
  cfgAuto = cfg.portAutoIncrement === true;
} catch {}
const autoEnv = process.env.LOCAL_SESSION_MONITOR_PORT_AUTO;
const autoPort = autoEnv !== undefined && String(autoEnv).length
  ? /^(1|true|yes|on)$/i.test(String(autoEnv).trim())
  : cfgAuto;
let port = cfgPort;
if (autoPort && !process.env.LOCAL_SESSION_MONITOR_PORT) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(__dirname, 'run', 'server.port'), 'utf8'));
    if (Number(info.port) > 0) port = Number(info.port);
  } catch {}
}
if (process.env.LOCAL_SESSION_MONITOR_PORT) port = Number(process.env.LOCAL_SESSION_MONITOR_PORT);

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf('--' + name); return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined; };
const flag = (name) => args.includes('--' + name);

let payload;
if (flag('clear')) payload = { clear: true };
else if (opt('remove')) payload = { remove: opt('remove') };
else {
  const task = opt('task') || opt('title');
  if (!task) {
    console.error('Usage: node report.mjs --task "<title>" [--progress 0-100] [--stage "..."] [--detail "..."] [--status running|done|error] [--id id]');
    console.error('       node report.mjs --clear | --remove <id>');
    process.exit(2);
  }
  payload = { task };
  if (opt('progress') !== undefined) payload.progress = Number(opt('progress'));
  if (opt('stage') !== undefined) payload.stage = opt('stage');
  if (opt('detail') !== undefined) payload.detail = opt('detail');
  if (opt('status') !== undefined) payload.status = opt('status');
  if (opt('id') !== undefined) payload.id = opt('id');
}

try {
  const r = await fetch(`http://127.0.0.1:${port}/api/push`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Session-Monitor': '1' }, body: JSON.stringify(payload),
  });
  const j = await r.json();
  console.log(JSON.stringify(j));
  // 不调用 process.exit()：让 stdout 管道自然 flush，避免 Windows 下子进程被父进程同步读取时偶发异常退出码
  process.exitCode = j.ok ? 0 : 1;
} catch (e) {
  console.error('local-session-monitor not reachable: ' + (e.message || e));
  process.exitCode = 1;
}
