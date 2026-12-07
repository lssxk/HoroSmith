# 解码器规格：`resource.bin` → 工程模型

| 项 | 内容 |
| --- | --- |
| 状态 | 规格定稿（2026-12-04）；实现见 [`roadmap.md`](roadmap.md) 的 **V0.4** 与 **V0.5** |
| 为什么新写 | 上游 `vendor/VelaWatchFaceEditor` **只有 encode，没有 decode**（证据见 §1） |
| 唯一模型 | `WatchfaceProject`（上游模型，`manifest.xml` 语义） |
| 输出三件套 | 工程模型 + 原 bin 底稿 + 逐记录来源索引 `key → {type, offset, size, blob}` |
| 格式真值 | [`format-notes.md`](format/format-notes.md) · [`m1-interface.md`](format/m1-interface.md) · [`payload-field-map.md`](format/payload-field-map.md) · [`p10-flag-semantics.md`](format/p10-flag-semantics.md) · [`font-atlas-spec.md`](format/font-atlas-spec.md) |

---

## 1. 为什么必须新写（事实）

| 证据 | 位置 |
| --- | --- |
| 资源编码器只有 `encode*`（`encodeSprite` / `encodeWidget` / `encodeSlot` / `encodeDataResource` / `encodeImageArrayResource` / `encodeSingleImageResource`） | `vendor/VelaWatchFaceEditor/src/app/core/compiler/resources.ts` |
| 编译入口只吃 `WatchfaceProject`（`manifest.xml`），输出 bin | `vendor/VelaWatchFaceEditor/src/app/core/compiler/index.ts` |
| 唯一的 bin 读取是「把文件原样推给模拟器」 | `vendor/VelaWatchFaceEditor/src/app/core/compiler/storage.ts`：`readResourceBinBytes` |
| 工程导入只认 `manifest.xml` 目录 | `vendor/VelaWatchFaceEditor/src/app/core/projectIO.ts`：`importProjectFromEntries` |
| 反向能力：无 | 全库 grep `decodeResource` / `parseBin` / `importFromBin` 均 0 命中 |

结论：**「打开别人的表盘」这条能力 100% 由本项目新增**，上游一行也没有。

---

## 2. 记录类型 → 模型节点映射

> 左边是 `resource.bin` 的 16B 记录 `key = type<<24 | index`；右边是 `manifest.xml` 的资源节点。
> 可信度沿用 A/B/C（[`format-notes.md`](format/format-notes.md)），**C 级只读透传、不写回**。

| type | 记录 | → 模型节点 | 可信度 | 可写字段 | 备注 |
| ---: | --- | --- | --- | --- | --- |
| 0 | Layout（元素） | `Theme > Layout` | A | `x` / `y` / `ref` | 16B；face 内编号 0..n-1 |
| 2 | Image（单图） | `Image` | A | `src` / `w` / `h` | 全局 key 唯一 |
| 3 | ImageArray（图集） | `ImageArray` | A | `src[]` / `w` / `h` | 帧序 A 级（[`font-atlas-evidence.md`](format/font-atlas-evidence.md)） |
| 4 | Sprite | `Sprite` | C | **无** | 全样本 0 条；只透传 |
| 5 | File | `File` | C | **无** | 只透传 |
| 6 | Translation | `Translation` | C | **无** | 只透传 |
| 7 | DataItem* | `DataItemText` / `DataItemImageNumber` / `DataItemImageValues` / `DataItemPointer` / `DataItemArcProgressBar` / `DataItemLineProgressBar` | Text/ImageNumber/ImageValues/线进度 = A；Pointer/Arc = B | `format` / `sources` / 样式（A 级字段） | 6 个子类型按载荷首字节/标签区分 |
| 8 | Slot | `Slot` | C | **无** | 15 条实测；`4+4·items` 主流形状 |
| 9 | Widget | `Widget` | A（名字/跳转/子项/flex） | `flex*` / 子项坐标 / `ref` | 105 条实测 |

**key 归属规则**（实现时必须遵守）：
- 元素（type 0）在 **face 内** 编号 `0..n-1`，两个 face 可重复；
- image / imageArray / widget 的 key **全局唯一**；
- 「记录属于哪个 face」**不能**由 key 大小推断（sample2 的 widget：face0 = 0,1,2,3,6；face1 = 4,5）；
- 数据区顺序按全局 key 升序（**不是**用户可自由选择的顺序），导出时必须复现。

---

## 3. 容器解码步骤（按 m1-interface 逐字节口径）

```
1. 文件头 168B
   +0x00 magic 5A A5 34 12 · +0x1C face_count · +0x1E aod_flag · +0x20 preview_off
   +0x28 wf_id（ASCII） · +0x68 wf_name（UTF-8，到 0x80）
2. 面块：face_i = 0xA8 + 160*i
   160B = 88B 结构头 + 72B 名字块
   +0x00 flags(0x80000000) · +0x04 preview_off · +0x08 10 段 × {u16 count, u16 pad, u32 offset}
   +0x58 名字 · +0x9C 面分组字节（见 p10：不是面号）
3. 段区：从 0x1E8 起，按 face0 段0..9 → face1 段0..9 推进
   每个非空段 = count × 16B 记录
   ★ 空段 offset = 该段轮到时的游标值（不是 0）——导出必须复现
4. 16B 记录 = {key u32, zero u32, offset u32, size u32}
   offset 是文件内绝对偏移；size 是块字节长度
5. 按 type 解码块（图像见 §3.1，语义见 §2）
```

### 3.1 图像块

| 形态 | 口径 |
| --- | --- |
| 单图 | `sign` @0 · `bpp` @1:2 · `w`/`h` @4:8 · `body_len = 8 + 压缩流长度` @8:12 · magic `E0 21 A5 5A` @12:16 · `meta = (raw_len<<4)|bpp` @16:20 · RLEv20 @20: |
| 图集 | `sign` @0 · `count` @1 · `4` @2 · `0` @3 · `w`/`h` @4:8 · `body_len = Σ段长`（**不含** `4*count` 长度表）@8:12 · 长度表 @12: · 随后 count 段（每段 8B 头 + RLE） |
| 调色板 | 256 × BGRA = **1024B**，位于 raw 最前；索引块 `raw_len = 1024 + w*h`；**alpha 必须保留**（O62 样本大量半透明） |
| 灰度 0x0E | 无调色板，raw = `w*h` 灰度字节 |
| 索引 16 色 0x09 | 64B 调色板 + 4bit 索引 |
| RLEv20 | `b&0x80` → 字面量（后随 `(b&0x7F)` 个**像素**）；`b&0x80==0` → 重复 `b` 个**像素**。像素单位由 `pixelType` 决定：indexed8=1、RGB565A8=3、RGBA32=4 字节。**不是字节数**（2026-12-09 dev.12 按 9 份真实包回环改判） |

**不以「字节一致」为验收**：我们的编码器比官方更省字节属正常；但容器层（头 / 段表 / 偏移 / 记录表）**必须逐字节可复现**。

---

## 4. Golden 验收（硬门槛，写进测试常量）

| 样本 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `samples/O62/sample1.bin` | 231 414 | `d83a2a6df38bd6f061a14c3e3d205b5d0d8c630abe94057fadcf3477be9b3e5b` |
| `samples/O62/sample2.bin` | 232 729 | `dac438bca4b139bf7b41ae7666b75c426c468bb8d795675ca2dd5ac3e615d004` |
| `samples/O62/sample3.bin` | 1 750 999 | `611a782ba6440f8067ea5a8a958da4ee54fda85a8e279b710cd670bbe5257bdd` |
| `samples/O62/third/ext-01.bin` | 169 351 | `323b8786806a1ba9f59854c210cdac0e4869090040e442ae5b6a7af87bbe4f5c` |

**验收链路**（V0.4 / V0.5 各跑一遍）：

```
① decode(bin) → project           必须不抛错、不丢记录
② patch(project, 不改动) → bytes  必须 == 原 bytes（SHA-256 相等）
③ patch(project, 改 1 处) → bytes  未编辑记录 0 差异；改动可逐项解释
④ decode(②的产物) → 结构与①等价
```

**补充断言**
- 图像数量：`sample1/2/3` = 13 / 7 / 25 个图块；图集帧 88 / 50 / 192。
- `ext-02`（3 面）/ `ext-03` / `ext-04` / `ext-05`：**只要求不崩** + 断言 `face_count` / 面块长度 / 记录条数；写回不支持的部分标 C 级。
- `full` 造盘产物：`vfc verify` 全绿 + `vfc rebuild` 幂等。

---

## 5. sign × 编码器矩阵（V0.2 造盘前必须先测）

> 风险 B1：上游编码器只覆盖若干格式，而 O62 样本用到的 sign 可能更全。**先测矩阵，再决定补写哪些编码器。**

| sign | 含义 | 解码 | 上游编码器 | 我们的计划 |
| --- | --- | --- | --- | --- |
| 0x10 | 索引 256 | ✅ 必做 | `indexed8` | 复用 + 对齐（半透明保留、调色板量化） |
| 0x0E | 灰度 | ✅ 必做 | 未见 | 自己补（用例少，成本低） |
| 0x09 | 索引 16 | ✅ 必做 | 未见 | 自己补 |
| 0x00 / 0x05 | 真彩 | ✅ 必做 | `RGBA32` / `RGB565A8` | 复用 + 校验位宽 |
| RLE 变体 v10 / v11 | 其它机型 | ⏳ | 未见 | 先只支持 v20（O62）；其它机型标注 |

**矩阵跑法**：对每个 golden 样本，统计「出现的 sign / 记录类型 / 图块数」，与上表对齐；缺的写进缺口清单（R-16）。

---

## 6. patch 写回规则（逐字节的命门）

1. **底稿不变式**：未编辑记录的 `blob` 一律从原 bin 原样拷贝，**不进解码再编码的回环**（避免量化/RLE 差异污染）。
2. **重编顺序**：按原数据区顺序（普通单图 → 图集 → 控件）重排放置；被改记录的旧位置不回收，整体后移。
3. **段表回填**：`count` 取新值；`offset` 按「先布局后回填，两遍扫描」口径；**空段 offset = 游标值**。
4. **文件头回填**：`preview_off`（face0 与文件头 +0x20 两处同值）、`face_count`、`aod_flag`（按位改，不整体覆盖）。
5. **幂等**：`patch(decode(x)) == x`；`patch(patch(x))` 不得再次改变字节。
6. **大小预算**：导出物不得比原包大 20% 以上（旧口径，超出即视为异常）。
7. **差异报告**：每次导出生成 `{key, type, field, old, new, deltaBytes}` 清单，验收时逐项签字。

---

## 7. 降级与只读策略

| 情形 | 行为 |
| --- | --- |
| C 级记录（type 4/5/6/8 及 Pointer/Arc 的 C 部分） | 列表可见、可选中、属性面板只读；导出原样透传 |
| 未知 type / 未知尾部字节 | 记为「不透明记录」，保留 blob，导出原样写回 |
| 记录解不出字段（缺证据） | 显示「待确认」，**禁止写回**，禁止猜测偏移 |
| 面结构变体（176B / 3 面以上） | 只读打开；导出禁用并提示（能力边界，不硬编造） |
| 样本与规格冲突 | 以样本为准，同时改 [`format-notes.md`](format/format-notes.md)；冲突要留证据 |

---

## 8. 测试清单（实现时逐条落）

| 编号 | 测试 | 断言 |
| --- | --- | --- |
| D-01 | 文件头解析 | magic / face_count / aod_flag / wf_id / wf_name 全对 |
| D-02 | 面块解析 | face_i = 0xA8+160i；10 段计数与偏移 |
| D-03 | 记录表解析 | key/offset/size 与 vfc parse 逐条一致 |
| D-04 | 单图解码 | w/h/sign/raw_len；像素与解码参考实现一致 |
| D-05 | 图集解码 | 帧数 88/50/192；帧序与 atlas 一致 |
| D-06 | 调色板 | 1024B BGRA；半透明像素保留 |
| D-07 | 语义映射 | type 0/7/9 字段落到模型字段，值正确 |
| D-08 | 回环不改 | `patch(decode(x)) == x`（4 样本） |
| D-09 | 单点编辑 | 未编辑记录 0 差异 + 差异清单可解释 |
| D-10 | 幂等 | 二次 patch 不变 |
| D-11 | C 级只读 | 写回 API 拒绝 C 级字段（抛错用例） |
| D-12 | 不透明透传 | 未知记录原样保留 |
| D-13 | 性能 | sample3 ≤ 1.5 s 解码；导出 ≤ 3 s |

---

## 9. 缺口清单（解码器视角）

| 编号 | 缺口 | 现状 | 影响 |
| --- | --- | --- | --- |
| R-16 | sign 集合 × 编码器覆盖（v10/v11、灰度、16 色、真彩） | 上游只覆盖 3 种 | 其它机型/其它压缩不做 |
| R-17 | 176B 面头 / `face_count` 变体写回 | 未解 | 只读；不克隆这类包 |
| R-18 | Slot 的 `movable` + Position 分支 | 无样本 | 只读 |
| R-19 | Sprite / File / Translation 真实载荷 | 全样本 0 条 | 只读透传 |
| R-20 | `editor.config.json` 的图层树与 bin 记录的精确对位 | 仅 4 套实文件 | 影响「按图层名显示」，不影响核心 |

> 缺口不阻塞 V0.1–V0.5；R-16 与 R-19 影响 V0.2/V0.3 的组件覆盖面，需在造盘阶段前定。
