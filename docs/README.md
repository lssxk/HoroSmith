# 文档索引

> 阅读顺序从 [`HANDOFF.md`](HANDOFF.md) 开始。
> **2026-12 仓库整理**：开发主线改为「造盘优先」；旧阶段规划、Kotlin 快照与旧清单已归档到 [`archive/`](archive)。
> 产品代码**已开工**：`app-web/`（TS/React，约 220 个文件）为产品实现，当前版本 **2.1.1**（versionCode 213）；`android-host/` 为极薄 Kotlin WebView 壳（1197 行）。本目录同时承担**规格真值与规划**，实现报告见 [`HANDOFF.md`](HANDOFF.md) 的版本增量章节（最新一节是 **2.1.1 修复：导入 JPG 后读不出尺寸**）。

## 1. 必读（开工前）

| 文件 | 作用 |
| --- | --- |
| [HANDOFF.md](HANDOFF.md) | ★ **交接文档**：全局状态、阅读顺序、红线、下一步 |
| [history-and-development.md](history-and-development.md) | ★ **版本演进 + 开发说明**：历次版本增量、当前能力状态表、产品形态、目录结构、快速开始、文档索引、新增机型（仓库主页 README 只留项目/合规/许可证三块，开发内容都在这里） |
| [roadmap.md](roadmap.md) | ★ **开发规划 V0.1→V1.0**：造盘优先的阶段、验收、门禁 G1–G7 |
| [architecture.md](architecture.md) | ★ **架构 + 10 条 ADR**：为什么单栈、为什么 WebView 壳、双编译模式 |
| [features.md](features.md) | ★ **能力清单**与「高度自定义」8 条验收定义 |
| [product.md](product.md) | 定位 / 范围 / 非目标 / 收费边界 |

## 2. 实施规格

| 文件 | 作用 |
| --- | --- |
| [decoder-spec.md](decoder-spec.md) | ★ `resource.bin → 工程模型` 映射、容器口径、patch 回填、golden 验收 |
| [android-host.md](android-host.md) | ★ WebView 壳边界、SAF 实现、JS↔原生桥协议与错误码 |
| [install-extension.md](install-extension.md) | ★ 安装到手表的**预留接口**（V0.7；本阶段不实现） |
| [ui-design.md](ui-design.md) | 设计 token / 线框 / 属性面板控件对照 / 关于页合规清单（**栈无关，仍有效**） |
| [audit-2026-12-10.md](audit-2026-12-10.md) | 组件审计 / 手机适配记录（**历史文件：2.0.0-dev.13 时点，当前版本 2.1.0**）：已修缺陷、未改观察、验证矩阵、未验证项 |

## 3. 格式真值（写回前必查）

| 文件 | 作用 |
| --- | --- |
| [format/format-notes.md](format/format-notes.md) | ★ **字段可信度 A/B/C**：一致 12 / 新库独有 18 / 冲突 6 |
| [format/m1-interface.md](format/m1-interface.md) | ★ **容器逐字节口径**：面块 160B、空段游标、key 编号 |
| [format/payload-field-map.md](format/payload-field-map.md) | ★ 语义字段偏移表（Text / Pointer / Arc / Slot / Widget） |
| [format/p10-flag-semantics.md](format/p10-flag-semantics.md) | ★ `+0x1E` 组合标志**按位**方案；`+0x9C` 只读分组 |
| [format/font-atlas-spec.md](format/font-atlas-spec.md) | ★ 字体图集规格：帧尺寸 / 基线 / 边距 / 字符集 / 帧序 |
| [format/font-atlas-evidence.md](format/font-atlas-evidence.md) | 字体图集实测证据（帧序反证原始表） |
| [`../probe/resource-bin-逆向记录.md`](../probe/resource-bin-逆向记录.md) | 格式规范正本（外层布局以 `format/m1-interface.md` 为准） |

## 3.5 免责声明

仓库根目录 [`../DISCLAIMER.md`](../DISCLAIMER.md)：软件性质 / 使用风险与责任划分 / 合规边界 / 许可与源码。
与 App 首次启动的强制声明页（`app/components/dialogs/DisclaimerGate.tsx`）内容一致。

## 4. 合规台账

| 文件 | 作用 |
| --- | --- |
| [compliance/external-sources.md](compliance/external-sources.md) | ★ 许可证判定表（新增依赖/资料必登记） |
| [compliance/reference-inventory.md](compliance/reference-inventory.md) | 外部资料清单：能解哪条规则缺口（覆盖矩阵）、合规处置 |

## 5. 历史归档（只查不改）

| 文件 | 内容 |
| --- | --- |
| [archive/migration-2026-12.md](archive/migration-2026-12.md) | Kotlin → TS 的迁移/归档记录（已执行）与回滚 |
| [archive/app-plan-2026-12.md](archive/app-plan-2026-12.md) | 旧版本规划（造盘排在 V0.4，已被 roadmap 取代） |
| [archive/feature-inventory-kotlin-2026-12.md](archive/feature-inventory-kotlin-2026-12.md) | Kotlin 1.0.2 的 250 条需求/证据清单（历史快照） |
| [archive/HANDOFF-2026-12-kotlin.md](archive/HANDOFF-2026-12-kotlin.md) | 旧交接文档（Kotlin 时代踩坑记录，格式细节仍有参考价值） |
| [archive/design-v1-2026-12-kotlin.md](archive/design-v1-2026-12-kotlin.md) | 旧设计文档 |
| [archive/apk-plan-kotlin.md](archive/apk-plan-kotlin.md) | 旧 APK 实施规划（M2/M3 任务分解、golden 表来源） |
| [archive/project-schema-kotlin.md](archive/project-schema-kotlin.md) | 旧 `project.json` 工程模型 schema（已被 `manifest.xml` 模型取代） |

> 归档文档的相对链接已按当前仓库路径修正（2026-12-06，59 处死链清零）；归档内容只读，不再更新。

## 6. 读法建议

- **写造盘（首要）** → `roadmap.md` V0.2/V0.3 + `features.md` §1 + 上游 `src/app/core/compiler/`
- **写解码器** → `decoder-spec.md` + `format/m1-interface.md` + 本地归档的 Kotlin `core-format`（移植底稿，不随首发公开）
- **写宿主** → `android-host.md`
- **改 UI** → 上游 `vendor/VelaWatchFaceEditor/src/app/components/` + `ui-design.md`
- **接安装** → `install-extension.md`（材料在本机 `待开发/`，不入库）
