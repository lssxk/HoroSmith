# SPDX-License-Identifier: GPL-3.0-or-later
"""容器层：resource.bin 的文件头 / 面块 / 段表 / 记录（只读解析）。

真实布局（对 samples/O62/sample{1,2,3}.bin 逐字节核对，
见 docs/m1-interface.md §1，推论依据 probe/resource-bin-逆向记录.md §3）：

    0x000  168B 文件头（magic/aod_flag1/face_count/aod_flag/preview_off/wf_id/wf_name）
    0x0A8  160B face0 块 = 88B 结构头 + 72B 名字块
    0x148  160B face1 块 = 同上（face_i 起点 = 0xA8 + 160*i）
    0x1E8  ...   面记录表：按 face0 的 10 个段顺序、再 face1 的，非空段各 count×16B
    ...         元素 blob → 预览图块 → 单图块(2) → 图集块(3) → 控件(7) → 追加控件(9)

面块（160B）字段：
    +0x00  u32  flags          = 0x80000000（3 个样本全同）
    +0x04  u32  preview_off    face0 = 预览图绝对偏移；face1 = 0
    +0x08  10 × { u16 count, u16 pad, u32 offset }   ← 80B 段表
    +0x58  72B  名字文本（UTF-8，剩余补 0）
    +0x9C  u32  face_index     face0 = 0，face1 = 1

记录（16B）= {key, zero, offset, size}：
    key = type<<24 | index
    type 0 = Layout(Element)  2 = Image  3 = ImageArray  4 = Sprite  5 = File
         6 = Translation  7 = DataItem*  8 = Slot  9 = Widget
    （M5 语义层纠正了旧命名：7 号是 DataItem*、9 号才是 Widget，
      见 docs/format-notes.md §3.1；字段解析在 vfc/semantic.py）
    index：元素按 face 内 0..n-1；image/imageArray/widget/widgetAdd 全局跨 face 递增。
    size = 该块在文件内的字节长度（单图 = 12+body_len；图集 = 12+4*count+Σlen）。

空段的 offset 不是 0，而是「该段轮到时分配游标的值」（docs/m1-interface.md §1.3），
本模块的 validate_layout() 会把这类约定还原成 warnings，不抛异常（自描述优先）。
"""
import struct

FILE_HEADER_LEN = 168
FACE_BLOCK_LEN = 160
FACE_HEADER_LEN = 88
FACE_NAME_LEN = 72
FACE_TABLE_AT = 0xA8          # face0 块起点；face_i = 0xA8 + 160*i
RECORD_LEN = 16

MAGIC = b"\x5a\xa5\x34\x12"

TYPE_ELEMENT = 0          # 语义名 Layout：16B 版式（ref + x/y）
TYPE_RESERVED1 = 1
TYPE_IMAGE = 2
TYPE_IMAGE_ARRAY = 3
TYPE_ANIM = 4             # 语义名 Sprite（12B，C 级未验证）
TYPE_JS = 5               # 语义名 File（20B 头 + 名 + 正文，C 级未验证）
TYPE_RESERVED6 = 6        # 语义名 Translation（8B mask + 文本，C 级未验证）
TYPE_WIDGET = 7           # 旧名（数值不变）；语义名是 DataItem*
TYPE_RESERVED8 = 8        # 语义名 Slot（槽位，C 级未验证）
TYPE_WIDGET_ADD = 9       # 旧名（数值不变）；语义名是 Widget

#: 语义别名（新代码用这些，避免 7/9 的旧名歧义；docs/format-notes.md §3.1）
TYPE_LAYOUT = TYPE_ELEMENT                 # 0
TYPE_DATA_ITEM = TYPE_WIDGET               # 7
TYPE_WIDGET_COMPONENT = TYPE_WIDGET_ADD    # 9

SECTION_NAMES = (
    "element", "reserved1", "image", "imageArray", "anim",
    "js", "reserved6", "widget", "reserved8", "widgetAdd",
)

TYPE_NAMES = {
    TYPE_ELEMENT: "Layout",
    TYPE_RESERVED1: "Reserved1",
    TYPE_IMAGE: "Image",
    TYPE_IMAGE_ARRAY: "ImageArray",
    TYPE_ANIM: "Sprite",
    TYPE_JS: "File",
    TYPE_RESERVED6: "Translation",
    TYPE_WIDGET: "DataItem",
    TYPE_RESERVED8: "Slot",
    TYPE_WIDGET_ADD: "Widget",
}


class NotAPackage(Exception):
    """文件不是 vela 表盘包（魔数 / 结构不成立）"""


def _u16(b, o):
    return struct.unpack_from("<H", b, o)[0]


def _u32(b, o):
    return struct.unpack_from("<I", b, o)[0]


def _detect_face_block_len(data, base, face_count):
    """探测 face 块的字节长度。

    标准包 = 160B（88B 头 + 72B 名字）。第三方新固件出现 176B 变体：
    段表之后、名字之前多 16B 额外数据（见 samples/O62/README.md §3.3）。

    判定顺序：
      1) 用 face0 段表[0] 的 offset 反推 —— 记录区起点 = base + face_count * L
      2) fallback：逐个候选长度检查下一个 face 的 flags 是否为 0x80000000
    """
    if face_count < 1:
        return FACE_BLOCK_LEN
    o = base + 8
    if o + 8 <= len(data):
        off = _u32(data, o + 4)
        if off > base:
            L = (off - base) // face_count
            if L >= 96 and off == base + L * face_count:
                at1 = base + L
                if (face_count == 1 or
                        (at1 + 8 <= len(data) and _u32(data, at1) == 0x80000000)):
                    return L
    for L in (FACE_BLOCK_LEN, 176, 192, 208, 224, 240):
        at1 = base + L
        if at1 + 8 <= len(data) and _u32(data, at1) == 0x80000000:
            return L
    return FACE_BLOCK_LEN


def _decode_name(raw):
    """名字块：UTF-8，遇 0 截断"""
    return raw.split(b"\x00", 1)[0].decode("utf-8", "replace")


class Record:
    """一条 16B 记录"""

    __slots__ = ("key", "type", "index", "zero", "off", "size", "at")

    def __init__(self, key, off, size, at, zero=0):
        self.key = key
        self.off = off
        self.size = size
        self.at = at            # 记录本身在文件中的位置
        self.zero = zero        # 保留字段，实测恒为 0
        self.type = (key >> 24) & 0xFF
        self.index = key & 0xFFFFFF

    @property
    def name(self):
        return TYPE_NAMES.get(self.type, f"Type{self.type}")

    def __repr__(self):
        return (f"<{self.name}#{self.index} key=0x{self.key:08X} "
                f"off=0x{self.off:06X} size={self.size}>")


class Section:
    """面里的一个段（10 个之一）"""

    __slots__ = ("name", "count", "off", "records")

    def __init__(self, name, count, off):
        self.name = name
        self.count = count      # 段表里声明的条数（不等于 len(records) 时说明包坏了）
        self.off = off
        self.records = []

    @property
    def is_empty(self):
        return self.count == 0 and not self.records

    def __repr__(self):
        return f"<Section {self.name} n={self.count} @0x{self.off:X}>"


class Face:
    """一个 face 块（常显 face0 / 息屏 face1）"""

    __slots__ = ("index", "at", "flags", "preview_off", "name", "name_raw",
                 "index_field", "sections", "extra_raw", "block_len")

    def __init__(self, index, at, flags=0, preview_off=0, name="", name_raw=b"",
                 index_field=None, sections=None, extra_raw=b"",
                 block_len=FACE_BLOCK_LEN):
        self.index = index
        self.at = at
        self.flags = flags
        self.preview_off = preview_off
        self.name = name
        self.name_raw = name_raw        # 原始 72B（writer 原样回填）
        self.index_field = index_field  # +0x9C 的 u32，正常等于 index
        self.sections = sections or []
        self.extra_raw = extra_raw      # 头与名字之间的额外字节（L>160 的变体非空）
        self.block_len = block_len      # 该 face 块的实际字节长度

    def section(self, name):
        for s in self.sections:
            if s.name == name:
                return s
        return None

    def __repr__(self):
        return f"<Face{self.index} @0x{self.at:X} {self.name!r} 段={len(self.sections)}>"


class Package:
    """一个 resource.bin 的只读视图"""

    def __init__(self, data: bytes):
        if len(data) < FILE_HEADER_LEN or data[:4] != MAGIC:
            raise NotAPackage("魔数不是 5AA53412，或文件短于 168B 文件头")
        self.data = bytes(data)
        self.warnings = []
        self.magic = self.data[:4]
        self.header_raw = self.data[:FILE_HEADER_LEN]
        self.aod_flag1 = _u32(self.data, 0x10)
        self.face_count = _u16(self.data, 0x1C)
        self.aod_flag = _u16(self.data, 0x1E)
        self.preview_off = _u32(self.data, 0x20)
        self.wf_id = self.data[0x28:0x31].decode("ascii", "replace")
        self.wf_name = _decode_name(self.data[0x68:0x80])

        n = self.face_count
        self.face_block_len = _detect_face_block_len(self.data, FACE_TABLE_AT, n)
        if self.face_block_len != FACE_BLOCK_LEN:
            self.warnings.append(
                f"face 块长度 {self.face_block_len}B（标准 160B）——变体布局，按动态长度解析")
        maxn = max(0, (len(self.data) - FACE_TABLE_AT) // self.face_block_len)
        if n < 1 or n > maxn:
            self.warnings.append(
                f"文件头 face_count={n}，按文件长度最多容纳 {maxn} 个面块，已按可用值解析")
            n = max(1, min(max(n, 1), maxn)) if maxn else 0

        self.faces = [self._parse_face(i) for i in range(n)]
        self._records = [r for r in self.records if r.size]
        self.validate_layout()

    @classmethod
    def from_file(cls, path):
        with open(path, "rb") as f:
            return cls(f.read())

    # -- 解析 -------------------------------------------------------------
    def _parse_face(self, i):
        L = self.face_block_len
        extra_len = max(0, L - FACE_HEADER_LEN - FACE_NAME_LEN)
        at = FACE_TABLE_AT + L * i
        d = self.data
        flags = _u32(d, at) if at + 4 <= len(d) else 0
        preview_off = _u32(d, at + 4) if at + 8 <= len(d) else 0
        extra_raw = d[at + FACE_HEADER_LEN:at + FACE_HEADER_LEN + extra_len]
        name_at = at + FACE_HEADER_LEN + extra_len
        name_raw = d[name_at:name_at + FACE_NAME_LEN]
        idx_off = at + 0x9C
        index_field = _u32(d, idx_off) if idx_off + 4 <= len(d) else None
        return Face(i, at, flags, preview_off, _decode_name(name_raw), name_raw,
                    index_field, self._parse_sections(at),
                    extra_raw=extra_raw, block_len=L)

    def _parse_sections(self, at):
        out = []
        d = self.data
        for i in range(10):
            o = at + 8 + 8 * i
            if o + 8 > len(d):
                out.append(Section(SECTION_NAMES[i], 0, 0))
                continue
            count = _u16(d, o)
            off = _u32(d, o + 4)
            sec = Section(SECTION_NAMES[i], count, off)
            if count:
                if off and off + count * RECORD_LEN <= len(d):
                    for k in range(count):
                        e = off + RECORD_LEN * k
                        key, zero, doff, dsz = struct.unpack_from("<IIII", d, e)
                        sec.records.append(Record(key, doff, dsz, e, zero))
                else:
                    self.warnings.append(
                        f"{SECTION_NAMES[i]} 段 count={count} offset=0x{off:X} 越界，已跳过其记录")
            out.append(sec)
        return out

    # -- 查询 -------------------------------------------------------------
    @property
    def records(self):
        """两个 face 的全部记录（按记录在文件中的位置去重）"""
        seen = set()
        out = []
        for f in self.faces:
            for s in f.sections:
                for r in s.records:
                    if r.at in seen:
                        continue
                    seen.add(r.at)
                    out.append(r)
        return out

    def face(self, index):
        for f in self.faces:
            if f.index == index:
                return f
        return None

    def images(self):
        """所有图像类记录（Image / ImageArray），按记录表顺序"""
        return [r for r in self._records if r.type in (TYPE_IMAGE, TYPE_IMAGE_ARRAY)]

    def configs(self):
        """元素 / 控件类记录（字段语义尚未解，见 docs/HANDOFF.md §2）"""
        return [r for r in self._records
                if r.type in (TYPE_ELEMENT, TYPE_WIDGET, TYPE_WIDGET_ADD)]

    def blob(self, record):
        return self.data[record.off:record.off + record.size]

    def preview_block_len(self):
        """预览图块的字节长度（12B 头 + body_len），无法计算时返回 0"""
        off = self.preview_off
        if not off or off + 12 > len(self.data):
            return 0
        return 12 + _u32(self.data, off + 8)

    # -- 一致性自检（只产出 warnings，不抛异常）------------------------------
    def validate_layout(self):
        """核对「游标推进」约定：非空段 offset 应等于分配游标，空段 offset 应是游标当前值。

        依据 docs/m1-interface.md §1.3：游标从 0x1E8（= 0xA8+160*face_count）开始，
        按 face0 段0..9、再 face1 段0..9 推进，每段 offset=游标，游标 += 16*count。
        """
        cursor = FACE_TABLE_AT + self.face_block_len * len(self.faces)
        for f in self.faces:
            for s in f.sections:
                if s.count and s.off != cursor:
                    self.warnings.append(
                        f"face{f.index}.{s.name} 段表 offset=0x{s.off:X} 与游标 0x{cursor:X} 不符")
                elif not s.count and s.off != cursor:
                    self.warnings.append(
                        f"face{f.index}.{s.name} 空段 offset=0x{s.off:X} 与游标 0x{cursor:X} 不符")
                if s.count:
                    cursor += RECORD_LEN * s.count
                if s.count != len(s.records):
                    self.warnings.append(
                        f"face{f.index}.{s.name} 声明 {s.count} 条，实际解析 {len(s.records)} 条")
        for r in self.records:
            if r.size and r.off + r.size > len(self.data):
                self.warnings.append(
                    f"{r.name}#{r.index} 数据 0x{r.off:X}+{r.size} 超出文件长度")
        return list(self.warnings)

    def summary(self):
        lines = [
            f"file      {len(self.data)} bytes",
            f"magic     {self.magic.hex()}  face_count={self.face_count}  aod=0x{self.aod_flag:x}",
            f"wf_id     {self.wf_id}   name={self.wf_name}",
            f"preview   @0x{self.preview_off:X}  len={self.preview_block_len()}",
        ]
        for f in self.faces:
            secs = [f"{s.name}={s.count}@0x{s.off:X}" for s in f.sections if s.count]
            lines.append(f"face{f.index}({f.name}) [flags=0x{f.flags:08X}] " +
                         (" ".join(secs) if secs else "(空)"))
        lines.append(f"images    {len(self.images())} 个，configs {len(self.configs())} 个")
        if self.warnings:
            lines.append(f"warnings  {len(self.warnings)} 条（-- 详见 verify）")
        return "\n".join(lines)
