# 贡献指南

> **当前阶段（2026-12）**：产品代码已开工 —— `app-web/`（TS/React，约 220 个文件）为产品实现，当前版本 **2.1.0**（versionCode 210），本文的 `npm` 命令可直接用（测试基线：52 个测试文件 / 314 条用例）；
> Python oracle（见 [README](README.md) 快速开始）仍作验收基准。开发排期见 [`docs/roadmap.md`](docs/roadmap.md)，
> **造盘 / 深度自定义优先，改旧盘次之**。

## 可以提交什么

**外部输入按许可证分三类接收：样本、同许可证开源实现/依赖、公开格式文档。**

| | 收 | 说明 |
| --- | --- | --- |
| ✅ | **表盘样本 `.bin`** | 放 `samples/<机型>/`，**`.bin` 默认不入库**（只本地回归） |
| ✅ | 缺陷报告、文档修正 | |
| ✅ | **GPL-3.0 / MIT / Apache-2.0 / BSD / ISC** 的代码与依赖 | 保留版权声明、标注修改、记录来源与许可证 |
| ✅ | 公开的格式规范文档（写明来源） | 只取事实描述 |
| ❌ | **AGPL-3.0 / 带附加条款**项目的任何内容 | 与 GPL-3.0 单向不兼容 |
| ❌ | 反编译产物、smali、`*.java` | 无授权 |
| ❌ | 表盘包 `.bin`、预览图、字体、图标 | 第三方素材 |
| ❌ | 任何从闭源 APK 抽出的资源或代码 | |
| ❌ | 来源不明、或声称"我自己写的"但无法核验的代码 | 无法判断是否干净 |
| ❌ | **运行期联网的 SDK**（统计 / 崩溃 / 广告 / 账号） | 违反离线承诺 |

理由：**许可证兼容的代码可以合法引用，不兼容或来源不明的一律不碰。**

---

## 硬性规矩

- **只接受许可证兼容的代码**。GPL-3.0 / LGPL / MIT / Apache-2.0 / BSD / ISC 可以；**AGPL-3.0 及附加条款一律不收**。
- **不接受反编译产物**（`*.java`、smali、从 APK 抽出的实现代码）。
- **不得提交未授权的第三方表盘素材**（图片、字体、图标、整套表盘）。
- **不得提交厂商商标素材**，不用"官方""兼容"等表述。
- 不引入绕过签名 / 加密 / DRM 的代码。
- **新增 npm 依赖必须登记**（[`docs/compliance/external-sources.md`](docs/compliance/external-sources.md) + 关于页第三方清单），并说明为什么必须引入。

---

## 代码规矩（新栈）

- 产品逻辑只写在 [`app-web/`](app-web)（TypeScript）。**不要**在 `android-host/` 里写业务逻辑（壳当前 1197 行：`MainActivity.kt` 431 / `Bridge.kt` 425 / `SafFs.kt` 331 / `InstallBridge.kt` 10；只许装载、SAF 桥、安装桥桩三件事）。
- **不碰 [`vendor/VelaWatchFaceEditor/`](vendor/VelaWatchFaceEditor)**：那是上游纯净快照，用于 diff 与署名。
- 改了上游代码的文件，头部写：`修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），<日期>：<改了什么>`。
- 引擎里不出现机型分支（`if (device === "O62")` 一类），机型差异只来自定义 JSON。
- UI 层不做字节偏移计算；字节操作全在 `engine/`。
- **C 级字段不许写回**（分级见 [`docs/format/format-notes.md`](docs/format/format-notes.md)）。
- 新增解析/导出路径必须配一条能跑到 golden 的测试。

---

## 新增机型：完整流程

1. 放样本：`samples/<机型>/`（`resource.bin` + 可选 `description.xml` / `capability.json`）。
2. 补机型定义（结构沿用 `vendor/VelaWatchFaceEditor/src/app/device-definition/devices/*.json`；O62 的数值以 [`profiles/devices.json`](profiles/devices.json) 为准，冲突时以我们的 A 级证据覆盖并记录）。
3. 跑验收：

```bash
cd app-web && npm test          # 含 golden 回环
python3 -m vfc verify samples/<机型>/*.bin   # oracle（验收期）
```

4. **未知字段写 `null` / `_todo`，并在定义文件里写清取样方式。禁止猜测填数** —— 一个编造的尺寸会让后面所有验证失效。

---

## 提交前自检

```bash
cd app-web && npm test
cd app-web && npm run typecheck
cd app-web && npm ci && npm run build     # 前端 dist（Gradle 会自动同步进 assets/app）
./gradlew :android-host:assembleDebug     # 能出 APK（仓库自带 wrapper）
```

> `app-web/dist → android-host/src/main/assets/app/` 的复制由 Gradle 的 `syncWebAssets` 任务在 `preBuild` 自动完成；
> 两边都没有资产时构建会直接失败并提示先跑 `npm ci && npm run build`，不会再打出白屏空壳。

并人工核对：

- [ ] `uses-permission` 没有新增（门禁 G7）
- [ ] 没有引入网络调用（门禁 G1）
- [ ] 改了上游文件的地方有修改标注（门禁 G5）
- [ ] 新增依赖已登记

---

## 关于外部输入

| 类型 | 是否接收 | 义务 |
| --- | --- | --- |
| 表盘样本 `.bin` | ✅ 只用于本地回归 | 默认不入库 |
| 安装抓包 | ⏸ **暂停**（材料为本地目录，不入库） | 见 `docs/install-extension.md` |
| GPL-3.0 兼容的开源实现 | ✅ | 保留版权声明 + 标注修改 + 记录来源 |
| AGPL / 未知许可 / 闭源反编译 | ❌ | 只看事实，不取内容 |

- 机型接入、功能实现由本项目统一排期（排期见 [`docs/roadmap.md`](docs/roadmap.md)），不外包给社区。
- 格式解析依据：[`probe/resource-bin-逆向记录.md`](probe/resource-bin-逆向记录.md)、`docs/format/format-notes.md` 的自测证据、或公开格式文档。
- 任何含未授权素材 / AGPL 内容 / 来源不明代码的输入，直接退回，不进入仓库历史。
