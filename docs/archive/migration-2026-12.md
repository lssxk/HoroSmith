> ⚠️ **已归档（2026-12 仓库整理）**。迁移已执行完毕：Kotlin 代码已移入维护者本地归档（不随首发公开），`vfc/` 与 `tests/` 留在根目录作 oracle。
> 保留作为归档决策、步骤与回滚记录；当前目录说明见 [`../../archive/README.md`](../../archive/README.md)。

# 迁移与归档（2026-12-04）

| 项 | 内容 |
| --- | --- |
| 目的 | 从「Kotlin 双实现 + Python oracle」迁到「TS 单栈 + Android 单端」，把退役资产**移动归档**（不删除） |
| 依据 | [`architecture.md`](../architecture.md) ADR-02 / ADR-10 |
| 原则 | **只许移动、不许删除**；归档目录只读；归档后旧文档加横幅，旧代码留 `README.md` 说明 |

---

## 1. 目标目录树

```
.
├── app-web/                         ★ 产品（TS/React，由 vendor fork 而来，允许改）
├── android-host/                    ★ 极薄 WebView 壳（Kotlin）
├── vendor/VelaWatchFaceEditor/      上游纯净快照（只读，不改）
├── docs/                            规格真值 + 规划（本目录）
├── samples/                         golden 样本（.bin 不入库）
├── profiles/                        A 级机型参数（校准源）
├── archive/                         ★ 退役资产（只读）
│   ├── kotlin-2026-12/              core-format / app(Compose) / core-format-test
│   ├── python-vfc-2026-12/          解码器验收通过后迁入
│   └── README.md                    归档说明
├── apk构建/                         构建产物（不入库）
├── 待开发/                           安装阶段材料（不入库，暂停）
├── probe/                           逆向证据（只读，不参与产品）
└── tools/                           预留脚本
```

**新目录命名的一次性决定**：产品前端叫 `app-web/`（避免与旧 Compose 的 `app/` 混淆）；壳叫 `android-host/`。名字不再改。

---

## 2. 文件去向表

### 2.1 保留（继续有效）

| 路径 | 去向 | 说明 |
| --- | --- | --- |
| `docs/format-notes.md` | 留 | **格式真值**，解码器依据 |
| `docs/m1-interface.md` | 留 | 容器逐字节口径 |
| `docs/payload-field-map.md` | 留 | 语义字段偏移 |
| `docs/p10-flag-semantics.md` | 留 | `+0x1E` 按位方案（ADR 已引用） |
| `docs/font-atlas-spec.md` / `font-atlas-evidence.md` | 留 | 字体图集规格与证据 |
| `docs/ui-design.md` | 留（加横幅） | 设计 token / 线框 / 合规页清单，与栈无关 |
| `docs/feature-inventory.md` | 留（加横幅） | **需求基线**（247 条）；状态列标注为「Kotlin 1.0.2 基线」，新状态按 V 阶段重挂 |
| `docs/reference-inventory.md` | 留（改口） | 外部资料粮仓；§5 覆盖矩阵对解码器仍有效 |
| `docs/external-sources.md` | 留（改口） | 上游角色从「参考实现」升为「基座」 |
| `samples/` | 留 | golden 样本（`.bin` 已 gitignore） |
| `profiles/devices.json` | 留 | A 级机型参数，ADR-06 的校准源 |
| `probe/` | 留（只读） | 逆向证据，不改不删 |
| `待开发/` | 留（暂停） | 安装材料 |

### 2.2 归档（移动，不删）

| 路径 | → 归档目录 | 原因 |
| --- | --- | --- |
| `core-format/`（18 289 行） | `archive/kotlin-2026-12/core-format/` | 解码器移植底稿（字段/RLE/图像/回环口径） |
| `core-format-test/` | `archive/kotlin-2026-12/core-format-test/` | 4 golden SHA 的历史锁 |
| `app/`（Compose 10 375 行） | `archive/kotlin-2026-12/app-compose/` | UI 历史参考；页面清单见 `ui-design.md` |
| `app/build.gradle.kts` 等根构建 | `archive/kotlin-2026-12/` | 保留 Gradle 安装脚本用于旧 APK 复现（可选） |
| `vfc/` + `tests/*.py` | `archive/python-vfc-2026-12/` | **解码器验收通过后**再迁；在此之前保持可跑（oracle） |
| `docs/apk-plan.md` | 已迁 `docs/archive/apk-plan-kotlin.md` | ✅ 已完成 |
| `docs/project-schema.md` | 已迁 `docs/archive/project-schema-kotlin.md` | ✅ 已完成 |
| `docs/HANDOFF.md`（旧） | 已快照 `docs/archive/HANDOFF-2026-12-kotlin.md` | ✅ 已完成 |
| `docs/design-v1.md`（旧） | 已快照 `docs/archive/design-v1-2026-12-kotlin.md` | ✅ 已完成 |

### 2.3 新增（本批文档已落地）

`docs/architecture.md` · `docs/app-plan.md` · `docs/decoder-spec.md` · `docs/android-host.md` · `docs/install-extension.md` · `docs/migration.md`（本文）· 重写 `HANDOFF.md` / `design-v1.md` / `README.md` / `CONTRIBUTING.md` / `docs/README.md`。

---

## 3. 代码归档的执行步骤（在 V0.1 开工时做）

> 现在**还没迁**：解码器要把 Kotlin 读侧当移植底稿，源码留在原位更好比对。V0.1 开始后按下面顺序执行，执行前先跑一遍 golden 确认当前状态可验证。

```bash
# 0) 记录当前 golden（迁之前先证明 Python 轨还是绿的）
python3 -m vfc verify samples/O62/sample1.bin
python3 tests/roundtrip.py

# 1) 建归档目录 + 说明
mkdir -p archive/kotlin-2026-12
# 2) 移动（逐个 mv，不用通配，避免误伤）
mv core-format archive/kotlin-2026-12/
mv core-format-test archive/kotlin-2026-12/
mv app archive/kotlin-2026-12/app-compose
mv build.gradle.kts settings.gradle.kts gradle.properties archive/kotlin-2026-12/    # 可选：旧 APK 复现用
# 3) 写归档说明（见 §4）
# 4) 校验：新树里不再有 android.* 的生产代码
grep -R "import android\." archive/kotlin-2026-12/app-compose | wc -l   # 只应出现在归档里
```

**注意**：`vfc/` 与 `tests/*.py` **这一轮不迁**（解码器验收需要 oracle）；等 `app-plan.md` V0.3 门禁全绿后，再迁 `archive/python-vfc-2026-12/`。

---

## 4. `archive/README.md` 内容要求（必须写）

1. 归档日期、原因、决策来源（指向 `docs/architecture.md` ADR-10）。
2. 每个子目录一句话：里面是什么、为什么留、还能怎么用（移植底稿 / 历史参考 / 旧 APK 复现）。
3. **明确警告**：`archive/` 不参与当前产品构建、不受测试覆盖、不接收新功能。
4. 旧 Kotlin 版 APK（1.0.x）仍在 `apk构建/`，若需复现构建，用归档里的 Gradle 脚本。

---

## 5. 链接与引用修复清单

| 文档 | 需要改的地方 |
| --- | --- |
| `README.md` | 目录树、快速开始（换成 `npm` / `gradle :android-host:assembleDebug`）、文档索引 |
| `CONTRIBUTING.md` | 收什么/不收什么（加 TS、npm 依赖政策）；自检命令换成 `npm test` |
| `docs/README.md` | 索引全文重写（新文档 + 归档分区） |
| `docs/HANDOFF.md` | 全文重写（新架构、阅读顺序、红线） |
| `docs/design-v1.md` | 定位/范围/栈/里程碑重写；里程碑指向 `app-plan.md` |
| `docs/feature-inventory.md` | 顶部加横幅；§21 的 R 编号与 `decoder-spec.md` §9 对齐（R-16…R-20） |
| `docs/ui-design.md` | 顶部加横幅（设计有效，实现栈已换）；交互要补「移动端手势」一节 |
| `docs/reference-inventory.md` | §0 口径更新：VWFE 从「参考」升为「基座」；zip 封装仍取消 |
| `docs/external-sources.md` | VWFE 行：用法改为「fork 为产品基座」，义务列加「修改标注」 |
| `vendor/VelaWatchFaceEditor/SOURCE.md` | 不改（它是上游快照的说明）；但要在 `app-web/README.md` 写明派生关系 |

---

## 6. 迁移验收（做完执行一遍）

- [ ] 活动文档里**没有指向已归档路径的死链**（`docs/*.md` 逐条点检）。
- [ ] `docs/archive/` 每个文件顶部有归档横幅。
- [ ] `archive/kotlin-2026-12/` 有 `README.md` 说明四件事。
- [ ] 新树里 `grep -R "import android\."` 只命中 `android-host/`（壳）。
- [ ] `app-web/` 有 `LICENSE`、`MODIFICATIONS.md`、`README.md`（派生说明）。
- [ ] 文档里出现的金色哈希、样本数、图块数（13/7/25、88/50/192）与 `m1-interface.md` 一致。
- [ ] 旧文档不再被活动文档引用为「执行依据」（只允许作为历史/证据引用）。

---

## 7. 回滚

如果单栈方案在 V0.1 被证伪（宿主跑不起来 / 性能不可接受）：
1. `archive/` 里的 Kotlin 源码可直接移回根目录（`mv` 反向操作）。
2. `docs/archive/` 的 `apk-plan-kotlin.md` / `design-v1-2026-12-kotlin.md` 提供完整的回退路线。
3. 旧的 4 个 golden 哈希与 `profiles/devices.json` 都没动，回退后仍可验证。
