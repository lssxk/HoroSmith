# SPDX-License-Identifier: GPL-3.0-or-later
"""压缩层：RLEv20 编解码。

依据（独立实现，仅使用公开格式描述，见 docs/ 与 probe/resource-bin-逆向记录.md §5）：
  b & 0x80 != 0  -> 字面量段：count = b & 0x7F，后跟 count 个字节
  b & 0x80 == 0  -> 重复段：count = b & 0x7F，后跟 1 个字节，重复 count 次
  编码端仅在「连续 >=3 个相同」时使用重复段；单段上限 127。
"""

MAGIC_BYTES = b"\xE0\x21\xA5\x5A"   # 0x5AA521E0


def rle_v20_decode(data: bytes, raw_len: int | None = None) -> bytes:
    out = bytearray()
    i, n = 0, len(data)
    while i < n:
        b = data[i]
        i += 1
        cnt = b & 0x7F
        if b & 0x80:
            out += data[i:i + cnt]
            i += cnt
        else:
            if i >= n:
                break
            out += bytes((data[i],)) * cnt
            i += 1
        if raw_len is not None and len(out) >= raw_len:
            break
    return bytes(out)


def rle_v20_encode(raw: bytes) -> bytes:
    out = bytearray()
    i, n = 0, len(raw)
    while i < n:
        # 重复段：>=3 个相同
        if i + 2 < n and raw[i] == raw[i + 1] == raw[i + 2]:
            run = 1
            while run < 127 and i + run < n and raw[i + run] == raw[i]:
                run += 1
            out += bytes((run, raw[i]))
            i += run
            continue
        # 字面量段：到下一个 3 连相同之前，最多 127
        lit = 1
        while lit < 127 and i + lit < n:
            j = i + lit
            if j + 2 < n and raw[j] == raw[j + 1] == raw[j + 2]:
                break
            lit += 1
        out += bytes((0x80 | lit,))
        out += raw[i:i + lit]
        i += lit
    return bytes(out)


# ---------------------------------------------------------------------------
# 其他设备族的压缩变体 —— v1 不实现，仅登记接口（见 devices/README.md）
# RLEv10：以 (count, 字节对) 为单元，2/3/4 字节一组
# RLEv11：以 (count, 4 字节块) 为单元，高位=重复
# 接入某机型时：在 profiles/devices.json 里把 rle 改成 "v10"/"v11"，再补齐这两个函数。
# ---------------------------------------------------------------------------
def rle_v10_decode(data: bytes, raw_len: int, bpp: int) -> bytes:
    raise NotImplementedError("RLEv10 尚未实现（手环 8/9 之外的族，见 devices/README.md）")


def rle_v11_decode(data: bytes, raw_len: int, bpp: int) -> bytes:
    raise NotImplementedError("RLEv11 尚未实现（如手环 7 Pro，见 devices/README.md）")
