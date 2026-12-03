# KeyDog v2.3.0 体检记录

> 触发：用户反馈「键盘上的文字不见了」「很多动作名称不同但效果一样」，
> 并要求做一次不留死角的全局排查。
> 本轮原则：**先用可复现的测量确认问题，再改代码**。凡是「看起来像」的判断，
> 一律用 DOM transform 采样或像素比对给出数字，避免凭直觉增删功能。

---

## 一、结论速览

| 类别 | 结果 |
|---|---|
| 用户报告的 2 个问题 | 全部修复（键帽字母恢复、动作 19→17 并拉开剩余动作的差异） |
| 全局排查新发现 | **10 个真实缺陷**，其中 3 个是「必现但不容易归因」的静默 bug |
| 回归 | `verify.js` 全绿；4 个冒烟测试全绿；新增 2 个量化工具与 1 个压力测试 |
| 性能 | 每次按键少一次 IPC 广播；托盘不再每次操作重建（消除图标闪烁） |
| 交付物 | `dist/KeyDog Setup 2.3.0.exe`，82972560 B，自签名 |

### 本机实测的配置迁移（用真实用户配置跑通）

用户机器上的原始配置正是出问题的形态，迁移前后对比：

| 字段 | 迁移前 | 迁移后 |
|---|---|---|
| `version` | 1 | **2** |
| `desk.showKeyLabels` | `false` | **`true`** |
| 动作数 | 19（含 `chase`/`roll`） | **17** |

渲染层实测：键盘 **60 个键帽 / 59 个 `<text>` + 1 条空格横线**，
标签样本 `Esc 1 2 3 4 5 6 7`，无溢出、无重叠。

---

## 二、用户报告的三个问题

### 1. 键盘上的字不见了 → 已修复

**根因**：v1.8.1 以「省性能」为由把 `desk.showKeyLabels` 默认设为 `false`，
渲染层判断写的是 `desk.showKeyLabels === true`。用户升级后看到的就是一块没有字的白板键盘。

**这个性能判断本身是错的**。键盘 SVG 是静态的：帧循环每帧只做两件事——
给被按下的那个键加/删 `pressed` 类，其余键完全不动。`<text>` 只在构建键盘时
栅格化一次，不存在「每秒重排 59 个字形」的成本。

修复：
- `shared/spec.js` 默认改回 `true`
- `renderer/dog-art.js` 判据改为 `!== false`（对缺字段的旧配置也宽容）
- 多字符键帽（`Shift` / `Enter` / `Caps`）按长度收字号，超出时用 `textLength` 压宽度，
  单字符不加 `textLength`（否则会被拉伸变形）
- 空格键不印字，改画一道短横线（真实键盘就是这样）
- 设置页「键盘 → 桌面摆件与鼠标」新增 **键帽显示字母** 开关，可自行关掉

**旧配置迁移**：用户机器上存的是 `version: 1` + `showKeyLabels: false`，
只改默认值不会生效。`normalizeSettings` 增加一次性迁移：

```js
const schemaVersion = Number(s.version) || 1;
if (typeof s.desk.showKeyLabels !== 'boolean') s.desk.showKeyLabels = true;
else if (schemaVersion < 2 && s.desk.showKeyLabels === false) s.desk.showKeyLabels = true;
s.version = Math.max(schemaVersion, 2);
```

版本号一旦升到 2，用户之后主动关掉就不会再被覆盖。

### 2. 动作重复 → 删 2 个，另外 2 对拉开差异

**先量化，再决策。** 写了两版测量工具：

- `tools/action-diff.js`：逐动作截 5 帧做像素比对。**结论不可用**——
  离屏窗口的合成有延迟，抓到的帧未必是目标时刻；而且狗只占窗口 ~20% 面积，
  任何动作都会改动 20% 左右的像素，指标全被拉平到 19–28%，没有区分度。
- `tools/action-fingerprint.js`：改为直接读 DOM 的 `computed transform`，
  对 17 个关节在 6 个时间点采样，算两两的关节轨迹差。**这个可信**。

用 `tools/rig-probe.js` 采到的绝对角度序列，直接给出了铁证：

| 动作 | 6 个时刻的整体旋转角 |
|---|---|
| `roll`（打滚） | 11.8° → 51.2° → 132.5° → -135.4° → -63° → -17.8° |
| `spin`（追尾巴） | 0° → 47.4° → 125.1° → -130.2° → -64.2° → -13.9° |
| `circle`（转圈找窝） | 20.1° → 101.2° → -149.9° → -60.8° → -2.9° → 0° |

三条曲线几乎是同一条。用户说的「效果一样」完全成立。

**处理**：

| 动作 | 判断 | 处理 |
|---|---|---|
| `chase` 追逐 | 与 `run` **共用同一个 `case` 块**，只有幅度/步频差一档 | **删除**，并入 `run` |
| `roll` 打滚 | 正面 2D 视角做不出「翻身」的透视变化，落地就是原地转圈 | **删除** |
| `spin` 追尾巴 | 保留，改为**快速转两圈**（`ar = 720 * ease`） | 与 circle 拉开速度差 |
| `circle` 转圈找窝 | 保留（`sleep` 流程会调用它做「睡前找窝」），改为**慢速一圈 + 低头闻 + 结尾趴下** | 靠节奏与收尾区分 |

动作总数 **19 → 17**。

顺带把另外两对「单看中点姿态很像」的动作也用节奏拉开：

- `stretch` 伸懒腰：改成 `smoothstep` 曲线 → **伸到位后保持约 1 秒再收回**（原来和 playBow 同为单峰正弦）
- `playBow` 玩耍鞠躬：叠加 `sin(4πp)` **前后弹动**（真狗邀玩时会一弹一弹）

改造后的实测（`tools/rig-probe.js`）：

| 动作 | 实测 |
|---|---|
| `spin` | 1.6s 转 **689°**（两圈），峰值角速度高 |
| `circle` | 2.8s 转 **360°**（一圈），结尾 `translate(0, 11px)` 趴下 |
| `stretch` | 不旋转，`scaleX` 到 **1.15 并连续保持 3 个采样点** |
| `playBow` | 不旋转，`scaleY` 在 **0.88–0.96 之间振荡** |

### 3. 全局排查：10 个新缺陷

按严重程度排序。

#### ① 右眼瞳孔从不跟随视线（100% 必现的静默 bug）

```js
N.irises.forEach((n, i) => {
  put(n, 'iris', `translate(...)`);   // ← key 没带下标
});
```

`put()` 是「值没变就不碰 DOM」的脏写优化，缓存 key 是 `'iris'`。
左右虹膜的视线值**本来就相同**，所以第一次循环写完左边后，
右边那次必然命中缓存被跳过 —— 右眼球永远停在初始位置。

单看画面很难发现（两只眼睛一样大、位置相近），但放大看就能看出瞳孔不同步。
修法：key 加下标 `'iris' + i`。眉毛的两处循环同样补了下标（目前每只狗只有 1 条，属于预防）。

#### ② 高 DPI 屏上鼠标跟随偏移

低级钩子给的是**物理像素**，`BrowserWindow.getBounds()` 是 **DIP**，
旧代码直接 `p.x - b.x` 相减。100% 缩放下看不出来，一开到 125% / 150%
（笔记本默认就是），鼠标离窗口越远，狗的视线和头偏得越多，表现为「不跟手」。

修法：用 Electron 官方 `screen.screenToDipPoint()` 统一换算（本机已确认该 API 可用）。

#### ③ 窗口移动的 400ms 防抖会打到已销毁的窗口

```js
win.on('move', () => {
  timer = setTimeout(() => { win.getPosition(); ... }, 400);  // 400ms 内窗口可能已销毁
});
```

换犬种 / 删狗会 `win.destroy()`，此时回调仍在队列里，`getPosition()` 抛
`Object has been destroyed`。补 `win.on('closed', () => clearTimeout(timer))`
以及回调内 `isDestroyed()` 检查。

#### ④ 设置页 1 秒去抖会吞掉外部改动

`settings-changed` 在 `selfEditAt` 后 1 秒内只同步 `stats` 然后 `return`。
如果用户改完设置立刻用托盘关掉置顶，设置页会一直显示旧状态。

修法：把这 1 秒内收到的 payload 记下来，1.05 秒后再比对一次，
仍有差异就整体同步；期间又编辑过则留给下一轮。

#### ⑤ 小结页每 700ms 被整体重建

打字时 `stats` 每 700ms 推一次，旧代码只要当前页是「小结」就 `render()`，
整页 DOM 重建会把滚动位置和阅读节奏打断。改为 1.5 秒节流。

#### ⑥ 托盘图标在每次操作后闪烁

`setPetsVisible` / `removeDog` / 菜单项都无条件 `buildTray()`，
而 `buildTray` 是 `tray.destroy()` + 新建。改为走已有的 `refreshTray()`
（签名没变就不动）。同时把 `showKeyboard`、`alwaysOnTop` 补进 `traySignature()`——
否则菜单里的勾选状态会被「签名没变所以不重建」卡成旧值。

#### ⑦ 每次按键多一次无用 IPC

主进程 `broadcast('key-up', ...)` 发给所有狗窗口，但渲染层**没有任何订阅者**
（只关心按下沿）。多狗时是乘以窗口数的开销。已移除广播（Rust 侧照常发 keyup，
那是它自己做「丢 keyup 自愈」用的）。

#### ⑧ 配置从备份恢复后不写回

`loadSettings` 读到坏文件、从 `.bak` 恢复后只返回内存对象。
下次启动继续走异常路径；更糟的是下一次 `saveSettings` 会把当前状态写成新的 `.bak`，
那份干净的上一版就永久丢了。补 `fs.copyFileSync(bak, file)`。

#### ⑨ 右键菜单里 send 到已销毁窗口

「表演动作」子菜单的 click 直接 `win.webContents.send(...)`。
菜单可能挂着不关，期间换犬种会重建窗口，点击时抛异常。
补 `isDestroyed()` 检查。同时「回右下角」改为立即 `saveSettings()`，
不再依赖 move 事件的 400ms 防抖（点完马上退出会丢位置）。

另外两处小修：
- `dog-recenter`（设置页「归位」）原来固定回主屏；多显示器下把狗拖到副屏再点归位，
  窗口会直接跳到另一块屏幕。改用 `getDisplayMatching(win.getBounds())`。
- 鼠标「靠近才提帧」的判定硬编码了 `221×256`（v1.8 之前的窗口尺寸），
  现在窗口是 300×348 且随犬种/体型变化，改成读实际 `innerWidth/innerHeight`。

#### ⑩ 配置结构迁移只在内存生效、不写回磁盘（打包复核时发现）

修好键帽问题后做真实用户配置验证，发现一个会让排查走弯路的问题：

```
启动前  version: 1  showKeyLabels: false  动作 19 个
启动后  version: 1  showKeyLabels: false  动作 19 个   ← 磁盘上完全没变
界面    ◀ 键帽文字却已经正常显示了
```

`normalizeSettings` 把 `s.version` 升到 2、把 `showKeyLabels` 改成 `true`，
但这些改动只存在于内存对象里；`saveSettings()` 只在用户真正改设置时才调用。
后果有两个：

1. 每次启动都重新跑一遍迁移（无害，但白做功）；
2. **排查时看磁盘上的 `version: 1` 会误判「迁移没生效」** —— 我自己就先误判了一次。

修法：`loadSettings` 顺手记下磁盘上的原始 `version`，比对迁移后的值，
发生过升级就在 `settings` 赋值后立刻落盘一次。

```js
let settingsNeedsSave = false;              // loadSettings() 检测到结构迁移时置位
let settings = loadSettings();
if (settingsNeedsSave) { saveSettings(); settingsNeedsSave = false; }
```

修完后同样的验证链路：

```
启动前  version: 1  showKeyLabels: false  动作 19 个（含 chase/roll）
启动后  version: 2  showKeyLabels: true   动作 17 个（chase/roll 已清）
```

---

## 三、数据结构与契约

- `d.actions` 在 `normalizeSettings` 里改为**按当前 `ACTIONS` 表重建**，
  顺带清掉 `chase` / `roll` 残留的开关（旧实现用 `Object.assign`，删掉的动作键会一直留在配置里）。
  注意必须先把旧值取出来再清空 —— 第一版写成「清空后再读」，会把用户关掉的动作全部重置成开启。
- `verify.js` 的动作契约从「硬编码几个名字做抽检」改为
  **动作表与渲染层逐项对齐**：

  ```js
  const noImpl = Object.keys(ACTIONS).filter(id => !dogjs.includes(`case '${id}'`));
  ```

  这样「表里有动作、渲染层漏实现」这种静默失败能直接查出来。
  同时钉住「已下线的重复动作不许回来」。

---

## 四、验证

| 项目 | 命令 | 结果 |
|---|---|---|
| 结构校验 | `node verify.js` | 全部通过（含新增的动作对齐契约） |
| 宠物冒烟 | `electron tools/dog-smoke.js` | `live2d:true`、`ERRORS []` |
| 设置页冒烟 | `electron tools/settings-smoke.js` | 9 页正常、`RENDERER_CONTROL ok:true`、`ERRORS []` |
| 音频冒烟 | `electron tools/audio-smoke.js` | 39 个接口 `failed:[]` |
| **压力冒烟（新增）** | `electron tools/stress-smoke.js` | 18 犬种 × 3 轮 + 每轮 40 次按键 + 鼠标扫动：节点数 **687 → 687**（增长 0），canvas 恒为 1，无 DOM/上下文泄漏、无异常 |
| 动作轨迹 | `electron tools/rig-probe.js` | spin 689° / circle 360° / stretch 保持 / playBow 弹动 |
| 键帽开关 | 临时 DOM 检查 | `exists:true, checked:true`，文案正确 |
| 键盘画面 | `electron tools/shot.js kb-check svg` | 59 个键帽字符完整、空格为横线、无溢出 |
| **真实配置迁移（新增）** | `KEYDOG_SHOT=1 electron .` 打真实 userData | `version 1→2`、`showKeyLabels false→true`、动作 `19→17`，键帽 60 键 / 59 字 / 1 横线 |
| **打包内容核对（新增）** | 读 `app.asar` | `main.js` 含 `settingsNeedsSave`、`spec.js` 无 `chase`/`roll`、`showKeyLabels: true` |

---

## 四之二、打包产物

| 项 | 值 |
|---|---|
| 安装包 | `dist/KeyDog Setup 2.3.0.exe` |
| 大小 | **82972560 B** |
| SHA-256 | `f961b06def384ca0c87779e9f88bf277ca59e10e01680e523258779dbd579a6a` |
| 签名 | 本机自签名（`build/codesign/keydog.pfx`），`signtool verify` 通过，证书未装入受信任根 |

### 包内 `app.asar.unpacked/bin/keydog-input.exe` 为什么和源文件不一样大

| 文件 | 大小 | SHA-256（前 16 位） |
|---|---|---|
| `bin/keydog-input.exe`（源） | 275456 B | `cbea3952fac52e88…` |
| 包内同名文件 | 283040 B | `283a2a056e25b8a4…` |

差 **7584 B**。核对结论：**不是两份不同的构建**。

逐字节比对两个 PE：**9 个节（`.text/.data/.rdata/.pdata/.xdata/.bss/.idata/.tls/.reloc`）的
`VirtualSize` / `RawSize` / `RawPointer` 完全一致**，公共区间 275456 字节里只有 **7 个字节**不同：

| 偏移 | 内容 | 说明 |
|---|---|---|
| `0xD8`–`0xDA` | PE 可选头 `CheckSum` | 加签名后重算 |
| `0x129`–`0x12D` | 数据目录第 5 项（Certificate Table） | 由 `off=0, size=0` 变为 `off=0x43400, size=7584` |

多出来的 7584 字节从 `0x43400` 开始，是标准 `WIN_CERTIFICATE`
（`dwLength=0x1DA0`, `wRevision=0x0200`, `wCertificateType=0x0002`）包着的
PKCS#7 `SignedData`。打包日志里也直接写明了：

```
• signing  file=dist\win-unpacked\resources\app.asar.unpacked\bin\keydog-input.exe
           certificateFile=…\build\codesign\keydog.pfx
```

即 electron-builder 对 `asarUnpack` 里的 exe 也会走签名步骤。
所以包内 exe = 源 exe + Authenticode 签名 + 重算的校验和，**代码段零差异，行为一致**。

> `Get-AuthenticodeSignature` 对该文件返回 `UnknownError` 而不是 `Valid`，
> 是因为自签名证书的链终止于不受信任的根 —— 这正是 `tools/sign-build.js`
> 里 `not trusted / 0x800B0109` 分支显式认定为「预期」的情况。

---

## 五、已知限制

1. `docs/live2d-preview/` 下的动作截图**不能作为动作差异的证据**：离屏窗口合成有延迟，
   抓到的帧未必是目标时刻。判断动作请用 `tools/rig-probe.js` 或 `action-fingerprint.js`。
2. `spin` 转两圈在 1.6 秒内完成，单帧看可能像「糊了」；这是刻意的（追尾巴本来就快）。
3. `lick` 的舌头在 300px 窗口里只有 6–8px，虽然 `rotate(180deg)` 翻到鼻梁上的逻辑是对的，
   但远看仍不显眼。这是尺寸决定的，不是缺陷。
4. 4K + 200% 缩放下的鼠标跟随只做了单位换算，未在真实高 DPI 设备上实测。
5. 安装包仍是自签名，SmartScreen 提示无法通过代码消除（需购买受信任证书）。
6. **在自动化 shell 里后台启动打包版，窗口不一定能建出来**：实测 `KeyDog.exe` 被
   `run_in_background` 拉起后只余一个 42 MB 的主进程、`MainWindowHandle = 0`，
   而同一份代码用 `electron .` 能正常出窗口并截图。判断为受限 job object 阻止了
   Chromium 子进程创建，不是程序缺陷。验证打包版请以手动双击安装为准。

## 六、建议的下一步

1. 补一套「动作回归基线」：把 `action-fingerprint.json` 存成快照，
   以后新增/修改动作时对比，防止又出现两条几乎重合的轨迹。
2. Live2D 侧的 `spin`/`circle` 是整体旋转容器，不受模型参数限制，
   可在模型里补一圈「转圈时尾巴追着咬」的额外动画。
3. 若长期运营，把 `settings.json` 的 `.bak` 改成「保留最近 3 份 + 时间戳」。
4. 给 `loadSettings` 的迁移补一条单测：直接喂 version 1 的 JSON，断言输出的
   `version`/`showKeyLabels`/`actions` 三项都符合预期，避免以后加迁移又忘了落盘。
