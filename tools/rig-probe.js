'use strict';
// 探针：动作进行中每 150ms 读一次 .rig 的实际 transform 矩阵，看旋转到底有没有发生。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SPEC = require(path.join(ROOT, 'shared', 'spec.js'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 300, height: 348, show: false, frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'shot-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false
    }
  });
  const js = (c) => win.webContents.executeJavaScript(c);
  await win.loadFile(path.join(ROOT, 'renderer', 'dog.html'));
  await js('window.__shot.init()');
  await sleep(1200);
  const probe = `(() => {
    const r = document.querySelector('.rig');
    if (!r) return { err: 'no .rig' };
    const cs = getComputedStyle(r);
    const m = new DOMMatrixReadOnly(cs.transform === 'none' ? '' : cs.transform);
    const deg = Math.atan2(m.b, m.a) * 180 / Math.PI;
    return { deg: +deg.toFixed(1), scaleX: +m.a.toFixed(2), scaleY: +m.d.toFixed(2), e: +m.e.toFixed(1), f: +m.f.toFixed(1), inline: (r.getAttribute('style')||'').slice(0, 120) };
  })()`;
  console.log('IDLE ' + JSON.stringify(await js(probe)));

  for (const act of ['spin', 'circle', 'stretch', 'playBow']) {
    await sleep(2800);
    await js(`window.__shot.emit('action', { action: ${JSON.stringify(act)} })`);
    const dur = SPEC.ACTIONS[act].duration;
    const rows = [];
    for (let i = 1; i <= 6; i++) {
      await sleep(Math.round(dur / 7));
      const p = await js(probe);
      rows.push(`p${i} deg=${p.deg} sx=${p.scaleX} sy=${p.scaleY}`);
    }
    console.log(`ACT ${act}: ${rows.join(' | ')}`);
    console.log(`     inline: ${(await js(probe)).inline}`);
  }
  app.exit(0);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
