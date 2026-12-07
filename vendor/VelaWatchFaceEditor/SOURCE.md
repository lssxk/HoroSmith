# 来源与使用说明

> 本文件由 **vfc 项目**添加，不属于 VelaWatchFaceEditor 原作者。

---

## 来源

| 项 | 值 |
| --- | --- |
| 仓库 | <https://github.com/YULIANGMAX/VelaWatchFaceEditor> |
| 作者 | YULIANGMAX（米坛社区 BandBBS） |
| 上游版本 | v0.3.0（2026-11-05 更新） |
| 引入日期 | 2026-12-02 |
| 引入方式 | main 分支源码快照，完整引入 |
| 未包含 | `node_modules/`、构建产物 |

---

## 许可证

**GPL-3.0**（全文见同目录 [LICENSE](LICENSE)）。

上游与本项目（vfc）同为 **GPL-3.0-or-later**，**许可证兼容**，因此可以引入、修改与分发。

已履行的引用义务：

1. 保留上游 `LICENSE` 全文
2. 保留原作者版权声明
3. 标注本项目对其的任何修改（见「本项目改动」）
4. 整体维持 GPL-3.0

---

## 为什么引入

本项目在「表盘编辑 → 导出」链路上有 4 类关键知识缺口，该库全部覆盖：

| 本项目缺口 | 该库对应文件 |
| --- | --- |
| `resource.bin` 包格式 | `docs/resource-bin-format.zh-CN.md`（14 KB） |
| 资源类型 → 记录 `type` 映射 | `src/app/core/compiler/index.ts` 的 `TYPE_BY_RESOURCE` |
| 图像编码（RGBA32 / RGB565A8 / indexed8） | `src/app/core/compiler/image.ts`、`src/app/core/lvglImageEncoder.ts` |
| 工程模型与布局语义 | `src/app/format-definition/manifest-spec.json`（31 KB）、`src/app/core/model.ts` |
| 属性面板应包含哪些字段 | `src/app/components/Inspector.tsx` |
| 合法性与校验规则 | `src/app/core/validation.ts`、`semanticRules.ts` |

---

## 使用边界（重要）

**本目录是纯净快照与 diff 基准，不是产品源码目录。**

1. 本目录**已 fork 为产品基座**：产品逻辑在 `app-web/`（TS/React），`vendor/` 保留上游原样，**只作纯净快照与 `diff` 对照**
2. 本目录内的文件**保持与上游逐字节一致**：任何产品改动都落在 `app-web/`，并按 GPL-3.0 §5(a) 在每个改过的文件头标注「修改自 VelaWatchFaceEditor + 日期 + 内容」（逐文件清单见 `app-web/MODIFICATIONS.md`）
3. 本项目 Python `vfc` **独立实现**，可对照其行为，但**不复制其算法文件**
4. **不要把本目录当作本项目产品打包分发**
5. 若将来确有复用，须在复用处标注来源与许可证
6. `src/app/core/adb.ts`、`dialogs/DeviceDeployDialog.tsx` 涉及**安装/传输**：App 内入口虽然存在（`App.tsx` / `BuildBinDialog.tsx` / `DeviceDeployDialog.tsx`），但 **ADB 仅在桌面 Tauri 构建启用，Android APK 内不可用**（`isTauriApp` 恒 false），传输协议代码不在 APK 运行路径

---

## 本项目改动

- **新增**本文件 `SOURCE.md`
- **删除** `.github/`（上游 CI 配置，本项目不需要）
- **未修改任何源码**：本目录内 `src/`、`docs/`、`examples/` 全部为上游原样（对比基准）

## `examples/` 的处理

`examples/`（`FLUX/`、`Simple/` 等上游示例工程）**按 GPL-3.0 原样保留**，只作为理解格式与 `diff` 的材料；**未用于产品内置素材**——App 的示例工程、默认组件素材与图标均由项目自己生成或来自已登记的开源依赖（见 `docs/compliance/external-sources.md`），不含上游示例里的图片与设计。

---

## 上游的自我声明（原样引用）

上游 `docs/manifest-xml-format.zh-CN.md` 开头写道：

> 本文档详述之 `manifest.xml` 标签标准、节点层级、属性语义、表达式语法及数据模型，**系基于公开表盘工程样本与固件特征，通过 AI 辅助逆向工程与反推分析交叉验证得出，并非小米官方发布的正式公开说明文档**。

即：**上游的格式知识同样来自逆向，不是官方发布。**

因此本项目引用其结论时，仍须按 `docs/o62-transport.md` 同级的 **A / B / C 可信度分级**处理，未经验证的内容不得当作既成事实。
