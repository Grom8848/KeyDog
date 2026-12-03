'use strict';
// 开发工具依赖的外部目录解析：优先环境变量，其次仓库内/同级的 .tools/。
// 这样开源用户不必改代码里的绝对路径；仓库已内置生成好的模型，不重建可跳过。
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..');

function resolveExternal(name, envKey) {
  if (process.env[envKey]) return path.resolve(process.env[envKey]);
  const candidates = [
    path.join(REPO, '.tools', name),
    path.join(path.dirname(REPO), '.tools', name)
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (found) return found;
  throw new Error(
    `[KeyDog] 未找到 ${name}。请设置环境变量 ${envKey} 指向已安装的 ${name} 目录；` +
    '仓库已内置生成好的 .moc3 模型，若不重建模型可忽略。'
  );
}

module.exports = { resolveExternal };
