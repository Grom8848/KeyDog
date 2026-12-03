'use strict';
// 仅开发用：设置页交互冒烟——逐页切换 + 关键按钮点击，检查 JS 报错与回归点。
// 用法：electron tools/settings-smoke.js
const { app, BrowserWindow } = require('electron');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const errors = [];

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 960, height: 720, show: false,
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
  await win.loadFile(path.join(ROOT, 'renderer', 'settings.html'));
  await win.webContents.executeJavaScript('window.__shot.settingsInit()');
  await new Promise(r => setTimeout(r, 500));

  const js = (code) => win.webContents.executeJavaScript(code, true);
  const pages = await js(`[...document.querySelectorAll('#nav button')].map(b => b.dataset.page)`);
  const results = [];
  for (const p of pages) {
    await js(`document.querySelector('#nav button[data-page="${p}"]').click()`);
    await new Promise(r => setTimeout(r, 120));
    const ok = await js(`(() => {
      const active = document.querySelector('.page.active');
      return { page: ${JSON.stringify(p)}, title: active ? active.querySelector('h2').textContent : null };
    })()`);
    results.push(ok);
  }

  // 外观页：换犬种 → 改性格 → 恢复默认外观 → 性格应保持
  await js(`document.querySelector('#nav button[data-page="appearance"]').click()`);
  await new Promise(r => setTimeout(r, 120));
  await js(`document.querySelector('[data-breed="corgi"]').click()`);
  await new Promise(r => setTimeout(r, 120));
  await js(`document.querySelector('#nav button[data-page="habit"]').click()`);
  await new Promise(r => setTimeout(r, 120));
  const persBefore = await js(`(document.querySelector('[data-personality].active') || {}).dataset && document.querySelector('[data-personality].active').dataset.personality`);
  await js(`document.querySelector('[data-personality="grumpy"]').click()`);
  await new Promise(r => setTimeout(r, 120));
  await js(`document.querySelector('#nav button[data-page="appearance"]').click()`);
  await new Promise(r => setTimeout(r, 120));
  await js(`document.getElementById('resetAppearance').click()`);
  await new Promise(r => setTimeout(r, 200));
  await js(`document.querySelector('#nav button[data-page="habit"]').click()`);
  await new Promise(r => setTimeout(r, 150));
  const persAfter = await js(`document.querySelector('[data-personality].active').dataset.personality`);

  // 动作页：演示按钮不应该抛错（IPC 走 stub）
  await js(`document.querySelector('#nav button[data-page="actions"]').click()`);
  await new Promise(r => setTimeout(r, 120));
  await js(`(document.querySelector('[data-actdemo]') || {click(){}}).click()`);

  // 系统页：权限探测（stub 返回空对象）不应崩
  await js(`document.querySelector('#nav button[data-page="system"]').click()`);
  await new Promise(r => setTimeout(r, 400));
  const elev = await js(`(document.getElementById('elevState') || {}).textContent`);

  // 外观页：渲染方式切换 —— 选中态、提示文案、改色后自动降级说明
  await js(`document.querySelector('#nav button[data-page="appearance"]').click()`);
  await new Promise(r => setTimeout(r, 150));
  const rpDefault = await js(`({
    pill: (document.querySelector('[data-renderer].active') || {}).dataset,
    note: (document.getElementById('renderNote') || {}).textContent,
    eff: (document.getElementById('renderEff') || {}).textContent
  })`);
  await js(`document.querySelector('[data-renderer="live2d"]').click()`);
  await new Promise(r => setTimeout(r, 150));
  const rpLocked = await js(`({
    pill: (document.querySelector('[data-renderer].active') || {}).dataset,
    note: (document.getElementById('renderNote') || {}).textContent
  })`);
  // 锁定骨骼时改毛色：应提示改了也看不见
  await js(`document.querySelector('[data-colorpath="dog.coatColor"] .cf-c1').value = '#123456';
    document.querySelector('[data-colorpath="dog.coatColor"] .cf-c1').dispatchEvent(new Event('change'))`);
  await new Promise(r => setTimeout(r, 200));
  const rpLockedCustom = await js(`(document.getElementById('renderNote') || {}).textContent`);
  // 回到自动：有自定义色 → 生效后端应为经典
  await js(`document.querySelector('[data-renderer="auto"]').click()`);
  await new Promise(r => setTimeout(r, 200));
  const rpAutoCustom = await js(`({
    pill: (document.querySelector('[data-renderer].active') || {}).dataset,
    note: (document.getElementById('renderNote') || {}).textContent,
    eff: (document.getElementById('renderEff') || {}).textContent
  })`);
  const rendererOk = rpDefault.pill.renderer === 'auto' && rpLocked.pill.renderer === 'live2d'
    && /骨骼/.test(rpLocked.note) && /看不到|看不见|旧的/.test(rpLockedCustom)
    && rpAutoCustom.pill.renderer === 'auto' && /经典/.test(rpAutoCustom.eff);

  console.log('PAGES', JSON.stringify(results));
  console.log('RESET_PRESERVES_PERSONALITY', JSON.stringify({ persBefore, persAfter, ok: persAfter === 'grumpy' }));
  console.log('ELEV_STATE', JSON.stringify(elev));
  console.log('RENDERER_CONTROL', JSON.stringify({ ok: rendererOk, rpDefault, rpLocked: rpLocked.pill, rpAutoCustom }));
  console.log('ERRORS', JSON.stringify(errors));
  app.exit(errors.length ? 3 : 0);
}).catch(e => { console.error(e); app.exit(1); });
