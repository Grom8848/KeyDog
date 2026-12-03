'use strict';
// KeyDog 声音引擎 v1.8.0 —— 全部由 Web Audio 程序化合成，不依赖任何音频素材
//
// 为什么重写：旧版「汪」= 一个锯齿波从 320Hz 滑到 150Hz + 一段带通噪声，
// 听起来是「合成器音符」而不是狗。真狗发声的物理结构是：
//   1) 声门脉冲（喉部振动，谐波很密）——决定「音高」与「粗糙度」
//   2) 声道共振峰（口腔/鼻腔形状）——决定是「汪」还是「呜」还是「吼」
//   3) 气流爆破（舌头离开上颚那一下）——决定「w」开头的那声爆
//   4) 口腔开合的包络——决定「嗷呜」的走向
// 所以这里每一种声音都单独写：各自的基频轨迹、共振峰轨迹、噪声成分、包络形状。
// 参考实现思路（MIT）：JOhnsonKC201/pixelpets src/audio.js（犬类 bark/pant/whine/huff 的物理建模）。
//
// v1.5.0 修复保留：
//   1) 播放前 await ready()，避免在未运行的 AudioContext 上调度导致丢音。
//   2) resume() 在无手势环境可能挂起，400ms 超时兜底。
// v1.8.0 新增：
//   - 总线安全链（压缩器 + tanh 软削波），多只狗同时叫也不会炸音。
//   - 18 个犬种各自的声线（体型→基频，吻长→鼻音/爆破，猎犬→拖长腔）。
//   - 15 个动作 + 4 个新习性的专属音效，彼此音色、节奏、时长都不同。
(function () {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);

  let ctx = null, master = null, noiseBuf = null, noiseBufShort = null;
  let curBreed = 'shiba';
  const gates = Object.create(null);

  // ---------- 犬种声线 ----------
  // pitch 基频系数（越小越低沉）/ dur 时长系数 / gain 音量 / nasal 鼻音（吻部短则高）
  // size 体型（影响脚步、落地、尾巴敲地）/ bay 猎犬长腔 / snort 短吻犬的呼哧 / small 小型犬的连珠叫
  const VOICE = {
    chihuahua: { pitch: 1.58, dur: 0.74, gain: 0.82, nasal: 1.26, size: 0.42, small: 1 },
    teddy:     { pitch: 1.20, dur: 0.82, gain: 0.86, nasal: 1.10, size: 0.55, curly: 1 },
    dachshund: { pitch: 1.18, dur: 0.92, gain: 0.94, nasal: 1.00, size: 0.58, long: 1 },
    corgi:     { pitch: 1.24, dur: 0.88, gain: 0.95, nasal: 1.02, size: 0.62, dwarf: 1 },
    bulldog:   { pitch: 1.22, dur: 0.80, gain: 0.92, nasal: 0.76, size: 0.62, snort: 1, brachy: 1 },
    poodle:    { pitch: 1.12, dur: 0.90, gain: 0.90, nasal: 1.06, size: 0.62 },
    shiba:     { pitch: 1.14, dur: 0.84, gain: 1.00, nasal: 1.12, size: 0.66, spitz: 1 },
    beagle:    { pitch: 0.94, dur: 1.24, gain: 1.06, nasal: 1.00, size: 0.68, bay: 1, hound: 1 },
    schnauzer: { pitch: 1.00, dur: 0.92, gain: 1.00, nasal: 1.04, size: 0.70, beard: 1 },
    border:    { pitch: 1.04, dur: 0.96, gain: 1.00, nasal: 1.00, size: 0.72 },
    akita:     { pitch: 1.06, dur: 0.94, gain: 1.04, nasal: 1.08, size: 0.78, spitz: 1 },
    dalmatian: { pitch: 0.94, dur: 1.00, gain: 1.00, nasal: 1.00, size: 0.78 },
    samoyed:   { pitch: 1.08, dur: 0.90, gain: 0.96, nasal: 1.04, size: 0.78, spitz: 1 },
    husky:     { pitch: 1.10, dur: 1.02, gain: 1.05, nasal: 1.10, size: 0.80, spitz: 1, bay: 1 },
    greyhound: { pitch: 0.92, dur: 1.00, gain: 0.98, nasal: 0.94, size: 0.82 },
    golden:    { pitch: 0.88, dur: 1.06, gain: 1.04, nasal: 0.98, size: 0.88 },
    malamute:  { pitch: 0.98, dur: 1.08, gain: 1.08, nasal: 1.05, size: 0.92, bay: 1 },
    shepherd:  { pitch: 0.78, dur: 1.12, gain: 1.10, nasal: 0.96, size: 0.95 }
  };
  const DEFAULT_VOICE = VOICE.shiba;
  function vp() { return VOICE[curBreed] || DEFAULT_VOICE; }

  // ---------- 上下文与总线 ----------
  function build() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    // 总线：所有声音 → master → 压缩 → tanh 软削波 → 输出。
    // 多只狗 + 键音 + 呼噜叠加时，压缩器压住持续电平，软削波保证永远不会硬削爆音。
    master = ctx.createGain();
    master.gain.value = 1;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8; comp.knee.value = 12; comp.ratio.value = 8;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    const n = 2048, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * 1.02); }
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve; shaper.oversample = '2x';
    master.connect(comp); comp.connect(shaper); shaper.connect(ctx.destination);

    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.0), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // 0.12s 的短噪声，给「咔哒」「舔」「抓」这种瞬态用，省得每次新建 buffer
    noiseBufShort = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.12), ctx.sampleRate);
    const s = noiseBufShort.getChannelData(0);
    for (let i = 0; i < s.length; i++) s[i] = Math.random() * 2 - 1;
    return ctx;
  }
  function ac() { return ctx || build(); }
  function ready() {
    const c = ac();
    if (!c) return Promise.resolve(null);
    if (c.state === 'running') return Promise.resolve(c);
    const kick = () => { try { return c.resume().catch(() => { }); } catch (e) { return Promise.resolve(); } };
    return Promise.race([kick(), new Promise((resolve) => setTimeout(resolve, 400))])
      .then(() => { if (c.state !== 'running') kick(); return c; });
  }
  // 同一类声音的最短间隔，防止动画卡顿或事件风暴把声音叠成噪音墙
  function allow(key, gap) {
    const t = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (gates[key] && t - gates[key] < gap) return false;
    gates[key] = t;
    return true;
  }

  // ---------- 基础积木 ----------
  function nsrc(short, rate) {
    const s = ctx.createBufferSource();
    s.buffer = short ? noiseBufShort : noiseBuf;
    s.loop = true;
    s.playbackRate.value = rate || rnd(0.92, 1.08);
    return s;
  }
  function filt(type, freq, q) {
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq;
    if (q != null) f.Q.value = q;
    return f;
  }
  function gn(v) { const g = ctx.createGain(); g.gain.value = v == null ? 1 : v; return g; }
  // 标准打击包络：极快起音、指数衰减
  function hit(g, t0, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }
  // 用「声门脉冲」造声音：锯齿波（谐波密）+ 正弦次谐波（胸腔厚度）
  function glottal(t0, f0, f1, stop, type, subAmt) {
    const o = ctx.createOscillator();
    o.type = type || 'sawtooth';
    o.frequency.setValueAtTime(f0, t0);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, stop);
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(f0 / 2, t0);
    if (f1 && f1 !== f0) sub.frequency.exponentialRampToValueAtTime(f1 / 2, stop);
    const sg = gn(subAmt == null ? 0.34 : subAmt);
    sub.connect(sg);
    return { o, sub, sg };
  }
  // 共振峰：单个 peaking 滤波器，带轨迹（口腔形状变化）
  function formant(t0, f0, f1, stop, gain, q) {
    const f = filt('peaking', f0, q == null ? 2.4 : q);
    f.gain.value = gain;
    if (f1 && f1 !== f0) f.frequency.linearRampToValueAtTime(f1, stop);
    return f;
  }
  function volOf(v) { return clamp(typeof v === 'number' ? v : 0.5, 0, 1); }
  // 用户音量统一走总线：所有声音的相对比例是调好的，改总线不会破坏音色平衡
  function setLevel(vol) { if (master) master.gain.value = volOf(vol); }

  // ================= 犬吠 =================
  // 一声「汪」= 气流爆破 + 声门短脉冲 + 口腔快速闭合。整声 0.15~0.2 秒，
  // 基频立刻往下掉（真狗不是拉长音的乐器）。短吻犬的气流成分更重。
  function barkOnce(t0, v, strength) {
    const dur = (0.15 + rnd(0, 0.045)) * v.dur * (v.bay ? 2.3 : 1);
    const p = v.pitch * rnd(0.96, 1.05);
    const g = gn(0);
    g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.19 * v.gain * strength, t0 + 0.008);
    if (v.bay) g.gain.setValueAtTime(0.15 * v.gain * strength, t0 + dur * 0.45); // 猎犬真的「拖腔」
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const { o, sub, sg } = glottal(t0, 320 * p, 190 * p, t0 + dur * (v.bay ? 0.8 : 0.35), 'sawtooth', 0.42);
    // 口腔：张开瞬间 2600Hz 明亮，闭合时掉到 620Hz —— 这就是「汪」的「汪」味
    const lp = filt('lowpass', 2600 * (v.nasal || 1), 1.2);
    lp.frequency.exponentialRampToValueAtTime(620 * (v.nasal || 1), t0 + dur);
    const fmt = formant(t0, 900 * p * (v.nasal || 1), 520 * p * (v.nasal || 1), t0 + dur, 8, 1.8);

    // 爆破：40ms 的气流，狗叫之所以像狗叫就是这一下
    const n = nsrc(true);
    const nf = filt('bandpass', 1500 * (v.nasal || 1), 0.7);
    const ng = gn(0);
    ng.gain.setValueAtTime(0.0001, t0);
    ng.gain.exponentialRampToValueAtTime(0.13 * strength * (v.snort ? 1.7 : 1), t0 + 0.006);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + (v.snort ? 0.09 : 0.045));

    o.connect(lp); sg.connect(lp); lp.connect(fmt); fmt.connect(g);
    n.connect(nf); nf.connect(ng); ng.connect(g);
    o.start(t0); sub.start(t0); n.start(t0);
    const end = t0 + dur + 0.06;
    o.stop(end); sub.stop(end); n.stop(end);
    o.onended = () => { try { [g, lp, fmt, nf, ng, sg].forEach((x) => x.disconnect()); } catch (e) { } };
  }
  // 小型犬连珠叫 / 猎犬拖长腔 / 大狗一两声
  function playBark(vol, opts) {
    const c = ac(); if (!c) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const strength = clamp((opts && opts.strength) || 1, 0.2, 1.4);
    const t0 = c.currentTime + 0.005;
    let n;
    if (v.bay) n = 1;
    else if (v.small) n = Math.random() < 0.55 ? 3 : 2;
    else n = Math.random() < 0.62 ? 1 : 2;
    const gap = (v.small ? 0.13 : 0.15 + rnd(0, 0.05)) * v.dur;
    for (let i = 0; i < n; i++) barkOnce(t0 + i * gap, v, i === 0 ? strength : strength * 0.82);
  }

  // ================= 低吼 =================
  // 呼噜式的低频锯齿 + 26Hz 的声带颤动（这就是「吼」的颗粒感），叠一点被压低的噪声当气息。
  function growl(vol, opts) {
    const c = ac(); if (!c || c.state === 'closed') return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const dur = clamp((opts && opts.dur) || 0.75, 0.25, 2.2) * (0.8 + v.dur * 0.3);
    const lvl = clamp((opts && opts.level) || 0.6, 0.1, 1);
    const t0 = c.currentTime + 0.005, p = v.pitch;
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.14 * v.gain * lvl, t0 + 0.07); // 慢慢起，不是啪一下
    g.gain.setValueAtTime(0.14 * v.gain * lvl, t0 + dur * 0.65);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(96 * p, t0);
    o.frequency.linearRampToValueAtTime(78 * p, t0 + dur);
    const sub = ctx.createOscillator(); sub.type = 'sine';
    sub.frequency.setValueAtTime(48 * p, t0);
    const sg = gn(0.5);

    // 声带颤动：25~30Hz 的振幅调制，狗低吼的「毛边」
    const trem = ctx.createOscillator(); trem.type = 'sine'; trem.frequency.value = rnd(24, 31);
    const tremG = gn(0.05 * lvl);
    trem.connect(tremG); tremG.connect(g.gain);

    const lp = filt('lowpass', 640 * (v.nasal || 1), 1.4);
    const nas = formant(t0, 420 * p, 330 * p, t0 + dur, 7, 3.2);
    const n = nsrc(false, 0.7);
    const nlp = filt('lowpass', 720, 0.9);
    const ng = gn(0.05 * lvl);

    o.connect(lp); sg.connect(lp); sub.connect(sg); lp.connect(nas); nas.connect(g);
    n.connect(nlp); nlp.connect(ng); ng.connect(g);
    o.start(t0); sub.start(t0); trem.start(t0); n.start(t0);
    const end = t0 + dur + 0.08;
    o.stop(end); sub.stop(end); trem.stop(end); n.stop(end);
    o.onended = () => { try { [g, lp, nas, nlp, ng, sg, tremG].forEach((x) => x.disconnect()); } catch (e) { } };
  }

  // ================= 呜咽 / 撒娇 =================
  // 三角波主音：上升（在请求）→ 顶端带一点颤音 → 轻轻落下。鼻音共振峰是「呜」的关键。
  function whineAt(t0, v, strength, up) {
    const dur = 0.42 * v.dur * rnd(0.9, 1.12);
    const p = v.pitch;
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.10 * v.gain * strength, t0 + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(430 * p, t0);
    o.frequency.linearRampToValueAtTime(720 * p * (up || 1), t0 + dur * 0.48);
    o.frequency.linearRampToValueAtTime(610 * p * (up || 1), t0 + dur);
    // 8Hz 颤音：真狗呜咽时声带在抖，不是直的
    const vib = ctx.createOscillator(); vib.type = 'sine'; vib.frequency.value = rnd(7, 9.5);
    const vibG = gn(9 * p * strength);
    vib.connect(vibG); vibG.connect(o.frequency);
    const nasal = formant(t0, 1900 * (v.nasal || 1), 1750 * (v.nasal || 1), t0 + dur, 11, 4.5);
    const g2 = formant(t0, 780 * p, 900 * p, t0 + dur, 6, 2.6);
    o.connect(g2); g2.connect(nasal); nasal.connect(g);
    o.start(t0); vib.start(t0);
    o.stop(t0 + dur + 0.05); vib.stop(t0 + dur + 0.05);
    o.onended = () => { try { [g, g2, nasal, vibG].forEach((x) => x.disconnect()); } catch (e) { } };
  }
  function playWhine(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('whine', 420)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.005;
    const n = (opts && opts.times) || (v.small ? 2 : 1);
    for (let i = 0; i < n; i++) whineAt(t0 + i * 0.34 * v.dur, v, 0.85 - i * 0.18, 1 + i * 0.04);
  }
  // 委屈的小声哼唧：更短、更抖、更轻
  function playWhimper(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('whimper', 700)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.005;
    whineAt(t0, v, 0.45, 0.82);
    whineAt(t0 + 0.26 * v.dur, v, 0.32, 0.7);
  }

  // ================= 喘息 =================
  // 狗不会呼噜，高兴时是「喘」：3Hz 左右的呼吸节律 + 开合的嘴 + 一点喉音。
  // 一次调用铺一段完整的喘息，节点自然结束，不留常驻振荡器。
  function playPant(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('pant', 900)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const total = clamp((opts && opts.dur) || 1.4, 0.5, 4);
    const breath = 3.1 / Math.max(0.6, v.dur);
    const t0 = c.currentTime + 0.01;
    const n = nsrc(false, 1);
    const bp = filt('bandpass', 1150 * (v.nasal || 1), 0.55);
    const amp = gn(0); amp.connect(master);
    // 每个呼吸一口气：起音很快、尾巴比吸气长（呼气更响）
    const cycles = Math.max(2, Math.round(total * breath));
    const step = 1 / breath;
    for (let i = 0; i < cycles; i++) {
      const t = t0 + i * step;
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(0.035 * v.gain * (0.85 + Math.random() * 0.3), t + 0.05);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + step * 0.82);
    }
    // 喉音：低三角波垫在气声下面，听起来才是「狗在喘」而不是漏气
    const hum = ctx.createOscillator(); hum.type = 'triangle';
    hum.frequency.setValueAtTime(150 * v.pitch, t0);
    hum.frequency.linearRampToValueAtTime(128 * v.pitch, t0 + total);
    const hg = gn(0.012);
    n.connect(bp); bp.connect(amp); hum.connect(hg); hg.connect(amp);
    n.start(t0); hum.start(t0);
    const end = t0 + cycles * step + 0.1;
    n.stop(end); hum.stop(end);
    hum.onended = () => { try { [amp, bp, hg].forEach((x) => x.disconnect()); } catch (e) { } };
  }

  // ================= 嗅闻 =================
  // 低头快速吸气 3~5 次：每次 40ms 的带通噪声，间隔里几乎无声。频率比喘高得多。
  function playSniff(vol, opts) {
    const c = ac(); if (!c || c.state === 'closed') return;
    if (!allow('sniff', 850)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.01;
    const n = (opts && opts.times) || (3 + Math.floor(Math.random() * 3));
    const gap = 0.1 + Math.random() * 0.05;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * gap;
      const s = nsrc(true);
      const f = filt('bandpass', 2200 * (v.nasal || 1) + i * 60, 1.1);
      const g = gn(0); g.connect(master);
      // 吸气：幅度先小后大再收，像真的在「吸」
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.075 * v.gain * (0.7 + i * 0.1), t + 0.022);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      s.connect(f); f.connect(g);
      s.start(t); s.stop(t + 0.07);
      s.onended = (() => { const ff = f, gg = g; return () => { try { ff.disconnect(); gg.disconnect(); } catch (e) { } }; })();
    }
  }

  // ================= 叹气 / 伸懒腰 =================
  // 长呼气：噪声从亮到暗滑下去 + 一点低频喉音。伸懒腰时真狗就这样「呼——」。
  function playSigh(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('sigh', 700)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const dur = clamp((opts && opts.dur) || 0.85, 0.4, 2);
    const t0 = c.currentTime + 0.01;
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.085 * v.gain, t0 + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const n = nsrc(false, 0.85);
    const lp = filt('lowpass', 1400, 0.8);
    lp.frequency.exponentialRampToValueAtTime(360, t0 + dur);
    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(190 * v.pitch, t0);
    o.frequency.exponentialRampToValueAtTime(112 * v.pitch, t0 + dur);
    const og = gn(0.16);
    n.connect(lp); lp.connect(g); o.connect(og); og.connect(g);
    n.start(t0); o.start(t0);
    n.stop(t0 + dur + 0.05); o.stop(t0 + dur + 0.05);
    o.onended = () => { try { [g, lp, og].forEach((x) => x.disconnect()); } catch (e) { } };
  }

  // ================= 打哈欠 =================
  // 与叹气不同：哈欠有一个「张口吸气」的上扬段（噪声变亮、音高上扬），再闭合呼出。
  function playYawn(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('yawn', 1200)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.01, dur = 0.95 * v.dur;
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.075 * v.gain, t0 + 0.22);   // 慢慢张大嘴
    g.gain.setValueAtTime(0.075 * v.gain, t0 + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const n = nsrc(false, 0.9);
    const bp = filt('bandpass', 700, 0.8);
    bp.frequency.exponentialRampToValueAtTime(1900, t0 + dur * 0.45); // 张嘴：气流变亮
    bp.frequency.exponentialRampToValueAtTime(520, t0 + dur);         // 合嘴
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(210 * v.pitch, t0);
    o.frequency.linearRampToValueAtTime(300 * v.pitch, t0 + dur * 0.45);
    o.frequency.exponentialRampToValueAtTime(150 * v.pitch, t0 + dur);
    const lp = filt('lowpass', 900, 1.1);
    const og = gn(0.07);
    n.connect(bp); bp.connect(g); o.connect(lp); lp.connect(og); og.connect(g);
    n.start(t0); o.start(t0);
    n.stop(t0 + dur + 0.06); o.stop(t0 + dur + 0.06);
    o.onended = () => { try { [g, bp, lp, og].forEach((x) => x.disconnect()); } catch (e) { } };
  }

  // ================= 舔嘴 / 吧唧 =================
  // 湿的：噪声带通从低扫到高再收回，两次，中间一点粘滞的停顿。
  function playLick(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('lick', 600)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.01;
    for (let k = 0; k < 2; k++) {
      const t = t0 + k * 0.16;
      const s = nsrc(true, 1);
      const bp = filt('bandpass', 900, 1.6);
      bp.frequency.exponentialRampToValueAtTime(2600, t + 0.09);
      bp.frequency.exponentialRampToValueAtTime(1100, t + 0.14);
      const g = gn(0); g.connect(master);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05 * v.gain, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      s.connect(bp); bp.connect(g);
      s.start(t); s.stop(t + 0.16);
      s.onended = (() => { const ff = bp, gg = g; return () => { try { ff.disconnect(); gg.disconnect(); } catch (e) { } }; })();
    }
  }

  // ================= 抓痒 =================
  // 后腿快速刨：5~6 下、每下 30ms、带通 1.4k，节奏由慢到快再收。
  function playScratch(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('scratch', 900)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.01;
    const n = (opts && opts.times) || 5;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * (0.105 - i * 0.006);
      const s = nsrc(true, rnd(0.9, 1.2));
      const f = filt('bandpass', 1300 + Math.random() * 400, 1.2);
      const g = gn(0); g.connect(master);
      hit(g, t, 0.055 * v.gain * (0.75 + Math.random() * 0.3), 0.004, 0.035);
      s.connect(f); f.connect(g);
      s.start(t); s.stop(t + 0.05);
      s.onended = (() => { const ff = f, gg = g; return () => { try { ff.disconnect(); gg.disconnect(); } catch (e) { } }; })();
    }
  }

  // ================= 甩毛 =================
  // 耳朵和皮肤在高速抖动：低频噪声 + 28Hz 的振幅抖动，像布料甩动。
  function playShake(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('shake', 900)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.01, dur = 0.55 * v.dur;
    const s = nsrc(false, 1.1);
    const lp = filt('lowpass', 1100, 1.1);
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.08 * v.gain, t0 + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const flap = ctx.createOscillator(); flap.type = 'sine'; flap.frequency.value = rnd(26, 32);
    const fg = gn(0.06);
    flap.connect(fg); fg.connect(g.gain);
    s.connect(lp); lp.connect(g);
    s.start(t0); flap.start(t0);
    s.stop(t0 + dur + 0.04); flap.stop(t0 + dur + 0.04);
    s.onended = () => { try { [g, lp, fg].forEach((x) => x.disconnect()); } catch (e) { } };
  }

  // ================= 脚步 / 落地 / 尾巴 =================
  // 四足脚步：低频「哒」+ 一点爪垫摩擦。体型越小越高、越轻。
  function stepAt(t0, v, strength) {
    const p = 1.5 - (v.size || 0.7) * 0.7;   // 体型越大越低沉
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(150 * p, t0);
    o.frequency.exponentialRampToValueAtTime(88 * p, t0 + 0.06);
    const g = gn(0); g.connect(master);
    hit(g, t0, 0.05 * strength * (0.7 + v.size * 0.6), 0.004, 0.06);
    o.connect(g);
    const s = nsrc(true, rnd(0.9, 1.1));
    const f = filt('lowpass', 900 * p, 0.9);
    const ng = gn(0); ng.connect(master);
    hit(ng, t0, 0.022 * strength, 0.003, 0.04);
    s.connect(f); f.connect(ng);
    o.start(t0); s.start(t0);
    o.stop(t0 + 0.09); s.stop(t0 + 0.05);
    o.onended = () => { try { [g, ng, f].forEach((x) => x.disconnect()); } catch (e) { } };
  }
  function playSteps(vol, opts) {
    const c = ac(); if (!c || c.state === 'closed') return;
    if (!allow('steps', 420)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const n = (opts && opts.count) || 4;
    const gap = (opts && opts.gap) || 0.115;
    const str = clamp((opts && opts.strength) || 0.8, 0.2, 1.2);
    const t0 = c.currentTime + 0.005;
    for (let i = 0; i < n; i++) stepAt(t0 + i * gap, v, str * (i === 0 ? 1 : 0.92));
  }
  // 落地：低频「咚」+ 爪垫拍地。体重越大越闷。
  function playThud(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('thud', 220)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const s0 = clamp((opts && opts.strength) || 0.6, 0.1, 1.4);
    const t0 = c.currentTime + 0.004;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(155 - 30 * s0, t0);
    o.frequency.exponentialRampToValueAtTime(60, t0 + 0.11);
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.05 + 0.07 * s0, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13 + 0.05 * s0);
    o.connect(g);
    const s = nsrc(true);
    const f = filt('lowpass', 1500, 0.9);
    const ng = gn(0); ng.connect(master);
    hit(ng, t0, 0.02 + 0.018 * s0, 0.006, 0.05);
    s.connect(f); f.connect(ng);
    o.start(t0); s.start(t0);
    o.stop(t0 + 0.22); s.stop(t0 + 0.07);
    o.onended = () => { try { [g, ng, f].forEach((x) => x.disconnect()); } catch (e) { } };
  }
  // 尾巴敲地：趴着/坐着时尾巴「啪、啪」两下，比脚步更闷更低
  function playTailThump(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('tail', 500)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.01;
    const n = (opts && opts.times) || 2;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * (0.18 + Math.random() * 0.14);
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(92, t);
      o.frequency.exponentialRampToValueAtTime(54, t + 0.05);
      const g = gn(0); g.connect(master);
      hit(g, t, 0.045 * v.gain, 0.003, 0.07);
      o.connect(g);
      o.start(t); o.stop(t + 0.1);
      o.onended = (() => { const gg = g; return () => { try { gg.disconnect(); } catch (e) { } }; })();
    }
  }

  // ================= 呼气 / 喷气 / 喷嚏 =================
  // 短促喷气（狗表示「哼，随便你」）：几乎全是气流，音高成分很少。
  function playHuff(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('huff', 350)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.005;
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.11 * v.gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    const s = nsrc(true, 1.0);
    const lp = filt('lowpass', 900 * (v.nasal || 1), 0.8);
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(150 * v.pitch, t0);
    o.frequency.exponentialRampToValueAtTime(96 * v.pitch, t0 + 0.16);
    const og = gn(0.4);
    s.connect(lp); o.connect(og); og.connect(lp); lp.connect(g);
    s.start(t0); o.start(t0);
    s.stop(t0 + 0.2); o.stop(t0 + 0.2);
    o.onended = () => { try { [g, lp, og].forEach((x) => x.disconnect()); } catch (e) { } };
  }
  // 玩耍喷嚏：狗在邀请玩耍时会喷一下鼻子（play sneeze），和生气喷气不是一回事，更亮更短
  function playSneeze(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('sneeze', 400)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.005;
    for (let i = 0; i < 2; i++) {
      const t = t0 + i * 0.11;
      const s = nsrc(true, rnd(1, 1.2));
      const f = filt('highpass', 900, 0.8);
      const g = gn(0); g.connect(master);
      hit(g, t, 0.075 * v.gain, 0.008, 0.075);
      s.connect(f); f.connect(g);
      s.start(t); s.stop(t + 0.1);
      s.onended = (() => { const ff = f, gg = g; return () => { try { ff.disconnect(); gg.disconnect(); } catch (e) { } }; })();
    }
  }

  // ================= 刨地 =================
  // 前爪交替刨：比抓痒更重、更慢，带「土被拨开」的沙沙低频尾巴。
  function playDig(vol, opts) {
    const c = ac(); if (!c) return;
    if (!allow('dig', 1200)) return;
    const v = Object.assign({}, vp(), opts && opts.voice);
    const t0 = c.currentTime + 0.01;
    for (let i = 0; i < 3; i++) {
      const t = t0 + i * 0.28;
      const s = nsrc(false, rnd(0.8, 1.0));
      const lp = filt('lowpass', 700, 0.9);
      const g = gn(0); g.connect(master);
      hit(g, t, 0.075 * v.gain, 0.01, 0.16);
      s.connect(lp); lp.connect(g);
      s.start(t); s.stop(t + 0.18);
      s.onended = (() => { const ff = lp, gg = g; return () => { try { ff.disconnect(); gg.disconnect(); } catch (e) { } }; })();
    }
  }

  // ================= 呼噜（摸头）= 满足的低频滚动 =================
  // 严格说狗不「呼噜」，但被摸时确实会从胸腔发出 25~40Hz 的低滚音，
  // 这里做成「低频滚动 + 轻喘」，与猫的呼噜在音高和噪声比例上都不同。
  function playPurr(vol, dur) {
    const c = ac(); if (!c) return;
    if (!allow('purr', 700)) return;
    const v = vp();
    const d = clamp(dur || 1.6, 0.6, 5);
    const t0 = c.currentTime + 0.02;
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.05 * v.gain, t0 + 0.3);   // 慢慢起，像胸腔真的开始震
    g.gain.setValueAtTime(0.05 * v.gain, t0 + d * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(44 * v.pitch, t0);
    o.frequency.linearRampToValueAtTime(40 * v.pitch, t0 + d);
    const lp = filt('lowpass', 210, 1.3);
    const trem = ctx.createOscillator(); trem.type = 'sine'; trem.frequency.value = 23;
    const tg = gn(0.018);
    trem.connect(tg); tg.connect(g.gain);
    // 叠一层轻喘：让「呼噜」带呼吸感
    const s = nsrc(false, 0.9);
    const bp = filt('bandpass', 900, 0.7);
    const ng = gn(0.02);
    o.connect(lp); lp.connect(g); s.connect(bp); bp.connect(ng); ng.connect(g);
    o.start(t0); trem.start(t0); s.start(t0);
    const end = t0 + d + 0.1;
    o.stop(end); trem.stop(end); s.stop(end);
    o.onended = () => { try { [g, lp, bp, ng, tg].forEach((x) => x.disconnect()); } catch (e) { } };
  }

  // ================= 键盘 =================
  // 三种轴体的区别要真实：青轴 = 高频脆响 + 一段金属余振；红轴 = 低频闷响、短；
  // 打字机 = 中频「嗒」+ 机械连杆的二次咔哒。
  function keySound(type, vol) {
    const c = ac(); if (!c || !type || type === 'none') return;
    const t0 = c.currentTime + 0.002;
    const base = 1 + (Math.random() - 0.5) * 0.12;  // 每次按键轻微不同，不然像机器
    if (type === 'blue') {
      const s = nsrc(true, base);
      const hp = filt('highpass', 2400, 0.9);
      const g = gn(0); g.connect(master);
      hit(g, t0, 0.09, 0.002, 0.032);
      s.connect(hp); hp.connect(g);
      s.start(t0); s.stop(t0 + 0.05);
      // 金属余振：青轴特有的「叮」尾巴
      const o = ctx.createOscillator(); o.type = 'square';
      o.frequency.setValueAtTime(1850 * base, t0);
      o.frequency.exponentialRampToValueAtTime(1400 * base, t0 + 0.03);
      const og = gn(0);
      hit(og, t0, 0.022, 0.001, 0.03);
      o.connect(og); og.connect(master);
      o.start(t0); o.stop(t0 + 0.05);
      s.onended = () => { try { [g, hp, og].forEach((x) => x.disconnect()); } catch (e) { } };
    } else if (type === 'red') {
      const s = nsrc(true, base);
      const lp = filt('lowpass', 1200, 0.8);
      const g = gn(0); g.connect(master);
      hit(g, t0, 0.075, 0.003, 0.045);
      s.connect(lp); lp.connect(g);
      s.start(t0); s.stop(t0 + 0.06);
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(180 * base, t0);
      o.frequency.exponentialRampToValueAtTime(120 * base, t0 + 0.05);
      const og = gn(0);
      hit(og, t0, 0.03, 0.003, 0.05);
      o.connect(og); og.connect(master);
      o.start(t0); o.stop(t0 + 0.07);
      s.onended = () => { try { [g, lp, og].forEach((x) => x.disconnect()); } catch (e) { } };
    } else if (type === 'typewriter') {
      const s = nsrc(true, base);
      const bp = filt('bandpass', 1600, 1.2);
      const g = gn(0); g.connect(master);
      hit(g, t0, 0.095, 0.001, 0.055);
      s.connect(bp); bp.connect(g);
      s.start(t0); s.stop(t0 + 0.07);
      const o = ctx.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(600 * base, t0 + 0.02);
      o.frequency.exponentialRampToValueAtTime(300 * base, t0 + 0.06);
      const og = gn(0);
      hit(og, t0 + 0.02, 0.03, 0.002, 0.04);
      o.connect(og); og.connect(master);
      o.start(t0 + 0.02); o.stop(t0 + 0.08);
      s.onended = () => { try { [g, bp, og].forEach((x) => x.disconnect()); } catch (e) { } };
    }
  }

  // ================= 动作 → 声音 =================
  // 每个动作的「声音签名」都不一样：节奏、长短、噪声/音高比例都不同。
  // dog.js 只负责调用，不用关心怎么合成。
  const ACTIONS = {
    // 奔跑：四拍脚步 + 轻微喘气
    run: (vol, v) => {
      playSteps(vol, { gap: 0.115, count: 4, strength: 0.85, voice: v });
      playPant(vol, { dur: 0.9, voice: v });
      // 跑两秒不能只有开头四步：隔一拍再来两组，节奏才连得上
      setTimeout(() => playSteps(vol, { gap: 0.115, count: 4, strength: 0.8, voice: v }), 520);
      setTimeout(() => playSteps(vol, { gap: 0.115, count: 4, strength: 0.75, voice: v }), 1040);
    },
    // 跳跃：蓄力喷气 → 腾空（几乎无声）→ 落地咚
    jump: (vol, v) => { playHuff(vol, { voice: v }); setTimeout(() => playThud(vol, { strength: 0.9, voice: v }), 520); },
    // 追尾巴：快速脚步 + 撒娇似的短呜
    spin: (vol, v) => { playSteps(vol, { gap: 0.09, count: 3, strength: 0.7, voice: v }); playWhine(vol, { times: 1, voice: v }); },
    // 甩毛：整段抖动，没有音高
    shake: (vol, v) => playShake(vol, { voice: v }),
    // 挠痒：后腿五连刨
    scratch: (vol, v) => playScratch(vol, { times: 5, voice: v }),
    // 嗅探：3~5 次短吸气，比任何其它声音都「碎」
    sniff: (vol, v) => {
      playSniff(vol, { voice: v });
      setTimeout(() => playSniff(vol, { voice: v }), 900);   // 闻两轮，中间抬头换口气
    },
    // 伸懒腰：长叹气，尾巴轻轻敲一下地
    stretch: (vol, v) => { playSigh(vol, { dur: 0.9, voice: v }); setTimeout(() => playTailThump(vol, { times: 1, voice: v }), 900); },
    // 作揖：请求的呜咽
    beg: (vol, v) => playWhine(vol, { times: 2, voice: v }),
    // 玩耍鞠躬：邀请式喷嚏 + 短喘
    playBow: (vol, v) => { playSneeze(vol, { voice: v }); setTimeout(() => playPant(vol, { dur: 0.6, voice: v }), 180); },
    // 坐下：屁股落地闷响 + 尾巴两下
    sit: (vol, v) => { playThud(vol, { strength: 0.35, voice: v }); setTimeout(() => playTailThump(vol, { times: 2, voice: v }), 260); },
    // 趴下：叹气 + 胸口贴地的闷响
    lie: (vol, v) => { playSigh(vol, { dur: 0.7, voice: v }); setTimeout(() => playThud(vol, { strength: 0.3, voice: v }), 420); },
    // 歪头：几乎只有一声「嗯？」的气音
    tilt: (vol, v) => playHuff(vol, { voice: v }),
    // 舔嘴：两声湿吧唧
    lick: (vol, v) => playLick(vol, { voice: v }),
    // 打哈欠：专属的张口吸气
    yawn: (vol, v) => playYawn(vol, { voice: v }),
    // 刨地：三下重刨
    dig: (vol, v) => playDig(vol, { voice: v }),
    // 转圈找窝：慢脚步 + 嗅两下 + 趴下
    circle: (vol, v) => {
      playSteps(vol, { gap: 0.22, count: 3, strength: 0.5, voice: v });
      setTimeout(() => playSniff(vol, { times: 2, voice: v }), 680);
    },
    // 蹭头撒娇：满足的低滚 + 一声轻哼
    nuzzle: (vol, v) => { playPurr(vol, 0.9); playHuff(vol, { voice: v }); }
  };

  const API = {
    setVolume() { },   // 音量每次播放由调用方传入，设置页可即时试听
    state() { return ctx ? ctx.state : 'none'; },
    resume() { return ready(); },
    setDog(d) {
      if (d && d.breed && VOICE[d.breed]) curBreed = d.breed;
      else if (d && d.breed) curBreed = 'shiba';
      return API;
    },
    // ---- 基础声 ----
    async key(type, vol) { const c = await ready(); if (c) { setLevel(vol); keySound(type, vol); } },
    async bark(vol, opts) {
      const c = await ready(); if (!c) return;
      if (!allow('bark', 220)) return;   // 连点也别把两声汪叠成一团
      setLevel(vol); playBark(vol, opts);
    },
    async purr(vol, dur) { const c = await ready(); if (c) { setLevel(vol); playPurr(vol, dur); } },
    async whine(vol) { const c = await ready(); if (c) { setLevel(vol); playWhine(vol); } },
    async whimper(vol) { const c = await ready(); if (c) { setLevel(vol); playWhimper(vol); } },
    async growl(vol, dur) { const c = await ready(); if (c) { setLevel(vol); growl(vol, { dur }); } },
    async pant(vol, dur) { const c = await ready(); if (c) { setLevel(vol); playPant(vol, { dur }); } },
    async sniff(vol) { const c = await ready(); if (c) { setLevel(vol); playSniff(vol); } },
    async sigh(vol) { const c = await ready(); if (c) { setLevel(vol); playSigh(vol); } },
    async yawn(vol) { const c = await ready(); if (c) { setLevel(vol); playYawn(vol); } },
    async huff(vol) { const c = await ready(); if (c) { setLevel(vol); playHuff(vol); } },
    async sneeze(vol) { const c = await ready(); if (c) { setLevel(vol); playSneeze(vol); } },
    async thud(vol, strength) { const c = await ready(); if (c) { setLevel(vol); playThud(vol, { strength }); } },
    async steps(vol, n, gap) { const c = await ready(); if (c) { setLevel(vol); playSteps(vol, { count: n, gap }); } },
    // ---- 动作音 ----
    async action(id, vol) {
      const c = await ready(); if (!c) return;
      setLevel(vol);
      const fn = ACTIONS[id];
      if (fn) fn(vol, vp());
    },
    // ---- 旧接口（试听页/其它调用点仍在用） ----
    async paw(vol) {
      const c = await ready(); if (!c) return;
      setLevel(vol);
      const t0 = c.currentTime;             // 肉垫：一声很闷的「噗」
      const s = nsrc(true, 0.9); const lp = filt('lowpass', 700, 0.9);
      const g = gn(0); g.connect(master);
      hit(g, t0, 0.18, 0.003, 0.07);
      s.connect(lp); lp.connect(g); s.start(t0); s.stop(t0 + 0.1);
      s.onended = () => { try { [g, lp].forEach((x) => x.disconnect()); } catch (e) { } };
    },
    async bubble(vol) { const c = await ready(); if (!c) return; setLevel(vol); toneSweep(520, 1180, 0.09, 'sine', 0.16); },
    async chime(vol) {
      const c = await ready(); if (!c) return;
      setLevel(vol);
      const v = 0.12, t0 = c.currentTime;
      [1318.5, 1975.5, 2637].forEach((f, i) => toneSweep(f, null, 0.5 - i * 0.08, 'sine', v / (i + 1), t0 + i * 0.055));
    }
  };
  // 简单音：音乐盒 / 泡泡用
  function toneSweep(freq, to, dur, type, peak, t0) {
    const o = ctx.createOscillator();
    o.type = type || 'sine';
    const t = t0 == null ? ctx.currentTime : t0;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = gn(0); g.connect(master);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); o.start(t); o.stop(t + dur + 0.02);
    o.onended = () => { try { g.disconnect(); } catch (e) { } };
  }

  window.KeyDogAudio = API;
})();
