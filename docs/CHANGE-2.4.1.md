# KeyDog v2.4.1 — 更换打赏二维码

## 变更

- 替换 `assets/tip-qr.png`：新的微信赞赏码（600×600，居中头像改为小狗），版式与旧图一致，设置页「请它吃个罐头」无需改代码。
- 版本号 `2.4.0` → `2.4.1`，重新生成安装包。

## 产物

| 项 | 值 |
|---|---|
| 安装包 | `dist/KeyDog Setup 2.4.1.exe` |
| 大小 | 82,857,012 B |
| SHA-256 | `141f61b8d1a8da3f6189b98137b67b69194f69ddcca4022dbae59fcf7ab943d0` |
| 二维码资源 SHA-256 | `7ddb15a6ad4d00e150a0566553c297413cf9b1e86f7f396d94cde1adf5ea02a5` |

## 验证

- `node verify.js` 全部通过。
- 从 `dist/win-unpacked/resources/app.asar` 提取 `assets/tip-qr.png`，SHA-256 与仓库内新图一致，确认已打进安装包。
