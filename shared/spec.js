'use strict';
// KeyDog 多犬桌宠 —— 全局规格与默认配置（主进程与渲染进程共用）

const BREEDS = {
  shiba:     { id: 'shiba',     name: '柴犬',   desc: '傲娇小柴', colors: ['#e8a33d', '#f4c98a', '#fff3e0', '#8b5a2b'], ears: 'point', tail: 'curl',  size: 1.00 },
  corgi:     { id: 'corgi',     name: '柯基',   desc: '短腿小炮弹', colors: ['#e8a33d', '#ffffff', '#f0c090', '#7a4b2a'], ears: 'big',   tail: 'stub',  size: 0.95 },
  golden:    { id: 'golden',    name: '金毛',   desc: '温柔大暖男', colors: ['#e3b045', '#f6d98a', '#fff0cf', '#9c6b2f'], ears: 'flop',  tail: 'long',  size: 1.12 },
  husky:     { id: 'husky',     name: '哈士奇', desc: '撒手没的戏精', colors: ['#7b8b9c', '#ffffff', '#3a4550', '#9fb4c7'], ears: 'point', tail: 'curl',  size: 1.08 },
  bulldog:   { id: 'bulldog',   name: '法斗',   desc: '呼噜担当',   colors: ['#c9a26b', '#f0dcc0', '#ffffff', '#6b4a2f'], ears: 'bat',   tail: 'stub',  size: 0.92 },
  border:    { id: 'border',    name: '边牧',   desc: '高智商汪',   colors: ['#3d4553', '#ffffff', '#6b7280', '#c8cdd4'], ears: 'half',  tail: 'long',  size: 1.05 },
  teddy:     { id: 'teddy',     name: '泰迪',   desc: '卷毛小可爱', colors: ['#8a5a3b', '#b98363', '#e8c9a8', '#5a3a24'], ears: 'flop',  tail: 'stub',  size: 0.88 },
  akita:     { id: 'akita',     name: '秋田',   desc: '忠犬本犬',   colors: ['#e8cf9a', '#ffffff', '#d9a441', '#8b7355'], ears: 'point', tail: 'curl',  size: 1.06 },
  // v1.3.0 新增 10 种：优先拉开颜色 / 体型 / 轮廓差异
  samoyed:   { id: 'samoyed',   name: '萨摩耶', desc: '白毛微笑天使', colors: ['#f7f4ec', '#ffffff', '#e8eef2', '#d8cbb8'], ears: 'point', tail: 'plume', size: 1.10 },
  shepherd:  { id: 'shepherd',  name: '德牧',   desc: '黑背大长腿',   colors: ['#a86f32', '#d8a35c', '#3d342b', '#8c5b28'], ears: 'point', tail: 'long',  size: 1.18 },
  beagle:    { id: 'beagle',    name: '比格',   desc: '长耳猎狐犬',   colors: ['#d9a25a', '#f3e0bd', '#8a5a2b', '#ffffff'], ears: 'long',  tail: 'long',  size: 0.96 },
  dalmatian: { id: 'dalmatian', name: '斑点狗', desc: '黑白斑点控',   colors: ['#f5f2ea', '#ffffff', '#4a4a48', '#d9d5ca'], ears: 'flop',  tail: 'long',  size: 1.10 },
  poodle:    { id: 'poodle',    name: '贵宾',   desc: '卷毛造型师',   colors: ['#5b5148', '#c9a26b', '#f0e4d0', '#8a7a6b'], ears: 'flop',  tail: 'stub',  size: 0.98 },
  dachshund: { id: 'dachshund', name: '腊肠',   desc: '长身小短腿',   colors: ['#b2612f', '#d68b52', '#3a2a1a', '#e8c9a8'], ears: 'long',  tail: 'long',  size: 0.82 },
  chihuahua: { id: 'chihuahua', name: '吉娃娃', desc: '巴掌大嗓门',   colors: ['#d9b180', '#f0dcc0', '#8a5a3b', '#ffffff'], ears: 'big',   tail: 'curl',  size: 0.72 },
  malamute:  { id: 'malamute',  name: '阿拉斯加', desc: '雪橇大毛团',  colors: ['#8d99a3', '#ffffff', '#4d5862', '#c8d0d6'], ears: 'point', tail: 'plume', size: 1.25 },
  schnauzer: { id: 'schnauzer', name: '雪纳瑞', desc: '胡子小老头',   colors: ['#8b8b7c', '#b8b8a6', '#5a5a4e', '#f0e4d0'], ears: 'half',  tail: 'stub',  size: 0.98 },
  greyhound: { id: 'greyhound', name: '灵缇',   desc: '细长飞毛腿',   colors: ['#7a8791', '#b9c2c7', '#3f4a52', '#e8cf9a'], ears: 'rose',  tail: 'whip',  size: 1.20 }
};

// v1.3.0：贴近真实犬类的动作，不再只有「打字/叫/睡」
// v1.8.0：每个动作都有专属的「声音签名」与「表情签名」——
//   同一个动作在声音、姿态、嘴、耳、尾、眼神上都能和别的动作区分开。
// v2.3.0：删掉两个「名字不同但画面一样」的动作（实测关节轨迹几乎重合）：
//   - chase  追逐：和 run 共用同一段对角小跑代码，只有幅度/步频差一档，
//            窗口只有 300px 宽，「跑得更猛」和「跑」看不出区别；已并入 run。
//   - roll   打滚：`ar` 整圈 360° 旋转，和 spin / circle 的旋转轨迹差异不到 15°。
//            正面 2D 视角做不出「翻身」的透视变化，落地就是原地转圈，故删除。
//   spin 与 circle 保留，但拉开区别：spin 快速转两圈（追尾巴），
//   circle 慢速转一圈后趴下（睡前找窝，sleep 流程会调用它）。
const ACTIONS = {
  run:      { id: 'run',      name: '奔跑',   desc: '四拍对角小跑，舌头甩起来', duration: 2000, phrase: '冲鸭~', sound: 'footfalls' },
  jump:     { id: 'jump',     name: '跳跃',   desc: '蓄力下蹲、腾空、落地压一下', duration: 1300, phrase: '跳！', sound: 'huff+thud' },
  spin:     { id: 'spin',     name: '追尾巴', desc: '原地快速转两圈咬尾巴',     duration: 1600, phrase: '转圈圈~', sound: 'steps+whine' },
  shake:    { id: 'shake',    name: '甩毛',   desc: '从鼻子甩到尾巴，水珠飞出去', duration: 1300, phrase: '甩甩~', sound: 'rattle' },
  scratch:  { id: 'scratch',  name: '挠痒',   desc: '后腿挠耳朵，脑袋歪过去',   duration: 1900, phrase: '痒痒~', sound: 'scratch5' },
  sniff:    { id: 'sniff',    name: '嗅探',   desc: '低头贴着地面闻',           duration: 2100, phrase: '闻闻…', sound: 'sniff' },
  stretch:  { id: 'stretch',  name: '伸懒腰', desc: '前爪前伸、屁股翘起、身体拉长', duration: 1900, phrase: '唔——伸展~', sound: 'sigh' },
  beg:      { id: 'beg',      name: '站立作揖', desc: '后腿站立，前爪叠起来求你',   duration: 2300, phrase: '拜托啦~', sound: 'whine' },
  playBow:  { id: 'playBow',  name: '玩耍鞠躬', desc: '屁股翘高、前爪趴下邀请玩', duration: 1700, phrase: '来玩呀！', sound: 'sneeze' },
  sit:      { id: 'sit',      name: '坐下',     desc: '后腿收起、前腿撑住，尾巴轻点地面', duration: 1800, phrase: '坐好啦~', sound: 'thud+tail' },
  lie:      { id: 'lie',      name: '趴下',     desc: '胸口贴地、前爪前伸、下巴搁爪上', duration: 2200, phrase: '歇会儿…', sound: 'sigh+thud' },
  tilt:     { id: 'tilt',     name: '歪头',     desc: '竖起一只耳，歪头听你说话',       duration: 1600, phrase: '嗯？', sound: 'huff' },
  lick:     { id: 'lick',     name: '舔嘴',     desc: '舌头沿鼻梁快速舔一圈',           duration: 1300, phrase: '吧唧~', sound: 'slurp' },
  // v1.8.0：真狗最典型的四个习性，之前只有动作没有「全套」
  yawn:     { id: 'yawn',     name: '打哈欠',   desc: '嘴张到最大、眼睛眯起、四肢绷直', duration: 2400, phrase: '哈——啊', sound: 'yawn' },
  dig:      { id: 'dig',      name: '刨地',     desc: '前爪交替刨地，屁股撅起来',       duration: 2000, phrase: '刨刨刨', sound: 'dig' },
  circle:   { id: 'circle',   name: '转圈找窝', desc: '原地转两圈、低头闻一闻再趴下',   duration: 2800, phrase: '找地方…', sound: 'steps+sniff' },
  nuzzle:   { id: 'nuzzle',   name: '蹭你',     desc: '把脑袋顶到你手边蹭一蹭',         duration: 1700, phrase: '蹭蹭~', sound: 'rumble+huff' }
};

const PERSONALITIES = {
  gentle:  { id: 'gentle',  name: '温顺', desc: '爱撒娇、呼噜多', pet: 0.9, bark: 0.1, sleep: 0.5, destroy: 0.05 },
  lively:  { id: 'lively',  name: '活泼', desc: '摇尾狂魔、拆家高手', pet: 0.6, bark: 0.7, sleep: 0.3, destroy: 0.8 },
  grumpy:  { id: 'grumpy',  name: '暴躁', desc: '爱翻白眼、爱汪', pet: 0.3, bark: 0.9, sleep: 0.5, destroy: 0.6 },
  shy:     { id: 'shy',     name: '胆小', desc: '一动就躲、慢热', pet: 0.5, bark: 0.2, sleep: 0.7, destroy: 0.1 }
};

const DESK_THEMES = {
  paw:       { id: 'paw',       name: '肉垫粉', keyboard: '#f4b8c4', desk: '#fff5f6', accent: '#e07a92' },
  strawberry:{ id: 'strawberry',name: '草莓牛奶', keyboard: '#f6c1c8', desk: '#fff7f2', accent: '#e07878' },
  sea:       { id: 'sea',       name: '海盐小鱼', keyboard: '#a9d6e5', desk: '#f2fbff', accent: '#5da9c9' },
  matcha:    { id: 'matcha',    name: '抹茶团子', keyboard: '#c3d9a7', desk: '#f8fbf0', accent: '#7fa05c' },
  classic:   { id: 'classic',   name: '经典灰', keyboard: '#d8dce3', desk: '#f4f5f7', accent: '#8b93a1' }
};

const DEFAULT_SETTINGS = {
  version: 1,
  dogs: [
    { id: 'dog-1', breed: 'shiba', name: '小柴', coat: 0, belly: 1, eye: '#3a2a1a', collar: '#d94f4f', blush: true,
      // v1.5.0 分区配色：每项为 null（跟随默认）或 ColorSpec；键名见 renderer/dog-art.js
      partColors: { body: null, chest: null, hipL: null, hipR: null, head: null, cheekL: null, cheekR: null,
        earL: null, earR: null, nose: null, muzzle: null, armL: null, armR: null, pawL: null, pawR: null, tail: null },
      // idleRate：自己做动作的积极程度（0.6 少 / 1 正常 / 1.6 多），由「动作」页控制
      // renderer：auto = 有自定义配色时用 SVG（颜色才生效）、否则用 Live2D；
      //           live2d / svg = 强制指定后端
      renderer: 'auto',
      personality: 'gentle', scale: 1, opacity: 1, idleRate: 1, position: null,
      reactions: { typing: true, mouse: true, pet: true, shortcut: true, sleep: true, idlePlay: true, reminders: true },
      actions: { run: true, jump: true, spin: true, shake: true, scratch: true, sniff: true, stretch: true, beg: true, playBow: true, sit: true, lie: true, tilt: true, lick: true,
        yawn: true, dig: true, circle: true, nuzzle: true } }
  ],
  activeDog: 'dog-1',
  desk: { theme: 'paw', keyboardColor: null, keyColors: { base: null, number: null, letter: null, function: null },
    showKeyboard: true, showBone: true, mouseViaDogView: false, clickThrough: false,
    // v2.3.0：键帽字母默认开启。
    // v1.8.1 曾以「省性能」为由把它默认关掉，但那是误判：键盘 SVG 是静态的，
    // <text> 只在构建时栅格化一次，之后每帧只切换被按下那个键的 class。
    // 代价是用户看到的是一块没有字的白板键盘 —— 属于可见的功能退化，改回开启。
    showKeyLabels: true },
  // sound.reminder：提醒提示音单独开关（旧版无视总开关强制响，已改）
  // sound.voice：动作音效开关（奔跑脚步、嗅闻、抓痒、打哈欠…每个动作的声音都不一样）
  sound: { enabled: false, purr: true, bark: true, keyboard: 'blue', volume: 0.5, paw: true, reminder: true, voice: true },
  // 三类提醒各自可关：番茄钟（累计打字时长）/ 久坐（不间断打字）/ 深夜催睡
  reminders: { pomodoro: 25, workMinutes: 50, nightHour: 22, enabled: true, pomodoroOn: true, workOn: true, nightOn: true },
  system: { autoLaunch: false, runAsAdmin: false, startMinimized: false },
  // v2.4.0：update.* 已删除（自动检查更新模块整体下线）。
  // 桌宠是本地离线程序，更新源需要用户自己填 manifest.json 地址才有意义，
  // 实际使用中几乎没人配，却常驻一个定时器和一组 IPC。旧配置里的 update 字段
  // 由 normalizeSettings 主动 delete 掉，避免残留在 settings.json 里。
  stats: { keys: 0, pets: 0, sleeps: 0, bond: 0, date: '' }
};

const KEYBOARD_SOUNDS = {
  none:       { id: 'none',       name: '关闭' },
  blue:       { id: 'blue',       name: '青轴（清脆）' },
  red:        { id: 'red',        name: '红轴（轻柔）' },
  typewriter: { id: 'typewriter', name: '打字机' }
};

const SHORTCUT_LABELS = {
  save: ['ControlLeft', 'ControlRight'], copy: ['KeyC'], paste: ['KeyV'], backspace: ['Backspace']
};

module.exports = { BREEDS, ACTIONS, PERSONALITIES, DESK_THEMES, DEFAULT_SETTINGS, SHORTCUT_LABELS, KEYBOARD_SOUNDS };
