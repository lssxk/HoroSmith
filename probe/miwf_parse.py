#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
resource.bin（vela / miwf 表盘包）全结构解析器 —— 格式口径来自本地逆向记录 probe/resource-bin-逆向记录.md（已脱敏），仅保留算法事实
用法：  python3 miwf_parse.py <resource.bin> [输出目录]

结构（现场验证自 3 个真实包）：
  0x00  168B 文件头
        [0:4]   5A A5 34 12
        [16:20] aod_flag1 = 0x800
        [28:30] face_count  (2 = 普通面 + AOD 面)
        [30:32] aod 标志   (0x24)
        [32:36] preview_offset = 属性区起点 = 预览图起点
        [40:49] wf_id (ASCII, 9 字符)
        [104:]  wf_name (UTF-8)
  0xA8  88B  面0头 / 0x100 88B AOD 面头
        每 88B = 10 组 (u16 count, u32 offset)，从 +8 起每 8 字节一组：
          sec0 元素定义  sec1(预留)  sec2 单图  sec3 图集  sec4 动画
          sec5 js 文件   sec6(预留)  sec7 控件  sec8(预留)  sec9 追加控件
  各 sec 由 count × 16B 记录组成：
        记录 = {key:u32, 0:u32, offset:u32, size:u32}
        key = type<<24 | index ，type: 0=元素定义 2=Image 3=ImageArray 7=Widget 9=Widget(追加)
  属性/控件 blob 区：preview_offset 之前
  preview_offset 起：预览图（一个单图块）
  其后：全部 Image / ImageArray 数据块，按 key 索引
"""
import sys, os, struct
from miwf_rle import decode_single_image, decode_image_list, rgba_from_raw, write_png

FACES = (0xA8, 0x100)
SEC_NAMES = ["sec0元素", "sec1", "sec2单图", "sec3图集", "sec4动画", "sec5js", "sec6", "sec7控件", "sec8", "sec9追加"]
TYPE_NAMES = {0: "Element", 2: "Image", 3: "ImageArray", 7: "Widget", 9: "WidgetAdd"}


def rd(b, o, n):
    return b[o:o + n]


def u16(b, o): return struct.unpack('<H', b[o:o + 2])[0]
def u32(b, o): return struct.unpack('<I', b[o:o + 4])[0]


def parse_header(b):
    h = dict(magic=b[0:4].hex(), aod_flag1=u32(b, 16), face_count=u16(b, 28),
             aod=u16(b, 30), preview_off=u32(b, 32), wf_id=b[40:49].decode('ascii', 'replace'),
             wf_name=b[104:128].split(b'\x00')[0].decode('utf-8', 'replace'), size=len(b))
    return h


def parse_face(b, base):
    secs = []
    for i in range(10):
        o = base + 8 + 8 * i          # 每组 = {u16 count, u16 pad, u32 offset}
        secs.append((u16(b, o), u32(b, o + 4)))
    return secs


def parse_records(b, off, n):
    out = []
    for k in range(n):
        e = off + 16 * k
        key, zero, doff, dsz = struct.unpack('<IIII', b[e:e + 16])
        out.append(dict(key=key, type=(key >> 24) & 0xFF, index=key & 0xFFFFFF,
                        off=doff, size=dsz, rec=e))
    return out


def main(path, outdir=None):
    b = open(path, 'rb').read()
    h = parse_header(b)
    print(f"文件 {path}  size={h['size']}")
    print(f"  魔数={h['magic']} aod_flag1={h['aod_flag1']} face_count={h['face_count']} aod=0x{h['aod']:x}")
    print(f"  preview_offset=0x{h['preview_off']:x}  wf_id={h['wf_id']}  name={h['wf_name']}")
    for fi, fb in enumerate(FACES):
        secs = parse_face(b, fb)
        print(f"  面{fi} @0x{fb:x}: " + " ".join(f"{SEC_NAMES[i]}={n}@0x{off:x}" for i, (n, off) in enumerate(secs) if n))
        for si, (n, off) in enumerate(secs):
            if n == 0 or si in (1, 6, 8):
                continue
            recs = parse_records(b, off, n)
            kinds = sorted({r['type'] for r in recs})
            print(f"     {SEC_NAMES[si]}: n={n} @0x{off:x} 类型={[TYPE_NAMES.get(k,k) for k in kinds]}")
    # 汇总所有图像资源（两面的 sec2/sec3 均收集）
    imgs = []
    for fi, fb in enumerate(FACES):
        secs = parse_face(b, fb)
        for si in (2, 3):
            n, off = secs[si]
            for r in parse_records(b, off, n):
                r['face'] = fi
                imgs.append(r)
    print(f"  图像资源 {len(imgs)} 个")
    if outdir:
        os.makedirs(outdir, exist_ok=True)
    ok = 0
    for r in imgs:
        try:
            if r['type'] == 2:
                w, hh, sign, bpp, raw = decode_single_image(b[r['off']:r['off'] + r['size']])
                expect = (1024 + w * hh) if sign == 0x10 else w * hh
                good = len(raw) == expect
                if outdir and good:
                    rgba = rgba_from_raw(w, hh, sign, raw)
                    write_png(os.path.join(outdir, f"f{r['face']}_{r['key']:08x}_{w}x{hh}.png"), w, hh, rgba)
            elif r['type'] == 3:
                w, hh, sign, cnt, raws = decode_image_list(b[r['off']:r['off'] + r['size']])
                expect = (1024 + w * hh) if sign == 0x10 else w * hh
                good = all(len(x) == expect for x in raws)
                if outdir and good:
                    for k, raw in enumerate(raws):
                        rgba = rgba_from_raw(w, hh, sign, raw)
                        write_png(os.path.join(outdir, f"f{r['face']}_{r['key']:08x}_{k:02d}_{w}x{hh}.png"), w, hh, rgba)
            else:
                continue
            ok += 1 if good else 0
            print(f"    {TYPE_NAMES.get(r['type'],r['type'])}{r['index']:3d} face{r['face']} @0x{r['off']:06x} sz={r['size']:7d} sign=0x{sign:02X} {w}x{hhh}" if False else
                  f"    {TYPE_NAMES.get(r['type'],r['type'])}{r['index']:3d} face{r['face']} @0x{r['off']:06x} sz={r['size']:7d} sign=0x{sign:02X} {w}x{hh} 解码{'OK' if good else '失败'}")
        except Exception as ex:
            print(f"    {TYPE_NAMES.get(r['type'],r['type'])}{r['index']} @0x{r['off']:06x} 解析失败 {ex}")
    print(f"  图像解码 {ok}/{len(imgs)} 正常")


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
