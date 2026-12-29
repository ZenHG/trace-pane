#!/usr/bin/env node
/**
 * Build the self-contained Doubao custom-skill package for Trace Pane.
 * Zero dependencies; run with `node pack.mjs` or `npm run pack`.
 *
 * Outputs (both git-ignored):
 *   dist/trace-pane/                         flat skill folder (SKILL.md at its root)
 *   dist/trace-pane-skill-V<ver>.zip         same files at the ZIP root, ready for upload
 * Version comes from package.json; server.mjs / UI / docs must match (hygiene.mjs verifies).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
if (!pkg || typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version)) {
  console.error('[pack] package.json has no valid semver version');
  process.exit(1);
}
const VERSION = 'V' + pkg.version;
const ZIP_NAME = `trace-pane-skill-${VERSION}.zip`;
const serverSource = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
if (!serverSource.includes(`const VERSION = '${pkg.version}';`)) {
  console.error(`[pack] server.mjs VERSION does not match package.json ${pkg.version}`);
  process.exit(1);
}

// The 17 delivered skill files, in package order. Keep in sync with RELEASE_MANIFEST.md.
const SKILL_FILES = [
  'SKILL.md',
  'server.mjs',
  'index.html',
  'models.json',
  'config.json',
  'launch.ps1',
  'stop.ps1',
  'install-autostart.ps1',
  'uninstall-autostart.ps1',
  'report.mjs',
  'selftest.mjs',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  '.gitignore',
  'RELEASE_MANIFEST.md',
  'assets/icon.png',
];

const missing = SKILL_FILES.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
if (missing.length) {
  console.error(`[pack] missing skill files: ${missing.join(', ')}`);
  process.exit(1);
}

// ---------------------------------------------------------------- CRC32 + minimal ZIP writer
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear());
  const time = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | (Math.floor(d.getSeconds() / 2) & 0x1F);
  const date = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { time, date };
}
function buildZip(entries, when) {
  const { time, date } = dosDateTime(when);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 file names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

// ---------------------------------------------------------------- write folder + zip
const distDir = path.join(ROOT, 'dist');
const pkgDir = path.join(distDir, 'trace-pane');
const zipPath = path.join(distDir, ZIP_NAME);
fs.rmSync(pkgDir, { recursive: true, force: true });
fs.mkdirSync(pkgDir, { recursive: true });
// Remove archives from older versions so dist/ only carries the current package.
for (const name of fs.readdirSync(distDir)) {
  if (/^trace-pane-skill-.*\.zip$/i.test(name) && name !== ZIP_NAME) fs.rmSync(path.join(distDir, name), { force: true });
}
for (const rel of SKILL_FILES) {
  const dest = path.join(pkgDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(ROOT, rel), dest);
}
const entries = SKILL_FILES.map((rel) => ({ name: rel, data: fs.readFileSync(path.join(ROOT, rel)) }));
const zipBuf = buildZip(entries, new Date());
fs.writeFileSync(zipPath, zipBuf);

// ---------------------------------------------------------------- verify the result
const unpackedBytes = entries.reduce((n, e) => n + e.data.length, 0);
let bad = 0;
for (const rel of SKILL_FILES) {
  const a = fs.readFileSync(path.join(ROOT, rel));
  const b = fs.readFileSync(path.join(pkgDir, rel));
  if (!a.equals(b)) { bad += 1; console.error(`[pack] copy mismatch: ${rel}`); }
}
if (bad) process.exit(1);
console.log(`[pack] skill folder: ${pkgDir}`);
console.log(`[pack] skill zip:    ${zipPath}`);
console.log(`[pack] files=${SKILL_FILES.length} unpackedBytes=${unpackedBytes} zipBytes=${zipBuf.length}`);