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
| Windows x64 | `dist/KeyDog 2.5.0.exe`（便携版，双击即用） | 69,273,684 B | `e477ce9e00e6ac32dabe8914669468c083e9f87bded9aeef52a852920007baae` |
| macOS Universal | CI artifact `KeyDog-mac`（dmg + zip） | 187 MB | `sha256:ef224deaf5f43e54e2d5a5f5a1606588c7238d3ce360290903ab79c653285451` |

macOS 产物下载（GitHub 登录后）：<https://github.com/Grom8848/KeyDog/actions/runs/47265298497#artifacts>

## 体积优化（v2.5.0 构建产物）

- `electronLanguages: ["zh-CN","en-US"]`：Electron 自带 100+ 语言包裁剪到 2 个（win-unpacked locales 39MB → ~1.4MB）。
- `compression: "maximum"`：portable 7z 归档改用最高压缩等级。
- 合计：便携版 75,581,212 B → **69,273,684 B（−6.0MB，−7.9%）**。
- 已评估但保留不动：`icudtl.dat`（10MB，ICU 运行必需）、`vk_swiftshader.dll`（5.3MB，无 GPU 机器的 WebGL 兜底，删了会白屏）、
  models.bundle.js 的 base64 内嵌（6.1MB，改二进制文件加载要动模型加载链路，收益 ~2MB，风险不值）。

## 验证

- `node verify.js` 全部通过（168 项）。
- Windows 便携版由 electron-builder portable 目标产出，单文件自解压运行。
- macOS：GitHub Actions（macos-latest）run #4 构建成功（dmg + zip 均产出，artifact 已上传）。
  首次运行曾因 `hardenedRuntime: true`（未签名构建下无效且报错）失败，移除后通过；
  dmg/zip 拆成两步构建也避免了合并目标的冲突。
- Release 自动发布受 GITHUB_TOKEN 默认只读权限限制；如需「推送即自动发 Release」，
  在仓库 Settings → Actions → General → Workflow permissions 选「Read and write」即可（一次性）。
