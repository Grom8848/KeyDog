# 第三方组件声明

KeyDog 自身代码采用 MIT 许可证（见 `LICENSE`）。仓库内随附的第三方组件沿用其各自的原始许可，不受本仓库 MIT 许可证覆盖：

| 组件 | 路径 | 许可说明 |
|---|---|---|
| Live2D Cubism Core | `renderer/cubism/live2dcubismcore.min.js` | (C) 2019 Live2D Inc. All rights reserved. 受 Live2D 官方许可协议约束，非 MIT。请遵守 Live2D 的分发与使用条款。 |
| Cubism Web Framework 运行时 | `renderer/cubism/cubism.bundle.js` | Live2D Cubism Web Framework 构建产物，按 Live2D 官方许可使用。 |
| uiohook-napi | `node_modules/uiohook-napi`（构建时安装） | MIT；作为原生输入钩子的降级方案。 |
| Electron / electron-builder | 构建时安装 | 分别按其上游许可证使用。 |

犬种 SVG、Live2D 分层素材、`.moc3` 模型由本项目从自有 SVG 骨架生成；功能设计参考过若干开源桌宠项目，仅借鉴思路，未复制其代码或素材。详见 `功能对比说明.md`。
