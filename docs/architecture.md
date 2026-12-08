# 架构（v2）：TS 单栈 + Android 单端

| 项 | 内容 |
| --- | --- |
| 状态 | **已定稿（2026-12-04 用户决策）**，替代 `docs/archive/design-v1-2026-12-kotlin.md` §5–§6 的架构描述 |
| 一句话 | 产品 = **一个 Android App**；产品逻辑**只有一套 TypeScript 代码**，以 `vendor/VelaWatchFaceEditor` 为基座扩成**双向编解码**；Android 侧只留一层极薄宿主 |
| 不做什么 | 桌面端（旧 `core-format` 的「一个引擎两个前端」作废）、zip 表盘包封装、安装（本阶段只留接口） |

---

## 1. 决策记录（ADR）

> 每条都写清「决策 / 为什么 / 代价 / 什么时候该反悔」。**改架构前先改这张表**。

### ADR-01 只做 Android 单端
- **决策**：交付物只有 APK。不做桌面、不做线上 Web 版。
- **为什么**：用户明确「我只需要手机端」；桌面要额外维护外壳、签名、更新通道，收益为零。
- **代价**：开发期没有桌面调试环境（用浏览器 + `npm run dev` 代替）。
- **反悔条件**：出现必须桌面才能做的能力，且手机确实做不了。

### ADR-02 单栈：以 VelaWatchFaceEditor 为基座
- **决策**：产品源代码 = VWFE 的 React UI + 编译链，fork 后所有改动写在 `app-web/`；`vendor/VelaWatchFaceEditor/` 保留**纯净上游快照**，只用于 diff 与署名。
- **为什么**：UI（`Inspector.tsx` 61 KB、`App.tsx` 32 KB、`styles.css` 138 KB）、16 机型定义、`manifest.xml` 模型、`serializeManifest`（工程可存盘）都是现成的；自己重写 UI 是唯一被证明过的慢路（Kotlin 侧画了 10 375 行仍缺「从零造盘」）。
- **许可证**：上游 GPL-3.0，整体 GPL-3.0-or-later，兼容。**必须**保留上游 LICENSE 与版权头，并在 `app-web/` 每个改过的文件标注「修改自 VelaWatchFaceEditor + 日期 + 内容」。
- **代价**：引入 Node 构建链与 npm 依赖；旧「零第三方依赖」红线作废（见 ADR-09）。
- **反悔条件**：上游改协议/改许可，或 UI 与需求根本冲突。

### ADR-03 双编译模式：`full` 与 `patch`
- **决策**：引擎对外只有两个入口：
  - **`full`（从零造盘）**：沿用上游 `src/app/core/compiler/`（工程 → `resource.bin`）；
  - **`patch`（打开已有包再改）**：新写 `decoder + record writer`，**以原 bin 为底稿**，只重编被编辑的记录、只重算受影响的 `size/offset`，其余字节原样保留。
- **为什么**：上游全库**只有 encode、没有 decode**（见 [`decoder-spec.md`](decoder-spec.md) §1）。逐字节回环是本项目唯一的 A 级资产，只能靠 patch 保住；两条路径共用同一套 `image/container` 底层，不重复实现。
- **代价**：容器回填逻辑两套（上游一套、patch 一套），但 patch 那套口径最明确（`m1-interface.md` 逐字节验证过）。
- **反悔条件**：上游编译器能做到与 golden 示例逐字节一致（当前证据：不能，它不承诺这件事）。

### ADR-04 Android 宿主：极薄 WebView（不是 Tauri mobile / Capacitor）
- **决策**：`android-host/` 是 Kotlin 小壳：`WebView` + `WebViewAssetLoader` 装本地资产 + SAF 文件桥 +（未来）安装桥。**壳里没有产品逻辑**。
- **为什么**：Tauri 2 移动端要 Rust 工具链，且文件系统走 Rust 命令，Android 上本来就要重写成 SAF，多一层框架只增加失败面；Capacitor 引入框架后 SAF 仍需自写插件。而「装表」最终必然是原生 BLE/USB，自写桥更顺。
- **代价**：JS ↔ 原生桥协议要自己定（规格见 [`android-host.md`](android-host.md)）。
- **反悔条件**：壳代码超过约 600 行，说明壳在长产品逻辑，该搬回 TS。**现状（2.1.1）**：壳已 1197 行（`MainActivity.kt` 431 / `Bridge.kt` 425 / `SafFs.kt` 331 / `InstallBridge.kt` 10），超阈值的主因是 SAF/DocumentsContract 写入兼容链与双通道桥的健壮性代码（分片、重试、写模式回退、每条 ROM 差异兜底），**不含表盘业务**；阈值按「是否出现产品逻辑」复核，而非只按行数。

### ADR-05 单一模型 + 原包底稿
- **决策**：内存里**只有一个工程模型**：上游 `WatchfaceProject`（`manifest.xml` 语义）。打开已有包时产出「模型 + 原 bin 底稿 + 逐记录来源索引」三件套，不引入第二套模型。
- **为什么**：双模型（`project.json` ↔ `manifest.xml`）是长期成本最高的地方；旧 `project.json` schema 已归档（[`archive/project-schema-kotlin.md`](archive/project-schema-kotlin.md)）。
- **代价**：`project.json` 不再是公开工程格式；工程格式以上游 `manifest.xml` 为准。
- **反悔条件**：出现上游模型表达不了的编辑需求。

### ADR-06 机型参数：结构用上游，数值用我们的 A 级实测
- **决策**：机型定义沿用上游 `device-definition/devices/*.json`（16 款，含 `O62.json`）；**O62 的分辨率 / RLE 版本 / sign 集合 / 字体三档以 `profiles/devices.json` 与真机回环为准**，与上游冲突时以我们的 A 级证据覆盖，并记录到 [`format-notes.md`](format/format-notes.md)。
- **为什么**：上游自述只有红米手表 6 做过实机验证，其余 15 款是逆向反推；我们的 O62 由 4 个样本逐字节验证。
- **代价**：维护一张「覆盖表」；上游更新机型 JSON 时做差异核对。

### ADR-07 完全离线
- **决策**：APK **不申请 `INTERNET`**；运行期不发起网络请求；WebView 只加载 `assets/` 内资产（`WebViewAssetLoader` + 自定义 origin，不用 `file://`）。
- **为什么**：产品承诺（离线、无账号、无遥测）继续有效，用户素材不出设备。

### ADR-08 安装功能：只留接口，不实现
- **决策**：V0.7 定义 `WatchInstaller` 协议（JS API + 原生 channel 契约 + 失败恢复语义），**本阶段不实现任何传输**，APK **不新增蓝牙/USB 权限**。
- **为什么**：安装链路仍有 C 级阻塞项，猜字段会写坏用户的表；但它已确定要做，接口位置现在留好。
- **反悔条件**：拿到真机抓包并验证后，按实际协议调整接口（允许破坏性变更，因为此时还没实现）。

### ADR-09 依赖政策（替代旧「零第三方依赖」）
- **允许**：npm 运行期依赖，限 **MIT / Apache-2.0 / BSD / ISC**，以及上游已有的 `react` / `zustand` / `codemirror` 系列 / `image-q` / `lucide-react`。
- **字体例外（2026-12-06 收紧）**：**只允许 OFL-1.1**（当前只有 `@fontsource/noto-sans`：须随包附 OFL 全文与版权行 `Copyright 2022 The Noto Project Authors`，不得启用 Reserved Font Name，不得修改字体文件）。
- **不再允许《MiSans 字体知识产权许可协议》**（dev.14 合规修复已把 MiSans 全量移除）：该协议**不可转让、可撤销、禁止再分发字体本体（§2.3）、禁止改编（§2.2）**，与 GPL-3.0 §7「不得附加额外限制」冲突；npm 包 `misans` 的 `license` 字段 Apache-2.0 只覆盖打包脚本（作者 DSRKafuU），不构成对字体的授权。判定细则与移除记录见 [`compliance/external-sources.md`](compliance/external-sources.md) §5.1 / §6，字体口径与 [`ui-design.md`](ui-design.md) §6.2「内置资源」一致。
- **禁止**：AGPL-3.0 及附加条款（单向不兼容）；GPL-2.0-only（需评审）；闭源或来源不明包；任何联网 SDK（统计 / 崩溃 / 广告 / 账号）。
- **必须**：新增依赖登记进关于页第三方清单（`app-web/app/core/about-manifest.json`，构建时输出成 `third-party.json`）与 [`external-sources.md`](compliance/external-sources.md)；`package-lock.json` 入库——**dev.14 已生成 `app-web/package-lock.json`**，与 2.0.0-dev.14 的实际依赖锁一致（react 19.3.1 / zustand 5.1.0 / codemirror 系列 / vite 8.4.1 / typescript 7.0.2 / vitest 4.1.12 等，详见 `external-sources.md` §5）。
- **注意**：TypeScript 是 **Apache-2.0**（不是 MIT），Vite / Vitest 是 MIT；许可证判定一律以 `package-lock.json` 里的实际版本为准，不凭印象写。
- **为什么**：单栈必然带依赖；红线的目的是可追溯，不是「零依赖」本身。

### ADR-10 代码归档而非删除
- **决策**：Kotlin `core-format/`、`app/`（Compose）、`core-format-test/` 移入本地归档（`开发/archive/kotlin-2026-12/`，**不随首发公开**），保留只读；Python `vfc/` 冻结为 oracle，**解码器验收通过后再归档**。
- **为什么**：Kotlin 读侧 18 289 行是解码器的移植底稿（字段偏移、RLE、图像、回环口径都验证过），删掉等于丢一份已验证实现。
- **反悔条件**：解码器与它结论完全对齐并稳定 3 个版本后，可物理删除。

---

## 2. 分层与目录

```
┌──────────────────────────────────────────────────────────┐
│ android-host/（Kotlin 极薄壳，无产品逻辑）                 │
│   WebView · WebViewAssetLoader · SAF 文件桥 · 安装桥(空)   │
├──────────────────────────────────────────────────────────┤
│ app-web/（TS，唯一产品逻辑：React 19 + Vite）              │
│   ui/            编辑器界面（画布 / 图层 / 属性 / 图集）   │
│   model/         WatchfaceProject（上游模型）              │
│   engine/                                                  │
│     decode/      resource.bin → 模型（★ 新写）            │
│     encode-full/ 模型 → resource.bin（上游 compiler）      │
│     encode-patch/ 模型 + 原 bin → resource.bin（★ 新写）  │
│     image/       RLEv20 · 调色板 · sign 编解码             │
│     container/   文件头 · 面块 · 段表 · 记录表             │
│   io/            工程存盘（manifest.xml + resources/）     │
│   bridge/        宿主桥客户端（fs / install 的 JS 侧）     │
├──────────────────────────────────────────────────────────┤
│ 规格真值（文档）：docs/format-notes.md 等                  │
└──────────────────────────────────────────────────────────┘
```

| 路径 | 角色 | 谁能改 |
| --- | --- | --- |
| `app-web/` | **产品**：UI + 引擎全部在此 | 我们（上游代码修改需标注） |
| `android-host/` | 宿主壳 | 我们 |
| `vendor/VelaWatchFaceEditor/` | 上游纯净快照，只读 | 任何人不得改 |
| `docs/` | 规格真值 + 规划 | 我们 |
| `samples/` | golden 样本（`.bin` 不入库） | 只增不改 |
| `profiles/` | A 级机型参数（校准源） | 只增不改 |
| `archive/` | 退役说明（旧 Kotlin 代码在维护者本地归档，不随首发公开） | 不碰 |
| `vfc/` `tests/*.py` | 冻结 oracle（解码器验收后归档） | 不碰 |

---

## 3. 四条主流程

### 3.1 打开已有表盘（decode）

```
bin ──► container.decode（文件头 / 面块 / 段表 / 记录表）
     ──► 逐记录分流（type 0/2/3/4/5/6/7/8/9）
     ──► image 解码（sign + 调色板 + RLEv20 → RGBA）
     ──► 映射为 WatchfaceProject + 记录来源索引（key → 原 offset/size/blob）
     ──► 底稿 = 原 bin（只读保存，供 patch 用）
```

### 3.2 编辑后导出（patch encode）

```
底稿 bin + 模型 diff ──► 只重编被改动的记录 ──► 段表/记录表重排 ──► 文件头回填
     ──► 输出 bin：未编辑记录字节不变；受影响的 size/offset 按 m1-interface 口径重算
```

### 3.3 从零造盘（full build）

```
空白工程 ──► 控件 / 数据项 / 图集 ──► compiler 编码 ──► 布局回填 ──► bin
```

### 3.4 工程存盘 / 恢复

```
WatchfaceProject ──► serializeManifest（manifest.xml）+ resources/ 素材
                  ──► 宿主 SAF 写入用户选的工程目录
（打开已有包时：工程目录内额外保存底稿 .bin 引用，供下次 patch）
```

---

## 4. 边界规则（写代码前先认这几条）

1. **引擎里不出现机型分支**：机型差异只来自 `device-definition/*.json` 与 `profiles/devices.json`；出现 `if (device === "O62")` 即违规。
2. **UI 不直接碰字节**：字节操作全在 `engine/`，UI 只认模型与结果对象（便于单测与后续调整），**UI 层不得出现 `Uint8Array` 的偏移计算**。
3. **C 级字段只读**：可信度 A/B/C 沿用 [`format-notes.md`](format/format-notes.md)；C 级（Sprite / File / Translation / Slot 若干、Pointer / Arc 部分、176B 变体）**不得写回**，只能原样透传。
4. **未知记录不丢**：解码遇到未知 type / 未知尾部，保留原 blob 并标「不透明」，导出时原样写回。
5. **不猜数**：拿不准就记 `null` + `_todo`，禁止拍脑袋填值。

---

## 5. 性能与体积预算（Android 上必须守）

| 项 | 目标 | 说明 |
| --- | --- | --- |
| 打开 1.7 MB 包（sample3） | ≤ 1.5 s 到首帧可编辑 | 解码与缩略图分帧，重活进 Web Worker |
| 画布滚动 / 拖拽 | 稳定 60 fps | 图像用 `ImageBitmap` / 离屏 canvas 缓存，禁止每帧重解码 |
| 导出 464×464 多面 | ≤ 3 s | patch 模式只重编被改记录 |
| APK 体积 | 不设上限但记录 | 旧 Compose 版基线 10.5 MB；WebView 版 **2.1.1 实测 1.94 MB**（1,940,486 B，release，正式签名；2.1.0 为 1.93 MB，dev.25 为 1.92 MB）——早期 10.6 MB 里有 8.7 MB 是随包的 MiSans 字体，已按合规要求移除，只留 Noto Sans |
| 冷启动到工程列表 | ≤ 2 s | 资产本地加载，不读网络 |

---

## 6. 与旧实现的关系

| 资产 | 去向 | 用途 |
| --- | --- | --- |
| Kotlin `core-format`（18 289 行） | 本地归档（不随首发公开） | **解码器移植底稿**（字段偏移 / RLE / 图像 / 回环口径） |
| Kotlin `app`（10 375 行 Compose） | 同上 | UI 与交互的历史参考（页面清单见 [`ui-design.md`](ui-design.md)） |
| Python `vfc` + `tests/*.py` | 冻结，验收后归档 | **oracle**：`vfc verify` / `vfc rebuild` 只用于验收 |
| `project.json` 模型与 schema | 归档 | 历史追溯；新模型是 `manifest.xml` |
| 4 个 golden SHA-256 | **保留，写进 `app-web` 测试** | 回环验收硬门槛（见 [`decoder-spec.md`](decoder-spec.md) §4） |

---

## 7. 风险

| 编号 | 风险 | 影响 | 应对 |
| --- | --- | --- | --- |
| B1 | 上游编码器覆盖的 sign 与 O62 样本不一致（样本有 index256 / gray / index16 / 真彩） | patch 导出新图不被设备接受 | 先做「sign × 编码器」矩阵实测（[`decoder-spec.md`](decoder-spec.md) §5）；缺的在 `engine/image` 自己补 |
| B2 | 上游模型表达不了某些包（3 面变体、176B 面头） | 无法无损编辑 | C 级保持只读透传；记缺口 R-16 |
| B3 | WebView 性能不足（1.7 MB 大包） | 卡顿不可用 | V0.1 先跑性能基线；超预算则解码/导出挪 Web Worker 或 WASM |
| B4 | 上游 GPL 合规遗漏 | 许可纠纷 | `app-web/` 每个改过文件写来源；发版前跑核查清单 |
| B5 | SAF 目录树在部分 ROM 上不稳 | 打不开工程 | 兜底单文件 `ACTION_OPEN_DOCUMENT`；V0.6 做兼容矩阵 |
| B6 | 照搬上游 15 款 B/C 级机型参数 | 真机不显示 | 机型 status 分级，`ready` 只给 O62 |

---

## 8. 相关文档

- 版本流程与门禁 → [`roadmap.md`](roadmap.md)
- 解码器规格与验收 → [`decoder-spec.md`](decoder-spec.md)
- 宿主与桥 → [`android-host.md`](android-host.md)
- 安装预留接口 → [`install-extension.md`](install-extension.md)
- 迁移与归档 → [`migration.md`](archive/migration-2026-12.md)
- 格式真值 → [`format-notes.md`](format/format-notes.md) · [`m1-interface.md`](format/m1-interface.md) · [`payload-field-map.md`](format/payload-field-map.md) · [`p10-flag-semantics.md`](format/p10-flag-semantics.md)
- 旧路线留档 → [`archive/`](archive)
