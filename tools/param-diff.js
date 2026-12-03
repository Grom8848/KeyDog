'use strict';
// 仅开发用：在 dev-param.html（只加载模型、不跑动画）上量化参数 → 画面位移，
// 用来确认参数语义有没有接反。
const { app, BrowserWindow } = require('electron');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PARAMS = process.argv.slice(2).length ? process.argv.slice(2)
  : ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamBodyAngleZ', 'ParamTail', 'ParamEarL', 'ParamEarR', 'ParamMouthOpenY'];

function diffStats(img, base) {
  const a = img.getBitmap(), b = base.getBitmap();
  const w = img.getSize().width, h = img.getSize().height;
  let sx = 0, sy = 0, n = 0, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      if (d > 24) {
        sx += x; sy += y; n++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (!n) return { n: 0 };
  return { n, cx: +(sx / n).toFixed(1), cy: +(sy / n).toFixed(1), bbox: [minX, minY, maxX, maxY] };
}

// 在指定区域内做平移配准：找出让两张图最对齐的 (dx,dy)，用来说明「画面整体往哪挪」
function bestShift(img, base, region) {
  const a = img.getBitmap(), b = base.getBitmap();
  const w = img.getSize().width, h = img.getSize().height;
  const [x0, y0, x1, y1] = region;
  let best = null;
  for (let dy = -16; dy <= 16; dy += 1) {
    for (let dx = -16; dx <= 16; dx += 1) {
      let cost = 0, n = 0;
      for (let y = y0; y < y1; y += 2) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let x = x0; x < x1; x += 2) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const i = (y * w + x) * 4, j = (yy * w + xx) * 4;
          cost += Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2]);
          n++;
        }
      }
      if (!n) continue;
      cost /= n;
      if (!best || cost < best.cost) best = { dx, dy, cost: +cost.toFixed(2) };
    }
  }
  return best;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 288, height: 244, show: false, frame: false, resizable: false,
    backgroundColor: '#9aa0a6', useContentSize: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.webContents.on('console-message', (e, lvl, msg) => { if (lvl >= 2) console.log('[page]', msg); });
  await win.loadFile(path.join(ROOT, 'renderer', 'dev-param.html'));
  const ok = await win.webContents.executeJavaScript(`new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      if (window.__ready) resolve(true);
      else if (window.__err || Date.now() - t0 > 15000) resolve(false);
      else setTimeout(tick, 100);
    };
    tick();
  })`);
  if (!ok) { console.log('MODEL_NOT_READY', await win.webContents.executeJavaScript('window.__err')); app.exit(2); return; }

  await win.webContents.executeJavaScript('window.__setParam(null, 0)');
  await new Promise(r => setTimeout(r, 250));
  const base = await win.capturePage();

  for (const p of PARAMS) {
    await win.webContents.executeJavaScript(`window.__setParam(${JSON.stringify(p)}, 1)`);
    await new Promise(r => setTimeout(r, 250));
    const img = await win.capturePage();
    const st = diffStats(img, base);
    const head = bestShift(img, base, [30, 12, 258, 125]);
    console.log(p.padEnd(16), 'diff=' + st.n, 'headShift=' + JSON.stringify(head));
    await win.webContents.executeJavaScript('window.__setParam(null, 0)');
    await new Promise(r => setTimeout(r, 150));
  }
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
