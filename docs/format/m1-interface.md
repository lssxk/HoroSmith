# M1 接口契约（writer / quant / project / 测试）

> **状态：✅ M1 已交付**（2026-12）。本文件记录的接口全部已落地在 `vfc/` 里，
> 并有 `tests/roundtrip.py` 覆盖；后续改动必须同步更新本文件。
>
> 交付实测：3 个样本逐字节回环 100% 一致；`tests/golden.py` 3/3、`tests/roundtrip.py` 3/3；
> `vfc build` 示例工程 MAE 0.00、`verify` 13/13。细节见 §3.3。
>
> **M5 追加（2026-12）**：语义层 `vfc/semantic.py` + 构建引擎 `vfc/builder.py`，
> 字段语义与可信度见 `docs/format/format-notes.md`，`project.json` v2 见 [`archive/project-schema-kotlin.md`](../archive/project-schema-kotlin.md) §3.5（已归档），
> 回归 `tests/semantic.py`（850/850）。**本文 §1 的容器布局结论没有变化**。
>
> **2026-12-09（2.0.0-dev.12）权威边界**：本文件描述的是 `vfc/` 的读侧/重打包模型，级别 **B**。
> 线上出包链路（`app-web/app/core/compiler/`）已回归上游 VelaWatchFaceEditor 原样，写侧以
> 上游代码 + 9 份真实包逐块回环为 **A** 级（见 [`format-notes.md`](format-notes.md) §0.1）。
> 两者冲突处（4 字节对齐填充、载荷顺序、按面各写一份预览、按 key 去重）**以打包器为准**；
> 本文只用于解析/排查，不要再据此改写出包逻辑。
>
> 本文件是 M1 阶段**多 agent 协作的唯一接口约定**。改动必须同步更新本文件。
> 依据：`probe/resource-bin-逆向记录.md` + 对 `samples/O62/sample{1,2,3}.bin` 的逐字节核对（见 §1）。
> 红线见 `docs/HANDOFF.md` §4：不读本机反编译产物（`probe/jadx_*`，不入库）、不加第三方依赖、不 git、不删文件、不动 `待开发/`。

---

## 1. 已核实的容器模型（★ 与当前 `vfc/container.py` 的假设不同）

### 1.1 真实布局

```
0x000  168B  文件头（magic / aod_flag1 / face_count / aod_flag / preview_off / wf_id / wf_name）
0x0A8  160B  face0 块 = 88B 结构头 + 72B 名字块（"样式1" + u32 face_index）
0x148  160B  face1 块 = 同上
0x1E8  ...   面记录表：按 face0 的 10 个段顺序、再 face1 的，非空段各 count×16B
        ...   元素 blob（每段 16B，face0 的全部再 face1 的）
        ...   预览图（一个单图块，face0.preview_off 指向它；face1.preview_off = 0）
        ...   单图块（type=2，全局按 key 升序）
        ...   图集块（type=3，全局按 key 升序）
        ...   控件 blob（type=7，全局按 key 升序）
        ...   追加控件 blob（type=9，全局按 key 升序）
文件末尾即最后一个 widgetAdd 块的结尾，无尾部填充。
```

**旧实现的两个错误**（M1 必须修）：
1. `FACE_TABLE_AT = 0xA8` 只对 face0 成立；face1 在 `0xA8 + 160`，不是 `0x100`。
   每个 face 块 = 88B 结构头 + 72B 名字块；当前把 72B 名字块当成了 face1 的头，于是
   face1 只读到了「错位的第 9 段」，face1 的真实 image/imageArray/widget 全丢。
2. `Record.key` 的编号规则：**元素 key 按 face 内 0..n-1**（两个 face 都从 0 起，允许重复）；
   **image / imageArray / widget / widgetAdd 的 key 全局唯一**。但「key 归属哪个 face」与「key 大小」
   无关：实测 sample2 的 widget 是 face0=0,1,2,3,**6** / face1=**4,5**，sample3 是 face0=0..13,**16..25** /
   face1=**14,15**。**数据区（blob 区）的顺序才是按 key 全局升序**，与 face 归属无关。

### 1.2 面块（160B）

```
+0x00  u32  flags          = 0x80000000          （3 个样本全同）
+0x04  u32  preview_off    face0 = 预览图绝对偏移；face1 = 0
+0x08  10 × { u16 count, u16 pad, u32 offset }   ← 80B，段表
+0x58  68B  名字文本（UTF-8，剩余补 0）
+0x9C  u32  face_index    face0 = 0，face1 = 1
```

### 1.3 空段 offset = 「该段轮到时，分配游标的值」

游标从 `0x1E8` 开始，按 **face0 的段 0..9、再 face1 的段 0..9** 顺序推进：
每段 `offset = 当前游标`，然后 `游标 += 16 * count`（空段不改游标）。
例如 sample1 face0 的 sec4/5/6 都是 `0x328`（= sec7 的起点），face1 的 sec8/9 都是 `0x4B8`
（= 全部面记录表结束、元素 blob 起点）。**逐字节回环必须复现这个值。**

### 1.4 分配顺序（3 个样本总长度全部精确吻合）

1. 文件头 168B
2. face0 面块 160B、face1 面块 160B
3. 面记录表（按 §1.3 的游标推进）
4. 元素 blob：**只有 type=0 记录**（16B/条），face0 的全部再 face1 的（sample1 = 10+4 条 = 0x4B8..0x598）
5. 预览图块（一个完整单图块，长度 = 12 + body_len）
6. 单图块（type=2）全局按 key 升序
7. 图集块（type=3）全局按 key 升序
8. 控件 blob（type=7）全局按 key 升序
9. 追加控件 blob（type=9）全局按 key 升序

记录的 `size` 字段 = 该块**文件内字节长度**：
- 单图：`body_len = 8 + 压缩流长度`（不含 12B 块头），`size = 12 + body_len`
- 图集：`body_len = Σ(各帧段长)`（**不含** `4*count` 那张长度表），`size = 12 + 4*count + body_len`
- 元素/控件：按 blob 实际长度（16/20/56/76/88/136… B）

> 单图与图集的 `body_len` 定义**不同**，别混用（`probe/resource-bin-逆向记录.md` §4.2 对图集的
> `body_len` 描述有歧义，实测以本节为准）。

### 1.5 预览块有两个指针

预览图块就是一个**普通单图块**，**文件头 `+0x20` 与 `face0 面块 +0x04` 同时指向它**（同值）。
写入时两处必须一致；删除预览要把两处都清零，否则再解析会把后续数据误当预览块。

### 1.6 证据

| 样本 | 原长度 | 按 §1.4 预测长度 | 结论 |
| --- | ---: | ---: | --- |
| sample1 | 0x387F6 | 0x387F6 | ✅ |
| sample2 | 0x38D19 | 0x38D19 | ✅ |
| sample3 | 0x1AB7D7 | 0x1AB7D7 | ✅ |

全部 45 / 24 / 87 条记录的 `{key, zero, off, size}` 中 `zero` 恒为 0；块长度与 size 全部自洽。
**注意**：这些结论是对 **O62** 三个样本的实测，写入 `docs/` 时不要写成「所有机型通用」。

### 1.7 写回口径（P1 实测，Kotlin 侧已落地）

本节记录**写侧**的既定口径，实现见 `core-format` 的 `PackageWriter.toBytes()`；
`vfc/` 冻结不改，所以 Python 只认下面 A 级那段，B 级只由 Kotlin 侧承担。

**表盘名（文件头 `0x68..0xA7`，共 64B）**

| 区间 | 内容 | 级别 |
| --- | --- | --- |
| `0x68..0x7F`（24B） | 静态 UTF-8 名字，尾部补 0；`vfc/container.py` 只解码这 24B | **A**（4 个 golden 全在此区间内） |
| `0x80..0xA7`（40B） | 4 个 golden 全为 `0x00`；`vfc` 从不读取 | 保留零区 |
| 名字总长 25..64B | 需要用到保留零区，**设备是否显示完整名字未验证** | **B（未验证）** |
| `0x68 = FF FF FF FF` | 多语言联合体（`{index u24, type 6}` + 长度 + 偏移，指向 Translation 载荷） | **C（未建模）** |

写回规则（Kotlin 实现，逐条有测试）：

1. 只有「名字区是 **plain UTF-8 + 零填充**」时才改写 —— 即首个 0 之后全为 0，且首个 0 之前能
   **严格** UTF-8 解码、重编码后与原字节逐字节相同。这条同时覆盖「原始全 0 尾」与「本工具写出的
   长名字」，因此长名字可以反复编辑；而别家多语言 union 的字节不会被吃掉。
2. `0x68 = FFFFFFFF` 或其他非 plain 形态 → **整段不改写**，只在 `layoutWarnings` 里说明原因。
3. 编码按 **UTF-8 字符边界**截断（绝不切半个汉字），孤立代理项替换为 `U+FFFD` 并记 warning。
4. **diff 才写**：编码结果与现有 64B 完全相同时不写任何字节 —— 这是 4 个 golden 逐字节回环的前提。
5. 名字超过 24B 时只记一条「B 级未验证」warning，**不抛异常、不阻断导出**。

**预览图**

1. `preview != null` 时产物必须满足 `u32(out, 0x20) == u32(out, face0+0x04)`，且 face0 的指针
   **总是**重新指向新预览（覆盖「原来没有预览」的新建路径）；`preview == null` 时两处都写 0。
2. 传入的预览块必须自洽：`raw.size >= 12`、`body_len(raw[8:12]) == raw.size - 12`、
   格式码 ∈ `{0x10, 0x0E, 0x09, 0x05, 0x00}`；不合法直接拒绝，不动已有预览。
3. 块偏移/长度全局重算，预览块之后的所有记录自动跟随（不需要调用方管）。
4. 4 个 golden 的预览都是 **326×326**（不是 464×464）；这是样本事实，**不是**格式约束，
   引擎不校验宽高，尺寸由调用方（裁剪页）决定。
5. 改预览/删预览后的产物再 `parse → toBytes` 必须逐字节幂等（已测）。

> 证据：`core-format-test` 的 `semantic/PackageMetaTest`（9 条）；4 个 golden 的
> `setWfName(原值)` 产物 sha256 与原始文件完全相同。

### 1.8 从零建包的最小骨架（P2 实测）

不依赖任何模板 `.bin` 时，O62 可用下面这份**空白骨架**（0 记录、0 图、无预览）：

```
488 B = 168 B 文件头 + 2 × 160 B 面块（face0 常显 + face1 AOD）
header:  magic 5AA53412 @0x00
         +0x04 = 0x00       (工程版本末段；B/C：新包该写什么未验证)
         +0x06 = 0x01       (A 观测：4 个 golden 恒定，语义未验证 → 照抄)
         +0x10 = 0x00000800 (A 观测；B/C：1.9.x 固件样本是 0x900，不是格式常量)
         +0x16 = 0x01       (A 观测：4 个 golden 恒定 → 照抄)
         +0x1C = 0x0002     (face_count = 面块数，可推导)
         +0x1E = 0x0024     (A 观测；B/C：ext-02/03/04 是 0x26/0x46/0x67)
         +0x20 = 0          (无预览 → 双指针都为 0)
         0x28..0x67 全 0；0x68..0xA7 名字区（空 = 全 0）
face_i:  +0x00 = 0x80000000 (flags，A 观测 6/6)
         +0x04 = 0          (该面预览偏移)
         +0x08 起 10 组 {u16 count=0, u16 0, u32 offset=0x1E8}
                            ↑ 空段 offset **不是 0**，是「轮到该段时的游标值」
         +0x9C = face_index (0 / 1)
```

- 记录表起点 = `0xA8 + 160×2` = **`0x1E8`**。
- 空白骨架 sha256 = `a11aa546d2c19329e862b115f5143df503a3cef5fd9e7e1f1be274700a49c552`，
  **Kotlin / `devices.json` / Python 三方逐字节一致**（`vfc verify` → `OK images=0 ok=0 bad=0`，
  `vfc rebuild` 逐字节回环）。
- 面块必须**预置 10 个空段**，否则后续新增记录会被 `addRecord` 的段数检查拒绝。

> ⚠ **空白包的设备接受度是 C 级、未经验证**：上面只证明「结构自洽 + `vfc` 能收能还」，
> **不**证明手表接受「0 记录 / 无预览」的表盘。真机表现需实机导入确认。
> 同理，`+0x10` / `+0x1E` 的值只能来自同代样本或 `devices.json` 的 `blank` 段，**不是格式常量**。

---

## 2. 模块接口（硬契约，按此实现，跨模块只走这些签名）

### 2.1 `vfc/container.py`（负责人：format-writer）

只读解析，保持向后兼容（`cli.py` / `tests/golden.py` 已经在用 `Package`）：

```python
FILE_HEADER_LEN = 168
FACE_BLOCK_LEN  = 160
FACE_HEADER_LEN = 88
FACE_NAME_LEN   = 72
FACE_TABLE_AT   = 0xA8          # face0 块起点；face_i = 0xA8 + 160*i
RECORD_LEN      = 16

class Record:      key/type/index/zero/off/size/at  + .name
class Section:     name/count/off/records
class Face:        index/at/flags/preview_off/name/name_raw/sections
                   .section(name)
class Package:
    data, magic, aod_flag1, face_count, aod_flag, preview_off, wf_id, wf_name, header_raw
    faces: list[Face]（2 个）
    records  -> 全部记录（两 face 合并，去重按记录位置）
    .from_file(path)
    .images() / .configs() / .blob(record) / .summary()
```

- 保留 `NotAPackage`、`MAGIC`、`TYPE_*`、`SECTION_NAMES`。
- 解析仍要「自描述」：段表里的 offset 读文件，不硬算（但可断言一致性，失败时抛/警告）。
- 不要求容忍 face_count != 2 的包，但要按 `face_count` 循环而不是写死 2。

### 2.2 `vfc/writer.py`（负责人：format-writer）

```python
class Block:                        # 一个文件内数据块（预览/单图/图集）
    raw: bytes                      # 完整块字节（含 12B 头）
    kind: str                       # "preview" | "image" | "imageArray"
    key: int | None                 # preview 为 None
    .size / .type / .index / .w / .h / .sign
    @classmethod from_raw(raw, kind="image", key=None)

class RecordModel:                  # 16B 记录对应项
    key, block: Block, zero: int = 0

class SectionModel: name, records: list[RecordModel]        # .count / .is_empty

class FaceModel:
    flags, preview_off(field 由 writer 计算), name, name_raw, index_field, sections

class PackageModel:
    header_raw, magic, aod_flag1, face_count, aod_flag, wf_id, wf_name
    faces: list[FaceModel]
    preview: Block | None
    @classmethod from_package(pkg: Package) -> PackageModel   # 100% 无损
    def to_bytes(self) -> bytes                               # 按 §1.4 重排 + 回填
    def replace_image(self, key, block: Block) -> None         # 换图（会重算 size/offset）
```

**验收**：`PackageModel.from_package(Package.from_file(x)).to_bytes() == x`，3 个样本逐字节。

另需（给 `build` 用）：

```python
def encode_image_block(rgba: bytes, w: int, h: int, sign: int = SIGN_INDEX256,
                       quantizer=None) -> Block
    # 索引256：quant.quantize() -> palette+indices -> rle_v20_encode -> 12B 头
    # 其它 sign 见 vfc.image；须满足 decode_image_block(block) 能还原到等价像素
def encode_array_block(items: list[tuple[int,int,bytes]], sign=...) -> Block
```

### 2.3 `vfc/quant.py` + `vfc/png.py`（负责人：quantizer）

```python
# quant.py —— 零依赖，中位切分（median cut）+ Floyd–Steinberg 抖动
def quantize(rgba: bytes, w: int, h: int, max_colors: int = 255,
             dither: str = "none") -> tuple[bytes, bytes]:
    """返回 (palette_bgra, indices)。palette 固定 1024B（256×4，顺序 B G R A）；
    indices 长度 = w*h。0 号条目只给**完全透明**（a == 0）的像素；
    **0 < a < 255 的半透明像素必须保留自身 alpha**（设备调色板条目是 BGRA 4 通道，O62 真实样本里
    半透明像素占比很高：sample3 主图 437×415 就有 67760 个 0<a<128 的像素）。
    因此中位切分与最近色查找都要把 alpha 当作第 4 维（4D），不能二值化 alpha。
    抖动默认关闭（`dither="none"`）：实测抖动会让 RLE 体积涨 30~55%、逐像素误差变大；
    `dither="fs"` 是 opt-in，只用于抗渐变色带，质量按「8×8 块平均误差」判定而非逐像素 MAE。
    FS 误差扩散必须用向零截断（`int(dr*7/16)`），**不能用 `>>4`**（负数右移向 -∞ 取整
    会引入系统性负偏置，实测块误差 2.25 vs 1.31）。"""

def quantize_index256(rgba: bytes, w: int, h: int, max_colors: int = 255,
                      dither: str = "none") -> bytes:
    """= quantize() 的拼接字节流（palette + indices），直接就是索引块 raw。"""

def rgba_to_gray(rgba) -> bytes          # 灰度 sign=0x0E
def rgba_to_index16(rgba) -> bytes       # 4 位索引 sign=0x09（调色板 64B + 4bit 索引）
```

```python
# png.py —— 最小 PNG 读写（8 位，非隔行，color type 2/6；支持 filter 0..4）
def write_png(path, w: int, h: int, rgba: bytes) -> None
def read_png(path) -> tuple[int, int, bytes]   # (w, h, rgba)
```

**`vfc/image.py` 的改动（owner = quantizer）**：
- `quantize_index256(rgba, w, h, ...)` 的 RGB332 退化路径删掉，改为调用 `vfc.quant`；
- 颜色数 ≤ max_colors 时仍走「精确调色板」（无损，优先）；
- 保留 `decode_single / decode_list / raw_to_rgba / expected_raw_len / encode_single` 不变
  （`container`、`cli`、`tests` 都在用），只允许**追加**函数。

**质量验收**（O62 三个样本的全部图像帧，口径见 §3.1 第 5 项）：
- **alpha MAE ≤ 8**（半透明像素不能被抹掉，硬需求）；
- **可见像素（a>0）RGB MAE（按 a/255 加权）≤ 12**；
- 必须显著优于旧 RGB332 固定表（同图可见像素误差降低 ≥ 25%）；
- 464×464 单图耗时 ≤ 15 s（实测 none 0.07~0.8 s、fs 6.8~7.8 s，纯 Python）。
- 全 4 通道全像素 MAE 只作参考打印，**不作为通过判据**（全透明像素的 RGB 不可见，
  把它算进误差会让「透明多」的图永远失败——那不是质量指标）。

### 2.4 `vfc/project.py`（负责人：project-model）

```python
SCHEMA_VERSION = 1

class Project:
    version, target, name, canvas(w,h)
    template: str | None            # 复用某个 bin 的结构 blob（M1 的「模板替换式」）
    images: list[ImageSpec]         # 要替换/新增的图像资源
    aod: AodSpec                    # 息屏面（M1 只做 enabled/空元素）
    @classmethod load(path) -> Project        # 校验失败抛 ProjectError
    @classmethod from_dict(d) -> Project
    def to_dict(self) -> dict
    def validate(self) -> list[str]           # 返回错误列表，空 = 通过
    def dump(self, path) -> None

class ImageSpec:
    key: int            # 目标记录 key（type|index，如 0x02000001）
    src: str            # 相对 project.json 的 PNG 路径
    sign: str           # "index256" | "gray" | "index16"；缺省取 profile.default_sign
```

schema 文档（已归档：[`archive/project-schema-kotlin.md`](../archive/project-schema-kotlin.md)）写清楚**最小可用**字段、未知字段策略（报错而不是静默忽略）、
与 M5 的边界（element/widget/widgetAdd 语义未解 → M1 只支持「模板替换 + 尺寸/偏移重算」）。

### 2.5 `vfc/cli.py`（负责人：format-writer）

```
python3 -m vfc rebuild a.bin -o b.bin     # 解析→重打包，逐字节比对；不等则 exit 1
python3 -m vfc build project.json -o b.bin  # 由工程打包（模板替换式）
```

- `parse / verify / devices` 行为与参数保持不变；
- `build` 不再是 `_todo()` 占位（M1 模板替换 → M5 可编辑，实现在 `vfc/builder.py`）；
- 新增命令的 `-h` 说明写清楚支持范围（v1 模板替换 / v2 edits·arrays·add）；
- 出错走 stderr + 非零退出码，不吞异常。

---

## 3. 测试与验收

### 3.1 `tests/roundtrip.py`（负责人：roundtrip-tests）

```
python3 tests/roundtrip.py            # samples/ 下所有 .bin
python3 tests/roundtrip.py a.bin ...
```

必须覆盖：
1. **逐字节回环**：`to_bytes() == 原文件`（3/3 通过）
2. **结构等价**：重打包后再 `Package()` 解析，face/section/record 的 key+count+size 集合一致
3. **RLE 往返**：每张图 `rle_v20_encode(raw)` → `rle_v20_decode(..., raw_len) == raw`
4. **图像块往返**：`encode_single` → `decode_single` 的 w/h/sign/raw 一致
5. **量化往返**（需 quant 就绪）：解码 → `quantize_index256` → `raw_to_rgba` 的 MAE 上界
6. 汇总行格式与 `tests/golden.py` 一致（`N/M 通过`），失败 exit 1

**实际实现**：`tests/roundtrip.py`（1317 行，纯标准库）。命令行开关：
`--no-quant`（快速迭代）、`--no-boundary`（跳过边界用例）、显式路径参数。
输出 6 段，失败时打印「文件 + 记录 key（图集还有帧序）+ 首个不一致偏移 + 前后 16 字节」。

### 3.3 实测结果（M1 验收，2026-12）

| 项 | 结果 |
| --- | --- |
| 逐字节回环 | sample1/2/3 = 231414 / 232729 / 1750999 B，**三者全等** |
| 结构等价 + 幂等 | 20 段 / 45·24·87 条记录签名一致；再解再打包字节不变 |
| RLE 往返 | 13/7/25 图块、88/50/192 帧全过；10 组边界（空/单字节/127·128·129 游程/随机） |
| 图像块往返 | `encode_single→decode_single` 全过；图集 `encode_array_block` 重打包 31 块 |
| 量化（真实样本） | 330/330 帧，alpha MAE 0.00 / 可见 RGB MAE 0.00（418 万像素） |
| 量化（合成 16146 色） | none 6.66（≤12）、块误差 2.07；fs 块误差 1.33 < 2.07；旧 RGB332 基线 13.36 → 改善 50.1% |
| build 示例 | `samples/project-example/project.json` → 164954 B，替换 2 张 MAE 0.00，`verify` 13/13，产物 rebuild 幂等 |
| 依赖 | **零第三方依赖**：AST 扫描 `vfc/*.py` + `tests/*.py`（共 16 文件），全部 import 为「Python 标准库」或「本项目自身的 `vfc` 包」。<br>注：`python3 -I` 会把**当前目录**从 `sys.path` 移除（隔离模式语义），直接 `python3 -I -c "import vfc"` 必然 `ModuleNotFoundError`，这是 Python 行为而非依赖问题；验证需先 `sys.path.insert(0, '.')` |

### 3.2 全局验收（Lead 负责）

| # | 标准 |
| --- | --- |
| 1 | `python3 tests/golden.py` 仍 3/3 通过（改动后 face1 的图像也要解出） |
| 2 | `python3 tests/roundtrip.py` 3/3 逐字节一致 |
| 3 | `python3 -m vfc rebuild samples/O62/sample1.bin -o /tmp/r1.bin` 与原件 `cmp` 相同 |
| 4 | `python3 -m vfc build <示例工程> -o /tmp/b.bin` 成功，`verify` 通过，替换图像 MAE ≤ 12 |
| 5 | 无第三方依赖（`python3 -c "import vfc"` 在干净环境 OK）；无本机反编译产物内容 |
| 6 | 文档同步：`docs/HANDOFF.md` §2/§8、`docs/product.md` §11、`README.md` 状态表 |

---

## 4. 协作约定

- **文件所有权**：每个文件只有一个人写（见任务描述里的 write_scopes）。需要改别人的文件 → 发消息，不要动。
- **本机 `write` / `edit` 工具在 `/sdcard` 会报 `EINVAL`**（原子发布不支持）。
  一律用 bash 写文件：`cat > path <<'EOF' … EOF`，或 `python3 - <<'PY' … PY` 做替换。
  （`read` / `grep` / `glob` 工具正常可用。）
- 不要 `git init/commit/push`；不要删文件（只允许新建 / 原地改写）。
- 新增代码带 `# SPDX-License-Identifier: GPL-3.0-or-later` 头。
- 中文注释与文档；代码标识符英文。

---

## 5. M5 追加（语义层 / 可编辑 build）

本节是 M5 的新增契约，**不改变 §1 的容器布局结论**。

### 5.1 模块

```python
# vfc/semantic.py —— 载荷字段级读写（A/B/C 级见 docs/format-notes.md §4）
def parse_payload(type_code: int, raw: bytes) -> Payload   # 未知类型返回 RawBlob（原样透传）
class Payload:
    EDITABLE: tuple[str, ...]      # 可改字段名
    def apply(fields: dict) -> self          # 未知字段抛 SemanticError
    def to_bytes() -> bytes                 # 未改字段时与原 blob 逐字节一致
    def describe() -> str
```

覆盖：`Layout`(0)、`ImageBlock`(2)、`ImageArray`(3)、`Sprite`(4)、`FilePayload`(5)、
`Translation`(6)、`DataItem`(7：`DataItemText` / `DataItemImageNumber` / `DataItemImageValues` /
`DataItemPointer` / `DataItemArcProgress` / `DataItemLineProgress`)、`Slot`(8)、`Widget`(9)。

```python
# vfc/builder.py —— 工程 -> PackageModel（就地改）
def apply_project(model, proj) -> (errors: list[str], report: list[str])
def check_references(container) -> list[str]     # 全包引用完整性
def check_consistency(container) -> list[str]    # 语义提示（不阻断）
def quality_mae(src_rgba, dst_rgba) -> (alpha_mae, rgb_mae_visible, rgb_mae_all, n_vis)
```

```python
# vfc/writer.py 追加（记录级编辑，数据区顺序仍在 to_bytes 里重排）
PackageModel.scope(key, face=None) -> (face_index, RecordModel)   # 找不到 KeyError，重复 ValueError
PackageModel.next_index(type_code, face=None) -> int              # 元素按 face 内，其余全局
PackageModel.add_record(face, type_code, block, index=None) -> RecordModel
```

### 5.2 新增验收

```bash
python3 tests/semantic.py        # 期望 850/850 通过（156 条载荷往返 + 字段往返 + build 升级）
python3 -m vfc build samples/project-edit-example/project.json -o /tmp/e.bin   # v2 可编辑
python3 -m vfc rebuild /tmp/e.bin -o /tmp/e2.bin   # 必须逐字节一致（幂等）
```

**硬约束**：
1. `tests/golden.py` / `tests/roundtrip.py` / `rebuild` 三条 M1 验收**不许退化**；
2. v1 `project.json` 产物字节数仍是 **164954**（`tests/semantic.py` 断言）；
3. `edits` 不允许改 `type=2/3` 的 `w`/`h`/`format_code`（会破坏像素面与块头的一致性）；
4. C 级字段（Text / Pointer / 弧进度条 / Sprite / File / Translation / Slot）只做布局级读写，
   **不得当作已验证事实写进 UI 或文档**。
