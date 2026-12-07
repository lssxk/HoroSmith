# SPDX-License-Identifier: GPL-3.0-or-later
"""最小 PNG 编解码：8 位、非隔行、color type 2(RGB)/6(RGBA)、filter 0..4。

只解决「读一张源图 -> 拿到 RGBA 字节」和「把 RGBA 存成一张图」两件事，
不追求完整 PNG 支持（不支持 16 位 / 调色板 / 16-bit / 隔行 / APNG）。
纯标准库（zlib + struct）。

对外接口：
    write_png(path, w, h, rgba) -> None
    read_png(path) -> (w, h, rgba)
另有两个便于自测的字节版（不落盘）：
    write_png_bytes(w, h, rgba) -> bytes
    read_png_bytes(data) -> (w, h, rgba)
"""
import struct
import zlib

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

_IHDR = b"IHDR"
_IDAT = b"IDAT"
_IEND = b"IEND"


class PngError(Exception):
    """PNG 读写失败（格式不支持 / 数据损坏 / 输入不是 PNG）"""


# ---------------------------------------------------------------------------
# 写
# ---------------------------------------------------------------------------
def _chunk(tag, data):
    return (struct.pack(">I", len(data)) + tag + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))


def write_png_bytes(w, h, rgba):
    """RGBA 字节 -> PNG 字节流（filter 0，RGBA=color type 6）。"""
    w = int(w)
    h = int(h)
    if w <= 0 or h <= 0:
        raise PngError(f"宽高必须为正，收到 {w}x{h}")
    if len(rgba) != w * h * 4:
        raise PngError(f"RGBA 字节数 {len(rgba)} 与 w×h×4={w * h * 4} 不符")
    rows = b"".join(b"\x00" + rgba[y * w * 4:(y + 1) * w * 4] for y in range(h))
    out = [PNG_SIGNATURE,
           _chunk(_IHDR, struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)),
           _chunk(_IDAT, zlib.compress(rows, 6)),
           _chunk(_IEND, b"")]
    return b"".join(out)


def write_png(path, w, h, rgba):
    """写一张 8 位 RGBA PNG。"""
    data = write_png_bytes(w, h, rgba)
    with open(path, "wb") as f:
        f.write(data)


# ---------------------------------------------------------------------------
# 读
# ---------------------------------------------------------------------------
def _paeth(a, b, c):
    p = a + b - c
    pa = p - a
    if pa < 0:
        pa = -pa
    pb = p - b
    if pb < 0:
        pb = -pb
    pc = p - c
    if pc < 0:
        pc = -pc
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _unfilter(raw, w, h, bpp):
    """逐行还原 PNG filter（0=None 1=Sub 2=Up 3=Average 4=Paeth）。"""
    stride = w * bpp
    need = h * (stride + 1)
    if len(raw) < need:
        raise PngError(f"IDAT 解出的数据不足：{len(raw)} < {need}")
    out = bytearray(h * stride)
    prev = bytearray(stride)
    pos = 0
    for y in range(h):
        ft = raw[pos]
        pos += 1
        line = bytearray(raw[pos:pos + stride])
        pos += stride
        if ft == 0:
            pass
        elif ft == 1:                       # Sub
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 0xFF
        elif ft == 2:                       # Up
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif ft == 3:                       # Average
            for i in range(stride):
                left = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif ft == 4:                       # Paeth
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + _paeth(a, b, c)) & 0xFF
        else:
            raise PngError(f"不支持 PNG filter 类型 {ft}（只支持 0..4）")
        out[y * stride:(y + 1) * stride] = line
        prev = line
    return out


def _rgb_to_rgba(rgb, px):
    """RGB -> RGBA（A 补 255），用带步长切片做 C 级搬运。"""
    rgba = bytearray(px * 4)
    rgba[0::4] = rgb[0::3]
    rgba[1::4] = rgb[1::3]
    rgba[2::4] = rgb[2::3]
    rgba[3::4] = b"\xff" * px
    return bytes(rgba)


def read_png_bytes(data):
    """PNG 字节流 -> (w, h, rgba)。"""
    data = bytes(data)
    if not data.startswith(PNG_SIGNATURE):
        raise PngError("不是 PNG 文件（文件签名不是 \\x89PNG\\r\\n\\x1a\\n）")
    pos = len(PNG_SIGNATURE)
    ihdr = None
    idat = []
    seen_iend = False
    while pos + 8 <= len(data):
        (length,) = struct.unpack_from(">I", data, pos)
        tag = data[pos + 4:pos + 8]
        body_start = pos + 8
        body_end = body_start + length
        if body_end + 4 > len(data):
            raise PngError(f"PNG 数据被截断（{tag!r} 块声明长度 {length}）")
        body = data[body_start:body_end]
        crc = struct.unpack_from(">I", data, body_end)[0]
        if (zlib.crc32(tag + body) & 0xFFFFFFFF) != crc:
            raise PngError(f"PNG 块 {tag.decode('ascii', 'replace')} CRC 校验失败")
        pos = body_end + 4
        if tag == _IHDR:
            if length != 13:
                raise PngError(f"IHDR 长度应为 13，实际 {length}")
            ihdr = struct.unpack(">IIBBBBB", body)
        elif tag == _IDAT:
            idat.append(body)
        elif tag == _IEND:
            seen_iend = True
            break
        # 其余块（gAMA/pHYs/tEXt/iCCP/PLTE…）一律跳过
    if ihdr is None:
        raise PngError("PNG 缺少 IHDR 块")
    if not seen_iend:
        raise PngError("PNG 缺少 IEND 块（文件可能被截断）")
    if not idat:
        raise PngError("PNG 缺少 IDAT 块（没有图像数据）")
    w, h, depth, ctype, comp, filt, interlace = ihdr
    if w <= 0 or h <= 0:
        raise PngError(f"IHDR 宽高非法：{w}x{h}")
    if depth != 8:
        raise PngError(f"不支持 bit depth {depth}（仅支持 8 位）")
    if ctype not in (2, 6):
        raise PngError(f"不支持 color type {ctype}（仅支持 2=RGB / 6=RGBA）")
    if comp != 0:
        raise PngError(f"不支持的压缩方法 {comp}（仅支持 0）")
    if filt != 0:
        raise PngError(f"不支持的 filter 方法 {filt}（仅支持 0）")
    if interlace != 0:
        raise PngError(f"不支持隔行扫描（interlace={interlace}）")
    try:
        raw = zlib.decompress(b"".join(idat))
    except zlib.error as e:
        raise PngError(f"IDAT 解压失败：{e}") from None
    bpp = 4 if ctype == 6 else 3
    px = w * h
    img = _unfilter(raw, w, h, bpp)
    if len(img) < px * bpp:
        raise PngError("PNG 像素数据不足")
    if bpp == 4:
        return w, h, bytes(img[:px * 4])
    return w, h, _rgb_to_rgba(img[:px * 3], px)


def read_png(path):
    """读一张 8 位非隔行 PNG -> (w, h, rgba)。"""
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError as e:
        raise PngError(f"打不开 PNG 文件 {path}：{e}") from None
    return read_png_bytes(data)
