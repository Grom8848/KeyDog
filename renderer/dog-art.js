'use strict';
// KeyDog 程序化 SVG 犬种绘制 —— 全部由参数生成，不含外部图片/模型文件
// 分层：地面投影 → 尾巴 → 身体 → 后腿 → 项圈 → 头（耳/脸/五官）→ 前爪 → 动作特效 → 睡意 Zzz
// 动画通过类名由 dog.js 用弹簧物理逐帧驱动，这里只负责「静态但可动」的骨架
//
// v1.3.0 犬类解剖画法参考了以下 MIT 许可开源实现（已按 KeyDog 骨架重写，未复制整文件）：
//   - zzhi191/dsh-plugin-night-dog：突出的吻部、狗鼻+人中、胡须点、可见前腿、眼罩斑块、站立/侧卧姿态
//   - xyma2003/critter (border_collie.svg)：额纹、四爪分层、尾巴与身体分层、边牧配色
//   - lastorder/dsh-workpet-dog：多状态 SVG 图鉴的组织方式
// v1.4.0 细节参考：
//   - atakankarsli/dogdraw (MIT)：骨骼分层、前后腿遮挡、毛流/阴影/花纹分层、Hildebrand 步态相位、sit/lie/sniff/shake 采样
//   - 明尼苏达大学兽医解剖步态图谱 + mantrailing.ro 犬步态图谱：四拍走、两拍对角小跑、旋转奔跑的落地顺序
// 感谢原作者；LICENSE 文本见各上游仓库。
// v1.7.0 形象参考：Chingyim/Clack-Clack（仓库只发布演示 GIF，无源码）。
//   逐帧观察 typing/mouse/handover.gif 后按其视觉规律重写，未复制任何素材：
//   眼窝压暗 + 虹膜渐变/双高光 → 眼神聚焦；颊毛细线/胡须 → 面部有毛感；
//   轮廓补光 + 爪尖压暗 → 体积；键名浮标 → 敲键反馈更可读。
// v1.8.0 形象升级参考（同样只借鉴画法，未复制素材）：
//   - JOhnsonKC201/pixelpets（MIT）：犬类解剖与「口鼻就是表情器官」的做法——
//     吻部/下颌/舌头分层、每个状态换嘴形，以及按体型区分声线的思路。
//   - gcloudream/Desktop-pet（MIT）：状态化嘴/尾/耳的表情切换（吃东西张嘴、摸头腮红）。
//   - abderrahimghazali/clawd-pet（MIT）：纯 SVG 用形变（而非逐帧贴图）表达状态，
//     与本项目「一套骨架 + 参数化形变」的路线一致，性能开销最小。
//   本版新增：可开合下颌 + 口腔层、可翻转舌头（舔鼻 vs 喘气）、
//   闭眼/笑眼弧、五档耳位、尾型决定摆幅、眉点与唇角点。
(function () {
  // 造型参数与 shared/spec.js 的 BREEDS 一一对应；body 控制轮廓差异
  const BREEDS = {
    shiba:     { ears:'point', tail:'curl',  muzzle:0.92, cheek:'fluff', headW:1.00, pattern:'tan',     coat:'#e8a33d', size:1.00, body:{w:1.00,h:1.00,leg:1.00} },
    corgi:     { ears:'big',   tail:'stub',  muzzle:1.00, cheek:'fluff', headW:1.06, pattern:'socks',   coat:'#e8a33d', size:0.95, body:{w:1.18,h:0.78,leg:0.58} },
    golden:    { ears:'flop',  tail:'long',  muzzle:1.12, cheek:'soft',  headW:0.98, pattern:'none',    coat:'#e3b045', size:1.12, body:{w:1.08,h:1.05,leg:1.05} },
    husky:     { ears:'point', tail:'curl',  muzzle:0.96, cheek:'soft',  headW:1.00, pattern:'mask',    coat:'#7b8b9c', size:1.08, body:{w:1.04,h:1.02,leg:1.05} },
    bulldog:   { ears:'bat',   tail:'stub',  muzzle:1.30, cheek:'jowl',  headW:1.10, pattern:'none',    coat:'#c9a26b', size:0.92, body:{w:1.10,h:0.86,leg:0.70} },
    border:    { ears:'half',  tail:'long',  muzzle:1.06, cheek:'fluff', headW:1.00, pattern:'blaze',   coat:'#3d4553', size:1.05, body:{w:1.00,h:1.00,leg:1.00} },
    teddy:     { ears:'flop',  tail:'stub',  muzzle:0.88, cheek:'curly', headW:1.00, pattern:'curly',   coat:'#8a5a3b', size:0.88, body:{w:0.94,h:0.90,leg:0.90} },
    akita:     { ears:'point', tail:'curl',  muzzle:1.02, cheek:'fluff', headW:1.04, pattern:'urajiro', coat:'#e8cf9a', size:1.06, body:{w:1.02,h:1.00,leg:1.00} },
    samoyed:   { ears:'point', tail:'plume', muzzle:0.98, cheek:'fluff', headW:1.06, pattern:'white',   coat:'#f7f4ec', size:1.10, body:{w:1.06,h:1.06,leg:1.05}, fluffy:true },
    shepherd:  { ears:'point', tail:'long',  muzzle:1.18, cheek:'soft',  headW:1.02, pattern:'saddle',  coat:'#a86f32', size:1.18, body:{w:1.06,h:1.08,leg:1.12} },
    beagle:    { ears:'long',  tail:'long',  muzzle:1.14, cheek:'soft',  headW:1.00, pattern:'patch',   coat:'#d9a25a', size:0.96, body:{w:0.98,h:0.94,leg:0.94} },
    dalmatian: { ears:'flop',  tail:'long',  muzzle:1.10, cheek:'soft',  headW:0.98, pattern:'spots',   coat:'#f5f2ea', size:1.10, body:{w:1.02,h:1.04,leg:1.08} },
    poodle:    { ears:'flop',  tail:'stub',  muzzle:1.05, cheek:'curly', headW:0.96, pattern:'topknot', coat:'#5b5148', size:0.98, body:{w:0.94,h:0.96,leg:1.02} },
    dachshund: { ears:'long',  tail:'long',  muzzle:1.16, cheek:'soft',  headW:0.94, pattern:'tan',     coat:'#b2612f', size:0.82, body:{w:1.34,h:0.66,leg:0.46} },
    chihuahua: { ears:'big',   tail:'curl',  muzzle:0.72, cheek:'soft',  headW:1.08, pattern:'none',    coat:'#d9b180', size:0.72, body:{w:0.84,h:0.82,leg:0.82} },
    malamute:  { ears:'point', tail:'plume', muzzle:1.06, cheek:'fluff', headW:1.08, pattern:'mask',    coat:'#8d99a3', size:1.25, body:{w:1.12,h:1.08,leg:1.06}, fluffy:true },
    schnauzer: { ears:'half',  tail:'stub',  muzzle:1.10, cheek:'beard', headW:0.96, pattern:'beard',   coat:'#8b8b7c', size:0.98, body:{w:0.98,h:0.98,leg:1.00} },
    greyhound: { ears:'rose',  tail:'whip',  muzzle:1.36, cheek:'soft',  headW:0.90, pattern:'none',    coat:'#7a8791', size:1.20, body:{w:0.90,h:1.14,leg:1.24} }
  };

  // ---------- 通用颜色规格（v1.5.0） ----------
  // 每项颜色接受三种写法，完全向后兼容：
  //   '#rrggbb'                                              旧纯色
  //   { mode:'solid', color:'#rrggbb' }
  //   { mode:'gradient', from:'#a', to:'#b', startAngle:0, endAngle:180 }
  // 角度约定：0° 朝右、90° 朝下、180° 朝左、270° 朝上（屏幕坐标系顺时针）。
  // startAngle / endAngle 各自独立，可填任意角度，构成渐变轴的起点与终点。
  const HEX = /^#[0-9a-f]{6}$/i;
  function normColor(spec, fallback) {
    const fb = HEX.test(fallback || '') ? fallback : '#e8a33d';
    if (spec && typeof spec === 'object') {
      if (spec.mode === 'gradient') {
        const from = HEX.test(spec.from || '') ? spec.from : fb;
        const to = HEX.test(spec.to || '') ? spec.to : fb;
        let a = Number.isFinite(Number(spec.startAngle)) ? Number(spec.startAngle) : 0;
        let b = Number.isFinite(Number(spec.endAngle)) ? Number(spec.endAngle) : 180;
        if (Math.abs(a - b) < 0.01) b = a + 180; // 起止同角度会退化成纯色，自动错开
        return { mode: 'gradient', from, to, startAngle: a, endAngle: b };
      }
      return { mode: 'solid', color: HEX.test(spec.color || '') ? spec.color : fb };
    }
    return { mode: 'solid', color: HEX.test(spec || '') ? spec : fb };
  }
  function flatColor(spec, fallback) {
    const c = normColor(spec, fallback);
    return c.mode === 'solid' ? c.color : c.from;
  }
  function angleXY(deg) {
    const r = (deg * Math.PI) / 180;
    return [50 + 50 * Math.cos(r), 50 + 50 * Math.sin(r)];
  }
  function gradientDef(id, spec, fallback, stops) {
    const c = normColor(spec, fallback);
    if (c.mode !== 'gradient') return '';
    const [x1, y1] = angleXY(c.startAngle), [x2, y2] = angleXY(c.endAngle);
    const list = stops || [[0, c.from], [1, c.to]];
    return `<linearGradient id="${id}" gradientUnits="objectBoundingBox" x1="${x1.toFixed(3)}%" y1="${y1.toFixed(3)}%" x2="${x2.toFixed(3)}%" y2="${y2.toFixed(3)}%">`
      + list.map(([o, col]) => `<stop offset="${o}" stop-color="${col}"/>`).join('') + '</linearGradient>';
  }
  // 有自定义值→返回 url(#id) + 定义；无值→沿用传入的默认填充（保留原有明暗渐变外观）
  function partFill(id, spec, fallback, defaultFill, defs) {
    if (spec == null || spec === '') return defaultFill;
    const c = normColor(spec, fallback);
    if (c.mode === 'solid') return c.color;
    const def = gradientDef(id, spec, fallback);
    if (def) defs.push(def);
    return `url(#${id})`;
  }
  // 渐变必须真的从「起点色」走到「终点色」。
  // 旧版键盘只把起点色做明暗渐变，用户选的结束色根本没进 stops —— 看起来就是「设了渐变但只有一种颜色」。
  function shadeStops(spec, fallback, lift) {
    const c = normColor(spec, fallback);
    if (c.mode !== 'gradient') return null;
    return [[0, light(c.from, lift)], ['.55', c.from], [1, c.to]];
  }
  // ---------- 基础颜色工具 ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function hex2rgb(h) {
    h = String(h || '#888').replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgb2hex(r, g, b) {
    return '#' + [r, g, b].map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
  }
  function mix(a, b, t) {
    const A = hex2rgb(a), B = hex2rgb(b);
    return rgb2hex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  }
  const dark = (c, t) => mix(c, '#1a1208', t);
  const light = (c, t) => mix(c, '#ffffff', t);
  function rgba(c, a) { const [r, g, b] = hex2rgb(c); return `rgba(${r},${g},${b},${a})`; }
  // 固定种子：同一只狗每次重绘的毛流完全一致，不会闪
  function hash01(n) { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); }

  // 顺毛流走的短笔触：用明暗两色叠出被毛质感，而不是一张平涂色块
  function furStrokes(coat, count, seed, box) {
    let out = '';
    for (let i = 0; i < count; i++) {
      const x = box.x + hash01(i * 1.13 + seed) * box.w;
      const y = box.y + hash01(i * 1.71 + seed + 31) * box.h;
      const len = 4 + hash01(i * 2.37 + seed + 7) * 6;
      const drift = (hash01(i * 3.11 + seed + 11) - 0.5) * len * 0.75;
      const c = hash01(i * 4.73 + seed + 3) > 0.56 ? light(coat, 0.24) : dark(coat, 0.18);
      out += `<path d="M${x.toFixed(1)},${y.toFixed(1)} q${drift.toFixed(1)},${(len * 0.38).toFixed(1)} ${(drift * 1.5).toFixed(1)},${len.toFixed(1)}" `
        + `stroke="${c}" stroke-width="1.05" opacity=".2" fill="none" stroke-linecap="round"/>`;
    }
    return `<g clip-path="url(#${box.clip})">${out}</g>`;
  }

  // 肩胛、腰窝、髋部、胸骨：真狗不是一坨圆，背线和腹线要有起伏
  function anatomySvg(coat, line) {
    const sh = dark(coat, 0.28);
    return `<g fill="none" stroke="${sh}" stroke-linecap="round" stroke-linejoin="round">
      <path d="M62,164 C78,150 96,148 112,156" stroke-width="5" opacity=".13"/>
      <path d="M128,156 C150,148 174,154 188,170" stroke-width="5" opacity=".11"/>
      <path d="M78,182 C88,172 98,176 102,190" stroke-width="2.2" opacity=".2"/>
      <path d="M162,182 C152,172 142,176 138,190" stroke-width="2.2" opacity=".17"/>
      <path d="M104,222 Q120,214 136,222" stroke-width="2" opacity=".14"/>
      <path d="M120,150 L120,222" stroke-width="1.4" opacity=".07"/>
    </g>
    <path d="M58,168 C74,146 96,144 118,151" fill="none" stroke="${light(coat, 0.38)}" stroke-width="7" opacity=".14" stroke-linecap="round"/>`;
  }
  // 肉垫：抬爪 / 奔跑时才露出来，落下时由 dog.js 淡出
  function pawPadsSvg(cx, line) {
    return `<g class="paw-pads" opacity="0">
      <ellipse cx="${cx}" cy="226" rx="8.5" ry="5.4" fill="#e88b9c" stroke="${line}" stroke-width="1"/>
      <circle cx="${cx - 10}" cy="218" r="3.1" fill="#e88b9c" stroke="${line}" stroke-width=".8"/>
      <circle cx="${cx - 3.4}" cy="215" r="3.1" fill="#e88b9c" stroke="${line}" stroke-width=".8"/>
      <circle cx="${cx + 3.4}" cy="215" r="3.1" fill="#e88b9c" stroke="${line}" stroke-width=".8"/>
      <circle cx="${cx + 10}" cy="218" r="3.1" fill="#e88b9c" stroke="${line}" stroke-width=".8"/>
    </g>`;
  }

  // ---------- 眼神（v1.7.0）----------
  // 参考 Clack-Clack 的暹罗猫：眼眶压暗、虹膜有立体渐变、瞳孔 + 双高光。
  // 外层 .eye 仍交给 dog.js 做眨眼 scaleY；内层 .iris 会跟着视线小幅平移。
  function eyeSvg(uid, eye, eyeFill, coat, side, x) {
    const lid = dark(coat, 0.42);
    return `<g class="eye eye-${side}" data-part="eye${side === 'l' ? 'L' : 'R'}">
      <ellipse cx="${x}" cy="88" rx="12.4" ry="12.8" fill="${dark(coat, 0.3)}" opacity=".2"/>
      <ellipse class="eyeball" cx="${x}" cy="88" rx="9.2" ry="10.6" fill="${eyeFill}" stroke="${lid}" stroke-width="1" stroke-opacity=".45"/>
      <g class="iris" data-part="iris${side === 'l' ? 'L' : 'R'}">
        <ellipse cx="${x}" cy="88" rx="5.6" ry="7" fill="url(#${uid}iris)" opacity=".96"/>
        <ellipse cx="${x}" cy="88" rx="2.6" ry="4.6" fill="#15100d" opacity=".92"/>
        <path d="M${x - 5.2},88 Q${x},81.8 ${x + 5.2},88" fill="none" stroke="${light(eye, 0.65)}" stroke-width="1" opacity=".35"/>
        <ellipse cx="${x - 2.4}" cy="84" rx="2.5" ry="3.1" fill="#fff" opacity=".95"/>
        <circle cx="${x + 2.6}" cy="92.4" r="1.5" fill="#fff" opacity=".5"/>
      </g>
      <path d="M${x - 9},86 Q${x},76 ${x + 9},86" fill="none" stroke="${lid}" stroke-width="2.2" opacity=".42" stroke-linecap="round"/>
      <path d="M${x - 8.4},94 Q${x},99.6 ${x + 8.4},94" fill="none" stroke="${light(coat, 0.28)}" stroke-width="1.6" opacity=".32" stroke-linecap="round"/>
      <!-- v1.8.0 笑眼 / 闭眼：开心、被摸、睡着时整只眼睛换成一条上弯的弧。
           比把眼球压扁更好读，也不会把高光压成一条白缝。 -->
      <path class="eye-shut" d="M${x - 9.6},89 Q${x},79.5 ${x + 9.6},89" fill="none"
        stroke="${lid}" stroke-width="3" stroke-linecap="round" opacity="0"/>
      <!-- 下眼睑：困/害怕时往上抬，露一点眼白 -->
      <path class="lid-low" d="M${x - 8.6},93.5 Q${x},101 ${x + 8.6},93.5" fill="none"
        stroke="${lid}" stroke-width="2.4" stroke-linecap="round" opacity="0"/>
    </g>`;
  }

  // 颊毛小簇 + 胡须：猫的面部辨识度很大一部分来自这些「细线」，狗一样适用。
  function faceDetailSvg(coat, ink, mz) {
    const tuft = dark(coat, 0.22);
    return `<g fill="none" stroke="${tuft}" stroke-width="1.8" opacity=".3" stroke-linecap="round">
      <path d="M74,104 l-9,-3 M72,110 l-11,1 M74,116 l-9,5"/>
      <path d="M166,104 l9,-3 M168,110 l11,1 M166,116 l9,5"/>
    </g>
    <g fill="none" stroke="${ink}" stroke-width="1" opacity=".3" stroke-linecap="round">
      <path d="M${120 - 31 * mz},123 Q${120 - 44 * mz},119 ${120 - 52 * mz},113"/>
      <path d="M${120 - 32 * mz},129 Q${120 - 46 * mz},130 ${120 - 55 * mz},128"/>
      <path d="M${120 + 31 * mz},123 Q${120 + 44 * mz},119 ${120 + 52 * mz},113"/>
      <path d="M${120 + 32 * mz},129 Q${120 + 46 * mz},130 ${120 + 55 * mz},128"/>
    </g>`;
  }

  // ---------- 耳朵 ----------
  function earSvg(kind, coat, inner, side, uid, fill) {
    const e = dark(coat, 0.16), ln = dark(coat, 0.5);
    fill = fill || `url(#${uid}ear)`;
    // 镜像必须放在内层 <g>：外层会被 JS 每帧写入 rotate() 样式，
    // CSS transform 会覆盖 transform 属性，直接写在外层会把对称耳弄丢
    const g = (body) => side === 'r'
      ? `<g class="ear ear-r" data-part="earR"><g transform="translate(240,0) scale(-1,1)">${body}</g></g>`
      : `<g class="ear ear-l" data-part="earL">${body}</g>`;
    switch (kind) {
      case 'big': // 柯基：又大又立
        return g(`<path d="M56,76 L26,28 Q24,16 38,24 L104,60 Z" fill="${fill}" stroke="${ln}" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M46,58 L30,26 L88,54 Z" fill="${inner}" opacity=".9"/>
          <path d="M42,54 C40,40 36,30 34,24" fill="none" stroke="${light(coat, 0.3)}" stroke-width="2" opacity=".55" stroke-linecap="round"/>`);
      case 'bat': // 法斗：宽厚小扇耳，往外张
        return g(`<path d="M62,74 C38,66 16,46 20,28 C24,10 46,14 92,44 Z" fill="${fill}" stroke="${ln}" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M44,58 C32,48 26,34 32,26 C42,28 56,38 78,52 Z" fill="${inner}" opacity=".5"/>
          <path d="M28,30 C40,34 52,44 66,56" fill="none" stroke="${light(coat, 0.24)}" stroke-width="2" opacity=".45" stroke-linecap="round"/>`);
      case 'flop': // 垂耳：从头顶垂到脸颊下方，必须画在头前面
        return g(`<path d="M76,42 C56,40 40,60 38,92 C36,120 46,144 62,144 C76,144 81,120 83,96 C85,70 84,48 76,42 Z" fill="${fill}" stroke="${ln}" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M62,64 C53,80 51,108 56,130 C59,140 66,138 67,126 C68,108 66,80 67,66 Z" fill="${dark(coat, 0.12)}" opacity=".45"/>
          <path d="M46,86 C50,108 54,126 61,136" fill="none" stroke="${light(coat, 0.25)}" stroke-width="2.2" opacity=".4" stroke-linecap="round"/>`);
      case 'half': // 半折耳
        return g(`<path d="M58,74 L38,26 Q36,14 48,20 L100,58 Z" fill="${fill}" stroke="${ln}" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M40,20 C58,28 74,38 84,52 C66,42 50,30 36,22 Z" fill="${e}" opacity=".9"/>
          <path d="M48,56 L36,26 L84,54 Z" fill="${inner}" opacity=".45"/>
          <path d="M44,48 C46,36 44,28 42,22" fill="none" stroke="${light(coat, 0.28)}" stroke-width="2" opacity=".5" stroke-linecap="round"/>`);
      case 'long': // 比格/腊肠：长垂耳，一直垂到脸颊下方
        return g(`<path d="M74,44 C50,44 36,64 34,96 C32,126 38,158 54,160 C70,162 78,136 80,108 C82,78 84,50 74,44 Z"
          fill="${fill}" stroke="${ln}" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M56,66 C46,88 44,124 52,148 C56,157 63,152 64,140 C66,116 64,82 66,66 Z" fill="${dark(coat, 0.12)}" opacity=".4"/>
          <path d="M43,92 C45,118 49,142 55,152" fill="none" stroke="${light(coat, 0.22)}" stroke-width="2.2" opacity=".4" stroke-linecap="round"/>`);
      case 'rose': // 灵缇：玫瑰耳，向后折的小半圆
        return g(`<path d="M66,70 C48,62 32,48 36,34 C40,22 58,26 74,42 C84,52 86,62 82,70 Z"
          fill="${fill}" stroke="${ln}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M42,34 C52,34 66,46 76,60" fill="none" stroke="${inner}" stroke-width="4" opacity=".6" stroke-linecap="round"/>`);
      default: // point 立耳：宽底、圆尖、向外张，比猫耳更像犬耳
        return g(`<path d="M56,76 C48,56 34,30 42,20 C50,12 70,36 104,58 Z" fill="${fill}" stroke="${ln}" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M50,60 C46,43 42,28 46,24 C56,34 72,48 88,54 Z" fill="${inner}" opacity=".85"/>
          <path d="M46,56 C45,42 44,31 46,23" fill="none" stroke="${light(coat, 0.3)}" stroke-width="2.1" opacity=".55" stroke-linecap="round"/>`);
    }
  }

  // 垂耳要盖在脸上，立耳藏在头后面
  function earsOf(kind, coat, inner, layer, uid, fillL, fillR) {
    const front = kind === 'flop' || kind === 'long';
    if ((layer === 'front') !== front) return '';
    return earSvg(kind, coat, inner, 'l', uid, fillL) + earSvg(kind, coat, inner, 'r', uid, fillR);
  }

  // ---------- 尾巴 ----------
  function tailSvg(kind, coat, uid, fill) {
    const ln = dark(coat, 0.48);
    fill = fill || `url(#${uid}tail)`;
    const common = `fill="none" stroke="${fill}" stroke-linecap="round" stroke-linejoin="round"`;
    if (kind === 'long') {
      return `<g class="tail-g" data-part="tail"><path d="M190,204 C226,198 238,172 231,144 C228,130 219,124 211,123"
        ${common} stroke-width="17"/>
        <path d="M196,196 C222,190 230,168 226,148" fill="none" stroke="${light(coat, 0.3)}" stroke-width="4" opacity=".45" stroke-linecap="round"/>
        <path d="M231,144 q7,-3 10,-9 M226,132 q4,-6 5,-11 M219,124 q-1,-6 1,-10" fill="none" stroke="${light(coat, 0.35)}" stroke-width="2.2" opacity=".4" stroke-linecap="round"/></g>`;
    }
    if (kind === 'stub') {
      return `<g class="tail-g" data-part="tail"><path d="M188,200 C202,197 208,189 207,180" ${common} stroke-width="20"/>
        <path d="M188,196 C198,194 202,188 201,182" fill="none" stroke="${light(coat, 0.22)}" stroke-width="4" opacity=".5" stroke-linecap="round"/></g>`;
    }
    if (kind === 'plume') { // 萨摩耶/阿拉斯加：大毛扇形尾
      return `<g class="tail-g" data-part="tail">
        <path d="M186,204 C222,196 242,168 226,134 C216,112 190,110 180,128 C196,124 210,134 212,150 C216,170 204,188 184,192 Z"
          fill="${fill}" stroke="${ln}" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M210,124 C226,142 228,166 216,184" fill="none" stroke="${light(coat, 0.45)}" stroke-width="5" opacity=".55" stroke-linecap="round"/>
        <path d="M186,138 l-12,-8 M194,124 l-8,-13 M208,116 l-3,-13 M224,126 l8,-10 M234,144 l12,-5 M232,166 l12,3 M222,184 l9,8 M204,192 l4,11"
          fill="none" stroke="${light(coat, 0.42)}" stroke-width="3" opacity=".45" stroke-linecap="round"/>
      </g>`;
    }
    if (kind === 'whip') { // 灵缇：细长鞭尾
      return `<g class="tail-g" data-part="tail"><path d="M190,204 C226,204 246,184 238,156 C234,142 226,136 220,136"
        ${common} stroke-width="9"/>
        <path d="M224,150 C232,162 230,180 216,190" fill="none" stroke="${light(coat, 0.32)}" stroke-width="2.6" opacity=".5" stroke-linecap="round"/>
        <path d="M220,136 q-5,-7 -5,-12 M232,144 q4,-6 5,-11" fill="none" stroke="${light(coat, 0.28)}" stroke-width="2" opacity=".4" stroke-linecap="round"/></g>`;
    }
    // curl
    return `<g class="tail-g" data-part="tail">
      <path d="M186,206 C220,202 234,172 216,150 C202,133 180,142 182,160 C184,175 200,178 205,165"
        ${common} stroke-width="21"/>
      <path d="M194,197 C216,192 225,172 214,157" fill="none" stroke="${light(coat, 0.3)}" stroke-width="5" opacity=".4" stroke-linecap="round"/>
      <path d="M205,165 q8,-4 10,-11 M199,178 q7,-3 11,-9" fill="none" stroke="${light(coat, 0.34)}" stroke-width="2.4" opacity=".4" stroke-linecap="round"/>
    </g>`;
  }

  // ---------- 花纹 ----------
  function patternSvg(kind, coat, belly) {
    switch (kind) {
      case 'mask':
        return `<path d="M64,96 C64,66 90,50 120,50 C150,50 176,66 176,96 C176,112 160,120 146,112 C134,105 106,105 94,112 C80,120 64,112 64,96 Z" fill="${dark(coat, 0.34)}" opacity=".55"/>
          <ellipse cx="96" cy="72" rx="13" ry="7" fill="${light(belly, 0.4)}" opacity=".9"/>
          <ellipse cx="144" cy="72" rx="13" ry="7" fill="${light(belly, 0.4)}" opacity=".9"/>`;
      case 'blaze':
        return `<path d="M111,42 Q120,38 129,42 L127,96 Q120,108 113,96 Z" fill="${light(belly, 0.35)}" opacity=".95"/>
          <ellipse cx="96" cy="74" rx="12" ry="6" fill="${light(belly, 0.35)}" opacity=".55"/>`;
      case 'urajiro':
        return `<path d="M76,104 Q120,138 164,104 Q170,124 150,136 Q120,150 90,136 Q70,124 76,104 Z" fill="${light(belly, 0.5)}" opacity=".9"/>`;
      case 'white': // 萨摩耶：几乎纯白，只留一点轮廓阴影
        return `<path d="M72,96 Q120,118 168,96" fill="none" stroke="${light(coat, 0.55)}" stroke-width="6" opacity=".5"/>`;
      case 'saddle': // 德牧：黑背 + 眉点
        return `<path d="M70,78 Q88,52 120,50 Q152,52 170,78 Q158,66 120,66 Q82,66 70,78 Z" fill="${dark(coat, 0.62)}" opacity=".9"/>
          <ellipse cx="98" cy="76" rx="6" ry="4.5" fill="${dark(coat, 0.7)}" opacity=".85"/>
          <ellipse cx="142" cy="76" rx="6" ry="4.5" fill="${dark(coat, 0.7)}" opacity=".85"/>`;
      case 'patch': // 比格：右眼眼罩
        return `<path d="M134,64 Q154,62 158,82 Q160,98 142,100 Q128,98 128,82 Q128,68 134,64 Z" fill="${dark(coat, 0.62)}" opacity=".88"/>
          <path d="M112,44 Q120,40 128,44 L126,74 Q120,84 114,74 Z" fill="${light(belly, 0.55)}" opacity=".85"/>`;
      case 'spots': // 斑点狗：脸上几颗斑
        return `<circle cx="84" cy="72" r="7" fill="#3b3b39" opacity=".9"/>
          <circle cx="150" cy="64" r="5.5" fill="#3b3b39" opacity=".9"/>
          <circle cx="166" cy="96" r="4" fill="#3b3b39" opacity=".85"/>`;
      case 'curly': // 贵宾/泰迪：头上卷毛
        return `<g fill="${light(coat, 0.12)}" opacity=".8">
          <circle cx="88" cy="60" r="9"/><circle cx="106" cy="48" r="10"/><circle cx="128" cy="46" r="10"/>
          <circle cx="148" cy="56" r="9"/><circle cx="76" cy="82" r="8"/><circle cx="164" cy="84" r="8"/></g>`;
      case 'topknot': // 贵宾：头顶造型
        return `<g fill="${light(coat, 0.22)}" opacity=".95">
          <circle cx="120" cy="34" r="16"/><circle cx="104" cy="42" r="11"/><circle cx="136" cy="42" r="11"/></g>
          <path d="M104,44 Q120,36 136,44" fill="none" stroke="${dark(coat, 0.3)}" stroke-width="2" opacity=".6"/>`;
      case 'beard': // 雪纳瑞：眉毛 + 络腮胡
        return `<path d="M86,66 Q98,58 110,66 L108,72 Q98,66 88,72 Z" fill="${light(coat, 0.42)}" opacity=".95"/>
          <path d="M130,66 Q142,58 154,66 L152,72 Q142,66 132,72 Z" fill="${light(coat, 0.42)}" opacity=".95"/>
          <path d="M84,116 Q88,142 110,148 Q120,151 130,148 Q152,142 156,116 Q144,132 120,132 Q96,132 84,116 Z" fill="${light(coat, 0.5)}" opacity=".95"/>`;
      case 'tan':
        return `<ellipse cx="96" cy="74" rx="13" ry="7.5" fill="${light(belly, 0.55)}" opacity=".9"/>
          <ellipse cx="144" cy="74" rx="13" ry="7.5" fill="${light(belly, 0.55)}" opacity=".9"/>
          <ellipse cx="70" cy="108" rx="12" ry="9" fill="${light(belly, 0.5)}" opacity=".65"/>
          <ellipse cx="170" cy="108" rx="12" ry="9" fill="${light(belly, 0.5)}" opacity=".65"/>`;
      default: return '';
    }
  }

  // 身体花纹单独绘制：它要跟着 body-g 呼吸，不能跟着 head-g 转头
  function bodyPatternSvg(kind, coat, belly) {
    switch (kind) {
      case 'saddle':
        return `<path d="M76,168 Q120,148 164,168 Q180,192 168,218 Q120,230 72,218 Q60,192 76,168 Z"
          fill="${dark(coat, 0.62)}" opacity=".9"/>`;
      case 'spots':
        return `<g fill="#3b3b39" opacity=".9">
          <circle cx="76" cy="176" r="9"/><circle cx="104" cy="160" r="6"/><circle cx="142" cy="170" r="10"/>
          <circle cx="172" cy="186" r="7"/><circle cx="88" cy="206" r="7"/><circle cx="158" cy="214" r="8"/>
          <circle cx="120" cy="190" r="5"/></g>`;
      case 'curly':
        return `<g fill="${light(coat, 0.14)}" opacity=".75">
          <circle cx="72" cy="180" r="10"/><circle cx="96" cy="168" r="11"/><circle cx="122" cy="164" r="11"/>
          <circle cx="148" cy="170" r="10"/><circle cx="172" cy="184" r="10"/>
          <circle cx="66" cy="206" r="9"/><circle cx="180" cy="208" r="9"/></g>`;
      case 'white':
        return `<path d="M80,170 Q120,154 160,170" fill="none" stroke="${light(coat, 0.7)}" stroke-width="8" opacity=".5"/>`;
      default: return '';
    }
  }

  function renderDog(dog) {
    const b = BREEDS[dog.breed] || BREEDS.shiba;
    const palette = ['#e8a33d', '#f4c98a', '#c9a26b', '#8a5a3b', '#e3b045'];
    const uid = 'k' + String(dog.id || 'x').replace(/[^a-zA-Z0-9]/g, '');
    // coat 0 = 犬种本色；1~4 指定色板；coatColor = 照片取色 / 自定义纯色 / 渐变
    const baseCoat = (dog.coat || 0) === 0 ? b.coat : palette[(dog.coat || 0) % 5];
    const coat = flatColor(dog.coatColor, baseCoat);
    // 渐变毛色必须真的用上「结束色」，否则用户设了渐变却只看到单一颜色
    const coatTo = (dog.coatColor && typeof dog.coatColor === 'object' && dog.coatColor.mode === 'gradient'
      && HEX.test(String(dog.coatColor.to || ''))) ? dog.coatColor.to : dark(coat, 0.12);
    const coatDef = gradientDef(`${uid}coat`, dog.coatColor, baseCoat,
      [[0, light(coat, 0.18)], ['.55', coat], [1, coatTo]])
      || `<linearGradient id="${uid}coat" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${light(coat, 0.2)}"/><stop offset=".55" stop-color="${coat}"/><stop offset="1" stop-color="${coatTo}"/>
    </linearGradient>`;
    const belly = dog.belly === 0 ? '#ffffff' : dog.belly === 2 ? mix(coat, '#ffffff', 0.14) : '#f8ecda';
    const eye = flatColor(dog.eye, '#3a2a1a');
    const collar = flatColor(dog.collar, '#d94f4f');
    const blush = dog.blush !== false;
    const inner = mix(light(coat, 0.55), '#e8949a', 0.6);
    const ink = dog.belly === 2 ? light(coat, 0.75) : belly;
    const line = dark(mix(coat, '#4a3320', 0.3), 0.42);
    const hw = b.headW, mz = b.muzzle;
    const whitePaw = b.pattern === 'socks';
    // 深色「袜套」 accents：不是猫的纯黑爪，只是爪尖压暗一点，抬爪时更有体积
    const pawShadeL = whitePaw ? '' : `<path d="M76,216 Q74,222 80,226 Q90,234 100,226 Q104,220 100,214 Q90,220 76,216 Z" fill="${rgba(dark(coat, 0.38), 0.22)}"/>`;
    const pawShadeR = whitePaw ? '' : `<path d="M140,216 Q136,222 140,226 Q150,234 160,226 Q166,220 164,214 Q150,220 140,216 Z" fill="${rgba(dark(coat, 0.38), 0.22)}"/>`;

    const body = b.body || {};
    const bx = body.w || 1, by = body.h || 1, leg = body.leg || 1;
    // 短腿/长身犬种：身体压低，头和项圈跟着下沉，爪子留在键盘上
    const bodyDrop = Math.round((1 - by) * 46 + (1 - leg) * 8);
    const headDrop = Math.round(bodyDrop * 0.55);
    const pawDrop = Math.round(bodyDrop * 0.25);
    const bodyScale = `translate(120 236) scale(${bx.toFixed(3)} ${by.toFixed(3)}) translate(-120 -236)`;
    const pawFill = whitePaw ? light(belly, 0.5) : `url(#${uid}coat)`;
    const mzNose = 14 * Math.min(1.25, mz);
    const bodyPath = 'M46,236 C42,194 64,150 120,146 C176,150 198,194 194,236 Z';
    const headPath = `M${120 - 58 * hw},94 C${120 - 58 * hw},58 ${120 - 32 * hw},38 120,38 C${120 + 32 * hw},38 ${120 + 58 * hw},58 ${120 + 58 * hw},94 `
      + `C${120 + 58 * hw},126 152,146 120,146 C88,146 ${120 - 58 * hw},126 ${120 - 58 * hw},94 Z`;
    const furDensity = b.fluffy || b.cheek === 'fluff' || b.cheek === 'curly' ? 42 : 24;

    // v1.5.0：分区独立配色（每处都支持任意角度渐变）；没设置的分区沿用原来的派生色
    const pc = dog.partColors || {};
    const defs = [];
    const F = (key, id, base, dflt) => partFill(`${uid}${id}`, pc[key], base, dflt, defs);
    const fillBody   = F('body',   'fBody',   coat,   `url(#${uid}coat)`);
    const fillChest  = F('chest',  'fChest',  belly,  `url(#${uid}belly)`);
    const fillHead   = F('head',   'fHead',   coat,   `url(#${uid}coat)`);
    const fillCheekL = F('cheekL', 'fCheekL', coat,   `url(#${uid}coat)`);
    const fillCheekR = F('cheekR', 'fCheekR', coat,   `url(#${uid}coat)`);
    const fillEarL   = F('earL',   'fEarL',   coat,   `url(#${uid}ear)`);
    const fillEarR   = F('earR',   'fEarR',   coat,   `url(#${uid}ear)`);
    const fillTail   = F('tail',   'fTail',   coat,   `url(#${uid}tail)`);
    const fillNose   = F('nose',   'fNose',   '#2f2622', '#2f2622');
    const fillMuzzle = F('muzzle', 'fMuzzle', belly,  `url(#${uid}belly)`);
    const fillArmL   = F('armL',   'fArmL',   coat,   dark(coat, 0.18));
    const fillArmR   = F('armR',   'fArmR',   coat,   dark(coat, 0.2));
    const fillPawL   = F('pawL',   'fPawL',   coat,   pawFill);
    const fillPawR   = F('pawR',   'fPawR',   coat,   pawFill);
    const fillHipL   = F('hipL',   'fHipL',   coat,   dark(coat, 0.08));
    const fillHipR   = F('hipR',   'fHipR',   coat,   dark(coat, 0.08));
    const eyeFill    = partFill(`${uid}fEye`, dog.eye, '#3a2a1a', eye, defs);
    const collarFill = partFill(`${uid}fCollar`, dog.collar, '#d94f4f', collar, defs);

    return `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg" class="dog-svg"
  data-tail="${b.tail}" data-ears="${b.ears}" data-size="${(b.size || 1).toFixed(2)}" preserveAspectRatio="xMidYMid meet">
  <defs>
    ${coatDef}
    <linearGradient id="${uid}ear" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="${dark(coat, 0.1)}"/><stop offset="1" stop-color="${light(coat, 0.16)}"/>
    </linearGradient>
    <linearGradient id="${uid}tail" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="${dark(coat, 0.16)}"/><stop offset="1" stop-color="${light(coat, 0.28)}"/>
    </linearGradient>
    <radialGradient id="${uid}belly" cx="50%" cy="34%" r="72%">
      <stop offset="0" stop-color="${light(belly, 0.4)}"/><stop offset="1" stop-color="${belly}"/>
    </radialGradient>
    <radialGradient id="${uid}shadow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#2a1c10" stop-opacity=".26"/><stop offset="1" stop-color="#2a1c10" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${uid}sheen" cx="38%" cy="26%" r="48%">
      <stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${uid}iris" cx="34%" cy="26%" r="76%">
      <stop offset="0" stop-color="${light(eye, 0.52)}"/><stop offset=".55" stop-color="${eye}"/><stop offset="1" stop-color="${dark(eye, 0.62)}"/>
    </radialGradient>
    <linearGradient id="${uid}depth" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${dark(coat, 0.24)}" stop-opacity=".5"/>
      <stop offset=".35" stop-color="${coat}" stop-opacity="0"/>
      <stop offset=".72" stop-color="${light(coat, 0.24)}" stop-opacity=".13"/>
      <stop offset="1" stop-color="${dark(coat, 0.32)}" stop-opacity=".38"/>
    </linearGradient>
    <clipPath id="${uid}bodyClip"><path d="${bodyPath}"/></clipPath>
    <clipPath id="${uid}headClip"><path d="${headPath}"/></clipPath>
    ${defs.join('')}
  </defs>

  <g class="rig">
    <ellipse cx="120" cy="236" rx="80" ry="11" fill="url(#${uid}shadow)"/>
    <!-- 远端前腿：压在身体后面，奔跑时和近端前腿交替，形成四足层次 -->
    <g class="leg leg-fl" data-part="armL"><path d="M100,196 Q92,216 98,232 Q110,238 120,231 L116,198 Z" fill="${fillArmL}" stroke="${line}" stroke-width="1.8"/>
      <ellipse cx="108" cy="233" rx="13" ry="7" fill="${dark(coat, 0.14)}" stroke="${line}" stroke-width="1.5"/></g>
    <g class="leg leg-fr" data-part="armR"><path d="M140,196 Q148,216 142,232 Q130,238 120,231 L124,198 Z" fill="${fillArmR}" stroke="${line}" stroke-width="1.8"/>
      <ellipse cx="132" cy="233" rx="13" ry="7" fill="${dark(coat, 0.16)}" stroke="${line}" stroke-width="1.5"/></g>
    <g transform="translate(0 ${bodyDrop})">${tailSvg(b.tail, coat, uid, fillTail)}</g>

    <g class="body-g">
      <g transform="${bodyScale}">
        <path d="${bodyPath}" data-part="body" fill="${fillBody}" stroke="${line}" stroke-width="2.4" stroke-linejoin="round"/>
        <path d="${bodyPath}" fill="url(#${uid}depth)" opacity=".8"/>
        <path d="M58,190 C56,166 74,150 98,148" fill="none" stroke="${light(coat, 0.55)}" stroke-width="2.6" opacity=".18" stroke-linecap="round"/>
        <ellipse cx="120" cy="208" rx="48" ry="33" data-part="chest" fill="${fillChest}" opacity=".97"/>
        ${anatomySvg(coat, line)}
        ${bodyPatternSvg(b.pattern, coat, belly)}
        ${furStrokes(coat, furDensity, 3, { x: 50, y: 150, w: 140, h: 82, clip: `${uid}bodyClip` })}
        <!-- 胸前绒毛：毛量因犬种而异 -->
        <path d="M104,176 Q112,190 106,198 Q114,194 120,202 Q126,194 134,198 Q128,190 136,176 Q128,184 120,180 Q112,184 104,176 Z" fill="${light(belly, 0.3)}" opacity=".8"/>
        ${b.fluffy || b.cheek === 'fluff' ? `<path d="M56,174 Q40,176 44,190 Q36,200 54,204 Q62,190 56,174 Z" fill="${light(coat, 0.12)}" opacity=".85"/>
          <path d="M184,174 Q200,176 196,190 Q204,200 186,204 Q178,190 184,174 Z" fill="${light(coat, 0.12)}" opacity=".85"/>` : ''}
        <!-- 后腿：奔跑/追逐时由 dog.js 交替驱动 -->
        <g class="leg leg-bl" data-part="hipL"><path d="M58,204 Q50,222 56,232 Q68,240 80,232 L78,206 Z" fill="${fillHipL}" stroke="${line}" stroke-width="2"/>
          <ellipse cx="68" cy="233" rx="15" ry="8" fill="${dark(coat, 0.05)}" stroke="${line}" stroke-width="1.8"/></g>
        <g class="leg leg-br" data-part="hipR"><path d="M160,206 Q158,222 164,232 Q176,240 188,232 L182,204 Z" fill="${fillHipR}" stroke="${line}" stroke-width="2"/>
          <ellipse cx="176" cy="233" rx="15" ry="8" fill="${dark(coat, 0.05)}" stroke="${line}" stroke-width="1.8"/></g>
      </g>
    </g>

    <!-- 项圈：压在身体上、头下面 -->
    <g class="collar-g"><g transform="translate(0 ${headDrop})">
      <path d="M78,150 Q120,168 162,150" fill="none" stroke="${collarFill}" stroke-width="11" stroke-linecap="round"/>
      <path d="M78,147 Q120,165 162,147" fill="none" stroke="${light(collar, 0.35)}" stroke-width="2.2" opacity=".5" stroke-linecap="round"/>
      <circle cx="120" cy="170" r="9.5" fill="#f7d774" stroke="${dark('#f7d774', 0.3)}" stroke-width="1.8"/>
      <circle cx="117" cy="167" r="3" fill="#fff" opacity=".6"/>
      <path d="M120,180 l-5,12 5,-3.5 5,3.5 z" fill="#f7d774" stroke="${dark('#f7d774', 0.3)}" stroke-width="1.4" stroke-linejoin="round"/>
    </g></g>

    <g class="head-g"><g transform="translate(0 ${headDrop})">
      <!-- 颊毛：所有犬种都画（蓬松犬种更外扩）。旧实现只有 fluff 犬种才有颊毛，
           导致「左脸颊/右脸颊」颜色对德牧、金毛等多数犬种完全不生效。 -->
      <g class="cheek-g" transform="translate(120 102) scale(${(b.cheek === 'fluff' ? 1 : 0.86).toFixed(2)}) translate(-120 -102)">
        <path d="M72,88 Q50,82 46,100 Q43,116 70,120 Q78,108 72,88 Z" data-part="cheekL" fill="${fillCheekL}" stroke="${line}" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M168,88 Q190,82 194,100 Q197,116 170,120 Q162,108 168,88 Z" data-part="cheekR" fill="${fillCheekR}" stroke="${line}" stroke-width="2.2" stroke-linejoin="round"/>
      </g>
      ${earsOf(b.ears, coat, inner, 'back', uid, fillEarL, fillEarR)}

      <!-- 头骨：额头更圆、脸颊更窄，不再像猫 -->
      <path d="${headPath}" data-part="head" fill="${fillHead}" stroke="${line}" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="${headPath}" fill="url(#${uid}depth)" opacity=".42"/>
      <path d="M68,86 C68,60 92,43 116,42" fill="none" stroke="${light(coat, 0.55)}" stroke-width="2.6" opacity=".2" stroke-linecap="round"/>
      <path d="M64,86 C64,58 88,44 120,44 C152,44 176,58 176,86 C176,104 162,112 148,104 C136,97 104,97 92,104 C78,112 64,104 64,86 Z" fill="url(#${uid}sheen)" opacity=".16"/>
      ${furStrokes(coat, 16, 11, { x: 66, y: 44, w: 108, h: 58, clip: `${uid}headClip` })}
      ${patternSvg(b.pattern, coat, belly)}
      ${earsOf(b.ears, coat, inner, 'front', uid, fillEarL, fillEarR)}

      <!-- 真实犬类口鼻：吻部从脸下方伸出，鼻梁 + 人中 + 下颌线 -->
      <g class="muzzle-g">
        <path d="M${120 - 30 * mz},104 Q${120 - 34 * mz},124 ${120 - 22 * mz},138 Q120,150 ${120 + 22 * mz},138 Q${120 + 34 * mz},124 ${120 + 30 * mz},104 Z"
          data-part="muzzle" fill="${fillMuzzle}" stroke="${line}" stroke-width="1.6" opacity=".97"/>
        <path d="M${120 - 18 * mz},110 Q120,104 ${120 + 18 * mz},110" fill="none" stroke="${light(coat, 0.3)}" stroke-width="3" opacity=".35" stroke-linecap="round"/>
        <path d="M${120 - 26 * mz},136 Q120,148 ${120 + 26 * mz},136" fill="none" stroke="${dark(belly, 0.18)}" stroke-width="2" opacity=".28" stroke-linecap="round"/>
        ${b.cheek === 'jowl' ? `<ellipse cx="${120 - 24 * mz}" cy="130" rx="16" ry="13" fill="${light(belly, 0.18)}" opacity=".9"/>
          <ellipse cx="${120 + 24 * mz}" cy="130" rx="16" ry="13" fill="${light(belly, 0.18)}" opacity=".9"/>` : ''}
        <ellipse cx="${120 - 19 * mz}" cy="125" rx="10" ry="7" fill="${light(belly, 0.22)}" opacity=".55"/>
        <ellipse cx="${120 + 19 * mz}" cy="125" rx="10" ry="7" fill="${light(belly, 0.22)}" opacity=".55"/>
        <path d="M120,118 L120,127" stroke="${line}" stroke-width="2.4" stroke-linecap="round" opacity=".85"/>
        <!-- v1.8.0 可开合的嘴：口腔（暗）→ 下颌（可旋转）→ 舌头 → 唇线。
             闭嘴时下颌只是一道唇线；bark/growl/yawn/pant 时 dog.js 把它旋下来，
             同时点亮口腔、把舌头压出来 —— 这是「叫」和「舔」在形象上最大的区别。 -->
        <ellipse class="mouth-in" cx="120" cy="134" rx="${(20 * mz).toFixed(1)}" ry="7.6"
          fill="#4a1620" opacity="0"/>
        <g class="jaw">
          <path d="M${120 - 21 * mz},131 Q120,146 ${120 + 21 * mz},131 Q120,138 ${120 - 21 * mz},131 Z"
            fill="${fillMuzzle}" stroke="${line}" stroke-width="1.5" stroke-linejoin="round"/>
          <g class="tongue" data-part="tongue" opacity="0">
            <path d="M${120 - 11},131 Q120,152 ${120 + 11},131 Q120,138 ${120 - 11},131 Z"
              fill="#f98ba0" stroke="#dc6a80" stroke-width="1.4" stroke-linejoin="round"/>
            <path d="M120,136 L120,147" stroke="#e2748c" stroke-width="1.3" opacity=".75"/>
          </g>
        </g>
        <path d="M120,127 Q111,134 ${120 - 21 * mz},131" fill="none" stroke="${line}" stroke-width="2.4" stroke-linecap="round" opacity=".9"/>
        <path d="M120,127 Q129,134 ${120 + 21 * mz},131" fill="none" stroke="${line}" stroke-width="2.4" stroke-linecap="round" opacity=".9"/>
        <!-- 鼻子：圆三角 + 鼻孔 + 高光 -->
        <path d="M${120 - mzNose},108 Q120,101 ${120 + mzNose},108 Q${120 + mzNose},122 120,127 Q${120 - mzNose},122 ${120 - mzNose},108 Z"
          data-part="nose" fill="${fillNose}" stroke="#1d1714" stroke-width="1.2"/>
        <ellipse cx="${120 - mzNose * 0.45}" cy="112" rx="4.4" ry="2.6" fill="#fff" opacity=".42"/>
        <ellipse cx="${120 - mzNose * 0.5}" cy="118" rx="2.6" ry="1.8" fill="#0e0b09" opacity=".8"/>
        <ellipse cx="${120 + mzNose * 0.5}" cy="118" rx="2.6" ry="1.8" fill="#0e0b09" opacity=".8"/>
        <!-- 胡须点：比胡须线更像真狗 -->
        <g fill="${ink}" opacity=".55">
          <circle cx="${120 - 30 * mz}" cy="122" r="1.5"/><circle cx="${120 - 33 * mz}" cy="129" r="1.5"/><circle cx="${120 - 28 * mz}" cy="134" r="1.5"/>
          <circle cx="${120 + 30 * mz}" cy="122" r="1.5"/><circle cx="${120 + 33 * mz}" cy="129" r="1.5"/><circle cx="${120 + 28 * mz}" cy="134" r="1.5"/>
        </g>
      </g>

      ${faceDetailSvg(coat, ink, mz)}

      <!-- 眼睛：眼窝阴影 + 虹膜渐变 + 瞳孔 + 双高光 + 上下眼睑（v1.7.0） -->
      ${eyeSvg(uid, eye, eyeFill, coat, 'l', 98)}
      ${eyeSvg(uid, eye, eyeFill, coat, 'r', 142)}
      <!-- 眉上胡须点 + 唇角暗点：真狗脸上的这些小点，比再加几条线更像狗 -->
      <g fill="${dark(coat, 0.45)}" opacity=".42">
        <circle cx="93" cy="63" r=".9"/><circle cx="98" cy="61" r=".9"/><circle cx="103" cy="62" r=".9"/>
        <circle cx="137" cy="62" r=".9"/><circle cx="142" cy="61" r=".9"/><circle cx="147" cy="63" r=".9"/>
      </g>
      <path class="brow brow-l" data-part="browL" d="M87,69 Q98,64 109,69" fill="none" stroke="${dark(coat, 0.4)}" stroke-width="3" stroke-linecap="round" opacity=".6"/>
      <path class="brow brow-r" data-part="browR" d="M131,69 Q142,64 153,69" fill="none" stroke="${dark(coat, 0.4)}" stroke-width="3" stroke-linecap="round" opacity=".6"/>

      ${blush ? `<ellipse cx="68" cy="112" rx="13" ry="7.5" fill="#f6a0ac" opacity=".55"/>
      <ellipse cx="172" cy="112" rx="13" ry="7.5" fill="#f6a0ac" opacity=".55"/>` : ''}
    </g></g>

    <!-- 前臂：旧版「手臂颜色」只作用在被身体完全挡住的远端前腿上，等于无效。
         这里补出两截可见的前臂（压在胸腹上、被手掌盖住下半段），让左右手臂颜色真正看得见。 -->
    <g class="arm arm-l"><path d="M79,192 C74,200 76,210 82,213 L101,213 C104,205 103,197 101,192 Z"
      data-part="armL" fill="${fillArmL}" stroke="${line}" stroke-width="1.8" stroke-linejoin="round"/></g>
    <g class="arm arm-r"><path d="M161,192 C166,200 164,210 158,213 L139,213 C136,205 137,197 139,192 Z"
      data-part="armR" fill="${fillArmR}" stroke="${line}" stroke-width="1.8" stroke-linejoin="round"/></g>

    <!-- 前爪：内嵌 g 承担静态高度偏移，外层留给 JS 每帧写 transform -->
    <g class="paw paw-l"><g transform="translate(0 ${pawDrop})">
      <path d="M76,206 Q74,220 80,226 Q90,234 100,226 Q104,218 100,206 Z" data-part="pawL" fill="${fillPawL}" stroke="${line}" stroke-width="2.2"/>
      ${pawShadeL}
      <ellipse cx="88" cy="225" rx="12" ry="6" fill="${rgba(line, 0.16)}"/>
      <path d="M82,217 Q86,221 88,217 M88,217 Q92,221 96,217" fill="none" stroke="${line}" stroke-width="1.5" opacity=".5" stroke-linecap="round"/>
      ${pawPadsSvg(88, line)}
    </g></g>
    <g class="paw paw-r"><g transform="translate(0 ${pawDrop})">
      <path d="M140,206 Q136,218 140,226 Q150,234 160,226 Q166,220 164,206 Z" data-part="pawR" fill="${fillPawR}" stroke="${line}" stroke-width="2.2"/>
      ${pawShadeR}
      <ellipse cx="152" cy="225" rx="12" ry="6" fill="${rgba(line, 0.16)}"/>
      <path d="M144,217 Q148,221 150,217 M150,217 Q154,221 158,217" fill="none" stroke="${line}" stroke-width="1.5" opacity=".5" stroke-linecap="round"/>
      ${pawPadsSvg(152, line)}
    </g></g>

    <!-- 动作特效层：默认全隐藏，dog.js 按当前动作切换 class -->
    <g class="fx-dog">
      <g class="fx-motion" stroke="${light(coat, 0.75)}" stroke-width="3" stroke-linecap="round" opacity="0">
        <path d="M18,168 L42,168"/><path d="M12,190 L38,190"/><path d="M20,212 L44,212"/>
      </g>
      <g class="fx-dust" fill="#d9c4a3" opacity="0">
        <circle cx="48" cy="230" r="6"/><circle cx="34" cy="224" r="4"/><circle cx="192" cy="232" r="5"/>
        <circle cx="206" cy="226" r="3.5"/>
      </g>
      <g class="fx-drops" fill="#93c6e6" opacity="0">
        <circle cx="54" cy="112" r="3.5"/><circle cx="40" cy="126" r="2.5"/><circle cx="190" cy="108" r="3"/>
        <circle cx="204" cy="124" r="2.4"/>
      </g>
      <g class="fx-scent" fill="#bca98f" opacity="0">
        <circle cx="96" cy="148" r="2.6"/><circle cx="106" cy="156" r="1.8"/><circle cx="116" cy="150" r="2.2"/>
        <circle cx="130" cy="157" r="1.6"/><circle cx="140" cy="149" r="2.4"/>
      </g>
      <g class="fx-ball" opacity="0">
        <circle cx="206" cy="206" r="11" fill="#f07d6a" stroke="#c85b4c" stroke-width="2"/>
        <path d="M199,201 Q206,208 213,201 M199,211 Q206,204 213,211" fill="none" stroke="#fff" stroke-width="2" opacity=".75"/>
      </g>
    </g>

    <!-- 敲键浮标：参考猫猫敲键时键名在爪边浮出的效果，位置与显隐由 dog.js 每帧驱动 -->
    <g class="key-pop" opacity="0" pointer-events="none">
      <ellipse cx="0" cy="14" rx="11" ry="3" fill="#2a1c10" opacity=".12"/>
      <rect x="-21" y="-12" width="42" height="23" rx="11.5" fill="#fffdf8" stroke="${line}" stroke-width="1.4"/>
      <rect x="-18" y="-9" width="36" height="6" rx="3" fill="#fff" opacity=".75"/>
      <text class="key-pop-text" x="0" y="1" text-anchor="middle" dominant-baseline="central"
        font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="700" fill="${dark(coat, 0.7)}">A</text>
    </g>

    <g class="zzz" opacity="0">
      <text class="zz" x="176" y="62">z</text>
      <text class="zz" x="188" y="44">z</text>
      <text class="zz" x="200" y="26">Z</text>
    </g>
  </g>

  <!-- 可点击命中区：只有这块区域接收鼠标，其余透明区域穿透到桌面 -->
  <rect class="hit" x="32" y="4" width="176" height="236" rx="58" fill="transparent"/>
</svg>`;
  }

  // ---------- 桌面：透视键盘 + 骨头玩具 ----------
  const KEY_ROWS = [
    [['Esc', 24], ['1', 19], ['2', 19], ['3', 19], ['4', 19], ['5', 19], ['6', 19], ['7', 19], ['8', 19], ['9', 19], ['0', 19], ['-', 19], ['=', 19], ['Del', 24]],
    [['Tab', 30], ['Q', 19], ['W', 19], ['E', 19], ['R', 19], ['T', 19], ['Y', 19], ['U', 19], ['I', 19], ['O', 19], ['P', 19], ['[', 19], [']', 19], ['\\', 20]],
    [['Caps', 34], ['A', 19], ['S', 19], ['D', 19], ['F', 19], ['G', 19], ['H', 19], ['J', 19], ['K', 19], ['L', 19], [';', 19], ['\'', 19], ['Enter', 32]],
    [['Shift', 44], ['Z', 19], ['X', 19], ['C', 19], ['V', 19], ['B', 19], ['N', 19], ['M', 19], [',', 19], ['.', 19], ['/', 19], ['Shift', 30]],
    [['Ctrl', 26], ['Win', 24], ['Alt', 22], ['Space', 96], ['Alt', 22], ['Fn', 22], ['Ctrl', 26]]
  ];

  // 键位分类：数字区（含 - =）、字母区、功能/符号区
  function keyClassOf(k) {
    if (/^[0-9]$/.test(k) || k === '-' || k === '=') return 'number';
    if (/^[A-Z]$/.test(k)) return 'letter';
    return 'function';
  }
  function renderDesk(desk, theme) {
    const kc = desk.keyColors || {};
    const themeKb = (theme && theme.keyboard) || '#d8dce3';
    const baseSpec = kc.base || desk.keyboardColor || null;
    const kb = flatColor(baseSpec, themeKb);
    const edge = dark(kb, 0.22);
    // v1.5.0：底色 + 数字/字母/功能三类键帽各自独立配色，均支持任意角度渐变
    const baseGrad = gradientDef('bodyG', baseSpec, themeKb, shadeStops(baseSpec, themeKb, 0.28))
      || `<linearGradient id="bodyG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light(kb, 0.3)}"/><stop offset="1" stop-color="${dark(kb, 0.06)}"/></linearGradient>`;
    const capDefs = {}, capFlat = {}, capEdge = {};
    ['number', 'letter', 'function'].forEach(cls => {
      const spec = kc[cls] || null;
      const base = flatColor(spec, kb);
      capFlat[cls] = base;
      capEdge[cls] = dark(base, 0.22);
      const id = 'capG_' + cls;
      capDefs[cls] = gradientDef(id, spec, base, shadeStops(spec, base, 0.16))
        || `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light(base, 0.16)}"/><stop offset="1" stop-color="${dark(base, 0.05)}"/></linearGradient>`;
    });
    const W = 340, ROW_H = 17, GAP = 2.6;
    let keys = '';
    let y = 18;
    KEY_ROWS.forEach((row, ri) => {
      const total = row.reduce((a, k) => a + k[1], 0) + (row.length - 1) * GAP;
      let x = (W - total) / 2;
      row.forEach(([k, w]) => {
        const cls = keyClassOf(k);
        const base = capFlat[cls], ce = capEdge[cls];
        const fs = k.length <= 1 ? 7.6 : k.length <= 3 ? 6.2 : 5.6;
        const [r0, g0, b0] = hex2rgb(base);
        const ink = (0.299 * r0 + 0.587 * g0 + 0.114 * b0) < 140 ? light(base, 0.86) : dark(base, 0.55);
        // v2.3.0：键帽字母默认画出来。SVG 是静态的，字形只在构建键盘时栅格化一次，
        // 每帧只改被按下那个键的 class，开销可以忽略；不画反而让键盘看起来像坏掉了。
        const showLabels = desk.showKeyLabels !== false;
        // 多字符标签（Esc / Shift / Enter）按长度收字号，必要时再压一下宽度，
        // 否则会顶出键帽边框；单字符不加 textLength，免得被拉伸变形。
        const usable = w - 4;
        const fit = k.length > 1 && k.length * fs * 0.6 > usable;
        const label = !showLabels ? ''
          : k === 'Space'
            // 空格键不印字，画一道短横线——真实键盘就是这样
            ? `<rect x="${(w / 2 - 9).toFixed(1)}" y="${(ROW_H / 2 - 1.4).toFixed(1)}" width="18" height="2.8" rx="1.4" fill="${ink}" opacity=".55"/>`
            : `<text x="${(w / 2).toFixed(1)}" y="${(ROW_H - 4.4).toFixed(1)}" font-size="${fs}" fill="${ink}" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="600"${fit ? ` textLength="${usable.toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : ''}>${k}</text>`;
        keys += `<g class="kb-key" data-key="${k}" data-row="${ri}" data-kind="${cls}" style="--cap-pressed:${light(base, 0.4)};--cap-pressed-stroke:${dark(base, 0.15)}" transform="translate(${x.toFixed(1)},${y})">
          <rect x="0" y="2" width="${w}" height="${ROW_H}" rx="3" fill="${ce}" opacity=".85"/>
          <g class="capwrap">
            <rect class="cap" x="0" y="0" width="${w}" height="${ROW_H - 1.6}" rx="3" fill="url(#capG_${cls})" stroke="${ce}" stroke-width=".7"/>
            <rect class="gloss" x="1.6" y="1.3" width="${(w - 3.2).toFixed(1)}" height="4" rx="2" fill="#fff" opacity=".5"/>
            ${label}
          </g>
        </g>`;
        x += w + GAP;
      });
      y += ROW_H + 3.4;
    });

    const keyboard = `<svg class="kb-svg" viewBox="0 0 ${W} 152" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">
      <defs>
        ${baseGrad}
        ${capDefs.number}
        ${capDefs.letter}
        ${capDefs.function}
        <linearGradient id="sweepG" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g class="kb-root">
        <ellipse cx="170" cy="146" rx="152" ry="9" fill="#2a1c10" opacity=".13"/>
        <g class="kb-deck">
          <rect x="14" y="6" width="312" height="132" rx="12" fill="${edge}"/>
          <rect x="14" y="2" width="312" height="132" rx="12" fill="url(#bodyG)" stroke="${dark(kb, 0.3)}" stroke-width="1.4"/>
          <rect x="22" y="10" width="296" height="116" rx="8" fill="${dark(kb, 0.12)}" opacity=".55"/>
          ${keys}
          <circle cx="26" cy="126" r="1.6" fill="${dark(kb, 0.35)}" opacity=".6"/>
          <circle cx="314" cy="126" r="1.6" fill="${dark(kb, 0.35)}" opacity=".6"/>
        </g>
        <rect class="kb-sweep" x="-90" y="4" width="90" height="130" fill="url(#sweepG)" opacity=".22"/>
      </g>
    </svg>`;

    const boneSvg = `<svg class="bone-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">
      <defs><linearGradient id="boneG" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fffdf6"/><stop offset="1" stop-color="#e6d8bd"/></linearGradient></defs>
      <ellipse cx="60" cy="110" rx="34" ry="6" fill="#2a1c10" opacity=".14"/>
      <g class="bone" transform="rotate(-16 60 62)">
        <g fill="url(#boneG)" stroke="#cbb894" stroke-width="2" stroke-linejoin="round">
          <rect x="32" y="52" width="56" height="18" rx="9"/>
          <circle cx="32" cy="50" r="12"/><circle cx="32" cy="72" r="12"/>
          <circle cx="88" cy="50" r="12"/><circle cx="88" cy="72" r="12"/>
        </g>
        <path d="M44,54 Q58,50 74,54" fill="none" stroke="#fff" stroke-width="3" opacity=".65" stroke-linecap="round"/>
        <circle cx="60" cy="61" r="2.6" fill="#e3d3b2"/>
      </g>
    </svg>`;

    return (desk.showKeyboard !== false ? keyboard : '') + (desk.showBone !== false ? boneSvg : '');
  }

  window.KeyDogArt = { renderDog, renderDesk, BREEDS, color: { normColor, flatColor, gradientDef, keyClassOf } };
})();
