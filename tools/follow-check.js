'use strict';
// 仅开发用：验证「鼠标在左/右 → 头跟着动」这条完整链路。
// 走的是真实渲染页：dog.js 的弹簧 → l2d.set(语义) → UNIT 量纲换算 → 模型 warp 平移。
// 用法：electron tools/follow-check.js [犬种]
const { app, BrowserWindow } = require('electron');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const BREED = process.argv[2] || 'shiba';
const { resolveExternal } = require('./external-deps.cjs');
const reqRaster = require(path.join(resolveExternal('svg-raster', 'SVG_RASTER_PATH'), 'node_modules', 'sharp'));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 340, height: 400, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'shot-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false
    }
  });
  const errors = [];
  win.webContents.on('console-message', (e, lvl, msg) => {
    if (lvl >= 3 && !/Security Warning|Content-Security|electronjs\.org|once the app|this app to|Policy set|For more info|will not show/.test(msg)) errors.push(msg);
  });
  await win.loadFile(path.join(ROOT, 'renderer', 'dog.html'), { query: { } });
  const js = (c) => win.webContents.executeJavaScript(c, true);
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const shot = async () => reqRaster(await win.capturePage().then(i => i.toPNG())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  // 用默认外观（不改色）→ auto 走 Live2D
  await js(`(() => {
    const d = Object.assign({}, window.__shot.dog, { breed: ${JSON.stringify(BREED)}, renderer: 'auto',
      coat: 0, coatColor: null, belly: 1, eye: null, collar: null, blush: true, partColors: {} });
    window.__shot.dog = d;
    window.__shot.emit('dog-init', { dog: d, settings: window.__shot.settings });
  })()`);

  let on = false;
  for (let i = 0; i < 60; i++) {
    on = await js(`document.getElementById('dog').classList.contains('live2d-on')`);
    if (on) break;
    await wait(300);
  }
  if (!on) { console.log('FOLLOW_CHECK ' + JSON.stringify({ ok: false, why: 'live2d not ready', errors })); app.exit(1); return; }

  const box = await js(`(() => { const r = document.getElementById('dog').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);

  // 鼠标在狗左侧 / 右侧（屏幕坐标），各让弹簧收敛 1.6 秒
  const put = async (sx) => {
    await js(`window.__shot.emit('mouse-pos', { x: ${sx}, y: ${box.y + box.h * 0.5} })`);
    await wait(1600);
    return shot();
  };
  const left = await put(box.x - 260);
  const right = await put(box.x + box.w + 260);

  // 差异重心：头在左/右两个状态下，变化应该集中在头部且左右分明
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < left.data.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(left.data[i + c] - right.data[i + c]));
    if (d > 12) { const idx = i / 4; sx += idx % left.info.width; sy += Math.floor(idx / left.info.width); n++; }
  }
  const cx = n ? Math.round(sx / n) : 0, cy = n ? Math.round(sy / n) : 0;
  const ok = n > 400;
  console.log('FOLLOW_CHECK ' + JSON.stringify({ breed: BREED, ok, diffPx: n, center: [cx, cy], size: [left.info.width, left.info.height], errors }));
  require('fs').mkdirSync(path.join(ROOT, 'docs', 'live2d-preview'), { recursive: true });
  await reqRaster(left.data, { raw: { width: left.info.width, height: left.info.height, channels: 4 } })
    .png().toFile(path.join(ROOT, 'docs', 'live2d-preview', `follow-${BREED}-left.png`));
  await reqRaster(right.data, { raw: { width: right.info.width, height: right.info.height, channels: 4 } })
    .png().toFile(path.join(ROOT, 'docs', 'live2d-preview', `follow-${BREED}-right.png`));
  app.exit(ok ? 0 : 2);
}).catch(e => { console.error(e); app.exit(1); });
