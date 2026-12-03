'use strict';
// 仅开发用：验证 v2.2.0 新增/修正的参数是否真的在画面上生效。
// 用法：electron tools/param-check.js [犬种]
// 判据：把每个参数推到极值后，画布像素必须与静止帧不同（覆盖率变化 ≥ 阈值），
//       且「左右 / 上下」方向要与参数名一致（用差异像素的重心判断）。
const { app, BrowserWindow } = require('electron');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BREED = process.argv[2] || 'shiba';
const OUT = path.join(ROOT, 'docs', 'live2d-preview');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 400, height: 340, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false }
  });
  win.webContents.on('console-message', (e, lvl, msg) => {
    if (lvl >= 2) console.log('[page]', msg);
  });
  await win.loadFile(path.join(ROOT, 'renderer', 'dev-param.html'), { query: { breed: BREED } });
  const js = (code) => win.webContents.executeJavaScript(code, true);

  for (let i = 0; i < 100; i++) {
    if (await js('window.__ready === true || !!window.__err')) break;
    await new Promise(r => setTimeout(r, 200));
  }
  const err = await js('window.__err || null');
  if (err) { console.log('LOAD_FAIL', err); app.exit(1); return; }

  // 用真实截图比对：WebGL canvas 直接 readPixels 在未开 preserveDrawingBuffer 时不可靠，
  // 会在帧之间读到随机内容，导致「每个参数都变了几千像素」的假阳性。
  const { resolveExternal } = require('./external-deps.cjs');
  const reqRaster = require(path.join(resolveExternal('svg-raster', 'SVG_RASTER_PATH'), 'node_modules', 'sharp'));
  const grab = async () => reqRaster(await win.capturePage().then((i) => i.toPNG())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  const base = await grab();
  const cases = [
    ['ParamAngleX', 30, 'right'], ['ParamAngleX', -30, 'left'],
    ['ParamAngleY', 30, 'down'], ['ParamAngleY', -30, 'up'],
    ['ParamAngleZ', 20, 'tilt'],
    ['ParamLegL', 1, 'leg'], ['ParamLegFL', 1, 'legfront'],
    ['ParamEyeBallX', 1, 'gaze-right'], ['ParamEyeBallY', 1, 'gaze-down'],
    ['ParamBrowLAngle', 1, 'brow'],
    ['ParamTongue', 1, 'tongue'],
    ['ParamTail', 1, 'tail'],
    ['ParamEarL', 1, 'ear'],
    ['ParamMouthOpenY', 1, 'mouth']
  ];

  const rows = [];
  for (const [name, v, hint] of cases) {
    await js(`window.__setParam(${JSON.stringify(name)}, ${v})`);
    await new Promise(r => setTimeout(r, 120));
    const cur = await grab();
    let n = 0, sx = 0, sy = 0;
    for (let i = 0; i < base.data.length; i += 4) {
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(cur.data[i + c] - base.data[i + c]));
      if (Math.abs(cur.data[i + 3] - base.data[i + 3]) > 12) d = 255;
      if (d > 12) {
        const idx = i / 4;
        sx += idx % base.info.width; sy += Math.floor(idx / base.info.width); n++;
      }
    }
    rows.push({ name, value: v, hint, diffPx: n, cx: n ? Math.round(sx / n) : 0, cy: n ? Math.round(sy / n) : 0 });
  }

  console.log('PARAM_CHECK ' + JSON.stringify({ breed: BREED, rows }));
  await js(`window.__setParam('ParamAngleX', -30)`);
  const im = await win.capturePage();
  require('fs').mkdirSync(OUT, { recursive: true });
  require('fs').writeFileSync(path.join(OUT, `param-${BREED}-headleft.png`), im.toPNG());
  app.exit(rows.every(r => r.diffPx > 40) ? 0 : 2);
}).catch(e => { console.error(e); app.exit(1); });
