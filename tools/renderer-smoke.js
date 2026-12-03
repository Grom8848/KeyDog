'use strict';
// 仅开发用：验证「渲染方式」三种取值是否按预期选后端。
// 用法：electron tools/renderer-smoke.js
// 判据（与 renderer/dog.js 的 useL2D 完全一致）：
//   svg            → 一定走经典
//   live2d         → 一定走骨骼（模型存在时）
//   auto           → 没改过颜色走骨骼，改过颜色走经典
const { app, BrowserWindow } = require('electron');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const results = [];
const errors = [];

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 300, height: 348, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'shot-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', (e, lvl, msg) => {
    if (/Security Warning|Content-Security|electronjs\.org|once the app|this app to|Policy set|For more info|will not show/.test(msg)) return;
    if (/ReferenceError|TypeError|is not defined|UNCAUGHT/i.test(msg)) errors.push(msg);
  });
  await win.loadFile(path.join(ROOT, 'renderer', 'dog.html'));

  const js = (code) => win.webContents.executeJavaScript(code, true);
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  // 推一份指定配置给渲染层，等两帧让它重建 DOM / 起模型
  async function apply(patch) {
    await js(`(() => {
      const d = Object.assign({}, window.__shot.dog, ${JSON.stringify(patch)});
      window.__shot.dog = d;
      window.__shot.emit('dog-init', { dog: d, settings: window.__shot.settings });
    })()`);
    await wait(1500);
    return js(`({
      canvas: !!document.querySelector('#live2d'),
      svg: !!document.querySelector('.dog-svg'),
      model: !!(window.KeyDogLive2D && window.KeyDogLive2D._last && window.KeyDogLive2D._last.ready)
    })`);
  }

  const clean = { coat: 0, coatColor: null, belly: 1, eye: null, collar: null, partColors: {} };
  const cases = [
    ['auto + 默认配色 → 骨骼', Object.assign({ renderer: 'auto' }, clean), 'canvas'],
    ['auto + 自定义毛色 → 经典', Object.assign({ renderer: 'auto' }, clean, { coatColor: '#8a5a3b' }), 'svg'],
    ['auto + 分区改色 → 经典', Object.assign({ renderer: 'auto' }, clean, { partColors: { tail: { mode: 'solid', color: '#ff0000' } } }), 'svg'],
    ['auto + 只改眼睛 → 经典', Object.assign({ renderer: 'auto' }, clean, { eye: '#00ff00' }), 'svg'],
    ['auto + 关掉腮红 → 经典', Object.assign({ renderer: 'auto' }, clean, { blush: false }), 'svg'],
    ['live2d 锁定 + 自定义毛色 → 骨骼', Object.assign({ renderer: 'live2d' }, clean, { coatColor: '#8a5a3b' }), 'canvas'],
    ['svg 锁定 + 默认配色 → 经典', Object.assign({ renderer: 'svg' }, clean), 'svg'],
    ['非法值回落 auto → 骨骼', Object.assign({ renderer: 'bogus' }, clean), 'canvas'],
  ];

  for (const [name, patch, expect] of cases) {
    const r = await apply(patch);
    const got = r.canvas ? 'canvas' : 'svg';
    const ok = got === expect && (expect === 'svg' ? r.svg : true);
    results.push({ name, expect, got, ok, model: r.model });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name} → ${got}${r.canvas ? ' (model ' + (r.model ? 'ready' : 'loading') + ')' : ''}`);
  }

  console.log('RENDERER_SMOKE ' + JSON.stringify({ failed: results.filter(r => !r.ok).map(r => r.name), errors }));
  app.exit(results.some(r => !r.ok) || errors.length ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
