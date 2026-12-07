# archive —— 退役资产说明（只读）

> **警告**：本目录不参与当前产品构建、不受测试覆盖、不接收新功能、不修 bug。
> 决策来源：[`../docs/architecture.md`](../docs/architecture.md) ADR-10；归档记录：[`../docs/archive/migration-2026-12.md`](../docs/archive/migration-2026-12.md)。

## 本目录现在有什么

旧 Kotlin / Compose 实现（1.0.x）**不随首发公开**，已移到维护者本地目录
`开发/archive/kotlin-2026-12/`（该目录不入库）。公开仓库里不提供它的源码。

保留说明而不直接删掉，是为了让后来者知道：

| 资产 | 现在在哪 | 还能怎么用 |
| --- | --- | --- |
| Kotlin `core-format`（22 `.kt`） | 维护者本地归档 | 新解码器的**移植底稿**（字段偏移 / RLE / 图像 / 回环口径） |
| Kotlin Compose `app-compose`（26 `.kt`） | 维护者本地归档 | UI 与移动端交互的历史参考 |
| `core-format-test`（152 用例） | 维护者本地归档 | 4 golden 逐字节回环的历史锁 |
| `licenses/MiSans-font-license.txt` | **本目录（留档）** | 历史字体许可：dev.14 合规修复后 App 不再使用/分发 MiSans，只保留协议原文备查（原因见 `docs/compliance/external-sources.md` §5.1） |

**Python `vfc/` 与 `tests/*.py` 不在本目录**：它们是解码器验收的冻结 oracle，按
[`../docs/roadmap.md`](../docs/roadmap.md) 在 V0.5 门禁通过后再考虑归档。

## 使用纪律

1. 只读：不在本目录改代码、不修 bug、不加功能。
2. 引用旧实现时，在文档里写明「本地归档 / 移植底稿 / 不随首发公开」，不要当成当前产品。
3. 需要回滚架构时，由维护者从本地归档反向移动（见 [`../docs/archive/migration-2026-12.md`](../docs/archive/migration-2026-12.md) §7）。
