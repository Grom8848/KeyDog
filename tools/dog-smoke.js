'use strict';
// 仅开发用：狗窗口交互冒烟——按键 / 鼠标 / 动作 / 提醒 / 演示 / 点击拖拽，收集渲染层报错。
// 用法：electron tools/dog-smoke.js
const { app, BrowserWindow } = require('electron');
const path = require('path');

const ROOT = path.join(__dirname, '..');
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
    if (lvl >= 3 && !/Security Warning|Content-Security|electronjs\.org|once the app|this app to|Policy set|For more info|will not show/.test(msg)) {
      errors.push(msg);
    }
  });
  await win.loadFile(path.join(ROOT, 'renderer', 'dog.html'));
  await win.webContents.executeJavaScript('window.__shot.init()');
  await new Promise(r => setTimeout(r, 1200));

  const js = (code) => win.webContents.executeJavaScript(code, true);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  // 键盘：真实键名 + 未知键名 + 组合键
  for (const label of ['A', 'S', 'D', 'Space', 'Backspace', 'F5', null]) {
    await js(`window.__shot.emit('key-down', { label: ${JSON.stringify(label)}, key: ${JSON.stringify(label)}, keycode: 30, ctrl: false, meta: false, shift: false, alt: false, time: Date.now() })`);
    await js(`window.__shot.emit('key-up', { keycode: 30, label: ${JSON.stringify(label)} })`);
    await sleep(60);
  }
  await js(`window.__shot.emit('key-down', { label: 'S', key: 'S', keycode: 31, ctrl: true, meta: false, shift: false, alt: false, time: Date.now() })`);
  await sleep(120);

  // 鼠标
  for (let i = 0; i < 6; i++) {
    await js(`window.__shot.emit('mouse-pos', { x: 40 + ${i} * 30, y: 60 + ${i} * 12 })`);
    await sleep(60);
  }

  // 动作 + 提醒 + 演示
  await js(`window.__shot.emit('action', { action: 'chase' })`);
  await sleep(300);
  await js(`window.__shot.emit('reminder', { kind: 'pomodoro', text: '番茄钟到啦，休息 5 分钟~' })`);
  await sleep(200);
  for (const k of ['typing', 'mouse', 'pet', 'shortcut', 'sleep', 'idlePlay', 'reminders']) {
    await js(`window.__shot.emit('demo', ${JSON.stringify(k)})`);
    await sleep(200);
  }

  // 点击 / 双击 / 右键 / 拖拽
  const click = async (type, times) => {
    await js(`(() => {
      const el = document.querySelector('.dog-svg .hit') || document.getElementById('dog');
      const r = el.getBoundingClientRect();
      const base = { bubbles: true, cancelable: true, button: 0, pointerId: 7, pointerType: 'mouse',
        clientX: r.left + r.width / 2, clientY: r.top + Math.min(r.height * 0.3, 80),
        screenX: 500, screenY: 400 };
      for (let i = 0; i < ${times}; i++) {
        el.dispatchEvent(new PointerEvent('${type}', base));
      }
      return true;
    })()`);
    await sleep(150);
  };
  await click('pointerdown', 1); await click('pointerup', 1);
  await click('pointerdown', 2); await click('pointerup', 2);
  await js(`(document.querySelector('.dog-svg .hit') || document.getElementById('dog')).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await sleep(200);
  await js(`(document.querySelector('.dog-svg .hit') || document.getElementById('dog')).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await sleep(200);

  // 拖拽：按下 → 移动 → 松开
  await js(`(() => {
    const el = document.querySelector('.dog-svg .hit') || document.getElementById('dog');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 9, pointerType: 'mouse',
      clientX: r.left + 40, clientY: r.top + 40, screenX: 600, screenY: 500 }));
    for (let i = 1; i <= 5; i++) {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 9, screenX: 600 + i * 6, screenY: 500 + i * 3 }));
    }
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9, screenX: 630, screenY: 515 }));
    return true;
  })()`);
  await sleep(500);

  const state = await js(`(() => {
    const d = document.getElementById('dog');
    return {
      mood: d.className,
      live2d: d.classList.contains('live2d-on'),
      bubble: (document.getElementById('bubble') || {}).textContent,
      hearts: document.querySelectorAll('#fx .heart').length
    };
  })()`);
  console.log('DOG_STATE', JSON.stringify(state));
  console.log('ERRORS', JSON.stringify(errors));
  app.exit(errors.length ? 3 : 0);
}).catch(e => { console.error(e); app.exit(1); });
