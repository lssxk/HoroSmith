# HoroSmith · vela 表盘编辑器

> 面向小米 vela 系列可穿戴（手表 / 手环）的**离线**表盘工具。
> **主要能力：在手机上从零设计一个高度自定义的表盘。** 也支持打开已有表盘改造。
> 不联网、不登录、不收费。

[![License: GPL-3.0](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

---

## 项目说明

| 项 | 内容 |
| --- | --- |
| 产品 | **只有 Android 端**。最终产品是 Android App：React 19 + TypeScript + Vite（[`app-web/`](app-web)）实现全部产品逻辑，Android 侧是极薄 Kotlin WebView 壳（[`android-host/`](android-host)）。 |
| 格式引擎 | TypeScript 双向编解码（`full` 造盘已实现 / `patch` 改盘未开工），以 [`vendor/VelaWatchFaceEditor`](vendor/VelaWatchFaceEditor)（GPL-3.0 上游）为基座扩展。 |
| 验收 oracle | Python `vfc`（3.10+，零依赖）为**冻结 oracle**，只用于验收，不随 App 分发。 |
| 当前版本 | **2.1.1**（versionCode 213），正式签名 v1 + v2 + v3；**2.1.1 源码已推送 GitHub（tag `v2.1.1`）**，APK 为本地构建、**未发 Release**（已发布版本为 tag `v2.1.0`）。 |
| 现状 | 造盘闭环已打通：新建工程（可选 16 款机型）→ 手机选图 / 一键添加组件 → 画布拖动 + 四角缩放 → 多套普通样式 + AOD → 导出裸 `resource.bin`（本轮示例产物 `vfc verify` `images=7 ok=7 bad=0`；历史 golden 回环 `vfc rebuild` 幂等）。 |
| 未完成 | 打开 / 改造已有表盘（V0.4、V0.5）、安装到手表（V0.7 只留接口；**Android APK 内 ADB 不可用**，仅桌面 Tauri 构建启用）。 |
| 源码仓库 | <https://github.com/lssxk/HoroSmith> |

版本演进、当前能力清单、目录结构、快速开始与机型接入，见 [`docs/history-and-development.md`](docs/history-and-development.md)；
开发规划与交接见 [`docs/HANDOFF.md`](docs/HANDOFF.md)、[`docs/roadmap.md`](docs/roadmap.md)、[`docs/README.md`](docs/README.md)。

---

## 合规说明

- 格式依据为**公开格式规范与本项目逆向证据**；不含任何反编译源码
- 上游 VWFE（GPL-3.0）为基座，保留 `LICENSE` 与版权头，**逐文件标注修改**
- **不接受**反编译产物、AGPL 项目内容、来源不明代码
- 不取图像 / 字体 / 图标 / 表盘设计做素材；`samples/` 只放自持或已授权包
- 不绕过签名 / 加密 / DRM，不修改设备固件
- 与任何厂商无隶属关系；不使用厂商商标暗示官方授权
- **免责声明**：[`DISCLAIMER.md`](DISCLAIMER.md)（首次启动 App 强制显示要点，阅读 5 秒后才可确认）
- 随包第三方组件、传递依赖与字体的版权台账：`app-web/app/core/about-manifest.json` → 构建产物 `third-party.json`（App 关于页原样渲染）
- 新增依赖 / 外部资料必须登记于 [`docs/compliance/external-sources.md`](docs/compliance/external-sources.md)，外部资料处置见 [`docs/compliance/reference-inventory.md`](docs/compliance/reference-inventory.md)

---

## 许可证声明

**GNU General Public License v3.0 or later**（GPL-3.0-or-later）。

- 许可证全文：[`LICENSE`](LICENSE)　版权与许可声明：[`NOTICE`](NOTICE)
- 本项目基于上游 Vela Watch Face Editor 扩展，其原始版权归原作者所有，修改部分版权归本项目维护者
- **发布二进制时须同时提供对应源码**：源码仓库 <https://github.com/lssxk/HoroSmith>，已发布 APK 对应的源码为 tag `v2.1.0`；2.1.1（211 / 212 / 213 三次构建）源码已随仓库推送，对应 tag `v2.1.1`
- 本软件**不收费、不向任何人承诺回报**；关于页内置赞赏码，赞赏纯自愿、不解锁任何功能

---

本项目由AI辅助开发
