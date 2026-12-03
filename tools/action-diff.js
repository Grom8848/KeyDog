'use strict';
// 仅开发用：量化每个动作「看起来到底像不像」。
//   electron tools/action-diff.js [犬种]
// 做法：逐个动作在时间轴上取 5 帧，算平均姿态图；
//   再两两比较平均姿态（motion 形状）与帧对最小差（允许循环动作相位错开）。
// 判据：diff < 6% 视为「肉眼分不出」，diff < 3% 视为「完全重复」。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'live2d-preview');
const SPEC = require(path.join(ROOT, 'shared', 'spec.js'));
const BREED = process.argv[2] || 'shiba';
const W = 150;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 300, height: 348, show: false, frame: false, resizable: false,
    backgroundColor: '#8f959c', transparent: false,
    webPreferences: {
      preload: path.join(__dirname, 'shot-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false
    }
  });
  const errors = [];
  win.webContents.on('console-message', (e, lvl, msg) => {
    if (lvl >= 2 && !/Security Warning|Content-Security|electronjs\.org|once the app|autoplay|Policy set|will not show/.test(msg)) {
      errors.push(msg);
    }
  });
  const js = (code) => win.webContents.executeJavaScript(code);
  await win.loadFile(path.join(ROOT, 'renderer', 'dog.html'));
  await js('window.__shot.init()');
  // 气泡会遮住狗头，而且文字内容天然不同，会把「动作差异」污染成「文案差异」
  await js(`(() => {
    const st = document.createElement('style');
    st.textContent = '.bubble,.key-pop{opacity:0!important;visibility:hidden!important}';
    document.head.appendChild(st);
  })()`);
  await sleep(1500);

  // 缩到 W 宽再取位图：比较成本降一个量级，仍足以看清姿态
  const grab = async () => {
    const img = await win.capturePage();
    const { width, height } = img.getSize();
    const s = img.resize({ width: W });
    const size = s.getSize();
    const buf = s.toBitmap(); // BGRA
    return { data: buf, w: size.width, h: size.height, scale: size.width / width, raw: img.toPNG() };
  };

  const frameDiff = (a, b) => {
    let n = 0, total = a.w * a.h;
    for (let i = 0; i < a.data.length; i += 4) {
      const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
      if (d > 42) n++;
    }
    return n / total;
  };
  const avgFrames = (frames) => {
    const out = Buffer.alloc(frames[0].data.length);
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      for (const f of frames) sum += f.data[i];
      out[i] = Math.round(sum / frames.length);
    }
    return { data: out, w: frames[0].w, h: frames[0].h };
  };

  // 基线：不做动作的静止姿态
  const base = [];
  for (let i = 0; i < 4; i++) { base.push(await grab()); await sleep(180); }
  const baseAvg = avgFrames(base);

  const ids = Object.keys(SPEC.ACTIONS);
  const shots = {};
  for (const id of ids) {
    // 等上一个动作彻底结束（最长 2.8s，之前只等 0.65s，两个动作的姿态会叠在一起，
    // 测出来的「差异」其实是混合态，指标全被拉平到 20% 上下，完全失去区分度）
    await js(`window.__shot.emit('mouse-pos', { x: 150, y: 120 })`);
    await sleep(3000);
    const dur = SPEC.ACTIONS[id].duration;
    await js(`window.__shot.emit('action', { action: ${JSON.stringify(id)} })`);
    const t0 = Date.now();
    const frames = [];
    for (const p of [0.16, 0.32, 0.48, 0.64, 0.8]) {
      const wait = Math.round(dur * p) - (Date.now() - t0);
      if (wait > 0) await sleep(wait);
      frames.push(await grab());
    }
    shots[id] = frames;
    // 存一张代表帧（进度 48%，多数动作在这个点已完全展开），便于人眼复核
    const mid = frames[2];
    fs.writeFileSync(path.join(OUT, `act-${id}.png`), mid.raw);
    const avg = avgFrames(frames);
    const motion = frameDiff(avg, baseAvg);
    let inner = 0;
    for (let i = 1; i < frames.length; i++) inner = Math.max(inner, frameDiff(frames[i], baseAvg));
    console.log(`ACT ${id.padEnd(9)} motion=${(motion * 100).toFixed(1)}% peak=${(inner * 100).toFixed(1)}%`);
  }

  // 两两比较
  const pairs = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const A = shots[ids[i]], B = shots[ids[j]];
      const shape = frameDiff(avgFrames(A), avgFrames(B));
      // 允许循环动作相位错开：取所有帧对里最接近的一组
      let best = 1;
      for (const fa of A) for (const fb of B) best = Math.min(best, frameDiff(fa, fb));
      pairs.push({ a: ids[i], b: ids[j], shape, best });
    }
  }
  pairs.sort((x, y) => x.shape - y.shape);
  console.log('\n=== 最像的 12 对（shape = 平均姿态差异，best = 最接近帧差异）===');
  for (const p of pairs.slice(0, 12)) {
    console.log(`${(p.shape * 100).toFixed(1).padStart(5)}%  ${p.a.padEnd(9)} vs ${p.b.padEnd(9)}  best=${(p.best * 100).toFixed(1)}%`);
  }
  const dup = pairs.filter(p => p.shape < 0.06);
  console.log('\n=== 判定为「肉眼分不出」的动作对 ===');
  dup.forEach(p => console.log(`  ${p.a} == ${p.b}  (${(p.shape * 100).toFixed(1)}%)`));
  console.log('ACTIONS_DUP ' + JSON.stringify({ breed: BREED, total: ids.length, dup }));
  console.log('ERRORS ' + JSON.stringify(errors));
  app.exit(0);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
