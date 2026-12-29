#!/usr/bin/env node
/**
 * Offline open-source hygiene gate for Trace Pane.
 * Zero dependencies; run with `node hygiene.mjs` or `npm run hygiene`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const coreFiles = [
  'server.mjs', 'index.html', 'models.json', 'config.json', 'launch.ps1', 'stop.ps1',
  'install-autostart.ps1', 'uninstall-autostart.ps1', 'report.mjs', 'selftest.mjs',
  'SKILL.md', 'README.md', 'CHANGELOG.md', 'LICENSE', '.gitignore', 'RELEASE_MANIFEST.md',
  'assets/icon.png',
];
const governanceFiles = [
  'README.en.md', 'SECURITY.md', 'LICENSING.md', 'THIRD_PARTY_NOTICES.md', 'CONTRIBUTING.md', 'package.json',
  'hygiene.mjs', 'pack.mjs', '.gitattributes', '.github/workflows/ci.yml', '.githooks/pre-commit',
  '.github/ISSUE_TEMPLATE/bug_report.yml', '.github/ISSUE_TEMPLATE/feature_request.yml',
  '.github/ISSUE_TEMPLATE/config.yml', '.github/pull_request_template.md',
];
const skipDirs = new Set(['.git', 'dist', 'state', 'logs', 'run', 'node_modules', 'dev-local', '.workbuddy-ai']);
const textExt = new Set(['.md', '.mjs', '.js', '.cjs', '.json', '.html', '.ps1', '.yml', '.yaml', '.txt', '.sh', '']);

// Same encoded lists used by the self-test guards, kept base64 at rest so this
// file does not reintroduce forbidden terms or local identifiers.
const SCRUB_RE = new RegExp(Buffer.from('XGIoPzphbnRpZ3Jhdml0eXxhbnRpW1xzXy1dP2dyYXZpdHl8YWd5Wy1fXT9kYXJ0fGFneXxnZW1pbml8Y2xhdWRlfG9wZW5haXxvcGVuW1xzXy1dP2FpfGNoYXRncHR8Z3B0fGFudGhyb3BpY3xjb3BpbG90fGNvZGV4fHdpbmRzdXJmKVxifOWklumDqOWPguiAg3zlpJbpg6jkvJror5185aSW6YOo5qih5Z6LfOWPguiAg+aPkuS7tnzlpJbpg6jmj5Lku7Y=', 'base64').toString('utf8'), 'i');
const PRIVACY_RE = new RegExp(Buffer.from('QWRtaW5pc3RyYXRvcnxQcm9maWxlIDR8bmV4dF9nYW1lX3NlZWQ=', 'base64').toString('utf8'), 'i');
const SECRET_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{20,}["']/i;

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' && dir === ROOT) continue;
    if (ent.isDirectory()) {
      if (skipDirs.has(ent.name)) continue;
      walk(path.join(dir, ent.name), out);
    } else {
      const rel = path.relative(ROOT, path.join(dir, ent.name)).replace(/\\/g, '/');
      const ext = path.extname(ent.name).toLowerCase();
      if (textExt.has(ext)) out.push(rel);
    }
  }
  return out;
}

// 1. Required files
const missingAll = [...coreFiles, ...governanceFiles].filter((f) => !fs.existsSync(path.join(ROOT, f)));
check(`Required files exist (${coreFiles.length} skill files + ${governanceFiles.length} governance files)`, missingAll.length === 0, missingAll.join(', '));

// 2. No stray secret/env files in tracked scope
const stray = fs.readdirSync(ROOT).filter((n) => /^\.env(?:\.|$)/i.test(n) || /\.(?:pem|key)$/i.test(n));
check('No .env or private key files at repository root', stray.length === 0, stray.join(', '));

// 3. SKILL.md metadata
const skillText = fs.existsSync(path.join(ROOT, 'SKILL.md')) ? read('SKILL.md') : '';
const fmMatch = skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
const fm = fmMatch ? fmMatch[1] : '';
const nameMatch = fm.match(/^name:\s*(.+)$/m);
const descMatch = fm.match(/^description:\s*(.+)$/m);
const desc = descMatch ? descMatch[1].trim() : '';
check('SKILL.md frontmatter name=trace-pane and description 1–300 chars',
  nameMatch?.[1]?.trim() === 'trace-pane' && desc.length >= 1 && [...desc].length <= 300,
  `name=${nameMatch?.[1]?.trim() || '—'} descriptionLen=${[...desc].length}`);
check('SKILL.md includes unofficial notice', /非官方/.test(skillText) && /未获.*授权|无关联/.test(skillText));
// Doubao skill display metadata: display_name / display_description / icon (512x512 PNG/JPG, <= 500KB)
const displayName = fm.match(/^\s+display_name:\s*(.+)$/m)?.[1]?.trim() || '';
const displayDesc = fm.match(/^\s+display_description:\s*(.+)$/m)?.[1]?.trim() || '';
const iconRel = fm.match(/^\s+icon:\s*(.+)$/m)?.[1]?.trim() || '';
const iconPath = iconRel.startsWith('./') ? path.join(ROOT, iconRel.slice(2)) : '';
const iconBuf = iconPath && fs.existsSync(iconPath) ? fs.readFileSync(iconPath) : null;
const pngOk = !!iconBuf && iconBuf.length >= 24 && iconBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const iconW = pngOk ? iconBuf.readUInt32BE(16) : 0;
const iconH = pngOk ? iconBuf.readUInt32BE(20) : 0;
check('SKILL.md display metadata (display_name/display_description) and icon (PNG 512×512, ≤500KB)',
  displayName.length >= 1 && [...displayName].length <= 128 && displayDesc.length >= 1 && [...displayDesc].length <= 300 &&
  iconRel === './assets/icon.png' && pngOk && iconW === 512 && iconH === 512 && iconBuf.length <= 500 * 1024,
  `display_name=${displayName || '—'} icon=${iconRel || '—'} ${iconW}x${iconH} ${iconBuf ? iconBuf.length : 0} bytes`);

// 4. Bilingual README and required sections
const readmeZh = fs.existsSync(path.join(ROOT, 'README.md')) ? read('README.md') : '';
const readmeEn = fs.existsSync(path.join(ROOT, 'README.en.md')) ? read('README.en.md') : '';
check('README.md and README.en.md cross-link each other',
  readmeZh.includes('(README.en.md)') && readmeEn.includes('(README.md)'));
check('README.md contains Chinese install, port, security, and hygiene sections',
  ['## 安装（推荐：上传为豆包技能）', '### 端口选择与占用', '## 安全与隐私', '## 发布与开源卫生', '## 自检'].every((h) => readmeZh.includes(h)));
check('README.en.md contains English install, port, security, and hygiene sections',
  ['## Install (recommended: upload as a Doubao skill)', '### Port selection and conflicts', '## Security and privacy', '## Release and open-source hygiene', '## Self-test'].every((h) => readmeEn.includes(h)));
check('README documents default fixed port plus optional bounded port fallback and run/server.port discovery',
  readmeZh.includes('不会自动顺延') && /does not auto-increment|does not auto-shift/i.test(readmeEn) &&
  readmeZh.includes('TRACE_PANE_PORT') && readmeEn.includes('TRACE_PANE_PORT') &&
  readmeZh.includes('portAutoIncrement') && readmeEn.includes('portAutoIncrement') &&
  readmeZh.includes('run\\server.port') && readmeEn.includes('run\\server.port'));

// 5. License, security, contribution docs
const licenseText = fs.existsSync(path.join(ROOT, 'LICENSE')) ? read('LICENSE') : '';
const licensingText = fs.existsSync(path.join(ROOT, 'LICENSING.md')) ? read('LICENSING.md') : '';
const securityText = fs.existsSync(path.join(ROOT, 'SECURITY.md')) ? read('SECURITY.md') : '';
const contributingText = fs.existsSync(path.join(ROOT, 'CONTRIBUTING.md')) ? read('CONTRIBUTING.md') : '';
check('LICENSE is MIT with copyright line', /^MIT License\s*\n\s*\nCopyright \(c\) \d{4} /.test(licenseText));
check('LICENSING.md documents MIT scope and zero runtime dependencies',
  licensingText.includes('MIT') && /Zero runtime npm dependencies/i.test(licensingText));
check('SECURITY.md contains private vulnerability reporting and scope',
  /Report a vulnerability/i.test(securityText) && /127\.0\.0\.1/.test(securityText) && /自动保温|keep-warm/i.test(securityText));
check('README / SKILL / LICENSING document neutral naming and trademark boundary',
  readmeZh.includes('与字节跳动、豆包官方无关联') && readmeZh.includes('不使用豆包/Doubao 作为产品名') &&
  /not affiliated/i.test(readmeEn) && readmeEn.includes('repository names stay neutral') &&
  skillText.includes('产品名与仓库名保持中性') && licensingText.includes('Trademark boundary'));
check('CONTRIBUTING.md describes verification commands and zero-dependency rule',
  contributingText.includes('npm run check') && contributingText.includes('npm run hygiene') && /zero-runtime-dependency/i.test(contributingText));

// 6. Package and config hygiene
let pkg = null;
try { pkg = JSON.parse(read('package.json')); } catch {}
check('package.json: private, MIT, ESM, zero dependencies, check/hygiene/pack scripts',
  !!pkg && pkg.private === true && pkg.license === 'MIT' && pkg.type === 'module' &&
  Object.keys(pkg.dependencies || {}).length === 0 && !pkg.devDependencies &&
  !!pkg.scripts?.check && !!pkg.scripts?.hygiene && !!pkg.scripts?.test && !!pkg.scripts?.pack);
let cfg = null;
try { cfg = JSON.parse(read('config.json')); } catch {}
check('config.json defaults ship with empty repo', !!cfg && cfg.repo === '');

// 7. Ignore and line-ending rules
const gitignore = read('.gitignore');
const ignoreNeeds = ['state/', 'logs/', 'run/', 'dist/', 'dev-local/', 'screenshots/', 'node_modules/', '.env', 'config.local.json', '*.zip', '*.log'];
check('.gitignore covers runtime state, local dev docs, build output, logs, dependencies, secrets, and archives',
  ignoreNeeds.every((p) => gitignore.split(/\r?\n/).some((line) => line.trim() === p)));
const gitattributes = fs.existsSync(path.join(ROOT, '.gitattributes')) ? read('.gitattributes') : '';
check('.gitattributes normalizes text files to LF', /^\*\s+text=auto\s+eol=lf\s*$/m.test(gitattributes));

// 8. CHANGELOG and RELEASE_MANIFEST consistency + version sync (package.json is the release version source)
const changelog = exists('CHANGELOG.md') ? read('CHANGELOG.md') : '';
const manifest = exists('RELEASE_MANIFEST.md') ? read('RELEASE_MANIFEST.md') : '';
const pkgVersion = typeof pkg?.version === 'string' ? pkg.version.trim() : '';
const displayVersion = `V${pkgVersion}`;
const zipName = `trace-pane-skill-${displayVersion}.zip`;
const serverText = exists('server.mjs') ? read('server.mjs') : '';
const indexText = exists('index.html') ? read('index.html') : '';
const packText = exists('pack.mjs') ? read('pack.mjs') : '';
check('Version is synchronized across package.json / server.mjs / index.html / pack.mjs / SKILL.md / README / CHANGELOG / RELEASE_MANIFEST / SECURITY',
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkgVersion) &&
  serverText.includes(`const VERSION = '${pkgVersion}';`) &&
  indexText.includes(`id="verTag">${displayVersion}</span>`) &&
  packText.includes("'V' + pkg.version") &&
  skillText.includes(`Trace Pane · ${displayVersion}`) &&
  readmeZh.includes(`（${displayVersion}）`) && readmeZh.includes(zipName) &&
  readmeEn.includes(`(${displayVersion})`) && readmeEn.includes(zipName) &&
  changelog.includes(`## ${displayVersion}`) &&
  manifest.includes(zipName) &&
  securityText.includes(displayVersion),
  `package=${pkgVersion} · display=${displayVersion} · ${zipName}`);
check('RELEASE_MANIFEST.md keeps the 17-file flat skill package and lists governance files',
  manifest.includes('17 个交付文件') && manifest.includes('assets/icon.png') && manifest.includes('README.en.md') && manifest.includes('SECURITY.md') && manifest.includes('hygiene.mjs') &&
  manifest.includes('pack.mjs') && manifest.includes('pull_request_template.md') && manifest.includes('bug_report.yml'));

// 8b. Repository governance workflow: CI, issue templates, PR template, neutral attribution and third-party notice
const ciText = exists('.github/workflows/ci.yml') ? read('.github/workflows/ci.yml') : '';
check('CI workflow runs offline check + hygiene gates (self-test stays host-specific and is not run in CI)',
  /uses:\s*actions\/checkout@v4/.test(ciText) && /uses:\s*actions\/setup-node@v4/.test(ciText) &&
  /run:\s*npm run check/.test(ciText) && /run:\s*npm run hygiene/.test(ciText) && !/selftest\.mjs/.test(ciText));
const bugTpl = exists('.github/ISSUE_TEMPLATE/bug_report.yml') ? read('.github/ISSUE_TEMPLATE/bug_report.yml') : '';
const featTpl = exists('.github/ISSUE_TEMPLATE/feature_request.yml') ? read('.github/ISSUE_TEMPLATE/feature_request.yml') : '';
const issueCfg = exists('.github/ISSUE_TEMPLATE/config.yml') ? read('.github/ISSUE_TEMPLATE/config.yml') : '';
const prTpl = exists('.github/pull_request_template.md') ? read('.github/pull_request_template.md') : '';
check('Issue/PR templates exist and capture privacy, test, version, and estimate-honesty checks',
  /name:\s*Bug report/.test(bugTpl) && /Privacy/.test(bugTpl) && /SECURITY\.md/.test(bugTpl) &&
  /name:\s*Feature request/.test(featTpl) && /zero runtime npm dependencies/i.test(featTpl) &&
  /blank_issues_enabled:\s*true/.test(issueCfg) && !/https?:\/\//.test(issueCfg) &&
  /npm run check/.test(prTpl) && /npm run hygiene/.test(prTpl) && /selftest\.mjs/.test(prTpl) &&
  /version/i.test(prTpl) && /estimate|估算/i.test(prTpl) && /17 flat files/.test(prTpl));
const noticesText = exists('THIRD_PARTY_NOTICES.md') ? read('THIRD_PARTY_NOTICES.md') : '';
check('LICENSE uses neutral attribution with third-party rights notice',
  /^Copyright \(c\) \d{4} trace-pane contributors$/m.test(licenseText) &&
  /THIRD_PARTY_NOTICES\.md/.test(licensingText) && /THIRD_PARTY_NOTICES\.md/.test(manifest) &&
  /不主张/.test(noticesText) && /issues/.test(noticesText));
const REAL_REPO = 'https://github.com/ZenHG/trace-pane';
const forgeUrls = (contributingText + securityText).match(/https?:\/\/(?:github\.com|gitlab\.com|gitee\.com)[^\s)\]"'>，。；]*/gi) || [];
check('CONTRIBUTING and SECURITY reference only the verified repository URL',
  forgeUrls.length > 0 && forgeUrls.every((u) => u.startsWith(REAL_REPO)) &&
  /private vulnerability reporting|私有漏洞报告/i.test(contributingText + securityText) &&
  /git remote/.test(contributingText));
// Docs link convention: a bare URL immediately followed by CJK punctuation gets swallowed by GitHub's autolinker.
const mdFiles = walk(ROOT).filter((f) => f.toLowerCase().endsWith('.md'));
const badLinks = [];
for (const f of mdFiles) {
  const raw = fs.readFileSync(path.join(ROOT, f), 'utf8');
  // Ignore fenced code blocks and inline code: URLs shown as code examples are not rendered as links.
  const text = raw.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/g)) {
    if (/[^\x00-\x7F]/.test(m[0])) badLinks.push(`${f}: ${m[0].slice(0, 80)}`);
  }
}
check(`All Markdown bare URLs are not adjacent to non-ASCII punctuation (${mdFiles.length} files)`, badLinks.length === 0, badLinks.join(' | '));
// Local dev docs must stay ignored: dev-local/ is not a delivered file and must not be tracked.
let trackedLocal = '';
try { trackedLocal = execFileSync('git', ['ls-files', '--', 'dev-local'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch {}
check('Local dev docs (dev-local/) are git-ignored and untracked', gitignore.split(/\r?\n/).some((l) => l.trim() === 'dev-local/') && !trackedLocal && !coreFiles.some((f) => f.startsWith('dev-local')));
// Open-source README stays user-facing: no local paths or raw test tallies.
check('README does not leak local machine paths or raw test tallies',
  !/[A-Z]:\\\\?(?:Users|trace-pane)|\b\d+\s+passed|Profile\s+4/i.test(readmeZh) &&
  !/[A-Z]:\\\\?(?:Users|trace-pane)|\b\d+\s+passed|Profile\s+4/i.test(readmeEn));

// 9. Scan all repository text files (excluding runtime/build dirs) for privacy/forbidden residue
function exists(rel) { return fs.existsSync(path.join(ROOT, rel)); }
const textFiles = walk(ROOT);
const dirty = textFiles.filter((f) => SCRUB_RE.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
check(`Forbidden residue scan across repository text files (${textFiles.length} files)`, dirty.length === 0, dirty.join(', '));
const privacyHits = textFiles.filter((f) => PRIVACY_RE.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
check(`Privacy pattern scan across repository text files (${textFiles.length} files)`, privacyHits.length === 0, privacyHits.join(', '));
const longIdHits = textFiles.filter((f) => /\b\d{15,}\b/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
check('No 15+ digit numeric-looking session/message IDs in repository text files', longIdHits.length === 0, longIdHits.join(', '));
const secretHits = textFiles.filter((f) => SECRET_RE.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
check('No private key blocks or hard-coded secret literals in repository text files', secretHits.length === 0, secretHits.join(', '));

console.log(`\n===== HYGIENE RESULT: ${passed} passed, ${failed} failed =====`);
if (failed) {
  console.error('Failed checks: ' + failures.join('; '));
  process.exitCode = 1;
}