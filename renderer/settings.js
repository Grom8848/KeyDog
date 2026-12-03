'use strict';
// KeyDog 设置页 —— v1.6.0 信息架构重排
// 约定：所有控件用「完整路径」绑定（dog.* / desk.* / sound.* / reminders.* / system.*），
// 这样控件挂在哪个页面都不影响读写，也不会再出现 desk.desk.* 那种错层 bug。
(function () {
  const spec = window.keydog.spec || {};
  const { BREEDS, ACTIONS, PERSONALITIES, DESK_THEMES, DEFAULT_SETTINGS, KEYBOARD_SOUNDS } = spec;
  const clone = (v) => JSON.parse(JSON.stringify(v));

  let S = window.keydog.getSettings();
  let draft = clone(S);
  let activeDogId = draft.activeDog || (draft.dogs[0] && draft.dogs[0].id);
  let currentPage = 'appearance';
  let committed = clone(draft);
  const undoStack = [];
  const MAX_HISTORY = 50;
  // 折叠卡片的展开状态：每次 commit 都会重建 DOM，不记住的话一改颜色就自动收起
  const foldState = {};

  const main = document.getElementById('main');
  const nav = document.getElementById('nav');
  const sideFoot = document.getElementById('sideFoot');

  const breedOf = (d) => BREEDS[d && d.breed] || BREEDS.shiba;
  const persOf = (d) => PERSONALITIES[d && d.personality] || PERSONALITIES.gentle;
  const themeOf = (s) => DESK_THEMES[s && s.theme] || DESK_THEMES.paw;
  function curDog() { return draft.dogs.find(d => d.id === activeDogId) || draft.dogs[0] || null; }
  function dogName(d) { return (d && d.name) || breedOf(d).name; }
  // 与 renderer/dog.js 的 hasCustomLook 保持同一套判据：改过颜色就只能走 SVG
  function hasCustomLook(d) {
    if (!d) return false;
    if (d.coatColor) return true;
    if (Number(d.coat || 0) !== 0) return true;
    if (Number(d.belly == null ? 1 : d.belly) !== 1) return true;
    if (d.blush === false) return true;
    const eye = d.eye, collar = d.collar;
    if (eye && (typeof eye === 'object' || String(eye).toLowerCase() !== '#3a2a1a')) return true;
    if (collar && (typeof collar === 'object' || String(collar).toLowerCase() !== '#d94f4f')) return true;
    const pc = d.partColors || {};
    return Object.keys(pc).some(k => pc[k] != null);
  }
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  // ---------- 路径绑定 ----------
  function getPath(obj, path) {
    return String(path || '').split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }
  function setPath(obj, path, val) {
    const ks = String(path || '').split('.');
    let o = obj;
    for (let i = 0; i < ks.length - 1; i++) {
      if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {};
      o = o[ks[i]];
    }
    o[ks[ks.length - 1]] = val;
  }
  // 'dog.xxx' 指向当前这只狗，其余指向整份配置（desk.keyColors.base 才是完整路径）
  function target(path) {
    const p = String(path || '');
    if (p === 'dog' || p.startsWith('dog.')) {
      const d = curDog();
      return d ? { obj: d, key: p.slice(4) } : null;
    }
    return { obj: draft, key: p };
  }
  function read(path) { const t = target(path); return t ? getPath(t.obj, t.key) : undefined; }
  function write(path, val) { const t = target(path); if (t) setPath(t.obj, t.key, val); }

  // ---------- 提交 / 撤销 ----------
  // v2.1.0：自己刚提交过就在等回包，这时主进程回推的规范化结果不需要整页重建。
  // 旧实现逐字段比较，主进程只要改动了任何一处（比如保留了更新的统计/位置），
  // 就会触发一次 render()：正在输入的名字输入框会失焦、折叠卡片会闪。
  let selfEditAt = 0;
  function commit() {
    undoStack.push(clone(committed));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    committed = clone(draft);
    selfEditAt = Date.now();
    window.keydog.send('settings-update', draft);
  }
  function undo() {
    if (!undoStack.length) { flash('没有可撤销的改动了'); return; }
    draft = undoStack.pop();
    committed = clone(draft);
    selfEditAt = Date.now();
    window.keydog.send('settings-update', draft);
    render();
  }
  let flashTimer = null;
  function flash(msg) {
    const st = document.getElementById('status');
    if (!st) return;
    st.textContent = msg;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { const x = document.getElementById('status'); if (x) x.textContent = '改动已自动保存'; }, 2000);
  }

  // ---------- 通用控件 ----------
  function swRow(label, path, hint) {
    const on = !!read(path);
    return `<div class="row"><label>${label}</label>
      ${hint ? `<span class="hint grow">${hint}</span>` : '<span class="grow"></span>'}
      <span class="right"><label class="switch"><input type="checkbox" data-bind="${esc(path)}" ${on ? 'checked' : ''}><span class="slider"></span></label></span></div>`;
  }
  function actRow(label, path, hint, btnLabel, btnAttr) {
    const on = !!read(path);
    return `<div class="row"><label>${label}</label>
      ${hint ? `<span class="hint grow">${hint}</span>` : '<span class="grow"></span>'}
      <span class="right">
        <button class="act" ${btnAttr}>${btnLabel}</button>
        <label class="switch"><input type="checkbox" data-bind="${esc(path)}" ${on ? 'checked' : ''}><span class="slider"></span></label>
      </span></div>`;
  }
  const numId = (path) => 'n_' + path.replace(/[^\w]/g, '_');
  const valId = (path) => 'v_' + path.replace(/[^\w]/g, '_');
  function numRow(label, path, hint, attrs) {
    return `<div class="row"><label>${label}</label>
      <input type="number" id="${numId(path)}" data-num="${esc(path)}" value="${read(path)}" ${attrs || ''}>
      ${hint ? `<span class="hint grow">${hint}</span>` : '<span class="grow"></span>'}</div>`;
  }
  function rangeRow(label, path, hint, min, max, step, fmt) {
    const v = read(path);
    return `<div class="row"><label>${label}</label>
      <input type="range" data-range="${esc(path)}" min="${min}" max="${max}" step="${step}" value="${v}">
      <span id="${valId(path)}" class="hint" style="width:46px;text-align:right">${fmt ? fmt(v) : v}</span>
      ${hint ? `<span class="hint grow">${hint}</span>` : ''}</div>`;
  }
  function dogTabs() {
    if (draft.dogs.length < 1) return '';
    return `<div class="dog-tabs">${draft.dogs.map(x => `<button data-dog="${x.id}" class="${x.id === activeDogId ? 'active' : ''}">${esc(dogName(x))}</button>`).join('')}</div>`;
  }
  const noDogHtml = `<div class="card"><h3>还没有狗</h3><p class="hint">去「多狗」页添加一只吧。</p>
    <div class="row"><span class="grow"></span><span class="right"><button class="act primary" data-goto="dogs">去添加</button></span></div></div>`;

  // ---------- 颜色控件：纯色 / 任意角度渐变 ----------
  const CO = (window.KeyDogArt && window.KeyDogArt.color) || { normColor: (s, f) => ({ mode: 'solid', color: s || f }), flatColor: (s, f) => s || f };
  function swatchBg(c) {
    return c.mode === 'gradient' ? `linear-gradient(${c.startAngle}deg, ${c.from}, ${c.to})` : c.color;
  }
  function colorField(label, path, fallback) {
    const spec2 = read(path);
    const c = CO.normColor(spec2, fallback);
    const none = spec2 == null;
    const grad = c.mode === 'gradient';
    return `<div class="row color-row"><label>${label}</label>
      <div class="color-field" data-colorpath="${esc(path)}" data-fallback="${esc(fallback)}">
        <span class="cf-mode ${grad ? '' : 'active'}" data-mode="solid">纯色</span>
        <span class="cf-mode ${grad ? 'active' : ''}" data-mode="gradient">渐变</span>
        <input type="color" class="cf-c1" value="${grad ? c.from : (none ? fallback : c.color)}" title="颜色">
        ${grad ? `<input type="color" class="cf-c2" value="${c.to}" title="结束颜色">
          <span class="cf-angle">起 <input type="number" class="cf-a1" min="-360" max="720" step="5" value="${c.startAngle}"></span>
          <span class="cf-angle">止 <input type="number" class="cf-a2" min="-360" max="720" step="5" value="${c.endAngle}"></span>` : ''}
        <span class="cf-swatch" style="background:${swatchBg(none ? { mode: 'solid', color: fallback } : c)}"></span>
        ${none ? '<span class="hint">跟随默认</span>' : '<button class="act" data-colorreset title="恢复跟随默认">默认</button>'}
      </div></div>`;
  }
  function bindColors() {
    main.querySelectorAll('.color-field').forEach(ctrl => {
      const path = ctrl.dataset.colorpath, fb = ctrl.dataset.fallback || '#e8a33d';
      const updateSwatch = () => {
        const sw = ctrl.querySelector('.cf-swatch');
        const sp = read(path);
        if (sw) sw.style.background = sp == null ? fb : swatchBg(CO.normColor(sp, fb));
      };
      ctrl.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
        const c = CO.normColor(read(path), fb);
        if (b.dataset.mode === 'gradient') {
          write(path, { mode: 'gradient', from: c.mode === 'gradient' ? c.from : c.color,
            to: c.mode === 'gradient' ? c.to : fb,
            startAngle: c.mode === 'gradient' ? c.startAngle : 0,
            endAngle: c.mode === 'gradient' ? c.endAngle : 180 });
        } else {
          write(path, { mode: 'solid', color: c.mode === 'gradient' ? c.from : c.color });
        }
        render(); commit();
      });
      const c1 = ctrl.querySelector('.cf-c1');
      if (c1) c1.onchange = () => {
        const c = CO.normColor(read(path), fb);
        write(path, c.mode === 'gradient' ? { ...c, from: c1.value } : { mode: 'solid', color: c1.value });
        updateSwatch(); commit(); refreshRenderCard();
      };
      const c2 = ctrl.querySelector('.cf-c2');
      if (c2) c2.onchange = () => { write(path, { ...CO.normColor(read(path), fb), to: c2.value }); updateSwatch(); commit(); refreshRenderCard(); };
      const a1 = ctrl.querySelector('.cf-a1');
      if (a1) a1.onchange = () => { write(path, { ...CO.normColor(read(path), fb), startAngle: Number(a1.value) || 0 }); updateSwatch(); commit(); refreshRenderCard(); };
      const a2 = ctrl.querySelector('.cf-a2');
      if (a2) a2.onchange = () => { write(path, { ...CO.normColor(read(path), fb), endAngle: Number(a2.value) || 0 }); updateSwatch(); commit(); refreshRenderCard(); };
      const rst = ctrl.querySelector('[data-colorreset]');
      if (rst) rst.onclick = () => { write(path, null); render(); commit(); };
    });
  }

  // ---------- 渲染后端 ----------
  // auto：改过颜色就用经典 SVG（颜色才生效），否则用骨骼 Live2D。
  // 判据与 renderer/dog.js 完全一致，避免设置页说的和实际渲染的不一样。
  function rendererRow(d) {
    const want = ['auto', 'live2d', 'svg'].includes(d.renderer) ? d.renderer : 'auto';
    const custom = hasCustomLook(d);
    const eff = want === 'live2d' ? 'live2d' : want === 'svg' ? 'svg' : (custom ? 'svg' : 'live2d');
    const effName = eff === 'live2d' ? '骨骼（Live2D）' : '经典（SVG）';
    const opts = [
      ['auto', '自动'],
      ['live2d', '骨骼 Live2D'],
      ['svg', '经典 SVG'],
    ];
    let note;
    if (want === 'auto') {
      note = custom
        ? `你动过颜色，自动切到${effName}——骨骼模型的贴图是烘死的，改了也看不见。把颜色恢复默认就会自动回到骨骼。`
        : `当前用${effName}。一旦你改颜色，会自动切到经典 SVG，颜色才生效。`;
    } else if (want === 'live2d') {
      note = custom
        ? `已锁定${effName}。注意：骨骼模型的颜色烘焙在贴图里，本页的毛色 / 眼睛 / 项圈 / 腮红 / 分区颜色改了在这只狗身上看不到（模型本身还是能正常动）。`
        : `已锁定${effName}，动作最舒展。改颜色不会生效，想改色请选「自动」或「经典 SVG」。`;
    } else {
      note = `已锁定${effName}，所有颜色 / 渐变 / 16 个分区都能生效；动作幅度比骨骼略保守。`;
    }
    return `<div class="row"><label>后端</label><div class="pills grow">${opts.map(([k, n]) =>
      `<span class="pill ${want === k ? 'active' : ''}" data-renderer="${k}">${n}</span>`).join('')}</div></div>
      <p class="hint" id="renderNote">${esc(note)}</p>
      <div class="row"><label>当前生效</label><span class="hint grow" id="renderEff">${esc(effName)}</span></div>`;
  }

  // 改色只会让「自动」在不同后端之间跳，不重画整页（保住输入焦点），只刷新这一张卡
  function refreshRenderCard() {
    const card = document.getElementById('renderCard');
    const d = curDog();
    if (!card || !d) return;
    card.innerHTML = '<h3>渲染方式 <small class="hint">骨骼会呼吸摆尾，经典能改任意颜色</small></h3>' + rendererRow(d);
    bindRenderer();
  }
  function bindRenderer() {
    main.querySelectorAll('[data-renderer]').forEach(b => b.onclick = () => {
      const d = curDog(); if (!d) return;
      const v = b.dataset.renderer;
      if (!['auto', 'live2d', 'svg'].includes(v)) return;
      d.renderer = v; render(); commit();
      flash(v === 'auto' ? '已改为自动：按是否改过颜色选后端'
        : v === 'live2d' ? '已锁定骨骼渲染' : '已锁定经典渲染');
    });
  }

  // ---------- 页面 ----------
  const pages = {
    // ================= 狗狗 =================
    appearance() {
      const d = curDog();
      if (!d) return `<h2>狗狗</h2><div class="sub">挑一只狗，再把它捏成你喜欢的样子。</div>` + noDogHtml;
      const bd = breedOf(d);
      return `<h2>狗狗</h2><div class="sub">挑一只狗，再把它捏成你喜欢的样子。改动即时生效。</div>
      ${dogTabs()}
      <div class="card"><h3>犬种 <small class="hint">${Object.keys(BREEDS).length} 种 · 点一下直接换</small></h3>
        <div class="grid breeds" id="breedGrid">
        ${Object.values(BREEDS).map(b => `
          <div class="breed ${d.breed === b.id ? 'active' : ''}" data-breed="${b.id}" title="${esc(b.desc)}">
            <img src="breed/${b.id}.svg" alt="${esc(b.name)}" draggable="false">
            <span>${esc(b.name)}</span><small>${esc(b.desc)}</small></div>`).join('')}
      </div></div>

      <div class="card" id="renderCard"><h3>渲染方式 <small class="hint">骨骼会呼吸摆尾，经典能改任意颜色</small></h3>
        ${rendererRow(d)}
      </div>

      <div class="card"><h3>颜色与细节 <small class="hint">当前：${esc(bd.name)}</small></h3>
        <div class="row"><label>名字</label><input type="text" id="dogName" data-text="dog.name" value="${esc(d.name || '')}"><span class="grow"></span></div>
        <div class="row"><label>毛色</label><div class="pills grow">${[bd.colors[0], '#f4c98a', '#c9a26b', '#8a5a3b', '#e3b045'].map((c, i) => `<span class="pill ${d.coat === i && !d.coatColor ? 'active' : ''}" data-coat="${i}" style="border-bottom:4px solid ${esc(c)}">${i === 0 ? '本色' : '配色 ' + i}</span>`).join('')}</div></div>
        <div class="row"><label>肚皮/花纹</label><div class="pills grow">${['白色', '奶白', '同毛色'].map((n, i) => `<span class="pill ${d.belly === i ? 'active' : ''}" data-belly="${i}">${n}</span>`).join('')}</div></div>
        <div class="row"><label>📷 照片取色</label>
          <span class="hint grow" id="photoHint">${d.coatColor ? '当前自定义毛色 ' + esc(typeof d.coatColor === 'string' ? d.coatColor : '渐变') : '选一张狗狗照片，自动提取主色'}</span>
          <span class="right"><button class="act" id="pickPhoto">从照片取色…</button></span></div>
        <div class="row" id="paletteRow" style="display:none"><label>取色结果</label><div class="pills grow" id="photoPalette"></div></div>
        ${colorField('自定义毛色', 'dog.coatColor', bd.colors[0])}
        ${colorField('眼睛颜色', 'dog.eye', '#3a2a1a')}
        ${colorField('项圈颜色', 'dog.collar', '#d94f4f')}
        ${swRow('腮红', 'dog.blush', '脸颊上淡淡的两坨粉')}
        ${rangeRow('体型', 'dog.scale', '按犬种比例微调大小', 0.7, 1.4, 0.05, v => (+v).toFixed(2))}
        ${rangeRow('透明度', 'dog.opacity', '', 0.3, 1, 0.05, v => (+v).toFixed(2))}
      </div>

      <details class="card" data-fold="parts" ${foldState.parts ? 'open' : ''}>
        <summary><h3>分区颜色 <small class="hint">16 个部位 · 每个可独立纯色或渐变</small></h3><span class="chev">▶</span></summary>
        <div class="body">
          <p class="hint">渐变角度：0° 向右、90° 向下、180° 向左、270° 向上，起止角可各自填写（含负数）。点「默认」恢复跟随犬种配色。</p>
          <p class="hint" style="color:var(--brand)">改色能否看见，取决于上面的「渲染方式」：骨骼 Live2D 的颜色烘焙在模型贴图里，这些改动不生效；选「自动」并保持颜色为默认值、或选「经典 SVG」时，下面 16 个分区的颜色和渐变都会生效。</p>
          <div class="row"><label>批量</label><span class="hint grow">把 16 个部位一次性恢复成犬种默认色</span>
            <span class="right"><button class="act" id="partsReset">全部跟随默认</button></span></div>
          <div class="group-title">头部</div>
          ${colorField('头骨', 'dog.partColors.head', bd.colors[0])}
          ${colorField('左脸颊', 'dog.partColors.cheekL', bd.colors[0])}
          ${colorField('右脸颊', 'dog.partColors.cheekR', bd.colors[0])}
          ${colorField('左耳', 'dog.partColors.earL', bd.colors[0])}
          ${colorField('右耳', 'dog.partColors.earR', bd.colors[0])}
          ${colorField('鼻子', 'dog.partColors.nose', '#2f2622')}
          ${colorField('嘴巴 / 吻部', 'dog.partColors.muzzle', '#f8ecda')}
          <div class="group-title">躯干与尾巴</div>
          ${colorField('身体', 'dog.partColors.body', bd.colors[0])}
          ${colorField('胸腹', 'dog.partColors.chest', '#f8ecda')}
          ${colorField('左后腿', 'dog.partColors.hipL', bd.colors[0])}
          ${colorField('右后腿', 'dog.partColors.hipR', bd.colors[0])}
          ${colorField('尾巴', 'dog.partColors.tail', bd.colors[0])}
          <div class="group-title">前肢</div>
          ${colorField('左手臂', 'dog.partColors.armL', bd.colors[1] || bd.colors[0])}
          ${colorField('右手臂', 'dog.partColors.armR', bd.colors[1] || bd.colors[0])}
          ${colorField('左手手掌', 'dog.partColors.pawL', bd.colors[0])}
          ${colorField('右手手掌', 'dog.partColors.pawR', bd.colors[0])}
        </div>
      </details>

      <div class="card"><h3>恢复默认</h3>
        <div class="row"><label>外观</label><span class="hint grow">毛色、配色、眼睛、项圈、体型、透明度回到默认；犬种和名字保留</span>
          <span class="right"><button class="act" id="resetAppearance">恢复默认外观</button></span></div>
      </div>`;
    },

    // ================= 键盘 =================
    desk() {
      const s = draft.desk, t = themeOf(s);
      return `<h2>键盘</h2><div class="sub">狗爪子下面的小键盘、桌上的小玩具，以及鼠标交互。</div>
      <div class="card"><h3>成套桌面</h3>
        <div class="pills" id="themePills">
          ${Object.values(DESK_THEMES).map(x => `<span class="pill ${s.theme === x.id ? 'active' : ''}" data-theme="${x.id}">${x.name}</span>`).join('')}
        </div>
        <p class="hint" style="margin-top:8px">换主题会把「键盘底色」重置成新主题色，数字/字母/功能键的自定义色保留。</p>
      </div>
      <div class="card"><h3>键盘配色</h3>
        ${colorField('键盘底色', 'desk.keyColors.base', t.keyboard)}
        <div class="group-title">键帽分区（默认跟随底色）</div>
        ${colorField('数字键', 'desk.keyColors.number', t.keyboard)}
        ${colorField('字母键', 'desk.keyColors.letter', t.keyboard)}
        ${colorField('功能键', 'desk.keyColors.function', t.keyboard)}
        <div class="row"><label>批量</label><span class="hint grow">底色与三类键帽全部跟随当前主题</span>
          <span class="right"><button class="act" id="kbColorAuto">全部跟随主题</button></span></div>
        <p class="hint">按键时的高亮色会自动跟随对应键帽色，不用单独设。</p>
      </div>
      <div class="card"><h3>桌面摆件与鼠标</h3>
        ${swRow('显示小键盘', 'desk.showKeyboard', '关掉后狗就趴在桌面空白处')}
        ${swRow('键帽显示字母', 'desk.showKeyLabels', '关掉后键盘是一块没有字的白板；打开后每个键都印上字符')}
        ${swRow('显示骨头玩具', 'desk.showBone', '右下角那根会晃的骨头')}
        ${swRow('眼睛跟着鼠标', 'desk.mouseViaDogView', '默认狗头朝鼠标方向转；打开后改成镜像视角（像真狗隔着桌面看你）')}
        ${swRow('鼠标穿透', 'desk.clickThrough', '直播/录屏用：狗不挡鼠标，托盘菜单可关掉')}
      </div>`;
    },

    // ================= 声音 =================
    voice() {
      const s = draft.sound;
      return `<h2>声音</h2><div class="sub">所有声音都实时合成，不含任何音频文件，也不联网。</div>
      <div class="card"><h3>总开关</h3>
        ${swRow('开启声音', 'sound.enabled', '关掉后除了「试听」以外都不会出声')}
        ${rangeRow('音量', 'sound.volume', '', 0, 1, 0.05, v => Math.round(v * 100) + '%')}
      </div>
      <div class="card"><h3>键盘音效</h3>
        <div class="row"><label>轴体</label><div class="pills grow" id="kbSoundPills">
          ${Object.values(KEYBOARD_SOUNDS).map(k => `<span class="pill ${s.keyboard === k.id ? 'active' : ''}" data-kbsound="${k.id}">${k.name}</span>`).join('')}
        </div><span class="right"><button class="act" data-sdemo="key">试听</button></span></div>
        <p class="hint">选「关闭」后打字不再有键音。</p>
      </div>
      <div class="card"><h3>狗狗与互动音</h3>
        ${swRow('摸头呼噜声', 'sound.purr', '摸头时胸腔里的低滚音（狗不是猫，是低频滚动 + 轻喘）')}
        ${swRow('狗叫（汪）', 'sound.bark', '被点、被逗、提醒时叫一声；小型犬连珠、猎犬拖长腔、大狗低沉')}
        ${swRow('动作音效', 'sound.voice', '奔跑脚步 / 嗅闻 / 抓痒 / 甩毛 / 打哈欠 / 口水……每个动作的声音都不一样')}
        ${swRow('肉垫与小玩具音效', 'sound.paw', '爪垫噗 / 泡泡啵 / 音乐盒叮')}
        ${swRow('提醒提示音', 'sound.reminder', '番茄钟、久坐、催睡时的「叮」，关掉只看气泡')}
        <div class="row"><label>试听</label><span class="grow"></span>
          <span class="right">
            <button class="act" data-sdemo="bark">汪</button>
            <button class="act" data-sdemo="growl">低吼</button>
            <button class="act" data-sdemo="whine">呜咽</button>
            <button class="act" data-sdemo="pant">喘气</button>
            <button class="act" data-sdemo="sniff">嗅闻</button>
            <button class="act" data-sdemo="yawn">哈欠</button>
          </span></div>
        <div class="row"><label>试听</label><span class="grow"></span>
          <span class="right">
            <button class="act" data-sdemo="purr">呼噜</button>
            <button class="act" data-sdemo="paw">噗</button>
            <button class="act" data-sdemo="bubble">啵</button>
            <button class="act" data-sdemo="chime">叮</button>
            <button class="act" data-sdemo="act-run">跑</button>
            <button class="act" data-sdemo="act-lick">舔</button>
          </span></div>
        <p class="hint">试听不受总开关影响，但狗平时出声需要打开总开关。每个动作的声音都是单独合成的，不会「听着都一样」。</p>
      </div>`;
    },

    // ================= 习性 =================
    habit() {
      const d = curDog();
      if (!d) return `<h2>习性</h2><div class="sub">性格决定反应强度。</div>` + noDogHtml;
      const p = persOf(d);
      const bar = (label, v, note) => `<div class="trait"><span>${label}</span>
        <span class="bar"><i style="width:${Math.round((v || 0) * 100)}%"></i></span><span>${note || ''}</span></div>`;
      return `<h2>习性</h2><div class="sub">先选性格，再决定每只狗对什么有反应。改动即时生效。</div>
      ${dogTabs()}
      <div class="card"><h3>性格 <small class="hint">${esc(dogName(d))}</small></h3>
        <div class="pills" id="personalityPills">
          ${Object.values(PERSONALITIES).map(x => `<span class="pill ${d.personality === x.id ? 'active' : ''}" data-personality="${x.id}">${x.name}</span>`).join('')}
        </div>
        <p class="hint" style="margin:8px 0 2px">${esc(p.desc)}</p>
        <div class="trait" style="grid-template-columns:48px 1fr 0"><span>倾向</span><span class="hint">数值越高越明显</span><span></span></div>
        ${bar('亲人', p.pet, Math.round(p.pet * 100) + '%')}
        ${bar('爱叫', p.bark, Math.round(p.bark * 100) + '%')}
        ${bar('嗜睡', p.sleep, Math.round(p.sleep * 100) + '%')}
        ${bar('折腾', p.destroy, Math.round(p.destroy * 100) + '%')}
      </div>
      <div class="card"><h3>反应开关</h3>
        ${actRow('陪你打字', 'dog.reactions.typing', '打字时伸爪子按键盘、身体跟着起伏', '演示', 'data-demo="typing"')}
        ${actRow('盯着鼠标', 'dog.reactions.mouse', '头跟着鼠标转；关掉后它就不被鼠标打扰，更容易打盹', '演示', 'data-demo="mouse"')}
        ${actRow('摸头呼噜', 'dog.reactions.pet', '摸脑袋时眯眼、冒爱心', '演示', 'data-demo="pet"')}
        ${actRow('认得快捷键', 'dog.reactions.shortcut', 'Ctrl+S 喊「保存啦」、删字时嘀咕', '演示', 'data-demo="shortcut"')}
        ${actRow('会睡着', 'dog.reactions.sleep', '长时间不碰键鼠就趴下睡', '演示', 'data-demo="sleep"')}
        ${actRow('自己找事做', 'dog.reactions.idlePlay', '没人理的时候自己跑跳、闻闻、歪头', '演示', 'data-demo="idlePlay"')}
        ${actRow('接收提醒', 'dog.reactions.reminders', '番茄钟/久坐/催睡时来叫你（多狗时可以只让一只叫）', '演示', 'data-demo="reminders"')}
      </div>
      <div class="card"><h3>恢复默认</h3>
        <div class="row"><label>习性</label><span class="hint grow">性格回到「温顺」，反应开关全部打开</span>
          <span class="right"><button class="act" id="resetHabit">恢复默认习性</button></span></div>
      </div>`;
    },

    // ================= 动作 =================
    actions() {
      const d = curDog();
      if (!d) return `<h2>动作</h2><div class="sub">真实犬类的小动作。</div>` + noDogHtml;
      const groups = [
        ['运动', ['run', 'jump', 'chase', 'spin', 'roll', 'dig']],
        ['休息', ['sit', 'lie', 'stretch', 'yawn', 'circle']],
        ['互动', ['beg', 'playBow', 'tilt', 'lick', 'scratch', 'shake', 'sniff', 'nuzzle']]
      ];
      const rate = d.idleRate || 1;
      return `<h2>动作</h2><div class="sub">关掉的动作它不会自己做，但「演示」按钮仍可手动触发。</div>
      ${dogTabs()}
      <div class="card"><h3>活跃度 <small class="hint">${esc(dogName(d))}</small></h3>
        <div class="row"><label>自己找事做</label>
          <div class="pills grow" id="idleRatePills">
            ${[[0.6, '偶尔'], [1, '正常'], [1.6, '很活跃']].map(([v, n]) => `<span class="pill ${Math.abs(rate - v) < 0.01 ? 'active' : ''}" data-idlerate="${v}">${n}</span>`).join('')}
          </div></div>
        <p class="hint">只影响它自己随机做动作的频率，手动演示不受影响。</p>
      </div>
      <div class="card"><h3>动作开关 <small class="hint">19 种</small></h3>
        ${groups.map(([title, ids]) => `<div class="group-title">${title}</div>
          ${ids.map(id => { const a = ACTIONS[id]; if (!a) return ''; return actRow(esc(a.name), 'dog.actions.' + id, esc(a.desc), '演示', `data-actdemo="${id}"`); }).join('')}
        `).join('')}
      </div>
      <div class="card"><h3>恢复默认</h3>
        <div class="row"><label>动作</label><span class="hint grow">19 种动作全部打开，活跃度回到「正常」</span>
          <span class="right"><button class="act" id="resetActions">恢复默认动作</button></span></div>
      </div>`;
    },

    // ================= 提醒 =================
    remind() {
      return `<h2>提醒</h2><div class="sub">三种提醒互不重复：番茄钟算总使用时长，久坐只看不间断打字，催睡到点一次。</div>
      <div class="card"><h3>总开关</h3>
        ${swRow('开启提醒', 'reminders.enabled', '关掉后三种提醒全部暂停，计时清零')}
      </div>
      <div class="card"><h3>提醒项目</h3>
        ${swRow('番茄钟', 'reminders.pomodoroOn', '累计打字满 N 分钟提醒休息一次，中途歇 1 分钟不清零')}
        ${numRow('番茄钟时长', 'reminders.pomodoro', '分钟，到点提醒休息 5 分钟', 'min="1" max="180"')}
        ${swRow('久坐提醒', 'reminders.workOn', '连续不间断打字满 N 分钟提醒起身，中途停 1 分钟以上重新计时')}
        ${numRow('久坐时长', 'reminders.workMinutes', '分钟', 'min="5" max="240"')}
        ${swRow('深夜催睡', 'reminders.nightOn', '到点提醒一次，每天只催一次')}
        ${numRow('催睡时间', 'reminders.nightHour', '点（0 = 不催睡）', 'min="0" max="23"')}
      </div>
      <div class="card"><h3>试一下</h3>
        <div class="row"><label>发送提醒</label><span class="hint grow">直接走真实提醒通道；只让勾了「接收提醒」的狗来叫你</span>
          <span class="right">
            <button class="act" data-remtest="pomodoro">番茄钟</button>
            <button class="act" data-remtest="rest">久坐</button>
            <button class="act" data-remtest="night">催睡</button>
          </span></div>
      </div>`;
    },

    // ================= 多狗 =================
    dogs() {
      return `<h2>多狗</h2><div class="sub">每只狗有独立的外观、性格和动作开关，位置也各自记着。</div>
      <div class="card"><h3>我的狗 <small class="hint">${draft.dogs.length} 只</small></h3>
        ${draft.dogs.map(d => `<div class="row">
          <input type="text" data-dogname="${d.id}" value="${esc(d.name || '')}" style="width:110px" title="改名字">
          <span class="hint grow">${esc(breedOf(d).name)} · ${esc(persOf(d).name)}${d.id === activeDogId ? ' <span class="badge">正在编辑</span>' : ''}</span>
          <span class="right">
            <button class="act" data-setactive="${d.id}" ${d.id === activeDogId ? 'disabled' : ''}>设为当前</button>
            <button class="act" data-locate="${d.id}">找找它</button>
            <button class="act" data-recenter="${d.id}">归位</button>
            <button class="act" data-remove="${d.id}" ${draft.dogs.length <= 1 ? 'disabled title="至少保留一只"' : ''}>移除</button>
          </span></div>`).join('')}
        <p class="hint" style="margin-top:8px">「设为当前」决定「狗狗 / 习性 / 动作」三页正在编辑哪一只。「归位」把它放回右下角（拖丢或换过多显示器时用）。</p>
      </div>
      <div class="card"><h3>添一只新狗</h3>
        <div class="row"><label>名字</label><input type="text" id="newDogName" placeholder="例如：豆包" style="width:130px">
          <select id="newDogBreed">${Object.values(BREEDS).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select>
          <span class="grow"></span>
          <span class="right"><button class="act primary" id="addDog">＋ 添加</button></span></div>
        <p class="hint">加完可以直接在「狗狗」页继续捏外观。</p>
      </div>`;
    },

    // ================= 小结 =================
    stats() {
      const s = draft.stats || {};
      const bond = s.bond || 0;
      const lv = Math.floor(bond / 100) + 1;
      const pct = bond % 100;
      return `<h2>小结</h2><div class="sub">${esc(s.date || '今天')} · 你和狗狗的相处记录</div>
      <div class="stat-grid">
        <div class="stat"><b>${s.keys || 0}</b><span>今日按键</span></div>
        <div class="stat"><b>${s.pets || 0}</b><span>今日摸头</span></div>
        <div class="stat"><b>${s.sleeps || 0}</b><span>今日睡着</span></div>
        <div class="stat"><b>Lv.${lv}</b><span>亲密度 ${bond}</span></div>
      </div>
      <div class="card"><h3>亲密度</h3>
        <div class="trait" style="grid-template-columns:48px 1fr 70px"><span>Lv.${lv}</span>
          <span class="bar"><i style="width:${pct}%"></i></span><span>${pct}/100</span></div>
        <p class="hint" style="margin-top:8px">摸头 +3、被陪伴 +1；每 100 点升一级。按键/摸头/睡着每天零点归零，亲密度和等级是累计的。</p>
      </div>
      <div class="card"><h3>数据</h3>
        <div class="row"><label>清空统计</label><span class="hint grow">今日计数与亲密度一起清零，不可恢复</span>
          <span class="right"><button class="act" id="resetStats">清空统计</button></span></div>
      </div>`;
    },

    // ================= 系统 =================
    system() {
      return `<h2>系统</h2><div class="sub">启动方式、权限与配置位置。</div>
      <div class="card"><h3>启动与权限</h3>
        ${swRow('开机自动启动', 'system.autoLaunch', '在「启动」文件夹里放一个快捷方式')}
        ${swRow('启动时先隐藏桌宠', 'system.startMinimized', '下次启动生效，狗待在托盘里')}
        <div class="row"><label>快捷键</label><span class="hint grow"><b>Ctrl + Alt + K</b> 显示/隐藏桌宠 · <b>Ctrl + Alt + S</b> 打开设置（被别的窗口盖住时用）</span></div>
        <div class="row"><label>管理员权限</label><span class="hint grow" id="elevState">读取中…</span>
          <span class="right"><button class="act" id="elevBtn">以管理员身份重启</button></span></div>
        <p class="hint">只有在「以管理员运行的程序」里才抓得到按键（比如某些游戏）。点按钮会弹 UAC 并重启。</p>
      </div>
      <div class="card"><h3>数据</h3>
        <div class="row"><label>配置位置</label><span class="hint grow">%APPDATA%\\KeyDog\\settings.json</span>
          <span class="right"><button class="act" id="openCfg">打开文件夹</button></span></div>
        <div class="row"><label>隐私</label><span class="hint grow">只在本地统计按键次数，不记录你打了什么，不联网。</span></div>
      </div>
      <div class="card"><h3>关于</h3>
        <div class="row"><label>版本</label><span>KeyDog ${esc(window.keydog.appVersion)} · 独立实现</span></div>
        <div class="row"><label>素材</label><span class="hint">犬类解剖与步态参考自开源项目，画法为本项目独立实现</span></div>
      </div>`;
    },

    // ================= 打赏 =================
    tip() {
      return `<h2>请它吃个罐头</h2><div class="sub">KeyDog 完全免费、不联网、不收集任何数据。如果它陪你还算开心，可以请它吃根狗罐头。</div>
      <div class="card tip-wrap">
        <div class="qr-box"><img src="../assets/tip-qr.png" alt="微信赞赏码"></div>
        <div class="qr-sub">微信扫码，或者截图后从相册「识别图中二维码」</div>
        <div class="tip-thanks"><span>🦴 加根磨牙棒</span><span>🍖 加个鸡腿</span><span>🏠 换个狗窝</span></div>
      </div>`;
    }
  };

  // ---------- 渲染 ----------
  function render() {
    const allBtns = [...nav.querySelectorAll('button'), ...sideFoot.querySelectorAll('button')];
    allBtns.forEach(b => b.classList.toggle('active', b.dataset.page === currentPage));
    main.querySelectorAll('details[data-fold]').forEach(d => { foldState[d.dataset.fold] = d.open; });
    const keepScroll = main.scrollTop;
    main.innerHTML = `<div class="page active">${pages[currentPage]()}</div>
      <div class="footer"><span class="hint" id="status">改动已自动保存</span>
      <button class="act" id="undoPage">↩ 撤销</button><button class="act primary" id="closeBtn">完成</button></div>`;
    main.querySelectorAll('details[data-fold]').forEach(d => {
      const v = foldState[d.dataset.fold];
      if (v !== undefined) d.open = v;
      d.addEventListener('toggle', () => { foldState[d.dataset.fold] = d.open; });
    });
    main.scrollTop = keepScroll;
    bind();
  }

  function bind() {
    bindColors();
    const allBtns = [...nav.querySelectorAll('button'), ...sideFoot.querySelectorAll('button')];
    allBtns.forEach(b => b.onclick = () => { currentPage = b.dataset.page; render(); });
    const closeBtn = document.getElementById('closeBtn');
    if (closeBtn) closeBtn.onclick = () => window.close();
    const undoPage = document.getElementById('undoPage');
    if (undoPage) undoPage.onclick = () => undo();
    main.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { currentPage = b.dataset.goto; render(); });

    // 统一开关
    main.querySelectorAll('input[type=checkbox][data-bind]').forEach(i => i.onchange = () => {
      write(i.dataset.bind, i.checked);
      commit();
    });
    // 数字
    main.querySelectorAll('input[data-num]').forEach(i => i.onchange = () => {
      const path = i.dataset.num;
      let v = Number(i.value);
      if (!Number.isFinite(v)) v = Number(read(path)) || 0;
      const min = Number(i.min), max = Number(i.max);
      if (i.min !== '' && v < min) v = min;
      if (i.max !== '' && v > max) v = max;
      i.value = v;
      write(path, v);
      commit();
    });
    // 文本（失焦或回车才提交，避免每敲一个字就重建页面）
    main.querySelectorAll('input[data-text]').forEach(i => i.onchange = () => {
      write(i.dataset.text, i.value.trim());
      if (currentPage === 'appearance') render();
      commit();
    });
    // 滑杆：拖动只更新数字，松手才提交
    main.querySelectorAll('input[data-range]').forEach(i => {
      const path = i.dataset.range;
      const out = document.getElementById(valId(path));
      const fmt = path === 'dog.opacity' || path === 'dog.scale' ? (v) => (+v).toFixed(2)
        : path === 'sound.volume' ? (v) => Math.round(v * 100) + '%' : (v) => v;
      i.oninput = () => { if (out) out.textContent = fmt(i.value); };
      i.onchange = () => { write(path, Number(i.value)); commit(); };
    });

    // 狗切换
    main.querySelectorAll('[data-dog]').forEach(b => b.onclick = () => {
      activeDogId = b.dataset.dog; draft.activeDog = activeDogId; render(); commit();
    });
    // 犬种
    main.querySelectorAll('[data-breed]').forEach(b => b.onclick = () => {
      const d = curDog(); if (!d) return;
      if (d.breed !== b.dataset.breed) { d.coat = 0; d.coatColor = null; }
      d.breed = b.dataset.breed; render(); commit();
    });
    bindRenderer();
    main.querySelectorAll('[data-coat]').forEach(b => b.onclick = () => { const d = curDog(); if (!d) return; d.coat = +b.dataset.coat; d.coatColor = null; render(); commit(); });
    main.querySelectorAll('[data-belly]').forEach(b => b.onclick = () => { const d = curDog(); if (!d) return; d.belly = +b.dataset.belly; render(); commit(); });
    main.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => {
      draft.desk.theme = b.dataset.theme;
      draft.desk.keyboardColor = null;
      if (draft.desk.keyColors) draft.desk.keyColors.base = null; // 底色跟新主题走，键帽分区色保留
      render(); commit();
      flash('已套用「' + (DESK_THEMES[b.dataset.theme] || {}).name + '」，键盘底色跟随主题');
    });
    main.querySelectorAll('[data-personality]').forEach(b => b.onclick = () => { const d = curDog(); if (!d) return; d.personality = b.dataset.personality; render(); commit(); });
    main.querySelectorAll('[data-idlerate]').forEach(b => b.onclick = () => { const d = curDog(); if (!d) return; d.idleRate = +b.dataset.idlerate; render(); commit(); });
    main.querySelectorAll('[data-kbsound]').forEach(b => b.onclick = () => { draft.sound.keyboard = b.dataset.kbsound; render(); commit(); });

    // 声音试听：在设置窗口本地播放（点击本身就是用户手势，AudioContext 可正常 resume）
    main.querySelectorAll('[data-sdemo]').forEach(b => b.onclick = async () => {
      const which = b.dataset.sdemo;
      const A2 = window.KeyDogAudio;
      const vol = typeof draft.sound.volume === 'number' ? draft.sound.volume : 0.5;
      if (!A2) { window.keydog.send('sound-demo', { which }); return; }
      try {
        const kb = draft.sound.keyboard || 'blue';
        if (which.startsWith('act-')) {
          // 动作音试听：直接调动作合成器，听到的就是狗真做这个动作时的声音
          const d = curDog();
          if (A2.setDog) A2.setDog(d || { breed: 'shiba' });
          await A2.action(which.slice(4), vol);
        }
        else if (which === 'key') await A2.key(kb === 'none' ? 'blue' : kb, vol);
        else if (which === 'purr') await A2.purr(vol, 1.6);
        else if (which === 'bark') { if (A2.setDog) A2.setDog(curDog() || { breed: 'shiba' }); await A2.bark(vol); }
        else if (which === 'growl') await A2.growl(vol, 0.9);
        else if (which === 'whine') await A2.whimper(vol);
        else if (which === 'pant') await A2.pant(vol, 1.4);
        else if (which === 'sniff') await A2.sniff(vol);
        else if (which === 'yawn') await A2.yawn(vol);
        else if (which === 'paw') await A2.paw(vol);
        else if (which === 'bubble') await A2.bubble(vol);
        else if (which === 'chime') await A2.chime(vol);
        flash('试听已播放');
      } catch (e) { flash('试听失败：' + (e && e.message ? e.message : '音频不可用')); }
    });

    // 批量
    const cc = document.getElementById('clearCoat');
    if (cc) cc.onclick = () => { const d = curDog(); if (d) { d.coatColor = null; render(); commit(); } };
    const pr = document.getElementById('partsReset');
    if (pr) pr.onclick = () => { const d = curDog(); if (!d) return; d.partColors = clone(DEFAULT_SETTINGS.dogs[0].partColors); render(); commit(); flash('16 个部位已恢复默认'); };
    const ka = document.getElementById('kbColorAuto');
    if (ka) ka.onclick = () => {
      draft.desk.keyboardColor = null;
      draft.desk.keyColors = clone(DEFAULT_SETTINGS.desk.keyColors);
      render(); commit(); flash('键盘配色已跟随主题');
    };

    // 照片取色
    const pickBtn = document.getElementById('pickPhoto');
    if (pickBtn) pickBtn.onclick = async () => {
      let img = null;
      try { img = await window.keydog.pickImage(); } catch (e) { img = null; }
      if (!img) return;
      const hint = document.getElementById('photoHint');
      hint.textContent = '已读取 ' + img.name + '，正在提取…';
      const image = new Image();
      image.onload = () => {
        const c = document.createElement('canvas');
        const W = 96, H = 96; c.width = W; c.height = H;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) { hint.textContent = '当前环境不支持取色'; return; }
        g.drawImage(image, 0, 0, W, H);
        let data;
        try { data = g.getImageData(0, 0, W, H).data; } catch { hint.textContent = '取色失败，请换一张图片'; return; }
        const buckets = new Map();
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const r = data[i], gg = data[i + 1], b = data[i + 2];
          const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
          if (lum < 30 || lum > 235) continue;
          const key = `${r >> 5}-${gg >> 5}-${b >> 5}`;
          const e = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
          e.r += r; e.g += gg; e.b += b; e.n++; buckets.set(key, e);
        }
        const top = [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, 6)
          .map(e => '#' + [e.r / e.n, e.g / e.n, e.b / e.n].map(x => Math.round(x).toString(16).padStart(2, '0')).join(''));
        if (!top.length) { hint.textContent = '没提取到颜色，请换一张图片'; return; }
        const row = document.getElementById('paletteRow');
        const pal = document.getElementById('photoPalette');
        pal.innerHTML = top.map(c2 => `<span class="pill" data-pickcolor="${c2}" style="border-bottom:4px solid ${c2}">${c2}</span>`).join('');
        row.style.display = 'flex';
        hint.textContent = '点一个颜色应用为毛色';
        pal.querySelectorAll('[data-pickcolor]').forEach(node => node.onclick = () => {
          const d = curDog(); if (!d) return;
          d.coatColor = node.dataset.pickcolor;
          render(); commit();
          flash('已应用毛色 ' + node.dataset.pickcolor);
        });
      };
      image.onerror = () => { hint.textContent = '图片读取失败'; };
      image.src = img.dataURL;
    };

    // 恢复默认
    const resetA = document.getElementById('resetAppearance');
    if (resetA) resetA.onclick = () => {
      const d = curDog(); if (!d) return;
      // v2.1.0 修复：这里以前 Object.assign(整只默认狗)，把性格 / 反应开关 / 动作开关 / 活跃度
      // 一起冲掉了 —— 用户只想「恢复外观」，结果习性全变回温顺。
      const def = clone(DEFAULT_SETTINGS.dogs[0]);
      for (const k of ['coat', 'coatColor', 'belly', 'partColors', 'eye', 'collar', 'blush', 'scale', 'opacity']) {
        if (k === 'coatColor') d.coatColor = null;
        else d[k] = clone(def[k]);
      }
      render(); commit(); flash('外观已恢复默认（性格和动作保持不变）');
    };
    const resetH = document.getElementById('resetHabit');
    if (resetH) resetH.onclick = () => {
      const d = curDog(); if (!d) return;
      d.personality = DEFAULT_SETTINGS.dogs[0].personality;
      d.reactions = clone(DEFAULT_SETTINGS.dogs[0].reactions);
      render(); commit(); flash('习性已恢复默认');
    };
    const resetAct = document.getElementById('resetActions');
    if (resetAct) resetAct.onclick = () => {
      const d = curDog(); if (!d) return;
      d.actions = clone(DEFAULT_SETTINGS.dogs[0].actions);
      d.idleRate = 1;
      render(); commit(); flash('动作已恢复默认');
    };

    // 演示（真的触发反应，不是只弹台词）
    main.querySelectorAll('[data-demo]').forEach(b => b.onclick = () => {
      const dog = curDog(); if (!dog) return;
      window.keydog.demo(dog.id, b.dataset.demo);
      flash('已让「' + dogName(dog) + '」演示：' + b.dataset.demo);
    });
    main.querySelectorAll('[data-actdemo]').forEach(b => b.onclick = () => {
      const dog = curDog(); if (!dog) return;
      window.keydog.send('dog-action', { id: dog.id, action: b.dataset.actdemo });
    });
    // 提醒试一下
    main.querySelectorAll('[data-remtest]').forEach(b => b.onclick = async () => {
      try {
        const n = await window.keydog.testReminder(b.dataset.remtest);
        flash(n > 0 ? '已发出提醒，' + n + ' 只狗收到' : '没有狗接收提醒（去「习性」页打开「接收提醒」）');
      } catch (e) { flash('发送失败：' + e.message); }
    });

    // 多狗
    const add = document.getElementById('addDog');
    if (add) add.onclick = () => {
      const nameEl = document.getElementById('newDogName');
      const breedEl = document.getElementById('newDogBreed');
      const name = (nameEl && nameEl.value.trim()) || (breedEl ? BREEDS[breedEl.value].name : '新狗狗');
      const id = 'dog-' + Date.now().toString(36) + Math.floor(Math.random() * 1000);
      draft.dogs.push({ ...clone(DEFAULT_SETTINGS.dogs[0]), id, name, breed: breedEl ? breedEl.value : 'shiba', coatColor: null, position: null });
      activeDogId = id; draft.activeDog = id;
      render(); commit(); flash('已添加「' + name + '」');
    };
    main.querySelectorAll('[data-dogname]').forEach(i => i.onchange = () => {
      const d = draft.dogs.find(x => x.id === i.dataset.dogname); if (!d) return;
      d.name = i.value.trim() || d.name;
      render(); commit();
    });
    main.querySelectorAll('[data-setactive]').forEach(b => b.onclick = () => {
      activeDogId = b.dataset.setactive; draft.activeDog = activeDogId;
      render(); commit();
    });
    main.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => {
      if (draft.dogs.length <= 1) { flash('至少保留一只狗'); return; }
      const id = b.dataset.remove;
      const dog = draft.dogs.find(d => d.id === id);
      if (!window.confirm('移除「' + dogName(dog) + '」？它的外观和习性设置会一起删除。')) return;
      draft.dogs = draft.dogs.filter(d => d.id !== id);
      if (activeDogId === id) activeDogId = draft.dogs[0] && draft.dogs[0].id;
      draft.activeDog = activeDogId;
      window.keydog.removeDog(id);
      render(); commit();
    });
    main.querySelectorAll('[data-locate]').forEach(b => b.onclick = () => window.keydog.locate(b.dataset.locate));
    main.querySelectorAll('[data-recenter]').forEach(b => b.onclick = () => { window.keydog.recenter(b.dataset.recenter); flash('已把它放回右下角'); });

    // 系统页：权限 / 数据
    const elevState = document.getElementById('elevState');
    if (elevState) {
      window.keydog.elevatedState().then(st => {
        if (!elevState) return;
        elevState.textContent = st.elevated
          ? '当前已以管理员身份运行（可以捕获管理员程序里的按键）'
          : '当前是普通权限；只有管理员程序里的按键抓不到，其它都正常';
        const btn = document.getElementById('elevBtn');
        if (btn) {
          btn.disabled = !!st.elevated;
          btn.textContent = st.elevated ? '已是管理员' : '以管理员身份重启';
        }
      }).catch(() => { if (elevState) elevState.textContent = '无法读取权限状态'; });
      const elevBtn = document.getElementById('elevBtn');
      if (elevBtn) elevBtn.onclick = () => window.keydog.elevateNow();
    }
    const openCfg = document.getElementById('openCfg');
    if (openCfg) openCfg.onclick = () => window.keydog.openConfigDir();
    const resetStats = document.getElementById('resetStats');
    if (resetStats) resetStats.onclick = () => {
      if (!window.confirm('清空今日统计和亲密度？这个操作不可恢复。')) return;
      window.keydog.resetStats();
      flash('统计已清空');
    };
  }

  // ---------- 外部同步 ----------
  window.keydog.on('settings-init', (s) => {
    S = clone(s); draft = clone(s); committed = clone(s); undoStack.length = 0;
    activeDogId = draft.activeDog || (draft.dogs[0] && draft.dogs[0].id);
    render();
  });
  let pendingExternal = null, pendingExternalTimer = null, statsRenderAt = 0;
  window.keydog.on('settings-changed', (s) => {
    // 自己刚提交的回包：只同步「主进程独占」的字段，不重建页面
    if (Date.now() - selfEditAt < 1000) {
      S = clone(s);
      draft.stats = clone(s.stats || draft.stats);
      committed.stats = clone(draft.stats);
      // 但这 1 秒里也可能有「外部改动」（托盘开关置顶、换狗顺序、归位后的位置）。
      // 旧实现直接 return，这些改动就被永久吞掉了，设置页显示的仍是旧状态。
      // 先记下来，等去抖窗口过去再补一次同步。
      pendingExternal = s;
      clearTimeout(pendingExternalTimer);
      pendingExternalTimer = setTimeout(() => {
        const p = pendingExternal; pendingExternal = null;
        if (!p || Date.now() - selfEditAt < 1000) return;   // 期间又编辑过，留给下一轮
        if (JSON.stringify(p) === JSON.stringify(draft)) return;
        S = clone(p); draft = clone(p); committed = clone(p);
        if (!draft.dogs.some(d => d.id === activeDogId)) activeDogId = draft.activeDog || (draft.dogs[0] && draft.dogs[0].id);
        render();
      }, 1050);
      return;
    }
    // 自己提交后主进程会把规范化结果回推一份，内容一致时不要整页重建
    if (JSON.stringify(s) === JSON.stringify(draft)) { S = clone(s); committed = clone(s); return; }
    S = clone(s); draft = clone(s); committed = clone(s);
    if (!draft.dogs.some(d => d.id === activeDogId)) activeDogId = draft.activeDog || (draft.dogs[0] && draft.dogs[0].id);
    render();
  });
  window.keydog.on('settings-tab', (tab) => { if (pages[tab] || tab === 'tip') { currentPage = tab; render(); } });
  window.keydog.on('stats-changed', (stats) => {
    draft.stats = stats; committed.stats = clone(stats);
    // 打字时 stats 每 700ms 推一次，整页重建会把「小结」页的滚动和阅读打断；
    // 数字晚 1.5 秒更新没人看得出，节流一下。
    if (currentPage === 'stats' && Date.now() - statsRenderAt > 1500) {
      statsRenderAt = Date.now();
      render();
    }
  });
})();
