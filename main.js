'use strict';
const { app, BrowserWindow, ipcMain, Menu, Tray, screen, nativeImage, dialog, shell, globalShortcut, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');

// 桌宠需要随时发声，放开自动播放限制
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const SPEC = require('./shared/spec.js');
const { DEFAULT_SETTINGS, BREEDS, ACTIONS, PERSONALITIES } = SPEC;

const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const ICON = path.join(__dirname, 'assets', 'tray.png');

let settingsNeedsSave = false;   // loadSettings() 检测到结构迁移时置位
let settings = loadSettings();
// v2.3.0：配置结构升级（schemaVersion）原来只改内存、不写盘。后果是每次启动都要
// 重新跑一遍迁移，排查问题时看到磁盘上的 version 还是旧值，会误判「迁移没生效」。
// 这里在迁移发生的那一次立刻落盘，让磁盘状态和实际生效状态保持一致。
if (settingsNeedsSave) { saveSettings(); settingsNeedsSave = false; }
const dogWins = new Map();   // dogId -> BrowserWindow
let settingsWin = null;
let tray = null;
let uiohook = null;
let mouseTimer = null;
let petsVisible = true;
let inputChild = null;      // Rust 原生键鼠监听子进程
let inputRestarting = false; // 正在主动重启输入子进程（此时退出不算故障，不降级）
let lastHookEventAt = 0;     // 最后一次真的收到钩子事件的时间
let appQuitting = false;

// ---------- 配置 ----------
function clone(v) { return JSON.parse(JSON.stringify(v)); }

function loadSettings() {
  const file = SETTINGS_FILE();
  // 判断这次读取有没有真的改动过配置结构，改过就在主流程里落一次盘。
  // （只有主文件需要判断；从 .bak 恢复的场景下面会直接重写主文件）
  const read = (f, trackMigration) => {
    const rawTxt = fs.readFileSync(f, 'utf-8');
    const raw = JSON.parse(rawTxt);
    const rawVersion = Number(raw.version) || 1;
    const s = normalizeSettings(mergeDefaults(raw, DEFAULT_SETTINGS));
    if (trackMigration) {
      // v2.3.0：schemaVersion 升级（键帽字母迁移）
      if (s.version > rawVersion) settingsNeedsSave = true;
      // v2.4.0：自动更新模块下线，磁盘上可能还留着没人读的 update 段。
      // 光在 normalizeSettings 里 delete 只是清了内存，不触发写盘的话
      // settings.json 里会一直挂着它，下次读到又删一遍。
      if ('update' in raw) settingsNeedsSave = true;
    }
    return s;
  };
  try { return read(file, true); } catch (e) {
    // 主配置坏了就退回上一次的备份，别让用户一夜之间回到默认狗
    try {
      const bak = file + '.bak';
      if (fs.existsSync(bak)) {
        const s = read(bak, false);
        console.warn('[KeyDog] settings.json 读取失败，已从备份恢复:', e.message);
        // 立刻把备份写回主文件：否则每次启动都要走一遍异常路径；
        // 更糟的是下一次 saveSettings 会拿当前内存态覆盖成新的 .bak，
        // 那份「干净的上一版」就再也找不回来了。
        try { fs.copyFileSync(bak, file); } catch { }
        return s;
      }
    } catch { }
    return clone(DEFAULT_SETTINGS);
  }
}
function mergeDefaults(raw, def) {
  const out = clone(def);
  for (const k of Object.keys(raw || {})) {
    if (raw[k] && typeof raw[k] === 'object' && !Array.isArray(raw[k]) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = mergeDefaults(raw[k], out[k]);
    } else out[k] = raw[k];
  }
  return out;
}
// v1.5.1 修复：旧版设置页把键盘颜色写到了 desk.desk.keyColors.*（多一层 desk），
// 这些值在真实路径上永远是 null。这里把残留的嵌套层抬回 desk.keyColors，避免用户白设一遍。
function migrateDeskNesting(desk) {
  if (!desk || typeof desk !== 'object') return desk;
  let guard = 0;
  while (desk.desk && typeof desk.desk === 'object' && guard++ < 8) {
    const inner = desk.desk;
    if (inner.keyColors && typeof inner.keyColors === 'object') {
      desk.keyColors = desk.keyColors || {};
      for (const k of Object.keys(inner.keyColors)) {
        if (desk.keyColors[k] == null && inner.keyColors[k] != null) desk.keyColors[k] = inner.keyColors[k];
      }
    }
    if (desk.keyboardColor == null && inner.keyboardColor != null) desk.keyboardColor = inner.keyboardColor;
    if (inner.theme && !desk.theme) desk.theme = inner.theme;
    const rest = inner.desk && typeof inner.desk === 'object' ? inner.desk : null;
    if (rest) desk.desk = rest; else delete desk.desk;
  }
  return desk;
}
// 防止坏配置（空狗列表、非法犬种/性格）让渲染进程抛错
function normalizeSettings(s) {
  if (!Array.isArray(s.dogs) || !s.dogs.length) {
    s.dogs = clone(DEFAULT_SETTINGS.dogs);
    s.activeDog = 'dog-1';
  }
  const seen = new Set();
  s.dogs = s.dogs.filter(d => d && typeof d === 'object').map((d, i) => {
    if (!d.id || seen.has(d.id)) d.id = 'dog-' + (Date.now() + i);
    seen.add(d.id);
    if (!BREEDS[d.breed]) d.breed = 'shiba';
    if (!PERSONALITIES[d.personality]) d.personality = 'gentle';
    d.reactions = Object.assign({}, DEFAULT_SETTINGS.dogs[0].reactions, d.reactions || {});
    // v2.3.0：按当前动作表重建，顺带清掉已下线动作（chase / roll）残留的开关。
    // 之前用 Object.assign 合并，被删掉的动作键会一直留在配置里。
    // 注意先把旧的取出来，否则清空后再读永远是空对象，用户关掉的动作会全部被重置成开启。
    const prevActions = d.actions || {};
    d.actions = {};
    for (const k of Object.keys(ACTIONS)) d.actions[k] = prevActions[k] !== false;
    d.partColors = Object.assign({}, DEFAULT_SETTINGS.dogs[0].partColors, d.partColors || {});
    if (typeof d.scale !== 'number') d.scale = 1;
    if (typeof d.opacity !== 'number') d.opacity = 1;
    if (typeof d.idleRate !== 'number') d.idleRate = 1;
    if (typeof d.coat !== 'number') d.coat = 0;
    if (!['auto', 'svg', 'live2d'].includes(d.renderer)) d.renderer = 'auto';
    if (typeof d.belly !== 'number') d.belly = 1;
    if (!d.eye) d.eye = '#3a2a1a';
    if (!d.collar) d.collar = '#d94f4f';
    // 旧配置里有个从未被读取过的 dogs[].sound（每狗静音），属于死字段，这里清掉
    delete d.sound;
    return d;
  });
  if (!s.dogs.some(d => d.id === s.activeDog)) s.activeDog = s.dogs[0].id;
  if (!s.desk) s.desk = clone(DEFAULT_SETTINGS.desk);
  s.desk = migrateDeskNesting(s.desk);
  if (!SPEC.DESK_THEMES[s.desk.theme]) s.desk.theme = 'paw';
  s.desk.keyColors = Object.assign({}, DEFAULT_SETTINGS.desk.keyColors, s.desk.keyColors || {});
  // v2.3.0 迁移：键帽字母曾被默认关掉，老配置里存着一个 false。
  // 只做过「跟随默认」的配置会在升级后被纠正成 true；用户主动关掉过的
  // （配置版本已是 2）保持 false，不会被反复覆盖。
  const schemaVersion = Number(s.version) || 1;
  if (typeof s.desk.showKeyLabels !== 'boolean') s.desk.showKeyLabels = true;
  else if (schemaVersion < 2 && s.desk.showKeyLabels === false) s.desk.showKeyLabels = true;
  s.version = Math.max(schemaVersion, 2);
  // v2.1.0：置顶状态以前只存在于窗口对象里，重启就丢；现在跟着配置走
  if (typeof s.desk.alwaysOnTop !== 'boolean') s.desk.alwaysOnTop = true;
  if (!s.sound) s.sound = clone(DEFAULT_SETTINGS.sound);
  s.sound = Object.assign({}, DEFAULT_SETTINGS.sound, s.sound);
  if (!s.reminders) s.reminders = clone(DEFAULT_SETTINGS.reminders);
  s.reminders = Object.assign({}, DEFAULT_SETTINGS.reminders, s.reminders);
  s.stats = Object.assign({ keys: 0, pets: 0, sleeps: 0, bond: 0, date: '' }, s.stats || {});
  // v2.4.0：自动更新模块已下线。用「显式 delete」而不是「靠 mergeDefaults 不合并」——
  // mergeDefaults 是遍历 raw 的键，用户配置里存的 update 会被原样带过来，
  // 不清掉的话 settings.json 里会一直留着一个没人读的字段。
  delete s.update;
  return s;
}
function saveSettings() {
  // v2.1.0：原子写入 + 保留上一份。原来直接 writeFileSync 覆盖，
  // 断电/崩溃正好卡在写一半时就把整份配置（外观、多狗、亲密度）写成空文件。
  const file = SETTINGS_FILE();
  const tmp = file + '.tmp';
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
    if (fs.existsSync(file)) {
      try { fs.copyFileSync(file, file + '.bak'); } catch { /* 备份失败不影响主流程 */ }
    }
    fs.renameSync(tmp, file);
  } catch (e) {
    console.warn('保存设置失败', e.message);
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { }
  }
}
function broadcast(channel, payload, force) {
  if (!petsVisible && !force) return;   // 隐藏时渲染层已经停了循环，再发只会白跑一次 IPC
  for (const win of dogWins.values()) {
    if (win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) continue;
    if (!force && !win.isVisible()) continue;
    try { win.webContents.send(channel, payload); } catch (e) { /* 窗口正在销毁，忽略这次广播 */ }
  }
}
function pushSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings-changed', settings);
}

// ---------- 窗口 ----------
function clampPosition(x, y, w, h) {
  // 用窗口中心点所在的那块屏幕，多屏也不会把狗拽回主屏
  const display = screen.getDisplayMatching({ x: Math.round(x), y: Math.round(y), width: w, height: h });
  const wa = display.workArea;
  return [Math.min(Math.max(Math.round(x), wa.x), wa.x + wa.width - w),
          Math.min(Math.max(Math.round(y), wa.y), wa.y + wa.height - h)];
}
function dogSize(dog) {
  const base = Number(process.env.KEYDOG_SIZE) || 300;
  const breedScale = (BREEDS[dog.breed] || {}).size || 1;
  const s = Math.round(base * breedScale * (dog.scale || 1));
  // 上部狗 + 下部桌面键盘
  return { w: s, h: Math.round(s * 1.16) };
}
function defaultPosition(w, h, index) {
  const wa = screen.getPrimaryDisplay().workArea;
  const offset = (index || 0) * 46;
  return { x: wa.x + wa.width - w - 40 - offset, y: wa.y + wa.height - h - 40 - offset };
}
function createDogWindow(dog) {
  const { w, h } = dogSize(dog);
  const index = Math.max(0, settings.dogs.findIndex(d => d.id === dog.id));
  const pos = dog.position || defaultPosition(w, h, index);
  const [x, y] = clampPosition(pos.x, pos.y, w, h);
  const win = new BrowserWindow({
    x, y, width: w, height: h,
    transparent: true, frame: false, resizable: false, hasShadow: false,
    alwaysOnTop: settings.desk.alwaysOnTop !== false, skipTaskbar: true,
    // 不抢焦点：点狗不会把你正在打字的窗口切走
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      // 桌宠要在没有点击焦点的透明窗口里随时发声；仅靠命令行开关在部分环境不生效
      autoplayPolicy: 'no-user-gesture-required'
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'dog.html'));
  win.webContents.once('did-finish-load', () => {
    win.webContents.send('dog-init', { dog, settings });
    win.webContents.send('pets-visibility', petsVisible);
  });
  win.webContents.on('context-menu', () => showDogMenu(win, dog));
  let timer = null;
  win.on('move', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // 窗口可能在 400ms 内被销毁（换犬种/删狗的重建），此时 getPosition 会抛
      if (win.isDestroyed()) return;
      const d = settings.dogs.find(x => x.id === dog.id);
      if (d) { const [px, py] = win.getPosition(); d.position = { x: px, y: py }; saveSettings(); }
    }, 400);
  });
  win.on('closed', () => clearTimeout(timer));
  dogWins.set(dog.id, win);
  applyClickThrough(dog.id);
  if (!petsVisible) win.hide();
  return win;
}
// 托盘附近：优先读取托盘真实矩形，推断任务栏在屏幕哪条边；
// 旧实现硬编码「主屏 workArea 右下角」，多屏 / 任务栏在侧边 / 自动隐藏时会跑错位置。
function taskbarEdge(display) {
  // 用「屏幕物理范围 - 工作区」的差值判断任务栏贴在哪条边（读不到托盘矩形时兜底）
  if (!display) return 'bottom';
  const b = display.bounds, wa = display.workArea;
  if (wa.y > b.y + 2) return 'top';
  if (wa.x > b.x + 2) return 'left';
  if (wa.x + wa.width < b.x + b.width - 2) return 'right';
  return 'bottom';
}
function trayNearPosition(win, w, h) {
  let bounds = null;
  try { if (tray && !tray.isDestroyed()) bounds = tray.getBounds(); } catch (e) { bounds = null; }
  const real = bounds && bounds.width > 0 && bounds.height > 0 ? bounds : null;
  const [wx, wy] = win.getPosition();
  const display = (real ? screen.getDisplayMatching(real) : null)
    || screen.getDisplayMatching({ x: wx, y: wy, width: w, height: h })
    || screen.getPrimaryDisplay();
  const wa = display.workArea;
  // 任务栏可能在主屏，但托盘在副屏：优先按托盘所在屏判断
  const edge = real
    ? (real.y + real.height <= wa.y + 6 ? 'top'
      : real.y >= wa.y + wa.height - 6 ? 'bottom'
      : real.x + real.width <= wa.x + 6 ? 'left'
      : real.x >= wa.x + wa.width - 6 ? 'right'
      : taskbarEdge(display))
    : taskbarEdge(display);
  const cx = real ? real.x + real.width / 2 : (edge === 'left' ? wa.x : wa.x + wa.width);
  const cy = real ? real.y + real.height / 2 : (edge === 'top' ? wa.y : wa.y + wa.height);
  let x, y;
  if (edge === 'left' || edge === 'right') {
    // 任务栏在左/右：贴着它的内侧，纵向对齐托盘图标
    x = edge === 'left' ? wa.x + 8 : wa.x + wa.width - w - 8;
    y = cy - h / 2;
  } else {
    // 任务栏在下（最常见）/ 上：横向对齐托盘图标，纵向贴工作区
    x = cx - w / 2;
    y = edge === 'top' ? wa.y + 8 : wa.y + wa.height - h - 8;
  }
  [x, y] = clampPosition(x, y, w, h);
  // 多只狗都来托盘附近时依次错开，避免完全叠在一起
  for (let n = 0; n < 8; n++) {
    const clash = [...dogWins.values()].some(o => o !== win && !o.isDestroyed()
      && Math.abs(o.getPosition()[0] - x) < w * 0.7 && Math.abs(o.getPosition()[1] - y) < h * 0.7);
    if (!clash) break;
    const [mx, my] = clampPosition(x + 44, y - 12, w, h);
    if (mx === x && my === y) break;
    x = mx; y = my;
  }
  return [x, y];
}
// 菜单与探针共用同一条落点逻辑
function moveNearTray(win) {
  if (!win || win.isDestroyed()) return null;
  const { width: w, height: h } = win.getBounds();
  const [nx, ny] = trayNearPosition(win, w, h);
  win.setPosition(nx, ny);
  return { x: nx, y: ny };
}
let currentMenu = null, lastMenuAt = 0;
function showDogMenu(win, dog) {
  const now = Date.now();
  if (now - lastMenuAt < 300) return; // 渲染侧与原生事件可能同时到达，去重
  lastMenuAt = now;
  // v2.1.0：菜单里显示的必须是「点开这一刻」的配置。
  // 旧实现用的是建窗时捕获的 dog 对象，改完设置后右键菜单里的动作勾选、名字全是旧的。
  const live = settings.dogs.find(d => d.id === dog.id) || dog;
  const name = live.name || (BREEDS[live.breed] || {}).name || '狗狗';
  const setDeskFlag = (k, v) => {
    settings.desk[k] = v;
    saveSettings();
    for (const d of settings.dogs) {
      const w = dogWins.get(d.id);
      if (w && !w.isDestroyed()) w.webContents.send('dog-config', { dog: d, settings });
    }
    refreshTray(); pushSettings();
  };
  const scaleBy = (k) => {
    const d = settings.dogs.find(x => x.id === dog.id);
    if (!d) return;
    const next = Math.round(Math.min(1.4, Math.max(0.7, Number(d.scale || 1) * k)) * 100) / 100;
    if (Math.abs(next - d.scale) < 0.001) return;
    d.scale = next;
    saveSettings();
    rebuildDogs();
    pushSettings();
  };
  currentMenu = Menu.buildFromTemplate([
    { label: name, enabled: false },
    { type: 'separator' },
    { label: '养狗设置…', click: () => openSettings() },
    { label: '小结…', click: () => openSettings('stats') },
    { label: '表演动作', submenu: Object.values(ACTIONS).map(a => ({
        label: a.name,
        enabled: (live.actions || {})[a.id] !== false,
        // 菜单可能挂着不关，这期间窗口被换犬种/删狗重建过，
        // 直接 send 会抛 "Object has been destroyed"
        click: () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('action', { action: a.id }); }
      })) },
    { type: 'separator' },
    { label: '置顶显示', type: 'checkbox', checked: settings.desk.alwaysOnTop !== false, click: () => {
        const on = settings.desk.alwaysOnTop === false;
        settings.desk.alwaysOnTop = on;
        for (const w of dogWins.values()) if (!w.isDestroyed()) w.setAlwaysOnTop(on);
        saveSettings(); pushSettings();
    } },
    { label: '鼠标穿透', type: 'checkbox', checked: !!settings.desk.clickThrough, click: () => {
        settings.desk.clickThrough = !settings.desk.clickThrough;
        for (const id of dogWins.keys()) applyClickThrough(id);
        saveSettings(); refreshTray(); pushSettings();
    } },
    { label: '显示小键盘', type: 'checkbox', checked: settings.desk.showKeyboard !== false, click: () => setDeskFlag('showKeyboard', settings.desk.showKeyboard === false) },
    { type: 'separator' },
    { label: '让开一点', click: () => {
        if (win.isDestroyed()) return;
        const [px, py] = win.getPosition();
        const [nx, ny] = clampPosition(px - 80, py, win.getSize()[0], win.getSize()[1]);
        win.setPosition(nx, ny);
      } },
    { label: '回右下角', click: () => {
        if (win.isDestroyed()) return;
        const [px, py] = win.getPosition();
        const [w0, h0] = win.getSize();
        const wa = screen.getDisplayMatching({ x: px, y: py, width: w0, height: h0 }).workArea;
        const nx = wa.x + wa.width - w0 - 40, ny = wa.y + wa.height - h0 - 40;
        win.setPosition(nx, ny);
        // 菜单操作后立刻落盘：只靠 move 事件的 400ms 防抖，用户点完马上退出就会丢
        const d0 = settings.dogs.find(x => x.id === dog.id);
        if (d0) { d0.position = { x: nx, y: ny }; saveSettings(); }
      } },
    { label: '添加到托盘附近', click: () => moveNearTray(win) },
    { label: '大小', submenu: [
        { label: '小一点', click: () => scaleBy(1 / 1.08) },
        { label: '恢复默认大小', click: () => {
            const d = settings.dogs.find(x => x.id === dog.id);
            if (!d) return; d.scale = 1; saveSettings(); rebuildDogs(); pushSettings();
        } },
        { label: '大一点', click: () => scaleBy(1.08) }
      ] },
    { label: '渲染方式', submenu: [
        { label: '自动（改过颜色就用经典）', type: 'radio', checked: (live.renderer || 'auto') === 'auto',
          click: () => setDogRenderer(dog.id, 'auto') },
        { label: '骨骼 Live2D', type: 'radio', checked: live.renderer === 'live2d',
          click: () => setDogRenderer(dog.id, 'live2d') },
        { label: '经典 SVG', type: 'radio', checked: live.renderer === 'svg',
          click: () => setDogRenderer(dog.id, 'svg') }
      ] },
    { type: 'separator' },
    { label: '只留这只', enabled: settings.dogs.length > 1, click: () => {
        for (const d of [...settings.dogs]) if (d.id !== dog.id) removeDog(d.id);
    } },
    { label: '移除这只狗', enabled: settings.dogs.length > 1, click: () => removeDog(dog.id) },
    { label: '退出', click: () => app.quit() }
  ]);
  currentMenu.popup({ window: win });
}
function closeDogMenu() { if (currentMenu) { try { currentMenu.closePopup(); } catch {} currentMenu = null; } }
// 换渲染后端不需要重建窗口：渲染层收到 dog-config 会自己拆/建 canvas
function setDogRenderer(id, mode) {
  const d = settings.dogs.find(x => x.id === id);
  if (!d || d.renderer === mode) return;
  d.renderer = ['auto', 'svg', 'live2d'].includes(mode) ? mode : 'auto';
  saveSettings();
  for (const dog of settings.dogs) {
    const w = dogWins.get(dog.id);
    if (w && !w.isDestroyed()) w.webContents.send('dog-config', { dog, settings });
  }
  pushSettings();
}
function setClickThrough(id, on) {
  const win = dogWins.get(id);
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(on, { forward: true });
}
function applyClickThrough(id) { setClickThrough(id, !!settings.desk.clickThrough); }
function removeDog(id) {
  if (settings.dogs.length <= 1) return; // 至少保留一只
  const win = dogWins.get(id);
  if (win && !win.isDestroyed()) win.destroy();
  dogWins.delete(id);
  settings.dogs = settings.dogs.filter(d => d.id !== id);
  if (settings.activeDog === id) settings.activeDog = settings.dogs[0] ? settings.dogs[0].id : null;
  saveSettings();
  pushSettings();
  refreshTray();
}
function rebuildDogs() {
  // v2.1.0：重建前先把「当前真实位置」写回配置。
  // 拖拽后 400ms 才落盘，如果用户在拖完立刻改体型/换犬种，窗口会跳回上一次保存的位置。
  for (const [id, win] of dogWins) {
    if (win.isDestroyed()) continue;
    const d = settings.dogs.find(x => x.id === id);
    if (d) { const [px, py] = win.getPosition(); d.position = { x: px, y: py }; }
  }
  for (const win of dogWins.values()) if (!win.isDestroyed()) win.destroy();
  dogWins.clear();
  for (const dog of settings.dogs) createDogWindow(dog);
}
function setPetsVisible(v) {
  petsVisible = !!v;
  for (const win of dogWins.values()) {
    if (win.isDestroyed()) continue;
    // 通知渲染进程停/启动画循环：隐藏时彻底停掉 rAF，不再空转吃 CPU
    if (win.webContents && !win.webContents.isDestroyed()) win.webContents.send('pets-visibility', petsVisible);
    if (petsVisible) win.showInactive(); else win.hide();
  }
  refreshTray();
}
function togglePets() { setPetsVisible(!petsVisible); }

// ---------- 设置窗口 ----------
function openSettings(tab) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (tab) settingsWin.webContents.send('settings-tab', tab);
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show(); settingsWin.focus(); return;
  }
  settingsWin = new BrowserWindow({
    width: 940, height: 700, minWidth: 820, minHeight: 560,
    title: '养狗设置 — KeyDog', icon: ICON, backgroundColor: '#fbf8f4',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
      // 设置窗口是普通窗口：最小化/被遮挡时允许 Chromium 降频，省 CPU
      backgroundThrottling: true,
      autoplayPolicy: 'no-user-gesture-required'
    }
  });
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.webContents.once('did-finish-load', () => {
    settingsWin.webContents.send('settings-init', settings);
    if (tab) settingsWin.webContents.send('settings-tab', tab);
  });
  settingsWin.on('closed', () => { settingsWin = null; });
}

// ---------- 托盘 ----------
let lastTraySig = '';
function traySignature() {
  return [
    petsVisible,
    // 菜单里所有 checkbox 都要进签名，否则在设置页/右键菜单改完，
    // 托盘菜单里勾的还是旧值（改了也不会重建，因为签名没变）
    !!settings.desk.clickThrough,
    settings.desk.showKeyboard !== false,
    settings.desk.alwaysOnTop !== false,
    settings.dogs.map(d => d.id + ':' + (d.name || '')).join(',')
  ].join('|');
}
function buildTray() {
  lastTraySig = traySignature();
  if (tray && !tray.isDestroyed()) tray.destroy();
  const img = fs.existsSync(ICON) ? nativeImage.createFromPath(ICON) : nativeImage.createEmpty();
  tray = new Tray(img.isEmpty() ? nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wD+AZ8AAAAASUVORK5CYII=') : img.resize({ width: 16, height: 16 }));
  tray.setToolTip(petsVisible ? 'KeyDog 多犬桌宠' : 'KeyDog 多犬桌宠（已隐藏）');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: petsVisible ? '隐藏桌宠' : '显示桌宠', click: () => togglePets() },
    { type: 'separator' },
    { label: '养狗设置…', click: () => openSettings() },
    { label: '小结…', click: () => openSettings('stats') },
    { type: 'separator' },
    ...settings.dogs.map(d => ({ label: '找找 ' + (d.name || (BREEDS[d.breed] || {}).name || '狗狗'), click: () => {
        const win = dogWins.get(d.id);
        if (win && !win.isDestroyed()) { if (!petsVisible) setPetsVisible(true); win.showInactive(); win.moveTop(); }
    } })),
    { type: 'separator' },
    // v2.1.0：托盘直接给两个最常用的开关。以前开了鼠标穿透只能回设置页关，
    // 而穿透状态下狗身上点不动，用户很容易以为程序卡死了。
    { label: '鼠标穿透', type: 'checkbox', checked: !!settings.desk.clickThrough, click: () => {
        settings.desk.clickThrough = !settings.desk.clickThrough;
        for (const id of dogWins.keys()) applyClickThrough(id);
        saveSettings(); refreshTray(); pushSettings();
    } },
    { label: '显示小键盘', type: 'checkbox', checked: settings.desk.showKeyboard !== false, click: () => {
        settings.desk.showKeyboard = settings.desk.showKeyboard === false;
        saveSettings();
        for (const d of settings.dogs) {
          const w = dogWins.get(d.id);
          if (w && !w.isDestroyed()) w.webContents.send('dog-config', { dog: d, settings });
        }
        refreshTray(); pushSettings();
    } },
    { type: 'separator' },
    { label: '添加一只狗', click: () => openSettings('dogs') },
    { label: '全部回右下角', click: () => {
        for (const [id, win] of dogWins) {
          if (win.isDestroyed()) continue;
          const [w0, h0] = win.getSize();
          const wa = screen.getPrimaryDisplay().workArea;
          win.setPosition(wa.x + wa.width - w0 - 40, wa.y + wa.height - h0 - 40);
        }
    } },
    { label: '删除所有统计', click: () => { settings.stats = { keys: 0, pets: 0, sleeps: 0, bond: 0, date: '' }; saveSettings(); pushSettings(); } },
    { type: 'separator' },
    { label: '❤️ 打赏请它吃罐头', click: () => openSettings('tip') },
    { type: 'separator' },
    { label: '退出 KeyDog', click: () => app.quit() }
  ]));
  // 左键直接弹菜单：桌宠的托盘图标没有「主窗口」，点一下只开设置页会让人以为点错了
  tray.on('click', () => { try { tray.popUpContextMenu(); } catch { openSettings(); } });
}
// 只有菜单内容真的变了才重建，否则每 6 小时查一次版本都会让托盘图标闪一下
function refreshTray() { if (traySignature() !== lastTraySig) buildTray(); }

// ---------- 全局键鼠 ----------
// uiohook 只给数字 keycode，没有 code/key 字段；这里建一张映射表
let KEY_MAP = {};
let hasUiohook = false;
function buildKeyMap() {
  try {
    const { UiohookKey } = require('uiohook-napi');
    const simple = {
      Space: 'Space', Tab: 'Tab', Escape: 'Esc', CapsLock: 'Caps', Enter: 'Enter', NumpadEnter: 'Enter',
      Shift: 'Shift', ShiftRight: 'Shift', Ctrl: 'Ctrl', CtrlRight: 'Ctrl', Alt: 'Alt', AltRight: 'Alt',
      Semicolon: ';', Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=', BracketsLeft: '[', BracketLeft: '[',
      BracketRight: ']', Quote: "'", Backquote: '`', Backslash: '\\'
    };
    for (const [name, code] of Object.entries(UiohookKey)) {
      if (typeof code !== 'number') continue;
      let label = simple[name] || null;
      if (!label && /^[A-Z]$/.test(name)) label = name;
      if (!label && /^[0-9]$/.test(name)) label = name;
      if (label) KEY_MAP[code] = label;
    }
  } catch (e) { console.warn('[KeyDog] 键位表构建失败', e.message); }
}
// 鼠标位置下发：原生事件与 uiohook 降级共用同一段换算逻辑。
// 只在指针真的移动时下发；桌宠隐藏 / 无狗窗口 / 没有狗开「盯着鼠标」时整段跳过（保持原有省电语义）。
function sendMousePos(p, state) {
  if (!dogWins.size || !petsVisible) return;
  const watching = settings.dogs.some(d => (d.reactions || {}).mouse !== false);
  if (!watching) return;
  if (state.lastPt && state.lastPt.x === p.x && state.lastPt.y === p.y) return;
  state.lastPt = { x: p.x, y: p.y };
  // v2.3.0 修复：低级钩子给的是「物理像素」，而 BrowserWindow.getBounds() 是 DIP。
  // 两者直接相减在 100% 缩放下看不出来，一开到 125% / 150%（笔记本默认就是），
  // 鼠标离窗口越远，狗的视线和头偏得越多，看起来像「不跟手」。
  let dip = p;
  if (process.platform === 'win32' && typeof screen.screenToDipPoint === 'function') {
    try { dip = screen.screenToDipPoint({ x: p.x, y: p.y }) || p; } catch (e) { dip = p; }
  }
  for (const [id, win] of dogWins) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
    const d = settings.dogs.find(x => x.id === id);
    if (d && (d.reactions || {}).mouse === false) continue;   // 这只狗不看鼠标，别打扰它
    const b = win.getBounds();
    try { win.webContents.send('mouse-pos', { x: dip.x - b.x, y: dip.y - b.y }); } catch (e) { /* frame 正在销毁 */ }
  }
}
// Rust 子进程 stdout 的 NDJSON 事件；IPC 载荷形状与 uiohook 路径完全一致，渲染层零改动。
function handleNativeInputEvent(e, state) {
  if (!e || typeof e !== 'object') return;
  if (e.type === 'hook') {
    // 新版原生模块会自己发现「钩子被系统摘掉」并就地重装，这里只记一笔
    console.warn('[KeyDog] 输入钩子状态: ' + e.state + ' (' + (e.detail || '') + ')');
    logError('input-hook', e.state + ' ' + (e.detail || ''));
    if (e.state === 'installed' || e.state === 'reinstalled') lastHookEventAt = Date.now();
    return;
  }
  lastHookEventAt = Date.now();
  if (e.type === 'keydown') {
    lastKeyAt = Date.now();
    const label = typeof e.label === 'string' ? e.label : null;
    broadcast('key-down', {
      label,
      key: label,
      keycode: e.keycode,
      ctrl: !!e.ctrl, meta: !!e.meta, shift: !!e.shift, alt: !!e.alt,
      time: Date.now()
    });
  } else if (e.type === 'keyup') {
    // 不广播：渲染层只关心按下沿（键帽高亮、伸爪、统计），keyup 没有任何订阅者。
    // 每按一次键少一次 IPC 广播 + 一次结构化克隆，多狗时是乘以窗口数的开销。
    // Rust 侧仍照常发 keyup —— 那是它自己做「丢 keyup 自愈」用的，与这里无关。
  } else if (e.type === 'mousemove') {
    sendMousePos({ x: e.x, y: e.y }, state);
  }
}
function resolveInputExe() {
  const name = process.platform === 'win32' ? 'keydog-input.exe' : 'keydog-input';
  // 打包后 __dirname 指向 app.asar 内部。fs.existsSync 因为 Electron 的 asar 适配会返回 true，
  // 但 child_process.spawn 不认 asar 虚拟路径，必须换成真实解包目录 app.asar.unpacked。
  const real = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  const candidates = [
    real(path.join(__dirname, 'bin', name)),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'bin', name),
    path.join(process.resourcesPath || '', 'bin', name)
  ];
  for (const p of candidates) { try { if (fs.existsSync(p)) return p; } catch {} }
  return null;
}
// 返回 true 表示原生输入已接管；false 表示交给 uiohook 降级。
function startNativeInput(state) {
  if (process.platform !== 'win32') return false;
  const exe = resolveInputExe();
  if (!exe) {
    console.warn('[KeyDog] 未找到原生输入模块 bin/keydog-input.exe，使用 uiohook-napi 降级');
    return false;
  }
  const { spawn } = require('child_process');
  const { StringDecoder } = require('string_decoder');
  let child;
  try {
    child = spawn(exe, [], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (err) {
    console.warn('[KeyDog] 原生输入模块启动失败，使用 uiohook-napi 降级:', err.message);
    return false;
  }
  inputChild = child;
  let buf = '';
  const decoder = new StringDecoder('utf8');
  const fallback = (reason) => {
    // 我们主动重启子进程时不算故障：否则每次自愈都会顺手降级到 uiohook，再也回不来
    if (inputRestarting) return;
    if (inputChild !== child || appQuitting) return;
    inputChild = null;
    console.warn('[KeyDog] 原生输入模块不可用(' + reason + ')，降级到 uiohook-napi');
    startUiohookInput(state);
  };
  child.on('error', err => fallback(err.message));
  child.on('exit', (code, signal) => fallback('exit ' + code + (signal ? '/' + signal : '')));
  child.stderr.on('data', d => {
    const s = String(d).trim();
    if (s) console.warn('[KeyDog native input]', s);
  });
  child.stdout.on('data', chunk => {
    buf += decoder.write(chunk);
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      handleNativeInputEvent(ev, state);
    }
  });
  console.log('[KeyDog] 全局键鼠监听已启用 (Rust 低级钩子): ' + exe);
  startHookWatchdog(state);
  return true;
}

// ---------- v2.2.0：钩子存活看门狗 ----------
// Windows 会在回调超时后把低级钩子静默摘掉：进程还活着、stdout 照常，但一个事件都不再来。
// 旧版主进程对此毫无察觉，表现为「桌宠突然不跟手、不响应打字」，只能重启程序。
// 这里用一个独立信号判断：系统的「最后一次输入」由 powerMonitor.getSystemIdleTime() 给出
// （Windows 上就是 GetLastInputInfo），它和我们自己的钩子是两条线。
// 系统刚有输入、我们却长时间收不到任何事件 → 钩子失效 → 重启输入子进程重新装钩子。
const HOOK_SILENT_MS = 8000;      // 连续多久没事件就开始怀疑
const HOOK_CHECK_MS = 5000;       // 检查间隔
const HOOK_RESTART_WINDOW = 3600_000; // 一小时内最多重启几次
const HOOK_RESTART_MAX = 5;
let hookWatchTimer = null;
let hookRestarts = [];
let hookDegraded = false;

function stopHookWatchdog() {
  if (hookWatchTimer) { clearInterval(hookWatchTimer); hookWatchTimer = null; }
}

function startHookWatchdog(state) {
  stopHookWatchdog();
  lastHookEventAt = Date.now();
  hookWatchTimer = setInterval(() => {
    if (appQuitting || !inputChild || hookDegraded) return;
    let idle;
    try { idle = powerMonitor.getSystemIdleTime(); } catch { return; }
    // idle>0 说明这一秒内系统没有输入，本来就该安静
    if (idle > 0) return;
    const silent = Date.now() - lastHookEventAt;
    if (silent < HOOK_SILENT_MS) return;
    const now = Date.now();
    hookRestarts = hookRestarts.filter(t => now - t < HOOK_RESTART_WINDOW);
    if (hookRestarts.length >= HOOK_RESTART_MAX) {
      hookDegraded = true;
      stopHookWatchdog();
      logError('input-hook', `疑似失效（${Math.round(silent / 1000)}s 无事件但系统有输入），` +
        `${HOOK_RESTART_MAX} 次重启内仍未恢复，已停止自动恢复`);
      console.warn('[KeyDog] 输入钩子反复失效，已停止自动恢复；请检查是否有管理员程序在前台');
      return;
    }
    hookRestarts.push(now);
    const msg = `输入钩子 ${Math.round(silent / 1000)}s 无事件但系统有输入，重启输入子进程`;
    console.warn('[KeyDog] ' + msg);
    logError('input-hook', msg);
    restartNativeInput(state);
  }, HOOK_CHECK_MS);
  if (hookWatchTimer.unref) hookWatchTimer.unref();
}

function restartNativeInput(state) {
  const old = inputChild;
  inputRestarting = true;
  stopHookWatchdog();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    inputRestarting = false;
    inputChild = null;
    if (appQuitting) return;
    const ok = startNativeInput(state);
    if (!ok) console.warn('[KeyDog] 输入子进程重启失败，已降级');
  };
  if (!old || old.exitCode !== null) { finish(); return; }
  old.once('exit', finish);
  // 1.5s 还没退就强杀：卡住的子进程不该拖住恢复
  setTimeout(() => { if (!done) { try { old.kill('SIGKILL'); } catch { } } }, 1500);
  try { old.kill(); } catch { finish(); }
}
// uiohook 降级路径：保留原有鼠标轮询 + 键盘逻辑。
function startUiohookInput(state) {
  clearInterval(mouseTimer);
  mouseTimer = setInterval(() => {
    sendMousePos(screen.getCursorScreenPoint(), state);
  }, 66);
  buildKeyMap();
  try {
    const u = require('uiohook-napi');
    uiohook = u.uIOhook;
    uiohook.on('keydown', (e) => {
      lastKeyAt = Date.now();
      const label = KEY_MAP[e.keycode] || null;
      broadcast('key-down', {
        label,
        key: label,
        keycode: e.keycode,
        ctrl: !!e.ctrlKey, meta: !!e.metaKey, shift: !!e.shiftKey, alt: !!e.altKey,
        time: Date.now()
      });
    });
    // keyup 不需要转发给渲染层（没有订阅者），省掉每次按键一次广播
    uiohook.start();
    hasUiohook = true;
    console.log('[KeyDog] 全局键盘监听已启用 (uiohook-napi 降级)，键位表 ' + Object.keys(KEY_MAP).length + ' 项');
  } catch (err) {
    console.warn('[KeyDog] 全局键盘监听不可用:', err.message);
  }
}
function startGlobalListeners() {
  const state = { lastPt: null };
  if (startNativeInput(state)) return;
  startUiohookInput(state);
}

// ---------- IPC ----------
ipcMain.on('dog-drag', (e, { id, dx, dy }) => {
  const win = dogWins.get(id); if (!win || win.isDestroyed()) return;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const [x, y] = win.getPosition();
  const [w, h] = win.getSize();
  const [nx, ny] = clampPosition(x + dx, y + dy, w, h);
  win.setPosition(nx, ny);
});
ipcMain.on('dog-speech', (e, { id, text }) => {
  const win = dogWins.get(id); if (win && !win.isDestroyed()) win.webContents.send('speech', text);
});
ipcMain.on('dog-action', (e, { id, action, duration }) => {
  const win = dogWins.get(id);
  if (win && !win.isDestroyed() && ACTIONS[action]) win.webContents.send('action', { action, duration });
});
ipcMain.on('dog-menu', (e, id) => {
  const win = dogWins.get(id);
  const dog = settings.dogs.find(d => d.id === id);
  if (win && !win.isDestroyed() && dog) showDogMenu(win, dog);
});
// 习性页「演示」：真的让狗做出对应反应，而不是只弹一句台词
ipcMain.on('dog-demo', (e, { id, kind }) => {
  const win = dogWins.get(id);
  if (win && !win.isDestroyed()) win.webContents.send('demo', kind);
});
// 「找找它」：不只是让它说话，还要把窗口翻到最前面（隐藏时先显示）
// v2.1.0：刚添加/刚重建的狗窗口可能还在加载，这时 send 会被丢掉；
// 统一走这个 helper，加载中就等 did-finish-load 再补一句。
function speakToDog(win, text) {
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
  const send = () => { try { win.webContents.send('speech', text); } catch { } };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
}
ipcMain.on('dog-locate', (e, id) => {
  const win = dogWins.get(id);
  if (!win || win.isDestroyed()) return;
  if (!petsVisible) setPetsVisible(true);
  win.showInactive(); win.moveTop();
  speakToDog(win, '我在这儿！');
});
// 提醒页「试一下」：直接走真实提醒通道，能同时验证「每只狗是否接收提醒」
ipcMain.handle('reminder-test', (e, kind) => fireReminder(kind || 'pomodoro'));
ipcMain.on('open-config-dir', () => { shell.openPath(app.getPath('userData')); });
ipcMain.handle('elevated-state', async () => ({
  elevated: await probeElevated(),
  wanted: !!(settings.system && settings.system.runAsAdmin),
  canElevate: process.platform === 'win32'
}));
ipcMain.on('elevate-now', () => { settings.system.runAsAdmin = true; saveSettings(); askElevate(); });
// 统计：按键会高频触发，改为合并写入，避免每次敲键都同步写盘
let statsTimer = null;
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
ipcMain.on('dog-stats', (e, patch) => {
  const today = todayKey(); // 本地日期，零点归零（不用 UTC，否则北京时间早上 8 点才换天）
  // 零点只清「今日」计数；亲密度是养成进度，跟着狗一起留下来，
  // 否则每天都会掉回 Lv.1，等级永远长不大（旧实现把 bond 也一起清零了）。
  if (settings.stats.date !== today) {
    settings.stats = { keys: 0, pets: 0, sleeps: 0, bond: settings.stats.bond || 0, date: today };
  }
  for (const [k, v] of Object.entries(patch || {})) {
    if (k in settings.stats && typeof settings.stats[k] === 'number' && Number.isFinite(v)) settings.stats[k] += v;
  }
  clearTimeout(statsTimer);
  statsTimer = setTimeout(flushStats, 700);
});
ipcMain.on('stats-reset', () => {
  settings.stats = { keys: 0, pets: 0, sleeps: 0, bond: 0, date: todayKey() };
  flushStats();
});
function flushStats() {
  saveSettings();
  broadcast('stats-changed', settings.stats);
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('stats-changed', settings.stats);
}
ipcMain.on('sound-demo', (e, payload) => broadcast('sound-demo', payload || {}, true));
ipcMain.on('settings-update', (e, next) => {
  const prev = settings;
  settings = normalizeSettings(mergeDefaults(next, DEFAULT_SETTINGS));
  // v2.1.0：这三类数据的主人是主进程，不是设置页。
  // 设置页里攥着的是一份快照，用户一边挂着设置页、一边敲键盘/拖狗时，
  // 旧快照一回写就会把今日按键数、狗的位置全部打回过去。
  settings.stats = prev.stats;
  for (const d of settings.dogs) {
    const old = prev.dogs.find(x => x.id === d.id);
    if (old && old.position) d.position = old.position;
  }
  saveSettings();

  // v2.1.0：按「增 / 删 / 改」分开处理。
  // 旧实现只要列表长度变了就 rebuildDogs() —— 加一只狗会把其余所有狗的窗口全部销毁重开，
  // 每只都要重新加载 5MB 模型（闪一下 + 一秒白屏）。现在只补建新增的，只销毁删除的。
  const prevById = new Map(prev.dogs.map(d => [d.id, d]));
  const added = settings.dogs.filter(d => !prevById.has(d.id));
  const removed = prev.dogs.filter(d => !settings.dogs.some(x => x.id === d.id));
  const shapeChanged = settings.dogs.some(d => {
    const o = prevById.get(d.id);
    return o && (o.breed !== d.breed || Number(o.scale || 1) !== Number(d.scale || 1));
  });

  for (const d of removed) {
    const win = dogWins.get(d.id);
    if (win && !win.isDestroyed()) win.destroy();
    dogWins.delete(d.id);
  }
  if (shapeChanged) rebuildDogs();
  else {
    for (const d of added) createDogWindow(d);
    for (const dog of settings.dogs) {
      const win = dogWins.get(dog.id);
      if (win && !win.isDestroyed()) win.webContents.send('dog-config', { dog, settings });
    }
  }
  for (const id of dogWins.keys()) applyClickThrough(id);
  // 只有菜单内容真的变了才重建托盘，避免每次改设置都闪一下图标
  if (traySignature() !== lastTraySig) buildTray();
  if ((prev.system || {}).autoLaunch !== settings.system.autoLaunch) applyAutoLaunch(!!settings.system.autoLaunch);
  pushSettings();
  // 管理员权限改为「立即提权重启」按钮（settings.system.runAsAdmin 只作为上次状态的记录），
  // 不再用开关假装能随时切换——旧实现关掉开关后进程仍然是管理员，用户看到的是假状态。
});
ipcMain.on('settings-get', (e) => e.returnValue = settings);
ipcMain.on('spec-get', (e) => e.returnValue = SPEC);
ipcMain.on('version-get', (e) => e.returnValue = app.getVersion());
// 照片取色：选择图片并以 dataURL 返回给渲染进程，用 Canvas 提取主色
ipcMain.handle('pick-image', async () => {
  const win = BrowserWindow.getFocusedWindow() || settingsWin;
  const opts = {
    title: '选一张照片取色',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
    properties: ['openFile']
  };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (res.canceled || !res.filePaths.length) return null;
  const file = res.filePaths[0];
  if (!fs.existsSync(file)) return null;
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : ext === '.bmp' ? 'image/bmp' : 'image/png';
  const data = fs.readFileSync(file);
  if (data.length > 24 * 1024 * 1024) return null; // 超大图直接拒绝
  return { name: path.basename(file), dataURL: `data:${mime};base64,${data.toString('base64')}` };
});
// 设置页「归位」：把某只狗放回当前屏幕右下角（拖丢了、或换过多显示器之后找不到它）
ipcMain.on('dog-recenter', (e, id) => {
  const win = dogWins.get(id);
  const dog = settings.dogs.find(d => d.id === id);
  if (!win || win.isDestroyed() || !dog) return;
  const { width: w, height: h } = win.getBounds();
  // 回到「狗现在所在的那块屏幕」的右下角，而不是永远回主屏：
  // 多显示器下把狗拖到副屏再点归位，回主屏等于窗口直接跳走了，用户还得再找一次。
  const wa = screen.getDisplayMatching(win.getBounds()).workArea;
  const x = wa.x + wa.width - w - 40, y = wa.y + wa.height - h - 40;
  win.setPosition(x, y);
  // 立刻落盘：否则 400ms 的 move 防抖期间，设置页任何一次提交都会把它挪回去
  dog.position = { x, y };
  saveSettings();
  win.showInactive(); win.moveTop();
  speakToDog(win, '我回来啦！');
});
ipcMain.on('open-settings', (e, tab) => openSettings(tab));
ipcMain.on('app-quit', () => app.quit());
ipcMain.on('remove-dog', (e, id) => removeDog(id));
ipcMain.on('pets-visible', (e, v) => setPetsVisible(v));

// ---------- 提醒引擎 ----------
// 三种提醒的语义要真的不一样，否则「番茄钟」和「连续工作」只是同一个计时器的两个阈值：
//   pomodoro —— 累计打字时长到达 N 分钟（中途短休息不清零，最多空闲 5 分钟）
//   work     —— 连续不间断打字 N 分钟（中间停顿超过 1 分钟就重算），久坐提醒
//   night    —— 到点催睡，每天一次
let lastKeyAt = 0, activeMs = 0, pomoMs = 0, lastTickAt = Date.now(), lastNightKey = '';
let reminderTimer = null;
function fireReminder(kind) {
  const text = {
    rest: '汪汪！坐太久了，起来走两步吧',
    pomodoro: '番茄钟到啦，休息 5 分钟~',
    night: '太晚啦，快去睡觉！'
  }[kind] || '汪！';
  let sent = 0;
  for (const [id, win] of dogWins) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
    const dog = settings.dogs.find(d => d.id === id);
    if (dog && dog.reactions && dog.reactions.reminders === false) continue;
    win.webContents.send('reminder', { kind, text });
    sent++;
  }
  return sent;
}
function reminderTick() {
  const now = Date.now();
  const dt = Math.min(now - lastTickAt, 60000);
  lastTickAt = now;
  const r = settings.reminders || {};
  if (!r.enabled) { activeMs = 0; pomoMs = 0; return; }
  const idleMs = now - lastKeyAt;
  if (idleMs > 5 * 60000) { activeMs = 0; pomoMs = 0; }        // 离开太久，番茄钟从头算
  if (idleMs > 60000) activeMs = 0;                             // 停顿超过 1 分钟：久坐计时重算
  if (idleMs < 60000) { activeMs += dt; pomoMs += dt; }
  if (r.workOn !== false && r.workMinutes > 0 && activeMs >= r.workMinutes * 60000) {
    activeMs = 0; fireReminder('rest');
  }
  if (r.pomodoroOn !== false && r.pomodoro > 0 && pomoMs >= r.pomodoro * 60000) {
    pomoMs = 0; fireReminder('pomodoro');
  }
  const d = new Date();
  // v2.1.0：跨零点只催一次。旧实现用「当天日期」做 key，22:30 催过之后到 00:10
  // 日期一变就又催一遍，等于一晚上被叫两次；凌晨 0~4 点视作前一晚。
  const evening = new Date(d);
  if (d.getHours() < 4) evening.setDate(d.getDate() - 1);
  const eveningKey = evening.toDateString();
  const nightHour = Number(r.nightHour);
  if (r.nightOn !== false && nightHour > 0 && d.getHours() >= nightHour && lastNightKey !== eveningKey) {
    lastNightKey = eveningKey; fireReminder('night');
  }
}
function startReminders() {
  clearInterval(reminderTimer);
  lastTickAt = Date.now();
  reminderTimer = setInterval(reminderTick, 20000);
}

// ---------- 开机自启 / 管理员 ----------
function applyAutoLaunch(enable) {
  if (process.platform !== 'win32') return;
  // 首选 Electron 自带接口（写注册表 Run 项）。旧实现靠 PowerShell 建 .lnk，
  // 在禁用 PowerShell 或脚本策略严格的公司机器上会静默失败，用户以为设上了其实没有。
  try {
    app.setLoginItemSettings({ openAtLogin: !!enable, path: process.execPath, args: app.isPackaged ? [] : [__dirname] });
    if (app.getLoginItemSettings().openAtLogin === !!enable) return;
  } catch (e) { /* 回退到启动文件夹 */ }
  try {
    const folder = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });
    const link = path.join(folder, 'KeyDog.lnk');
    if (enable) {
      // 每次重写，避免升级后指向旧路径
      const { execFileSync } = require('child_process');
      const target = process.execPath;
      const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${link.replace(/'/g, "''")}');$s.TargetPath='${target.replace(/'/g, "''")}';$s.Arguments='';$s.IconLocation='${(app.isPackaged ? process.execPath : ICON).replace(/'/g, "''")},0';$s.Save();`;
      execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
    } else if (fs.existsSync(link)) fs.unlinkSync(link);
  } catch (e) { console.warn('设置开机自启失败', e.message); }
}
// 提权状态探测：net session 在部分机器上会长时间不返回，
// 旧实现用 execFileSync 同步跑，能把主进程整个卡死（设置页跟着假死）。改成异步 + 超时缓存。
let elevatedCache = null;
function probeElevated() {
  if (elevatedCache !== null) return Promise.resolve(elevatedCache);
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { elevatedCache = true; return resolve(true); }
    try {
      require('child_process').execFile('net', ['session'], { timeout: 1500, windowsHide: true }, (err) => {
        elevatedCache = !err;
        resolve(elevatedCache);
      });
    } catch (e) { elevatedCache = false; resolve(false); }
  });
}
function isElevated() { return elevatedCache === true; }
async function askElevate() {
  if (await probeElevated()) { settings.system.runAsAdmin = true; saveSettings(); return; }
  const r = dialog.showMessageBoxSync({
    type: 'question', title: '以管理员身份运行',
    message: '管理员权限只在以管理员运行的程序窗口里才能捕获按键。',
    detail: '需要现在以管理员身份重启 KeyDog 吗？（会弹出 UAC 确认）',
    buttons: ['重启并提权', '稍后'], defaultId: 0, cancelId: 1
  });
  if (r !== 0) { settings.system.runAsAdmin = false; saveSettings(); pushSettings(); return; }
  relaunchElevated();
}
function relaunchElevated() {
  const { spawn } = require('child_process');
  const exe = process.execPath.replace(/'/g, "''");
  const arg = app.isPackaged ? '' : ` -ArgumentList '${__dirname.replace(/'/g, "''")}'`;
  const ps = `Start-Process -FilePath '${exe}'${arg} -Verb RunAs`;
  try {
    spawn('powershell.exe', ['-NoProfile', '-Command', ps], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 900);
  } catch (e) { console.warn('提权重启失败', e.message); }
}

// ---------- 全局快捷键与首次引导 ----------
// 桌宠是常驻后台的透明窗口，一旦被别的全屏窗口盖住就很难再点到它；
// 给两个键盘入口，不必去任务栏找托盘。
function registerShortcuts() {
  const bind = (accel, fn) => {
    try { if (!globalShortcut.register(accel, fn)) console.warn('[KeyDog] 快捷键被占用:', accel); }
    catch (e) { console.warn('[KeyDog] 快捷键注册失败', accel, e.message); }
  };
  bind('Control+Alt+K', () => togglePets());
  bind('Control+Alt+S', () => openSettings());
}
function welcomeOnce() {
  if (!settings.system || settings.system.tipsSeen) return;
  settings.system.tipsSeen = true;
  saveSettings();
  if (!petsVisible) return;
  setTimeout(() => {
    const first = settings.dogs[0] && dogWins.get(settings.dogs[0].id);
    speakToDog(first, '右键有菜单，摸摸头试试~');
  }, 2600);
}

// ---------- 生命周期 ----------
// v2.1.0：主进程兜底。桌宠没有可见的错误界面，任何一个定时器里抛出的异常
// 都会让托盘图标还在、狗却没反应，而且日志只留在控制台里（打包后根本看不到）。
const LOG_FILE = () => path.join(app.getPath('userData'), 'keydog.log');
function logError(tag, err) {
  const line = `[${new Date().toISOString()}] ${tag} ${(err && (err.stack || err.message)) || err}\n`;
  try { fs.appendFileSync(LOG_FILE(), line); } catch { }
  console.error(line.trim());
}
process.on('uncaughtException', (e) => logError('uncaughtException', e));
process.on('unhandledRejection', (e) => logError('unhandledRejection', e));
if (process.platform === 'win32') app.setAppUserModelId('com.keydog.pet');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => { setPetsVisible(true); openSettings(); });
  app.whenReady().then(() => {
    if (settings.system.autoLaunch) applyAutoLaunch(true);
    buildTray();
    for (const dog of settings.dogs) createDogWindow(dog);
    if (settings.system.startMinimized) setPetsVisible(false);
    startGlobalListeners();
    startReminders();
    registerShortcuts();
    welcomeOnce();
    if (process.env.KEYDOG_AUDIT) {
      // 设置页逐页审计（仅开发用，不打包）
      try { require('./audit.js')({ app, dogWins, openSettings, getSettingsWin: () => settingsWin, getSettings: () => settings }); }
      catch (e) { console.warn('[audit]', e.message); }
    }
    if (process.env.KEYDOG_FUNCTEST) {
      // 设置项功能实测（仅开发用，不打包）
      try { require('./functest.js')({ app, dogWins, openSettings, getSettingsWin: () => settingsWin, getSettings: () => settings }); }
      catch (e) { console.warn('[functest]', e.message); }
    }
    if (process.env.KEYDOG_PROBE) {
      try { require('./probe.js')({ app, dogWins, openSettings, getSettingsWin: () => settingsWin, getSettings: () => settings, showDogMenu, closeDogMenu, isMenuOpen: () => !!currentMenu, moveNearTray, trayNearPosition, getTray: () => tray, screen }); }
      catch (e) { console.warn('[probe]', e.message); }
    }
    if (process.env.KEYDOG_SHOT) {
      // 真实窗口截图（仅开发用，不打包）
      try { require('./shot-app.js')({ app, dogWins, openSettings, getSettingsWin: () => settingsWin, getSettings: () => settings }); }
      catch (e) { console.warn('[shot]', e.message); }
    }
  });
  app.on('window-all-closed', () => { /* 桌宠常驻托盘 */ });
  app.on('before-quit', () => {
    appQuitting = true;
    clearInterval(mouseTimer); clearInterval(reminderTimer); clearTimeout(statsTimer);
    stopHookWatchdog();
    try { if (statsTimer) flushStats(); } catch {}
    try { if (inputChild) { inputChild.kill(); inputChild = null; } } catch {}
    try { uiohook && uiohook.stop(); } catch {}
    try { globalShortcut.unregisterAll(); } catch {}
  });
}
