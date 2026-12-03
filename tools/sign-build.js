'use strict';
// 带签名的打包入口：npm run dist:signed
//
// 为什么要这一步：electron-builder 只有在 CSC_LINK / CSC_KEY_PASSWORD 存在时才会签名，
// 而环境变量在不同终端里很容易漏，打出来的包没签名自己也发现不了。
// 这个脚本负责：找到证书 → 传进环境变量 → 打包 → 逐个验证签名 → 打印结果。
//
// 证书来源（优先级从高到低）：
//   1. 环境变量 CSC_LINK（正式证书走这条，PFX 路径或 base64 均可）
//   2. build/codesign/keydog.pfx（tools/make-cert.ps1 生成的自签名证书）
// 没有证书时不假装成功：直接打未签名包，并明确说明 SmartScreen 会提示、以及怎么补。
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');
const SIGTOOL = path.join(
  os.homedir(), 'AppData', 'Local', 'electron-builder', 'Cache', 'winCodeSign',
  'winCodeSign-2.6.0', 'windows-10', 'x64', 'signtool.exe'
);
const DEV_PFX = path.join(ROOT, 'build', 'codesign', 'keydog.pfx');
const DEV_PASS = process.env.CSC_KEY_PASSWORD || 'keydog-dev';

function resolveCert() {
  if (process.env.CSC_LINK) {
    return { link: process.env.CSC_LINK, pass: process.env.CSC_KEY_PASSWORD || '', from: 'CSC_LINK' };
  }
  if (fs.existsSync(DEV_PFX)) {
    return { link: DEV_PFX, pass: DEV_PASS, from: 'build/codesign/keydog.pfx（自签名）' };
  }
  return null;
}

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  return r.status === 0;
}

function verify(file) {
  if (!fs.existsSync(SIGTOOL)) return { ok: null, why: '找不到 signtool' };
  const r = spawnSync(SIGTOOL, ['verify', '/pa', '/v', file], { encoding: 'utf8' });
  const out = (r.stdout || '') + (r.stderr || '');
  if (r.status === 0) return { ok: true, why: '签名有效（证书受信任）' };
  // 自签名证书没装进受信任根时，signtool 会报「证书链终止于不受信任的根」，
  // 但文件确实带了签名 —— 这正是自签名证书的预期表现，不算失败。
  if (/not trusted|0x800B0109|不受信任/i.test(out)) {
    return { ok: true, why: '已签名，证书为本机自签名（未装入受信任根，属预期）' };
  }
  if (/No signature found|未找到签名/i.test(out)) return { ok: false, why: '文件没有签名' };
  return { ok: false, why: out.split('\n').filter(Boolean).slice(-3).join(' ') };
}

const cert = resolveCert();
const env = { ...process.env };
if (cert) {
  env.CSC_LINK = cert.link;
  env.CSC_KEY_PASSWORD = cert.pass;
  console.log(`[sign] 使用证书：${cert.from}`);
} else {
  console.log('[sign] 未找到证书，将打出「未签名」安装包。');
  console.log('       消除 SmartScreen 需要受信任的代码签名证书（OV/EV）；');
  console.log('       本机自测可先跑：npm run dist:signed 之前执行 tools/make-cert.ps1');
}

// Node 20 起直接 spawn .cmd 会被安全策略拒绝（不带 shell 就 ENOENT），
// 所以这里走 electron-builder 的 JS 入口，路径不存在时退回 npx。
const cliJs = path.join(ROOT, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
const useCli = fs.existsSync(cliJs);
const ok = useCli
  ? run(process.execPath, [cliJs, '--win'], { env })
  : run('npx', ['electron-builder', '--win'], { env, shell: true });
if (!ok) {
  console.error('[sign] 打包失败');
  process.exit(1);
}

const version = require(path.join(ROOT, 'package.json')).version;
const installer = path.join(OUT, `KeyDog Setup ${version}.exe`);
const unpacked = path.join(OUT, 'win-unpacked', 'KeyDog.exe');
console.log('');
for (const f of [installer, unpacked]) {
  if (!fs.existsSync(f)) { console.log(`[sign] 缺少产物：${f}`); continue; }
  const v = verify(f);
  const size = fs.statSync(f).size;
  const label = path.basename(f);
  if (v.ok === true) console.log(`[sign] OK   ${label}  ${size} B — ${v.why}`);
  else if (v.ok === false) console.log(`[sign] FAIL ${label} — ${v.why}`);
  else console.log(`[sign] ?    ${label} — ${v.why}（跳过校验）`);
}
console.log('');
console.log('[sign] 提示：自签名证书只证明「文件由你签过且未被篡改」，不能消除 SmartScreen。');
console.log('       要让普通用户双击不报警，需要购买受信任的代码签名证书，');
console.log('       然后 CSC_LINK=<pfx路径> CSC_KEY_PASSWORD=<密码> npm run dist:signed');
