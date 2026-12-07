# SPDX-License-Identifier: GPL-3.0-or-later
"""打包器（writer）：把读模型重排回 resource.bin 的字节流。

分配顺序（docs/m1-interface.md §1.4，对 samples/O62/sample{1,2,3}.bin 长度全部吻合）：

    1  文件头 168B
    2  各 face 面块 160B（88B 结构头 + 72B 名字块）
    3  面记录表：face0 的段 0..9，再 face1 的段 0..9；
       段 offset = 分配游标，游标 += 16*count（空段 offset 也要写「游标值」，§1.3）
    4  元素 blob（type=0）：face0 的全部记录，再 face1 的（记录表顺序）
    5  预览图块（一个完整单图块，face*.preview_off 指向它）
    6  单图块（type=2）全局按 key 升序
    7  图集块（type=3）全局按 key 升序
    8  控件 blob（type=7）全局按 key 升序
    9  追加控件 blob（type=9）全局按 key 升序

    （1..9 之外的未知类型同样按「类型号升序、同类型内 key 升序」排在 9 之后。）

记录的 size 字段 = 该块在文件内的字节长度（单图 12+body_len；图集 12+4*count+Σlen；
元素/控件 = blob 实际长度）。文件末尾就是最后一个块的结尾，没有尾部填充。
"""
import struct

from .container import (FACE_BLOCK_LEN, FACE_HEADER_LEN, FACE_NAME_LEN, FACE_TABLE_AT,
                       FILE_HEADER_LEN, RECORD_LEN, TYPE_ELEMENT, TYPE_NAMES)
from .rle import MAGIC_BYTES, rle_v20_encode

__all__ = [
    "Block", "RecordModel", "SectionModel", "FaceModel", "PackageModel",
    "encode_image_block", "encode_array_block", "KIND_BY_TYPE",
]


def _u16(b, o):
    return struct.unpack_from("<H", b, o)[0]


def _u32(b, o):
    return struct.unpack_from("<I", b, o)[0]


#: 记录类型 -> Block.kind
KIND_BY_TYPE = {
    0: "element",
    2: "image",
    3: "imageArray",
    7: "widget",
    9: "widgetAdd",
}


class Block:
    """一个文件内数据块。

    raw 是**完整的块字节**：
      * kind in ("preview","image","imageArray")：含 12B 块头，record.size == len(raw)
      * 元素 / 控件 blob：整段 blob 就是 raw（没有块头，head 为 None）
    """

    __slots__ = ("raw", "kind", "key")

    def __init__(self, raw, kind="image", key=None):
        self.raw = bytes(raw)
        self.kind = kind
        self.key = key

    @classmethod
    def from_raw(cls, raw, kind="image", key=None):
        return cls(raw, kind, key)

    @property
    def size(self):
        return len(self.raw)

    @property
    def type(self):
        return None if self.key is None else (self.key >> 24) & 0xFF

    @property
    def index(self):
        return None if self.key is None else self.key & 0xFFFFFF

    @property
    def head(self):
        """带 12B 头的块头字段；元素/控件 blob 返回 None"""
        if self.kind not in ("preview", "image", "imageArray") or len(self.raw) < 12:
            return None
        return dict(sign=self.raw[0], count=self.raw[1], sign_flag_1=self.raw[2],
                    flag3=self.raw[3], w=_u16(self.raw, 4), h=_u16(self.raw, 6),
                    body_len=_u32(self.raw, 8))

    @property
    def sign(self):
        h = self.head
        return None if h is None else h["sign"]

    @property
    def w(self):
        h = self.head
        return None if h is None else h["w"]

    @property
    def h(self):
        h = self.head
        return None if h is None else h["h"]

    def __repr__(self):
        h = self.head
        extra = f" {h['w']}x{h['h']} sign=0x{h['sign']:02X}" if h else ""
        return f"<Block {self.kind} key={self.key} size={self.size}{extra}>"


class RecordModel:
    """一条 16B 记录对应的模型项"""

    __slots__ = ("key", "block", "zero")

    def __init__(self, key, block, zero=0):
        self.key = int(key)
        self.block = block
        self.zero = int(zero) & 0xFFFFFFFF

    @property
    def type(self):
        return (self.key >> 24) & 0xFF

    @property
    def index(self):
        return self.key & 0xFFFFFF

    @property
    def name(self):
        return TYPE_NAMES.get(self.type, f"Type{self.type}")

    @property
    def size(self):
        return len(self.block.raw)

    def __repr__(self):
        return f"<{self.name}#{self.index} key=0x{self.key:08X} size={self.size}>"


class SectionModel:
    """面里的一个段；count 直接由 records 长度得出"""

    __slots__ = ("name", "records")

    def __init__(self, name, records=None):
        self.name = name
        self.records = list(records or [])

    @property
    def count(self):
        return len(self.records)

    @property
    def is_empty(self):
        return not self.records

    def __repr__(self):
        return f"<SectionModel {self.name} n={self.count}>"


class FaceModel:
    """一个 face 块的模型；preview_off 由 writer 在 to_bytes 时重算"""

    __slots__ = ("flags", "preview_off", "name", "name_raw", "index_field",
                 "sections", "extra_raw")

    def __init__(self, flags=0x80000000, preview_off=0, name="", name_raw=b"",
                 index_field=None, sections=None, extra_raw=b""):
        self.flags = int(flags) & 0xFFFFFFFF
        self.preview_off = int(preview_off)   # 原始字段值；0 表示该 face 没有预览图
        self.name = name
        self.name_raw = bytes(name_raw or b"")
        self.index_field = index_field
        self.sections = list(sections or [])
        self.extra_raw = bytes(extra_raw or b"")   # L>160 变体的额外字节，原样回填

    def section(self, name):
        for s in self.sections:
            if s.name == name:
                return s
        return None

    def records(self):
        for s in self.sections:
            for r in s.records:
                yield r

    def __repr__(self):
        return f"<FaceModel {self.name!r} 段={len(self.sections)}>"


class PackageModel:
    """可重排的包模型；from_package() 无损，to_bytes() 按 §1.4 重新分配"""

    def __init__(self, header_raw=b"", magic=b"\x5a\xa5\x34\x12", aod_flag1=0,
                 face_count=None, aod_flag=0, wf_id="", wf_name="", faces=None,
                 preview=None):
        self.header_raw = bytes(header_raw)
        self.magic = bytes(magic)
        self.aod_flag1 = aod_flag1
        self.face_count = face_count
        self.aod_flag = aod_flag
        self.wf_id = wf_id
        self.wf_name = wf_name
        self.faces = list(faces or [])
        self.preview = preview
        self.warnings = []
        # 文件头 0x20 是否写了预览偏移（决定回填时要不要动这一格）
        self._patch_header_preview = bool(
            len(self.header_raw) >= 0x24 and _u32(self.header_raw, 0x20))

    # -- 面块长度：来自 profile，不再写死常量 ------------------------------
    @staticmethod
    def default_face_block_len(device=None):
        """面块长度 = profile.layout.face_block（当前唯一值 160）。

        读不到 profile 才退回 `vfc.container.FACE_BLOCK_LEN` 这个**格式级**常量，
        所以将来支持 176B 变体只要改 devices.json，不用改 writer。
        """
        try:
            from . import profile as _profile
            return _profile.face_block_len(device)
        except Exception:  # noqa: BLE001 - 读 profile 失败不能阻断打包
            return FACE_BLOCK_LEN

    # -- 读模型 -> 写模型 --------------------------------------------------
    @classmethod
    def from_package(cls, pkg, device=None):
        """100% 无损：所有块字节、名字、flags、zero 字段原样搬过来

        device 可选：给了就去 profile 确认面块长度；不给则用包自身探测值。
        """
        m = cls(header_raw=pkg.header_raw, magic=pkg.magic, aod_flag1=pkg.aod_flag1,
                face_count=pkg.face_count, aod_flag=pkg.aod_flag,
                wf_id=pkg.wf_id, wf_name=pkg.wf_name)
        m.face_block_len = (getattr(pkg, "face_block_len", None)
                            or cls.default_face_block_len(device))
        m._patch_header_preview = bool(pkg.preview_off)
        pv = pkg.preview_off
        if not pv:
            pv = next((f.preview_off for f in pkg.faces if f.preview_off), 0)
        if pv and pv + 12 <= len(pkg.data):
            end = pv + 12 + _u32(pkg.data, pv + 8)
            if end > len(pkg.data):
                m.warnings.append(f"预览图块 0x{pv:X}+{end - pv} 超出文件长度，已截断")
                end = len(pkg.data)
            m.preview = Block.from_raw(pkg.data[pv:end], kind="preview")
        for f in pkg.faces:
            sections = []
            for s in f.sections:
                recs = [RecordModel(r.key,
                                    Block.from_raw(pkg.blob(r),
                                                   KIND_BY_TYPE.get(r.type, "raw"), r.key),
                                    r.zero)
                        for r in s.records]
                if s.count != len(recs):
                    m.warnings.append(
                        f"face{f.index}.{s.name} 声明 {s.count} 条但只有 {len(recs)} 条可搬，"
                        f"重打包时按实际条数写")
                sections.append(SectionModel(s.name, recs))
            m.faces.append(FaceModel(flags=f.flags, preview_off=f.preview_off,
                                     name=f.name, name_raw=f.name_raw,
                                     index_field=f.index_field, sections=sections,
                                     extra_raw=getattr(f, "extra_raw", b"")))
        return m

    # -- 查询 -------------------------------------------------------------
    def iter_records(self):
        """按「face 顺序 + 记录表顺序」遍历 (face_index, section_index, RecordModel)"""
        for i, f in enumerate(self.faces):
            for j, s in enumerate(f.sections[:10]):
                for r in s.records:
                    yield i, j, r

    def find(self, key):
        for _, _, r in self.iter_records():
            if r.key == key:
                return r
        return None

    # -- 写 ---------------------------------------------------------------
    def to_bytes(self):
        """按 §1.4 重新分配并回填 offset / size / preview_off"""
        warn = list(self.warnings)
        n = len(self.faces)
        header = bytearray(self.header_raw)
        if len(header) < FILE_HEADER_LEN:
            header += b"\x00" * (FILE_HEADER_LEN - len(header))
        elif len(header) > FILE_HEADER_LEN:
            header = header[:FILE_HEADER_LEN]

        out = bytearray(header)
        L = (getattr(self, "face_block_len", None)
             or self.default_face_block_len(getattr(self, "device", None)))
        face_total = FACE_TABLE_AT + L * n                       # 记录表起点
        out += b"\x00" * (L * n)                                 # 面块占位

        # 3) 段 offset：游标推进（空段也拿到游标当时的值）
        cursor = face_total
        sec_offs = []
        for f in self.faces:
            offs = []
            for s in f.sections[:10]:
                offs.append(cursor)
                cursor += RECORD_LEN * len(s.records)
            sec_offs.append(offs)
            if len(f.sections) > 10:
                warn.append(f"face{f.index} 有 {len(f.sections)} 个段，只有前 10 个能写进面块")
        tbl_end = cursor

        rec_pos = []
        pos = face_total
        for i, j, r in self.iter_records():
            rec_pos.append((i, j, pos, r))
            pos += RECORD_LEN
        out += b"\x00" * (tbl_end - face_total)

        # 4..9) 数据区
        rec_off = {}
        preview_new = 0
        # 4) 元素 blob：face 顺序 + 记录表顺序
        for i, j, r in self.iter_records():
            if r.type == TYPE_ELEMENT:
                rec_off[id(r)] = cursor
                out += r.block.raw
                cursor += len(r.block.raw)
        # 5) 预览图块
        if self.preview is not None:
            preview_new = cursor
            out += self.preview.raw
            cursor += len(self.preview.raw)
        # 6..9) 其余类型：类型号升序，同类型内全局 key 升序
        for t in range(1, 256):
            sel = [r for _, _, r in self.iter_records() if r.type == t]
            if not sel:
                continue
            sel.sort(key=lambda r: (r.key, r.index))
            for r in sel:
                rec_off[id(r)] = cursor
                out += r.block.raw
                cursor += len(r.block.raw)

        # 回填记录表：{key, zero, offset, size}
        for i, j, p, r in rec_pos:
            struct.pack_into("<IIII", out, p, r.key, r.zero & 0xFFFFFFFF,
                             rec_off.get(id(r), 0), len(r.block.raw))

        # 回填面块（标准 160B = 88B 结构头 + 72B 名字块；变体可多 extra_len 字节）
        extra_len = max(0, L - FACE_HEADER_LEN - FACE_NAME_LEN)
        for i, f in enumerate(self.faces):
            fb = bytearray(L)
            struct.pack_into("<I", fb, 0, f.flags & 0xFFFFFFFF)
            pv = preview_new if (f.preview_off and self.preview is not None) else 0
            struct.pack_into("<I", fb, 4, pv & 0xFFFFFFFF)
            last_off = tbl_end
            for j in range(10):
                if j < len(f.sections):
                    s = f.sections[j]
                    cnt = len(s.records)
                    off = sec_offs[i][j]
                    last_off = off
                else:                     # 缺的段按「上一个游标值」写空段
                    cnt = 0
                    off = last_off
                struct.pack_into("<HHI", fb, 8 + 8 * j, cnt & 0xFFFF, 0, off & 0xFFFFFFFF)
            if extra_len:
                ex = getattr(f, "extra_raw", b"") or b""
                if ex:
                    fb[FACE_HEADER_LEN:FACE_HEADER_LEN + min(extra_len, len(ex))] = \
                        ex[:extra_len]
            raw_name = f.name_raw[:FACE_NAME_LEN]
            if raw_name:
                n_at = FACE_HEADER_LEN + extra_len
                fb[n_at:n_at + len(raw_name)] = raw_name
            idx = f.index_field if f.index_field is not None else i
            struct.pack_into("<I", fb, 0x9C, idx & 0xFFFFFFFF)
            at = FACE_TABLE_AT + L * i
            out[at:at + L] = fb

        # 回填文件头：face_count / preview_off（值相同就是无操作，保证逐字节回环）
        if len(out) >= FILE_HEADER_LEN:
            if _u16(out, 0x1C) != n:
                struct.pack_into("<H", out, 0x1C, n & 0xFFFF)
                warn.append(f"文件头 face_count={_u16(header, 0x1C)}，已改写为 {n}")
            # 预览被删掉时必须把指针清零，否则再解析会把后面的数据误当预览块（幂等性）
            want_header = None
            if self.preview is not None:
                if self._patch_header_preview or not any(f.preview_off for f in self.faces):
                    want_header = preview_new
            elif self._patch_header_preview:
                want_header = 0
            if want_header is not None and _u32(out, 0x20) != want_header:
                struct.pack_into("<I", out, 0x20, want_header & 0xFFFFFFFF)
        self.layout_warnings = warn
        return bytes(out)

    def replace_image(self, key, block):
        """按记录 key 换图/换块（writer 会在 to_bytes 时重算 offset/size）"""
        rec = self.find(int(key))
        if rec is None:
            raise KeyError(f"没有 key=0x{int(key):08X} 的记录（模板里不存在该资源）")
        rec.block = block
        return None

    # -- 记录查找 / 新增（M5：从「模板替换」升级到「可编辑」）-----------------
    def find_in_face(self, face_index, key):
        """在指定 face 里按 key 找记录（元素 key 在两个 face 里会重复）"""
        face = self.faces[face_index] if 0 <= face_index < len(self.faces) else None
        if face is None:
            return None
        for s in face.sections[:10]:
            for r in s.records:
                if r.key == int(key):
                    return r
        return None

    def find_all(self, key):
        """所有 face 里 key 相同的记录（元素 key 会重复）"""
        out = []
        for i, f in enumerate(self.faces):
            rec = self.find_in_face(i, key)
            if rec is not None:
                out.append((i, rec))
        return out

    def scope(self, key, face=None):
        """按 key（可选 face）定位唯一记录；找不到抛 KeyError，多个抛 ValueError。"""
        hits = self.find_all(key)
        if face is not None:
            if not (0 <= int(face) < len(self.faces)):
                raise KeyError(f"face={face} 不存在（共 {len(self.faces)} 个面）")
            rec = self.find_in_face(int(face), key)
            if rec is None:
                raise KeyError(f"face{int(face)} 里没有 key=0x{int(key):08X} 的记录")
            return int(face), rec
        if not hits:
            raise KeyError(f"没有 key=0x{int(key):08X} 的记录")
        if len(hits) > 1:
            raise ValueError(f"key=0x{int(key):08X} 在多个 face 里重复"
                             f"（face {', '.join(str(i) for i, _ in hits)}），请写 face")
        return hits[0]

    def next_index(self, type_code, face=None):
        """该类型下一个可用局部索引。

        * 元素（type 0）按 **face 内** 递增（两个 face 的 key 可以重复）；
        * 其余类型 **全局唯一**（跨 face 递增），与 docs/m1-interface.md §1.1 一致。
        """
        type_code = int(type_code) & 0xFF
        best = -1
        for i, f in enumerate(self.faces):
            if type_code == TYPE_ELEMENT and face is not None and i != int(face):
                continue
            for s in f.sections[:10]:
                for r in s.records:
                    if r.type == type_code:
                        best = max(best, r.index)
        return best + 1

    def add_record(self, face_index, type_code, block, index=None):
        """在指定 face 的对应段里新增一条记录（数据区顺序由 to_bytes 重排）。

        返回新建的 RecordModel。type_code 必须 0..9（段表只有 10 组）。
        """
        type_code = int(type_code)
        if not (0 <= type_code < 10):
            raise ValueError(f"type={type_code} 不在 0..9（面块只有 10 个段）")
        if not (0 <= int(face_index) < len(self.faces)):
            raise KeyError(f"face={face_index} 不存在（共 {len(self.faces)} 个面）")
        face = self.faces[int(face_index)]
        if len(face.sections) < 10:
            raise ValueError(f"face{face_index} 只有 {len(face.sections)} 个段，无法新增 type={type_code}")
        if index is None:
            index = self.next_index(type_code, face_index if type_code == TYPE_ELEMENT else None)
        index = int(index)
        if not (0 <= index <= 0xFFFFFF):
            raise ValueError(f"索引超出 u24 范围：{index}")
        key = (type_code << 24) | index
        if self.find_all(key):
            raise ValueError(f"key=0x{key:08X} 已存在，无法新增")
        rec = RecordModel(key, block, 0)
        face.sections[type_code].records.append(rec)
        return rec

    def set_preview(self, block):
        self.preview = block
        return None

    def __repr__(self):
        n = sum(1 for _ in self.iter_records())
        return f"<PackageModel faces={len(self.faces)} records={n} preview={self.preview is not None}>"


# ---------------------------------------------------------------------------
# 编码侧：像素 -> 块（索引 256 走 vfc.quant.quantize，由 M1-B 提供）
# ---------------------------------------------------------------------------
def _join_palette_indices(res):
    """quantize() 返回 (palette, indices) 或已拼好的 bytes"""
    if isinstance(res, tuple) and len(res) == 2:
        return bytes(res[0]) + bytes(res[1])
    return bytes(res)


def _index256_raw(rgba, w, h, quantizer=None):
    """索引 256 的 raw = palette(1024B BGRA) + indices；量化由 vfc.quant 负责"""
    if quantizer is not None:
        fn = getattr(quantizer, "quantize", None)
        if fn is None:
            if not callable(quantizer):
                raise TypeError("quantizer 既没有 quantize() 也不可调用")
            fn = quantizer
        return _join_palette_indices(fn(rgba, w, h))
    from . import quant
    return _join_palette_indices(quant.quantize(rgba, w, h))


def _gray_raw(rgba, w, h, quantizer=None):
    """灰度面：raw 就是 w*h 个字节"""
    fn = getattr(quantizer, "rgba_to_gray", None)
    if fn is not None:
        return bytes(fn(rgba))
    from . import quant
    return bytes(quant.rgba_to_gray(rgba))


def _index16_raw(rgba, w, h, quantizer=None):
    """索引 16：64B 调色板 + 4bit 索引"""
    fn = getattr(quantizer, "rgba_to_index16", None)
    if fn is not None:
        return bytes(fn(rgba))
    from . import quant
    return bytes(quant.rgba_to_index16(rgba))


def _bgra_raw(rgba):
    """真彩块：raw_to_rgba 的 else 分支按 B G R A 读，这里对应换序"""
    out = bytearray(len(rgba))
    for k in range(0, len(rgba), 4):
        r, g, b, a = rgba[k:k + 4]
        out[k:k + 4] = bytes((b, g, r, a))
    return bytes(out)


def encode_image_block(rgba, w, h, sign=None, quantizer=None):
    """RGBA 像素 -> 单图块（Block.kind == "image"）

    sign 缺省取 vfc.image.SIGN_INDEX256（索引 256：quant.quantize 的 palette+indices）。
    """
    from . import image
    if sign is None:
        sign = image.SIGN_INDEX256
    sign = int(sign)
    if len(rgba) != w * h * 4:
        raise ValueError(f"rgba 长度 {len(rgba)} != {w}*{h}*4")
    if sign == image.SIGN_INDEX256:
        raw = _index256_raw(rgba, w, h, quantizer)
    elif sign == image.SIGN_GRAY:
        raw = _gray_raw(rgba, w, h, quantizer)
    elif sign == image.SIGN_INDEX16:
        raw = _index16_raw(rgba, w, h, quantizer)
    elif sign in (image.SIGN_TRUE32, image.SIGN_TRUE24):
        raw = _bgra_raw(rgba)
    else:
        raise ValueError(f"不支持的 sign=0x{sign:02X}")
    exp = image.expected_raw_len(w, h, sign)
    if len(raw) != exp:
        raise ValueError(f"编码出的 raw 长度 {len(raw)} != 期望 {exp}"
                         f"（sign=0x{sign:02X} {w}x{h}）")
    return Block.from_raw(image.encode_single(w, h, sign, raw), kind="image")


def encode_array_block(items, sign=None, sign_flag_1=4, compress=True):
    """图集块（Block.kind == "imageArray"）

    items = [(w, h, raw), ...]；raw 是每帧的原始像素面（palette+indices 等）。

    compress=True（默认，块头 `[2]=4`）：
        12B 头 + count×u32 段长 + count 段（8B magic/meta 头 + RLEv20）；
        body_len 计入各段长度，不含长度表（与 samples/O62 实测一致）。
    compress=False（块头 `[2]=0`，见 samples/O62/README.md §3.1）：
        12B 头 + 逐帧 raw **直接拼接**（无长度表、无 8B 头）；
        body_len = count × expected_raw_len(w, h, sign)。
    """
    from . import image
    if sign is None:
        sign = image.SIGN_INDEX256
    sign = int(sign)
    items = list(items)
    if not items:
        raise ValueError("图集至少要 1 项")
    w, h = int(items[0][0]), int(items[0][1])
    exp = image.expected_raw_len(w, h, sign)
    segs = []
    for it in items:
        iw, ih, raw = int(it[0]), int(it[1]), bytes(it[2])
        if (iw, ih) != (w, h):
            raise ValueError(f"图集内各项尺寸必须一致：{w}x{h} vs {iw}x{ih}")
        if len(raw) != exp:
            raise ValueError(f"图集项 raw 长度 {len(raw)} != 期望 {exp}")
        if not compress:
            segs.append(raw)                   # 未压缩：逐帧 raw 原样拼接
            continue
        bpp = 1 if sign in (image.SIGN_INDEX256, image.SIGN_GRAY) else (
            2 if sign == image.SIGN_TRUE24 else 4)
        comp = rle_v20_encode(raw)
        segs.append(MAGIC_BYTES + ((len(raw) << 4) | bpp).to_bytes(4, "little") + comp)
    lens = [len(s) for s in segs]
    if len(items) > 255:
        raise ValueError("图集帧数上限 255（块头第 2 字节是 count）")
    if compress:
        flag = int(sign_flag_1) & 0xFF
    else:
        flag = 0
    header12 = (bytes((sign, len(items), flag, 0)) +
                w.to_bytes(2, "little") + h.to_bytes(2, "little") +
                sum(lens).to_bytes(4, "little"))
    # 未压缩变体没有长度表：块体就是 count 段定长 raw 的直接拼接（samples/O62/README.md §3.1）
    tbl = b"".join(struct.pack("<I", ln) for ln in lens) if compress else b""
    return Block.from_raw(header12 + tbl + b"".join(segs), kind="imageArray")
