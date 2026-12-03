'use strict';
// 仅开发用：18 个犬种逐个加载校验（模型是否就绪、画面是否有内容、参数是否形变）。
// 用法：electron tools/model-check.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SPEC = require(path.join(ROOT, 'shared', 'spec.js'));
const { resolveExternal } = require('./external-deps.cjs');
const reqRaster = require(path.join(resolveExternal('svg-raster', 'SVG_RASTER_PATH'), 'node_modules', 'sharp'));
const BREEDS = Object.keys(SPEC.BREEDS);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 400, height: 340, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false }
  });
  const errors = [];
  win.webContents.on('console-message', (e, lvl, msg) => {
    if (lvl >= 2 && !/Security Warning|Content-Security|electronjs\.org|once the app|this app to|Policy set|For more info|will not show/.test(msg)) errors.push(msg);
  });
  const js = (c) => win.webContents.executeJavaScript(c, true);
  const png = async () => reqRaster(await win.capturePage().then(i => i.toPNG())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const rows = [];

  for (const breed of BREEDS) {
    await win.loadFile(path.join(ROOT, 'renderer', 'dev-param.html'), { query: { breed } });
    let ready = false, err = null;
    for (let i = 0; i < 60; i++) {
      const st = await js('window.__ready === true ? "ok" : (window.__err || "")');
      if (st === 'ok') { ready = true; break; }
      if (st) { err = st; break; }
      await new Promise(r => setTimeout(r, 200));
    }
    if (!ready) { rows.push({ breed, ok: false, why: err || 'timeout' }); continue; }

    const base = await png();
    // 画面上必须真的有东西（不是全透明），否则模型等于没加载
    let opaque = 0;
    for (let i = 3; i < base.data.length; i += 4) if (base.data[i] > 8) opaque++;

    await js(`window.__setParam('ParamAngleX', 30)`);
    await new Promise(r => setTimeout(r, 120));
    const moved = await png();
    let diff = 0;
    for (let i = 0; i < base.data.length; i += 4) {
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(moved.data[i + c] - base.data[i + c]));
      if (d > 12) diff++;
    }
    rows.push({ breed, ok: opaque > 5000 && diff > 500, opaque, diff });
  }

  const bad = rows.filter(r => !r.ok);
  console.log('MODEL_CHECK ' + JSON.stringify({ total: rows.length, bad: bad.map(b => b.breed), rows, errors }));
  app.exit(bad.length || errors.length ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
