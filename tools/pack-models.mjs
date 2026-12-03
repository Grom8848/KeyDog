// 把 models/** 的 Live2D 资源打包成 renderer/models.bundle.js
// Electron 的 file:// 页面用 fetch 读本地文件会触发 CORS，改为脚本内嵌资源最稳。
// 用法: node tools/pack-models.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modelsDir = path.join(root, 'models');
const outFile = path.join(root, 'renderer', 'models.bundle.js');

if (!fs.existsSync(modelsDir)) {
  console.error('[pack-models] models/ 不存在，先运行 tools/build-models.mjs');
  process.exit(1);
}

function walk(dir, base) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out;
}

const manifestPath = path.join(modelsDir, 'manifest.json');
const manifest = fs.existsSync(manifestPath)
  ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  : {};
const all = walk(modelsDir, root);
// 只打包 model3.json 真正引用的资源，避免 atlas 与 textures 重复副本让 bundle 翻倍
const needed = new Set(['models/manifest.json']);
for (const rel of all.filter(p => p.toLowerCase().endsWith('.model3.json'))) {
  const baseDir = path.posix.dirname(rel);
  needed.add(rel);
  const setting = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  const refs = setting.FileReferences || {};
  for (const p of [refs.Moc, refs.DisplayInfo, ...(refs.Textures || [])]) {
    if (p) needed.add(path.posix.normalize(path.posix.join(baseDir, p)));
  }
  for (const extra of [refs.Physics, refs.Pose, refs.UserData]) {
    if (extra) needed.add(path.posix.normalize(path.posix.join(baseDir, extra)));
  }
}
const missingFiles = [...needed].filter(p => !fs.existsSync(path.join(root, p)));
if (missingFiles.length) {
  console.error('[pack-models] 缺失引用文件:', missingFiles.join(', '));
  process.exit(1);
}
const files = {};
for (const rel of [...needed].sort()) files[rel] = fs.readFileSync(path.join(root, rel)).toString('base64');

const breeds = Object.keys(manifest.breeds || manifest.models || manifest).filter(k => !['breeds', 'models'].includes(k));
let missing = 0;
for (const id of breeds) {
  const hit = all.some(p => p.toLowerCase() === `models/${id.toLowerCase()}/${id.toLowerCase()}.moc3`.toLowerCase());
  if (!hit) { console.warn('[pack-models] 缺少 .moc3:', id); missing++; }
}

fs.writeFileSync(outFile,
  '// 自动生成，勿手改。源：models/**。重新生成：node tools/pack-models.mjs\n' +
  'window.KeyDogModels = ' + JSON.stringify({ manifest, files }) + ';\n');
const kb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`[pack-models] ${needed.size} 个资源, ${breeds.length} 个犬种, 输出 ${kb} KB -> ${outFile}`);
if (missing) { console.error(`[pack-models] ${missing} 个犬种缺 .moc3`); process.exitCode = 1; }
