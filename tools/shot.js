'use strict';
// 仅开发用：离屏渲染 dog.html / settings.html 并截图，用来检查画面与交互状态。
// 用法：electron tools/shot.js [输出名] [模式] [犬种]
//   模式：l2d | svg | speech | still | settings
//   SHOT_BREED=corgi SHOT_COAT=#f7f4ec SHOT_BG=#9aa0a6 electron tools/shot.js out l2d
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'live2d-preview');
const NAME = process.argv[2] || 'shot';
const MODE = process.argv[3] || 'l2d';
const BG = process.env.SHOT_BG || '#9aa0a6';

app.whenReady().then(async () => {
  const isSettings = MODE === 'settings';
  const win = new BrowserWindow({
    width: isSettings ? 960 : 300, height: isSettings ? 720 : 348,
    show: false, frame: false, resizable: false,
    backgroundColor: isSettings ? '#fbf8f4' : BG, transparent: false,
    webPreferences: {
      preload: path.join(__dirname, 'shot-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', (e, lvl, msg) => {
    if (/Security Warning|Content-Security|electronjs\.org|once the app|this app to|Policy set|For more info|will not show/.test(msg)) return;
    console.log('[page]', lvl, msg);
  });
  await win.loadFile(path.join(ROOT, 'renderer', isSettings ? 'settings.html' : 'dog.html'));

  if (isSettings) {
    await win.webContents.executeJavaScript('window.__shot.settingsInit()');
    const tab = process.env.SHOT_TAB;
    if (tab) await win.webContents.executeJavaScript(`window.__shot.emit('settings-tab', ${JSON.stringify(tab)})`);
    await new Promise(r => setTimeout(r, 1200));
    // 顺便汇报一下设置页的节点规模（换成 <img> 之后应该显著下降）
    const info = await win.webContents.executeJavaScript(`({
      nodes: document.querySelectorAll('*').length,
      breeds: document.querySelectorAll('.breed').length,
      imgs: document.querySelectorAll('.breed img').length,
      svgs: document.querySelectorAll('.breed svg').length
    })`);
    const img = await win.capturePage();
    const file = path.join(OUT, NAME + '.png');
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(file, img.toPNG());
    console.log('SHOT', file, JSON.stringify(info));
    app.exit(0);
    return;
  }

  await win.webContents.executeJavaScript(`(() => {
    window.addEventListener('unhandledrejection', e => console.log('UNHANDLED', e.reason && (e.reason.stack || e.reason.message)));
    const K = window.KeyDogLive2D;
    if (!K) { console.log('NO KeyDogLive2D'); return; }
    const o = K.load.bind(K);
    K.load = async (b, c) => {
      const t = performance.now();
      try { const m = await o(b, c); console.log('L2D_LOAD_OK', (performance.now() - t).toFixed(0) + 'ms'); return m; }
      catch (e) { console.log('L2D_LOAD_ERR', e && (e.stack || e.message)); throw e; }
    };
  })()`);
  await win.webContents.executeJavaScript('window.__shot.init()');
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    const on = await win.webContents.executeJavaScript("document.getElementById('dog').classList.contains('live2d-on')");
    if (on) break;
    await new Promise(r => setTimeout(r, 300));
  }
  console.log('live2d-on after', Date.now() - t0, 'ms');

  if (MODE === 'svg') {
    await win.webContents.executeJavaScript(`(() => {
      const d = document.getElementById('dog');
      const l = d.querySelector('canvas'); if (l) l.remove();
      d.classList.remove('live2d-on');
      return true;
    })()`);
  }
  if (MODE === 'speech') {
    await win.webContents.executeJavaScript(`window.__shot.emit('speech', '右键有菜单，摸摸头试试~')`);
    await new Promise(r => setTimeout(r, 500));
  }
  if (MODE === 'drag') {
    // 模拟按住狗：检查「被拎起来」的姿势是否生效（缩爪 + 轻微侧倾）
    await win.webContents.executeJavaScript(`(() => {
      const hit = document.querySelector('.dog-svg .hit') || document.getElementById('dog');
      const r = hit.getBoundingClientRect();
      const opt = { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse',
        clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, screenX: r.left + r.width / 2, screenY: r.top + r.height / 2 };
      hit.dispatchEvent(new PointerEvent('pointerdown', opt));
      window.dispatchEvent(new PointerEvent('pointermove', { ...opt, screenX: opt.screenX + 12, screenY: opt.screenY + 4 }));
      return true;
    })()`);
    await new Promise(r => setTimeout(r, 450));
  }
  if (MODE === 'still') {
    // 先进静息快照，再改一次配置触发 DOM 重建，看狗会不会「消失」
    await new Promise(r => setTimeout(r, 4200));
    const before = await win.webContents.executeJavaScript(`({
      still: document.body.classList.contains('still'),
      snapConnected: !!(document.querySelector('.dog-snap') && document.querySelector('.dog-snap').isConnected)
    })`);
    await win.webContents.executeJavaScript(`(() => {
      const s = JSON.parse(JSON.stringify(window.__shot.dog));
      s.name = 'still-test';
      s.eye = '#2b5cad';
      window.__shot.emit('dog-config', { dog: s, settings: window.__shot.settings });
      return true;
    })()`);
    await new Promise(r => setTimeout(r, 5000));
    const after = await win.webContents.executeJavaScript(`({
      still: document.body.classList.contains('still'),
      snapConnected: !!(document.querySelector('.dog-snap') && document.querySelector('.dog-snap').isConnected),
      svgVisible: (() => { const s = document.querySelector('.dog-svg'); return s ? getComputedStyle(s).visibility : 'none'; })(),
      snapDisplay: (() => { const s = document.querySelector('.dog-snap'); return s ? getComputedStyle(s).display : 'none'; })()
    })`);
    console.log('STILL_BEFORE', JSON.stringify(before));
    console.log('STILL_AFTER', JSON.stringify(after));
  } else {
    await new Promise(r => setTimeout(r, 2600));
  }

  const img = await win.capturePage();
  const file = path.join(OUT, NAME + '.png');
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(file, img.toPNG());
  const probe = await win.webContents.executeJavaScript(`(() => {
    const c = document.querySelector('canvas');
    const d = document.getElementById('dog');
    return {
      live2dOn: d.classList.contains('live2d-on'), hasCanvas: !!c,
      still: document.body.classList.contains('still'),
      snap: !!document.querySelector('.dog-snap'),
      size: c ? [c.width, c.height] : null,
      svgNodes: document.querySelectorAll('.dog-svg *').length,
      l2dError: window.KeyDogLive2D && window.KeyDogLive2D.error
    };
  })()`);
  console.log('SHOT', file, JSON.stringify(probe));
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
