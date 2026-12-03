# KeyDog 输入层（Rust 原生钩子）

## 交付内容

- Rust 源文件：`native/keydog-input/src/main.rs`（纯 std，零第三方 crate）
- Cargo 配置：`native/keydog-input/Cargo.toml`
- Node 自检脚本：`native/keydog-input/selftest.js`
- 编译产物：`bin/keydog-input.exe`

## 编译

命令（在 `native/keydog-input` 下执行）：

```bash
CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="D:/WorkBuddy/2026-11-29-10-23-44/.tools/mingw64/mingw64/bin/gcc.exe" \
  "$HOME/.cargo/bin/cargo.exe" build --release --target x86_64-pc-windows-gnu --offline
```

结果：`Finished release profile [optimized]`，无警告、无错误。随后把
`target/x86_64-pc-windows-gnu/release/keydog-input.exe` 复制到 `bin/keydog-input.exe`。

- exe 大小：275456 字节（269.0 KB，v2.3.0 重新编译，含原生钩子看门狗）
- SHA-256：`cbea3952fac52e8879605cac2bc5aa22fc52a5c51d3003fb96d961e4c83f3a0a`

## 实现要点

- Win32 `SetWindowsHookExW(WH_KEYBOARD_LL / WH_MOUSE_LL)` + `GetMessageW` 消息循环；
  低级钩子回调运行在安装线程，无需 DLL 注入。
- stdout 逐行输出 NDJSON，每行 `write_all` 后立即 `flush()`，Electron 子进程可读到低延迟事件。
- `label` 由 vkCode 查表映射到与 `main.js` 原 `KEY_MAP` 相同的语义（A-Z、0-9、
  Space/Enter/Tab/Backspace/Esc/Caps/Ctrl/Alt/Shift/Win、方向键、F1-F24、OEM 符号、小键盘）；
  `keycode` 对齐 `uiohook-napi` 的 set-1 扫描码值。
- 键盘长按自动重复按 uiohook 语义只在按下沿发一次；鼠标按坐标去重。
- v2.1.0：
  - `Caps Lock` 的虚拟键码修正为 `VK_CAPITAL(0x14)`（原来写成 0x2A，Caps 一直发的是 `Key`）。
  - keyup 丢失自愈：同一键的「上次按下」超过 1.5s 还在收 down，视为钩子被打断过，重新发一次按下沿，避免该键永久失效。
  - 鼠标移动节流到 ~60Hz（16ms）：系统回调可达 1000Hz，桌宠的跟随动画只有 30fps，多余的事件只是白解析。

## v2.2.0：钩子存活探测（两处，互为备份）

Windows 在回调超时后会**静默摘掉**低级钩子：进程还活着、stdout 照常，但一个事件都不再来。
表现就是「桌宠突然不跟手、打字没反应」，只能重启程序。v2.2.0 补了两层探测：

| 层 | 位置 | 判据 | 恢复动作 |
|---|---|---|---|
| 原生（**v2.3.0 已编入 exe**） | `native/keydog-input/src/main.rs` | `GetLastInputInfo()` 显示系统有新输入，而 `LAST_HOOK_TICK` 超过 6s 没更新 | 原线程 `Unhook` + `SetWindowsHookExW` 重装，输出 `{"type":"hook","state":"reinstalled"}` |
| 主进程（兜底，两层都在跑） | `main.js` `startHookWatchdog()` | `powerMonitor.getSystemIdleTime() === 0`（这一秒有输入）且 8s 没收到任何钩子事件 | 重启输入子进程重新装钩子；1 小时内最多 5 次，超限停止并写日志 |

要点：

- 原生那层用 `SetTimer` 把看门狗挂在**安装钩子的同一线程**上。低级钩子的回调只会送到安装它的线程，
  换线程重装等于把回调送到没有消息循环的地方，会彻底失效——这是最容易踩的坑。
- 主进程那层用 `powerMonitor.getSystemIdleTime()`，Windows 上就是 `GetLastInputInfo`，
  和钩子是两条独立信号，所以能发现「系统有输入但我们没收到」。
- 前台是管理员程序时，普通权限的钩子本来就收不到输入，会误判。两层都做了退避/上限：
  原生层 3 次后标记 `degraded`，主进程层 5 次后停止自动恢复并写日志。
- **v2.3.0 更正**：链接器其实一直在工程自带的 `.tools/mingw64` 下（之前只查了系统 PATH，
  误判为「本机没有 C 链接器」，导致原生那层迟迟没进 exe）。现已重新编译，
  `bin/keydog-input.exe` 同时包含原生看门狗与主进程兜底，两者不冲突
  （原生自愈成功时主进程会看到事件恢复，不会重启）。

```bash
CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="D:/WorkBuddy/2026-11-29-10-23-44/.tools/mingw64/mingw64/bin/gcc.exe" \
  cargo build --release --target x86_64-pc-windows-gnu --offline --manifest-path native/keydog-input/Cargo.toml
cp native/keydog-input/target/x86_64-pc-windows-gnu/release/keydog-input.exe bin/
```

## IPC 载荷（保持不变，渲染层零改动）

- `key-down`：`{ label, key, keycode, ctrl, meta, shift, alt, time }`，其中 `key === label`，
  `time` 仍是 `Date.now()`；`lastKeyAt` 同步更新。
- v2.3.0：**`key-up` 不再广播给渲染进程**。渲染层只关心按下沿（键帽高亮、伸爪、统计），
  `key-up` 没有任何订阅者，每次按键却要多一次 IPC 广播 + 一次结构化克隆（多狗时乘以窗口数）。
  Rust 侧仍照常输出 keyup —— 那是它自己做「丢 keyup 自愈」用的，与 IPC 无关。
- `key-up`：`{ keycode, label }`。
- `mouse-pos`：`{ x, y }`，仍按每只狗窗口 `getBounds()` 换算（屏幕坐标减 `b.x/b.y`），
  保留「无狗窗口 / 隐藏 / 没有狗看鼠标 / 位置未变」跳过逻辑。
- stdout 按换行拆包，用 `StringDecoder('utf8')` 处理跨 chunk 字节；坏行忽略，不影响进程。

## 自检结果

`node native/keydog-input/selftest.js`：

```
SELFTEST PASS exit=0 lines=8 types=keydown,keyup,keydown,keyup,keydown,keyup,mousemove,mousemove
{"type":"keydown","keycode":30,"label":"A","ctrl":false,"meta":false,"shift":false,"alt":false,"time":1700000000000}
{"type":"keyup","keycode":30,"label":"A","time":1700000000001}
{"type":"keydown","keycode":57,"label":"Space","ctrl":false,"meta":false,"shift":false,"alt":false,"time":1700000000002}
{"type":"keyup","keycode":57,"label":"Space","time":1700000000003}
{"type":"keydown","keycode":57419,"label":"Left","ctrl":true,"meta":false,"shift":true,"alt":false,"time":1700000000004}
{"type":"keyup","keycode":57419,"label":"Left","time":1700000000005}
{"type":"mousemove","x":123,"y":456,"time":1700000000006}
{"type":"mousemove","x":321,"y":654,"time":1700000000007}
```

固定事件由 `--selftest` 参数输出，仍走与运行期钩子相同的 `emit_keydown` /
`emit_keyup` / `emit_mousemove` 真实序列化路径。8 行全部 `JSON.parse` 成功，
字段值校验通过，进程退出码 0。

常驻验证：不带参数启动 exe 1.5 秒后仍存活（未自行退出），stderr 为空，说明两个
低级钩子安装成功且消息循环正常运转。

`node --check main.js` 通过。

## 降级行为

优先使用 `bin/keydog-input.exe`。下列情况自动降级到 `uiohook-napi`，控制台打印原因：

1. 找不到 exe（开发/打包路径均尝试：`__dirname/bin`、`resources/app.asar.unpacked/bin`、`resources/bin`）；
2. `spawn` 抛错或触发 `error` 事件；
3. 子进程在应用运行期间 `exit`（崩溃/钩子安装失败）。

降级路径恢复原有 66ms 鼠标轮询与 uiohook 键盘监听。`uiohook-napi` 依赖保留未删。
`before-quit` 时先 `kill` 原生子进程再清理其余定时器；退出过程不再触发降级。

## 打包

`package.json` 的 `build.files` 已加入 `bin/**`，并新增 `asarUnpack: ["bin/**"]`，
避免原生 exe 被塞进 asar 导致无法执行。
