# KeyDog v2.5.0 — 免安装便携版 + macOS 支持

## 变更

1. **Windows 免安装化**：打包目标从 NSIS 安装包改为 **portable** 单文件 exe。
   用户下载后双击直接运行，不再有安装向导、安装目录、卸载程序等流程。
   设置存档仍在 `%APPDATA%\KeyDog`，删除该文件夹即彻底卸载。
2. **macOS 支持**：`main.js` 本身已按平台分支（非 Windows 自动降级到 uiohook-napi，
   提权/AppUserModelId 等 Windows 专属逻辑均有 `process.platform` 守卫），本轮补齐打包配置：
   - `package.json` 新增 `mac` 段（dmg + zip，Universal：Intel 与 Apple Silicon 通用）。
   - electron-builder 24.x 不支持在 Windows 上交叉构建 macOS 产物，因此新增
     `.github/workflows/build-mac.yml`：推送到 main 时在 macos-latest runner 上自动构建，
     并用 `gh release create` 把 dmg/zip 挂到 GitHub Releases（`v2.5.0-mac` 标签）。
3. 版本号 `2.4.1` → `2.5.0`；删除仓库内旧安装包 `dist/KeyDog Setup 2.4.1.exe`。

## 产物

| 平台 | 产物 | 大小 | SHA-256 |
|---|---|---|---|
| Windows x64 | `dist/KeyDog 2.5.0.exe`（便携版，双击即用） | 75,581,212 B | `7828a5522724d8031ef63c76393037748565884531815ab7205d20b806318bda` |
| macOS Universal | GitHub Release `v2.5.0-mac`（dmg + zip） | 见 Release | 见 Release |

## 验证

- `node verify.js` 全部通过（168 项）。
- Windows 便携版由 electron-builder portable 目标产出，单文件自解压运行。
- macOS 产物由 GitHub Actions（macos-latest）构建，首次运行需在 Finder 右键「打开」以绕过 Gatekeeper（未签名构建）。
