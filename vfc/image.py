# SPDX-License-Identifier: GPL-3.0-or-later
"""图像层：单图块 / 图集块的读写。

单图块布局（与真实包逐字节验证过，见 probe/resource-bin-逆向记录.md §4）：
    [0]      sign     0x10=索引256 0x0E=灰度 0x09=索引16 0x00/0x05=真彩
    [1][2]   bpp 标志 (4/8)
    [3]      0
    [4:6]    w  u16
    [6:8]    h  u16
    [8:12]   body_len = 8 + 压缩流长度
    [12:16]  magic 0x5AA521E0
    [16:20]  meta = (rawLen << 4) | bpp
    [20:]    RLEv20 流（解出来是 palette + 索引面）

图集块：sign,count,4,0 | w,h | body_len | N×u32 长度 | N 段 (8B 头 + RLE)

索引256 的编码（调色板 + 索引面）见 vfc.quant：中位切分 + Floyd–Steinberg 抖动。
"""
from . import quant as _quant
from .rle import MAGIC_BYTES, rle_v20_decode, rle_v20_encode

SIGN_INDEX256 = 0x10
SIGN_GRAY = 0x0E
SIGN_INDEX16 = 0x09
SIGN_TRUE32 = 0x00
SIGN_TRUE24 = 0x05

PALETTE_BYTES = 1024   # 256 × 4


class BlockError(Exception):
    pass


def decode_single(block: bytes) -> dict:
    """解一个单图块 -> dict(w,h,sign,bpp,raw)"""
    if len(block) < 20:
        raise BlockError("块太短")
    sign = block[0]
    w = int.from_bytes(block[4:6], "little")
    h = int.from_bytes(block[6:8], "little")
    body_len = int.from_bytes(block[8:12], "little")
    body = block[12:12 + body_len]
    if body[:4] != MAGIC_BYTES:
        # 未压缩块：body 本身就是 raw（无 magic / 无 meta / 无 RLE）
        # indexed8 时 body = 1024B BGRA 调色板 + w*h 索引字节。
        # 判定依据见 samples/O62/README.md §3.1（[1]=0x00 表示未压缩）。
        exp = expected_raw_len(w, h, sign)
        if len(body) != exp:
            raise BlockError(
                f"未压缩块长度 {len(body)} ≠ 期望 {exp}（sign=0x{sign:02X} {w}x{h}）")
        return dict(w=w, h=h, sign=sign, bpp=block[1], raw=body,
                    raw_len=len(body), compressed=False)
    meta = int.from_bytes(body[4:8], "little")
    raw_len, bpp = meta >> 4, meta & 0x0F
    raw = rle_v20_decode(body[8:], raw_len)
    return dict(w=w, h=h, sign=sign, bpp=bpp, raw=raw, raw_len=raw_len,
                compressed=True)


def decode_list(block: bytes) -> dict:
    """解一个图集块 -> dict(w,h,sign,count,raws)

    两种变体（`[2]` 是压缩标志，与单图块 `[1]` 对应）：
    - `[2]!=0` 压缩：`[12:]` 是 count×u32 长度表，随后 count 段（各 8B 头 + RLE）
    - `[2]==0` 未压缩：**无长度表**，随后 count 段定长，每段 = expected_raw_len(w,h,sign)
      （indexed8 时每段自带 1024B BGRA 调色板，即 1024 + w*h）
    """
    sign = block[0]
    count = block[1]
    w = int.from_bytes(block[4:6], "little")
    h = int.from_bytes(block[6:8], "little")
    body_len = int.from_bytes(block[8:12], "little")
    if block[2] == 0:
        seglen = expected_raw_len(w, h, sign)
        if seglen <= 0 or body_len != seglen * count:
            raise BlockError(
                f"未压缩图集长度不符：body_len={body_len} ≠ {seglen}×{count}")
        pos = 12
        raws = [block[pos + i * seglen: pos + (i + 1) * seglen] for i in range(count)]
        return dict(w=w, h=h, sign=sign, count=count, raws=raws,
                    compressed=False, seglen=seglen)
    lens = [int.from_bytes(block[12 + 4 * i:16 + 4 * i], "little") for i in range(count)]
    pos = 12 + 4 * count
    raws = []
    for ln in lens:
        seg = block[pos:pos + ln]
        if seg[:4] != MAGIC_BYTES:
            raise BlockError("图集内 magic 不匹配")
        meta = int.from_bytes(seg[4:8], "little")
        raws.append(rle_v20_decode(seg[8:], meta >> 4))
        pos += ln
    return dict(w=w, h=h, sign=sign, count=count, raws=raws, compressed=True)


def expected_raw_len(w: int, h: int, sign: int) -> int:
    px = w * h
    if sign == SIGN_INDEX256:
        return PALETTE_BYTES + px
    if sign == SIGN_GRAY:
        return px
    if sign == SIGN_INDEX16:
        return 64 + px // 2 if px % 2 == 0 else 64 + px // 2 + 1
    return px * 4


def raw_to_rgba(w: int, h: int, sign: int, raw: bytes) -> bytes:
    """还原成 RGBA（palette 顺序 BGRA，源实现 writeImageIndex256）"""
    px = w * h
    out = bytearray(px * 4)
    if sign == SIGN_INDEX256:
        pal = raw[:PALETTE_BYTES]
        idx = raw[PALETTE_BYTES:PALETTE_BYTES + px]
        for k, v in enumerate(idx):
            b, g, r, a = pal[v * 4:v * 4 + 4]
            out[k * 4:k * 4 + 4] = bytes((r, g, b, a))
    elif sign == SIGN_GRAY:
        for k, v in enumerate(raw[:px]):
            out[k * 4:k * 4 + 4] = bytes((v, v, v, 255))
    elif sign == SIGN_INDEX16:
        pal = raw[:64]
        nib = raw[64:]
        for k in range(px):
            v = (nib[k // 2] >> (4 if k % 2 == 0 else 0)) & 0x0F
            b, g, r, a = pal[v * 4:v * 4 + 4]
            out[k * 4:k * 4 + 4] = bytes((r, g, b, a))
    else:
        for k in range(px):
            b, g, r, a = raw[k * 4:k * 4 + 4]
            out[k * 4:k * 4 + 4] = bytes((r, g, b, a))
    return bytes(out)


def quantize_index256(rgba: bytes, w=None, h=None,
                      max_colors: int = 255, dither = "none") -> bytes:
    """RGBA -> 索引块 raw（palette 1024B + w*h 索引面），直接喂给 RLEv20。

    调色板条目顺序 B G R A；0 号留给全透明，只有 **a == 0** 的像素映射到 0 号
    （a > 0 的半透明像素保留自己的 alpha，设备侧调色板本来就是 BGRA 4 通道）。
    a>0 颜色数 <= max_colors 时走精确调色板（无损）；否则中位切分（4D 含 alpha）。

    默认 `dither="none"`：表盘图多为扁平图形，抖动会让 RLE 体积变大、逐像素误差
    变差（只换到块平均误差更小）；需要抗渐变色带时显式传 `dither="fs"`。
    实现见 `vfc.quant`（纯标准库）。

    兼容旧签名 `quantize_index256(rgba, max_colors=255)`：只给 w 不给 h 时把 w
    当 max_colors，宽高退化为 (像素数, 1)（旧实现不需要宽高）。
    """
    if h is None:
        if w is not None:
            max_colors = w
        px = len(rgba) // 4
        w, h = px, 1
    if w is None:
        raise ValueError("quantize_index256 需要宽 w")
    return _quant.quantize_index256(bytes(rgba), int(w), int(h),
                                    max_colors=max_colors, dither=dither)


def encode_single(w: int, h: int, sign: int, raw: bytes, sign_flag_1: int = 4) -> bytes:
    """打包成单图块（encode 侧，与 decode_single 对偶）"""
    bpp = 1 if sign in (SIGN_INDEX256, SIGN_GRAY) else (2 if sign == SIGN_TRUE24 else 4)
    comp = rle_v20_encode(raw)
    header12 = bytes((sign, sign_flag_1, 0, 0)) + \
        w.to_bytes(2, "little") + h.to_bytes(2, "little") + \
        (8 + len(comp)).to_bytes(4, "little")
    body = MAGIC_BYTES + ((len(raw) << 4) | bpp).to_bytes(4, "little") + comp
    return header12 + body
