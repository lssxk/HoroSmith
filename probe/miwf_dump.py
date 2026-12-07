#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""resource.bin 全量解析：按 uid 的 type 分流（2=Image 单图, 3=ImageArray 图集），图像解码为 PNG"""
import sys, os, struct
from miwf_rle import (decode_single_image, decode_image_list, rgba_from_raw,
                      write_png, SIGN_INDEX256, SIGN_GRAY, SIGN_INDEX16)

T_IDX = 0x280          # 索引表起点
ENTRY = 16             # {off:u32, size:u32, uid(u8 id,u8 0,u8 0,u8 type):u32, rsv:u32}


def parse_index(b):
    ents = []
    for i in range(64):
        e = T_IDX + ENTRY * i
        if e + ENTRY > len(b):
            break
        off, sz = struct.unpack('<II', b[e:e + 8])
        uid = b[e + 8:e + 12]
        rid, rtype = uid[0], uid[3]
        if off == 0 or sz == 0 or off + sz > len(b):
            continue
        ents.append(dict(idx=i, ent=e, off=off, size=sz, id=rid, type=rtype))
    return ents


def name_of(e):
    return {2: 'Image', 3: 'ImageArray', 7: 'ImageNumber', 9: 'Widget'}.get(e['type'], f"t{e['type']}")


def main(path, outdir):
    b = open(path, 'rb').read()
    os.makedirs(outdir, exist_ok=True)
    ents = parse_index(b)
    print(f"{path}  size={len(b)}  索引条目={len(ents)}")
    for e in ents:
        off, sz, t = e['off'], e['size'], e['type']
        tag = f"{name_of(e)}{e['id']}"
        try:
            if t == 2:
                w, h, sign, bpp, raw = decode_single_image(b[off:off + sz])
                image = w * h
                ok = len(raw) == (1024 + image) or len(raw) == image * (4 if sign in (0x00, 0x05) else 1)
                png = os.path.join(outdir, f"{e['idx']:03d}_{tag}_{w}x{h}.png")
                rgba = rgba_from_raw(w, h, sign, raw)
                write_png(png, w, h, rgba)
                print(f"  [{e['idx']:02d}] {tag:14s} off=0x{off:06X} sz={sz:6d} sign=0x{sign:02X} {w}x{h} raw={len(raw)} -> {os.path.basename(png)}")
            elif t == 3:
                w, h, sign, cnt, raws = decode_image_list(b[off:off + sz])
                for k, raw in enumerate(raws):
                    png = os.path.join(outdir, f"{e['idx']:03d}_{tag}_{k:02d}_{w}x{h}.png")
                    rgba = rgba_from_raw(w, h, sign, raw)
                    write_png(png, w, h, rgba)
                print(f"  [{e['idx']:02d}] {tag:14s} off=0x{off:06X} sz={sz:6d} sign=0x{sign:02X} {w}x{h} n={cnt} raw/each={len(raws[0]) if raws else 0}")
            else:
                print(f"  [{e['idx']:02d}] {tag:14s} off=0x{off:06X} sz={sz:6d} (配置/控件，未解码)")
        except Exception as ex:
            print(f"  [{e['idx']:02d}] {tag:14s} off=0x{off:06X} sz={sz:6d} 失败 {ex}")


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'out_img')
