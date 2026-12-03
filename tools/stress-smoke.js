'use strict';
// 仅开发用：压力冒烟。
//   electron tools/stress-smoke.js
// 目的：反复切犬种 / 播动作 / 敲键 / 拖拽，看有没有「节点数、监听器、WebGL 上下文」
// 随轮次线性增长，以及有没有被吞掉的异常。这类问题单次截图完全看不出来。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SPEC = require(path.join(ROOT, 'shared', 'spec.js'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const errors = [];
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
  win.webContents.on('console-message', (e, lvl, msg) => {
    if (lvl >= 2 && !/GL Driver|Security Warning|Content-Security|electronjs\.org|once the app|autoplay|Policy set|will not show|ReadPixels/.test(msg)) {
      errors.push(msg);
    }
  });
  win.webContents.on('render-process-gone', (e, d) => errors.push('render-process-gone ' + JSON.stringify(d)));
  const js = (c) => win.webContents.executeJavaScript(c);
  await win.loadFile(path.join(ROOT, 'renderer', 'dog.html'));
  await js('window.__shot.init()');
  await sleep(1400);

  const baseDog = JSON.parse(JSON.stringify(SPEC.DEFAULT_SETTINGS.dogs[0]));
  const settings = JSON.parse(JSON.stringify(SPEC.DEFAULT_SETTINGS));
  settings.dogs = [baseDog];
  const breeds = Object.keys(SPEC.BREEDS);
  const actions = Object.keys(SPEC.ACTIONS);
  const rows = [];

  const stats = () => js(`(() => ({
    nodes: document.querySelectorAll('*').length,
    canvases: document.querySelectorAll('canvas').length,
    imgs: document.querySelectorAll('img').length,
    fxKids: (document.getElementById('fx') || {}).childElementCount || 0,
    bubbles: document.querySelectorAll('#bubble').length
  }))()`);

  rows.push({ round: 0, ...(await stats()) });

  for (let round = 1; round <= 3; round++) {
    for (let i = 0; i < breeds.length; i++) {
      const breed = breeds[i];
      const dog = Object.assign({}, baseDog, { breed, id: 'shot-dog-select' });
      await js(`window.__shot.emit('dog-config', ${JSON.stringify({ dog, settings })})`);
      await sleep(420);
      // 每轮换一只狗就播一个动作，顺带覆盖动作被打断的情况
      const act = actions[(i + round) % actions.length];
      await js(`window.__shot.emit('action', { action: ${JSON.stringify(act)} })`);
      // 动作还在跑就切下一只 —— 专门制造「动作中途被切」的竞态
      if (i % 4 === 0) await sleep(120);
      else await sleep(360);
    }
    // 模拟一串打字
    for (let k = 0; k < 40; k++) {
      const label = String.fromCharCode(65 + (k % 26));
      await js(`window.__shot.emit('key-down', { label: ${JSON.stringify(label)}, key: ${JSON.stringify(label)}, keycode: ${30 + (k % 26)}, ctrl: false, meta: false, shift: false, alt: false, time: Date.now() })`);
      await js(`window.__shot.emit('key-up', { keycode: ${30 + (k % 26)}, label: ${JSON.stringify(label)} })`);
      await sleep(18);
    }
    // 鼠标来回扫
    for (let m = 0; m < 12; m++) {
      await js(`window.__shot.emit('mouse-pos', { x: ${40 + m * 20}, y: ${60 + (m % 5) * 24} })`);
      await sleep(40);
    }
    await sleep(500);
    const s = await stats();
    rows.push({ round, ...s });
    console.log(`ROUND ${round} nodes=${s.nodes} canvases=${s.canvases} imgs=${s.imgs} fx=${s.fxKids}`);
  }

  // 判断是否泄漏：第 3 轮相对第 1 轮节点数增长
  const first = rows[1], last = rows[rows.length - 1];
  const growth = last.nodes - first.nodes;
  const verdict = {
    rounds: rows.length - 1,
    nodesFirst: first.nodes,
    nodesLast: last.nodes,
    growth,
    canvasLeak: last.canvases > 1,
    bubbleLeak: last.bubbles > 1,
    fxLeak: last.fxKids > 8,
    errors: errors.slice(0, 6)
  };
  console.log('STRESS ' + JSON.stringify(verdict));
  app.exit(growth > 200 || verdict.canvasLeak || errors.length ? 1 : 0);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
