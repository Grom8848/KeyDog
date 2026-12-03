'use strict';
// 仅开发用：给每个动作建立「关节指纹」。
//   electron tools/action-fingerprint.js [犬种]
// 比截图可靠：离屏窗口的合成有延迟，抓到的帧未必是目标时刻；
// 直接读 DOM 的 computed transform 才是这一帧真实的关节角度。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const SPEC = require(path.join(ROOT, 'shared', 'spec.js'));
const BREED = process.argv[2] || 'shiba';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 采样的关节：名字 → 选择器（与 renderer/dog.js 的 N 映射一致）
// 注意后腿是 leg-bl / leg-br / leg-fl / leg-fr —— 写成 .leg-l 会永远匹配不到，
// 采到的全 0 会让所有动作看起来都「一样」，这正是上一版判据失效的原因。
const JOINTS = {
  rig: '.rig', body: '.body-g', head: '.head-g', tail: '.tail-g',
  earL: '.ear-l', earR: '.ear-r',
  armL: '.arm-l', armR: '.arm-r',
  legBL: '.leg-bl', legBR: '.leg-br', legFL: '.leg-fl', legFR: '.leg-fr',
  pawL: '.paw-l', pawR: '.paw-r', muzzle: '.muzzle-g', jaw: '.jaw', tongue: '.tongue'
};

const PROBE = `(() => {
  const sel = ${JSON.stringify(JOINTS)};
  const out = {};
  for (const [k, s] of Object.entries(sel)) {
    const el = document.querySelector(s);
    if (!el) { out[k] = null; continue; }
    const cs = getComputedStyle(el);
    const m = new DOMMatrixReadOnly(cs.transform === 'none' ? '' : cs.transform);
    out[k] = [
      +(Math.atan2(m.b, m.a) * 180 / Math.PI).toFixed(1),
      +m.a.toFixed(3), +m.d.toFixed(3), +m.e.toFixed(1), +m.f.toFixed(1),
      +(cs.opacity === '' ? 1 : +cs.opacity).toFixed(2)
    ];
  }
  return out;
})()`;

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

  const sample = async () => {
    const v = await js(PROBE);
    const flat = [];
    for (const k of Object.keys(JOINTS)) {
      const a = v[k] || [0, 1, 1, 0, 0, 1];
      // 角度按 2° 量化：比 5° 更能体现差别，又能压掉呼吸带来的 ±0.3° 噪声
      flat.push(Math.round(a[0] / 2) * 2, a[1], a[2], Math.round(a[3]), Math.round(a[4]), Math.round(a[5] * 10) / 10);
    }
    return flat;
  };

  // 采样缺节点会导致「看起来都一样」，这里先自检，缺一个就直接报错退出
  const missing = await js(`(() => {
    const sel = ${JSON.stringify(JOINTS)};
    return Object.entries(sel).filter(([, s]) => !document.querySelector(s)).map(([k]) => k);
  })()`);
  if (missing.length) {
    console.error('MISSING_JOINTS ' + JSON.stringify(missing));
    app.exit(1);
    return;
  }

  const idle = [];
  for (let i = 0; i < 6; i++) { idle.push(await sample()); await sleep(150); }

  const ids = Object.keys(SPEC.ACTIONS);
  const fp = {};
  for (const id of ids) {
    await sleep(2900); // 等上一个动作完全结束
    await js(`window.__shot.emit('action', { action: ${JSON.stringify(id)} })`);
    const dur = SPEC.ACTIONS[id].duration;
    const rows = [];
    for (const p of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
      await sleep(Math.max(40, Math.round(dur / 8)));
      rows.push(await sample());
    }
    fp[id] = rows;
    // 幅度：相对 idle 平均值的最大偏移
    let amp = 0;
    for (const r of rows) for (let i = 0; i < r.length; i++) {
      const base = idle[0][i];
      amp = Math.max(amp, Math.abs(r[i] - base));
    }
    console.log(`ACT ${id.padEnd(9)} amp=${String(amp).padStart(5)} (deg/scale/px 混合最大值)`);
  }

  // 两两距离：按关节分组比较轨迹，避免「大部分关节不动」把平均值稀释成 0
  //   返回每个关节的最大轨迹差，取中位数（maxJoint）与总和（sum）两个视角
  const jointCount = Object.keys(JOINTS).length;
  const compare = (A, B) => {
    const perJoint = [];
    for (let j = 0; j < jointCount; j++) {
      let worst = 0;
      for (let t = 0; t < Math.min(A.length, B.length); t++) {
        for (let q = 0; q < 6; q++) {
          const i = j * 6 + q;
          // 角度差按 3:1 折算成「等效像素」，肉眼对旋转更敏感
          const w = q === 0 ? 0.34 : 1;
          worst = Math.max(worst, Math.abs(A[t][i] - B[t][i]) * w);
        }
      }
      perJoint.push(worst);
    }
    perJoint.sort((x, y) => x - y);
    return { maxJoint: perJoint[perJoint.length - 1], medJoint: perJoint[perJoint.length >> 1] };
  };
  const pairs = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      // 允许整体时间偏移（循环类动作相位不同），取 3 种对齐里的最小距离
      const A = fp[ids[i]], B = fp[ids[j]];
      const c = [
        compare(A, B),
        compare(A.slice(1), B),
        compare(A, B.slice(1))
      ].sort((x, y) => x.maxJoint - y.maxJoint)[0];
      pairs.push({ a: ids[i], b: ids[j], ...c });
    }
  }
  pairs.sort((x, y) => x.maxJoint - y.maxJoint);
  console.log('\n=== 最像的 15 对（maxJoint = 所有关节里最大的轨迹差）===');
  for (const p of pairs.slice(0, 15)) {
    console.log(`max=${String(p.maxJoint.toFixed(1)).padStart(5)}  med=${String(p.medJoint.toFixed(1)).padStart(5)}  ${p.a.padEnd(9)} vs ${p.b.padEnd(9)}`);
  }
  fs.writeFileSync(path.join(ROOT, 'tools', '.work', 'action-fingerprint.json'),
    JSON.stringify({ breed: BREED, fp, pairs: pairs.slice(0, 20) }, null, 1));
  console.log('\nFINGERPRINT ' + JSON.stringify({
    breed: BREED,
    closest: pairs.slice(0, 6).map(p => [p.a, p.b, +p.maxJoint.toFixed(1)])
  }));
  app.exit(0);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
