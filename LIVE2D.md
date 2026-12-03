# KeyDog v2.0 — Live2D + Rust 重构说明

## v2.1.0 修复（2026-12-02）

| 问题 | 说明 |
|---|---|
| Live2D 模式动画全停 | `dog.js` 的 `sq` 声明在 `if (N.rig)` 块内，Live2D 写出端在块外引用 → 每帧 `ReferenceError`。已提到块外，并给整段参数写入加 try/catch |
| 换犬种后狗消失 | 静息快照的 `<img>` 随 `el.innerHTML` 被丢弃但变量未清，进静息时藏 SVG 却显示游离节点。已改为重建时清空、进静息时校验 `isConnected` |
| 上下文泄漏 | `DogModel.destroy()` 只删纹理；现补 `release()` + `WEBGL_lose_context`，反复换装不再攒上下文 |
| 每帧分配 | `draw()` 里复用 `CubismMatrix44 / CubismViewMatrix` 实例 |
| 改色对 Live2D 无效 | 新增 `dogs[].renderer`（`auto`/`live2d`/`svg`）：`auto` 下只要动过颜色（毛色/眼睛/项圈/腮红/分区色）就自动切 SVG，颜色立刻可见；也可在设置页或狗右键菜单强制锁定某一后端 |

完整清单见 `docs/REVIEW-2.1.0.md`。

## 架构

```
Rust 低级键鼠钩子 (native/keydog-input)
  └─ stdout NDJSON → main.js 拆包
      ├─ key-down  {label,key,keycode,ctrl,meta,shift,alt,time}  ← 载荷与 v1.8.1 完全一致
      └─ mouse-pos {x,y}（按窗口 bounds 换算）
          ↓
renderer/dog.js —— 19 个动作的弹簧数值只算一次（原有逻辑保留）
          ├─ Live2D 模式：写 Cubism 参数 → WebGL 绘制（renderer/live2d.js）
          └─ SVG 回退：写 transform/opacity（原 dog-art.js 骨架）
```

- **模型**：`models/<breed>/<breed>.moc3` + `model3.json` + `cdi3.json` + 图集，18 犬种。
- **资源打包**：`renderer/models.bundle.js` 由 `tools/pack-models.mjs` 生成，把模型内嵌为 base64。
  Electron 的 `file://` 页面用 `fetch` 读本地文件会触发 CORS，内嵌后可零配置离线运行。
- **静息省电**：`enterStill()` 在 Live2D 模式下取 `canvas.toDataURL()` 作快照，停 JS 循环；
  其余交互/气泡/音效/设置沿用 v1.8.1 实现。

## 模型构建的两个坑（已修复）

1. **SVG 必须用 XML 解析器，不能用 HTML 解析器。**
   `linkedom` 的 `parseHTML` 会把 `linearGradient` / `clipPath` 小写成
   `lineargradient` / `clippath`，导致所有渐变填充失效（只剩描边）、裁剪失效
   （裁剪图形变成可见的圆环）。`tools/build-models.mjs` 现用
   `new DOMParser().parseFromString(svg, 'image/svg+xml')`。
2. **分层根节点要显式写 width/height。**
   原 SVG 只有 `viewBox`，不同栅格化器默认尺寸不同，会让分层图与 512 画布比例错位。

判断分层是否正确的最快办法：把 `tools/.work/<breed>-*/layers/*.png` 按 `order.txt`
顺序合成一张图，必须与 `renderer/breed/<breed>.svg` 渲染结果一致。

## 参数映射

模型参数名由 `renderer/live2d.js` 的 `ALIASES` 做别名匹配，实际清单见 `models/manifest.json`。

### v2.2.0：22 个参数，语义全部落地

| 语义 | 模型参数 | 量纲 | 驱动的变形器 / 网格 |
|---|---|---|---|
| 头左右 | `ParamAngleX` | -30~30（度） | `Warp_Head` 网格整体横移（±10 画布像素） |
| 头上下 | `ParamAngleY` | -30~30（度） | `Warp_Head` 网格整体纵移（±8） |
| 头倾斜 | `ParamAngleZ` | -30~30（度） | `Rotation_Head` 绕脖子旋转（±10°） |
| 身体摇摆 | `ParamBodyAngleZ` | -12~12 | `Rotation_Body` |
| 尾巴 | `ParamTail` | -1~1 | `Rotation_Tail`（±18°） |
| 双耳 | `ParamEarL/R` | -1~1 | `Rotation_EarL/R`（±16°） |
| 眨眼 | `ParamEyeLOpen/ROpen`、`ParamBlink` | 0~1 | 眼睑上缘顶点位移 |
| 视线 | `ParamEyeBallX/Y` | -1~1 | `IrisL/IrisR` 网格位移（±2.6 / ±2.2 画布像素） |
| 挑眉 | `ParamBrowLAngle/RAngle` | -1~1 | `BrowL/BrowR` 网格上下位移（±2.2） |
| 张嘴 | `ParamMouthOpenY` | 0~1 | 吻部下缘顶点位移 |
| 吐舌 | `ParamTongue` | 0~1 | `Tongue` 网格透明度 0→1 + 下移 |
| 前爪 | `ParamPawL/R` | -1~1 | `PawL/PawR` 网格上下位移 |
| 后腿 | `ParamLegL/R` | -1~1 | `Rotation_HipL/HipR`（±8°） |
| 前腿 | `ParamLegFL/FR` | -1~1 | `Rotation_ArmL/ArmR`（±9°，含上臂+前臂+手掌） |

**量纲约定（`renderer/live2d.js` 的 `UNIT`）**：渲染层写入的是归一化语义值（约 -1~1），
适配层负责乘上量纲——角度类参数按「度」写（30 / 30 / 30 / 12），其余保持 -1~1。
v2.1.0 之前没有这层换算，往 -30~30 的参数里写 1.0，实际只用了 3% 量程，这是
「Live2D 下头几乎不跟手」的真正原因。

**方向约定**：`AngleX` 正 = 向右、`AngleY` 正 = 向下、`AngleZ` 正 = 顺时针。
v2.1.0 旧表把 headX 映射到 `ParamAngleY`、headY 映射到 `ParamAngleX`（客户端反接轴），
v2.2.0 起模型端把自由度做对，`ALIASES` 按标准语义直连。

## 重建命令

```bash
# 1) 从现有 SVG 分层生成 18 个 moc3（需要 .tools/Mochi-Maker）
node tools/build-models.mjs

# 2) 打包模型资源到 renderer/models.bundle.js
node tools/pack-models.mjs

# 3) 编译 Rust 输入监听（需要 MinGW-w64 与 x86_64-pc-windows-gnu）
CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=<gcc.exe 绝对路径> \
  cargo build --release --target x86_64-pc-windows-gnu --manifest-path native/keydog-input/Cargo.toml
cp native/keydog-input/target/x86_64-pc-windows-gnu/release/keydog-input.exe bin/

# 4) 静态验证与启动
node verify.js
npm start
```

## Cubism 运行时版本（重要）

- Framework：`Live2D/CubismWebFramework` 标签 `5-r.5`，用 esbuild 打成
  `renderer/cubism/cubism.bundle.js`（全局 `CubismRuntime`）。
- Core：必须来自官方 SDK 包 `CubismSdkForWeb-5-r.5.zip` 的 `Core/live2dcubismcore.min.js`
  （自报 Core **6.0.1**）。官方 CDN `cubism.live2d.com/sdk-web/cubismcore/` 上是 **5.1.0**，
  与 R5 框架不兼容（`csmGetMocVersion` 签名与模型对象 API 都变了），不要替换。
- `compat.js` / `cubismmoc.js` 内的兼容补丁只在 Core 缺字段时生效，不影响匹配版本。

## 许可证

- Cubism Core：Live2D 专有软件许可（Redistributable Code），随包分发需遵守 Live2D 条款。
- Cubism Web Framework：Live2D Open Software License。
- Mochi Maker：MIT；生成的 `.moc3` 由本项目 SVG 造型转换而来。

## 验证记录（2026-12-02 实测）

| 项目 | 结果 |
|---|---|
| 模型生成 | 18/18 成功，`.moc3` 合计 1,259,584 B（64.3–71.6 KB/只），各 **25 个 ArtMesh 图层**（v2.2.0 新增 IrisL/IrisR/BrowL/BrowR/Tongue） |
| 参数 | 每只 **22 个**：上表全部；v2.2.0 新增 `ParamEyeBallX/Y`、`ParamBrowLAngle/RAngle`、`ParamLegL/R`、`ParamLegFL/FR`、`ParamTongue` |
| 适配层映射 | 22 个语义全部命中模型（含 gazeX/gazeY/browL/browR/legL/legR/legFL/legFR/tongue） |
| 形变验证 | 8 组姿态（rest/look/tilt/ears/tail/blink/paw/mouth）像素哈希两两不同，证明参数真的驱动网格 |
| 逐犬渲染 | `electron tools/model-check.js`：18/18 加载就绪，画布 105,600 个 alpha 像素，`ParamAngleX=30` 后差异 7,264–11,020 像素 |
| 参数实测 | `electron tools/param-check.js shiba`：14 组参数各推到极值，画面差异 157–13,163 像素，无一为 0 |
| 跟随链路 | `electron tools/follow-check.js shiba`：鼠标左→右，头部区域差异 12,849 像素，重心 (128,75) 落在头部 |
| 打包版实测 | `dist/win-unpacked/KeyDog.exe` 中 dog.html 画布 360×305，60,792 像素含 alpha，画面与原 SVG 造型一致 |
| 输入链路 | Rust exe 在打包版内以 `app.asar.unpacked/bin/keydog-input.exe` 启动并持续存活；主进程 `key-down` 广播到渲染层收包正常（载荷 8 字段不变） |
| 静态验证 | `node verify.js` 全部通过；`node --check` 覆盖 main/live2d/dog/js |
| 安装包 | `dist/KeyDog Setup 2.2.0.exe`，82,969,208 B，SHA-256 `8862f91d720bd8052e65aa82f540c9238b46102d04bc2b5c4ae4c45c9d784448`（已 Authenticode 签名，见 `docs/REVIEW-2.2.0.md`） |

> 说明：系统级按键注入在本机被安全策略拦截，Rust 钩子的真实按键路径以其 `--selftest`
> （走同一套序列化代码）+ 进程存活验证为准；主进程→渲染层的 IPC 已用调试端口实测收包。

## 已知限制

- 眉毛用的是「整体上下位移」而不是旋转：细长条网格做旋转会在两端拉出锯齿（视觉上不如位移干净）。
- 16 分区换色（`partColors`）对 Live2D 无效：颜色已烘焙进贴图，改色只在 SVG 回退模式生效。

