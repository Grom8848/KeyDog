'use strict';
// 仅开发用：逐个调用声音引擎的公开接口，确认没有未定义/抛错的合成路径。
// 用法：electron tools/audio-smoke.js
const { app, BrowserWindow } = require('electron');
const path = require('path');

const ROOT = path.join(__dirname, '..');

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
    console.log('[page]', lvl, msg);
  });
  await win.loadFile(path.join(ROOT, 'renderer', 'dog.html'));
  await win.webContents.executeJavaScript('window.__shot.init()');
  await new Promise(r => setTimeout(r, 800));

  const res = await win.webContents.executeJavaScript(`(async () => {
    const A = window.KeyDogAudio;
    if (!A) return { fatal: 'KeyDogAudio 未挂载' };
    A.setDog({ breed: 'samoyed' });
    const calls = [
      ['key-blue', () => A.key('blue', 0.02)],
      ['key-red', () => A.key('red', 0.02)],
      ['key-typewriter', () => A.key('typewriter', 0.02)],
      ['key-none', () => A.key('none', 0.02)],
      ['bark', () => A.bark(0.02)],
      ['growl', () => A.growl(0.02, 0.3)],
      ['whine', () => A.whine(0.02)],
      ['whimper', () => A.whimper(0.02)],
      ['pant', () => A.pant(0.02, 0.3)],
      ['sniff', () => A.sniff(0.02)],
      ['sigh', () => A.sigh(0.02)],
      ['yawn', () => A.yawn(0.02)],
      ['huff', () => A.huff(0.02)],
      ['sneeze', () => A.sneeze(0.02)],
      ['thud', () => A.thud(0.02, 0.5)],
      ['steps', () => A.steps(0.02, 2, 0.1)],
      ['purr', () => A.purr(0.02, 0.4)],
      ['paw', () => A.paw(0.02)],
      ['bubble', () => A.bubble(0.02)],
      ['chime', () => A.chime(0.02)]
    ];
    const actions = ['run','jump','roll','chase','spin','shake','scratch','sniff','stretch','beg','playBow','sit','lie','tilt','lick','yawn','dig','circle','nuzzle'];
    for (const id of actions) calls.push(['action:' + id, () => A.action(id, 0.02)]);
    const failed = [];
    for (const [name, fn] of calls) {
      try { await fn(); } catch (e) { failed.push(name + ': ' + (e && e.message)); }
      await new Promise(r => setTimeout(r, 25));
    }
    return { state: A.state(), total: calls.length, failed };
  })()`);
  console.log('AUDIO_SMOKE', JSON.stringify(res));
  app.exit(res && res.failed && res.failed.length ? 3 : 0);
}).catch(e => { console.error(e); app.exit(1); });
