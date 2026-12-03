# KeyDog

Windows 桌面宠物：18 种犬种、Live2D 骨骼动画 + SVG 回退、Rust 低级键鼠钩子，打字跟按、鼠标跟随、多狗养成。v2.4.0 起完全不联网，不含自动更新模块。

## 下载

- 安装包：[`dist/KeyDog Setup 2.4.0.exe`](dist/KeyDog%20Setup%202.4.0.exe)（约 79 MB，Windows x64）
- SHA-256：`69197f653b3a9b779feded0ab121919ca6cc60b7343e825434a3e97f62a2b609`

> 安装包为自签名，首次运行可能出现 SmartScreen 提示。这是正常现象，需受信代码签名证书才能消除。

## 主要功能

- **18 种犬种** Live2D（`.moc3`）模型 + 程序化 SVG 回退；换色/分区配色自动切 SVG
- 19 种动作、弹簧物理过渡、眨眼/视线/摇尾/伸爪够鼠标
- Rust `WH_KEYBOARD_LL` / `WH_MOUSE_LL` 钩子（纯 std，零第三方 crate），带钩子存活看门狗；`uiohook-napi` 降级
- 多狗：独立位置与设置、改名、置顶、找它
- 设置：狗狗 / 键盘 / 声音 / 习性 / 动作 / 提醒 / 系统 / 多狗 / 小结，共 9 页
- 静息快照省电：空闲时停止 JS 循环；不联网、只统计按键次数

## 从源码运行

```bash
npm install
npm start           # 开发模式（需设置 ELECTRON_RUN_AS_NODE 为空）
```

若 shell 里定义了 `ELECTRON_RUN_AS_NODE=1`，先 `env -u ELECTRON_RUN_AS_NODE npm start`，否则 Electron 会被当成普通 Node 运行。

## 从源码构建

```bash
npm run verify              # 回归检查（168 项）
npm run models              # 从 renderer/breed/*.svg 生成 18 犬种 Live2D 模型（可选）
npm run models:pack         # 重新生成 renderer/models.bundle.js（可选）
npm run dist                # 生成 dist/KeyDog Setup 2.4.0.exe
```

> `npm run models` 依赖外部工具 Mochi-Maker 与 svg-raster：用环境变量 `MOCHI_MAKER_PATH` /
> `SVG_RASTER_PATH` 指向其目录，或放在仓库同级的 `.tools/` 下。仓库已内置生成好的 `.moc3` 模型，
> 不重建可跳过。Rust 输入 exe 重新编译需要 MinGW-w64，见 `INPUT.md`。

Rust 输入模块的源码在 `native/keydog-input/`，已编译好的 `bin/keydog-input.exe` 随仓库提供；重新编译需要 MinGW-w64 链接器，详见 `INPUT.md`。Live2D 模型构建与参数映射详见 `LIVE2D.md`，版本变更记录见 `docs/`。

## 许可证

KeyDog 代码采用 [MIT](LICENSE) 许可证，免费使用、修改、商用、再发布。随附第三方组件（尤其 Live2D Cubism Core）沿用其各自许可，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
