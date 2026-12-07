# SPDX-License-Identifier: GPL-3.0-or-later
"""零依赖 TrueType（sfnt）解析：只做「拿到字形轮廓 + 度量」，不做渲染。

契约（本文件是对外唯一入口，签名由 Lead 锁定，改签名必须先对齐）：
    Font.load(path) / Font.from_bytes(data)
    font.units_per_em / num_glyphs / ascent / descent / line_gap
    font.glyph_index(ch) -> gid        # ch 是字符或码点；缺字返回 0（豆腐块）
    font.advance(gid) -> int           # font units
    font.lsb(gid) -> int
    font.outline(gid, curve_steps=8) -> Outline
    font.glyph_bbox(gid) -> (xmin,ymin,xmax,ymax) | None
    font.family_name() -> str | None
Outline 字段：contours(list[list[(float,float)]]) / bbox(tuple) / advance(int) / empty(bool)
坐标是 font units、y 向上（TTF 原生方向），二次贝塞尔已展平成折线。

支持：ttf 0x00010000（true）与 OTTO 表目录；head/maxp/hhea/hmtx/cmap(format 4, 12, 6, 0)/
loca/glyf；简单字形（直线 + 二次贝塞尔 + 闭合轮廓）。
明确不支持（必须抛 TtfError，不许静默降级）：复合字形、CFF 轮廓（OTTO）、
缺表（head/maxp/cmap/glyf/loca/hmtx）、cmap 找不到 format 4/12。

实现备注（阶段 2，本文件只 import struct）：
- 可变字体（fvar/gvar）：glyf 里存的是「默认实例」轮廓；本解析器直接读 glyf 的默认轮廓，
  不应用 gvar 增量、也不读 fvar 轴值。RobotoStatic-Regular.ttf 是静态字体，无影响；
  若传入的字体 fvar/gvar 存在，得到的也是默认实例轮廓（不是任意轴值实例）。
- 空字形（loca 区间长度为 0，或 glyf 头 numberOfContours == 0）：
  返回 Outline(contours=[], bbox=(0.0, 0.0, 0.0, 0.0), empty=True)。
  bbox 恒为 4 元组，保证调用方不必判 None；glyph_bbox() 对空字形按契约返回 None。
- 复合字形（numberOfContours < 0）：outline() 与 glyph_bbox() 都抛 TtfError，
  不返回 base 字形轮廓、也不返回空轮廓。
- CFF / CFF2（OTTO 且无 glyf）：构造 Font 时即抛 TtfError。
"""

import struct

__all__ = ["TtfError", "Outline", "Font"]

# glyf 简单字形的 flags 位（TrueType spec）
_ON_CURVE = 0x01
_X_SHORT = 0x02
_Y_SHORT = 0x04
_REPEAT = 0x08
_X_SAME_OR_POSITIVE = 0x10
_Y_SAME_OR_POSITIVE = 0x20

# sfnt 版本：'true'、0x00010000、'OTTO'
_SFNT_VERSIONS = {0x00010000, 0x74727565, 0x4F54544F}

_EMPTY_BBOX = (0.0, 0.0, 0.0, 0.0)


class TtfError(Exception):
    """字体解析失败。所有「不支持 / 数据损坏」都走这里，不静默降级。"""


class Outline:
    """一个字形展平后的折线轮廓（font units，y 向上）。"""

    __slots__ = ("contours", "bbox", "advance", "empty")

    def __init__(self, contours, bbox, advance, empty):
        self.contours = contours
        self.bbox = bbox
        self.advance = advance
        self.empty = empty

    def __repr__(self):
        return "Outline(contours=%d, bbox=%r, advance=%d, empty=%r)" % (
            len(self.contours),
            self.bbox,
            self.advance,
            self.empty,
        )


class Font:
    """sfnt (TrueType) 字体，只读；所有偏移都按表目录解析。"""

    def __init__(self, data):
        if isinstance(data, (bytearray, memoryview)):
            data = bytes(data)
        if not isinstance(data, bytes):
            raise TtfError("Font 需要 bytes，收到 %s" % type(data).__name__)
        self._data = data
        self._tables = _parse_sfnt_directory(data)

        # CFF/OTTO 先判：OTTO 字体通常没有 glyf/loca，报错信息要直指「CFF 不支持」。
        if "CFF " in self._tables and "glyf" not in self._tables:
            raise TtfError(
                "CFF 轮廓（CFF/OTTO）暂不支持：该字体只有 'CFF ' 表（PostScript 三次曲线），"
                "本解析器只实现 glyf 二次轮廓。请改用 TrueType 轮廓字体。"
            )
        if "CFF2" in self._tables and "glyf" not in self._tables:
            raise TtfError(
                "CFF 轮廓（CFF2/OTTO 变体）暂不支持：该字体只有 'CFF2' 表，"
                "本解析器只实现 glyf 二次轮廓。请改用 TrueType 轮廓字体。"
            )
        for tag in ("head", "maxp", "hhea", "hmtx", "cmap", "loca", "glyf"):
            if tag not in self._tables:
                raise TtfError("字体缺少必需的 %r 表，无法解析字形与度量" % tag)

        data_ = data

        # head: unitsPerEm @+18, indexToLocFormat @+50
        head_off, head_len = self._tables["head"]
        if head_len < 54:
            raise TtfError("'head' 表太短（%d < 54 字节）" % head_len)
        self._units_per_em = struct.unpack_from(">H", data_, head_off + 18)[0]
        if self._units_per_em == 0:
            raise TtfError("'head' 表 unitsPerEm == 0，字体无效")
        self._index_to_loc_format = struct.unpack_from(">h", data_, head_off + 50)[0]
        if self._index_to_loc_format not in (0, 1):
            raise TtfError(
                "'head' 表 indexToLocFormat=%d 非法（只允许 0=short / 1=long）"
                % self._index_to_loc_format
            )

        # maxp: numGlyphs @+4
        maxp_off, maxp_len = self._tables["maxp"]
        if maxp_len < 6:
            raise TtfError("'maxp' 表太短（%d < 6 字节）" % maxp_len)
        self._num_glyphs = struct.unpack_from(">H", data_, maxp_off + 4)[0]
        if self._num_glyphs == 0:
            raise TtfError("'maxp' 表 numGlyphs == 0，字体无效")

        # hhea: ascender @+4, descender @+6, lineGap @+8, numberOfHMetrics @+34
        hhea_off, hhea_len = self._tables["hhea"]
        if hhea_len < 36:
            raise TtfError("'hhea' 表太短（%d < 36 字节）" % hhea_len)
        self._ascent, self._descent, self._line_gap = struct.unpack_from(
            ">hhh", data_, hhea_off + 4
        )
        self._num_h_metrics = struct.unpack_from(">H", data_, hhea_off + 34)[0]
        if self._num_h_metrics == 0 or self._num_h_metrics > self._num_glyphs:
            raise TtfError(
                "'hhea' 表 numberOfHMetrics=%d 非法（numGlyphs=%d）"
                % (self._num_h_metrics, self._num_glyphs)
            )

        # hmtx: advanceWidth[nh] + lsb[nh] + leftSideBearing[numGlyphs-nh]
        hmtx_off, hmtx_len = self._tables["hmtx"]
        nh = self._num_h_metrics
        need = 4 * nh + 2 * (self._num_glyphs - nh)
        if hmtx_len < need:
            raise TtfError("'hmtx' 表太短（%d < 需要的 %d 字节）" % (hmtx_len, need))
        self._advances = [0] * self._num_glyphs
        self._lsbs = [0] * self._num_glyphs
        last_advance = 0
        for i in range(nh):
            advance, lsb = struct.unpack_from(">Hh", data_, hmtx_off + 4 * i)
            self._advances[i] = advance
            self._lsbs[i] = lsb
            last_advance = advance
        for i in range(nh, self._num_glyphs):
            # monospace 尾部复用：没有单独 advance 的字形沿用最后一个 advance
            self._advances[i] = last_advance
            self._lsbs[i] = struct.unpack_from(
                ">h", data_, hmtx_off + 4 * nh + 2 * (i - nh)
            )[0]

        # loca: short = 2 字节偏移(×2)，long = 4 字节偏移
        loca_off, loca_len = self._tables["loca"]
        count = self._num_glyphs + 1
        if self._index_to_loc_format == 0:
            need = 2 * count
            if loca_len < need:
                raise TtfError("'loca' 表太短（short 格式需要 %d 字节，只有 %d）" % (need, loca_len))
            self._loca = [
                struct.unpack_from(">H", data_, loca_off + 2 * i)[0] * 2
                for i in range(count)
            ]
        else:
            need = 4 * count
            if loca_len < need:
                raise TtfError("'loca' 表太短（long 格式需要 %d 字节，只有 %d）" % (need, loca_len))
            self._loca = [
                struct.unpack_from(">I", data_, loca_off + 4 * i)[0]
                for i in range(count)
            ]
        previous = -1
        for i, offset in enumerate(self._loca):
            if offset < previous:
                raise TtfError("'loca' 表非单调递增（第 %d 个偏移 %d < %d）" % (i, offset, previous))
            previous = offset

        glyf_off, glyf_len = self._tables["glyf"]
        self._glyf_off = glyf_off
        self._glyf_len = glyf_len
        if self._loca[-1] > glyf_len:
            raise TtfError(
                "'loca' 末尾偏移 %d 超出 'glyf' 表长度 %d" % (self._loca[-1], glyf_len)
            )

        # cmap 立即构建：格式不受支持时要尽早硬报错，而不是第一次查字时才炸。
        self._cmap = _build_cmap(data_, self._tables["cmap"])

    # ---- 构造 -------------------------------------------------------------

    @classmethod
    def from_bytes(cls, data):
        """从内存字节构建 Font（TtfError 由调用方处理）。"""
        return cls(data)

    @classmethod
    def load(cls, path):
        """读取字体文件；IO 错误包成 TtfError。"""
        try:
            with open(path, "rb") as fp:
                data = fp.read()
        except (OSError, ValueError) as exc:
            raise TtfError("无法读取字体文件 %r：%s" % (path, exc)) from exc
        return cls(data)

    # ---- 字体级度量 -------------------------------------------------------

    @property
    def units_per_em(self):
        return self._units_per_em

    @property
    def num_glyphs(self):
        return self._num_glyphs

    @property
    def ascent(self):
        return self._ascent

    @property
    def descent(self):
        return self._descent

    @property
    def line_gap(self):
        return self._line_gap

    # ---- 字符 -> 字形 -----------------------------------------------------

    def glyph_index(self, ch):
        """字符（单字符 str）或码点（int）-> glyph id；未覆盖返回 0（豆腐块）。"""
        if isinstance(ch, str):
            if len(ch) != 1:
                raise ValueError("glyph_index 只接受单个字符，收到 %r" % (ch,))
            code = ord(ch)
        elif isinstance(ch, bool) or not isinstance(ch, int):
            raise ValueError("glyph_index 需要单字符 str 或 int 码点，收到 %s" % type(ch).__name__)
        else:
            code = ch
            if code < 0 or code > 0x10FFFF:
                raise ValueError("码点 %r 不在 0..0x10FFFF 范围" % (code,))
        if 0xD800 <= code <= 0xDFFF:
            return 0  # 代理码位不是真实字符
        return self._cmap.get(code, 0)

    def _check_gid(self, gid):
        if isinstance(gid, bool) or not isinstance(gid, int):
            raise ValueError("glyph id 必须是 int，收到 %s" % type(gid).__name__)
        if gid < 0 or gid >= self._num_glyphs:
            raise TtfError("glyph id %d 超出范围 0..%d" % (gid, self._num_glyphs - 1))
        return gid

    # ---- 水平度量 ---------------------------------------------------------

    def advance(self, gid):
        """水平 advance width（font units）。"""
        return self._advances[self._check_gid(gid)]

    def lsb(self, gid):
        """left side bearing（font units）。"""
        return self._lsbs[self._check_gid(gid)]

    # ---- 字形数据 ---------------------------------------------------------

    def _glyph_slice(self, gid):
        """loca[gid]..loca[gid+1] 的 glyf 字节；空字形返回 None。"""
        start = self._loca[gid]
        end = self._loca[gid + 1]
        if end == start:
            return None
        if end > self._glyf_len:
            raise TtfError(
                "字形 %d 的 loca 区间 [%d, %d) 超出 'glyf' 表长度 %d"
                % (gid, start, end, self._glyf_len)
            )
        return self._data[self._glyf_off + start : self._glyf_off + end]

    def glyph_bbox(self, gid):
        """glyf 头里的 xMin/yMin/xMax/yMax；空字形 None；复合字形抛 TtfError。"""
        gid = self._check_gid(gid)
        blob = self._glyph_slice(gid)
        if blob is None:
            return None
        header = _glyph_header(blob, gid)
        if header[0] < 0:
            raise TtfError(
                "字形 %d 是复合字形（numberOfContours=%d），暂不支持复合轮廓解析"
                % (gid, header[0])
            )
        if header[0] == 0:
            return None
        return (header[1], header[2], header[3], header[4])

    def outline(self, gid, curve_steps=8):
        """取字形轮廓并展平二次贝塞尔；坐标 font units、y 向上。"""
        gid = self._check_gid(gid)
        if isinstance(curve_steps, bool) or not isinstance(curve_steps, int):
            raise ValueError("curve_steps 必须是 int，收到 %s" % type(curve_steps).__name__)
        if curve_steps < 1:
            raise ValueError("curve_steps 必须 >= 1，收到 %d" % curve_steps)

        advance = self._advances[gid]
        blob = self._glyph_slice(gid)
        if blob is None:
            return Outline([], _EMPTY_BBOX, advance, True)

        num_contours = _glyph_header(blob, gid)[0]
        if num_contours < 0:
            raise TtfError(
                "字形 %d 是复合字形（numberOfContours=%d），暂不支持复合轮廓（它会引用其他字形）"
                % (gid, num_contours)
            )
        if num_contours == 0:
            return Outline([], _EMPTY_BBOX, advance, True)

        raw_contours = _read_simple_contours(blob, gid, num_contours)
        contours = []
        for points in raw_contours:
            contours.append(_flatten_contour(points, curve_steps))

        xs = []
        ys = []
        for contour in contours:
            for x, y in contour:
                xs.append(x)
                ys.append(y)
        if not xs:
            return Outline([], _EMPTY_BBOX, advance, True)
        bbox = (min(xs), min(ys), max(xs), max(ys))
        return Outline(contours, bbox, advance, False)

    # ---- name 表 ----------------------------------------------------------

    def family_name(self):
        """name 表 nameID=1（优先 platformID=3/language 0x409，退回 1/0）；读不到 None。"""
        span = self._tables.get("name")
        if span is None:
            return None
        try:
            return _pick_family_name(self._data, span)
        except (TtfError, struct.error, ValueError, IndexError, OverflowError):
            return None


# ---------------------------------------------------------------------------
# sfnt 表目录
# ---------------------------------------------------------------------------


def _parse_sfnt_directory(data):
    if len(data) < 12:
        raise TtfError("不是 sfnt 字体：只有 %d 字节（至少需要 12）" % len(data))
    if data[:4] == b"ttcf":
        raise TtfError("TTC 字体集合（ttcf）暂不支持：请先拆成单个 sfnt/ttf 再传入")
    version = struct.unpack_from(">I", data, 0)[0]
    if version not in _SFNT_VERSIONS:
        raise TtfError(
            "不是 TrueType/OpenType（sfnt）字体：起始版本字节 0x%08X（tag=%r）"
            % (version, data[:4])
        )
    num_tables = struct.unpack_from(">H", data, 4)[0]
    if num_tables == 0:
        raise TtfError("sfnt 表目录为空（numTables=0）")
    if 12 + 16 * num_tables > len(data):
        raise TtfError(
            "sfnt 表目录越界：numTables=%d 需要 %d 字节，文件只有 %d"
            % (num_tables, 12 + 16 * num_tables, len(data))
        )
    tables = {}
    for i in range(num_tables):
        base = 12 + 16 * i
        tag, _checksum, offset, length = struct.unpack_from(">4sIII", data, base)
        tag = tag.decode("latin-1")
        if offset > len(data):
            raise TtfError("表 %r 的 offset=%d 超出文件长度 %d" % (tag, offset, len(data)))
        if offset + length > len(data):
            # 有些字体的 length 字段含尾部填充/越界，截到文件末尾；结构字段仍逐个严格校验
            length = len(data) - offset
        tables[tag] = (offset, length)
    return tables


# ---------------------------------------------------------------------------
# cmap
# ---------------------------------------------------------------------------


def _cmap_subtable_end(data, sub, length_size):
    """子表声明的结束位置；声明值不合理时退回文件末尾。"""
    if length_size == 2:
        declared = struct.unpack_from(">H", data, sub + 2)[0]
    else:
        if sub + 8 > len(data):
            return len(data)
        declared = struct.unpack_from(">I", data, sub + 4)[0]
    end = sub + declared
    if declared <= 0 or end > len(data):
        end = len(data)
    return end


def _u16_at(data, off, end, what):
    if off + 2 > end:
        raise TtfError("%s：读取 u16 越界（off=%d, end=%d）" % (what, off, end))
    return struct.unpack_from(">H", data, off)[0]


def _u32_at(data, off, end, what):
    if off + 4 > end:
        raise TtfError("%s：读取 u32 越界（off=%d, end=%d）" % (what, off, end))
    return struct.unpack_from(">I", data, off)[0]


def _cmap_priority(platform, encoding, fmt):
    """子表优先级：数字越大越可信，合并时后应用（覆盖低优先级）。"""
    if platform == 3:  # Windows
        plat = {10: 50, 1: 45, 0: 10}.get(encoding, 5)
    elif platform == 0:  # Unicode
        plat = 40 if encoding in (4, 3, 6) else 35
    else:
        plat = 0
    fmt_bonus = {12: 3, 4: 3, 6: 2, 0: 1}.get(fmt, 0)
    return plat + fmt_bonus


def _parse_cmap_format0(data, sub):
    end = _cmap_subtable_end(data, sub, 2)
    if sub + 6 > end:
        raise TtfError("cmap format 0 子表截断")
    if sub + 6 + 256 > end:
        raise TtfError("cmap format 0 子表缺少 256 字节 glyphIdArray")
    mapping = {}
    for code in range(256):
        gid = data[sub + 6 + code]
        if gid:
            mapping[code] = gid
    return mapping


def _parse_cmap_format6(data, sub):
    end = _cmap_subtable_end(data, sub, 2)
    if sub + 10 > end:
        raise TtfError("cmap format 6 子表截断")
    first = _u16_at(data, sub + 6, end, "cmap format 6 firstCode")
    count = _u16_at(data, sub + 8, end, "cmap format 6 entryCount")
    if sub + 10 + 2 * count > end:
        raise TtfError("cmap format 6 的 glyphIdArray 越界")
    mapping = {}
    for i in range(count):
        gid = _u16_at(data, sub + 10 + 2 * i, end, "cmap format 6 glyphIdArray")
        if gid:
            mapping[first + i] = gid
    return mapping


def _parse_cmap_format4(data, sub):
    end = _cmap_subtable_end(data, sub, 2)
    if sub + 14 > end:
        raise TtfError("cmap format 4 子表截断（连 14 字节头都不全）")
    seg_x2 = _u16_at(data, sub + 6, end, "cmap format 4 segCountX2")
    if seg_x2 == 0:
        raise TtfError("cmap format 4 的 segCountX2 == 0")
    if seg_x2 % 2:
        raise TtfError("cmap format 4 的 segCountX2=%d 是奇数，数据损坏" % seg_x2)
    seg_count = seg_x2 // 2
    end_codes_off = sub + 14
    start_codes_off = sub + 16 + 2 * seg_count
    deltas_off = sub + 16 + 4 * seg_count
    range_offsets_off = sub + 16 + 6 * seg_count
    glyph_array_off = sub + 16 + 8 * seg_count
    if glyph_array_off > end:
        raise TtfError(
            "cmap format 4 的段数组越界（segCount=%d 需要到 %d，子表结束于 %d）"
            % (seg_count, glyph_array_off, end)
        )
    mapping = {}
    for i in range(seg_count):
        start = _u16_at(data, start_codes_off + 2 * i, end, "cmap format 4 startCode")
        stop = _u16_at(data, end_codes_off + 2 * i, end, "cmap format 4 endCode")
        delta = _u16_at(data, deltas_off + 2 * i, end, "cmap format 4 idDelta")
        range_off = _u16_at(
            data, range_offsets_off + 2 * i, end, "cmap format 4 idRangeOffset"
        )
        if start > stop:
            continue
        if start == 0xFFFF and stop == 0xFFFF:
            continue  # 规范里的 terminating segment
        last = min(stop, 0xFFFE)
        for code in range(start, last + 1):
            if range_off == 0:
                gid = (code + delta) & 0xFFFF
            else:
                addr = range_offsets_off + 2 * i + range_off + 2 * (code - start)
                gid = _u16_at(data, addr, end, "cmap format 4 glyphIdArray")
                if gid != 0:
                    gid = (gid + delta) & 0xFFFF
            if gid != 0:
                mapping[code] = gid
    return mapping


def _parse_cmap_format12(data, sub):
    end = _cmap_subtable_end(data, sub, 4)
    if sub + 16 > end:
        raise TtfError("cmap format 12 子表截断")
    num_groups = _u32_at(data, sub + 12, end, "cmap format 12 nGroups")
    if sub + 16 + 12 * num_groups > end:
        raise TtfError(
            "cmap format 12 的 group 数组越界（nGroups=%d）" % num_groups
        )
    groups = []
    total = 0
    for i in range(num_groups):
        base = sub + 16 + 12 * i
        first = _u32_at(data, base, end, "cmap format 12 startCharCode")
        last = _u32_at(data, base + 4, end, "cmap format 12 endCharCode")
        start_gid = _u32_at(data, base + 8, end, "cmap format 12 startGlyphID")
        if last < first or last > 0x10FFFF or first > 0x10FFFF:
            raise TtfError(
                "cmap format 12 的 group 码位非法：[%d, %d]" % (first, last)
            )
        total += last - first + 1
        if total > 0x110000:
            raise TtfError("cmap format 12 覆盖码位过多（%d），数据损坏" % total)
        groups.append((first, last, start_gid))
    mapping = {}
    for first, last, start_gid in groups:
        for code in range(first, last + 1):
            gid = start_gid + (code - first)
            if gid != 0:
                mapping[code] = gid
    return mapping


_CMAP_PARSERS = {
    0: _parse_cmap_format0,
    4: _parse_cmap_format4,
    6: _parse_cmap_format6,
    12: _parse_cmap_format12,
}


def _build_cmap(data, span):
    off, length = span
    end = off + length
    if length < 4 or off + 4 > len(data):
        raise TtfError("'cmap' 表太短（%d 字节）" % length)
    _version, num_subtables = struct.unpack_from(">HH", data, off)
    if off + 4 + 8 * num_subtables > min(end, len(data)):
        raise TtfError("'cmap' 表的 encoding record 数组越界（numTables=%d）" % num_subtables)
    candidates = []
    seen_formats = set()
    for i in range(num_subtables):
        base = off + 4 + 8 * i
        platform, encoding, sub_rel = struct.unpack_from(">HHI", data, base)
        sub = off + sub_rel
        if sub + 2 > len(data):
            raise TtfError("cmap 子表 offset 越界（platform=%d, encoding=%d）" % (platform, encoding))
        fmt = struct.unpack_from(">H", data, sub)[0]
        seen_formats.add(fmt)
        parser = _CMAP_PARSERS.get(fmt)
        if parser is None:
            continue
        candidates.append((_cmap_priority(platform, encoding, fmt), sub, parser))
    if not candidates:
        raise TtfError(
            "cmap 只有不支持的子表格式 %s，需要 format 4 或 12（也接受 0/6）"
            % sorted(seen_formats)
        )
    candidates.sort(key=lambda item: item[0])  # 低优先级先合并，高优先级覆盖
    mapping = {}
    for _priority, sub, parser in candidates:
        mapping.update(parser(data, sub))
    return mapping


# ---------------------------------------------------------------------------
# name 表
# ---------------------------------------------------------------------------


def _name_score(platform, language):
    if platform == 3:
        return 0 if language == 0x409 else 1
    if platform == 1:
        return 2 if language == 0 else 3
    if platform == 0:
        return 4
    return 5


def _pick_family_name(data, span):
    off, length = span
    end = off + length
    if length < 6 or off + 6 > len(data):
        raise TtfError("'name' 表太短（%d 字节）" % length)
    _fmt, count, string_off = struct.unpack_from(">HHH", data, off)
    records_end = off + 6 + 12 * count
    if records_end > end:
        # 有些字体 count 与实际不符；只读能读的记录，不越界
        count = max(0, (end - off - 6) // 12)
    storage = off + string_off
    best = None
    best_score = 99
    best_platform = 0
    for i in range(count):
        rec = off + 6 + 12 * i
        platform, _encoding, language, name_id, slen, soff = struct.unpack_from(
            ">HHHHHH", data, rec
        )
        if name_id != 1 or slen == 0:
            continue
        start = storage + soff
        if start + slen > len(data) or start + slen > end:
            continue
        score = _name_score(platform, language)
        if score < best_score:
            best = data[start : start + slen]
            best_score = score
            best_platform = platform
    if best is None:
        return None
    try:
        if best_platform in (3, 0):
            raw = best if len(best) % 2 == 0 else best[:-1]
            text = raw.decode("utf-16-be")
        elif best_platform == 1:
            text = best.decode("latin-1")
        else:
            text = best.decode("utf-8", "ignore")
    except UnicodeDecodeError:
        return None
    return text or None


# ---------------------------------------------------------------------------
# glyf 简单字形
# ---------------------------------------------------------------------------


def _glyph_header(blob, gid):
    """返回 (numberOfContours, xMin, yMin, xMax, yMax)（有符号）。"""
    if len(blob) < 10:
        raise TtfError(
            "字形 %d 的 glyf 数据过短（%d 字节，连 10 字节头都不全）" % (gid, len(blob))
        )
    return struct.unpack_from(">hhhhh", blob, 0)


def _read_simple_contours(blob, gid, num_contours):
    """返回 list[list[(x, y, on_curve)]]；坐标已做 delta 累积。"""
    off = 10
    if off + 2 * num_contours > len(blob):
        raise TtfError(
            "字形 %d 的 endPtsOfContours 越界（numContours=%d, 数据 %d 字节）"
            % (gid, num_contours, len(blob))
        )
    end_pts = []
    for _ in range(num_contours):
        end_pts.append(struct.unpack_from(">H", blob, off)[0])
        off += 2
    previous = -1
    for end_pt in end_pts:
        if end_pt <= previous:
            raise TtfError("字形 %d 的 endPtsOfContours 非递增（%d）" % (gid, end_pt))
        previous = end_pt
    num_points = end_pts[-1] + 1

    if off + 2 > len(blob):
        raise TtfError("字形 %d 缺少 instructionLength" % gid)
    instruction_length = struct.unpack_from(">H", blob, off)[0]
    off += 2 + instruction_length
    if off > len(blob):
        raise TtfError(
            "字形 %d 的指令区越界（instructionLength=%d）" % (gid, instruction_length)
        )

    # flags（REPEAT 展开）
    flags = []
    while len(flags) < num_points:
        if off >= len(blob):
            raise TtfError("字形 %d 的 flags 数据不足（已读 %d/%d）" % (gid, len(flags), num_points))
        flag = blob[off]
        off += 1
        flags.append(flag)
        if flag & _REPEAT:
            if off >= len(blob):
                raise TtfError("字形 %d 的 flags REPEAT 计数缺失" % gid)
            repeat = blob[off]
            off += 1
            if len(flags) + repeat > num_points:
                raise TtfError(
                    "字形 %d 的 flags REPEAT 超界（%d + %d > %d）"
                    % (gid, len(flags), repeat, num_points)
                )
            flags.extend([flag] * repeat)

    # x 坐标（delta 累积）
    xs = []
    x = 0
    for flag in flags:
        if flag & _X_SHORT:
            if off >= len(blob):
                raise TtfError("字形 %d 的 x 坐标数据不足" % gid)
            delta = blob[off]
            off += 1
            if not flag & _X_SAME_OR_POSITIVE:
                delta = -delta
        elif flag & _X_SAME_OR_POSITIVE:
            delta = 0
        else:
            if off + 2 > len(blob):
                raise TtfError("字形 %d 的 x 坐标（2 字节 delta）数据不足" % gid)
            delta = struct.unpack_from(">h", blob, off)[0]
            off += 2
        x += delta
        xs.append(x)

    # y 坐标（delta 累积）
    ys = []
    y = 0
    for flag in flags:
        if flag & _Y_SHORT:
            if off >= len(blob):
                raise TtfError("字形 %d 的 y 坐标数据不足" % gid)
            delta = blob[off]
            off += 1
            if not flag & _Y_SAME_OR_POSITIVE:
                delta = -delta
        elif flag & _Y_SAME_OR_POSITIVE:
            delta = 0
        else:
            if off + 2 > len(blob):
                raise TtfError("字形 %d 的 y 坐标（2 字节 delta）数据不足" % gid)
            delta = struct.unpack_from(">h", blob, off)[0]
            off += 2
        y += delta
        ys.append(y)

    points = [(xs[i], ys[i], bool(flags[i] & _ON_CURVE)) for i in range(num_points)]

    # 按 endPtsOfContours 切分轮廓
    contours = []
    start = 0
    for end_pt in end_pts:
        contours.append(points[start : end_pt + 1])
        start = end_pt + 1
    return contours


# ---------------------------------------------------------------------------
# 二次贝塞尔展平
# ---------------------------------------------------------------------------


def _flatten_contour(points, curve_steps):
    """一条 TrueType 轮廓 -> 闭合折线 [(float, float)]。

    TrueType 规则：相邻两个 off-curve 点隐含一个位于其中点的 on-curve 点；
    每个 off-curve 点 + 前后 on-curve 点构成一段二次贝塞尔，按 curve_steps 细分。
    """
    n = len(points)
    if n == 0:
        return []
    expanded = []
    for i in range(n):
        x, y, on = points[i]
        expanded.append((float(x), float(y), on))
        if not on:
            nx, ny, next_on = points[(i + 1) % n]
            if not next_on:
                # 隐含中点：两个相邻 off-curve 点之间必须有一个 on-curve 点
                expanded.append(((float(x) + float(nx)) / 2.0, (float(y) + float(ny)) / 2.0, True))
    m = len(expanded)
    start = 0
    for i in range(m):
        if expanded[i][2]:
            start = i
            break
    else:
        # 理论不可达（上面已补齐隐含点）；兜底补一个首尾中点
        x0, y0, _ = expanded[0]
        x1, y1, _ = expanded[-1]
        expanded.insert(0, ((x0 + x1) / 2.0, (y0 + y1) / 2.0, True))
        m = len(expanded)
        start = 0

    seq = [expanded[(start + k) % m] for k in range(m)]
    seq.append(seq[0])  # 闭合，末尾回到起点（起点一定是 on-curve）

    poly = [(seq[0][0], seq[0][1])]
    i = 1
    while i < len(seq):
        x, y, on = seq[i]
        if on:
            poly.append((x, y))
            i += 1
            continue
        # off-curve：i+1 必须是 on-curve（展开后保证），构成一段二次贝塞尔
        j = i + 1
        if j >= len(seq) or not seq[j][2]:
            raise TtfError("轮廓内部错误：off-curve 点之后缺少 on-curve 点")
        ex, ey, _eon = seq[j]
        px, py = poly[-1]
        for k in range(1, curve_steps + 1):
            t = k / float(curve_steps)
            mt = 1.0 - t
            # B(t) = (1-t)^2 P0 + 2(1-t)t P1 + t^2 P2
            poly.append(
                (
                    mt * mt * px + 2.0 * mt * t * x + t * t * ex,
                    mt * mt * py + 2.0 * mt * t * y + t * t * ey,
                )
            )
        i += 2

    # 去掉段与段之间重复的顶点，并保证闭合
    cleaned = [poly[0]]
    for point in poly[1:]:
        if point != cleaned[-1]:
            cleaned.append(point)
    if len(cleaned) == 1:
        cleaned.append(cleaned[0])
    elif cleaned[-1] != cleaned[0]:
        cleaned.append(cleaned[0])
    return cleaned
