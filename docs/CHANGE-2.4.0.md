# KeyDog v2.4.0 — 移除自动更新模块

> 触发：用户要求「删掉设置里系统下面的自动更新功能模块」。
> 处理原则：**整条链路一起删**，不留「UI 没了但 IPC 还挂着」的半截代码，
> 也不留「配置里还存着 update 段但没人读」的死字段。

---

## 一、删了什么

### 1. 设置页 UI（`renderer/settings.js`）

- 「系统」页里整张 **`<div class="card"><h3>更新</h3>`** 卡片删除，包含：
  - 「自动检查更新」开关（`update.enabled`）
  - 「检查间隔」数字框（`update.intervalHours`）
  - 「更新源」文本框（`update.sourceUrl`）
  - 「立即检查」/「下载并安装」两个按钮 + 「状态」文案
  - 「更新源目录里放 `manifest.json`」的说明
- 对应的事件绑定块整段删除（`updCheck` / `updState` / `updInstall` 的 onclick，
  含 `status === 'available' | 'current' | 'no-source' | 'disabled'` 五个分支）
- 页头副标题 `启动方式、权限、更新与配置位置。` → `启动方式、权限与配置位置。`
- 顶部路径约定注释去掉 `/ update.*`

删完后系统页只剩三张卡：**启动与权限 / 数据 / 关于**。

### 2. 主进程（`main.js`）

| 删除项 | 说明 |
|---|---|
| `UPDATE_DIR()` | 下载缓存目录 `userData/updates` |
| `versionCompare()` | 语义化版本比较 |
| `fetchManifest()` | 支持 http(s) 与本地目录两种更新源 |
| `checkUpdate(manual)` | 校验 manifest、写 `lastCheck`/`pending`、推 `update-available` |
| `downloadUpdate()` | 下载/复制安装包到 `updates/` |
| `installUpdate()` | `spawn(安装包, ['/S'])` 后 `app.quit()` |
| `startAutoUpdate()` + `updateTimer` | 启动 15s 后查一次 + 每 N 小时查一次 |
| 5 个 IPC | `update-check` / `update-state` / `update-download` / `update-install` / `update-skip` |
| `settings-update` 里的 `prev.update` 保留块 | 原本用于防止设置页旧快照覆盖更新状态 |
| `app.whenReady` 里的 `startAutoUpdate()` 调用 | — |
| `before-quit` 里的 `clearInterval(updateTimer)` | — |
| `traySignature()` 里的 `update.pending.version` | 托盘不再因为「有新版本」而重建 |

### 3. 桥接层（`preload.js`）

删除 5 个暴露接口：`checkUpdate` / `updateState` / `downloadUpdate` / `installUpdate` / `skipUpdate`。

### 4. 默认配置（`shared/spec.js`）

```diff
- update: { enabled: true, sourceUrl: '', intervalHours: 6, lastCheck: 0, pending: null, skipped: null },
```

---

## 二、老配置怎么处理

用户机器上的 `settings.json` 里已经存着一个 `update` 段。**只在 `normalizeSettings`
里 `delete` 是不够的**——那只是清了内存，不写盘的话磁盘上会一直留着它，
下次启动又读出来再删一遍。

所以做了两件事：

```js
// main.js normalizeSettings()
delete s.update;   // 清内存

// main.js loadSettings()
if ('update' in raw) settingsNeedsSave = true;   // 发现旧字段 → 立刻落盘一次
```

删完的实测：

```
启动前 顶层字段: version, dogs, activeDog, desk, sound, reminders, system, update, stats
启动后 顶层字段: version, dogs, activeDog, desk, sound, reminders, system, stats
update 还在吗: false
```

`settings.json.bak` 仍保留带着 `update` 的那一版——备份的本意就是「上一版原样」，
不做二次加工。

---

## 三、验证

| 项目 | 结果 |
|---|---|
| `node verify.js` | **168 条全 PASS，0 FAIL** |
| 新增反向断言 | 「自动更新模块已彻底移除（UI/IPC/定时器）」「默认配置里不再有 update 段」 |
| 设置页冒烟 | 9 页正常，`ERRORS []` |
| 宠物冒烟 | `live2d:true`、`ERRORS []` |
| 音频冒烟 | 39 个接口 `failed:[]` |
| 压力冒烟 | 节点数 `687 → 687`（增长 0），无 canvas/气泡/特效泄漏 |
| 系统页截图 | 只剩「启动与权限 / 数据 / 关于」三张卡，无任何更新相关控件 |
| 打包内容核对 | `app.asar` 内 `main.js` 无 `startAutoUpdate`、`preload.js` 无 `checkUpdate`、`settings.js` 无 `updState`、`spec.js` 无 `update:` 行 |

`verify.js` 里原来那条「更新检查已收进系统页」的正向断言改成了反向断言：

```js
const updateLeftovers = [
  [setjs, '"update.enabled"'], [setjs, 'updState'], [setjs, 'checkUpdate'],
  [main, 'startAutoUpdate'], [main, 'UPDATE_DIR'], [main, 'update-check'],
  [read('preload.js'), 'downloadUpdate']
].filter(([src, needle]) => src.includes(needle)).map(([, needle]) => needle);
ok(updateLeftovers.length === 0, '自动更新模块已彻底移除（UI/IPC/定时器）');
```

这样以后谁把 UI 加回来、却忘了实现主进程，会直接在 `verify` 阶段失败，
而不是变成一个点了没反应的空按钮。

---

## 四、产物

| 项 | 值 |
|---|---|
| 安装包 | `dist/KeyDog Setup 2.4.0.exe` |
| 大小 | **82970880 B**（比 2.3.0 小 1680 B） |
| SHA-256 | `69197f653b3a9b779feded0ab121919ca6cc60b7343e825434a3e97f62a2b609` |
| 签名 | 本机自签名（`build/codesign/keydog.pfx`） |

---

## 五、影响面

- **不影响**：桌宠本体、动作、键盘、声音、提醒、多狗、统计、打赏、开机自启、管理员提权。
- **行为变化**：程序不再有任何联网行为。此前即使「更新源」留空，也仍有定时器在跑
  （`startAutoUpdate` 15 秒后调一次 `checkUpdate`，没填源就直接 `return no-source`），
  现在这条链路整体不存在了。
- **升级注意**：从 2.3.x 及更早版本升级，第一次启动会重写一次 `settings.json`（去掉 `update` 段），
  其余设置原样保留。
