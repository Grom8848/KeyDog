'use strict';
// KeyDog 渲染进程 —— 弹簧物理动画驱动（不再用 CSS 关键帧硬切状态）
// 所有动作都是连续量：呼吸、摇尾、转头、眨眼、耳朵、爪子、舌头、挤压回弹
(function () {
  const el = document.getElementById('dog');
  const deskEl = document.getElementById('desk');
  const SPEC = (window.keydog && window.keydog.spec) || {};
  const ACTIONS = SPEC.ACTIONS || {};
  let dog = null, settings = {}, svg = null, bubbleEl = null, artSig = '';
  // Live2D 后端：模型就绪后接管画面；未就绪时保留原 SVG 渲染作为回退。
  let l2d = null, l2dToken = 0;

  const P = {
    quiet: ['汪~', '嗯？', '摇尾巴', '……', '打个哈欠', '在呢'],
    happy: ['汪汪！', '好开心！', '摸摸~', '最喜欢你了', '再摸一下'],
    sleepy: ['Zzz…', '好困…', '让我睡会儿', '呼…呼…'],
    grumpy: ['哼！', '别烦我', '汪！', '翻白眼']
  };
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---------- 弹簧 ----------
  function spr(v) { return { x: v, v: 0, t: v, k: 170, c: 19 }; }
  function to(s, t, k, c) { s.t = t; if (k) s.k = k; if (c) s.c = c; }
  function impulse(s, dv) { s.v += dv; }
  function tick(s, dt) {
    const a = -s.k * (s.x - s.t) - s.c * s.v;
    s.v += a * dt;
    s.x += s.v * dt;
    if (Math.abs(s.x - s.t) < 0.002 && Math.abs(s.v) < 0.002) { s.x = s.t; s.v = 0; }
  }

  const A = {
    t: 0, last: 0, mood: 'idle',
    headX: spr(0), headY: spr(0), headRot: spr(0),
    lPawX: spr(0), lPawY: spr(0), rPawX: spr(0), rPawY: spr(0),
    tongue: spr(0), squash: spr(0), earL: spr(0), earR: spr(0),
    // v1.8.0 表情：嘴的开合 / 眯眼 / 下眼睑 —— 让「叫」「哈欠」「喘」「舔」在脸上分得开
    mouth: spr(0), squint: spr(0), lidLow: spr(0),
    // v1.7.0：眼神跟随 + 伸爪够鼠标 + 敲键浮标（参考 Clack-Clack 逐帧观察）
    gazeX: spr(0), gazeY: spr(0),
    reachAmt: spr(0), reachX: spr(120), reachY: spr(210), reachSide: 'l', mouseReachUntil: 0,
    keyPopAt: -1, keyPopSide: 'l',
    blinkAt: (typeof performance !== 'undefined' ? performance.now() : 0) + 2200, blinkStart: -1, blinkAgainAt: 0,
    // 瞬时事件（眨眼 / 耳朵抖 / 被摸）会临时把帧率顶到 60fps 一小会儿，
    // 否则 10fps 下 165ms 的眨眼只会被采到一帧，等于没眨。
    burstUntil: 0,
    // 静息休眠期间被定时唤醒的那几百毫秒：不顶到 60fps，只让循环重新转起来
    // 60fps 档（打字/伸爪/手指按着）截止时间；burstUntil 是 30fps 档
    fastUntil: 0,
    keyRate: 0, lastKey: 0, lastActivity: performance.now(),
    mouse: { x: -9999, y: -9999 }, hasMouse: false,
    look: { x: 0, y: 0, until: 0 },
    action: null, actionStart: 0, actionDur: 0, actionT: 0, actionP: 0,
    actionLanded: false, sleepAfter: false, actionSound: '',
    pawTimer: null, moodTimer: null, idleTimer: null, sleepArmed: false
  };

  // ---------- 配置 ----------
  // 自定义配色 → 只能用 SVG：Live2D 的颜色是烘焙在贴图里的，改色对模型无效。
  // 与其让用户在设置页调半天颜色却看不到变化，不如按「有没有改过颜色」选后端。
  function hasCustomLook(d) {
    if (!d) return false;
    if (d.coatColor) return true;
    if (Number(d.coat || 0) !== 0) return true;
    if (Number(d.belly == null ? 1 : d.belly) !== 1) return true;
    if (d.blush === false) return true;   // 腮红只画在 SVG 上，关掉了也必须走 SVG 才看得见
    const eye = d.eye, collar = d.collar;
    if (eye && (typeof eye === 'object' || String(eye).toLowerCase() !== '#3a2a1a')) return true;
    if (collar && (typeof collar === 'object' || String(collar).toLowerCase() !== '#d94f4f')) return true;
    const pc = d.partColors || {};
    return Object.keys(pc).some(k => pc[k] != null);
  }
  function signature(d, s) {
    return JSON.stringify([
      d.id, d.breed, d.coat, d.coatColor, d.belly, d.eye, d.collar, d.blush, d.opacity, d.renderer,
      d.partColors,
      (s.desk || {}).showKeyboard, (s.desk || {}).showBone, (s.desk || {}).showKeyLabels,
      (s.desk || {}).keyboardColor, (s.desk || {}).keyColors, (s.desk || {}).theme
    ]);
  }
  function applyConfig(d, s) {
    if (!d) return;
    dog = d;
    settings = s || settings || {};
    // 声线跟着犬种走：吉娃娃是连珠高音、德牧是一声沉的
    try { if (window.KeyDogAudio && window.KeyDogAudio.setDog) window.KeyDogAudio.setDog(d); } catch (e) { }
    const sig = signature(d, settings);
    if (sig === artSig) return;
    artSig = sig;
    // 改配色/犬种会重建 DOM，静息快照里的旧图和旧节点全作废，先退出快照
    if (still) leaveStill();
    if (l2d) { try { l2d.destroy(); } catch (e) { } l2d = null; }
    const token = ++l2dToken;
    const want = d.renderer || 'auto';
    const useL2D = want !== 'svg'
      && !!(window.KeyDogLive2D && window.KeyDogLive2D.available && window.KeyDogLive2D.hasModel(d.breed))
      && (want === 'live2d' || !hasCustomLook(d));
    el.innerHTML = '<div id="bubble"></div><div id="fx"></div>'
      + (useL2D ? '<canvas id="live2d"></canvas>' : '')
      + window.KeyDogArt.renderDog(dog);
    bubbleEl = document.getElementById('bubble');
    svg = el.querySelector('svg');
    // v2.1.0 修复：旧快照 <img> 已经被 innerHTML 一起丢掉，但变量还指着它。
    // 之后进静息时会「把 SVG 藏起来、把快照显示出来」，而快照是游离节点 —— 狗会直接消失。
    snapImg = null;
    // 先保留 SVG 画面，等 Cubism 模型真正加载完再切换，避免切换犬种时闪白。
    el.classList.remove('live2d-on');
    if (useL2D) {
      const canvas = document.getElementById('live2d');
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round((canvas.clientWidth || el.clientWidth) * dpr));
      canvas.height = Math.max(1, Math.round((canvas.clientHeight || el.clientHeight) * dpr));
      window.KeyDogLive2D.load(d.breed, canvas).then((m) => {
        if (token !== l2dToken || dog !== d) { m.destroy(); return; }
        l2d = m;
        A.l2dBroken = false;
        el.classList.add('live2d-on');
        m.draw();
        wake(200, true);
      }).catch((e) => {
        // 模型/运行时坏了不能让桌宠消失：悄悄退回 SVG，保持功能完整
        console.warn('[KeyDog] Live2D 加载失败，回退 SVG:', e);
        if (token === l2dToken) {
          el.classList.remove('live2d-on');
          if (canvas) canvas.style.display = 'none';
        }
      });
    }
    el.style.opacity = String(dog.opacity ?? 1);
    const spec = (window.keydog && window.keydog.spec) || {};
    const theme = (spec.DESK_THEMES || {})[((settings.desk || {}).theme) || 'paw'];
    deskEl.innerHTML = window.KeyDogArt.renderDesk(settings.desk || {}, theme);
    cacheNodes();
  }

  // ---------- 气泡 / 声音 ----------
  let speechTimer = null;
  function say(text, ms) {
    if (!bubbleEl) bubbleEl = document.getElementById('bubble');
    if (!bubbleEl) return;
    bubbleEl.textContent = text;
    bubbleEl.classList.add('show');
    clearTimeout(speechTimer);
    speechTimer = setTimeout(() => bubbleEl && bubbleEl.classList.remove('show'), ms || 2200);
  }
  // 摸头时飘几颗爱心
  function hearts(n) {
    const fx = document.getElementById('fx');
    if (!fx) return;
    for (let i = 0; i < (n || 3); i++) {
      const s = document.createElement('span');
      s.className = 'heart';
      s.textContent = i % 2 ? '❤' : '♥';
      s.style.left = (26 + Math.random() * 46).toFixed(1) + '%';
      s.style.animationDelay = (i * 85) + 'ms';
      s.style.fontSize = (11 + Math.random() * 6).toFixed(0) + 'px';
      fx.appendChild(s);
      setTimeout(() => { if (s.parentNode) s.parentNode.removeChild(s); }, 1600);
    }
  }
  function soundCfg() { return (settings && settings.sound) || { enabled: false, volume: 0.5, keyboard: 'blue' }; }
  // force=true 只给「试听」用：绕过总开关与分项开关，但仍遵守音量。
  // 提醒铃（chime）有自己的开关 sound.reminder，不再被「肉垫音」开关牵连。
  // v1.8.0：每个动作的声音都由 audio.js 里各自的合成器负责，这里只管开关与音量。
  function sfx(name, force) {
    const cfg = soundCfg();
    if (!force) {
      if (!cfg.enabled) return;
      if (name === 'key' && cfg.keyboard === 'none') return;
      if (name === 'purr' && cfg.purr === false) return;
      if (name === 'bark' && cfg.bark === false) return;
      if (name === 'chime' && cfg.reminder === false) return;
      if ((name === 'paw' || name === 'bubble') && cfg.paw === false) return;
      if ((name === 'growl' || name === 'whine' || name === 'pant' || name === 'puff') && cfg.voice === false) return;
    }
    const A2 = window.KeyDogAudio; if (!A2) return;
    const vol = typeof cfg.volume === 'number' ? cfg.volume : 0.5;
    try {
      if (A2.setDog && dog) A2.setDog(dog);
      if (name === 'key') A2.key(cfg.keyboard || 'blue', vol);
      else if (name === 'purr') A2.purr(vol, 1.6);
      else if (name === 'bark') A2.bark(vol, { strength: 0.85 + (pers().bark || 0) * 0.35 });
      else if (name === 'growl') A2.growl(vol, 0.8);
      else if (name === 'whine') A2.whimper(vol);
      else if (name === 'pant') A2.pant(vol, 1.2);
      else if (name === 'puff') A2.huff(vol);
      else if (name === 'paw') A2.paw(vol);
      else if (name === 'bubble') A2.bubble(vol);
      else if (name === 'chime') A2.chime(vol);
    } catch (e) { /* 音频不可用时静默 */ }
  }
  // 动作音：19 个动作各有各的合成方式，声音之间不会「听起来一样」
  function sfxAction(id) {
    const cfg = soundCfg();
    if (!cfg.enabled || cfg.voice === false) return;
    const A2 = window.KeyDogAudio; if (!A2 || !A2.action) return;
    const vol = typeof cfg.volume === 'number' ? cfg.volume : 0.5;
    try {
      if (A2.setDog && dog) A2.setDog(dog);
      A2.action(id, vol);
    } catch (e) { /* 静默 */ }
  }

  // ---------- 性格：真的影响反应强度（以前只影响台词） ----------
  function pers() {
    const P2 = (SPEC.PERSONALITIES || {})[dog && dog.personality] || { pet: 0.5, bark: 0.3, sleep: 0.5, destroy: 0.2 };
    return P2;
  }

  // ---------- 状态切换（只改 mood，动作靠弹簧过渡） ----------
  function setMood(m, ms) {
    if (m !== 'action') A.action = null;
    A.mood = m;
    if (el) el.classList.toggle('sleeping', m === 'sleep');
    if (still) leaveStill();   // 状态变了就得让 SVG 出来，快照已经是旧姿态了
    clearTimeout(A.moodTimer);
    if (ms) A.moodTimer = setTimeout(() => { if (A.mood === m) setMood('idle'); }, ms);
  }

  // ---------- 真实犬类动作 ----------
  function playAction(id, ms) {
    if (!ACTIONS[id] || !svg) return;
    wake(1);   // 先把循环叫起来（A.action 一起来就自动进 20fps 档）
    clearTimeout(A.moodTimer);
    A.action = id;
    A.actionStart = performance.now();
    A.actionDur = ms || ACTIONS[id].duration || 1800;
    A.actionT = 0;
    A.actionP = 0;
    A.actionLanded = false;
    A.mood = 'action';
    if (el) el.classList.remove('sleeping');
    // 打断睡眠后要唤醒活动计时，否则下一帧又立刻睡着
    A.lastActivity = performance.now();
    A.sleepArmed = false;
    // 动作自己的声音（奔跑是四拍脚步、嗅闻是短吸气、甩毛是抖动……互不相同）
    sfxAction(id);
  }

  // ---------- 屏幕坐标 → SVG 用户坐标 ----------
  function toLocal(sx, sy) {
    if (!svg || !svg.getScreenCTM) return { x: 120, y: 96 };
    try {
      const p = svg.createSVGPoint(); p.x = sx; p.y = sy;
      const q = p.matrixTransform(svg.getScreenCTM().inverse());
      return { x: q.x, y: q.y };
    } catch (e) { return { x: 120, y: 96 }; }
  }

  // ---------- 键盘按键 ----------
  function flashKey(label) {
    const keys = deskEl.querySelectorAll('.kb-key');
    if (!keys.length) return null;
    const want = String(label || '').toUpperCase();
    const hits = [];
    keys.forEach(g => { if ((g.dataset.key || '').toUpperCase() === want) hits.push(g); });
    const k = hits.length ? hits[(Math.random() * hits.length) | 0] : keys[(Math.random() * keys.length) | 0];
    if (!k) return null;
    k.classList.add('pressed');
    clearTimeout(k._t);
    k._t = setTimeout(() => k.classList.remove('pressed'), 110);
    return k;
  }
  // 敲键浮标：猫猫敲键时键名会在爪边浮出，狗也照做（不写键盘历史，只显示当前键名）
  function showKeyPop(label, side, dx, dy) {
    if (!svg) return;
    const pop = svg.querySelector('.key-pop');
    const txt = pop && pop.querySelector('.key-pop-text');
    if (!pop || !txt) return;
    txt.textContent = String(label || '').slice(0, 4).toUpperCase() || '·';
    const baseX = side === 'l' ? 88 : 152;
    pop.dataset.x = String(clamp(baseX + (dx || 0), 44, 196));
    pop.dataset.y = String(clamp(200 + (dy || 0), 156, 224));
    A.keyPopAt = performance.now();
    A.keyPopSide = side;
  }
  function reachPaw(keyEl, label) {
    if (!keyEl || !svg) return;
    const cap = keyEl.querySelector('.cap') || keyEl;
    const r = cap.getBoundingClientRect();
    if (!r.width) return;
    const pt = toLocal(r.left + r.width / 2, r.top + r.height / 2);
    const paws = [['l', svg.querySelector('.paw-l')], ['r', svg.querySelector('.paw-r')]];
    let best = null;
    paws.forEach(([side, node]) => {
      if (!node) return;
      const bb = node.getBBox();
      const cx = bb.x + bb.width / 2;
      const d = Math.abs(cx - pt.x) + (side === 'l' ? 0 : 6);
      if (!best || d < best.d) best = { side, d, cx };
    });
    if (!best) return;
    const dx = clamp(pt.x - best.cx, -26, 26);
    const dy = clamp(pt.y - 220, -10, 7);
    if (best.side === 'l') { to(A.lPawX, dx, 460, 27); to(A.lPawY, dy, 460, 27); }
    else { to(A.rPawX, dx, 460, 27); to(A.rPawY, dy, 460, 27); }
    if (label) showKeyPop(label, best.side, dx, dy);
    clearTimeout(A.pawTimer);
    A.pawTimer = setTimeout(() => {
      // 收爪后必须把句柄清掉：静息快照的判据要看它，句柄留着就永远进不了静息
      A.pawTimer = 0;
      to(A.lPawX, 0); to(A.lPawY, 0); to(A.rPawX, 0); to(A.rPawY, 0);
    }, 150);
  }

  // ---------- 逐帧 ----------
  // 缓存节点：每帧少做几百次查询，动画才稳
  let N = {};
  let lastW = Object.create(null);
  // 脏写：算出来的值与上一帧相同就直接跳过，不产生样式重算
  function put(node, key, val) {
    if (!node || lastW[key] === val) return;
    lastW[key] = val;
    node.style.transform = val;
  }
  function putAttr(node, key, name, val) {
    if (!node || lastW[key] === val) return;
    lastW[key] = val;
    node.setAttribute(name, val);
  }
  function cacheNodes() {
    if (!svg) return;
    N = {
      rig: svg.querySelector('.rig'),
      body: svg.querySelector('.body-g'),
      head: svg.querySelector('.head-g'),
      tail: svg.querySelector('.tail-g'),
      earL: svg.querySelector('.ear-l'),
      earR: svg.querySelector('.ear-r'),
      eyes: [...svg.querySelectorAll('.eye')],
      irises: [...svg.querySelectorAll('.iris')],
      keyPop: svg.querySelector('.key-pop'),
      browL: [...svg.querySelectorAll('.brow-l')],
      browR: [...svg.querySelectorAll('.brow-r')],
      tongue: svg.querySelector('.tongue'),
      muzzle: svg.querySelector('.muzzle-g'),
      pawL: svg.querySelector('.paw-l'),
      pawR: svg.querySelector('.paw-r'),
      padL: svg.querySelector('.paw-l .paw-pads'),
      padR: svg.querySelector('.paw-r .paw-pads'),
      legBL: svg.querySelector('.leg-bl'),
      legBR: svg.querySelector('.leg-br'),
      legFL: svg.querySelector('.leg-fl'),
      legFR: svg.querySelector('.leg-fr'),
      armL: svg.querySelector('.arm-l'),
      armR: svg.querySelector('.arm-r'),
      // v1.8.0：可开合的嘴 + 笑眼 / 下眼睑
      jaw: svg.querySelector('.jaw'),
      mouthIn: svg.querySelector('.mouth-in'),
      eyeShut: [...svg.querySelectorAll('.eye-shut')],
      eyeballs: [...svg.querySelectorAll('.eyeball')],
      lidLow: [...svg.querySelectorAll('.lid-low')],
      tailType: svg.dataset.tail || 'curl',
      breedSize: Number(svg.dataset.size) || 1,
      fx: svg.querySelector('.fx-dog')
    };
    lastW = Object.create(null);   // 换了骨架就重算一遍脏写缓存
  }
  // 尾巴形状决定摆动幅度：小短尾摆不动，鞭尾一甩半圈
  function tailFactor() {
    return ({ stub: 0.55, whip: 1.3, long: 1.12, plume: 0.92, curl: 1 })[N.tailType] || 1;
  }
  // ---------- 自适应帧率（v1.8.1 性能）----------
  // 桌宠绝大部分时间在发呆，没必要 60fps 重绘整个 SVG。
  //   动作 / 打字 / 伸爪够鼠标 / 眨眼耳抖 → 60fps（走 rAF，跟手）
  //   清醒发呆 → 10fps
  //   睡着      → 4fps
  //   窗口隐藏  → 完全停止
  // 关键点：
  //  1) 低帧率时不能用「rAF + 跳帧」，那还是要每秒醒 60 次；改用定时器。
  //  2) 每出一帧，Chromium 都要把整张 345 节点 / 138 条路径 / 26 个渐变的 SVG
  //     重新栅格化一次，实测约 11ms。所以「帧率」直接等于 CPU 百分比，
  //     静息档只能往死里压——1.3% 幅度的呼吸，3fps 也完全看不出跳。
  const INTERVAL_FAST = 0;      // 打字 / 伸爪够鼠标 / 手指按在狗身上
  const INTERVAL_ACTION = 50;   // 动作表演：20fps。幅度大，看不出顿，但只有 30fps 的 2/3 成本
  const INTERVAL_BURST = 33;    // 眨眼 / 抖耳 / 鼠标跟随：30fps，窗口只有几百毫秒
  const INTERVAL_IDLE = 350;    // 静息（进静息快照前的过渡档）
  const INTERVAL_SLEEP = 500;   // 睡着
  let rafId = 0, timerId = 0, lastDraw = 0, paused = false;

  function stopLoop() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (timerId) { clearTimeout(timerId); timerId = 0; }
  }
  function scheduleNext(delay) {
    if (paused) return;
    if (delay > 0) {
      timerId = setTimeout(() => { timerId = 0; frame(nowMs()); }, delay);
    } else {
      rafId = requestAnimationFrame(frame);
    }
  }
  function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  // ---------- 瞬时唤醒 ----------
  // 30fps 的「补帧窗口」：眨眼（165ms）、抖耳、鼠标跟随、空闲小动作都靠它。
  // 静息档 3fps 拍不到这些瞬间，但一直跑 30fps 又太贵，所以只在事件发生时开窗。
  function wake(ms, fast) {
    const t = nowMs();
    const d = ms || 600;
    if (fast) A.fastUntil = Math.max(A.fastUntil, t + d);
    else A.burstUntil = Math.max(A.burstUntil, t + d);
    if (still) leaveStill();
    // 正卡在 3fps 的长等待里：立刻插一帧，别让这次交互干等 350ms
    if (!paused && !rafId && timerId) { stopLoop(); scheduleNext(0); }
  }

  // ---------- 静息快照（v1.8.1 性能的最后一块）----------
  // 这台机器（Intel 核显 + 虚拟显示器）上 Chromium 走的是软件合成：
  // 出一帧就要把整个 221×256 窗口重新做一次 alpha 混合，约 8ms。
  // 所以「内容变不变」比「内容多复杂」更要紧——连位图上的 CSS 呼吸都测得 16%。
  // 那就干脆让它不变：把当前的 SVG 原样栅格化成一张 img 贴上去，停掉 JS 循环，
  // 窗口没有新帧，DWM 直接复用缓存。实测单核 13% → 2%。
  // 一旦要动（动作 / 眨眼 / 鼠标 / 点击）就切回 SVG，由 JS 驱动。
  const STILL_DELAY = 2600;
  let still = false, snapImg = null;

  function enterStill() {
    if (still || paused || !svg) return;
    const fxBox = document.getElementById('fx');
    if (fxBox && fxBox.childElementCount) return;   // 有飘心/尘土在飞，等它散完
    try {
      // Live2D 模式下直接取 WebGL 画布当前帧；SVG 模式沿用栅格化序列化。
      // 两者都只生成一次位图，随后停掉 JS 循环，保住 v1.8.1 的省电效果。
      const snapSrc = (l2d && l2d.ready)
        ? (l2d.snapshot() || '')
        : (svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg)) : '');
      if (!snapSrc) return;
      // 换犬种/改配色会重建 DOM，旧快照节点已经不在文档里：必须重新建，否则画面会空白
      if (!snapImg || !snapImg.isConnected) {
        snapImg = document.createElement('img');
        snapImg.className = 'dog-snap';
        el.insertBefore(snapImg, el.firstChild);   // 垫在最底层，别盖住气泡和特效
      }
      snapImg.src = snapSrc;
      snapImg.style.display = 'block';
      // 快照期间把真实渲染层彻底藏起来（visibility 比 opacity:0 便宜：透明元素照样要栅格化）。
      // 代价是它收不到指针事件，所以同时给 #dog 打开 pointer-events，
      // 让整个狗区域仍能被点击/拖动 —— 这才叫得醒它。
      if (svg) svg.style.visibility = 'hidden';
      const cv = document.getElementById('live2d');
      if (cv) cv.style.visibility = 'hidden';
      document.body.classList.add('still');
      still = true;
      stopLoop();
    } catch (e) { /* 序列化失败就继续跑循环，不影响功能 */ }
  }
  function leaveStill() {
    if (!still) return;
    still = false;
    document.body.classList.remove('still');
    // 先让真实渲染层出来，再撤掉快照，避免中间出现一帧空白
    if (svg) svg.style.visibility = '';
    const cv = document.getElementById('live2d');
    if (cv) cv.style.visibility = '';
    if (snapImg) snapImg.style.display = 'none';
    lastDraw = 0;
    if (!paused && !rafId && !timerId) scheduleNext(0);
  }

  function frame(now) {
    // 本帧已经到来，句柄作废（否则 stopLoop 会取消一个已经执行的回调）
    rafId = 0; timerId = 0;
    if (paused) return;
    // 先定档（贵的在前）：
    //   手指按着狗（拖动 / 摸头）→ 60fps，要跟手
    //   狗自己的动作表演 / 打字陪伴 → 20fps（幅度小，看不出顿，成本只有 60fps 的 1/3）
    //   眨眼 / 抖耳 / 鼠标靠近 → 30fps，窗口只有几百毫秒
    //   睡着 → 2fps；其余都进静息快照
    const fast = A.fastUntil > now;
    const typed = A.mood === 'typing';
    const burst = A.burstUntil > now || A.mood === 'purr' || A.mood === 'bark';
    const interval = fast ? INTERVAL_FAST
      : (A.action || typed) ? INTERVAL_ACTION
        : burst ? INTERVAL_BURST
          : A.mood === 'sleep' ? INTERVAL_SLEEP : INTERVAL_IDLE;
    scheduleNext(interval);
    const dt = lastDraw ? Math.min(0.2, (now - lastDraw) / 1000) : 0.016;
    lastDraw = now;
    A.last = now;
    A.t += dt;
    if (!svg) return;
    // 空闲时暂停键盘扫光 / 骨头晃动的无限 CSS 动画，省掉整窗重绘
    // 键盘扫光 / 骨头晃动这类无限 CSS 动画：只在「真的在做动作」时放行。
    // 眨眼、抖耳这种 30fps 补帧窗口不放行——否则那几百毫秒里 CSS 动画按 60fps 跑，
    // 等于把省下来的帧又加倍还回去。
    const quiet = !(fast || A.action || A.mood === 'typing');
    if (quiet !== A.quiet) { A.quiet = quiet; document.body.classList.toggle('idle-quiet', quiet); }

    // 动作进度：动作是限时表演，结束自动回到 idle
    if (A.action) {
      A.actionT = now - A.actionStart;
      A.actionP = clamp(A.actionT / A.actionDur, 0, 1);
      if (A.actionP >= 1) {
        const was = A.action;
        A.action = null;
        // 真狗睡前会先「转两圈找窝」，转完才趴下 —— 这里把两段接起来
        if (A.sleepAfter && was === 'circle') {
          A.sleepAfter = false;
          setMood('sleep');
          say(pick(P.sleepy), 3000);
          window.keydog.send('dog-stats', { sleeps: 1 });
        } else setMood('idle');
      }
    }

    // 伸爪够鼠标：到时自动收爪
    if (A.mouseReachUntil && now > A.mouseReachUntil) {
      A.mouseReachUntil = 0;
      to(A.reachAmt, 0, 90, 16);
    }

    // 打字活跃度衰减
    A.keyRate *= Math.pow(0.02, dt);
    if (A.mood === 'typing' && now - A.lastKey > 700) setMood('idle');

    // 长时间无操作 → 睡觉；阈值由性格决定（胆小的先睡、活泼的撑得久）
    // 必须在 idle 状态才睡：以前是先置 sleepArmed 再看 mood，赶上正在做动作就永远睡不下去了
    if (!A.sleepArmed && dog && (dog.reactions || {}).sleep !== false && A.mood === 'idle'
      && now - A.lastActivity > 45000 * (0.8 + (pers().sleep || 0.5))) {
      A.sleepArmed = true;
      // 真狗不会说睡就睡：先转两圈找窝、低头闻一下，再趴下
      const canCircle = (dog.actions || {}).circle !== false && ACTIONS.circle;
      if (canCircle && !A.action && Math.random() < 0.65) {
        A.sleepAfter = true;
        playAction('circle', 2400);
      } else {
        setMood('sleep');
        say(pick(P.sleepy), 3000);
        window.keydog.send('dog-stats', { sleeps: 1 });
      }
    }

    const sleeping = A.mood === 'sleep';
    const breathSpd = sleeping ? 1.05 : 1.85;
    const breath = Math.sin(A.t * breathSpd);

    // ---- 动作参数：全部是连续量，和弹簧值叠加，不硬切姿态 ----
    let ax = 0, ay = 0, ar = 0, asx = 1, asy = 1;
    let ahx = 0, ahy = 0, arh = 0, aPawL = 0, aPawR = 0, aLegL = 0, aLegR = 0, aLegFL = 0, aLegFR = 0;
    let aTailAmp = null, aTailSpd = null, aTongue = null, aFx = '', aMuzzleY = 0, aMuzzleS = 0;
    if (A.action) {
      const p = A.actionP;
      const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      switch (A.action) {
        case 'run': {
          // 对角小跑：左前+右后、右前+左后交替；远端腿相位滞后，避免四条腿齐步走
          // v2.3.0：原 chase 与此共用同一段代码、只有幅度差一档，已合并进来（删 chase）
          const g = A.t * 15;
          ax = Math.sin(g) * 5;
          ay = 2.4 + Math.abs(Math.cos(g)) * 2.6;
          ar = Math.sin(g) * 1.8;
          aPawL = Math.sin(g) * 12;
          aPawR = Math.sin(g + Math.PI) * 12;
          aLegL = Math.sin(g + Math.PI) * 15;
          aLegR = Math.sin(g) * 15;
          aLegFL = -aPawR * 0.7;
          aLegFR = -aPawL * 0.7;
          ahx = Math.sin(g) * 2; ahy = 2 + Math.abs(Math.sin(g)) * 2; arh = Math.sin(g) * 2;
          aTailAmp = 16; aTailSpd = 6.5; aTongue = 0.9;
          aFx = 'run';
          break;
        }
        case 'jump': {
          const crouch = smoothstep(0.02, 0.19, p) * (1 - smoothstep(0.19, 0.32, p));
          const flight = Math.sin(Math.PI * clamp((p - 0.2) / 0.52, 0, 1));
          const land = smoothstep(0.72, 0.84, p) * (1 - smoothstep(0.86, 1, p));
          ay = crouch * 7 - flight * 42 + land * 3;
          ar = Math.sin(Math.PI * p * 2) * 3.5;
          asx = 1 + crouch * 0.06 - flight * 0.07 + land * 0.05;
          asy = 1 - crouch * 0.11 + flight * 0.13 - land * 0.08;
          aPawL = -18 * flight + 4 * crouch; aPawR = -18 * flight + 4 * crouch;
          aLegL = 24 * flight; aLegR = 24 * flight;
          aLegFL = -14 * flight; aLegFR = -14 * flight;
          ahy = -9 * flight + 5 * crouch; aTailAmp = 18; aTongue = 0.7; aFx = 'jump';
          if (p > 0.78 && !A.actionLanded) { A.actionLanded = true; impulse(A.squash, -2.2); }
          break;
        }
        case 'spin': {
          // v2.3.0：追尾巴 = 快速转「两圈」。原来和 roll / circle 一样只转一圈，
          // 三个动作的旋转轨迹差不到 15°，肉眼分不出；靠圈数 × 速度把它们拉开差距。
          ar = 720 * ease;
          ay = -3 * Math.sin(Math.PI * p);
          asx = 1 + 0.03 * Math.sin(Math.PI * p * 2);
          aPawL = 6 * Math.sin(Math.PI * p); aPawR = 6 * Math.sin(Math.PI * p);
          aTailAmp = 20; aTailSpd = 9; ahy = -3; aTongue = 0.6;
          break;
        }
        case 'shake': {
          const env = Math.sin(Math.PI * p) ** 2;
          const w = A.t * 34;
          ax = Math.sin(w) * 5 * env;
          ar = Math.sin(w - 0.6) * 4 * env;
          ahy = Math.sin(w) * 3.5 * env; arh = Math.sin(w + 0.4) * 6 * env;
          aTailAmp = 14 * env; aTailSpd = 10; aTongue = 0.4 * env; aFx = 'shake';
          break;
        }
        case 'scratch': {
          const itch = Math.sin(A.t * 26);
          ahy = 9; arh = -12; aPawR = 3;
          aLegR = -46 + itch * 14;
          aLegFR = -10 + itch * 5;
          aTailAmp = 6;
          break;
        }
        case 'sniff': {
          const seek = Math.sin(A.t * 3.2), breath = Math.sin(A.t * 11);
          ahy = 14 + breath * 1.8; arh = 7;
          ax = seek * 2; aPawL = 1; aPawR = 1;
          aMuzzleY = 4 + breath * 1.2; aMuzzleS = 1.03 + breath * 0.02;
          aTailAmp = 4; aTailSpd = 1; aFx = 'sniff';
          break;
        }
        case 'stretch': {
          // v2.3.0：改成「伸到位→保持→收回」。原来和 playBow 一样是单峰正弦，
          // 两者都是「前低后高」的中点姿态，只能靠幅度区分，实测关节差不到 9。
          // 加上 1 秒保持段之后，节奏完全不同：一个是慢慢拉长并停住，一个是弹跳。
          const h = smoothstep(0.05, 0.3, p) * (1 - smoothstep(0.72, 0.98, p));
          asx = 1 + h * 0.15; asy = 1 - h * 0.11;
          ahy = 12 * h; aPawL = 10 * h; aPawR = 10 * h;
          aLegL = -9 * h; aLegR = -9 * h;
          aLegFL = 8 * h; aLegFR = 8 * h;
          ay = 4 * h; aTailAmp = 3; aTongue = 0.25;
          break;
        }
        case 'beg': {
          const h = Math.sin(Math.PI * p);
          ay = -24 * h;
          asx = 1 - h * 0.13; asy = 1 + h * 0.17;
          aPawL = -28 * h; aPawR = -28 * h;
          aLegL = 10 * h; aLegR = 10 * h;
          aLegFL = -12 * h; aLegFR = -12 * h;
          ahy = -12 * h; aTailAmp = 14; aTongue = 0.8; aFx = 'jump';
          break;
        }
        case 'playBow': {
          // v2.3.0：加「邀玩弹动」。真狗摆这个姿势时会前后一弹一弹地邀请，
          // 而 stretch 是静态拉长——两者单看中点姿态很像，靠这个节奏分开。
          const h = Math.sin(Math.PI * p);
          const bounce = Math.sin(p * Math.PI * 4) * h;
          asx = 1 + h * 0.08;
          asy = 1 - h * 0.08 + bounce * 0.05;
          ahy = 18 * h + bounce * 3;
          aPawL = 8 * h; aPawR = 8 * h;
          aLegL = 14 * h; aLegR = 14 * h;
          aLegFL = -10 * h; aLegFR = -10 * h;
          ay = -5 * h - Math.abs(bounce) * 3;
          aTailAmp = 18; aTailSpd = 9; aTongue = 0.7;
          break;
        }
        case 'sit': {
          const h = smoothstep(0.08, 0.72, p);
          ay = 10 * h; asx = 1 - h * 0.05; asy = 1 + h * 0.06;
          aPawL = 2 * h; aPawR = 2 * h;
          aLegL = -32 * h; aLegR = -32 * h;
          ahy = -3 * h; aMuzzleY = 1 * h; aTailAmp = 5; aTailSpd = 1.2;
          break;
        }
        case 'lie': {
          const h = smoothstep(0.05, 0.62, p);
          ay = 22 * h; asx = 1 + h * 0.1; asy = 1 - h * 0.13;
          ahy = 10 * h; arh = -5 * h;
          aPawL = 12 * h; aPawR = 12 * h;
          aLegL = -22 * h; aLegR = -22 * h;
          aLegFL = 8 * h; aLegFR = 8 * h;
          aMuzzleY = 4 * h; aTailAmp = 2; aTailSpd = 0.7;
          break;
        }
        case 'tilt': {
          const h = Math.sin(Math.PI * p);
          arh = -18 * h; ahy = 2 * h; ar = 2 * h; aTailAmp = 5;
          break;
        }
        case 'lick': {
          const h = Math.sin(Math.PI * p);
          aTongue = 0.95 * h; aMuzzleY = 2 * h; ahy = 2 * h; arh = 4 * h; aTailAmp = 5;
          break;
        }
        // ---- v1.8.0 四个「全套习性」----
        case 'yawn': {
          // 打哈欠：头往后仰、嘴张到最大、前腿绷直、耳朵向后贴
          const h = smoothstep(0.08, 0.42, p) * (1 - smoothstep(0.7, 0.98, p));
          ahy = -11 * h; arh = -7 * h;
          asx = 1 + h * 0.05; asy = 1 + h * 0.08;
          aPawL = -7 * h; aPawR = -7 * h;
          aLegFL = 11 * h; aLegFR = 11 * h;
          aTongue = 0.55 * h; aMuzzleY = -2 * h; aMuzzleS = 0.02 * h;
          aTailAmp = 1.5; aTailSpd = 0.5;
          break;
        }
        case 'dig': {
          // 刨地：屁股撅起、头压低、两只前爪快速交替、后腿蹬住
          const g = A.t * 13;
          ahy = 15; arh = 3;
          ay = 5 + Math.abs(Math.sin(g)) * 1.4;
          asx = 1.02; asy = 0.97;
          aPawL = -9 + Math.sin(g) * 15;
          aPawR = -9 + Math.sin(g + Math.PI) * 15;
          aLegL = -10; aLegR = -10; aLegFL = 4; aLegFR = 4;
          aTailAmp = 15; aTailSpd = 7; aTongue = 0.45; aFx = 'dig';
          break;
        }
        case 'circle': {
          // 转圈找窝：压低身体绕一圈（慢，一圈用掉 2.1s，而 spin 是 1.6s 转两圈），
          // 边转边低头闻地，最后 1/4 直接趴下（与 sleep 接续）。
          // v2.3.0：靠「慢 × 一圈 × 低头 × 结尾趴下」与 spin 的「快 × 两圈 × 上浮」区分开。
          const q = smoothstep(0.04, 0.74, p);
          ar = 360 * q;
          ay = 3 + Math.sin(Math.PI * p) * 1.5;
          ahy = 13 * smoothstep(0.08, 0.36, p) * (1 - smoothstep(0.62, 0.86, p));
          aMuzzleY = 2.2 * (1 - smoothstep(0.62, 0.8, p));
          aLegL = Math.sin(A.t * 11) * 7; aLegR = Math.sin(A.t * 11 + Math.PI) * 7;
          aPawL = 2; aPawR = 2;
          aTailAmp = 7; aTailSpd = 3.4;
          if (p > 0.76) {
            const h = smoothstep(0.76, 1, p);
            ay += 19 * h; asx = 1 + 0.09 * h; asy = 1 - 0.12 * h;
            aPawL = 12 * h; aPawR = 12 * h;
            aLegL = -20 * h; aLegR = -20 * h;
            aMuzzleY = 3.5 * h; aTailAmp = 2;
          }
          break;
        }
        case 'nuzzle': {
          // 蹭你：脑袋往一侧顶过去蹭，身体跟着靠，尾巴摆得飞快
          const h = Math.sin(Math.PI * p);
          ahx = 7 * h; ahy = 6 * h; arh = 9 * h;
          ax = 3 * h; ar = 2.5 * h;
          asx = 1 + 0.02 * h; asy = 1 + 0.02 * h;
          aTailAmp = 19; aTailSpd = 8.5; aTongue = 0.2;
          break;
        }
        default: break;
      }
      if (N.fx) N.fx.setAttribute('class', 'fx-dog' + (aFx ? ' ' + aFx : ''));
    } else if (N.fx && N.fx.getAttribute('class') !== 'fx-dog') {
      N.fx.setAttribute('class', 'fx-dog');
    }

    // ---- 表情（v1.8.0）----
    // 同一只狗：叫的时候张大嘴、舔的时候舌尖顶出来、哈欠是「O」形、
    // 喘是半张嘴带舌头、挠痒是眯眼——这些区别比换动作名字更让人一眼看懂它在干嘛。
    let mouthT = 0.05, tongueT2 = 0, squintT = 0, lidLowT = 0;
    if (sleeping) { mouthT = 0.04; squintT = 0.92; lidLowT = 0.35; }
    else if (A.mood === 'purr') { mouthT = 0.24; squintT = 0.8; }
    else if (A.mood === 'bark') { mouthT = 0.95; tongueT2 = 0.5; }
    else if (A.mood === 'happy') { mouthT = 0.5; tongueT2 = 0.55; squintT = 0.42; }
    else if (A.mood === 'yawn') { mouthT = 1; squintT = 0.9; }
    else if (A.mood === 'typing') { mouthT = 0.06; squintT = 0.12; }
    const ap = A.action ? clamp(A.actionP, 0, 1) : 0;
    switch (A.action) {
      case 'run': mouthT = 0.55; tongueT2 = 1; squintT = 0.18; break;
      case 'jump': { const h = Math.sin(Math.PI * clamp((ap - 0.18) / 0.6, 0, 1)); mouthT = 0.3 + h * 0.55; tongueT2 = h * 0.9; break; }
      case 'spin': mouthT = 0.45; tongueT2 = 0.33; break;
      case 'shake': mouthT = 0.3; squintT = 0.45; break;
      case 'scratch': mouthT = 0.12; squintT = 0.55; lidLowT = 0.3; break;
      case 'sniff': mouthT = 0.05; squintT = 0.35; break;
      case 'stretch': mouthT = 0.4; squintT = 0.5; tongueT2 = 0.2; break;
      case 'beg': mouthT = 0.3; squintT = 0.25; tongueT2 = 0.4; break;
      case 'playBow': mouthT = 0.85; tongueT2 = 0.9; squintT = 0.3; break;
      case 'sit': mouthT = 0.1; squintT = 0.2; break;
      case 'lie': mouthT = 0.08; squintT = 0.35; break;
      case 'tilt': mouthT = 0.1; squintT = 0.15; break;
      case 'lick': mouthT = 0.4; tongueT2 = 1; squintT = 0.3; break;
      case 'yawn': {
        const h = smoothstep(0.08, 0.42, ap) * (1 - smoothstep(0.7, 0.98, ap));
        mouthT = Math.max(mouthT, h); squintT = 0.92 * h; break;
      }
      case 'dig': mouthT = 0.3; tongueT2 = 0.55; squintT = 0.25; break;
      case 'circle': mouthT = 0.06; squintT = 0.4; break;
      case 'nuzzle': mouthT = 0.2; squintT = 0.6; tongueT2 = 0.15; break;
      default: break;
    }
    to(A.mouth, mouthT, 210, 22);
    to(A.squint, squintT, 130, 16);
    to(A.lidLow, lidLowT, 130, 16);

    // 头部朝鼠标 / 随机张望：眼睛先到、头慢半拍跟过去，比头眼同步更像活物
    let tx = 0, ty = 0, tr = 0, gx = 0, gy = 0;
    let pt = null;
    const trackMouse = (dog.reactions || {}).mouse !== false && A.hasMouse;
    if (trackMouse) {
      pt = toLocal(A.mouse.x, A.mouse.y);
      tx = clamp((pt.x - 120) / 26, -1, 1) * 5.6;
      ty = clamp((pt.y - 96) / 30, -1, 1) * 4;
      tr = clamp((pt.x - 120) / 26, -1, 1) * 7;
      gx = clamp((pt.x - 120) / 40, -1, 1);
      gy = clamp((pt.y - 96) / 46, -1, 1);
      if ((settings.desk || {}).mouseViaDogView) tr = -tr;
    } else if (A.look.until > A.t) {
      tx = A.look.x; ty = A.look.y; tr = A.look.x * 0.9;
      gx = clamp(A.look.x / 22, -1, 1); gy = clamp(A.look.y / 8, -1, 1);
    }
    // 敲键时视线瞟向在动的那只爪（猫猫敲键就是眼神跟着爪走）
    if (A.mood === 'typing' && now - A.keyPopAt < 420) gx += A.keyPopSide === 'l' ? -0.45 : 0.45;
    if (A.mouseReachUntil > now) {
      gx = clamp((A.reachX.x - 120) / 50, -1, 1);
      gy = clamp((A.reachY.x - 96) / 50, -1, 1);
    }
    if (sleeping) { tr = -4; ty = 4; tx = 0; gx = 0; gy = 0; }
    if (A.mood === 'bark') { ty -= 3; }
    if (A.action) { tx += ahx; ty += ahy; tr += arh; }
    to(A.headX, tx, 58, 15);
    to(A.headY, ty, 58, 15);
    to(A.headRot, tr, 52, 14);
    to(A.gazeX, clamp(gx, -1, 1) * 2.6, 95, 16);
    to(A.gazeY, clamp(gy, -1, 1) * 1.8, 95, 16);

    // 尾巴：速度和幅度跟随情绪 / 打字节奏，并且按犬种尾型缩放
    // （柯基的小短尾摆不了半圈，灵缇的鞭尾一甩就是大弧）
    // 静息档只有 3fps，摆太快就成「跳格」了：把静息摆速压到 0.55Hz
    // （周期 1.8 秒，每周期还能采到 5 帧），看着是「悠着扫」；
    // 兴奋（purr / 打字 / 动作）时帧率本来就上去了，速度照旧放得开。
    const tf = tailFactor();
    let wagAmp = sleeping ? 1.6 : A.mood === 'purr' ? 5 : A.mood === 'bark' ? 15 : 8 + Math.min(9, A.keyRate * 16);
    let wagSpd = sleeping ? 0.4 : A.mood === 'purr' ? 4.8 : 0.55 + Math.min(2.8, A.keyRate * 4);
    if (A.action && aTailAmp !== null) wagAmp = aTailAmp;
    if (A.action && aTailSpd !== null) wagSpd = aTailSpd;
    wagAmp *= tf;
    // 真狗摆尾不是纯正弦：主摆叠加慢速偏移，兴奋时尾巴带一点螺旋感
    const tailAngle = Math.sin(A.t * wagSpd * Math.PI) * wagAmp
      + Math.sin(A.t * wagSpd * Math.PI * 0.47 + 1.1) * wagAmp * 0.26
      - (A.mood === 'bark' ? 10 : 0);

    // 眨眼：左右眼错开 28ms，偶尔连眨两下；purr/睡意仍压成眯眼
    if (A.blinkAgainAt && now >= A.blinkAgainAt) { A.blinkAgainAt = 0; A.blinkStart = now; A.burstUntil = now + 420; }
    if (A.blinkStart < 0 && now > A.blinkAt) {
      A.blinkStart = now;
      A.blinkAt = now + 2400 + Math.random() * 5200;
      A.blinkAgainAt = Math.random() < 0.18 ? now + 235 : 0;
      A.burstUntil = now + 420;   // 眨眼这 400ms 用 60fps 拍，眼皮才落得下去
    }
    const lidOpen = (t) => {
      if (A.blinkStart < 0) return 1;
      const p = (t - A.blinkStart) / 165;
      return p <= 0 || p >= 1 ? 1 : 1 - Math.sin(Math.PI * p);
    };
    let openL = lidOpen(now), openR = lidOpen(now - 28);
    if (A.blinkStart > 0 && now - A.blinkStart > 200) A.blinkStart = -1;
    // 眯眼不再靠把眼球压扁（会压出一根白条，像翻白眼）：
    // squint 高到一定程度就直接换成一条上弯的弧，「笑眯眯」和「睡着」都读得出来。
    const shut = smoothstep(0.58, 0.8, clamp(A.squint.x, 0, 1));

    // 耳朵：不只「偶尔抖一下」——每个动作的耳朵朝向不同
    // 闻东西时耳朵前压、害怕/请求时向后贴、打哈欠时全放松
    if (!sleeping && Math.random() < dt * 0.14) {
      impulse(A.earL, -70 - Math.random() * 40);
      A.burstUntil = now + 380;   // 抖耳是一瞬间的事，低帧率下会漏掉
      setTimeout(() => impulse(A.earR, -55 - Math.random() * 35), 140);
    }
    const tiltEar = A.action === 'tilt' ? 22 * Math.sin(Math.PI * A.actionP) : 0;
    let earL = 0, earR = 0;
    switch (A.action) {
      case 'sniff': earL = -11; earR = -11; break;
      case 'dig': earL = -7; earR = -7; break;
      case 'yawn': earL = 15; earR = 15; break;
      case 'beg': earL = 12; earR = 12; break;
      case 'lie': earL = 7; earR = 7; break;
      case 'nuzzle': earL = 9; earR = -4; break;
      default: break;
    }
    if (sleeping) { to(A.earL, 3, 60, 12); to(A.earR, -3, 60, 12); }
    else { to(A.earL, earL, 130, 15); to(A.earR, earR + tiltEar, 130, 15); }

    // 舌头：嘴闭着的时候不能把舌尖顶出来（否则会穿过下颌），跟着张口程度一起放
    let tongueT = sleeping ? 0 : A.mood === 'typing' ? 0.18 : A.mood === 'bark' ? 0.85 :
      A.mood === 'happy' ? 0.55 : A.mood === 'yawn' ? 0.3 : 0.06;
    if (A.action && aTongue !== null) tongueT = Math.max(tongueT, aTongue);
    tongueT = Math.max(tongueT, tongueT2);
    tongueT *= 0.15 + 0.85 * clamp(A.mouth.x, 0, 1);
    to(A.tongue, tongueT, 150, 17);

    // 打字时身体轻微起伏
    const typeBounce = A.mood === 'typing' ? Math.sin(A.t * 26) * 1.1 * Math.min(1, A.keyRate * 2) : 0;

    // 弹簧积分：低帧率时 dt 会变大，分步积分才不会被「大步长」积爆
    const springs = [A.headX, A.headY, A.headRot, A.lPawX, A.lPawY, A.rPawX, A.rPawY,
      A.tongue, A.squash, A.earL, A.earR, A.mouth, A.squint, A.lidLow,
      A.gazeX, A.gazeY, A.reachAmt, A.reachX, A.reachY];
    const steps = dt > 0.033 ? Math.ceil(dt / 0.0166) : 1;
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) for (let j = 0; j < springs.length; j++) tick(springs[j], sdt);

    // 伸爪够鼠标 + 打字重心偏移：猫猫抬爪时身体会往对侧微微压，狗也照做
    const reachP = A.reachAmt.x;
    const reachL = A.reachSide === 'l' ? 1 : 0, reachR = 1 - reachL;
    const reachDX = clamp(A.reachX.x - (reachL ? 88 : 152), -58, 58) * reachP;
    const reachDY = clamp(A.reachY.x - 212, -42, 16) * reachP;
    const pawBias = A.mood === 'typing'
      ? clamp((A.lPawX.x - A.rPawX.x + reachDX * (reachL - reachR)) / 22, -1, 1) : 0;

    // v2.1.0：被拎起来的时候要像真狗一样缩爪、身体轻轻晃。
    // 旧版拖拽时狗是完全静止的一张图，窗口在动、狗像贴纸一样贴在上面。
    if (A.dragging) {
      const sway = Math.sin(A.t * 7.5);
      ar += sway * 1.8 - 2.6;
      ay -= 3 + Math.abs(sway) * 1.2;
      aPawL -= 13; aPawR -= 13;
      aLegL += 9; aLegR += 9;
      ahy += 3;
    }

    // ---- 应用 ----
    // 脏写：字符串没变就不碰 DOM。24fps 下大部分帧里大半部件其实没动，
    // 跳过这些写入，等于把每帧的样式重算量砍掉一大半。
    // v2.1.0 修复：sq 原先只声明在 if (N.rig) 块里，Live2D 分支（l2d.set('bodyY', … sq …)）
    // 引用它时抛 ReferenceError —— Live2D 模式下每帧都在这里崩，参数写不进去、动画全停。
    const sq = A.squash.x;
    if (N.rig) {
      put(N.rig, 'rig',
        `translate(${ax.toFixed(2)}px, ${(ay + sq * 2.4).toFixed(2)}px) rotate(${ar.toFixed(2)}deg) ` +
        `scale(${(asx * (1 - sq * 0.035)).toFixed(3)}, ${(asy * (1 + sq * 0.055)).toFixed(3)})`);
    }
    if (N.body) put(N.body, 'body',
      `translate(${(pawBias * 1.4).toFixed(2)}px, ${(typeBounce * 0.4).toFixed(2)}px) `
      + `rotate(${(-pawBias * 0.9 + Math.sin(A.t * 0.7) * 0.18).toFixed(2)}deg) `
      + `scaleY(${(1 + breath * 0.014).toFixed(4)})`);

    if (N.head) put(N.head, 'head',
      `translate(${(A.headX.x - pawBias * 0.5).toFixed(2)}px, ${(A.headY.x + breath * 0.9 + typeBounce).toFixed(2)}px) rotate(${A.headRot.x.toFixed(2)}deg)`);

    if (N.tail) put(N.tail, 'tail', `rotate(${tailAngle.toFixed(2)}deg)`);
    if (N.earL) put(N.earL, 'earL', `rotate(${(A.earL.x + (A.action === 'shake' ? Math.sin(A.t * 36) * 8 : 0)).toFixed(2)}deg)`);
    if (N.earR) put(N.earR, 'earR', `rotate(${(A.earR.x - (A.action === 'shake' ? Math.sin(A.t * 36) * 8 : 0)).toFixed(2)}deg)`);

    N.eyes.forEach((n, i) => put(n, 'eye' + i, `scaleY(${(i === 0 ? openL : openR).toFixed(3)})`));
    // 闭眼/笑眼：眼球与虹膜淡出，换成一条上弯的弧；下眼睑单独控制「困」
    N.eyeballs.forEach((n, i) => putAttr(n, 'ball' + i, 'opacity', (1 - shut).toFixed(2)));
    N.eyeShut.forEach((n, i) => putAttr(n, 'shut' + i, 'opacity', shut.toFixed(2)));
    N.lidLow.forEach((n, i) => putAttr(n, 'lowlid' + i, 'opacity', clamp(A.lidLow.x, 0, 1).toFixed(2)));
    if (N.irises) N.irises.forEach((n, i) => {
      // key 必须带下标：左右虹膜共用同一个 'iris' 会让脏写缓存把第二次写入判成
      // 「和上一帧一样」而跳过，右眼的瞳孔从此不再跟随视线（而两边视线值本来就相同，
      // 所以第一次循环写完后缓存必然命中，这个 bug 是 100% 必现的）。
      put(n, 'iris' + i, `translate(${A.gazeX.x.toFixed(2)}px, ${A.gazeY.x.toFixed(2)}px)`);
      putAttr(n, 'irisO' + i, 'opacity', (1 - shut).toFixed(2));
    });
    const bd = Math.min(openL, openR) < 0.9 || A.mood === 'bark' ? 4 : 0;
    N.browL.forEach((n, i) => put(n, 'browL' + i, `rotate(${-bd}deg)`));
    N.browR.forEach((n, i) => put(n, 'browR' + i, `rotate(${bd}deg)`));

    // 嘴：下颌绕唇线转开 0~16°，同时点亮口腔 —— 叫/哈欠/喘/舔全靠这一层区分
    const mo = clamp(A.mouth.x, 0, 1);
    if (N.jaw) put(N.jaw, 'jaw', `rotate(${(mo * 16).toFixed(2)}deg)`);
    if (N.mouthIn) {
      putAttr(N.mouthIn, 'mouthIn', 'opacity', (mo * 0.95).toFixed(2));
      put(N.mouthIn, 'mouthInY', `scaleY(${(0.7 + mo * 0.5).toFixed(2)})`);
    }

    if (N.tongue) {
      // 舔鼻子的方向和喘气不一样：舔嘴时舌头翻上去沿鼻梁扫一圈（real dog），
      // 喘/叫时舌头是垂下来的。同一个部件，两种朝向，一眼就能看出在干嘛。
      const licking = A.action === 'lick';
      const flip = licking ? ' rotate(180deg)' : '';
      const lenK = licking ? 0.58 : 1;   // 翻上去时短一点，只够到鼻头，别糊住整张脸
      put(N.tongue, 'tongue', `translateY(${(A.tongue.x * 3).toFixed(2)}px) scaleY(${((0.5 + A.tongue.x * 0.85) * lenK).toFixed(3)})${flip}`);
      putAttr(N.tongue, 'tongueO', 'opacity', clamp(A.tongue.x * 1.15, 0, 1).toFixed(2));
    }
    const typing = A.mood === 'typing' ? 1 : 0;
    if (N.pawL) put(N.pawL, 'pawL',
      `translate(${(A.lPawX.x + reachDX * reachL).toFixed(2)}px, `
      + `${(A.lPawY.x + aPawL + reachDY * reachL + Math.max(0, -Math.sin(A.t * 26)) * 0.9 * typing).toFixed(2)}px) `
      + `rotate(${(aLegL * 0.18 + 12 * reachP * reachL).toFixed(2)}deg)`);
    if (N.pawR) put(N.pawR, 'pawR',
      `translate(${(A.rPawX.x + reachDX * reachR).toFixed(2)}px, `
      + `${(A.rPawY.x + aPawR + reachDY * reachR + Math.max(0, Math.sin(A.t * 26)) * 0.9 * typing).toFixed(2)}px) `
      + `rotate(${(aLegR * 0.18 - 12 * reachP * reachR).toFixed(2)}deg)`);
    if (N.armL) put(N.armL, 'armL', `rotate(${(12 * reachP * reachL).toFixed(2)}deg)`);
    if (N.armR) put(N.armR, 'armR', `rotate(${(-12 * reachP * reachR).toFixed(2)}deg)`);
    if (N.muzzle) put(N.muzzle, 'muzzle',
      `translateY(${aMuzzleY.toFixed(2)}px) scale(${(1 + aMuzzleS).toFixed(3)}, ${(1 - aMuzzleS * 0.35).toFixed(3)})`);
    if (N.legBL) put(N.legBL, 'legBL', `rotate(${aLegL.toFixed(2)}deg)`);
    if (N.legBR) put(N.legBR, 'legBR', `rotate(${aLegR.toFixed(2)}deg)`);
    if (N.legFL) put(N.legFL, 'legFL', `rotate(${aLegFL.toFixed(2)}deg)`);
    if (N.legFR) put(N.legFR, 'legFR', `rotate(${aLegFR.toFixed(2)}deg)`);
    // 抬起前爪 / 奔跑腾空 / 够鼠标时露出肉垫
    const padL = clamp(Math.max(0, -(aPawL + A.lPawY.x + reachDY * reachL)) / 18, 0, 1);
    const padR = clamp(Math.max(0, -(aPawR + A.rPawY.x + reachDY * reachR)) / 18, 0, 1);
    if (N.padL) putAttr(N.padL, 'padL', 'opacity', padL.toFixed(2));
    if (N.padR) putAttr(N.padR, 'padR', 'opacity', padR.toFixed(2));

    // 敲键浮标：上浮 + 缩放 + 淡出，像猫猫爪边冒出的键名
    if (N.keyPop) {
      const age = now - A.keyPopAt;
      if (A.keyPopAt > 0 && age >= 0 && age < 620) {
        const p = age / 620;
        const rise = -10 * (1 - Math.pow(1 - p, 2));
        const scale = 0.8 + 0.2 * Math.min(1, p / 0.18);
        const px = Number(N.keyPop.dataset.x || 120), py = Number(N.keyPop.dataset.y || 200);
        put(N.keyPop, 'keyPop', `translate(${px.toFixed(1)}px, ${(py + rise).toFixed(1)}px) scale(${scale.toFixed(3)})`);
        putAttr(N.keyPop, 'keyPopO', 'opacity', (p < 0.65 ? 1 : 1 - (p - 0.65) / 0.35).toFixed(2));
      } else putAttr(N.keyPop, 'keyPopO', 'opacity', '0');
    }

    // ---- Live2D 写出端 ----
    // 数值全部来自上面同一组弹簧/动作计算：SVG 只是回退后端，语义只算一次。
    // v2.1.0：整段加保护。任何一个参数写失败都不该让这一帧后面的静息判定/帧调度一起崩掉
    //（旧版 l2d.set 里一个 ReferenceError 就让 Live2D 模式每帧抛异常、动画彻底停住）。
    if (l2d && l2d.ready) {
      try {
        const n = (v, k) => clamp(v / k, -1, 1);
        const p01 = (v) => clamp(v, 0, 1);
        // v2.2.0：归一化除数改成「SVG 里真实的摆动幅度」（横 5.6 / 纵 4 / 旋转 8 度），
        // 这样归一化后的 ±1 正好对上模型的满量程。旧版按 12/12/20 归一化，
        // 头只用到模型量程的 4 成，Live2D 下看起来「几乎不跟手」。
        l2d.set('headX', n(A.headX.x + ahx, 6));
        l2d.set('headY', n(A.headY.x + ahy + breath * 0.9 + typeBounce, 4));
        l2d.set('headRot', n(A.headRot.x + arh, 8));
        l2d.set('bodyX', n(ax + pawBias * 1.4, 22));
        l2d.set('bodyY', n(ay + sq * 2.4 + typeBounce * 0.4, 45));
        l2d.set('bodyZ', n(ar - pawBias * 0.9, 12));
        l2d.set('tail', n(tailAngle, 30));
        l2d.set('earL', n(A.earL.x, 22));
        l2d.set('earR', n(A.earR.x, 22));
        l2d.set('eyeL', p01(openL * (1 - shut)));
        l2d.set('eyeR', p01(openR * (1 - shut)));
        l2d.set('gazeX', n(A.gazeX.x, 2.6));
        l2d.set('gazeY', n(A.gazeY.x, 1.8));
        l2d.set('mouth', p01(A.mouth.x));
        l2d.set('tongue', p01(A.tongue.x));
        l2d.set('pawL', n(A.lPawX.x + aPawL + reachDX * reachL, 26));
        l2d.set('pawR', n(A.rPawX.x + aPawR + reachDX * reachR, 26));
        l2d.set('legL', n(aLegL, 30));
        l2d.set('legR', n(aLegR, 30));
        l2d.set('legFL', n(aLegFL, 30));
        l2d.set('legFR', n(aLegFR, 30));
        l2d.set('browL', n(-bd, 6));
        l2d.set('browR', n(bd, 6));
        l2d.draw();
      } catch (e) {
        if (!A.l2dBroken) { A.l2dBroken = true; console.warn('[KeyDog] Live2D 绘制异常，已暂停该后端:', e); }
      }
    }

    // ---- 静息快照：这一帧画完就把循环停掉，画面冻成一张图 ----
    // 判据是「真的没事干」：没动作、没交互、不在打字、没有待补的眨眼/抖耳
    if (!A.action && !A.pawTimer && !A.sleepAfter && !fast && !burst && !A.dragging
      && (A.mood === 'idle' || A.mood === 'sleep')
      && now - A.lastActivity > STILL_DELAY) {
      enterStill();
    }
  }
  // 启动：第一帧立刻跑，之后由 scheduleNext 自己续
  frame(nowMs());

  // ---------- 空闲小动作 ----------
  function scheduleIdle() {
    clearTimeout(A.idleTimer);
    A.idleTimer = setTimeout(() => {
      try {
        if (!dog) return;
        const r = dog.reactions || {};
        if (r.idlePlay === false || A.mood !== 'idle') return;
        // 静息休眠期间到点了：先起床，这一轮的抖耳/张望/小动作才有帧可画
        wake(800);
        const p = dog.personality || 'gentle';
        const n = Math.random();
        // 真实动作优先：性格决定更常做哪类动作；设置里可逐项关掉
        // v1.8.0 按「真狗一天会做什麼」重排：活泼的多跑跳、温顺的多蹭人、暴躁的多挠痒哼唧、胆小的多闻
        const on = dog.actions || {};
        const pools = {
          lively:  ['run', 'jump', 'spin', 'playBow', 'nuzzle', 'dig', 'shake', 'lick'],
          gentle:  ['stretch', 'sniff', 'nuzzle', 'circle', 'playBow', 'sit', 'tilt', 'yawn', 'lick'],
          grumpy:  ['scratch', 'shake', 'sniff', 'yawn', 'lie', 'dig'],
          shy:     ['sniff', 'stretch', 'scratch', 'circle', 'tilt', 'lie', 'nuzzle']
        };
        const candidates = (pools[p] || pools.gentle).concat(['run', 'jump', 'sniff', 'stretch', 'yawn'])
          .filter(id => on[id] !== false && ACTIONS[id]);
        const P2 = pers();
        // 性格参数真正参与：拆家越高越常自己折腾，爱叫的更容易突然汪一声
        const actP = 0.5 + 0.25 * (P2.destroy ?? 0.2);
        const lookP = actP + 0.1, earP = lookP + 0.1, happyP = earP + 0.08;
        const barkP = happyP + 0.03 + 0.05 * (P2.bark ?? 0.3);
        if (candidates.length && n < actP) {
          const id = pick(candidates);
          playAction(id);
          say(ACTIONS[id].phrase || pick(P.quiet));
        } else if (n < lookP) {
          // 「听见门口有动静」：耳朵先转过去、头再跟，比单纯转头更像活的
          A.look = { x: pick([-1, 1]) * 22, y: -6, until: A.t + 1.8 };
          impulse(A.earL, -110); setTimeout(() => impulse(A.earR, -95), 130);
        }
        else if (n < earP) { impulse(A.earL, -95); setTimeout(() => impulse(A.earR, -80), 170); }
        else if (n < happyP) { setMood('happy', 1000); impulse(A.squash, -1.1); say(pick(P.happy)); }
        else if (n < barkP) {
          // 脾气不同，叫法不同：暴躁是一声低吼+短吠，胆小是先哼唧再叫
          if (p === 'grumpy' && Math.random() < 0.5) { sfx('growl'); setMood('bark', 900); }
          else if (p === 'shy') { sfx('whine'); setMood('bark', 700); }
          else { sfx('bark'); setMood('bark', 700); }
          say(pick(p === 'grumpy' ? P.grumpy : P.happy));
        }
        else { setMood('yawn', 1500); sfxAction('yawn'); }
        window.keydog.send('dog-stats', { bond: 1 });
      } finally { scheduleIdle(); }
      // v1.8.1：一轮动作要 2~3 秒、按 20fps 跑，在这台机器上就是一次不小的开销。
      // 间隔从 7~18 秒放宽到 11~24 秒——真狗本来也是趴着的时候多。
    }, (11000 + Math.random() * 13000) / Math.max(0.3, dog.idleRate || 1));
  }

  // ---------- 事件 ----------
  window.keydog.on('dog-init', (payload) => {
    const d = payload && payload.dog ? payload.dog : payload;
    const s = payload && payload.dog ? payload.settings : null;
    applyConfig(d, s);
    scheduleIdle();
  });
  window.keydog.on('dog-config', (payload) => { if (payload) applyConfig(payload.dog, payload.settings); });
  // v1.8.0 性能：主进程隐藏桌宠时把 rAF 彻底停掉（不是空转），恢复时再启动
  window.keydog.on('pets-visibility', (v) => {
    paused = !v;
    if (paused) stopLoop();
    else if (!still) { lastDraw = 0; if (!rafId && !timerId) scheduleNext(0); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { paused = true; stopLoop(); }
    else { paused = false; if (!still) { lastDraw = 0; if (!rafId && !timerId) scheduleNext(0); } }
  });
  window.keydog.on('mouse-pos', (p) => {
    if (!p || !dog) return;
    // 只有指针真的在动（超过 1px）才理它：
    // 有些虚拟显示器 / 远程桌面的光标坐标会一直抖，主进程那层去重挡不住，
    // 一路顶到 30fps，狗就再也回不到 3fps 的静息档了。
    const moved = !A.hasMouse || Math.abs(p.x - A.mouse.x) > 1 || Math.abs(p.y - A.mouse.y) > 1;
    if (!moved) return;
    A.mouse = p; A.hasMouse = true;
    // 而且只有指针靠近狗（窗口外扩 140px）才值得顶到 30fps：
    // 鼠标在屏幕另一半时，狗的头几乎不用动，没必要为它一直出帧。
    // 窗口尺寸取自实际布局：旧代码硬编码 221×256（v1.8 之前的狗窗口大小），
    // 现在窗口是 300×348 且随犬种/体型变化，硬编码会让「靠近才提帧」的判定范围偏小。
    const vw = innerWidth || (el && el.clientWidth) || 300;
    const vh = innerHeight || (el && el.clientHeight) || 348;
    if (p.x > -140 && p.x < vw + 140 && p.y > -140 && p.y < vh + 140) wake(400);
    // 只有「盯着鼠标」开着时，鼠标移动才算打扰。
    // 旧实现无条件刷新活动时间，导致只要鼠标在动狗就永远睡不着，「会睡着」形同虚设。
    if ((dog.reactions || {}).mouse === false) return;
    if (A.sleepArmed || A.mood === 'sleep') { A.lastActivity = performance.now(); A.sleepArmed = false; if (A.mood === 'sleep') setMood('idle'); }
  });
  window.keydog.on('key-down', (e) => {
    if (!dog) return;
    const r = dog.reactions || {};
    A.lastActivity = performance.now();
    A.sleepArmed = false;
    if (A.mood === 'sleep') setMood('idle');
    A.lastKey = performance.now();
    A.keyRate = Math.min(3, A.keyRate + 0.55);
    // 按键统计与键帽高亮属于「键盘」本身，不该被「陪你打字」这个姿态开关连带关掉
    const k = flashKey(e.label);
    window.keydog.send('dog-stats', { keys: 1 });
    if (r.typing === false) return;
    setMood('typing');
    reachPaw(k, e.label);
    if (A.keyRate > 1.6) impulse(A.squash, -0.55);
    sfx('key');
    if (Math.random() < 0.04) sfx(Math.random() < 0.5 ? 'paw' : 'bubble');
    if (r.shortcut === false) return;
    const key = String(e.key || '').toUpperCase();
    if (key === 'BACKSPACE' && Math.random() < 0.2) say('呜…删掉了？');
    if (key === 'S' && (e.ctrl || e.meta)) { setMood('bark', 600); sfx('bark'); say('保存啦！'); }
    if (key === 'C' && (e.ctrl || e.meta) && Math.random() < 0.12) say('叼走了~');
    if (key === 'V' && (e.ctrl || e.meta) && Math.random() < 0.12) say('放下~');
  });
  window.keydog.on('speech', (text) => { say(text); setMood('bark', 900); sfx('bark'); });
  window.keydog.on('action', (p) => {
    const id = typeof p === 'string' ? p : (p && p.action);
    if (!id || !ACTIONS[id]) return;
    playAction(id, p && p.duration);
    say(ACTIONS[id].phrase || '汪！');
  });
  window.keydog.on('sound-demo', (p) => {
    const which = typeof p === 'string' ? p : (p && p.which);
    if (which) sfx(which, true);
  });
  window.keydog.on('reminder', (p) => {
    if (!p) return;
    say(p.text, 5200);
    setMood('bark', 1400);
    impulse(A.squash, -1.6);
    // 提醒铃现在遵守「声音总开关 + 提醒提示音」两个开关（以前强制响）
    sfx('chime');
  });
  // 习性页的「演示」：真的做出对应反应，而不是只弹一句话
  window.keydog.on('demo', (kind) => {
    if (!dog) return;
    if (kind === 'typing') {
      A.keyRate = 2.4; A.lastKey = performance.now();
      setMood('typing', 2200);
      reachPaw(flashKey(''), 'A');
      sfx('key');
      say('哒哒哒~');
    } else if (kind === 'mouse') {
      const pt = toLocal(A.mouse.x, A.mouse.y);
      A.look = { x: clamp((pt.x - 120) / 26, -1, 1) * 4.4, y: clamp((pt.y - 96) / 30, -1, 1) * 3.4, until: A.t + 2.4 };
      // 像猫猫那样真的伸爪去够鼠标：视线、前臂、爪子一起过去，到时自动收回
      const side = pt.x < 120 ? 'l' : 'r';
      A.reachSide = side;
      to(A.reachX, pt.x, 240, 22); to(A.reachY, pt.y, 240, 22); to(A.reachAmt, 1, 180, 19);
      A.mouseReachUntil = performance.now() + 1900;
      showKeyPop('鼠标', side, 0, -14);
      sfx('puff');
      say('看哪儿呢？');
    } else if (kind === 'pet') {
      setMood('purr', 2800); sfx('purr'); hearts(3); say(pick(P.happy));
    } else if (kind === 'shortcut') {
      setMood('bark', 1200); sfx('bark'); say('保存啦！');
    } else if (kind === 'sleep') {
      A.lastActivity = performance.now(); A.sleepArmed = true;
      setMood('sleep', 5000); say(pick(P.sleepy), 3200);
      sfxAction('lie');
    } else if (kind === 'idlePlay') {
      const on = dog.actions || {};
      const ids = Object.keys(ACTIONS).filter(id => on[id] !== false);
      if (ids.length) { const id = pick(ids); playAction(id); say(ACTIONS[id].phrase || '汪！'); }
    } else if (kind === 'reminders') {
      say('该休息啦！', 4000); setMood('bark', 1200); sfx('chime');
    }
  });

  // 摸头 / 点击 / 拖拽
  let dragging = false, moved = 0, last = null, captureEl = null;
  // 拖拽位移合并到一帧发一次：pointermove 在 120Hz 鼠标上会打到 120 次/秒，
  // 每次都走一趟 IPC + 一次原生 setPosition，窗口会「黏」，还会抢走动画的主线程。
  let dragDx = 0, dragDy = 0, dragRaf = 0;
  function flushDrag() {
    dragRaf = 0;
    const dx = dragDx, dy = dragDy;
    dragDx = dragDy = 0;
    if (dog && (dx || dy)) window.keydog.send('dog-drag', { id: dog.id, dx, dy });
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    wake(900, true);   // 手按上来了：这 0.9 秒走 60fps，拖动/摸头才跟手
    // 真实手势里顺手解锁音频：狗窗口拿不到焦点，AudioContext 可能一直是 suspended
    try { if (window.KeyDogAudio && window.KeyDogAudio.resume) window.KeyDogAudio.resume(); } catch (err) { }
    dragging = true; moved = 0; last = { x: e.screenX, y: e.screenY };
    A.dragging = true;
    A.lastActivity = performance.now();
    captureEl = e.target;
    try { if (captureEl && captureEl.setPointerCapture) captureEl.setPointerCapture(e.pointerId); } catch (err) { }
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging || !last) return;
    const dx = e.screenX - last.x, dy = e.screenY - last.y;
    if (!dx && !dy) return;
    moved += Math.abs(dx) + Math.abs(dy);
    dragDx += dx; dragDy += dy;
    last = { x: e.screenX, y: e.screenY };
    if (!dragRaf) dragRaf = requestAnimationFrame(flushDrag);
  });
  window.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false; last = null;
    A.dragging = false;
    if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
    flushDrag();   // 松手前最后一段位移不能丢，否则狗会「落」在半路
    try { if (captureEl && captureEl.releasePointerCapture) captureEl.releasePointerCapture(e.pointerId); } catch (err) { }
    captureEl = null;
    if (moved >= 5 || !dog) return;
    const r = dog.reactions || {};
    const rect = el.getBoundingClientRect();
    const isHead = (e.clientY - rect.top) < rect.height * 0.5;
    impulse(A.squash, -1.3);
    if (isHead && r.pet !== false) {
      // 脾气越好越愿意让你摸（暴躁的会哼一声，但照样记一次摸头）
      if (Math.random() <= (pers().pet ?? 0.6)) {
        setMood('purr', 2800); sfx('purr'); say(pick(P.happy));
        hearts(3);
      } else {
        // 不让摸的狗不是「汪」一声：真狗会低吼 + 偏头躲开，被逼急了才哼唧
        setMood('bark', 900);
        if (dog.personality === 'shy') sfx('whine'); else sfx('growl');
        say(dog.personality === 'shy' ? '呜…' : '哼！');
        impulse(A.headX, 8);
      }
      window.keydog.send('dog-stats', { pets: 1, bond: 3 });
    } else {
      setMood('bark', 700); sfx('bark'); say(pick(dog.personality === 'grumpy' ? P.grumpy : P.happy));
      window.keydog.send('dog-stats', { bond: 1 });
    }
  });
  // 拖到一半被系统打断（Alt+Tab、远程桌面切换）时要把「被拎起」的姿势收回来
  window.addEventListener('pointercancel', () => {
    dragging = false; last = null; A.dragging = false;
    if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
  });
  // 双击：开心地蹦一下
  el.addEventListener('dblclick', () => {
    if (ACTIONS.jump) playAction('jump');
    else { impulse(A.squash, -3.2); setMood('happy', 1200); }
    say('蹦！');
    hearts(4);
  });
  // 右键：交给主进程弹菜单
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (dog) window.keydog.send('dog-menu', dog.id);
  });
})();
