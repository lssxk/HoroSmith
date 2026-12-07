# SPDX-License-Identifier: GPL-3.0-or-later
"""语义层：把 type 0/2/3/4/5/6/7/8/9 的载荷解成字段，并能原地改、原样写回。

字段语义来源见 `docs/format-notes.md`：容器布局以 M1 实测为准（逐字节回环），
字段语义借鉴 `vendor/VelaWatchFaceEditor`（GPL-3.0，作者 YULIANGMAX）的编译实现，
**逻辑与代码全部本仓库重写**，未移植其 TypeScript 源码。
可信度分级见 format-notes：A = 样本逐字节确认，B = 多点一致，C = 未验证。

用法：

    from vfc.semantic import parse_payload
    obj = parse_payload(record.type, pkg.blob(record))   # 类型不对抛 SemanticError
    print(obj.describe())
    obj.set_field("x", 100)                              # 字段名见 obj.EDITABLE
    raw2 = obj.to_bytes()
    # 未改字段时 raw2 == 原 blob（tests/semantic.py 在 3 个样本上逐条断言）

各记录的载荷大小（O62 实测，A 级）：

    type 0 Layout          16B  ref{index u24,type u8} + x u16 + y u16 + 8B 保留
    type 2 Image           12B 头 + 8B magic/meta + RLE
    type 3 ImageArray      12B 头 + 4*count 长度表 + count 段（各 8B 头 + RLE）
    type 4 Sprite          12B  (C)
    type 5 File            20B 头 + 文件名 + 正文 (C)
    type 6 Translation     8B mask + 长度表 + UTF-8 (C)
    type 7 DataItem*       8B 公共头 + 子类型体（Text/ImageNumber/ImageValues/Pointer/
                           ArcProgress/LineProgress 靠 +0x03 的高 4 位区分）
    type 8 Slot            4 + 4*n（+ 可移动位域） (C)
    type 9 Widget          44 + 8*子项 + 可选 editBox/size/flex/args
"""
import json
import os
import struct

__all__ = [
    "SemanticError", "parse_payload", "RawBlob",
    "Layout", "ImageBlock", "ImageArray", "Sprite", "FilePayload", "Translation",
    "DataItem", "DataItemText", "DataItemImageNumber", "DataItemImageValues",
    "DataItemPointer", "DataItemArcProgress", "DataItemLineProgress",
    "Slot", "Widget",
    "TYPE_NAMES", "SUBTYPE_NAMES", "source_code", "source_name", "jump_code", "jump_name",
    "digit_frame_roles", "decode_flex", "TRANSLATION_LANGUAGES", "ref_pair",
    "ALIGN_CODES", "ALIGN_NAMES", "TEXT_ALIGN_CODES", "RENDER_RULES", "LONG_MODES",
    "FONT_IDS", "FONT_WEIGHTS", "VERTICAL_ALIGN", "MAGIC",
    "T_LAYOUT", "T_IMAGE", "T_IMAGE_ARRAY", "T_SPRITE", "T_FILE", "T_TRANSLATION",
    "T_DATA_ITEM", "T_SLOT", "T_WIDGET",
]

# ---------------------------------------------------------------------------
# 类型码（数值与 vfc/container.py 保持一致；语义命名见 docs/format-notes.md §3.1）
# ---------------------------------------------------------------------------
T_LAYOUT = 0
T_RESERVED1 = 1
T_IMAGE = 2
T_IMAGE_ARRAY = 3
T_SPRITE = 4
T_FILE = 5
T_TRANSLATION = 6
T_DATA_ITEM = 7
T_SLOT = 8
T_WIDGET = 9

TYPE_NAMES = {
    T_LAYOUT: "Layout", T_RESERVED1: "Reserved1", T_IMAGE: "Image",
    T_IMAGE_ARRAY: "ImageArray", T_SPRITE: "Sprite", T_FILE: "File",
    T_TRANSLATION: "Translation", T_DATA_ITEM: "DataItem", T_SLOT: "Slot",
    T_WIDGET: "Widget",
}

#: DataItem 子类型（载荷 +0x03 的高 4 位）
SUB_TEXT = 0x00
SUB_IMAGE_NUMBER = 0x10
SUB_IMAGE_VALUES = 0x20
SUB_POINTER = 0x30
SUB_ARC_PROGRESS = 0x40
SUB_LINE_PROGRESS = 0x50

SUBTYPE_NAMES = {
    SUB_TEXT: "DataItemText", SUB_IMAGE_NUMBER: "DataItemImageNumber",
    SUB_IMAGE_VALUES: "DataItemImageValues", SUB_POINTER: "DataItemPointer",
    SUB_ARC_PROGRESS: "DataItemArcProgressBar", SUB_LINE_PROGRESS: "DataItemLineProgressBar",
}

#: ImageNumber 对齐码（参考实现 ALIGN_CODES：right=0, left=1, center=2）
ALIGN_CODES = {"right": 0, "left": 1, "center": 2}
ALIGN_NAMES = {v: k for k, v in ALIGN_CODES.items()}
#: DataItemText 对齐码（TEXT_ALIGN_CODES：left=0, center=1, right=2）
TEXT_ALIGN_CODES = {"left": 0, "center": 1, "right": 2}
TEXT_ALIGN_NAMES = {v: k for k, v in TEXT_ALIGN_CODES.items()}
RENDER_RULES = {"alwaysShow": 0, "hideWhenUnitMismatch": 2, "hideWhenOutRange": 4}
RENDER_RULE_NAMES = {v: k for k, v in RENDER_RULES.items()}
LONG_MODES = {"wrap": 0, "dots": 1, "scroll": 2, "scroll_circular": 3, "clip": 4}
LONG_MODE_NAMES = {v: k for k, v in LONG_MODES.items()}
FONT_IDS = {"misanslatin": 0, "misansw": 1, "misanstc": 2, "misans": 3, "notosans": 5}
FONT_ID_NAMES = {v: k for k, v in FONT_IDS.items()}
FONT_WEIGHTS = {"bold": 0, "demibold": 1, "extralight": 2, "heavy": 3, "light": 4,
                "medium": 5, "normal": 6, "regular": 7, "semibold": 8, "thin": 9}
FONT_WEIGHT_NAMES = {v: k for k, v in FONT_WEIGHTS.items()}
VERTICAL_ALIGN = {"top": 0, "center": 4, "bottom": 8}
VERTICAL_ALIGN_NAMES = {v: k for k, v in VERTICAL_ALIGN.items()}

#: Translation 语言掩码的顺序（参考实现 manifest-spec.json 的 language 枚举）
TRANSLATION_LANGUAGES = (
    "en_US", "zh_CN", "zh_TW", "ja_JP", "es_ES", "fr_FR", "de_DE", "ru_RU",
    "pt_BR", "pt_PT", "it_IT", "ko_KR", "tr_TR", "nl_NL", "th_TH", "sv_SE",
    "da_DK", "vi_VN", "nb_NO", "pl_PL", "fi_FI", "in_ID", "el_GR", "ro_RO",
    "cs_CZ", "uk_UA", "hu_HU", "sk_SK", "zh_HK", "iw_IL", "ar_EG",
)

SOURCES_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "profiles", "vela-sources.json")
_source_cache = {}


class SemanticError(Exception):
    """载荷与声明类型不符 / 字段值非法 / 长度对不上。"""


def _tables():
    """懒加载数据源码表与跳转应用码表（读不到就降级成空表，不抛异常）。"""
    if not _source_cache:
        codes, jumps = {}, {}
        try:
            with open(SOURCES_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
            codes = {str(k): int(str(v), 16) for k, v in (data.get("codes") or {}).items()}
            jumps = {str(k): int(str(v), 16) for k, v in (data.get("jumpApps") or {}).items()}
        except (OSError, ValueError):  # 数据表缺失不影响结构往返
            pass
        _source_cache["codes"] = codes
        # 同一码值可能对应多个语义名（vela 表里 3031 同时是天气/风速等），反查取首个
        rev = {}
        for k, v in codes.items():
            rev.setdefault(v, k)
        _source_cache["codes_rev"] = rev
        _source_cache["jumps"] = jumps
        _source_cache["jumps_rev"] = {v: k for k, v in jumps.items()}
    return _source_cache


def source_code(value):
    """数据源：接受语义名（timeMinute）、4 位十六进制（1011）或 u16 整数。"""
    if isinstance(value, bool):
        raise SemanticError("source 不能是布尔值")
    if isinstance(value, int):
        if not (0 <= value <= 0xFFFF):
            raise SemanticError(f"source 超出 u16 范围：{value}")
        return value
    text = str(value).strip()
    if not text:
        raise SemanticError("source 不能为空")
    codes = _tables()["codes"]
    if text in codes:
        return codes[text]
    hex_text = text[2:] if text.lower().startswith("0x") else text
    if len(hex_text) == 4:
        try:
            return int(hex_text, 16)
        except ValueError:
            pass
    raise SemanticError(f'未知数据源 "{value}"（可用语义名或 4 位十六进制码）')


def source_name(code):
    """u16 数据源码 -> 语义名（未知返回 None）。"""
    return _tables()["codes_rev"].get(int(code))


def jump_code(value):
    if isinstance(value, bool):
        raise SemanticError("jump_app 不能是布尔值")
    if isinstance(value, int):
        if not (0 <= value <= 0xFFFF):
            raise SemanticError(f"jump_app 超出 u16 范围：{value}")
        return value
    name = str(value).strip()
    jumps = _tables()["jumps"]
    if name not in jumps:
        raise SemanticError(f'未知 jump_app "{value}"；可用：{", ".join(sorted(jumps))}')
    return jumps[name]


def jump_name(code):
    hit = _tables()["jumps_rev"].get(int(code) & 0x1FFA)
    return hit


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------
MAGIC = b"\xe0\x21\xa5\x5a"


def _u16(b, o):
    return struct.unpack_from("<H", b, o)[0]


def _i16(b, o):
    return struct.unpack_from("<h", b, o)[0]


def _u32(b, o):
    return struct.unpack_from("<I", b, o)[0]


def _i32(b, o):
    return struct.unpack_from("<i", b, o)[0]


def _read_ref(raw, o):
    """{index u24, type u8} -> (index, type)"""
    return raw[o] | (raw[o + 1] << 8) | (raw[o + 2] << 16), raw[o + 3]


def _pack_ref(buf, o, index, type_code):
    index = int(index) & 0xFFFFFF
    type_code = int(type_code) & 0xFF
    buf[o] = index & 0xFF
    buf[o + 1] = (index >> 8) & 0xFF
    buf[o + 2] = (index >> 16) & 0xFF
    buf[o + 3] = type_code


def _ref_value(value):
    """ref：接受 u32 key（"0x07000000"）、{"index","type"}、"type:index" 或 (index, type)。"""
    if isinstance(value, (tuple, list)):
        if len(value) == 2:
            return int(value[0]) & 0xFFFFFF, int(value[1]) & 0xFF
        raise SemanticError("ref 元组必须形如 (index, type)")
    if isinstance(value, dict):
        try:
            return int(value["index"]) & 0xFFFFFF, int(value["type"]) & 0xFF
        except (KeyError, TypeError, ValueError):
            raise SemanticError('ref 对象必须形如 {"index": 0, "type": 7}')
    if isinstance(value, bool):
        raise SemanticError("ref 不能是布尔值")
    if isinstance(value, int):
        if not (0 <= value <= 0xFFFFFFFF):
            raise SemanticError(f"ref 超出 u32 范围：{value}")
        return value & 0xFFFFFF, (value >> 24) & 0xFF
    text = str(value).strip()
    if not text:
        raise SemanticError("ref 不能为空")
    if ":" in text:
        left, _, right = text.partition(":")
        try:
            return int(right) & 0xFFFFFF, int(left, 0) & 0xFF
        except ValueError:
            raise SemanticError(f'ref 无法解析："{value}"')
    try:
        return _ref_value(int(text, 0))
    except ValueError:
        raise SemanticError('ref 无法解析：' + repr(value)
                            + '（应为 0x07000005、{"index":5,"type":7} 或 (5,7)）')


def _key(ref_index, ref_type):
    return (int(ref_type) << 24) | (int(ref_index) & 0xFFFFFF)


def ref_pair(value):
    """公开的 ref 解析：u32 key / {"index","type"} / "7:5" -> (index, type)。"""
    return _ref_value(value)


class Payload:
    """所有载荷对象的基类：字段可改、to_bytes() 写回。"""

    EDITABLE = ()
    TYPE = None

    def set_field(self, name, value):
        raise SemanticError(f"{type(self).__name__} 不支持字段 {name}；可用：{', '.join(self.EDITABLE)}")

    def apply(self, fields):
        if not isinstance(fields, dict):
            raise SemanticError("set 必须是对象（字段 -> 值）")
        for name, value in fields.items():
            self.set_field(name, value)
        return self

    def describe(self):
        return type(self).__name__

    def to_bytes(self):  # pragma: no cover - 子类必须实现
        raise NotImplementedError


class RawBlob(Payload):
    """未知 / 未建模的载荷：原样透传（保证往返无损）。"""

    EDITABLE = ()

    def __init__(self, raw):
        self.raw = bytes(raw)

    def to_bytes(self):
        return self.raw

    def describe(self):
        return f"RawBlob {len(self.raw)}B"


# ---------------------------------------------------------------------------
# type 0：Layout（元素）—— A 级
# ---------------------------------------------------------------------------
class Layout(Payload):
    TYPE = T_LAYOUT
    EDITABLE = ("x", "y", "ref")

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 8:
            raise SemanticError(f"Layout 载荷太短：{len(raw)}B（应为 16B）")
        self._pad = raw[8:]
        self.ref_index, self.ref_type = _read_ref(raw, 0)
        self.x = _u16(raw, 4)
        self.y = _u16(raw, 6)

    def set_field(self, name, value):
        if name == "x":
            self.x = _u16_checked(value, "x")
        elif name == "y":
            self.y = _u16_checked(value, "y")
        elif name == "ref":
            self.ref_index, self.ref_type = _ref_value(value)
        else:
            super().set_field(name, value)

    def to_bytes(self):
        buf = bytearray(8 + len(self._pad))
        _pack_ref(buf, 0, self.ref_index, self.ref_type)
        struct.pack_into("<HH", buf, 4, self.x, self.y)
        buf[8:] = self._pad
        return bytes(buf)

    @property
    def ref(self):
        return _key(self.ref_index, self.ref_type)

    def describe(self):
        return (f"Layout x={self.x} y={self.y} -> {TYPE_NAMES.get(self.ref_type, self.ref_type)}"
                f"#{self.ref_index} (0x{self.ref:08X})")


def _u16_checked(value, name):
    if isinstance(value, bool):
        raise SemanticError(f"{name} 不能是布尔值")
    iv = int(value)
    if not (0 <= iv <= 0xFFFF):
        raise SemanticError(f"{name} 超出 u16（0..65535）：{value}")
    return iv


def _i16_checked(value, name):
    if isinstance(value, bool):
        raise SemanticError(f"{name} 不能是布尔值")
    iv = int(value)
    if not (-0x8000 <= iv <= 0x7FFF):
        raise SemanticError(f"{name} 超出 i16（-32768..32767）：{value}")
    return iv


# ---------------------------------------------------------------------------
# type 2 / 3：图像与图集 —— A 级
# ---------------------------------------------------------------------------
class ImageBlock(Payload):
    """单图块：12B 头 + 8B magic/meta + RLE。语义层只改块头字段，像素体原样保留。"""

    TYPE = T_IMAGE
    EDITABLE = ("format_code", "compression", "w", "h")

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 12:
            raise SemanticError(f"Image 载荷太短：{len(raw)}B")
        self.format_code = raw[0]
        self.compression = raw[1]
        self._b2 = raw[2]
        self._b3 = raw[3]
        self.w = _u16(raw, 4)
        self.h = _u16(raw, 6)
        self._body = raw[12:]
        if _u32(raw, 8) != len(self._body):
            raise SemanticError(f"Image body_len={_u32(raw, 8)} 与实际 {len(self._body)}B 不符")

    @property
    def pixel_type(self):
        if len(self._body) < 8:
            return None
        return _u32(self._body, 4) & 0x0F

    @property
    def raw_pixels_len(self):
        if len(self._body) < 8:
            return None
        return _u32(self._body, 4) >> 4

    def set_field(self, name, value):
        if name in ("w", "h"):
            setattr(self, name, _u16_checked(value, name))
        elif name == "format_code":
            self.format_code = int(value) & 0xFF
        elif name == "compression":
            self.compression = int(value) & 0xFF
        else:
            super().set_field(name, value)

    def to_bytes(self):
        head = bytes((self.format_code & 0xFF, self.compression & 0xFF,
                      self._b2, self._b3))
        head += struct.pack("<HHI", self.w, self.h, len(self._body))
        return head + self._body

    def describe(self):
        return (f"Image {self.w}x{self.h} format=0x{self.format_code:02X} "
                f"compression={self.compression} body={len(self._body)}B")


class ImageArray(Payload):
    """图集块：12B 头 + count*4B 长度表 + count 段（各 8B 头 + RLE）。"""

    TYPE = T_IMAGE_ARRAY
    EDITABLE = ("format_code", "compression", "w", "h")

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 12:
            raise SemanticError(f"ImageArray 载荷太短：{len(raw)}B")
        self.format_code = raw[0]
        self.count = raw[1]
        self.compression = raw[2]
        self._b3 = raw[3]
        self.w = _u16(raw, 4)
        self.h = _u16(raw, 6)
        body_len = _u32(raw, 8)
        need = 12 + 4 * self.count + body_len
        if len(raw) != need:
            raise SemanticError(f"ImageArray 长度 {len(raw)}B != 12+4*{self.count}+{body_len}")
        off = 12 + 4 * self.count
        self.frames = []
        self.frame_lens = []
        for i in range(self.count):
            ln = _u32(raw, 12 + 4 * i)
            seg = raw[off:off + ln]
            if len(seg) != ln:
                raise SemanticError(f"ImageArray 第 {i} 帧越界")
            if seg[:4] != MAGIC:
                raise SemanticError(f"ImageArray 第 {i} 帧缺 magic E021A55A")
            self.frame_lens.append(ln)
            self.frames.append(seg)
            off += ln

    def set_field(self, name, value):
        if name in ("w", "h"):
            setattr(self, name, _u16_checked(value, name))
        elif name == "format_code":
            self.format_code = int(value) & 0xFF
        elif name == "compression":
            self.compression = int(value) & 0xFF
        else:
            super().set_field(name, value)

    def to_bytes(self):
        body_len = sum(len(f) for f in self.frames)
        buf = bytearray(12 + 4 * len(self.frames) + body_len)
        buf[0] = self.format_code & 0xFF
        buf[1] = len(self.frames) & 0xFF
        buf[2] = self.compression & 0xFF
        buf[3] = self._b3
        struct.pack_into("<HHI", buf, 4, self.w, self.h, body_len)
        off = 12
        for i, frame in enumerate(self.frames):
            struct.pack_into("<I", buf, off, len(frame))
            off += 4
        off = 12 + 4 * len(self.frames)
        for frame in self.frames:
            buf[off:off + len(frame)] = frame
            off += len(frame)
        return bytes(buf)

    def frame_meta(self, index):
        """某帧的 (raw_len, pixel_type)，来自帧内 8B 头的 packedFlag。"""
        seg = self.frames[index]
        meta = _u32(seg, 4)
        return meta >> 4, meta & 0x0F

    def describe(self):
        return (f"ImageArray {self.w}x{self.h} count={self.count} "
                f"format=0x{self.format_code:02X} compression={self.compression}")


def digit_frame_roles(count):
    """数字图集帧序（ImageNumber 用）—— **A 级**（M6 由 5 个包 / 35 个图集实测反证）。

    帧序：帧 0..9 = 数字 '0'..'9'；帧 10 = 负号 '-'；帧 11 = 小数点 '.'。

    证据（详见 docs/font-atlas-spec.md §2 与 docs/font-atlas-evidence.md §1）：
      1) 12 帧图集只出现在 decimalDigits>0 的记录里（5/5），11 帧图集从不用在小数记录（0/30）
         → 多出来的第 12 帧（idx 11）就是小数点；
      2) idx 10 的 ink 宽高比中位数 2.50（横条）、垂直位置在数字带中位（相对于 0.47~0.65）
         → 是负号，不是贴基线的小数点；
      3) 12 帧图集里 idx 11 的 ink 宽高比 0.80~1.25、位置 0.81~0.91（贴基线）→ 小数点。
    注意：帧序是**格式级**约定，不随机型变化（与 464/192 等分辨率无关）。
    """
    roles = [f"digit{i}" for i in range(min(int(count), 10))]
    if count > 10:
        roles.append("minus")
    if count > 11:
        roles.append("decimal")
    for _ in range(12, int(count)):
        roles.append("extra")
    return roles


# ---------------------------------------------------------------------------
# type 4 / 5 / 6：Sprite / File / Translation —— C 级（O62 样本中无实例）
# ---------------------------------------------------------------------------
class Sprite(Payload):
    TYPE = T_SPRITE
    EDITABLE = ("ref", "interval", "repeat")

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 12:
            raise SemanticError(f"Sprite 载荷太短：{len(raw)}B（应为 12B）")
        self.ref_index, self.ref_type = _read_ref(raw, 0)
        self._pad = raw[4:6] + raw[10:]
        self.interval = _u16(raw, 6)
        self.repeat = _u16(raw, 8)

    def set_field(self, name, value):
        if name == "ref":
            self.ref_index, self.ref_type = _ref_value(value)
        elif name in ("interval", "repeat"):
            setattr(self, name, _u16_checked(value, name))
        else:
            super().set_field(name, value)

    def to_bytes(self):
        buf = bytearray(12)
        _pack_ref(buf, 0, self.ref_index, self.ref_type)
        buf[4:6] = self._pad[:2]
        struct.pack_into("<HH", buf, 6, self.interval, self.repeat)
        buf[10:] = self._pad[2:]
        return bytes(buf)

    def describe(self):
        return (f"Sprite -> {TYPE_NAMES.get(self.ref_type, self.ref_type)}#{self.ref_index} "
                f"interval={self.interval} repeat={self.repeat}")


class FilePayload(Payload):
    TYPE = T_FILE
    EDITABLE = ()          # 文件名/正文只读（改内容请换整块）

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 20:
            raise SemanticError(f"File 载荷太短：{len(raw)}B（应为 20B 头 + 名 + 正文）")
        self.content_len = raw[0] | (raw[1] << 8) | (raw[2] << 16)
        self.name_len = raw[3]
        if 20 + self.name_len + self.content_len != len(raw):
            raise SemanticError(
                f"File 长度 {len(raw)}B != 20+名{self.name_len}+正文{self.content_len}")
        self._head = raw[4:20]
        self.name = raw[20:20 + self.name_len].decode("utf-8", "replace")
        self.content = raw[20 + self.name_len:]

    def to_bytes(self):
        name = self.name.encode("utf-8")
        if len(name) != self.name_len:
            raise SemanticError("File 文件名长度变化：语义层不支持改名，请重建整块")
        body = self._head + name + self.content
        head = bytearray(4)
        head[0] = self.content_len & 0xFF
        head[1] = (self.content_len >> 8) & 0xFF
        head[2] = (self.content_len >> 16) & 0xFF
        head[3] = self.name_len
        return bytes(head) + body

    def describe(self):
        return f"File name={self.name!r} content={self.content_len}B"


class Translation(Payload):
    TYPE = T_TRANSLATION
    EDITABLE = ("texts",)

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 4:
            raise SemanticError(f"Translation 载荷太短：{len(raw)}B")
        self.mask = _u32(raw, 0)
        count = bin(self.mask).count("1")
        need = 4 + 4 * count
        if len(raw) < need:
            raise SemanticError(f"Translation 长度表越界：{len(raw)}B，mask=0x{self.mask:08X}")
        self.texts = []
        off = need
        for i in range(count):
            ln = _u32(raw, 4 + 4 * i)
            self.texts.append(raw[off:off + ln].decode("utf-8", "replace"))
            off += ln
        if off != len(raw):
            raise SemanticError(f"Translation 尾部多 {len(raw) - off}B")

    def set_field(self, name, value):
        if name == "texts":
            if not isinstance(value, list) or not all(isinstance(t, str) for t in value):
                raise SemanticError("texts 必须是字符串数组")
            if bin(self.mask).count("1") != len(value):
                raise SemanticError("texts 数量必须等于 mask 里的语言数（当前 %d）"
                                    % bin(self.mask).count("1"))
            self.texts = list(value)
        else:
            super().set_field(name, value)

    def languages(self):
        return [l for i, l in enumerate(TRANSLATION_LANGUAGES) if self.mask & (1 << i)]

    def to_bytes(self):
        count = bin(self.mask).count("1")
        if count != len(self.texts):
            raise SemanticError("texts 数量与 mask 不符")
        out = bytearray(4 + 4 * count)
        struct.pack_into("<I", out, 0, self.mask)
        off = 4 + 4 * count
        for i, text in enumerate(self.texts):
            data = text.encode("utf-8")
            struct.pack_into("<I", out, 4 + 4 * i, len(data))
            out += data
        return bytes(out)

    def describe(self):
        langs = self.languages()
        return "Translation " + ", ".join(f"{l}={t!r}" for l, t in zip(langs, self.texts))


# ---------------------------------------------------------------------------
# type 8：Slot —— C 级（O62 样本中无实例）
# ---------------------------------------------------------------------------
class Slot(Payload):
    TYPE = T_SLOT
    EDITABLE = ("items", "positions", "movable")

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 4:
            raise SemanticError(f"Slot 载荷太短：{len(raw)}B")
        self.movable = raw[2] == 0x01
        self.items = []
        self.positions = []
        if self.movable:
            count = _u16(raw, 0)
            pos_count = raw[3]
            off = 4
            for _ in range(count):
                self.items.append(_read_ref(raw, off))
                off += 4
            for _ in range(pos_count):
                code = _u32(raw, off)
                self.positions.append((code & 0x3FF, (code >> 10) & 0x3FF))
                off += 4
            if off != len(raw):
                raise SemanticError(f"Slot 可移动分支尾部多 {len(raw) - off}B")
            self._extra = b""
        else:
            count = _u32(raw, 0)
            if 4 + 4 * count != len(raw):
                raise SemanticError(f"Slot 长度 {len(raw)}B != 4+4*{count}")
            for i in range(count):
                self.items.append(_read_ref(raw, 4 + 4 * i))
            self._extra = b""

    def set_field(self, name, value):
        if name == "movable":
            self.movable = bool(value)
        elif name == "items":
            items = []
            for v in value:
                r = _ref_value(v)
                if r[1] != T_WIDGET:
                    raise SemanticError("Slot/Item 只能引用 Widget（type=9）")
                items.append(r)
            self.items = items
        elif name == "positions":
            self.positions = [(int(x) & 0x3FF, int(y) & 0x3FF) for x, y in value]
        else:
            super().set_field(name, value)

    def to_bytes(self):
        if self.movable:
            out = bytearray(4)
            struct.pack_into("<H", out, 0, len(self.items))
            out[2] = 0x01
            out[3] = len(self.positions) & 0xFF
            for index, type_code in self.items:
                tmp = bytearray(4)
                _pack_ref(tmp, 0, index, type_code)
                out += tmp
            for x, y in self.positions:
                out += struct.pack("<I", (int(x) & 0x3FF) | ((int(y) & 0x3FF) << 10))
            return bytes(out)
        out = bytearray(4)
        struct.pack_into("<I", out, 0, len(self.items))
        for index, type_code in self.items:
            tmp = bytearray(4)
            _pack_ref(tmp, 0, index, type_code)
            out += tmp
        return bytes(out)

    def describe(self):
        return (f"Slot movable={self.movable} items={len(self.items)} "
                f"positions={self.positions}")


# ---------------------------------------------------------------------------
# type 7：DataItem*
# ---------------------------------------------------------------------------
class DataItem(Payload):
    """DataItem 公共头：source / parameter / renderRule / supportRecolor + 子类型体。"""

    TYPE = T_DATA_ITEM
    EDITABLE = ("source", "parameter", "render_rule", "support_recolor")

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 8:
            raise SemanticError(f"DataItem 载荷太短：{len(raw)}B")
        self._raw = raw
        # 数据源码是「两位十六进制字节」原样存放（表里写作 0823 → 物理字节 08 23），
        # 不是 u16 小端：读成 u16 LE 会得到 0x2308，与码表对不上。
        self.source = (raw[0] << 8) | raw[1]
        self.b2 = raw[2]
        self.b3 = raw[3]
        self.render_rule = raw[4]
        self.support_recolor = raw[5]
        self.parameter = _u16(raw, 6)
        self.subtype = self.b3 & 0xF0

    # -- 公共字段 ---------------------------------------------------------
    def set_field(self, name, value):
        if name == "source":
            self.source = source_code(value)
        elif name == "parameter":
            self.parameter = _u16_checked(value, "parameter")
        elif name == "render_rule":
            if isinstance(value, bool):
                raise SemanticError("render_rule 不是布尔值")
            if isinstance(value, str):
                if value not in RENDER_RULES:
                    raise SemanticError(f'未知 render_rule "{value}"；可用：'
                                        f'{", ".join(RENDER_RULES)}')
                self.render_rule = RENDER_RULES[value]
            else:
                self.render_rule = int(value) & 0xFF
        elif name == "support_recolor":
            self.support_recolor = 1 if value else 0
        else:
            self._set_sub_field(name, value)

    def _set_sub_field(self, name, value):
        super().set_field(name, value)

    # -- 共用头 -----------------------------------------------------------
    def _head(self, b2, b3):
        buf = bytearray(8)
        buf[0] = (self.source >> 8) & 0xFF
        buf[1] = self.source & 0xFF
        buf[2] = b2 & 0xFF
        buf[3] = b3 & 0xFF
        buf[4] = self.render_rule & 0xFF
        buf[5] = self.support_recolor & 0xFF
        struct.pack_into("<H", buf, 6, self.parameter & 0xFFFF)
        return buf

    @property
    def subtype_name(self):
        return SUBTYPE_NAMES.get(self.subtype, f"Unknown0x{self.subtype:02X}")

    def describe(self):
        name = source_name(self.source) or f"0x{self.source:04X}"
        rule = RENDER_RULE_NAMES.get(self.render_rule, str(self.render_rule))
        return (f"{self.subtype_name} source={name}(0x{self.source:04X}) "
                f"param={self.parameter} renderRule={rule} recolor={self.support_recolor}")


class DataItemImageNumber(DataItem):
    EDITABLE = DataItem.EDITABLE + (
        "total_digits", "decimal_digits", "align", "leading_zero", "trailing_zero",
        "ref", "decimal_offset_x", "space", "rotation", "unit_icon")

    def __init__(self, raw):
        super().__init__(raw)
        raw = self._raw
        if len(raw) < 20:
            raise SemanticError(f"ImageNumber 载荷太短：{len(raw)}B（应为 20B）")
        self.decimal_digits = raw[2] >> 4
        self.total_digits = raw[2] & 0x0F
        self.align = raw[3] & 0x03
        self.leading_zero = bool(raw[3] & 0x04)
        self.trailing_zero = bool(raw[3] & 0x08)
        self.ref_index, self.ref_type = _read_ref(raw, 8)
        self.decimal_offset_x = raw[12]
        self.space = raw[13]
        self.rotation = _i16(raw, 14)
        self.unit_index, self.unit_type = _read_ref(raw, 16)
        self._pad = raw[20:]

    def _set_sub_field(self, name, value):
        if name in ("total_digits", "decimal_digits"):
            iv = int(value)
            if not (0 <= iv <= 0x0F):
                raise SemanticError(f"{name} 必须是 0..15：{value}")
            setattr(self, name, iv)
        elif name == "align":
            if isinstance(value, str):
                if value not in ALIGN_CODES:
                    raise SemanticError(f'未知 align "{value}"；可用：{", ".join(ALIGN_CODES)}')
                self.align = ALIGN_CODES[value]
            else:
                self.align = int(value) & 0x03
        elif name in ("leading_zero", "trailing_zero"):
            setattr(self, name, bool(value))
        elif name == "ref":
            self.ref_index, self.ref_type = _ref_value(value)
        elif name in ("decimal_offset_x", "space"):
            setattr(self, name, int(value) & 0xFF)
        elif name == "rotation":
            self.rotation = _i16_checked(int(round(float(value) * 10)), "rotation×10")
        elif name == "unit_icon":
            if value is None or value == 0:
                self.unit_index, self.unit_type = 0, 0
            else:
                self.unit_index, self.unit_type = _ref_value(value)
        else:
            super()._set_sub_field(name, value)

    def to_bytes(self):
        b3 = (SUB_IMAGE_NUMBER | self.align | (0x04 if self.leading_zero else 0)
              | (0x08 if self.trailing_zero else 0))
        buf = self._head((self.decimal_digits << 4) | self.total_digits, b3)
        buf += bytearray(12)
        _pack_ref(buf, 8, self.ref_index, self.ref_type)
        buf[12] = self.decimal_offset_x & 0xFF
        buf[13] = self.space & 0xFF
        struct.pack_into("<h", buf, 14, self.rotation)
        _pack_ref(buf, 16, self.unit_index, self.unit_type)
        return bytes(buf) + self._pad

    @property
    def ref(self):
        return _key(self.ref_index, self.ref_type)

    def describe(self):
        align = ALIGN_NAMES.get(self.align, self.align)
        return (super().describe()
                + f" digits={self.total_digits}(dec {self.decimal_digits}) align={align}"
                  f" leadZero={self.leading_zero} trailZero={self.trailing_zero}"
                  f" ref=0x{self.ref:08X} rot={self.rotation / 10:g}°")


class DataItemImageValues(DataItem):
    EDITABLE = DataItem.EDITABLE + ("ref", "values", "value_flags")

    def __init__(self, raw):
        super().__init__(raw)
        raw = self._raw
        if len(raw) < 16:
            raise SemanticError(f"ImageValues 载荷太短：{len(raw)}B（应为 16+4*n）")
        self.ref_index, self.ref_type = _read_ref(raw, 8)
        self.value_flags = _u16(raw, 12)
        tail = len(raw) - 16
        if tail % 4:
            raise SemanticError(f"ImageValues 值表长度 {tail}B 不是 4 的倍数")
        self.values = [_i16(raw, 16 + 4 * i) for i in range(tail // 4)]
        self._value_reserved = [raw[18 + 4 * i:20 + 4 * i] for i in range(tail // 4)]

    def _set_sub_field(self, name, value):
        if name == "ref":
            self.ref_index, self.ref_type = _ref_value(value)
        elif name == "values":
            if not isinstance(value, list):
                raise SemanticError("values 必须是整数数组（区间起始值）")
            self.values = [_i16_checked(v, "values[]") for v in value]
            self._value_reserved = [b"\x00\x00"] * len(self.values)
            if len(self.values):
                self.value_flags = 0x0200
            else:
                self.value_flags = 0
        elif name == "value_flags":
            self.value_flags = _u16_checked(value, "value_flags")
        else:
            super()._set_sub_field(name, value)

    def to_bytes(self):
        buf = self._head(self.b2, SUB_IMAGE_VALUES)
        buf += bytearray(8)
        _pack_ref(buf, 8, self.ref_index, self.ref_type)
        struct.pack_into("<H", buf, 12, self.value_flags)
        for i, v in enumerate(self.values):
            buf += struct.pack("<h", v) + bytes(self._value_reserved[i])
        return bytes(buf)

    @property
    def ref(self):
        return _key(self.ref_index, self.ref_type)

    def describe(self):
        return super().describe() + f" ref=0x{self.ref:08X} values={self.values}"


class DataItemPointer(DataItem):
    """C 级：O62 三个样本里没有 Pointer（+0x03 无 0x30 标签），按参考实现布局实现。"""

    EDITABLE = DataItem.EDITABLE + (
        "ref", "value_start", "value_range", "pivot_x", "pivot_y",
        "angle_start", "angle_range")

    def __init__(self, raw):
        super().__init__(raw)
        raw = self._raw
        if len(raw) < 28:
            raise SemanticError(f"Pointer 载荷太短：{len(raw)}B（应为 32B）")
        self.ref_index, self.ref_type = _read_ref(raw, 8)
        self.value_start = _i32(raw, 12)
        self.value_range = _i32(raw, 16)
        self.pivot_x = _i16(raw, 20)
        self.pivot_y = _i16(raw, 22)
        self.angle_start = _i16(raw, 24)
        self.angle_range = _i16(raw, 26)
        self._pad = raw[28:]

    def _set_sub_field(self, name, value):
        if name == "ref":
            self.ref_index, self.ref_type = _ref_value(value)
        elif name in ("value_start", "value_range"):
            setattr(self, name, int(round(float(value) * 256)))
        elif name in ("pivot_x", "pivot_y"):
            setattr(self, name, _i16_checked(value, name))
        elif name in ("angle_start", "angle_range"):
            setattr(self, name, _i16_checked(int(round(float(value) * 10)), name + "×10"))
        else:
            super()._set_sub_field(name, value)

    def to_bytes(self):
        buf = self._head(self.b2, SUB_POINTER)
        buf += bytearray(24)
        _pack_ref(buf, 8, self.ref_index, self.ref_type)
        struct.pack_into("<ii", buf, 12, self.value_start, self.value_range)
        struct.pack_into("<hhhh", buf, 20, self.pivot_x, self.pivot_y,
                         self.angle_start, self.angle_range)
        return bytes(buf) + self._pad

    @property
    def ref(self):
        return _key(self.ref_index, self.ref_type)

    def describe(self):
        return (super().describe()
                + f" ref=0x{self.ref:08X} range=[{self.value_start / 256:g},"
                  f"+{self.value_range / 256:g}] pivot=({self.pivot_x},{self.pivot_y})"
                  f" angle={self.angle_start / 10:g}°+{self.angle_range / 10:g}°")


class _ProgressBase(DataItem):
    """系统进度条的公共字段（弧 / 线两种）。"""

    EDITABLE = DataItem.EDITABLE + (
        "ref", "bg", "flags", "value_start", "value_range", "bar_width",
        "indicator", "ending_style")

    def _parse_progress_common(self, raw):
        self.ref_index, self.ref_type = _read_ref(raw, 8)
        self.bg_index, self.bg_type = _read_ref(raw, 12)
        self.flags = _u32(raw, 16)
        self.value_start = _i32(raw, 20)
        self.value_range = _i32(raw, 24)
        self.bar_width = _u16(raw, 38)
        self.indicator_index, self.indicator_type = ((0, 0) if len(raw) < 44
                                                    else _read_ref(raw, 40))

    def _progress_common_bytes(self, buf):
        _pack_ref(buf, 8, self.ref_index, self.ref_type)
        _pack_ref(buf, 12, self.bg_index, self.bg_type)
        struct.pack_into("<I", buf, 16, self.flags & 0xFFFFFFFF)
        struct.pack_into("<ii", buf, 20, self.value_start, self.value_range)

    def _set_progress_common(self, name, value):
        if name == "ref":
            self.ref_index, self.ref_type = _ref_value(value)
        elif name == "bg":
            self.bg_index, self.bg_type = (0, 0) if (value in (None, 0, "0")) else _ref_value(value)
        elif name == "flags":
            self.flags = int(value) & 0xFFFFFFFF
        elif name == "ending_style":
            if value not in ("normal", "round"):
                raise SemanticError('ending_style 只能是 "normal" 或 "round"')
            self.flags = (self.flags & ~1) | (1 if value == "round" else 0)
        elif name in ("value_start", "value_range"):
            setattr(self, name, int(round(float(value) * 256)))
        elif name == "bar_width":
            self.bar_width = _u16_checked(value, "bar_width")
        elif name == "indicator":
            self.indicator_index, self.indicator_type = ((0, 0) if value in (None, 0, "0")
                                                         else _ref_value(value))
            if self.indicator_index or self.indicator_type:
                self.flags |= 2
            else:
                self.flags &= ~2
        else:
            return False
        return True

    @property
    def ref(self):
        return _key(self.ref_index, self.ref_type)

    @property
    def indicator(self):
        return _key(self.indicator_index, self.indicator_type)


class DataItemLineProgress(_ProgressBase):
    EDITABLE = _ProgressBase.EDITABLE + (
        "start_x", "start_y", "end_x", "end_y", "offset_x", "offset_y")

    def __init__(self, raw):
        super().__init__(raw)
        raw = self._raw
        if len(raw) < 40:
            raise SemanticError(f"LineProgress 载荷太短：{len(raw)}B（应为 40B/52B）")
        self._parse_progress_common(raw)
        self.start_x = _i16(raw, 28)
        self.start_y = _i16(raw, 30)
        self.end_x = _i16(raw, 32)
        self.end_y = _i16(raw, 34)
        self._mid_pad = raw[36:38]
        self._raw_len = len(raw)
        self.offset_x = _i16(raw, 44) if len(raw) >= 46 else 0
        self.offset_y = _i16(raw, 46) if len(raw) >= 48 else 0
        self._pad = raw[48:] if len(raw) >= 48 else b""

    def _set_sub_field(self, name, value):
        if self._set_progress_common(name, value):
            return
        if name in ("start_x", "start_y", "end_x", "end_y", "offset_x", "offset_y"):
            setattr(self, name, _i16_checked(value, name))
        else:
            super()._set_sub_field(name, value)

    def to_bytes(self):
        # 40B = 无指示器；52B = 带指示器（参考实现：hasIndicator 时 +12B）
        has_indicator = bool(self.indicator_index or self.indicator_type)
        size = max(self._raw_len, 52 if has_indicator else 40)
        buf = bytearray(size)
        buf[0:8] = self._head(self.b2, SUB_LINE_PROGRESS)
        self._progress_common_bytes(buf)
        struct.pack_into("<hhhh", buf, 28, self.start_x, self.start_y, self.end_x, self.end_y)
        buf[36:38] = self._mid_pad
        struct.pack_into("<H", buf, 38, self.bar_width)
        if size >= 44:
            _pack_ref(buf, 40, self.indicator_index, self.indicator_type)
        if size >= 48:
            struct.pack_into("<hh", buf, 44, self.offset_x, self.offset_y)
        if len(self._pad):
            buf[size - len(self._pad):] = self._pad
        return bytes(buf)

    def describe(self):
        return (super().describe() + f" ref=0x{self.ref:08X}"
                f" range=[{self.value_start / 256:g},+{self.value_range / 256:g}]"
                f" line=({self.start_x},{self.start_y})->({self.end_x},{self.end_y})"
                f" width={self.bar_width}")


class DataItemArcProgress(_ProgressBase):
    """C 级：O62 样本里没有弧进度条，按参考实现布局实现。"""

    EDITABLE = _ProgressBase.EDITABLE + (
        "pivot_x", "pivot_y", "angle_start", "angle_range", "bar_radius", "indicator_radius")

    def __init__(self, raw):
        super().__init__(raw)
        raw = self._raw
        if len(raw) < 40:
            raise SemanticError(f"ArcProgress 载荷太短：{len(raw)}B（应为 40B/52B）")
        self._parse_progress_common(raw)
        self.pivot_x = _i16(raw, 28)
        self.pivot_y = _i16(raw, 30)
        self.angle_start = _i16(raw, 32)
        self.angle_range = _i16(raw, 34)
        self.bar_radius = _u16(raw, 36)
        self._raw_len = len(raw)
        self.indicator_radius = _i16(raw, 44) if len(raw) >= 46 else 0
        self._pad = raw[46:] if len(raw) >= 46 else b""

    def _set_sub_field(self, name, value):
        if self._set_progress_common(name, value):
            return
        if name in ("pivot_x", "pivot_y", "indicator_radius"):
            setattr(self, name, _i16_checked(value, name))
        elif name in ("angle_start", "angle_range"):
            setattr(self, name, _i16_checked(int(round(float(value) * 10)), name + "×10"))
        elif name == "bar_radius":
            self.bar_radius = _u16_checked(value, "bar_radius")
        else:
            super()._set_sub_field(name, value)

    def to_bytes(self):
        has_indicator = bool(self.indicator_index or self.indicator_type)
        size = max(self._raw_len, 52 if has_indicator else 40)
        buf = bytearray(size)
        buf[0:8] = self._head(self.b2, SUB_ARC_PROGRESS)
        self._progress_common_bytes(buf)
        struct.pack_into("<hhhh", buf, 28, self.pivot_x, self.pivot_y,
                         self.angle_start, self.angle_range)
        struct.pack_into("<H", buf, 36, self.bar_radius)
        struct.pack_into("<H", buf, 38, self.bar_width)
        if size >= 44:
            _pack_ref(buf, 40, self.indicator_index, self.indicator_type)
        if size >= 46:
            struct.pack_into("<h", buf, 44, self.indicator_radius)
        if len(self._pad):
            buf[size - len(self._pad):] = self._pad
        return bytes(buf)

    def describe(self):
        return (super().describe() + f" ref=0x{self.ref:08X}"
                f" angle={self.angle_start / 10:g}°+{self.angle_range / 10:g}°"
                f" r={self.bar_radius} width={self.bar_width}")


class DataItemText(DataItem):
    """C 级：O62 样本里没有文字项（文字在手表上同样是位图），按参考实现布局实现。

    ⚠ 字段含义（颜色/字号/字重/对齐/弧形）来自参考实现，**未经真机验证**；
    参考实现文档 §8.2 与其自身代码也不完全一致（见 docs/format-notes.md §3.6）。
    """

    EDITABLE = DataItem.EDITABLE + (
        "color", "opacity", "font_size", "font_id", "font_weight", "letter_space",
        "align", "long_mode", "arc", "line_space", "w", "h", "rotation",
        "radius", "vertical_align", "start_angle", "span", "string", "sources")

    def __init__(self, raw):
        super().__init__(raw)
        raw = self._raw
        if len(raw) < 48:
            raise SemanticError(f"Text 载荷太短：{len(raw)}B（应为 48B 头 + 字符串）")
        self.color = (raw[8], raw[9], raw[10])        # 物理字节 B G R
        self.opacity = raw[11]
        self.font_size = raw[12]
        bits = _u16(raw, 13)
        self.font_id = bits & 0x3F
        self.font_weight = (bits >> 6) & 0x0F
        self.letter_space = (bits >> 10) & 0x3F
        self._pad15 = raw[15]
        flags = raw[16]
        self.align = flags & 0x07
        self.long_mode = (flags >> 3) & 0x07
        self.arc = bool(flags & 0x40)
        self._pad17 = raw[17:20]
        if self.arc:
            self.radius = raw[20]
            self.vertical_align = raw[21]
            self._pad22 = raw[22:24]
            self.start_angle = _i16(raw, 24)
            self.span = _i16(raw, 26)
            self.line_space = self.w = self.h = self.rotation = 0
        else:
            area = _u32(raw, 20)
            self.line_space = area & 0xFF
            self.w = (area >> 8) & 0x3FF
            self.h = (area >> 18) & 0x3FF
            self.rotation = _i16(raw, 24)
            self.radius = self.vertical_align = self.start_angle = self.span = 0
            self._pad22 = b""
        self._pad28 = raw[28:44]
        fmt_len = raw[44] | (raw[45] << 8)
        src_count = (raw[46] | (raw[47] << 8)) >> 8
        have = len(raw) - 48
        if fmt_len + 2 * src_count != have:
            raise SemanticError(
                f"Text 长度不符：头声明 {fmt_len}B 格式串 + {src_count} 个数据源，"
                f"实际尾部 {have}B")
        self.string = raw[48:48 + fmt_len].decode("utf-8", "replace")
        self.sources = [_u16(raw, 48 + fmt_len + 2 * i) for i in range(src_count)]

    def _set_sub_field(self, name, value):
        if name == "color":
            text = str(value).strip()
            if text.startswith("#"):
                text = text[1:]
            if len(text) != 6:
                raise SemanticError('color 必须是 "#RRGGBB"')
            try:
                r, g, b = int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16)
            except ValueError:
                raise SemanticError('color 必须是 "#RRGGBB"')
            self.color = (b, g, r)
        elif name == "opacity":
            iv = int(value)
            if not (0 <= iv <= 100):
                raise SemanticError(f"opacity 必须是 0..100：{value}")
            self.opacity = min(64, iv * 64 // 100)
        elif name == "font_size":
            self.font_size = int(value) & 0xFF
        elif name == "font_id":
            if isinstance(value, str):
                if value not in FONT_IDS:
                    raise SemanticError(f"未知 font_id；可用：{', '.join(FONT_IDS)}")
                self.font_id = FONT_IDS[value]
            else:
                self.font_id = int(value) & 0x3F
        elif name == "font_weight":
            if isinstance(value, str):
                if value not in FONT_WEIGHTS:
                    raise SemanticError(f"未知 font_weight；可用：{', '.join(FONT_WEIGHTS)}")
                self.font_weight = FONT_WEIGHTS[value]
            else:
                self.font_weight = int(value) & 0x0F
        elif name == "letter_space":
            self.letter_space = int(value) & 0x3F
        elif name == "align":
            if isinstance(value, str):
                if value not in TEXT_ALIGN_CODES:
                    raise SemanticError(f"未知 align；可用：{', '.join(TEXT_ALIGN_CODES)}")
                self.align = TEXT_ALIGN_CODES[value]
            else:
                self.align = int(value) & 0x07
        elif name == "long_mode":
            if isinstance(value, str):
                if value not in LONG_MODES:
                    raise SemanticError(f"未知 long_mode；可用：{', '.join(LONG_MODES)}")
                self.long_mode = LONG_MODES[value]
            else:
                self.long_mode = int(value) & 0x07
        elif name == "arc":
            self.arc = bool(value)
        elif name in ("line_space", "w", "h"):
            iv = int(value)
            if not (0 <= iv <= 0x3FF):
                raise SemanticError(f"{name} 必须是 0..1023：{value}")
            setattr(self, name, iv)
        elif name == "rotation":
            self.rotation = _i16_checked(int(round(float(value) * 10)), "rotation×10")
        elif name == "radius":
            self.radius = int(value) & 0xFF
        elif name == "vertical_align":
            if isinstance(value, str):
                if value not in VERTICAL_ALIGN:
                    raise SemanticError(f"未知 vertical_align；可用：{', '.join(VERTICAL_ALIGN)}")
                self.vertical_align = VERTICAL_ALIGN[value]
            else:
                self.vertical_align = int(value) & 0xFF
        elif name in ("start_angle", "span"):
            setattr(self, name, _i16_checked(int(round(float(value) * 10)), name + "×10"))
        elif name == "string":
            self.string = str(value)
        elif name == "sources":
            if not isinstance(value, list):
                raise SemanticError("sources 必须是数组")
            self.sources = [source_code(v) for v in value]
        else:
            super()._set_sub_field(name, value)

    def to_bytes(self):
        fmt = self.string.encode("utf-8")
        # Text 的子类型标签是 0x00（不置标签），对齐/折行在 +0x10，所以 +0x02/+0x03 原值保留
        buf = self._head(self.b2, self.b3)
        buf += bytearray(40)
        buf[8], buf[9], buf[10] = self.color
        buf[11] = self.opacity & 0xFF
        buf[12] = self.font_size & 0xFF
        struct.pack_into("<H", buf, 13,
                         (self.font_id & 0x3F) | ((self.font_weight & 0x0F) << 6)
                         | ((self.letter_space & 0x3F) << 10))
        buf[15] = self._pad15
        buf[16] = ((self.align & 0x07) | ((self.long_mode & 0x07) << 3)
                   | (0x40 if self.arc else 0))
        buf[17:20] = self._pad17
        if self.arc:
            buf[20] = self.radius & 0xFF
            buf[21] = self.vertical_align & 0xFF
            buf[22:24] = self._pad22
            struct.pack_into("<h", buf, 24, self.start_angle)
            struct.pack_into("<h", buf, 26, self.span)
        else:
            struct.pack_into("<I", buf, 20,
                             (self.line_space & 0xFF) | ((self.w & 0x3FF) << 8)
                             | ((self.h & 0x3FF) << 18))
            struct.pack_into("<h", buf, 24, self.rotation)
        buf[28:44] = self._pad28
        struct.pack_into("<I", buf, 44, len(fmt) | (len(self.sources) << 8))
        buf += fmt
        for code in self.sources:
            buf += bytes(((code >> 8) & 0xFF, code & 0xFF))
        return bytes(buf)

    def describe(self):
        rgb = "#%02X%02X%02X" % (self.color[2], self.color[1], self.color[0])
        extra = (f' string={self.string!r} sources={self.sources}'
                 f' font={self.font_id}/{self.font_weight}/{self.font_size}px color={rgb}')
        return super().describe() + extra


# ---------------------------------------------------------------------------
# type 9：Widget —— A 级（名字 / 跳转码 / 子项 / 尺寸 / flex），C 级（editBox/args/preview）
# ---------------------------------------------------------------------------
#: flags 的位：bit0 有 jumpApp、bit2 有 editBox、bit13 有 args、bit14 有 flex
W_HAS_JUMP = 0x0001
W_HAS_EDIT_BOX = 0x0004
W_HAS_ARGS = 0x2000
W_HAS_FLEX = 0x4000
W_APP_MASK = 0x1FFA


class Widget(Payload):
    TYPE = T_WIDGET
    EDITABLE = ("name", "name_ref", "preview", "jump_app", "app_code", "flags_extra",
                "items", "w", "h", "flex", "edit_box", "args")

    def __init__(self, raw):
        raw = bytes(raw)
        if len(raw) < 44:
            raise SemanticError(f"Widget 载荷太短：{len(raw)}B（应为 44B + 子项）")
        self._raw = raw
        if raw[0:4] == b"\xff\xff\xff\xff":
            self.name = None
            self.name_index, self.name_type = _read_ref(raw, 4)
        else:
            self.name = raw[0:36].split(b"\x00", 1)[0].decode("utf-8", "replace")
            self.name_index, self.name_type = (0, 0)
        self.preview_index, self.preview_type = _read_ref(raw, 36)
        self.count = _u16(raw, 40)
        self.flags = _u16(raw, 42)
        self.items = []
        off = 44
        for _ in range(self.count):
            x = _i16(raw, off)
            y = _i16(raw, off + 2)
            index, type_code = _read_ref(raw, off + 4)
            self.items.append([x, y, index, type_code])
            off += 8
        self.edit_box_index, self.edit_box_type = (0, 0)
        if self.flags & W_HAS_EDIT_BOX:
            self.edit_box_index, self.edit_box_type = _read_ref(raw, off)
            off += 4
        self.h = _u16(raw, off)
        self.w = _u16(raw, off + 2)
        off += 4
        self.flex = None
        if self.flags & W_HAS_FLEX:
            self.flex = _u32(raw, off)
            off += 4
        self.args_index, self.args_type = (0, 0)
        if self.flags & W_HAS_ARGS:
            self.args_index, self.args_type = _read_ref(raw, off)
            off += 4
        self._pad = raw[off:]

    # -- 字段 -------------------------------------------------------------
    def set_field(self, name, value):
        if name == "name":
            self.name = str(value)
            self.name_index, self.name_type = (0, 0)
        elif name == "name_ref":
            self.name = None
            self.name_index, self.name_type = _ref_value(value)
        elif name == "preview":
            self.preview_index, self.preview_type = ((0, 0) if value in (None, 0, "0")
                                                     else _ref_value(value))
        elif name == "jump_app":
            if value in (None, "", "none"):
                self.flags &= ~W_HAS_JUMP
            else:
                self.app_code = jump_code(value)
        elif name == "app_code":
            self.app_code = jump_code(value)
        elif name == "flags_extra":
            self.flags = int(value) & 0xFFFF
        elif name == "items":
            if not isinstance(value, list):
                raise SemanticError("items 必须是 [{x,y,ref}] 数组")
            items = []
            for i, item in enumerate(value):
                if not isinstance(item, dict):
                    raise SemanticError(f"items[{i}] 必须是对象")
                unknown = set(item) - {"x", "y", "ref"}
                if unknown:
                    raise SemanticError(f"items[{i}] 未知字段：{', '.join(sorted(unknown))}")
                ref_index, ref_type = _ref_value(item.get("ref"))
                items.append([_i16_checked(item.get("x", 0), "items[].x"),
                              _i16_checked(item.get("y", 0), "items[].y"),
                              ref_index, ref_type])
            self.items = items
        elif name in ("w", "h"):
            setattr(self, name, _u16_checked(value, name))
        elif name == "flex":
            self.flex = _flex_bits(value)
        elif name == "edit_box":
            self.edit_box_index, self.edit_box_type = ((0, 0) if value in (None, 0, "0")
                                                       else _ref_value(value))
        elif name == "args":
            self.args_index, self.args_type = ((0, 0) if value in (None, 0, "0")
                                                else _ref_value(value))
        else:
            super().set_field(name, value)

    # -- 派生属性 ---------------------------------------------------------
    @property
    def app_code(self):
        return self.flags & W_APP_MASK

    @app_code.setter
    def app_code(self, value):
        code = jump_code(value)
        self.flags = (self.flags & ~W_APP_MASK) | (code & W_APP_MASK)

    @property
    def jump_app(self):
        return jump_name(self.flags) if self.flags & W_HAS_JUMP else None

    @property
    def preview(self):
        return _key(self.preview_index, self.preview_type)

    @property
    def items_list(self):
        return [{"x": x, "y": y,
                 "ref": {"index": index, "type": type_code},
                 "key": "0x%08X" % _key(index, type_code)}
                for x, y, index, type_code in self.items]

    def to_bytes(self):
        flags = self.flags & 0xFFFF
        total = 44 + 8 * len(self.items)
        total += 4 if flags & W_HAS_EDIT_BOX else 0
        total += 4                                     # h,w
        total += 4 if flags & W_HAS_FLEX else 0
        total += 4 if flags & W_HAS_ARGS else 0
        buf = bytearray(total)
        if self.name is None:
            buf[0:4] = b"\xff\xff\xff\xff"
            _pack_ref(buf, 4, self.name_index, self.name_type)
        else:
            data = self.name.encode("utf-8")
            if len(data) > 36:
                raise SemanticError(f"widgetName 超过 36 字节：{self.name!r}")
            buf[0:len(data)] = data
        _pack_ref(buf, 36, self.preview_index, self.preview_type)
        struct.pack_into("<H", buf, 40, len(self.items))
        struct.pack_into("<H", buf, 42, flags)
        off = 44
        for x, y, index, type_code in self.items:
            struct.pack_into("<hh", buf, off, x, y)
            _pack_ref(buf, off + 4, index, type_code)
            off += 8
        if flags & W_HAS_EDIT_BOX:
            _pack_ref(buf, off, self.edit_box_index, self.edit_box_type)
            off += 4
        struct.pack_into("<HH", buf, off, self.h, self.w)
        off += 4
        if flags & W_HAS_FLEX:
            if self.flex is None:
                raise SemanticError("flags 声明了 flex 但没有 flex 值")
            struct.pack_into("<I", buf, off, self.flex & 0xFFFFFFFF)
            off += 4
        if flags & W_HAS_ARGS:
            _pack_ref(buf, off, self.args_index, self.args_type)
            off += 4
        return bytes(buf) + self._pad

    def describe(self):
        jump = self.jump_app or ("跳转码 0x%04X" % self.app_code if self.flags & W_HAS_JUMP
                                 else "无跳转")
        flex = "" if self.flex is None else f" flex=0x{self.flex:08X}"
        return (f"Widget {self.name!r} {self.w}x{self.h} 子项={len(self.items)} "
                f"{jump}{flex}")


_FLEX = {
    "direction": {None: None, "row": 0, "column": 1},
    "justify_content": {"flex-start": 0, "center": 0x04, "flex-end": 0x08},
    "align_content": {"flex-start": 0, "center": 0x20, "flex-end": 0x40},
    "align_items": {"flex-start": 0, "center": 0x100, "flex-end": 0x200},
}


def _flex_bits(value):
    """flex 字段解码/编码（位域见 docs/format-notes.md §2.13）。

    接受 u32 整数，或 {"direction","justify_content","align_content","align_items","gap"}。
    """
    if value is None:
        return None
    if isinstance(value, int) and not isinstance(value, bool):
        return int(value) & 0xFFFFFFFF
    if not isinstance(value, dict):
        raise SemanticError('flex 必须是整数或 {"direction","gap",...} 对象')
    direction = value.get("direction", "row")
    if direction not in (None, "row", "column"):
        raise SemanticError('flex.direction 只能是 "row" 或 "column"')
    bits = 1 if direction == "column" else 0
    for key, codes in (("justify_content", _FLEX["justify_content"]),
                       ("align_content", _FLEX["align_content"]),
                       ("align_items", _FLEX["align_items"])):
        sub = value.get(key, "flex-start")
        if sub not in codes:
            raise SemanticError(f"flex.{key} 只能是 {', '.join(k for k in codes)}")
        bits |= codes[sub]
    gap = int(value.get("gap", 0))
    if not (-511 <= gap <= 511):
        raise SemanticError(f"flex.gap 必须在 -511..511：{gap}")
    bits |= (abs(gap) & 0x1FF) << 11
    if gap < 0:
        bits |= 0x100000
    return bits & 0xFFFFFFFF


def decode_flex(bits):
    """flex u32 -> 字段 dict（解码用；编码见 _flex_bits）。"""
    return {
        "direction": "column" if bits & 0x01 else "row",
        "justify_content": {0x08: "flex-end", 0x04: "center"}.get(bits & 0x0C, "flex-start"),
        "align_content": {0x40: "flex-end", 0x20: "center"}.get(bits & 0x60, "flex-start"),
        "align_items": {0x200: "flex-end", 0x100: "center"}.get(bits & 0x300, "flex-start"),
        "gap": -(((bits >> 11) & 0x1FF)) if bits & 0x100000 else ((bits >> 11) & 0x1FF),
    }


# ---------------------------------------------------------------------------
# 工厂
# ---------------------------------------------------------------------------
_SUBTYPE_CLASSES = {
    SUB_TEXT: DataItemText,
    SUB_IMAGE_NUMBER: DataItemImageNumber,
    SUB_IMAGE_VALUES: DataItemImageValues,
    SUB_POINTER: DataItemPointer,
    SUB_ARC_PROGRESS: DataItemArcProgress,
    SUB_LINE_PROGRESS: DataItemLineProgress,
}


def parse_payload(type_code, raw):
    """按记录 type 解析载荷；类型/长度不匹配抛 SemanticError。

    未建模的类型或未知子类型返回 RawBlob（原样透传，保证往返无损）。
    """
    raw = bytes(raw)
    try:
        if type_code == T_LAYOUT:
            return Layout(raw)
        if type_code == T_IMAGE:
            return ImageBlock(raw)
        if type_code == T_IMAGE_ARRAY:
            return ImageArray(raw)
        if type_code == T_SPRITE:
            return Sprite(raw)
        if type_code == T_FILE:
            return FilePayload(raw)
        if type_code == T_TRANSLATION:
            return Translation(raw)
        if type_code == T_DATA_ITEM:
            if len(raw) < 4:
                raise SemanticError(f"DataItem 载荷太短：{len(raw)}B")
            subtype = raw[3] & 0xF0
            cls = _SUBTYPE_CLASSES.get(subtype)
            if cls is None:
                return RawBlob(raw)
            return cls(raw)
        if type_code == T_SLOT:
            return Slot(raw)
        if type_code == T_WIDGET:
            return Widget(raw)
    except SemanticError:
        raise
    except (IndexError, struct.error) as e:
        raise SemanticError(f"载荷解析越界（type={type_code}）：{e}")
    return RawBlob(raw)


# container.py 的旧常量名与这里的语义名对应（值不变，只是叫法纠正）
CONTAINER_ALIASES = {
    "Element": "Layout", "Widget(7)": "DataItem", "WidgetAdd(9)": "Widget",
}
