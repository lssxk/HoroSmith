> ⚠️ **已归档（2026-12-04）**。项目已改为「VelaWatchFaceEditor 基座 + TS 单栈 + Android 单端」；
> 本文档描述的 Kotlin / Compose / 桌面路线**不再执行**。保留仅供追溯，相对链接可能已失效。
> 当前有效文档见 [文档索引](../README.md)。

---

# `project.json` 工程模型 schema（version 1 / 2）

> 状态：**M1 最小可用版 + M5 可编辑版**。实现是 `vfc/project.py`（已退役，不入库），
> 落地到字节的是 `vfc/builder.py`（已退役，不入库），字段语义见
> [`docs/format-notes.md`](../format/format-notes.md)，示例见
> `samples/project-example/`（v1；已退役，不入库）与
> `samples/project-edit-example/`（v2；已退役，不入库）。
>
> | version | 能力 | 老工程兼容 |
> | --- | --- | --- |
> | `1` | **模板替换**：换单图 + 重算 size/offset（M1） | ✅ 原样可用，产物字节数不变 |
> | `2` | **可编辑**：v1 全部能力 + `arrays`（换图集） + `edits`（改字段） + `add`（新增记录） | ✅ 新增字段**一律可选**，不写等于 v1 |
>
> ⚠ `version` 是硬门槛：`1` 下出现 `edits` / `arrays` / `add` 会直接报错（不静默忽略）。

---

## 1. 顶层字段

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `version` | int | ✅ | schema 版本。**`1` 或 `2`**（见文首表）；其它值直接报错 |
| `target` | string | ✅ | 目标机型 id 或别名（如 `O62` / `ws4` / `mijia.watch.o62`）。用 `vfc.profile.find(vfc.profile.load(), target)` 校验 |
| `name` | string | ✅ | 工程显示名（非空）。`build` 未给 `-o` 时用它当输出文件名 |
| `canvas` | object `{w,h}` | ✅ | 画布尺寸（px）。`w` / `h` 为 1..65535 的整数；必须等于机型 `profile.size`（`size` 为 `[0,0]` 的待样本机型跳过此检查） |
| `template` | string \| null | ✅ | 「模板替换式」用的模板 `.bin` 路径，**相对 `project.json` 所在目录**（也接受绝对路径）。`null` 留给未来「新建工程」，M1 的 `validate()` 会报错 |
| `images` | array\<ImageSpec\> | ✅ | 要替换的单图列表。可为空（空 = 只按模板重排、不改任何图；`build` 会提示） |
| `aod` | object `{enabled,elements}` | ✅ | 息屏面（AOD）信息，只记录 `enabled`，`elements` 必须为空数组 |
| `edits` | array\<EditSpec\> | ➖ | **仅 version=2**：改已有记录的字段（坐标 / 数据源 / 文本样式 / 微件属性…） |
| `arrays` | array\<ArraySpec\> | ➖ | **仅 version=2**：整组替换 ImageArray 的帧（一帧一张 PNG） |
| `add` | object\{elements,images,image_arrays\} | ➖ | **仅 version=2**：新增记录（Layout / Image / ImageArray） |

**未知字段策略：报错，不静默忽略。** 顶层、`canvas`、`images[]`、`aod` 每一层都
精确匹配下表列出的字段名；多写一个字段（比如旧草案**顶层**的 `background` / `elements`）
会得到「未知字段 …（顶层）；version=1 允许：…」的错误。

---

## 2. `images[i]`（ImageSpec）

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `key` | int \| string | ✅ | 目标记录 key（u32）。见下面「key 的写法」 |
| `src` | string | ✅ | 替换用的 PNG 路径，相对 `project.json` 所在目录（也接受绝对路径）。宽高必须与模板里该记录的 w/h 一致 |
| `sign` | string | ➖ | 编码方式：`index256` / `gray` / `index16`。缺省取机型 `profile.default_sign`（O62 = `index256`）；机型无默认值时必须显式写 |

### key 的写法（容易踩）

`resource.bin` 里记录的 key 是 **`type << 24 | index`** 的 u32 整数，例如
`0x02000001` = type `2`（Image）+ index `1`。它是**整数语义**，不是小端字节序的值，
**不要写成 `0x01000002` 这类字节翻转结果**。

JSON 没有十六进制数字字面量，所以 `project.json` 里推荐写字符串：

```json
"key": "0x02000001"
```

`vfc/project.py` 同时接受以下写法，语义完全相同：

| 写法 | 例子 | 说明 |
| --- | --- | --- |
| 十六进制字符串 | `"0x02000001"` | **推荐**，可读 |
| 十进制整数 | `33554433` | 等价；工具生成时方便 |
| 十进制字符串 | `"33554433"` | 也接受，不推荐 |

`to_dict()` 会**保留源文件的写法**（字符串仍是字符串、整数仍是整数），保证
dump / 再 load 的语义一致。

key 的 type 位含义（实测 O62）：

| type | 记录种类（M5 纠正后的名字） | v1 能做什么 | v2 能做什么 |
| --- | --- | --- | --- |
| `0` | `Layout`（元素版式：引用 + x/y） | 沿用模板 | ✅ `edits` 改 x/y/ref，`add.elements` 新增 |
| `2` | `Image`（单图） | ✅ `images` 换图（尺寸须一致） | ✅ 同上，且允许换尺寸；`add.images` 新增 |
| `3` | `ImageArray`（图集） | ❌ | ✅ `arrays` 整组换帧；`add.image_arrays` 新增 |
| `7` | `DataItem*`（数据项） | 沿用模板 | ✅ `edits` 改字段（见 §3.5） |
| `9` | `Widget`（微件容器） | 沿用模板 | ✅ `edits` 改名字/跳转/尺寸/子项/flex |
| `4/5/6/8` | `Sprite`/`File`/`Translation`/`Slot` | ❌ | 🟡 只做布局级读写（C 级，无 O62 实例） |

> ⚠ 旧文档把这几个 type 叫 `Element` / `Widget` / `WidgetAdd`，**那是错的**：
> 7 号是 `DataItem*`、9 号才是 `Widget`。仲裁见 [`docs/format-notes.md`](../format/format-notes.md) §3.1。

`validate()` 对非 `type=2` 的 key 会给出：
`images[0].key=0x03000000 的 type=3（ImageArray）：M1 只支持替换单图（type=2）；…`
（示例工程用到的两个 key `0x02000001` / `0x02000002` 都在 `sample1.bin` 里实测存在。）

### `sign` 与编码

| `sign` | `vfc.image` 常量 | 字节 | 说明 |
| --- | --- | --- | --- |
| `index256` | `SIGN_INDEX256` | `0x10` | 1024B 调色板（BGRA）+ 8 位索引；M1 的量化器走中位切分 + 抖动 |
| `gray` | `SIGN_GRAY` | `0x0E` | 8 位灰度，无调色板 |
| `index16` | `SIGN_INDEX16` | `0x09` | 64B 调色板 + 4 位索引 |

除了名字合法，`validate()` 还要求 `sign` 出现在机型 `profile.signs` 里
（O62 支持三种；`rgb888` 之类会报「不被机型支持」）。替换记录原本的 `sign`
可以不同——编码方式由本字段决定，写出的是新块头。

---

## 3. `aod`

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `enabled` | bool | ✅ | 是否打算保留 / 使用息屏面。**M1 只记录意图**：模板替换式不修改模板的 `face_count` / `aod_flag`，导出结果沿用模板自带的 AOD 面 |
| `elements` | array | ✅ | AOD 元素。M1 **必须为空数组**；非空会报「AOD 元素语义属 M5」 |

> 旧草案（`docs/design-v1.md` §6.3）里的 `background` / `elements[{type,src,x,y…}]`
> 是未验证字段，**不在 version=1 里**，写了会被当未知字段拒绝。

---

## 3.5 version 2 增量字段（`edits` / `arrays` / `add`）

### 3.5.1 `arrays[i]`（ArraySpec）—— 整组替换图集

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `key` | int \| string | ✅ | 目标图集记录 key（type 必须是 `3`） |
| `srcs` | array\<string\> | ✅ | 帧 PNG 列表（1..255 帧，**所有帧必须同尺寸**；相对 `project.json` 解析） |
| `sign` | string | ➖ | `index256` / `gray` / `index16` / `true32` / `true24`；缺省取机型默认 |
| `face` | int | ➖ | 面序号（保留字段；替换按 key 全局定位） |

写出的块：`12B 头 + count×4B 帧长表 + count 帧（各 8B magic/meta + RLE）`，
`body_len = Σ帧长`（不含长度表），与 M1 实测一致。

### 3.5.2 `edits[i]`（EditSpec）—— 改已有记录的字段

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `key` | int \| string | ✅ | 目标记录 key。**元素 key 在两个 face 里会重复**，此时必须写 `face` |
| `face` | int | ➖ | 面序号（0/1）；只在 key 重复时需要 |
| `set` | object | ✅ | 要改的字段 → 值（字段名见下表；未知字段报错） |

`set` 的字段按目标类型分组（实现在 `vfc/semantic.py`，级别见 `docs/format-notes.md` §4）：

| 目标 | 可改字段 | 级别 |
| --- | --- | --- |
| `Layout`(0) | `x`、`y`（u16）、`ref`（u32 key 或 `{index,type}`） | A |
| 所有 `DataItem*`(7) | `source`（语义名或 4 位十六进制码）、`parameter`（ms）、`render_rule`（`alwaysShow`/`hideWhenUnitMismatch`/`hideWhenOutRange`）、`support_recolor` | A |
| `DataItemImageNumber` | `total_digits`、`decimal_digits`、`align`(left/center/right)、`leading_zero`、`trailing_zero`、`ref`、`decimal_offset_x`、`space`、`rotation`（度）、`unit_icon` | A 布局 / B 含义 |
| `DataItemImageValues` | `ref`、`values`（区间起始值数组，自动置 0x200 标志） | A 布局 / B 含义 |
| `DataItemLineProgress` | `ref`、`bg`、`flags`、`value_start`、`value_range`、`bar_width`、`start_x/y`、`end_x/y`、`offset_x/y`、`indicator`、`ending_style` | A 布局 |
| `DataItemPointer` / `DataItemArcProgress` / `DataItemText` | 同 `vfc/semantic.py` docstring（`pivot_x/y`、`angle_start`、`radius`、`string`、`color`、`font_size` …） | **C** |
| `Widget`(9) | `name`、`name_ref`、`preview`、`jump_app`（应用名）或 `app_code`、`flags_extra`、`items`（`[{x,y,ref}]`）、`w`、`h`、`flex`（`{direction,justify_content,align_content,align_items,gap}` 或 u32）、`edit_box`、`args` | A（名字/跳转/尺寸/flex）/ C（editBox/args/preview） |

**不允许**对 `images` / `arrays` 记录用 `edits` 改 `w`/`h`/`format_code`：那会让块头与像素面不一致，
换图请走 `images` / `arrays`。

### 3.5.3 `add` —— 新增记录

| 字段 | 条目字段 | 说明 |
| --- | --- | --- |
| `elements[i]` | `ref`(必填)、`x`、`y`、`face`、`index` | 新增 Layout（默认 index = 该 face 内 next，A 级） |
| `images[i]` | `src`(必填)、`sign`、`face`、`index` | 新增单图（默认 index = 全局 next） |
| `image_arrays[i]` | `srcs`(必填)、`sign`、`face`、`index` | 新增图集（默认 index = 全局 next） |

`index` 显式写出来时可以直接被 `elements[].ref` 引用（例如新增 Image `index=10`
→ key `0x0200000A`，元素 ref 写 `"0x0200000A"`）。构建结束会做**全包引用完整性检查**：
Layout / Widget 子项 / DataItem 引用的资源不存在 → 构建失败。

---

## 4. 完整示例

`samples/project-example/project.json`（已退役，不入库）
（target=O62，模板 `sample1.bin`，替换主背景 + 一张小图）：

```json
{
  "version": 1,
  "target": "O62",
  "name": "示例表盘：几何背景 + 指示块",
  "canvas": {
    "w": 464,
    "h": 464
  },
  "template": "../../samples/O62/sample1.bin",
  "images": [
    {
      "key": "0x02000001",
      "src": "bg.png",
      "sign": "index256"
    },
    {
      "key": "0x02000002",
      "src": "badge.png",
      "sign": "index256"
    }
  ],
  "aod": {
    "enabled": true,
    "elements": []
  }
}
```

对应素材尺寸：`bg.png` = 464×464、`badge.png` = 10×18（与模板记录一致）。
素材是仓库自己程序生成的几何图形，见示例目录的 `README.md`。

---

## 5. 校验：三层，错误都带字段位置

`Project.load(path)` 依次做三层，任何一层有错都抛 `ProjectError`（消息直接可读，不 traceback）：

### 5.1 结构层（`from_dict`）

- 缺必填字段 → `缺少必填字段 name（顶层）` / `缺少必填字段 images[0].src`
- 未知字段 → `未知字段 "background"（顶层）；version=1 允许：version, target, name, canvas, template, images, aod`
- 类型错误 → `version 必须是整数，收到 str` / `canvas 必须是对象 {w, h}` / `aod.enabled 必须是布尔值`
- `version` 不在 `1/2` → `不支持的 version=3；本 schema 支持 1, 2`

### 5.2 语义层（`validate() -> list[str]`，空列表 = 通过）

逐条检查：

1. `version` 合法；
2. `target` 能在机型表里找到（大小写 / 别名走 `profile.find`）；
3. `canvas` 为 1..65535 的正整数，且等于机型 `profile.size`（`size=[0,0]` 的机型跳过）；
4. `template` 非空且文件存在；
5. 每条 image：key 是单图记录、`sign` 合法且被机型支持、`src` 文件存在、key 不重复；
6. `aod.enabled` 是布尔值、`aod.elements` 为空。

`name` / `target` 首尾空白会在构造时去掉；`validate()` 不读 `template` 内容（见 5.3）。

三条真实错误示例：

```
工程文件不合法：
  - 缺少必填字段 name（顶层）
```

```
工程文件不合法：
  - 未知字段 "background"（顶层）；version=1 允许：version, target, name, canvas, template, images, aod
```

```
工程文件校验失败（/tmp/bad-2.json）：
  - canvas 尺寸 100x100 与机型 O62 的 464x464 不一致（canvas 必须等于机型 profile 的 size）
```

### 5.3 模板层（`check_template() -> list[str]`，`build` 的硬校验）

模板 `samples/**/*.bin` 按 `.gitignore` **不入库**，所以这层不塞进 `validate()`，
由 `build` 显式调用：

- key 是否真实存在于模板的单图记录里（找不到时列出模板可用的全部单图 key）；
- PNG 宽高是否等于模板记录块头里的 w/h（尺寸不符会明确报两边数值）。

`warnings() -> list[str]` 只给不阻断构建的提示，例如
「机型 O62 状态为 partial：读侧已验证，写侧（打包）在 M1 验收后转 ready」——
**机型 `status` 不是 `ready` 不属于错误**（M1 的 O62 是 `partial`）。

---

## 6. 能改什么 / 还不能做什么

**容器层（`vfc.writer.PackageModel` 负责，v1/v2 共用）**

- 按 `docs/m1-interface.md` §1.4 的分配顺序重排全部块；
- 替换 / 新增块后重算记录的 `size`、各块 `offset`、`preview_off` 回填、空段游标值（§1.3）；
- 文件头 `168B`、face 块 `160B`、段表、名字块、`face_index`、`aod_flag` 原样沿用。

**v2 新增（`vfc/builder.py` 负责）**

- ✅ **改坐标**：`edits[].set.x/y`（Layout 的 16B 载荷，A 级）；
- ✅ **改尺寸**：换图时给不同尺寸的 PNG（v2 允许；v1 要求一致）。Layout 本身没有 w/h 字段，
  尺寸来自被引用资源的像素尺寸——这是格式事实，不是实现偷懒；
- ✅ **改显隐**：`render_rule`（`alwaysShow` / `hideWhenUnitMismatch` / `hideWhenOutRange`，A 级）；
- ✅ **改颜色**：只有 `DataItemText.color` 有颜色字段（**C 级，O62 样本无文字项**）；
  Widget / Layout 没有颜色字段，颜色在图片与调色板里（换图即换色）；
- ✅ **换图集**：`arrays[]`（整组帧重编码）；
- ✅ **新增记录**：Layout / Image / ImageArray（`add{}`）；
- ✅ **全包引用完整性检查**：新增/改动后若指向不存在的资源，构建失败。

**仍然不做**

- ❌ 删除记录（会改变 key 编号语义；只允许新增）；
- ❌ 改 `preview`（预览图沿用模板；`preview_off` 的两处指针由 writer 维护）；
- ❌ 编辑 AOD 元素、切换 AOD 面是否存在（`aod.enabled` 仅记录意图）；
- ❌ 改机型 / RLE 族（`canvas` 只用于校验，包本身不带机型字段）；
- 🟡 Sprite / File / Translation / Slot：只有布局级读写（C 级），没有产品化入口。

---

## 7. 与 `vfc build` 的对接

```bash
python3 -m vfc build samples/project-example/project.json -o /tmp/example.bin
python3 -m vfc verify /tmp/example.bin
```

`build` 的调用顺序（`vfc/cli.py` → `vfc/builder.py`）：

1. `Project.load(project.json)` → 结构 + 语义校验，失败 `exit 2`、stderr 打印错误；
2. `proj.warnings()` 打到 stderr；
3. `proj.template_path` 取模板，`proj.check_template()` 校验 key / 图集 / 尺寸（v2 放宽尺寸）；
4. `Package.from_file` → `PackageModel.from_package`（100% 无损）；
5. `builder.apply_project(model, proj)`：
   - `images[]`：读 PNG → `encode_image_block` → `replace_image` → 解码回验 MAE；
   - `arrays[]`：逐帧量化 → `encode_array_block` → `replace_image` → 逐帧 MAE；
   - `edits[]`：`semantic.parse_payload` 解出 → `set` → `to_bytes` → 换块；
   - `add{}`：编码新块 → `model.add_record(face, type, block, index)`；
   - 收尾：全包引用完整性检查（失败即错）；
6. `check_consistency()` 给语义提示（数字图集帧数不足 / 区间值数量不 1:1），只提示不阻断；
7. `model.to_bytes()` 写出，打印每条改动（`semantic.describe()` 可读），回读 `Package` 自检。

实测：v1 示例 2 张图 `MAE=0.00`，产物 **164,954 字节**（与 M1 交付一致）；
v2 示例 10 处改动（改 3 条记录 / 换图集 / 新增 5 条记录），产物 161,295 字节，
`rebuild` 逐字节幂等，`verify` 15/15。

---

## 8. version 演进约定

- **`version` 是硬门槛**：工具只认 `1` 与 `2`。未知版本一律报错，不尝试猜测兼容。
- **v2 的增量字段全部可选**：不写 `edits` / `arrays` / `add` 的 v2 工程与 v1 等价。
- **v1 下写 v2 字段必须报错**（不静默忽略），否则用户以为生效了、实际被忽略。
- **再往后任何字段新增 / 删除 / 语义变化 → 升到 `3`**（同步改
  `docs/m1-interface.md`、本文件、`vfc/project.py` 的 `SCHEMA_VERSION`）。
- **dump 顺序**：`version, target, name, canvas, template, images[, edits, arrays, add], aod`
  （UTF-8、2 空格缩进、末尾换行；v1 不写方括号里的三个字段）。
- `to_dict()` 的规范化：key 保留源写法；`sign` 若源文件省略、但机型有 `default_sign`，
  载入时会补成显式字符串（`dump` 后多出 `"sign"` 字段，**语义等价**）。
- 未来扩展的推荐位置（等 M5 再定义，不要提前占用现有字段名）：
  - 图集替换：`images[].frames`（帧列表），而不是让 `src` 同时表示多帧；
  - 元素 / 控件编辑：独立 `elements[]`（带类型、坐标、数据源），与 `images[]` 分开；
  - AOD 编辑：展开 `aod.elements[]` 的结构；
  - 新建工程（无模板）：`template: null` + 完整结构描述，届时才允许 `template` 为空。

---

## 9. API 摘要（`vfc/project.py`）

```python
from vfc import project

p = project.Project.load("samples/project-example/project.json")  # 失败抛 ProjectError
p.version / p.target / p.name / p.canvas  # (w, h)
p.template                                # 源文件里写的相对路径
p.template_path                           # 相对 project.json 解析后的绝对路径
p.images                                  # list[ImageSpec]：key / src / sign / key_label
p.aod                                    # AodSpec：enabled / elements
p.image_path(spec)                        # 素材绝对路径
p.validate()                              # -> list[str]（空 = 通过）
p.check_template()                        # -> list[str]（key / 图集 / 尺寸与模板交叉校验）
p.edits / p.arrays / p.add               # v2：EditSpec / ArraySpec / dict（v1 为空）
p.warnings()                              # -> list[str]（非阻断提示）
p.to_dict()                               # -> dict（与 schema 等价）
p.dump("out/project.json")                # 写盘

p2 = project.Project.from_dict({...}, base_dir="samples/project-example")  # 结构校验
project.ProjectError                      # load / from_dict 的结构或语义错误
```

`ImageSpec(key, src, sign=None)` 可直接构造（key 接受 int / `"0x..."` 字符串），
但经 `from_dict` / `load` 载入时才会自动补机型默认 `sign`。

`EditSpec(key, face=None, set_fields={...})` / `ArraySpec(key, srcs, sign=None, face=None)`
同样可直接构造；`add` 是普通 dict（键 `elements` / `images` / `image_arrays`）。
