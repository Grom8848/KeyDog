# KeyDog v2.2.0：补齐 v2.1.0 遗留的 4 项

日期：2026-12-02 · 范围：模型资产 / 渲染适配层 / 输入看门狗 / 安装包签名

v2.1.0 的体检报告在 `docs/REVIEW-2.1.0.md`，末尾列了 4 项「未在本轮改动」。本轮的结论：
**3 项彻底解决，1 项（代码签名）打通了流程但受限于证书本身**。

| # | 遗留项 | 状态 | 一句话结论 |
|---|---|---|---|
| 1 | Live2D 模型只有 13 个参数，眉毛/舌头/步态/视线写入是 no-op | ✅ 已解决 | 重建为 22 个参数、25 层，五类语义全部可见 |
| 2 | `ALIASES` 里 headX/headY 方向相反，靠客户端反接轴 | ✅ 已解决 | 从模型端补平移自由度，客户端按标准语义直连 |
| 3 | 钩子被系统摘掉时子进程仍存活、主进程无法察觉 | ✅ 已解决 | 主进程用 `powerMonitor` 独立信号探测并自动恢复 |
| 4 | 安装包未签名，SmartScreen 提示 | ⚠️ 流程已通 | 三件产物均已签名，但自签名证书无法消除 SmartScreen |

---

## 一、模型参数：13 → 22，语义全部落地

旧模型只有 13 个参数，且**三个头部参数全是旋转**（`AngleX/Y/Z` 都只让头歪一下）。
这同时是第 1、2 两项的病根：无论 `ALIASES` 怎么映射，都表达不出「头跟着鼠标左右挪」。

### 做法

1. **加平移自由度**：在 `Rotation_Head` 外面套一层 `Warp_Head`（2×2 网格），
   `Rotation_Head` 挂进 warp。`ParamAngleX` 推网格横移 ±10 画布像素，`ParamAngleY` 纵移 ±8。
   因为整个头（含耳朵、眼睛、吻部）都在 warp 下，头移动时耳朵不会脱节。
2. **拆出可动零件**：虹膜、眉毛、舌头原本是眼睛/头/吻部图层里的像素，无法单独驱动。
   改 `tools/build-models.mjs` 的 `classify()`：**逐元素**打 `data-ly`（原来是遇到 `data-part`
   就把整棵子树刷成同一层），内层 `data-part` 覆盖外层；`pruneSvg()` 同步改成
   「子树里还藏着目标图层就把父节点降级为包裹层」。于是 `IrisL/IrisR/BrowL/BrowR/Tongue`
   各自成层，图层数 20 → 25。
3. **加四条腿**：`Rotation_HipL/HipR`（后腿）、`Rotation_ArmL/ArmR`（前腿，
   把上臂 + 前臂 + 手掌一起挂进去，否则只有被身体挡住的那截在动）。
4. **舌头**的可见性：SVG 里舌头是 `opacity=0` 靠每帧点亮，直接渲染图层会得到一张全透明图
   并被 `hasAlpha` 丢掉。构建时把该属性临时抬到 1，模型里用关键帧透明度 0→1 演「伸出来」。

### 验证

| 参数 | 极值下画面差异 | 差异重心 | 说明 |
|---|---|---|---|
| `ParamAngleX` ±30 | 9,022 / 9,032 px | (126,76) | 头部区域，方向正确 |
| `ParamAngleY` ±30 | 9,033 / 9,005 px | (123,80) | 同上 |
| `ParamAngleZ` 20 | 13,163 px | (129,70) | 倾斜 |
| `ParamEyeBallX/Y` 1 | 353 / 299 px | (126,79) | 双瞳 |
| `ParamBrowLAngle` 1 | 157 px | (98,58) | 左眉 |
| `ParamTongue` 1 | 204 px | (124,133) | 嘴部 |
| `ParamLegL` 1 | 443 px | (55,219) | 左后腿 |
| `ParamLegFL` 1 | 742 px | (87,205) | 左前腿 |
| `ParamTail` / `ParamEarL` / `ParamMouthOpenY` | 3,196 / 1,946 / 1,192 px | — | 回归确认未退化 |

- **分层完整性**：25 层按 `order.txt` 叠加后与原 SVG 逐像素比对——
  不透明像素 **140,324 对 140,324**（完全一致，无缺失/多余），差异仅抗锯齿边缘。
- **逐犬加载**：`tools/model-check.js` 18/18 就绪，画布 105,600 alpha 像素，
  `ParamAngleX=30` 后差异 7,264–11,020 像素。
- 构建脚本自带门禁：任何参数在极值下形变 <1px 会直接 `throw`，本轮 18 只全部通过。

## 二、`ALIASES` 方向：不是改映射，是把自由度做对

旧表是 `headX → ParamAngleY`、`headY → ParamAngleX`——客户端把轴反着接，来绕开「模型只有旋转」。

v2.2.0 起模型有真正的平移自由度，映射改回标准语义：

```js
headX: ['ParamAngleX', ...]   // 正 = 向右
headY: ['ParamAngleY', ...]   // 正 = 向下
headRot: ['ParamAngleZ', ...] // 正 = 顺时针
```

### 顺带挖出的真问题：量纲没换算

`dog.js` 写的是归一化值（约 -1~1），模型 `ParamAngleX` 的量程是 -30~30。
旧 `set()` 直接写 1.0，**只用了 3% 量程**——这才是「Live2D 下头几乎不动」的主因，
方向反接只是表象。

修法：适配层加 `UNIT` 表，角度类按度换算，其余保持 -1~1；同时把 `dog.js` 的归一化除数
从 12/12/20 改成 6/4/8（对齐 SVG 里真实的摆动幅度 5.6px / 4px / 8°），
让归一化的 ±1 正好等于模型满量程。

实测：`tools/follow-check.js` 把鼠标从狗左侧移到右侧，
头部区域画面差异从 **514 像素提升到 12,849 像素**，重心 (128,75) 落在头部。

## 三、钩子存活看门狗

Windows 会在回调超时后**静默摘掉**低级钩子：进程活着、stdout 正常，但一个事件都不再来。
v2.1.0 只能做到「丢 keyup 自愈」，摘钩这件事完全无感。

### 判据

用两条独立信号交叉验证：系统的「最后一次输入时刻」和「我们最后一次收到钩子事件」。

- 原生层（源码已就绪）：`GetLastInputInfo()` vs `LAST_HOOK_TICK`，沉默 >6s 判定失效，
  在原线程 `Unhook` + `SetWindowsHookExW` 重装，输出 `{"type":"hook","state":"reinstalled"}`。
- 主进程层（当前生效）：`powerMonitor.getSystemIdleTime() === 0` 且 8s 无事件 → 重启输入子进程。

### 关键实现点

看门狗用 `SetTimer` 挂在**安装钩子的同一线程**，消息由原 `GetMessageW` 循环取出。
低级钩子的回调只会送到安装它的线程，换线程重装等于把回调送到没有消息循环的地方——
这是这类自愈最容易踩的坑。

### 防误判

前台是管理员程序时，普通权限的钩子本来就收不到输入，会误判为失效。两层都做了退避：
原生层 3 次后标记 `degraded` 停止；主进程层 1 小时内最多 5 次，超限写日志并停止自动恢复。

### 本轮的约束

本机**没有可用的 C 链接器**（MinGW 与 MSVC 都不在，`cargo check` 能过但 `cargo build` 报
`linker x86_64-w64-mingw32-gcc not found`）。所以 `bin/keydog-input.exe` 仍是 v2.1.0 产物，
原生那层未进 exe；当前靠主进程那层兜底。拿到工具链后按 `INPUT.md` 的命令重编即可两层齐备，
两者不冲突。

## 四、安装包签名

### 做了什么

1. `package.json` 补签名配置：`publisherName`、`legalTrademarks`、
   `signingHashAlgorithms: ["sha256"]`、`rfc3161TimeStampServer`、`uninstallDisplayName`。
2. `tools/sign-build.mjs`（`npm run dist:signed`）：自动找证书（`CSC_LINK` 优先，
   否则用 `build/codesign/keydog.pfx`）→ 注入环境变量 → 打包 → 逐个产物验签 → 打印结论。
   没有证书时不假装成功，直接说明原因和补救方式。
3. `tools/make-cert.ps1`：一键生成自签名代码签名证书（含 `-Trust` 可选装入本机受信任根）。
4. 实际用 openssl 生成了自签名证书并打出了签名安装包。

### 结果

| 产物 | 大小 | 签名 |
|---|---|---|
| `dist/KeyDog Setup 2.2.0.exe` | 82,969,208 B | 已签名 |
| `dist/win-unpacked/KeyDog.exe` | 180,877,216 B | 已签名 |
| `.../bin/keydog-input.exe` | 280,992 B | 已签名 |

- 签名者：`CN=KeyDog Self-Signed, O=KeyDog, C=CN`，有效期至 2029-12-01
- 时间戳：`CN=DigiCert SHA256 RSA4096 Timestamp Responder 2026 1`（RFC3161 已生效，
  证书过期后签名仍然有效）
- SHA-256：`8862f91d720bd8052e65aa82f540c9238b46102d04bc2b5c4ae4c45c9d784448`

### 必须说清楚的限制

**自签名证书不能消除 SmartScreen。** 它只证明「文件由这个证书签过、未被篡改」，
而 Windows 不信任这个根证书，所以仍会提示「未知发布者」。要真正消除，只能买受信任的
代码签名证书（OV 需企业实名，EV 可较快建立声誉），然后：

```bash
CSC_LINK=<正式证书.pfx> CSC_KEY_PASSWORD=<密码> npm run dist:signed
```

这一步现在是**一条命令**，不需要再改代码。

---

## 五、顺带修掉的一个真 Bug

`live2d.js` 的 `draw()` **从不清帧缓冲**，每帧都往上一帧上叠。
不透明区域看不出，但半透明边缘（描边、毛发、阴影）会逐帧累积越来越实，
换姿势时还会留下上一帧残影；透明窗口下尤其明显。

这个问题是被参数标定过程暴露出来的：最初用 `readPixels` 逐参数比对，
发现「每个参数都变了几千像素」，追下去才确定是帧缓冲没清 + 读回不可靠。

修法：`draw()` 开头 `clearColor(0,0,0,0)` + `clear(COLOR|DEPTH)`。
同时把标定工具改成走真实截图（`capturePage`）比对，不再依赖 `readPixels`。

## 六、验证汇总

| 项目 | 命令 | 结果 |
|---|---|---|
| 语法 | `node --check` × main/live2d/dog/settings/preload | 通过 |
| 静态 | `node verify.js` | 全部通过 |
| 模型构建 | `node tools/build-models.mjs` | 18/18，25 层 / 22 参数，参数形变门禁全过 |
| 逐犬加载 | `electron tools/model-check.js` | 18/18，`bad: []` |
| 参数实测 | `electron tools/param-check.js shiba` | 14 组全部 >40px 差异 |
| 跟随链路 | `electron tools/follow-check.js shiba` | 12,849px，重心在头部 |
| 渲染后端 | `electron tools/renderer-smoke.js` | 8/8 |
| 桌宠冒烟 | `electron tools/dog-smoke.js` | `live2d:true`，`ERRORS []` |
| 设置页 | `electron tools/settings-smoke.js` | `RENDERER_CONTROL ok:true`，`ERRORS []` |
| 音频 | `electron tools/audio-smoke.js` | 39/39 |
| Rust | `cargo check --target x86_64-pc-windows-gnu` | 通过（仅链接器缺失，未能产出 exe） |
| 打包 | `npm run dist:signed` | 3 件产物全部签名 |

## 七、仍然存在的限制

1. **`bin/keydog-input.exe` 未重编**：本机无 C 链接器，原生层看门狗与 v2.2.0 的 Rust 改动
   都在源码里等编译。主进程层的看门狗已覆盖该能力。
2. **SmartScreen 仍会提示**：自签名证书的固有限制，需要正式证书。
3. **眉毛用位移而非旋转**：细长条网格旋转会在两端拉锯齿，位移更干净，但幅度感略弱。
4. **`ALIASES` 里的 `bodyX` / `bodyY` 仍无对应参数**：模型只有 `ParamBodyAngleZ` 一个身体自由度，
   这两条写入是 no-op（`dog.js` 也没在写）。
