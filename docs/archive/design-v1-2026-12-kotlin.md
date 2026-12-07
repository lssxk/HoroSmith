> ⚠️ **已归档（2026-12-04）**。项目已改为「VelaWatchFaceEditor 基座 + TS 单栈 + Android 单端」；
> 本文档描述的 Kotlin / Compose / 桌面路线**不再执行**。保留仅供追溯，相对链接可能已失效。
> 当前有效文档见 [文档索引](../README.md)。

---

# vela 表盘自定义工具 · 项目设计文档（v1）

| 项 | 内容 |
| --- | --- |
| 版本 | v1.0（首版设计） |
| 状态 | 待评审 |
| 许可证 | **GPL-3.0-or-later**（全文见 [LICENSE](../../LICENSE)） |
| 收费形态 | **无**：不收费、不设特权、不向任何人承诺回报（见 §10） |
| v1 设备范围 | **只做「表盘编辑 → 导出」**；机型从 `O62`（手表 S4）开始，其余按样本接入 |
| 范围变更 | ⏸ **安装 / 传输链路（原 M3）已暂停**，材料移入 `待开发/`（不入库） |
| 前序文档 | 旧方案已移出仓库（含第三方上游资料，为保 GPL-3.0 一致性），本文档取代其 v1 范围部分 |
| 逆向依据 | [resource-bin-逆向记录.md](../../probe/resource-bin-逆向记录.md) |

---

## 0. 术语

| 代号 | 含义 | 说明 |
| --- | --- | --- |
| ws4 | 小米手表 4 / **S4 / S4 eSIM** | `deviceType=O62`、`mijia.watch.o62` / `o62lte`、464×464 |
| 9p | 小米手环 9 Pro | `deviceType=n67`、`miwear.watch.n67`，尺寸待样本确认 |
| vela | 小米可穿戴系统标识 | 包内 `description.xml` 的 `watchOS=vela`；本题用 `deviceType` 区分机型 |
| profile | 设备参数表条目 | 一机型一行，驱动打包/解析，不写分支代码 |

> 若 ws4 指的是 **Watch 4 Sport（ws4s / n62s）**，v1 只需多一行 profile + 一个样本包，不影响架构（见 §6.2）。

---

## 1. 项目定位

一个**离线、单机、开源**的表盘工具：

- **读**：解析任意 vela 表盘包（`resource.bin`）→ 工程模型 → 预览图 / 素材
- **做**：在手机或桌面上做可视化编辑 → 打包成设备可安装的包
- **装**：v1 只对 ws4 打通直连安装；其余机型走"导出文件 → 交给官方或第三方安装"

不做账号、不做云、不卖软件、不做素材分发平台。

---

## 2. 目标与非目标

**最终产品形态：Android App（Kotlin + Jetpack Compose）。**
Python CLI 不随 App 分发，它承担「规范实现 + 回归基准 + 开发期验证」。

**v1 目标**

1. ws4 + 9p 的**解析**（100% 无损，图像可完整还原）
2. ws4 + 9p 的**打包**（生成的包与官方包结构对齐，可被设备接受）
3. 工程模型 + 预览渲染（时间/日期/步数等数据源可静态填充）
4. ~~ws4 直连安装~~ —— ⏸ **已暂停**，移入 `待开发/`
5. **格式自校验**：`解析 → 重打包 → 再解析` 逐字节比对（Python 轨验证格式，Kotlin 轨交付产品）

**非目标（v1 明确不做）**

- **安装 / 传输（任何机型）**：当前阶段整体不做，见 `待开发/README.md`
- 9p 的直连安装（BLE 通道，放 v1.1，见 §8.3）
- ws3 / ws4s / P62 / mi8 / mi8pro 大类的打包（架构已预留，v2 接入）
- 手环 7 / 7Pro（ZIP 工程 / RLE 1.1，另一套体系）
- 在线素材库、账号体系、云同步
- 任何设备固件写入、Root、Hook、破解

---

## 3. 支持范围矩阵

| 能力 | ws4 (O62) | 9p (n67) | 后续 |
| --- | --- | --- | --- |
| 解析 | ✅ v1 | ✅ v1 | v2 |
| 预览渲染 | ✅ v1 | ✅ v1 | v2 |
| 打包 | ✅ v1 | ✅ v1 | v2 |
| 直连安装 | ⏸ **暂停，移入 `待开发/`** | ⏸ | ⏸ |
| 编辑器 UI | 🚧 M2 | ⏳ | v2 |

---

## 4. 合规基线（写进代码仓库的硬约束）

1. 格式依据为**公开格式规范**：`probe/resource-bin-逆向记录.md`（本项目逆向结论）或公开的格式文档；
   **不引入任何反编译源码**（`probe/jadx_*` 仅为参考资料，不得进入产品仓库）
2. 不打包、不分发任何第三方表盘素材 / 图标 / 字体；素材全部原创或取得授权
3. 不出现"小米""官方""兼容官方"等暗示授权的表述；描述性说明用"适配 <机型>" 
4. 不绕过任何签名、加密、DRM；不修改设备固件
5. 许可证 GPL-3.0，发布二进制时同步公开源码
6. **外部输入按许可证分三类接收**：
   - **表盘样本 `.bin`**：只用于本地回归，默认不入库
   - **BLE 抓包**：⏸ 当前暂停（属安装阶段，材料已移入 `待开发/`）
   - **GPL-3.0 兼容的开源实现**：可引用或 fork，须保留原作者版权声明、标注修改、记录来源与许可证
   - **公开格式文档**：只取事实描述
   - 一律不收：**AGPL-3.0 或带附加条款项目**的任何内容（与 GPL-3.0 单向不兼容）、反编译产物、未授权素材、来源不明代码
   详见 [external-sources.md](../compliance/external-sources.md) 与 [../CONTRIBUTING.md](../../CONTRIBUTING.md)

---

## 5. 总体架构

```
┌─────────────────────────────────────────────┐
│ 表现层                                      │
│  Python CLI（开发/回归基准） · Android App（Kotlin，最终产品） │
├─────────────────────────────────────────────┤
│ 应用层  project / build / preview / install  │
├─────────────────────────────────────────────┤
│ 引擎层  profile 表驱动                       │
│   packer(profile)      parser(自描述)        │
│   rle codec  ·  quantizer  ·  layout         │
├─────────────────────────────────────────────┤
│ 基础层  bin reader/writer · png · device io  │
└─────────────────────────────────────────────┘
```

**分层原则**：引擎层不认识具体机型，只认 `Profile`；机型差异全部下沉到 `devices.json`。这是"后续版本支持更多设备"不增加代码维护量的唯一保证。

---

## 6. 核心模块

### 6.1 格式引擎（core）

| 模块 | 职责 | v1 状态 |
| --- | --- | --- |
| `rle.py` | RLEv20 编解码（已实现并验证） | ✅ |
| `image.py` | 图像块读写：块头、palette、index8/16、gray、RGB888 | ✅ 读 + 写 |
| `container.py` | 文件头、面块（160B）、段表、记录 `{key,off,size}` | ✅ 读（M1 修正 face1 错位） |
| `writer.py` | 容器打包：按分配顺序重排 + 回填 offset/size | ✅ **M1**（逐字节回环 3/3） |
| `quant.py` | 索引色量化：4D（RGBA）中位切分 + FS 抖动 | ✅ **M1**（半透明保留，默认不抖动） |
| `png.py` | 最小 PNG 读写（8 位、color type 2/6、filter 0..4） | ✅ **M1** |
| `project.py` | `project.json` 工程模型（schema v1） | ✅ **M1** |
| `layout.py` | ~~元素/控件 blob 字段级读写~~ → 实际落在 `semantic.py` + `builder.py` | ✅ **M5**（A 级字段见 `docs/format-notes.md`） |

### 6.2 设备 profile

`profiles/devices.json`，一行一机型：

```json
{
  "O62": {
    "name": "小米手表4/S4",
    "family": "O62",
    "size": [464, 464],
    "signs": ["index256", "gray", "index16"],
    "default_sign": "index256",
    "rle": "v20",
    "alpha": "auto",
    "layout": { "file_header": 168, "face_header": 88, "face_table_at": "0xA8" },
    "install": { "channel": "spp" },
    "golden": ["samples/O62/*.bin"]
  },
  "n67": {
    "name": "小米手环9 Pro",
    "family": "mi8pro",
    "size": [0, 0],
    "signs": ["index256", "rgb888"],
    "rle": "v20",
    "alpha": "auto",
    "install": { "channel": "ble", "status": "todo" },
    "golden": ["samples/n67/*.bin"]
  }
}
```

约定：**未知值一律写 `0`/`todo`，并附一条 TODO 说明取样方式**，不允许拍脑袋填数字。

### 6.3 工程模型 `project.json`

编辑器与 CLI 的唯一中间格式（与设备无关）：

```json
{
  "version": 1,
  "target": "O62",
  "name": "我的表盘",
  "canvas": { "w": 464, "h": 464 },
  "background": { "type": "image", "src": "layers/bg.png" },
  "elements": [
    { "id": "e1", "type": "datetime", "src": "time_digit", "x": 120, "y": 150, "scale": 1.0, "dataSource": "time.hour" },
    { "id": "e2", "type": "imageArray", "src": "icons/steps", "x": 300, "y": 320, "images": 10 },
    { "id": "e3", "type": "widget", "src": "widgets/heart", "x": 380, "y": 200 }
  ],
  "aod": { "enabled": true, "elements": [] }
}
```

### 6.4 CLI（v1 交付重点）

```bash
vfc parse  a.bin -o out/            # 解析 + 导出全部图像/结构
vfc build  project.json -o b.bin    # 打包（按 target profile）
vfc verify a.bin                    # 结构自检 + 重打包一致性
vfc render project.json -o p.png    # 静态预览渲染
vfc install b.bin --device O62      # ⏸ 已暂停，见 待开发/
vfc devices                         # 列支持机型与完成度
```

### 6.5 移动端 App —— **最终产品形态**

**技术栈已定：Kotlin + Jetpack Compose。**
本仓库的 Python CLI 是**开发期工具 + 格式规范实现 + 回归基准**，不是最终产品。

#### 模块划分

```
app/                  Compose UI：画布、图层列表、属性面板、素材导入、导入导出
core-format/          格式引擎（**纯 JVM 类库，不依赖 Android SDK**）
   ├── Container     resource.bin 读写（与解析对偶）
   ├── ImageCodec    图像块编解码（4 种 sign）
   ├── RleV20        RLEv20 编解码
   ├── Profile       机型参数（内置 devices.json）
   └── Quantizer     调色板量化（中位切分 + 抖动）
core-format-test/     JVM 单测：用 samples/ 的包做逐字节比对（对照 Python golden）
```

#### 参考实现

`vendor/VelaWatchFaceEditor/`（GPL-3.0，第三方，已入库）是唯一许可证兼容的参考实现。
其 `src/app/core/compiler/` 已实现 `manifest.xml → resource.bin` 的完整编译流程，含：

- `TYPE_BY_RESOURCE`：资源类型 → 记录 type 的完整映射（补齐了本项目未知的 type 4/5/6/8）
- `image.ts`：RGBA32 / RGB565A8 / indexed8 三种图像编码
- `validation.ts`、`semanticRules.ts`：合法性规则

**用法**：Kotlin `core-format` 按它的逻辑改写，**不直接移植**。详见该目录 `SOURCE.md`。

**四条关键约束：**

1. `core-format` **不引用 `android.*`** —— 纯 JVM，桌面能跑单测，也能复用
2. `android.graphics.Bitmap` 只在 `app/` 层用；`core-format` 只处理 `ByteArray`
3. **Python 实现是规范，Kotlin 输出必须一致**，一致性由 `core-format-test` 锁死
4. 不引入图像处理库（预览显示可以用 Coil，但不参与格式处理）

#### 产品约束

| 项 | 目标 |
| --- | --- |
| APK 体积 | **不设上限**（功能优先；发版前记录实际大小，作为观察指标） |
| 网络权限 | **不申请 `INTERNET`**（彻底离线，权限表里看不见网络） |
| 账号 | 无 |
| 存储权限 | 不申请；走 SAF（`ACTION_OPEN_DOCUMENT` / `CREATE_DOCUMENT`） |
| 语言 | 中文优先 |
| 分发 | GitHub Release + 网盘，不进应用商店 |
| 最低版本 | Android 8.0（API 26） |

> **视觉规范与线框见 [`ui-design.md`](../ui-design.md)**（设计 token、10 页线框、属性面板控件对照、关于页与 GPL-3.0 合规清单）。

#### 功能范围（编辑阶段）

- 画布：拖拽、缩放、对齐、图层顺序
- 属性：位置 / 尺寸 / 旋转 / 颜色 / 显隐
- 素材：相册导入、裁剪、调色
- 图集：数字 / 字符位图序列
- 息屏：AOD 独立编辑
- 输出：保存 `resource.bin`
- ~~安装~~：移入 `待开发/`

### 6.6 推送通道 —— ⏸ 当前阶段暂停（见 `待开发/`）

| 机型 | 通道 | 状态 |
| --- | --- | --- |
| ws4 | BR/EDR SPP（需先配对；应用层 L1 帧 + `CMD_L1START_REQ` 握手） | v1 目标 |
| 9p | BLE（GATT + 鉴权） | v1.1 |

v1 的 ws4 安装策略（见旧文档 8.x 与逆向报告 §8）：先打通 `CMD_L1START_REQ/RSP`，再 `prepareInstall → 分片 → 完成`，分片 12,290 B 已有实测数据可对照。

---

## 7. 关键流程

### 7.1 解析

```
bin → 文件头 → 面头(2) → 段表 → 记录 {key,off,size} → 按 type 分流
   type 2/3 → 图像块 → RLEv20 解 → palette + 索引 → RGBA
   type 0/7/9 → 属性 blob → 元素/控件绑定
```

### 7.2 打包（与解析完全对偶）

```
project.json → 元素/控件 blob → 段表 → 面头 → 文件头 → 预览图 → 图像块
  每张图：量化(profile.signs) → RLEv20 → 块头(magic + (rawLen<<4|bpp))
  偏移：先布局后回填（两遍扫描）
```

### 7.3 安装（ws4）—— ⏸ 材料已移入 `待开发/`

```
配对 → SPP connect → CMD_L1START → 校验 → prepareInstall(size)
→ 分片 12,290B ×N（逐帧 ACK）→ finalize → 完成
```

---

## 8. 验证与回归（golden test）

仓库内置脱敏样本包 `samples/<device>/`（3~5 个/机型），CI 与本地一键跑：

1. `parse`：全部图像必须解出且 `len(raw)==expected_raw_len(w,h,sign)`（M1 后 13/7/25 图块、88/50/192 帧）
2. `rebuild`：解析 → 重打包 → **逐字节比对**（`tests/roundtrip.py`，3 个样本 100% 一致）
3. `build`：解析 → 重打包 → 再解析，**结构等价**（段数、记录 key/count/size 集合一致）+ **幂等**
   （重打包结果再解析再打包仍是同一份字节）
4. 编码往返：`rle_v20_decode(rle_v20_encode(x), len(x)) == x`；`encode_single → decode_single` 的 w/h/sign/raw 一致
5. 量化质量：逐帧 `alpha_mae ≤ 8` 且 `alpha 加权可见 RGB MAE ≤ 12`（抖动为 opt-in，另按 8×8 块平均误差判定）
6. `size`：重打包体积不得比原包大 20% 以上（M1 实测等长或更小）

> 已知：我们的 RLE 编码器比官方更省字节（86,027 → 77,930），属正常区间，**不要求字节完全一致**；
> 但容器层（头 / 段表 / 偏移 / 记录）必须逐字节可复现——这是 M1 的验收线。

---

## 9. 维护模型

| 项目 | 频率 | 动作 | 归属 |
| --- | --- | --- | --- |
| 回归测试 | 每次发版 | 跑 golden | 作者 |
| 新机型接入 | 按需 | 收一份样本 → 补 profile（分辨率 / RLE 版本） | 本项目 |
| 固件变更 | 被动 | 对比 `capability.json`（protocol / image_compress / image_fmt） | 作者 |
| 安装通道 | — | ⏸ 暂停，见 `待开发/` | — |
| UI | 年 2 次 | 批量修 | 作者 |

**明确不做**：实时客服、SLA、云服务运维。

---

## 10. 收费与承诺边界（重要决策）

**结论：不收费、不设特权、不向任何人承诺任何东西。**

边界（全部为硬约束，改动需评审）：

- 软件内**不做功能锁、不做内购、不做订阅、不做广告**；全部功能对所有人开放，无差别
- **关于页内置赞赏码**（随 APK 打包、离线显示）：纯自愿赠予，不集成任何支付渠道、不跳支付页、不做订阅或退款流程
- 赞赏**换不到任何东西**：不解锁功能、不换取优先处理 / 排期 / 新机型接入 / 署名 / 定向适配——不存在「赞助—回报」这层关系
- **不承诺任何回报**：优先处理 / 优先排期 / 优先接入新机型 / 定向适配 / 题名署名 / 提前体验，一条都不承诺，对谁都不承诺
- Issue、机型接入一律按公开队列排序，不因任何人、任何理由插队
- 素材、模板、文档全部免费公开，不分「基础版 / 扩展版」

**理由**：GPL-3.0 下功能锁是伪门控（源码公开，任何人都能重编译去掉判断），做了只会多出一堆「破解版」；
而「承诺式回报」本身无法兑现，写出来就是技术债——所以连口子都不开。

---

## 11. 里程碑

| 里程碑 | 内容 | 产出 | 预估 |
| --- | --- | --- | --- |
| M0 | 仓库骨架 + CLI `parse`/`verify`/`devices` | 可解析 O62 | ✅ 已完成 |
| **M1** | **Python `container` writer + 逐字节回环比对** | **证明格式理解正确（地基）** | ✅ **已完成**（见 §13） |
| **M5** | **语义补齐（Layout / DataItem\* / Widget / ImageArray）+ `build` 升级为可编辑** | **规范已解出（A 级字段可解可写）** | ✅ **已完成（Python 侧，规范到此冻结）** |
| **M6** | **自定义字体（TTF → 位图数字图集，帧序 A 级）** | 字体规格已成文 | ✅ **已完成（Python 侧）**，安卓侧只写 ~40 行 `Canvas.drawText` |
| **M2-A** | Kotlin `core-format` **线 A 子集**（Container/Writer/Rle/ImageCodec/Quantizer/Profile/Project/Builder） | 格式引擎可在 Android 复用 | +5 天 |
| **M3-A** | Compose App 7 个页面 + SAF 导入导出 | **第一个可用 APK（可导出 O62 表盘）** | +8 天（含 3 天缓冲） |
| M2-B / M4 | 语义层剩余 payload + Canvas 预览所见即所得 | 高度自定义 | +2 周 |
| G1 | 新增 **DataItem / Widget** 记录 | 「组件全部自定义」兑现 | +1.5 周 |
| G3 | RLEv11 / 灰度 / RGB888 多机型 | 全部机型 | +1 周 |
| G2 | 176B / `face_count=3` 变体**写回** | 无损克隆第三方包 | +1 周（可延后） |
| ~~—~~ | ~~ws4 直连安装~~ | ⏸ **已暂停，移入 `待开发/`** | — |

> **执行顺序与逐任务分解在 [`apk-plan.md`](apk-plan-kotlin.md)**（两条工期线：线 A「O62 MVP 可导出」约 3 周；
> 线 B「全部机型 + 全部自定义」8~12 周；含 golden SHA-256 表、页面清单、G1/G2/G3 排期）。
> 本节只保留里程碑级别，别在这里加任务细节。

**顺序不可跳**：M1 用 Python 验证格式（迭代最快），M2 才转 Kotlin。
反过来先用 Kotlin 试错，等于用 3 倍时间做同一件事。

**M1 的风险已按降级方案落地**：M1 用**「模板替换式」**绕过尚未解出的语义层 —— 保留原包的结构
blob 不动，只替换图像资源并重算 size/offset。

**M5（本仓库已完成 Python 侧）把语义层补上了**：`vfc/semantic.py` 解出 Layout(16B) /
DataItem\*(type 7 六种子类型) / Widget(type 9) / ImageArray 的字段并支持写回，
`vfc/builder.py` 让 `vfc build` 能改坐标 / 改字段 / 换图集 / 新增记录（详见 §11.2）。
可信度分级与冲突仲裁见 `docs/format-notes.md`：**A 级字段已逐字节验证，C 级（Sprite / File /
Translation / Slot / DataItemText / 弧进度条 / Pointer）只做了布局实现，未经真机确认**。

---

## 11.1 M1 交付记录（已完成）

| 项 | 结果 |
| --- | --- |
| 载体 | `vfc/writer.py`（容器打包）、`vfc/quant.py`（4D 索引色量化）、`vfc/png.py`（最小 PNG）、`vfc/project.py`（工程模型） |
| 读模型修正 | 面块 = 88B 结构头 + 72B 名字块，`face_i = 0xA8 + 160*i`（旧代码把 face1 放在 0x100，丢掉 face1 的全部图像） |
| 逐字节回环 | `samples/O62/sample{1,2,3}.bin`：231414 / 232729 / 1750999 B，**100% 一致** |
| 回归 | `tests/golden.py` 3/3、`tests/roundtrip.py` 3/3（6 组检查，330/330 帧） |
| 量化 | 真实样本全帧 alpha MAE 0.00 / 可见 RGB MAE 0.00；16146 色合成图 6.66（旧 RGB332 基线 13.36，改善 50.1%） |
| 出包 | `vfc build samples/project-example/project.json` → 164954 B，替换 2 张图 MAE 0.00，`verify` 13/13，产物再 `rebuild` 幂等 |
| 口径文档 | `docs/m1-interface.md`（真实布局 + 模块签名 + 验收口径） |

**M2 的输入就是这张表**：Kotlin `core-format` 按 `vfc/` 的语义实现，用同一批样本做逐字节比对。
4 个样本的 **SHA-256 已算好并写进 [`apk-plan.md`](apk-plan-kotlin.md) §3**；`vfc/` 只在 M2-A 验收时跑一次，
之后**以 hash 为准**（风险 A7）。

### 11.2 M5 交付记录（Python 侧，2026-12）

| 项 | 结果 |
| --- | --- |
| 交叉验证 | `docs/format-notes.md`：一致 12 条 / 新库独有 18 条 / 冲突 6 条（全部以样本实测仲裁） |
| 语义层 | `vfc/semantic.py`：Layout / Image / ImageArray / Sprite / File / Translation / DataItem\*(6 种) / Slot / Widget |
| 往返 | 3 样本 **156 条记录** 全部 `parse → to_bytes` 逐字节一致；`tests/semantic.py` **850/850** |
| 字段语义 | A 级：Layout 坐标与引用、DataItem 公共头/子类型标签/ImageNumber/ImageValues/线进度条、Widget 名字/跳转码/子项/尺寸/flex、ImageArray 帧表；C 级：Text/Pointer/弧进度条/精灵/File/Translation/Slot |
| build 升级 | `vfc/builder.py`：改坐标/字段、换图集、新增 Layout·Image·ImageArray；v1 老工程字节数不变（164954），v2 产物 `rebuild` 幂等 |
| 兼容 | `project.json` 支持 version 1（老工程原样可用）与 version 2（edits / arrays / add） |

## 12. 风险登记

| 编号 | 风险 | 影响 | 应对 |
| --- | --- | --- | --- |
| A1 | ~~元素/控件 blob 字段未拆解~~ **已解除（M5）** | 无法自由排版 → 现在可改坐标/字段，但仍**不能新建 DataItem·Widget** | 剩余部分见 `apk-plan.md` 的 **G1** |
| A2 | n67 样本缺失（尺寸/编码策略未知） | 9p 打包无法验证 | 抓一个 9p 表盘包 + `capability.json`；G3 一并处理 |
| A3 | ws4 SPP 握手 payload 未拿到 | 直连安装不通 | 需一次 HCI/App 层抓包或静态逆 `CMDPacket` |
| A4 | 官方固件升级改变格式 | 工具失效 | `capability.json` 版本探测 + golden 报警 |
| A5 | 与商业竞品同名/近似引发争议 | 下架/纠纷 | 命名和 UI 独立设计，不使用其素材与名称 |
| A6 | 法律风险 | 见 §4 | 独立实现 + 不抄码 + 不搬素材 + 开源时间戳 |
| **A7** | **双实现漂移**（Python 与 Kotlin 输出不一致） | App 生成的包与基准不符 | 4 样本 **SHA-256 写死**在 `core-format-test`（见 [`apk-plan.md`](apk-plan-kotlin.md) §3）；`vfc/` 只在 M2-A 验收时跑一次后归档，之后**以 hash 为准** |
| **A8** | APK 体积偏大（不设上限但需可见） | 下载/安装体验 | 只引 AndroidX + Compose；不要为了体积砍功能；发版前记录实际大小 |
| **A9** | `core-format` 误用 Android API | 无法在 JVM 单测、无法复用 | 该模块 build 脚本里不挂 `android` 依赖，靠编译期拦住 |

---

## 13. 附录

- 格式规范：[resource-bin-逆向记录.md](../../probe/resource-bin-逆向记录.md)
- 现有工具：[miwf_parse.py](../../probe/miwf_parse.py)、[miwf_rle.py](../../probe/miwf_rle.py)、[miwf_selftest.py](../../probe/miwf_selftest.py)
- 样本：probe/watchface*（本机样本，不入库）
- 参考同类：Mi8WfBinTool（CLI 解包/打包，含设备分组表）、Mi-Create（PC 端创建器）
