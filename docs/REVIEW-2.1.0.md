# KeyDog v2.1.0 全面体检与改造记录

日期：2026-12-02 · 范围：主进程 / 渲染层 / Live2D 适配层 / 设置页 / 资源与打包

## 结论

| 维度 | 结论 |
|---|---|
| 致命 Bug | 1 个：Live2D 模式下每帧抛 `ReferenceError: sq is not defined`，参数写不进去、动画全停 |
| 严重 Bug | 2 个：静息快照失效（换犬种/改色后狗会消失）、「恢复默认外观」会连性格与动作一起重置 |
| 体验缺陷 | 6 处（穿透状态无托盘开关、托盘左键行为、加狗重载全部窗口、右键菜单信息过期、页脚悬空、无全局快捷键） |
| 性能 | 设置页 DOM 从约 5.5k 节点降到 **333**；改一次颜色不再重建 18 只 SVG；Live2D 不再每帧新建矩阵 |
| 静态验证 | `node verify.js` 全部通过（含 18 犬种 SVG / 模型清单 / 骨架结构） |
| 运行验证 | 真实窗口：默认配色 `live2d=true`、模型加载 1.1s；本机当前配置改过毛色，`auto` 下正确落到 `svg=true`（改色真的生效了），静息快照连通，无渲染进程异常输出，无崩溃日志 |

## 一、修的 Bug

| # | 严重度 | 位置 | 现象 | 根因 | 修法 |
|---|---|---|---|---|---|
| 1 | 致命 | `renderer/dog.js` frame() | Live2D 模式下狗不动了，控制台每帧一条 `ReferenceError: sq is not defined` | `sq` 声明在 `if (N.rig)` 块内，Live2D 写出端在块外引用 | 把 `const sq = A.squash.x` 提到应用段顶部；整段 Live2D 写入加 try/catch，单参数失败不再带崩整帧 |
| 2 | 严重 | `renderer/dog.js` applyConfig/enterStill | 换犬种或改配色后，约 2.6 秒静息时狗会「消失」（窗口空白，点得到但看不见） | `el.innerHTML` 重建 DOM 后 `snapImg` 变量仍指向已被丢弃的旧 `<img>`，进静息时藏起 SVG、却把游离节点当快照显示 | 重建时清空 `snapImg`；进静息时校验 `snapImg.isConnected`，不在文档里就重建 |
| 3 | 严重 | `renderer/settings.js` resetAppearance | 点「恢复默认外观」，性格、反应开关、动作开关、活跃度一起被重置成默认 | 用 `Object.assign(d, 整只默认狗)`，把非外观字段一并覆盖 | 只重置外观白名单字段（毛色/配色/眼睛/项圈/腮红/体型/透明度） |
| 4 | 中 | `renderer/live2d.js` destroy() | 反复换犬种/改外观后，新模型可能黑屏；内存持续上涨 | 只删纹理，模型、渲染器、WebGL 上下文都留着（上下文上限约 16 个） | `release()` 释放渲染器 + `WEBGL_lose_context` 主动回收 + 清空矩阵缓存 |
| 5 | 中 | `main.js` 提醒引擎 | 22:30 催睡一次，00:10 又催一次（跨零点重复） | 用「当天日期」做去重 key，零点换天就重置 | 凌晨 0–4 点归到「前一晚」的 key |
| 6 | 中 | `main.js` showDogMenu | 改完设置后右键菜单里动作勾选、名字仍是建窗时的旧值 | 菜单闭包捕获的是旧的 `dog` 对象 | 打开菜单时按 id 取实时配置 |
| 7 | 中 | `main.js` saveSettings | 断电/崩溃卡在写盘中间会把整份配置写空，直接回到默认狗 | 直接 `writeFileSync` 覆盖 | 临时文件 + 原子 rename，并保留 `settings.json.bak`，读取失败自动回退备份 |
| 8 | 中 | `main.js` settings-update | 设置页开着时拖狗/敲键盘，任何一次改动都会把统计数、狗位置、更新状态打回旧快照 | 整份 draft 回写，没有区分「谁拥有这个字段」 | 统计、更新状态、每只狗的位置一律以主进程为准 |
| 9 | 轻 | `main.js` rebuildDogs | 拖完立刻改体型，窗口会跳回上一次保存的位置 | 位置有 400ms 防抖，重建时读到的还是旧值 | 重建前先把当前真实位置写回配置 |
| 10 | 轻 | `native/keydog-input` | 按 Caps Lock，屏幕小键盘上的 Caps 键不亮 | 虚拟键码写成 `0x2A`，Caps 实际是 `VK_CAPITAL(0x14)`，一直落到 `Key` 兜底 | 改成 0x14，重新编译 `bin/keydog-input.exe` |
| 11 | 轻 | `native/keydog-input` | 极端情况下某个键「按了没反应」，到重启才恢复 | 钩子偶发丢 keyup，按下表永远停在 true，后续 down 全被当成自动重复吞掉 | 同一键超过 1.5s 仍在收 down 就重新发一次按下沿 |
| 12 | 轻 | `native/keydog-input` | 鼠标移动时 CPU 占用偏高 | 系统回调可达 1000Hz，每个像素都序列化一行 JSON 走管道，主进程再逐行解析 | 节流到 ~60Hz（16ms），与桌宠 30fps 的跟随动画匹配 |

## 二、体验改进

| 项 | 改动 |
|---|---|
| 托盘 | 新增「鼠标穿透」「显示小键盘」开关。原先开了穿透只能回设置页关，而穿透状态下狗身上点不动，容易误以为卡死 |
| 托盘左键 | 改为弹出同一个菜单（桌宠没有主窗口，点一下只开设置页像点错了）；悬停提示区分「已隐藏」 |
| 全局快捷键 | `Ctrl+Alt+K` 显示/隐藏，`Ctrl+Alt+S` 打开设置；被全屏窗口盖住时不用去翻托盘 |
| 右键菜单 | 顶部显示当前狗名；新增「回右下角」「大小（小/默认/大）」「只留这只」；「置顶」状态改为持久化 |
| 拖动 | 拖拽位移合并到一帧发一次（原来 120Hz 鼠标就是 120 次 IPC + 120 次原生 setPosition）；被拎起来时缩爪、轻微侧倾并轻晃 |
| 多狗 | 加一只狗只补建它的窗口，不再把其余狗全部销毁重开（每只省一次 5MB 模型加载）；设置页新增「归位」 |
| 系统页 | 补上快捷键说明；开机自启改用 Electron 官方接口（注册表 Run 项），PowerShell 被策略禁用时自动回退启动文件夹 |
| 首次启动 | 第一次运行会冒一句「右键有菜单，摸摸头试试~」，只出现一次 |
| 设置页 | 页脚「撤销 / 完成」固定贴底（原先内容不满一屏时悬在半空）；补 `:focus-visible` 焦点样式 |
| 稳定性 | 主进程 `uncaughtException` / `unhandledRejection` 落盘到 `%APPDATA%/KeyDog/keydog.log`，打包后也能查问题 |
| 渲染方式 | 新增可切换后端：`自动`（改过颜色走 SVG，否则 Live2D）/ `骨骼 Live2D` / `经典 SVG`。设置页「狗狗」页有卡片，狗右键菜单也有同一组单选项，切换即时生效、不用重开窗口 |

## 三、性能优化

| 项 | 数据 / 做法 |
|---|---|
| 设置页犬种网格 | 18 个内联 SVG（291 节点/只，约 5.2k 节点）改为 18 个 `<img src="breed/x.svg">`：整页节点 **5.5k → 333**，每次提交表单不再重建 5k 节点 |
| Live2D 绘制 | 每帧 `new CubismMatrix44()` + `new CubismViewMatrix()` 改为复用实例，空闲时少两次分配 |
| Live2D 上下文 | 换犬种时真正回收上下文，长时间挂机/反复换装不再累积显存 |
| 按键广播 | 桌宠隐藏或窗口不可见时直接跳过 IPC 广播（隐藏时渲染层本来就停了循环） |
| 托盘 | 版本检查、跳过更新改为「签名变了才重建」，不再每 6 小时让托盘图标闪一下 |
| 拖拽 | 位移按帧合并，IPC 次数从「每个 pointermove」降到「每帧一次」 |
| 键鼠管道 | 鼠标移动事件从最高 1000 行/秒降到 ≤60 行/秒，主进程 JSON 解析量随之下降一个数量级 |
| Live2D 上下文 | 换犬种时真正回收上下文，长时间挂机 / 反复换装不再累积显存 |

## 四、验证记录

| 验证 | 命令 / 方式 | 结果 |
|---|---|---|
| 语法 | `node --check` × main / preload / dog / settings / live2d | 通过 |
| 静态 | `node verify.js` | 全部通过 |
| Live2D 加载 | `electron tools/shot.js after-l2d l2d` | `L2D_LOAD_OK 1165ms`，`live2dOn=true`，无异常输出 |
| 静息快照 | `electron tools/shot.js after-still still` | 改配置重建后 `still=true`、`snapConnected=true`、SVG 隐藏、快照显示，画面有狗 |
| 真实窗口 | `KEYDOG_SHOT=1 electron .` | 改过毛色的配置 `svg=true`（颜色可见）；默认配色 `live2d=true`、画布 317×268；均为 60 个键帽、窗口 330×383 |
| Rust 输入 | `node native/keydog-input/selftest.js` | `PASS exit=0 lines=8`，8 行事件全部解析通过 |
| 输入模块 | `cargo build --release --target x86_64-pc-windows-gnu --offline` | 编译通过，`bin/keydog-input.exe` 273408 B / SHA-256 `391b20d9…8962` |
| 崩溃日志 | `%APPDATA%/KeyDog/keydog.log` | 不存在（无未捕获异常） |
| 设置页 | `electron tools/shot.js after-settings settings` | 18 张缩略图正常，节点 333 |
| 渲染后端 | `electron tools/renderer-smoke.js` | 7 组用例全过：`auto` 在默认配色走 canvas / 改过毛色·分区·眼睛走 SVG，`live2d` 锁定后即使改色仍走 canvas，`svg` 锁定恒为 SVG，非法值回落 `auto`；连续 3 次重建模型每次都 `ready`，证明上下文回收有效 |
| 渲染控件 | `electron tools/settings-smoke.js` | `RENDERER_CONTROL ok:true`：默认 `auto` 显示「当前用骨骼」，锁定骨骼后改毛色提示文案立即变为「改色看不见」，切回 `auto` 生效后端显示「经典（SVG）」 |
| 打包 | `electron-builder --win` | `dist/KeyDog Setup 2.1.0.exe` 82,824,586 B，SHA-256 `442842761398b20f284aea9c9fc03d9656af10c998ca89834da7774529535a0f`；`win-unpacked` 直接启动 25s 无崩溃、无 `keydog.log` |

## 五、已知限制（未在本轮改动）

> **v2.2.0 已处理**：下面第 1 条（模型参数缺失）、第 2 条（ALIASES 方向）已解决，
> 第 6 条（钩子无法感知）已由主进程看门狗补上。详见 `docs/REVIEW-2.2.0.md`。

1. **Live2D 模型只有 13 个参数**：`browL/R`、`legL/R`、`gazeX/Y`、`tongue` 写入是 no-op，所以眉毛、舌头、单腿步态、视线在 Live2D 模式下不参与变形（SVG 回退模式完整）。
2. **16 分区换色对 Live2D 无效**：颜色烘焙在贴图里，只有 SVG 回退模式能看到。已用「渲染方式」解决——`自动` 下只要动过颜色就自动切到 SVG，设置页和右键菜单都写明当前后端，不再出现「调了半天没变化」。
3. **`ALIASES` 里 headX→ParamAngleY、headY→ParamAngleX** 与 Cubism 常规语义（X=左右偏转、Y=俯仰）相反。用参数标定脚本测过，这个模型对各角度的响应都很小（平移配准 0px），肉眼难以判定，故未改动，避免把原本调好的方向改坏。
4. **萨摩耶/阿拉斯加的毛尖**：造型里的绒毛尖会飘在轮廓外，SVG 与 Live2D 都这样，属于原画设计，未改。
5. `dist/` 已重新打出 2.1.0 安装包（含更新后的 `bin/keydog-input.exe`）；仍沿用 electron-builder 默认的 NSIS 配置，没有做签名，Windows 首次运行会有 SmartScreen 提示。
6. 低级钩子若被系统因为回调超时摘掉，子进程仍然存活、心跳正常，主进程无法察觉——目前只做了「丢 keyup 自愈」，没有做钩子存活探测。

## 六、建议的下一步

1. 给 Live2D 模型补 `ParamLegL/R`、`ParamEyeBallX/Y` 两组参数（`tools/build-models.mjs` 里加权重），让步态与视线在 Live2D 下也生效。
2. 若要长期运营，把 `settings.json` 的 .bak 做成「保留最近 3 份 + 时间戳」，方便回滚到更早的配置。
