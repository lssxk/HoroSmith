#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""编解码自测：解码 -> 重编码 -> 再解码，验证两向一致（不要求与原流字节相同）"""
import struct, sys
from miwf_rle import rle_decode_v20, rle_encode_v20, decode_single_image, decode_image_list, MAGIC_BYTES

def check_block(block, tag):
    sign = block[0]
    if sign not in (0x10, 0x0E, 0x09, 0x00, 0x05):
        return None
    # 单图
    try:
        w, h, sg, bpp, raw = decode_single_image(block)
    except Exception:
        return None
    re = rle_encode_v20(raw)
    body = MAGIC_BYTES + struct.pack('<I', (len(raw) << 4) | (bpp & 0x0F)) + re
    newblock = block[:12] + body
    w2, h2, sg2, bpp2, raw2 = decode_single_image(newblock)
    return dict(tag=tag, w=w, h=h, raw=len(raw), re=len(re), sym=(raw2 == raw))

def main(paths):
    for p in paths:
        b = open(p, 'rb').read()
        # 复用一个简单方式：扫描所有 (magic) 出现位置
        pos = 0; total = 0; bad = 0; gains = []
        while True:
            i = b.find(MAGIC_BYTES, pos)
            if i < 0: break
            pos = i + 1
            # 块头在 magic 前 12 字节
            st = i - 12
            if st < 0: continue
            blk = b[st:i + 4 + 4 + 1]
            meta = struct.unpack('<I', b[i + 4:i + 8])[0]
            rawlen = meta >> 4
            # 重新定位整个块（用解码器试）
            try:
                w, h, sg, bpp, raw = decode_single_image(b[st:st + 12 + 8 + 400000])
            except Exception:
                # 尝试 image list 里的小图：magic 前 12 字节不是块头
                continue
            total += 1
            re = rle_encode_v20(raw)
            body = MAGIC_BYTES + struct.pack('<I', (len(raw) << 4) | (bpp & 0x0F)) + re
            nb = b[st:st + 12] + body
            _, _, _, _, raw2 = decode_single_image(nb)
            if raw2 != raw:
                bad += 1
                print(f"  不一致 @0x{st:06X} {w}x{h}")
            gains.append((len(raw), len(re)))
        print(f"{p}: 校验 {total} 段，不一致 {bad}，原始={sum(x[0] for x in gains)} 重编码={sum(x[1] for x in gains)}")

if __name__ == '__main__':
    main(sys.argv[1:] or ['watchface/resource.bin', 'watchface2/resource.bin', 'watchface3/resource.bin'])
