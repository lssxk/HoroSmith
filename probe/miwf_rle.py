#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
miwf / vela 表盘 resource.bin 图像块编解码。格式口径来自本地逆向记录 probe/resource-bin-逆向记录.md（已脱敏），仅保留算法事实

单图块：
  [0] sign u8 (0x10=index256,0x0E=gray,0x09=index16,0x00/0x05=真彩)
  [1] bpp 标志(4/8) [2] 同义 [3] 0
  [4:6] w u16  [6:8] h u16  [8:12] body_len u32
  [12:16] magic = 5AA521E0 (字节 E0 21 A5 5A)
  [16:20] meta = (rawLen << 4) | bpp
  [20:] RLEv20
图像数组块：
  [0]sign [1]count [2]4 [3]0 [4:6]w [6:8]h [8:12]body_len
  [12:12+4N] N 个 u32 各图字节数；随后 N 段 (8字节 magic+meta) + RLEv20
RLEv20： b&0x80!=0 => 字面量 count=b&0x7F 后跟 count 字节；否则重复 count 次紧跟的 1 字节
"""
MAGIC_BYTES = b"\xE0\x21\xA5\x5A"
SIGN_INDEX256, SIGN_GRAY, SIGN_INDEX16, SIGN_TRUE, SIGN_JPG = 0x10, 0x0E, 0x09, 0x00, 0x05


def rle_decode_v20(data, raw_len=None):
    out = bytearray(); i = 0; n = len(data)
    while i < n:
        b = data[i]; i += 1
        cnt = b & 0x7F
        if b & 0x80:
            out += data[i:i + cnt]; i += cnt
        else:
            if i >= n: break
            out += bytes([data[i]]) * cnt; i += 1
        if raw_len is not None and len(out) >= raw_len: break
    return bytes(out)


def rle_encode_v20(raw):
    out = bytearray(); i = 0; n = len(raw)
    while i < n:
        if i + 2 < n and raw[i] == raw[i + 1] == raw[i + 2]:
            run = 1
            while run < 127 and i + run < n and raw[i + run] == raw[i]: run += 1
            out += bytes([run & 0x7F, raw[i]]); i += run
        else:
            lit = 1
            while lit < 127 and i + lit < n:
                j = i + lit
                if j + 2 < n and raw[j] == raw[j + 1] == raw[j + 2]: break
                lit += 1
            out += bytes([0x80 | lit]); out += raw[i:i + lit]; i += lit
    return bytes(out)


def decode_single_image(block):
    sign = block[0]
    w = int.from_bytes(block[4:6], "little"); h = int.from_bytes(block[6:8], "little")
    body_len = int.from_bytes(block[8:12], "little")
    body = block[12:12 + body_len]
    if body[:4] != MAGIC_BYTES: raise ValueError("no magic at +12")
    meta = int.from_bytes(body[4:8], "little")
    raw_len = meta >> 4; bpp = meta & 0x0F
    raw = rle_decode_v20(body[8:], raw_len)
    return w, h, sign, bpp, raw


def decode_image_list(block):
    """返回 (w,h,sign,count, [raw...])"""
    sign = block[0]; count = block[1]
    w = int.from_bytes(block[4:6], "little"); h = int.from_bytes(block[6:8], "little")
    lens = [int.from_bytes(block[12 + 4 * i:16 + 4 * i], "little") for i in range(count)]
    pos = 12 + 4 * count
    raws = []
    for L in lens:
        seg = block[pos:pos + L]
        meta = int.from_bytes(seg[4:8], "little")
        raw = rle_decode_v20(seg[8:], meta >> 4)
        raws.append(raw); pos += L
    return w, h, sign, count, raws


def rgba_from_raw(w, h, sign, raw):
    px = w * h; out = bytearray(px * 4)
    if sign == SIGN_INDEX256:
        pal = raw[:1024]; idx = raw[1024:1024 + px]
        for k, v in enumerate(idx):
            b, g, r, a = pal[v * 4:v * 4 + 4]
            out[k * 4:k * 4 + 4] = bytes([r, g, b, a])
    elif sign == SIGN_GRAY:
        for k, v in enumerate(raw[:px]):
            out[k * 4:k * 4 + 4] = bytes([v, v, v, 255])
    elif sign == SIGN_INDEX16:
        pal = raw[:64]; nib = raw[64:]
        for k in range(px):
            v = (nib[k // 2] >> (4 if k % 2 == 0 else 0)) & 0x0F
            b, g, r, a = pal[v * 4:v * 4 + 4]
            out[k * 4:k * 4 + 4] = bytes([r, g, b, a])
    else:
        for k in range(px):
            b, g, r, a = raw[k * 4:k * 4 + 4]
            out[k * 4:k * 4 + 4] = bytes([r, g, b, a])
    return bytes(out)


def write_png(path, w, h, rgba):
    import zlib, struct
    raw = b"".join(b"\x00" + rgba[y * w * 4:(y + 1) * w * 4] for y in range(h))
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    open(path, "wb").write(png)


if __name__ == "__main__":
    import sys
    path = sys.argv[1] if len(sys.argv) > 1 else "watchface/resource.bin"
    b = open(path, "rb").read()
    print("size", len(b), "hdr[0x20]=", hex(int.from_bytes(b[0x20:0x24], "little")))
    for i in range(36):
        e = 0x280 + 16 * i
        if e + 16 > len(b): break
        off, sz, uid, _ = (int.from_bytes(b[e + 4 * k:e + 4 * k + 4], "little") for k in range(4))
        if off == 0 or sz == 0: continue
        sig = b[off]
        try:
            if sig in (SIGN_INDEX256, SIGN_GRAY, SIGN_INDEX16, SIGN_TRUE, SIGN_JPG):
                w, h, sign, bpp, raw = decode_single_image(b[off:off + sz])
                print(f"@{e:04x} off=0x{off:06X} sz={sz:5d} sign=0x{sign:02X} {w}x{h} bpp={bpp} raw={len(raw)} expect={w*h} {'OK' if len(raw)==w*h else 'MISMATCH'}")
            else:
                w, h, sign, cnt, raws = decode_image_list(b[off:off + sz])
                print(f"@{e:04x} off=0x{off:06X} sz={sz:5d} LIST sign=0x{sign:02X} {w}x{h} n={cnt} raw0={len(raws[0]) if raws else 0}")
        except Exception as ex:
            print(f"@{e:04x} off=0x{off:06X} sz={sz} sig=0x{sig:02X} 失败 {ex}")
