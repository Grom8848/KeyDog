#!/usr/bin/env node
// KeyDog → 真正的 Live2D Cubism .moc3 资产构建脚本
// 用法: node tools/build-models.mjs [--only shiba,husky] [--keep-work]
// 依赖: Mochi Maker CLI 与 svg-raster (sharp + linkedom)。
// 用环境变量 MOCHI_MAKER_PATH / SVG_RASTER_PATH 指定目录，或放在仓库同级 .tools/ 下。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = path.join(ROOT, 'models');
const TOOLS = path.join(ROOT, 'tools');
const reqRoot = createRequire(path.join(ROOT, 'package.json'));
const { resolveExternal } = reqRoot('./tools/external-deps.cjs');
const MOCHI = resolveExternal('Mochi-Maker', 'MOCHI_MAKER_PATH');
const CLI = path.join(MOCHI, 'packages/cli/dist/main.js');
const SVG_RASTER = resolveExternal('svg-raster', 'SVG_RASTER_PATH');

const reqRaster = createRequire(path.join(SVG_RASTER, 'package.json'));
const reqMochi = createRequire(path.join(MOCHI, 'package.json'));
const sharp = reqRaster('sharp');
const { DOMParser } = reqRaster('linkedom');
// 必须用 XML 模式解析：HTML 解析器会把 linearGradient / clipPath 小写成
// lineargradient / clippath，导致渐变填充与裁剪全部失效（只剩描边）。
const parseSvg = (s) => ({ document: new DOMParser().parseFromString(s, 'image/svg+xml') });
const { Project } = reqMochi('./packages/api/dist/index.js');

// ---- 加载 KeyDog 的犬种规格与绘制器 ----
global.window = {};
reqRoot(path.join(ROOT, 'renderer/dog-art.js'));
const Art = global.window.KeyDogArt;
const BREEDS = reqRoot(path.join(ROOT, 'shared/spec.js')).BREEDS;
const BREED_IDS = Object.keys(BREEDS);

const CANVAS = 512;
const VB = 240;
const SCALE = CANVAS / VB;
const px = (n) => +(n * SCALE).toFixed(2);

// 图层从下到上的绘制顺序（对应原 SVG 中的文档顺序）
const LAYER_ORDER = [
  'Shadow', 'ArmLBack', 'ArmRBack', 'Tail', 'Body', 'HipL', 'HipR', 'Collar',
  'CheekL', 'CheekR'
];
const EAR_FRONT = ['flop', 'long'];

function layerOrderFor(breedId) {
  const front = EAR_FRONT.includes(Art.BREEDS[breedId]?.ears);
  return [
    ...LAYER_ORDER,
    ...(front ? ['Head', 'EarLFront', 'EarRFront'] : ['EarLBack', 'EarRBack', 'Head']),
    // v2.2.0：虹膜 / 眉毛 / 舌头拆成独立图层，才能各自绑参数（视线、挑眉、吐舌）。
    // 顺序必须贴着它们原本所在的图层，否则会盖住眼睑或吻部。
    'BrowL', 'BrowR',
    'Muzzle', 'Tongue',
    'EyeL', 'IrisL', 'EyeR', 'IrisR',
    'ArmLFront', 'ArmRFront', 'PawL', 'PawR'
  ];
}

function partLayer(part, cls, earFront) {
  // v2.2.0：嵌套在眼睛 / 头部 / 吻部里的可动零件。
  // classify 现在逐个元素打标记，内层 data-part 会覆盖外层，所以这三个能独立成层。
  if (part === 'irisL') return 'IrisL';
  if (part === 'irisR') return 'IrisR';
  if (part === 'browL') return 'BrowL';
  if (part === 'browR') return 'BrowR';
  if (part === 'tongue') return 'Tongue';
  if (part === 'armL') return cls.includes('leg-fl') ? 'ArmLBack' : 'ArmLFront';
  if (part === 'armR') return cls.includes('leg-fr') ? 'ArmRBack' : 'ArmRFront';
  if (part === 'chest') return 'Body';
  if (part === 'earL') return earFront ? 'EarLFront' : 'EarLBack';
  if (part === 'earR') return earFront ? 'EarRFront' : 'EarRBack';
  return part.charAt(0).toUpperCase() + part.slice(1);
}

// 为 SVG 中的每个元素标注所属图层；未标注的是需要保留的 wrapper（含 defs）
function classify(svg, breedId) {
  const doc = parseSvg(svg);
  const rig = doc.document.querySelector('g.rig');
  if (!rig) throw new Error('renderDog 输出中没有 g.rig');
  const earFront = EAR_FRONT.includes(Art.BREEDS[breedId]?.ears);

  const walk = (node, context) => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();
      const cls = child.getAttribute('class') || '';
      const part = child.getAttribute('data-part');
      // v2.2.0：只给「当前这个元素」打标记，不再整棵子树一遍刷。
      // 旧实现遇到 data-part 就把整棵子树标成同一层，导致眼睛里的虹膜、头里的眉毛、
      // 吻部里的舌头永远只是外层图层的一部分像素，没法单独绑参数（视线/挑眉/吐舌全废）。
      // 现在内层 data-part 覆盖外层，pruneSvg 再把跨层的父节点降级成包裹层。
      let layer = context;
      let next = context;

      if (part) {
        layer = partLayer(part, cls, earFront);
        next = layer;
      } else if (cls.includes('fx-dog') || cls.includes('key-pop') || cls.includes('zzz') || tag === 'rect') {
        layer = 'FX'; // 动作特效默认透明，不进模型
        next = 'FX';
      } else if (cls.includes('collar-g')) {
        layer = 'Collar'; next = 'Collar';
      } else if (cls.includes('muzzle-g')) {
        layer = 'Muzzle'; next = 'Muzzle';
      } else if (cls.includes('body-g')) {
        next = 'Body';
      } else if (cls.includes('head-g')) {
        next = 'Head';
      } else if (cls.includes('cheek-g')) {
        next = 'Cheek';
      } else if (tag === 'g') {
        next = context; // wrapper：保留变换，继续向下分发
      }

      child.setAttribute('data-ly', layer);
      walk(child, next);
    }
  };
  walk(rig, 'Shadow');
  const names = new Set(
    Array.from(doc.document.querySelectorAll('[data-ly]'))
      .map((e) => e.getAttribute('data-ly'))
  );
  // 必须在同一份已标注的 DOM 上序列化，否则重新解析原始 svg 会丢失 data-ly
  return { names, classifiedSvg: doc.document.documentElement.toString() };
}

function pruneSvg(classifiedSvg, name) {
  const doc = parseSvg(classifiedSvg);
  // 从深到浅处理：目标图层以外的元素删掉，但「子树里还藏着目标图层」的父节点要留着当包裹层，
  // 否则虹膜 / 眉毛 / 舌头这种嵌在别层里的零件会跟着父节点一起被删掉。
  const all = Array.from(doc.document.querySelectorAll('[data-ly]'));
  for (let i = all.length - 1; i >= 0; i--) {
    const el = all[i];
    if (el.getAttribute('data-ly') === name) continue;
    if (el.querySelector(`[data-ly="${name}"]`)) {
      el.removeAttribute('data-ly');
      continue;
    }
    el.remove();
  }
  const root = doc.document.documentElement;
  // 显式给根节点尺寸：原 SVG 只有 viewBox，没有 width/height 时不同栅格化器
  // 会按各自的默认尺寸输出，导致分层图与画布比例不一致。
  root.setAttribute('width', String(CANVAS));
  root.setAttribute('height', String(CANVAS));
  root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return root.toString();
}

async function hasAlpha(buf) {
  const { data } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += 4) if (data[i] > 8) return true;
  return false;
}

// ---- CLI 封装 ----
function parseJsonLoose(s) {
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i >= 0 && j > i) {
    try { return JSON.parse(s.slice(i, j + 1)); } catch { /* ignore */ }
  }
  return null;
}
function cli(args, { allowFail = false } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args, '--json'], {
    cwd: MOCHI, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024
  });
  const out = r.stdout || '';
  const err = r.stderr || '';
  if (r.status !== 0 && !allowFail) {
    throw new Error(`CLI ${args.slice(0, 2).join(' ')} 失败 (${r.status}): ${err.slice(0, 800)} | ${out.slice(0, 800)}`);
  }
  return { status: r.status, out, err, json: parseJsonLoose(out) };
}
function writeCommands(file, cmds) {
  fs.writeFileSync(file, cmds.map((c) => JSON.stringify(c)).join('\n') + '\n', 'utf8');
}
function runCommands(project, file, label) {
  return cli(['run', project, file, '--label', label]);
}

// ---- 参数与绑定 ----
// v2.2.0：补齐原先只有名没有实现的语义。
// 说明：AngleX / AngleY 现在驱动头部「平移」（warp），AngleZ 才是倾斜 —— 这是 2D 骨骼模型的
// 标准做法。旧版三个参数都只让头歪一下，客户端不管怎么映射都对不上「左右跟手 / 上下点头」。
const PARAM_DEFS = [
  ['ParamAngleX', -30, 30, 0, [-30, 0, 30]],
  ['ParamAngleY', -30, 30, 0, [-30, 0, 30]],
  ['ParamAngleZ', -30, 30, 0, [-30, 0, 30]],
  ['ParamBodyAngleZ', -12, 12, 0, [-12, 0, 12]],
  ['ParamEarL', -1, 1, 0, [-1, 0, 1]],
  ['ParamEarR', -1, 1, 0, [-1, 0, 1]],
  ['ParamTail', -1, 1, 0, [-1, 0, 1]],
  ['ParamEyeLOpen', 0, 1, 1, [0, 1]],
  ['ParamEyeROpen', 0, 1, 1, [0, 1]],
  ['ParamBlink', 0, 1, 0, [0, 1]],
  ['ParamMouthOpenY', 0, 1, 0, [0, 1]],
  ['ParamPawL', -1, 1, 0, [-1, 0, 1]],
  ['ParamPawR', -1, 1, 0, [-1, 0, 1]],
  // v2.2.0 新增
  ['ParamEyeBallX', -1, 1, 0, [-1, 0, 1]],   // 视线左右
  ['ParamEyeBallY', -1, 1, 0, [-1, 0, 1]],   // 视线上下
  ['ParamBrowLAngle', -1, 1, 0, [-1, 0, 1]], // 挑眉
  ['ParamBrowRAngle', -1, 1, 0, [-1, 0, 1]],
  ['ParamLegL', -1, 1, 0, [-1, 0, 1]],       // 后腿
  ['ParamLegR', -1, 1, 0, [-1, 0, 1]],
  ['ParamLegFL', -1, 1, 0, [-1, 0, 1]],      // 前腿
  ['ParamLegFR', -1, 1, 0, [-1, 0, 1]],
  ['ParamTongue', 0, 1, 0, [0, 1]]           // 吐舌
];
const EXPORTED_PARAMS = PARAM_DEFS.map((p) => p[0]);

// 头部平移的自由度：warp 覆盖整个头（含耳朵），AngleX/Y 各推 ±10 / ±8 画布像素
const HEAD_WARP = { x: px(56) - px(120), y: px(34) - px(197), w: px(128), h: px(130) };
const HEAD_SHIFT_X = 10;
const HEAD_SHIFT_Y = 8;

function baseCommands(breedId, layerNames) {
  const has = (n) => layerNames.includes(n);
  const m = (n) => `@mesh:ArtMesh_${n}`;
  const c = [];
  for (const [id, min, max, def, keys] of PARAM_DEFS) {
    c.push({ name: 'param.create', args: { exportId: id, min, max, default: def, keys } });
  }
  c.push({
    name: 'meta.setStandardGroups',
    args: {
      eyeBlink: ['@param:ParamEyeLOpen', '@param:ParamEyeROpen'],
      lipSync: ['@param:ParamMouthOpenY']
    }
  });

  // 变形器：身体 → 头 → 耳；尾巴挂在身体下
  const bodyOrigin = { x: px(120), y: px(197) };
  c.push({ name: 'deformer.createRotation', args: { exportId: 'Rotation_Body', origin: bodyOrigin } });
  // v2.2.0：头部外面再包一层 warp，专门负责「平移」。
  // 旋转器只能绕原点转，做不出「头跟着鼠标左右挪」；warp 的网格点可以直接位移。
  c.push({
    name: 'deformer.createWarp',
    args: {
      exportId: 'Warp_Head', parent: '@rot:Rotation_Body', rows: 2, cols: 2,
      rect: { x: HEAD_WARP.x, y: HEAD_WARP.y, width: HEAD_WARP.w, height: HEAD_WARP.h }
    }
  });
  c.push({
    name: 'deformer.createRotation',
    args: {
      exportId: 'Rotation_Head', parent: '@rot:Rotation_Body',
      origin: { x: +(px(120) - bodyOrigin.x).toFixed(2), y: +(px(150) - bodyOrigin.y).toFixed(2) }
    }
  });
  // 把整个头部（含耳朵、眼睛、吻部）挂到平移层下面：头挪的时候耳朵跟着走，不会脱节
  c.push({ name: 'deformer.reparent', args: { target: '@rot:Rotation_Head', parent: '@warp:Warp_Head' } });
  c.push({
    name: 'deformer.createRotation',
    args: {
      exportId: 'Rotation_Tail', parent: '@rot:Rotation_Body',
      origin: { x: +(px(190) - bodyOrigin.x).toFixed(2), y: +(px(204) - bodyOrigin.y).toFixed(2) }
    }
  });
  for (const side of ['L', 'R']) {
    c.push({
      name: 'deformer.createRotation',
      args: {
        exportId: `Rotation_Ear${side}`, parent: '@rot:Rotation_Head',
        origin: {
          x: +(px(side === 'L' ? 80 : 160) - px(120)).toFixed(2),
          y: +(px(70) - px(150)).toFixed(2)
        }
      }
    });
  }

  // v2.2.0：四条腿各给一个旋转器，步态才能真的摆起来（旧版 legL/R、legFL/FR 是空写）
  // 前腿要把「上臂(ArmLBack) + 前臂(ArmLFront) + 手掌(PawL)」挂在同一个旋转器下，
  // 否则只有被身体挡住的那截在动，画面上几乎看不出来。
  const LEG_PIVOTS = {
    L: { id: 'Rotation_HipL', mesh: 'HipL', x: 69, y: 206 },
    R: { id: 'Rotation_HipR', mesh: 'HipR', x: 171, y: 206 },
    FL: { id: 'Rotation_ArmL', mesh: 'ArmLBack', x: 102, y: 198 },
    FR: { id: 'Rotation_ArmR', mesh: 'ArmRBack', x: 138, y: 198 }
  };
  const LEG_OF_MESH = {
    HipL: 'L', HipR: 'R',
    ArmLBack: 'FL', ArmRBack: 'FR', ArmLFront: 'FL', ArmRFront: 'FR',
    PawL: 'FL', PawR: 'FR'
  };
  for (const [k, p] of Object.entries(LEG_PIVOTS)) {
    if (!has(p.mesh)) continue;
    c.push({
      name: 'deformer.createRotation',
      args: {
        exportId: p.id, parent: '@rot:Rotation_Body',
        origin: { x: +(px(p.x) - bodyOrigin.x).toFixed(2), y: +(px(p.y) - bodyOrigin.y).toFixed(2) }
      }
    });
  }

  const reparent = [];
  const bodyMeshes = ['Body', 'HipL', 'HipR', 'Collar', 'ArmLBack', 'ArmRBack', 'ArmLFront', 'ArmRFront', 'PawL', 'PawR'];
  for (const n of bodyMeshes) if (has(n)) {
    const legKey = LEG_OF_MESH[n];
    reparent.push([n, legKey ? `@rot:${LEG_PIVOTS[legKey].id}` : '@rot:Rotation_Body']);
  }
  const headMeshes = ['Head', 'CheekL', 'CheekR', 'Muzzle', 'EyeL', 'EyeR', 'BrowL', 'BrowR', 'Tongue', 'IrisL', 'IrisR'];
  for (const n of headMeshes) if (has(n)) reparent.push([n, '@rot:Rotation_Head']);
  if (has('Tail')) reparent.push(['Tail', '@rot:Rotation_Tail']);
  for (const side of ['L', 'R']) {
    const n = has(`Ear${side}Front`) ? `Ear${side}Front` : `Ear${side}Back`;
    if (has(n)) reparent.push([n, `@rot:Rotation_Ear${side}`]);
  }
  for (const [n, d] of reparent) {
    c.push({ name: 'mesh.reparent', args: { target: m(n), deformer: d } });
  }

  // 身体摆动
  if (has('Body')) {
    c.push({ name: 'rig.addBinding', args: { target: '@rot:Rotation_Body', parameter: '@param:ParamBodyAngleZ', keys: [-12, 0, 12] } });
    c.push({ name: 'keyform.set', args: { target: '@rot:Rotation_Body', cell: { '@param:ParamBodyAngleZ': -12 }, values: { angle: -5 } } });
    c.push({ name: 'keyform.set', args: { target: '@rot:Rotation_Body', cell: { '@param:ParamBodyAngleZ': 12 }, values: { angle: 5 } } });
  }
  // 头部：AngleZ 倾斜；AngleX / AngleY 走上面的 warp 做平移（v2.2.0）
  if (has('Head')) {
    c.push({ name: 'rig.addBinding', args: { target: '@rot:Rotation_Head', parameter: '@param:ParamAngleZ', keys: [-30, 0, 30] } });
    c.push({ name: 'keyform.set', args: { target: '@rot:Rotation_Head', cell: { '@param:ParamAngleZ': -30 }, values: { angle: -10 } } });
    c.push({ name: 'keyform.set', args: { target: '@rot:Rotation_Head', cell: { '@param:ParamAngleZ': 30 }, values: { angle: 10 } } });
    // 平移：9 个格子（AngleX × AngleY 各 3 档）全部显式写出，避免插值出空洞
    c.push({ name: 'rig.addBinding', args: { target: '@warp:Warp_Head', parameter: '@param:ParamAngleX', keys: [-30, 0, 30] } });
    c.push({ name: 'rig.addBinding', args: { target: '@warp:Warp_Head', parameter: '@param:ParamAngleY', keys: [-30, 0, 30] } });
    const rest = [];
    for (let r = 0; r < 3; r++) {
      for (let col = 0; col < 3; col++) {
        rest.push([+(HEAD_WARP.x + (HEAD_WARP.w * col) / 2).toFixed(2), +(HEAD_WARP.y + (HEAD_WARP.h * r) / 2).toFixed(2)]);
      }
    }
    for (const kx of [-30, 0, 30]) {
      for (const ky of [-30, 0, 30]) {
        const dx = (kx / 30) * HEAD_SHIFT_X;
        const dy = (ky / 30) * HEAD_SHIFT_Y;
        c.push({
          name: 'keyform.set',
          args: {
            target: '@warp:Warp_Head',
            cell: { '@param:ParamAngleX': kx, '@param:ParamAngleY': ky },
            values: { grid: rest.map(([x, y]) => [+(x + dx).toFixed(2), +(y + dy).toFixed(2)]) }
          }
        });
      }
    }
  }
  // 尾巴
  if (has('Tail')) {
    c.push({ name: 'rig.addBinding', args: { target: '@rot:Rotation_Tail', parameter: '@param:ParamTail', keys: [-1, 0, 1] } });
    c.push({ name: 'keyform.set', args: { target: '@rot:Rotation_Tail', cell: { '@param:ParamTail': -1 }, values: { angle: -18 } } });
    c.push({ name: 'keyform.set', args: { target: '@rot:Rotation_Tail', cell: { '@param:ParamTail': 1 }, values: { angle: 18 } } });
  }
  // 双耳
  for (const side of ['L', 'R']) {
    const layer = has(`Ear${side}Front`) ? `Ear${side}Front` : `Ear${side}Back`;
    if (!has(layer)) continue;
    const p = `@param:ParamEar${side}`;
    c.push({ name: 'rig.addBinding', args: { target: `@rot:Rotation_Ear${side}`, parameter: p, keys: [-1, 0, 1] } });
    c.push({ name: 'keyform.set', args: { target: `@rot:Rotation_Ear${side}`, cell: { [p]: -1 }, values: { angle: -16 } } });
    c.push({ name: 'keyform.set', args: { target: `@rot:Rotation_Ear${side}`, cell: { [p]: 1 }, values: { angle: 16 } } });
  }
  // 四条腿：v2.2.0 新增。旧版 legL / legR / legFL / legFR 在模型里根本不存在，写进去等于丢弃，
  // 所以 Live2D 模式下狗永远不动腿（只有 SVG 会走）。
  const LEG_BIND = {
    L: { param: 'ParamLegL', deg: 8 },
    R: { param: 'ParamLegR', deg: 8 },
    FL: { param: 'ParamLegFL', deg: 9 },
    FR: { param: 'ParamLegFR', deg: 9 }
  };
  for (const [k, b] of Object.entries(LEG_BIND)) {
    const p = LEG_PIVOTS[k];
    if (!p || !has(p.mesh)) continue;
    const ref = `@rot:${p.id}`;
    const pr = `@param:${b.param}`;
    c.push({ name: 'rig.addBinding', args: { target: ref, parameter: pr, keys: [-1, 0, 1] } });
    c.push({ name: 'keyform.set', args: { target: ref, cell: { [pr]: -1 }, values: { angle: -b.deg } } });
    c.push({ name: 'keyform.set', args: { target: ref, cell: { [pr]: 1 }, values: { angle: b.deg } } });
  }
  // 把未编辑的关键帧标记为已确认，消除 lint 警告
  for (const r of ['Rotation_Body', 'Rotation_Head', 'Rotation_Tail', 'Rotation_EarL', 'Rotation_EarR',
    'Rotation_HipL', 'Rotation_HipR', 'Rotation_ArmL', 'Rotation_ArmR']) {
    c.push({ name: 'rig.fillMissing', args: { target: `@rot:${r}` } });
  }
  c.push({ name: 'project.setExportSettings', args: { mocVersion: 'auto', atlasSize: 1024, fileStem: breedId } });
  return c;
}

function meshPositions(project, name) {
  const r = cli(['get', project, `@mesh:ArtMesh_${name}`]);
  if (!r.json || !r.json.rig || !r.json.rig.keyforms) throw new Error(`无法读取 mesh ${name} 的顶点`);
  return r.json.rig.keyforms[0].positions;
}
function vertexSets(positions, fraction) {
  const ys = positions.map((p) => p[1]);
  const min = Math.min(...ys), max = Math.max(...ys);
  const cut = min + (max - min) * fraction;
  return {
    upper: positions.map((p, i) => (p[1] <= cut ? i : -1)).filter((i) => i >= 0),
    lower: positions.map((p, i) => (p[1] >= cut ? i : -1)).filter((i) => i >= 0)
  };
}

function detailCommands(project, layerNames) {
  const has = (n) => layerNames.includes(n);
  const m = (n) => `@mesh:ArtMesh_${n}`;
  const c = [];
  for (const side of ['L', 'R']) {
    const n = `Eye${side}`;
    if (!has(n)) continue;
    const pos = meshPositions(project, n);
    const { upper } = vertexSets(pos, 0.45);
    if (!upper.length) continue;
    const target = m(n);
    const pOpen = `@param:ParamEye${side}Open`;
    const pBlink = '@param:ParamBlink';
    // 必须两个绑定都加完再编辑关键帧：rig.addBinding 会用已有关键帧填充新轴，
    // 先编辑再绑定会丢失编辑。
    c.push({ name: 'rig.addBinding', args: { target, parameter: pOpen, keys: [0, 1] } });
    c.push({ name: 'rig.addBinding', args: { target, parameter: pBlink, keys: [0, 1] } });
    for (const [o, b] of [[0, 0], [0, 1], [1, 1]]) {
      c.push({ name: 'mesh.moveVertices', args: { target, cell: { [pOpen]: o, [pBlink]: b }, vertices: upper, offset: [0, 34] } });
    }
  }
  if (has('Muzzle')) {
    const pos = meshPositions(project, 'Muzzle');
    const { lower } = vertexSets(pos, 0.6);
    if (lower.length) {
      c.push({ name: 'rig.addBinding', args: { target: m('Muzzle'), parameter: '@param:ParamMouthOpenY', keys: [0, 1] } });
      c.push({ name: 'mesh.moveVertices', args: { target: m('Muzzle'), cell: { '@param:ParamMouthOpenY': 1 }, vertices: lower, offset: [0, 14] } });
    }
  }
  for (const side of ['L', 'R']) {
    const n = `Paw${side}`;
    if (!has(n)) continue;
    const pos = meshPositions(project, n);
    if (!pos.length) continue;
    const all = pos.map((_, i) => i);
    const p = `@param:ParamPaw${side}`;
    c.push({ name: 'rig.addBinding', args: { target: m(n), parameter: p, keys: [-1, 0, 1] } });
    c.push({ name: 'mesh.moveVertices', args: { target: m(n), cell: { [p]: -1 }, vertices: all, offset: [0, 4] } });
    c.push({ name: 'mesh.moveVertices', args: { target: m(n), cell: { [p]: 1 }, vertices: all, offset: [0, -18] } });
  }
  // v2.2.0：虹膜（视线）、眉毛（挑眉）、舌头（吐舌）—— 三个新拆出来的图层。
  for (const side of ['L', 'R']) {
    const n = `Iris${side}`;
    if (!has(n)) continue;
    const pos = meshPositions(project, n);
    if (!pos.length) continue;
    const target = m(n);
    const pX = '@param:ParamEyeBallX', pY = '@param:ParamEyeBallY';
    c.push({ name: 'rig.addBinding', args: { target, parameter: pX, keys: [-1, 0, 1] } });
    c.push({ name: 'rig.addBinding', args: { target, parameter: pY, keys: [-1, 0, 1] } });
    for (const kx of [-1, 0, 1]) {
      for (const ky of [-1, 0, 1]) {
        const dx = kx * px(2.6), dy = ky * px(2.2);
        c.push({
          name: 'keyform.set',
          args: {
            target, cell: { [pX]: kx, [pY]: ky },
            values: { positions: pos.map(([x, y]) => [+(x + dx).toFixed(2), +(y + dy).toFixed(2)]) }
          }
        });
      }
    }
  }
  for (const side of ['L', 'R']) {
    const n = `Brow${side}`;
    if (!has(n)) continue;
    const pos = meshPositions(project, n);
    if (!pos.length) continue;
    const target = m(n);
    const pr = `@param:ParamBrow${side}Angle`;
    // 眉毛用「整体上下位移」代替旋转：细长条上做旋转会在两端拉出锯齿
    c.push({ name: 'rig.addBinding', args: { target, parameter: pr, keys: [-1, 0, 1] } });
    for (const v of [-1, 1]) {
      const dy = -v * px(2.2);
      c.push({
        name: 'keyform.set',
        args: { target, cell: { [pr]: v }, values: { positions: pos.map(([x, y]) => [+x.toFixed(2), +(y + dy).toFixed(2)]) } }
      });
    }
  }
  if (has('Tongue')) {
    const pos = meshPositions(project, 'Tongue');
    if (pos.length) {
      const target = m('Tongue');
      const pr = '@param:ParamTongue';
      // 舌头在 SVG 里是 opacity=0 藏起来的，模型里用关键帧透明度演出「伸出来」的过程
      c.push({ name: 'rig.addBinding', args: { target, parameter: pr, keys: [0, 1] } });
      c.push({ name: 'keyform.set', args: { target, cell: { [pr]: 0 }, values: { opacity: 0 } } });
      c.push({
        name: 'keyform.set',
        args: {
          target, cell: { [pr]: 1 },
          values: { opacity: 1, positions: pos.map(([x, y]) => [+x.toFixed(2), +(y + px(3)).toFixed(2)]) }
        }
      });
    }
  }
  return c;
}

// 用 Mochi2D evaluate 验证每个参数在极端值下确实产生形变
async function verifyDeform(project) {
  const p = await Project.open(project);
  try {
    const bounds = (r) => Object.fromEntries(r.drawables.map((d) => [d.id, d.bounds]));
    const base = bounds(await p.evaluate({ parameters: {} }));
    const shifts = {};
    for (const [id, min, max] of PARAM_DEFS) {
      let best = 0;
      for (const v of [min, max]) {
        const r = bounds(await p.evaluate({ parameters: { [id]: v } }));
        for (const [k, b] of Object.entries(r)) {
          const o = base[k];
          if (!o) continue;
          const d = Math.max(
            Math.abs(b.minX - o.minX), Math.abs(b.minY - o.minY),
            Math.abs(b.maxX - o.maxX), Math.abs(b.maxY - o.maxY)
          );
          if (d > best) best = d;
        }
      }
      shifts[id] = +best.toFixed(2);
    }
    return shifts;
  } finally {
    await p.close();
  }
}

// ---- 单只狗构建 ----
async function buildBreed(breedId, keepWork) {
  // 每次使用全新的工作目录，避免任何批量删除（环境的安全钩子会拦截 recursive rm）
  const work = path.join(TOOLS, '.work', `${breedId}-${Date.now()}`);
  const layersDir = path.join(work, 'layers');
  const project = path.join(work, `${breedId}.mochi`);
  const dest = path.join(MODELS, breedId);
  fs.mkdirSync(layersDir, { recursive: true });
  fs.mkdirSync(dest, { recursive: true });

  // 1) renderDog → 分层 PNG
  // 舌头在 SVG 里默认 opacity=0（靠 dog.js 每帧点亮）。渲染图层时必须临时抬到 1，
  // 否则这一层是纯透明，hasAlpha 会把它丢掉，模型里就永远没有舌头。
  const svg = Art.renderDog({
    breed: breedId, id: breedId, coat: 0, belly: 1,
    eye: '#3a2a1a', collar: '#d94f4f', blush: true
  }).replace('data-part="tongue" opacity="0"', 'data-part="tongue" opacity="1"');
  const { names, classifiedSvg } = classify(svg, breedId);
  const order = layerOrderFor(breedId).filter((n) => names.has(n));
  const written = [];
  for (const name of order) {
    const layerSvg = pruneSvg(classifiedSvg, name);
    if (process.env.DEBUG_LAYERS) fs.writeFileSync(path.join(layersDir, `${name}.svg`), layerSvg, 'utf8');
    const buf = await sharp(Buffer.from(layerSvg), { density: 96 })
      .resize(CANVAS, CANVAS).png().toBuffer();
    if (!(await hasAlpha(buf))) continue;
    fs.writeFileSync(path.join(layersDir, `${name}.png`), buf);
    written.push(name);
  }
  fs.writeFileSync(path.join(layersDir, 'order.txt'), written.map((n) => `${n}.png`).join('\n') + '\n', 'utf8');
  if (written.length < 10) throw new Error(`图层过少: ${written.join(',')}`);

  // 2) 建项目 + 导入分层图
  cli(['new', project, '--canvas', `${CANVAS}x${CANVAS}`, '--ppu', String(CANVAS), '--origin', `${CANVAS / 2},${CANVAS / 2}`]);
  cli(['import', project, layersDir, '--spacing', '14']);

  // 3) 骨架 / 参数 / 绑定
  const cmd1 = path.join(work, 'rig.jsonl');
  writeCommands(cmd1, baseCommands(breedId, written));
  runCommands(project, cmd1, 'Base rig');

  const cmd2 = path.join(work, 'details.jsonl');
  writeCommands(cmd2, detailCommands(project, written));
  runCommands(project, cmd2, 'Face & paws');

  // 4) evaluate 形变验证
  const shifts = await verifyDeform(project);
  const dead = Object.entries(shifts).filter(([, v]) => v < 1).map(([k]) => k);
  if (dead.length) throw new Error(`参数未产生形变: ${dead.join(',')}`);

  // 5) 验证 + 导出
  const val = cli(['validate', project, '--export']);
  const exp = cli(['export', project, '--out', dest, '--stem', breedId, '--atlas', '1024', '--force']);
  const report = exp.json || {};

  // 5) 整理纹理到 textures/（保留导出器原始目录，避免破坏 model3.json 引用）
  const atlasDir = path.join(dest, `${breedId}.1024`);
  const texDir = path.join(dest, 'textures');
  fs.mkdirSync(texDir, { recursive: true });
  // 清掉上一次构建可能留下的多余纹理页（逐文件删除，不做批量递归删除）
  for (const f of fs.readdirSync(texDir)) {
    if (f.toLowerCase().endsWith('.png')) fs.unlinkSync(path.join(texDir, f));
  }
  if (fs.existsSync(atlasDir)) {
    for (const f of fs.readdirSync(atlasDir)) {
      if (f.toLowerCase().endsWith('.png')) fs.copyFileSync(path.join(atlasDir, f), path.join(texDir, f));
    }
  }

  const files = fs.readdirSync(dest).filter((f) => !f.startsWith('.'));
  const moc = path.join(dest, `${breedId}.moc3`);
  const size = fs.existsSync(moc) ? fs.statSync(moc).size : 0;
  if (!size) throw new Error('导出后没有 .moc3');

  return {
    breedId, size, layers: written, files, shifts,
    validate: val.status === 0,
    loadCheck: report.loadCheck || report.load || report.report?.loadCheck || null,
    warnings: report.warnings || report.problems || []
  };
}

async function main() {
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf('--only');
  const keepWork = args.includes('--keep-work');
  let ids = BREED_IDS;
  if (onlyIdx >= 0 && args[onlyIdx + 1]) {
    const set = new Set(args[onlyIdx + 1].split(',').map((s) => s.trim()).filter(Boolean));
    ids = BREED_IDS.filter((id) => set.has(id));
  }
  fs.mkdirSync(MODELS, { recursive: true });
  fs.mkdirSync(TOOLS, { recursive: true });

  let manifest = {};
  const results = [];
  const failures = [];
  for (const id of ids) {
    process.stdout.write(`[build] ${id} … `);
    try {
      const r = await buildBreed(id, keepWork);
      results.push(r);
      manifest[id] = {
        model: `${id}/${id}.moc3`,
        model3: `${id}/${id}.model3.json`,
        cdi3: `${id}/${id}.cdi3.json`,
        textures: fs.readdirSync(path.join(MODELS, id, 'textures'))
          .filter((f) => f.endsWith('.png')).map((f) => `${id}/textures/${f}`),
        layers: r.layers,
        parameters: [...EXPORTED_PARAMS],
        moc3Bytes: r.size
      };
      console.log(`OK (${r.size} B, ${r.layers.length} 层)`);
    } catch (e) {
      failures.push({ id, reason: String(e && e.message || e) });
      console.log(`FAIL: ${String(e && e.message || e).slice(0, 300)}`);
    }
  }

  // 增量更新 manifest：--only 时保留其它犬种的记录
  const manifestPath = path.join(MODELS, 'manifest.json');
  if (fs.existsSync(manifestPath) && ids.length !== BREED_IDS.length) {
    try {
      const old = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      manifest = { ...old, ...manifest };
    } catch { /* ignore */ }
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const lines = [
    '# KeyDog Live2D 模型构建报告',
    '',
    `犬种总数: ${BREED_IDS.length}；本次构建: ${ids.length}；成功: ${results.length}；失败: ${failures.length}`,
    '',
    '## 成功模型',
    '',
    '| 犬种 | moc3 大小 | 图层数 | validate --export |',
    '|---|---:|---:|---|',
    ...results.map((r) => `| ${r.breedId} | ${r.size} B | ${r.layers.length} | ${r.validate ? '通过' : '未通过'} |`),
    '',
    '## 参数（所有模型一致，实际导出）',
    '',
    EXPORTED_PARAMS.map((p) => `- ${p}`).join('\n'),
    '',
    '## 形变验证（Mochi2D evaluate；各参数极端值下 drawable 包围盒最大位移，px）',
    '',
    '| 参数 | 最小 | 最大 |',
    '|---|---:|---:|',
    ...EXPORTED_PARAMS.map((p) => {
      const vals = results.map((r) => r.shifts[p]).filter(Number.isFinite);
      return `| ${p} | ${vals.length ? Math.min(...vals).toFixed(1) : '-'} | ${vals.length ? Math.max(...vals).toFixed(1) : '-'} |`;
    }),
    '',
    '## 失败项',
    '',
    ...(failures.length ? failures.map((f) => `- ${f.id}: ${f.reason}`) : ['无']),
    ''
  ];
  fs.writeFileSync(path.join(MODELS, 'BUILD_REPORT.md'), lines.join('\n'), 'utf8');
  console.log(`\n完成: ${results.length}/${ids.length}，manifest: ${manifestPath}`);
  if (failures.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
