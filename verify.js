'use strict';
// KeyDog 静态验证：结构、配置、素材一致性
const fs = require('fs');
const path = require('path');
const root = __dirname;
const spec = require('./shared/spec.js');
let fail = 0;
function ok(c, m) { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; }
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

const files = ['main.js','preload.js','package.json','renderer/dog.html','renderer/dog.js','renderer/dog-art.js',
  'renderer/audio.js','renderer/settings.html','renderer/settings.js','assets/tray.png','assets/tip-qr.png',
  'renderer/live2d.js','renderer/models.bundle.js','renderer/cubism/live2dcubismcore.min.js',
  'renderer/cubism/cubism.bundle.js','renderer/cubism/shaders/vertshadersrc.vert',
  'bin/keydog-input.exe','native/keydog-input/src/main.rs'];
files.forEach(f => ok(fs.existsSync(path.join(root, f)), '存在 ' + f));
Object.keys(spec.BREEDS).forEach(b => ok(fs.existsSync(path.join(root, 'renderer/breed', b + '.svg')), '犬种素材 ' + b));

const djs = read('renderer/dog-art.js');
ok(djs.includes('earSvg') && djs.includes('tailSvg'), 'SVG 绘制包含耳朵与尾巴形态');
ok(djs.includes("layer === 'front'") && djs.includes('flop'), '垂耳画在头前面');
ok(read('renderer/dog.html').includes('background: transparent'), '透明背景配置');
ok(read('main.js').includes('transparent: true'), '主进程透明窗口');
ok(Object.keys(spec.BREEDS).length >= 18, '支持至少 18 种狗（原 8 + 新增 10），实际 ' + Object.keys(spec.BREEDS).length);
ok(Object.keys(spec.ACTIONS || {}).length >= 15, '支持至少 15 种真实动作，实际 ' + Object.keys(spec.ACTIONS || {}).length);

const audio = read('renderer/audio.js');
ok(audio.includes('purr') && audio.includes('blue') && audio.includes('typewriter') && audio.includes('chime'), '声音系统含呼噜/键盘音效/叮');
ok(read('main.js').includes("ipcMain.handle('pick-image'"), '照片取色 IPC 已接入');
ok(read('renderer/settings.js').includes('photoPalette'), '设置页照片取色 UI 已接入');

// ---- 关键契约检查（这几处曾经导致狗/键盘不显示） ----
const main = read('main.js');
const dogjs = read('renderer/dog.js');
const doghtml = read('renderer/dog.html');
const setjs = read('renderer/settings.js');
const sethtml = read('renderer/settings.html');
ok(main.includes("send('dog-init', { dog, settings })") && dogjs.includes('payload.dog'), 'dog-init 载荷与渲染侧解析一致');
ok(main.includes("ipcMain.on('sound-demo'") && dogjs.includes("on('sound-demo'"), '声音试听 IPC 双向接通');
ok(main.includes('UiohookKey') && main.includes('KEY_MAP'), 'uiohook keycode→键位标签映射');
ok(main.includes('fireReminder') && main.includes('reminderTick'), '提醒引擎已实现');
ok(doghtml.includes('pointer-events: none') && doghtml.includes('.dog-svg .hit'), '透明区域鼠标穿透 / 命中区');
ok(doghtml.includes('.kb-key.pressed .cap'), '按键按下态样式命中键帽');
ok(main.includes('backgroundThrottling: false'), '窗口关闭后台节流');
ok(dogjs.includes("on('reminder'"), '狗窗口接收提醒');

// ---- 动画引擎契约 ----
ok(dogjs.includes('requestAnimationFrame') && dogjs.includes('function tick('), '逐帧弹簧动画引擎');
ok(!dogjs.includes("classList.add('blinking')"), '已不再使用 CSS 关键帧硬切状态');
ok(dogjs.includes('reachPaw') && dogjs.includes('getBBox'), '打字时爪子伸向真实键位');
ok(doghtml.includes('envelope') === false, '无残留占位样式');
ok(dogjs.includes('function playAction(') && dogjs.includes("on('action'"), '真实动作引擎与 IPC 事件已接通');
ok(dogjs.includes("'playBow'") && dogjs.includes("'scratch'") && dogjs.includes("'spin'"), '跑跳打滚之外的真实动作已实现');
// v2.3.0：动作表与渲染层必须一一对齐。以前是硬编码几个名字做抽检，
// 结果「表里有动作、渲染层没实现」这种漏写查不出来（表现是点了没反应，静默失败）。
{
  const ACT = require('./shared/spec.js').ACTIONS;
  const ids = Object.keys(ACT);
  const noImpl = ids.filter(id => !dogjs.includes(`case '${id}'`) && !dogjs.includes(`case "${id}"`));
  ok(ids.length >= 15 && noImpl.length === 0,
    `动作表 ${ids.length} 个动作在渲染层全部有实现${noImpl.length ? '，缺失: ' + noImpl.join(',') : ''}`);
  // 重复动作是 v2.3.0 清理掉的问题，这里钉住，防止又照着旧代码加回来
  const gone = ['chase', 'roll'].filter(id => ACT[id]);
  ok(gone.length === 0, `已下线的重复动作没有回来${gone.length ? '（' + gone.join(',') + '）' : ''}`);
}
ok(sethtml.includes('data-page="actions"') && setjs.includes('data-actdemo'), '设置页动作开关与演示按钮已接入');
ok(main.includes("ipcMain.on('dog-action'"), '主进程转发动作演示 IPC 已接入');
ok(djs.includes('fx-dog') && doghtml.includes('.fx-dog.run'), '动作特效层与样式已接入');
ok(djs.includes('anatomySvg') && djs.includes('furStrokes') && djs.includes('pawPadsSvg'), '解剖线/毛流/肉垫细节已接入');
ok(djs.includes('leg-fl') && djs.includes('leg-fr') && dogjs.includes('N.legFL'), '四足远近分层与远端腿驱动已接入');
ok(dogjs.includes("case 'sit'") && dogjs.includes("case 'lie'") && dogjs.includes("case 'tilt'") && dogjs.includes("case 'lick'"), '新增坐下/趴下/歪头/舔嘴动作');
ok(sethtml.includes('🐾 狗狗') && sethtml.includes('⌨️ 键盘') && sethtml.includes('📊 小结'), '设置侧栏菜单已精简命名');
ok(!sethtml.includes('桌面键盘') && !sethtml.includes('今日小结') && !main.includes("label: '今日小结…'"), '旧菜单文案已无残留');

// ---- v2.0.0：Live2D 骨骼动画 + Rust 低延迟输入 ----
const l2djs = read('renderer/live2d.js');
const bundle = read('renderer/models.bundle.js');
ok(read('renderer/dog.html').includes('cubism/live2dcubismcore.min.js')
  && doghtml.includes('cubism/cubism.bundle.js')
  && doghtml.includes('live2d.js'), 'Cubism Core / Framework / Live2D 适配层已引入');
ok(read('renderer/cubism/cubism.bundle.js').length > 100000, 'Cubism Framework bundle 已打包');
ok(dogjs.includes('KeyDogLive2D.load') && dogjs.includes('l2d.draw()')
  && dogjs.includes("l2d.set('tail'") && dogjs.includes("l2d.set('mouth'"),
  '19 动作弹簧数值已写入 Cubism 参数并每帧绘制');
ok(l2djs.includes('setParameterValueById') && l2djs.includes('drawModel')
  && l2djs.includes('bindTexture'), 'Cubism 参数写入 / WebGL 绘制 / 贴图绑定已实现');
ok(!l2djs.includes('model.loadParameters();'),
  '每帧绘制不复位参数（否则 set() 的姿态会被丢弃，画面静止）');
ok(/const ratio = this\.canvas\.width[\s\S]{0,300}?Math\.min\(/.test(l2djs),
  '模型适配按画布宽高比取短边缩放，避免裁切');
ok(bundle.includes('window.KeyDogModels') && bundle.includes('"files"'), '模型资源包已生成（file:// 免 CORS）');
ok(dogjs.includes('l2d.snapshot()') && doghtml.includes('.dog-snap'), 'Live2D 静息快照替代 SVG 序列化');
ok(!dogjs.includes('if (!ACTIONS[id] || !svg) return;') || dogjs.includes('window.KeyDogLive2D.load'),
  'Live2D 模式不会因 SVG 缺失阻断动作');
ok(main.includes('keydog-input.exe') && main.includes('spawn(exe')
  && main.includes("JSON.parse(line)"), 'Rust 原生输入 NDJSON 已接入主进程');
ok(main.includes('app.asar.unpacked') && main.includes('app\\.asar'), '打包后原生 exe 路径已从 asar 重定向到 unpacked');
ok(main.includes("broadcast('key-down', {") && dogjs.includes("on('key-down'"),
  'key-down 载荷形状保持不变，渲染层零改动');
ok(fs.existsSync(path.join(root, 'INPUT.md')), 'Rust 输入层构建与自检记录已交付');
if (fs.existsSync(path.join(root, 'models', 'manifest.json'))) {
  const mf = JSON.parse(read('models/manifest.json'));
  const ids = Object.keys(mf.breeds || mf.models || mf).filter(k => !['breeds','models'].includes(k));
  ok(ids.length >= 18, '18 犬种 Live2D 模型清单齐全，实际 ' + ids.length);
  const mob = fs.readdirSync(path.join(root, 'models')).filter(n => n.toLowerCase().endsWith('.moc3'));
  ok(mob.length >= 18 || ids.every(id => fs.existsSync(path.join(root, 'models', id))), 'moc3 模型文件已落盘');
}

// ---- v1.6.0：打赏是独立入口 ----
ok(sethtml.includes('data-page="tip"') && !sethtml.includes('data-page="update"'), '打赏仍为独立入口（不在主导航）');
ok(setjs.includes('tip-qr.png'), '打赏页引用二维码图片');

// ---- v2.4.0：自动更新模块整体下线，不留半截代码 ----
// 之前这条断言是「更新检查已收进系统页」，模块删掉后必须反向钉住，
// 否则以后有人把 UI 加回来、而主进程没实现，会变成点了没反应的空按钮。
const updateLeftovers = [
  [setjs, '"update.enabled"'], [setjs, 'updState'], [setjs, 'checkUpdate'],
  [main, 'startAutoUpdate'], [main, 'UPDATE_DIR'], [main, 'update-check'],
  [read('preload.js'), 'downloadUpdate']
].filter(([src, needle]) => src.includes(needle)).map(([, needle]) => needle);
ok(updateLeftovers.length === 0, '自动更新模块已彻底移除（UI/IPC/定时器）' + (updateLeftovers.length ? ' 残留：' + updateLeftovers.join(', ') : ''));
ok(!('update' in require('./shared/spec.js').DEFAULT_SETTINGS), '默认配置里不再有 update 段');
ok(!main.includes('检查更新'), '托盘仍未放检查更新入口');

// ---- v1.6.0：设置项真的生效 / 布局重排 ----
ok(!setjs.includes('function sw('), '旧的内嵌 row 开关写法已移除（避免 .row 嵌套）');
ok(setjs.includes('function swRow(') && setjs.includes('function actRow('), '统一行组件：标签 + 说明 + 右侧控件');
ok(setjs.includes("data-bind=\"") && setjs.includes('function target('), '控件用完整路径绑定（dog.* / desk.* / sound.* ...）');
ok(dogjs.includes('pers()') && dogjs.includes('P2.destroy') && dogjs.includes('P2.bark'), '性格参数参与行为强度');
ok(dogjs.includes("(dog.reactions || {}).mouse === false) return"), '鼠标移动不再无条件打断睡眠');
ok(dogjs.includes("const k = flashKey(e.label);") && dogjs.indexOf('dog-stats') < dogjs.indexOf("if (r.typing === false) return;"), '按键统计与键帽高亮不受「陪你打字」影响');
ok(dogjs.includes("sfx('chime')") && !dogjs.includes("sfx('chime', true)"), '提醒铃遵守声音总开关');
ok(dogjs.includes("on('demo'"), '习性「演示」走真实反应通道');
ok(main.includes("ipcMain.on('dog-demo'") && main.includes("ipcMain.on('dog-locate'"), '演示 / 找找它 IPC 已接入');
ok(main.includes('bond: settings.stats.bond || 0'), '零点只清今日计数，亲密度累计');
ok(main.includes('r.workOn !== false') && main.includes('idleMs > 60000') , '番茄钟与久坐提醒语义分离');
ok(main.includes('!!settings.desk.clickThrough'), '托盘菜单勾选跟随鼠标穿透设置');
ok(main.includes("ipcMain.handle('elevated-state'") && main.includes("ipcMain.on('elevate-now'"), '管理员权限改为真实状态 + 提权按钮');
ok(!spec.DEFAULT_SETTINGS.dogs[0].sound && main.includes('delete d.sound;'), '清掉从未生效的 dogs[].sound 死字段');
ok(setjs.includes('data-idlerate') && spec.DEFAULT_SETTINGS.dogs[0].idleRate === 1, '动作活跃度可调且默认正常');
ok(setjs.includes('dogTabs()') && (setjs.match(/dogTabs\(\)/g) || []).length >= 3, '狗狗/习性/动作三页都有狗切换');
ok(!setjs.includes('id="undoAppearance"') && !setjs.includes('id="undoHabit"'), '去掉各页重复的撤销按钮（只留页脚一个）');
ok(setjs.includes('data-fold="parts"') && setjs.includes('foldState'), '分区颜色折叠且展开状态可保持');

// ---- v1.5.0：托盘定位 / 声音 / 分区配色 / 渐变 ----
ok(main.includes('function trayNearPosition(') && main.includes('tray.getBounds()'), '托盘附近读取真实托盘矩形');
ok(main.includes('const [nx, ny] = trayNearPosition(win, w, h);'), '托盘菜单接入新定位函数');
ok(audio.includes('await ready()') && audio.includes('setTimeout(resolve, 400)'), '播放前等待 AudioContext 恢复且有超时兜底');
ok(dogjs.includes('cfg.purr === false') && dogjs.includes("cfg.keyboard === 'none'"), '呼噜/肉垫/键盘音效分项开关生效');
ok(setjs.includes('window.KeyDogAudio') && setjs.includes('data-sdemo'), '试听在设置窗口本地播放');
ok(djs.includes('partColors') && djs.includes('fillEarL') && djs.includes('fillPawR') && djs.includes('fillTail'), '狗狗左右耳/左右爪/尾巴分区配色已接入');
ok(djs.includes('keyColors') && djs.includes('data-kind='), '键盘底色与数字/字母/功能键分区配色已接入');
ok(djs.includes("mode === 'gradient'") && djs.includes('startAngle') && djs.includes('endAngle'), '渐变支持任意起止角度');
ok(setjs.includes('data-colorpath') && sethtml.includes('.color-field'), '设置页颜色控件已接入');
ok(doghtml.includes('--cap-pressed'), '按键高亮跟随对应键帽色');
ok(spec.DEFAULT_SETTINGS.dogs[0].partColors && spec.DEFAULT_SETTINGS.desk.keyColors, '默认配置含分区颜色字段');

// ---- 语法检查 ----
const { execFileSync } = require('child_process');
['main.js','preload.js','renderer/dog.js','renderer/dog-art.js','renderer/audio.js','renderer/settings.js','renderer/live2d.js','shared/spec.js'].forEach(f => {
  try { execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' }); ok(true, '语法通过 ' + f); }
  catch (e) { ok(false, '语法错误 ' + f + ': ' + String(e.stderr || e.message).split('\n')[0]); }
});

// ---- SVG 生成自检 ----
global.window = {};
require('./renderer/dog-art.js');
const deskSvg = global.window.KeyDogArt.renderDesk({ showKeyboard: true, showBone: true }, { keyboard: '#f4b8c4' });
ok((deskSvg.match(/class="kb-key"/g) || []).length >= 50, '键盘渲染出 50+ 键位');
ok(deskSvg.includes('data-key="Space"'), '键位带 data-key 供点亮匹配');
ok((deskSvg.match(/class="gloss"/g) || []).length >= 50, '每个键位都有高光层（3D 键帽）');
// SVG 作为 <img> 加载时按严格 XML 解析，重复属性会整张图渲染失败
function dupAttr(svg) {
  for (const tag of svg.match(/<[^>]+>/g) || []) {
    const names = [...tag.matchAll(/([\w:-]+)\s*=/g)].map(m => m[1]);
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (dup) return { attr: dup, tag: tag.slice(0, 90) };
  }
  return null;
}
Object.keys(spec.BREEDS).forEach(b => {
  const s = fs.readFileSync(path.join(root, 'renderer/breed', b + '.svg'), 'utf8');
  const d = dupAttr(s);
  ok(!d, '犬种 SVG 合法 ' + b + (d ? ' → 重复属性 ' + d.attr : ''));
  // 渐变引用必须能解析，否则整块填充/描边直接消失（尾巴就曾因此只剩一根细线）
  const ids = [...s.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
  const refs = [...s.matchAll(/url\(#([^)]+)\)/g)].map(m => m[1]);
  const missing = refs.filter(r => !ids.includes(r));
  ok(missing.length === 0, '渐变引用可解析 ' + b + (missing.length ? ' → 缺 ' + missing.join(',') : ''));
});
const dogSvg = global.window.KeyDogArt.renderDog(spec.DEFAULT_SETTINGS.dogs[0]);
ok(dogSvg.includes('class="hit"'), '狗 SVG 含可点击命中区');
ok(dogSvg.includes('class="rig"') && dogSvg.includes('class="head-g"') && dogSvg.includes('class="tail-g"'), '狗 SVG 含可动骨架分组');
ok((dogSvg.match(/class="zzz" opacity="0"/g) || []).length === 1, '睡意 Zzz 默认隐藏');

console.log(fail ? `\n${fail} 项失败` : '\n全部通过');
process.exit(fail ? 1 : 0);
