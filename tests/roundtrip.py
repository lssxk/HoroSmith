# SPDX-License-Identifier: GPL-3.0-or-later
"""M1 回环测试：把 docs/m1-interface.md §3.1 的 6 条验收做成可重复执行的脚本。

用法：
    python3 tests/roundtrip.py                  # 默认扫 samples/**/*.bin
    python3 tests/roundtrip.py a.bin b.bin      # 指定包（也可以指向 /tmp 里造的文件）
    python3 tests/roundtrip.py --no-quant       # 跳过量化往返（quant 未就绪时跑得快）
    python3 tests/roundtrip.py --no-boundary    # 跳过 writer 造的边界用例
    python3 tests/roundtrip.py -h               # 看帮助

覆盖（对照 docs/m1-interface.md §3.1）：
    1. 逐字节回环   PackageModel.from_package(Package.from_file(p)).to_bytes() == 原字节
    2. 结构等价     重打包后再解析，face/section/record 的 (key,count,size) 集合一致 + 重打包幂等
    3. RLE 往返     rle_v20_decode(rle_v20_encode(raw), len(raw)) == raw（每个图块 / 图集每帧）
    4. 图像块往返   encode_single -> decode_single 的 w/h/sign/raw 一致（索引/灰度/真彩各有样例）
    5. 量化往返     解码 -> quantize_index256(dither="none") -> raw_to_rgba，逐帧校验：
                    alpha_mae <= 8 且 alpha 加权可见像素 RGB MAE <= 12（quant 未就绪时 SKIP）
                    另有合成 >255 色用例：none 判同上；fs 判 8×8 块平均误差须优于 none
    6. 汇总         `N/M 通过`，任何失败 exit 1

量化度量口径（固定；Kotlin 轨照抄同一口径，见 docs/m1-interface.md §2.3）：
    默认路径 dither="none"，对每一帧（单图 1 帧 / 图集 N 帧）：
    1) alpha_mae        = mean(|a_src - a_q|)，覆盖全部 w*h 个像素            -> 必须 ≤ 8
    2) rgb_mae_visible  = Σ_{a_src>0} w·(|Δr|+|Δg|+|Δb|)/3 ÷ Σ_{a_src>0} w,
                          w = a_src/255（alpha 加权，半透明像素是真实可见内容） -> 必须 ≤ 12
    3) rgb_mae_all      = mean(|Δr|+|Δg|+|Δb|)/3，全像素（含透明像素的 RGB）-> 仅参考打印
    为什么不用 rgb_mae_all 判通过：透明像素的 RGB 与视觉无关，对透明多的图是假阳性；
    但半透明（0<a<255）必须保留 —— O62 实测：sample1 主背景 464×464 有 793 个 0<a<128、
    81296 个 128≤a<255；sample3 的 437×415 主图有 67760 个 0<a<128、22161 个 128≤a<255。
    合成 >255 色用例（覆盖中位切分）：
      * none：判据同 1)/2)，并对旧 RGB332 基线要求改善 ≥ 25%；
      * fs  ：抖动天然会让「像素级 MAE」变差（把量化噪声推给邻居换取局部平均更准），
              所以不用像素级 MAE 判，改判「8×8 块平均误差」：
              块误差 = mean_块 [ (|ΔmeanR| + |ΔmeanG| + |ΔmeanB|) / 3 ]，
              判据 fs 的块误差 < none 的块误差（否则说明抖动实现有 bug）；
              同时打印 fs/none 的 RLE 压缩字节数（抖动显著变大属预期，只观察不设门槛）。
    覆盖率：每包打印「参与帧/总帧 + 失败帧数 + 覆盖像素」，失败列到帧级（记录 key + 帧序号）。

失败输出格式（便于一眼定位）：
    FAIL samples/O62/sample1.bin
           首个不一致偏移 0x0001E8（原长 231414 / 新长 231414）
           位置 Element key=0x00000003 记录块 @0x0001B8 size=32 内 +0x30
           原  0x0001D8: 00 00 ...
           新  0x0001D8: 00 00 ...
"""
import glob
import math
import operator
import os
import random
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import vfc.container as _container                      # noqa: E402
from vfc import image, rle                             # noqa: E402
from vfc.container import NotAPackage, Package          # noqa: E402

FILE_HEADER_LEN = getattr(_container, "FILE_HEADER_LEN", 168)
FACE_BLOCK_LEN = getattr(_container, "FACE_BLOCK_LEN", 160)
FACE_TABLE_AT = getattr(_container, "FACE_TABLE_AT", 0xA8)
RECORD_LEN = getattr(_container, "RECORD_LEN", 16)

TYPE_IMAGE = 2
TYPE_IMAGE_ARRAY = 3

# 量化判据阈值（与 Lead 定稿口径、docs/m1-interface.md §2.3 对齐）
QUANT_ALPHA_MAE_MAX = 8.0      # 逐帧 alpha_mae 上限（覆盖全部像素）
QUANT_RGB_VISIBLE_MAX = 12.0   # 逐帧 alpha 加权「可见像素」RGB MAE 上限
QUANT_FRAME_CAP = 400          # 每个包最多量化多少帧（样本远小于此，超了会打印真实覆盖率）
QUANT_FAIL_DETAIL_MAX = 20     # 失败明细最多列多少帧，其余只报数量


# ---------------------------------------------------------------------------
# 可选依赖：vfc.writer / vfc.quant 由其他同事并行落地，缺失时走 SKIP 而不是崩栈
# ---------------------------------------------------------------------------
try:
    from vfc import writer as _writer
except Exception as _exc:                                  # noqa: BLE001
    _writer = None
    _WRITER_ERR = f"{type(_exc).__name__}: {_exc}"
else:
    _WRITER_ERR = None

try:
    from vfc import quant as _quant
except Exception as _exc:                                  # noqa: BLE001
    _quant = None
    _QUANT_ERR = f"{type(_exc).__name__}: {_exc}"
else:
    _QUANT_ERR = None

PackageModel = getattr(_writer, "PackageModel", None) if _writer is not None else None
quantize_index256 = getattr(_quant, "quantize_index256", None) if _quant is not None else None

HAS_WRITER = PackageModel is not None
HAS_QUANT = quantize_index256 is not None

_SKIPS = {}            # 全局 SKIP 汇总：key = 简短名称，value = 原因
_NOW = time.time


def mark_skip(label, reason):
    """记录并打印一次 SKIP（同一原因只打印一次）。"""
    if label in _SKIPS:
        return
    _SKIPS[label] = reason
    print(f"SKIP {label}：{reason}")


def reason_of(exc):
    return f"{type(exc).__name__}: {exc}"


# ---------------------------------------------------------------------------
# 通用工具
# ---------------------------------------------------------------------------
def all_records(pkg):
    """取全部记录：新实现是 .records 属性，旧实现是 ._records。"""
    recs = getattr(pkg, "records", None)
    if recs is None:
        recs = getattr(pkg, "_records", [])
    return list(recs or [])


def image_records(pkg):
    return [r for r in all_records(pkg) if r.type in (TYPE_IMAGE, TYPE_IMAGE_ARRAY)]


def decode_record(pkg, rec):
    """解一条图像记录：返回 ('image', dict) 或 ('array', dict)。"""
    blob = pkg.blob(rec)
    if rec.type == TYPE_IMAGE:
        return "image", image.decode_single(blob)
    return "array", image.decode_list(blob)


def first_diff(a, b):
    """首个不一致偏移；长度不同且前缀相同时返回较短长度；完全一致返回 -1。"""
    n = min(len(a), len(b))
    for i in range(n):
        if a[i] != b[i]:
            return i
    if len(a) != len(b):
        return n
    return -1


def hexline(data, start, end):
    start = max(0, int(start))
    end = min(len(data), int(end))
    if end <= start:
        return "(空)"
    return " ".join(f"{data[i]:02x}" for i in range(start, end))


def record_at(pkg, off):
    for r in all_records(pkg):
        if r.off <= off < r.off + max(r.size, 1):
            return r
    return None


def describe_offset(pkg, off):
    """把字节偏移翻译成「文件头 / 面块 / 某条记录块」这类人话。"""
    if off < FILE_HEADER_LEN:
        return f"文件头（0x000000-0x{FILE_HEADER_LEN - 1:06X}）"
    for f in pkg.faces:
        at = getattr(f, "at", FACE_TABLE_AT + FACE_BLOCK_LEN * f.index)
        if at <= off < at + FACE_BLOCK_LEN:
            return f"face{f.index} 面块 @0x{at:06X} 内 +0x{off - at:02X}"
    rec = record_at(pkg, off)
    if rec is not None:
        return (f"{getattr(rec, 'name', 'Record')} key=0x{rec.key:08X} "
                f"记录块 @0x{rec.off:06X} size={rec.size} 内 +0x{off - rec.off:02X}")
    pv = getattr(pkg, "preview_off", 0) or 0
    if pv and pv <= off:
        return f"预览图块起 0x{pv:06X} 之后 +0x{off - pv:X}（预览或其后某个块）"
    return None


def byte_diff_detail(raw, got, pkg, span=16):
    """逐字节差异的可定位详情：偏移 + 位置 + 前后 span 字节。"""
    off = first_diff(raw, got)
    if off < 0:
        return []
    details = [f"首个不一致偏移 0x{off:06X}（原长 {len(raw)} / 新长 {len(got)}）"]
    where = describe_offset(pkg, off)
    if where:
        details.append(f"位置 {where}")
    details.append(f"原  0x{max(0, off - span):06X}: {hexline(raw, off - span, off + span)}")
    details.append(f"新  0x{max(0, off - span):06X}: {hexline(got, off - span, off + span)}")
    return details


def raw_diff_detail(want, got, span=8):
    """裸 raw（无容器上下文）的差异详情。"""
    off = first_diff(want, got)
    if off < 0:
        return []
    return [
        f"首个不一致偏移 0x{off:04X}（原长 {len(want)} / 新长 {len(got)}）",
        f"原  0x{max(0, off - span):04X}: {hexline(want, off - span, off + span)}",
        f"新  0x{max(0, off - span):04X}: {hexline(got, off - span, off + span)}",
    ]


def add_fail(st, label, msg, details=()):
    st["fails"].append(f"{label}：{msg}")
    print(f"FAIL {msg}")
    for d in details:
        print(f"       {d}")


def fmt_section_key(k):
    return f"face{k[0]}/{k[1]}"


def fmt_record_key(k):
    return f"face{k[0]}/{k[1]} key=0x{k[2]:08X}"


def diff_maps(name, want, got, fmt_key, limit=8):
    """比较两个 (键 -> 数值) 映射，返回人话差异列表。"""
    problems = []
    changed = sorted(k for k in want if k in got and want[k] != got[k])
    missing = sorted(k for k in want if k not in got)
    extra = sorted(k for k in got if k not in want)
    shown = 0
    for k in changed:
        if shown >= limit:
            break
        problems.append(f"{name} {fmt_key(k)} 原={want[k]} 新={got[k]}")
        shown += 1
    for k in missing:
        if shown >= limit:
            break
        problems.append(f"{name} {fmt_key(k)} 原={want[k]} 新=缺失")
        shown += 1
    for k in extra:
        if shown >= limit:
            break
        problems.append(f"{name} {fmt_key(k)} 原=缺失 新={got[k]}")
        shown += 1
    total = len(changed) + len(missing) + len(extra)
    if total > shown:
        problems.append(f"… {name}共 {total} 处差异（仅列前 {shown} 条）")
    return problems


def section_signature(pkg):
    sig = {}
    for f in pkg.faces:
        for s in f.sections:
            sig[(f.index, s.name)] = s.count
    return sig


def record_signature(pkg):
    sig = {}
    for f in pkg.faces:
        for s in f.sections:
            for r in s.records:
                sig[(f.index, s.name, r.key)] = r.size
    return sig


# ---------------------------------------------------------------------------
# 上下文缓存
# ---------------------------------------------------------------------------
def load_ctx(path):
    ctx = {"path": path, "raw": None, "pkg": None, "err": None, "repacked": None}
    try:
        ctx["raw"] = open(path, "rb").read()
    except OSError as e:
        ctx["err"] = f"读不到文件：{reason_of(e)}"
        return ctx
    try:
        ctx["pkg"] = Package.from_file(path)
    except NotAPackage as e:
        ctx["err"] = f"不是表盘包：{e}"
    except Exception as e:                                 # noqa: BLE001
        ctx["err"] = f"解析异常：{reason_of(e)}"
    return ctx


def new_state():
    return {"fails": [], "skips": []}


# ---------------------------------------------------------------------------
# 1. 逐字节回环
# ---------------------------------------------------------------------------
def section_byte_roundtrip(targets, state, cache):
    if not HAS_WRITER:
        mark_skip("逐字节回环 / 结构等价 / 边界用例",
                  f"vfc.writer.PackageModel 未就绪（{_WRITER_ERR}），见 docs/m1-interface.md §2.2")
        return
    for path in targets:
        st, ctx = state[path], cache[path]
        if ctx["err"]:
            add_fail(st, "逐字节回环", f"{path} {ctx['err']}")
            continue
        try:
            model = PackageModel.from_package(ctx["pkg"])
            got = model.to_bytes()
        except Exception as e:                             # noqa: BLE001
            add_fail(st, "逐字节回环", f"{path} writer 调用异常：{reason_of(e)}")
            continue
        ctx["repacked"] = got
        raw = ctx["raw"]
        if got == raw:
            print(f"OK   {path}  size={len(raw)}  records={len(all_records(ctx['pkg']))}")
            continue
        details = byte_diff_detail(raw, got, ctx["pkg"])
        add_fail(st, "逐字节回环", f"{path} to_bytes() 与原文件不一致", details)


# ---------------------------------------------------------------------------
# 2. 结构等价（重打包后再解析 + 幂等）
# ---------------------------------------------------------------------------
def section_structure(targets, state, cache):
    if not HAS_WRITER:
        return
    for path in targets:
        st, ctx = state[path], cache[path]
        if ctx["err"]:
            continue
        rep = ctx["repacked"]
        if rep is None:
            add_fail(st, "结构等价", f"{path} 没有重打包字节（逐字节回环未完成）")
            continue
        try:
            pkg2 = Package(rep)
        except Exception as e:                             # noqa: BLE001
            add_fail(st, "结构等价", f"{path} 重打包字节无法重新解析：{reason_of(e)}")
            continue
        problems = []
        for attr in ("face_count", "wf_name", "wf_id", "aod_flag"):
            a, b = getattr(ctx["pkg"], attr, None), getattr(pkg2, attr, None)
            if a != b:
                problems.append(f"文件头 {attr} 原={a!r} 新={b!r}")
        problems += diff_maps("段计数", section_signature(ctx["pkg"]),
                              section_signature(pkg2), fmt_section_key)
        problems += diff_maps("记录", record_signature(ctx["pkg"]),
                              record_signature(pkg2), fmt_record_key)
        # 重打包幂等：对重打包结果再解再打包，必须还是同一份字节
        try:
            rep2 = PackageModel.from_package(pkg2).to_bytes()
        except Exception as e:                             # noqa: BLE001
            problems.append(f"二次重打包异常 {reason_of(e)}")
            rep2 = None
        if rep2 is not None and rep2 != rep:
            problems.append("二次重打包（幂等）与原重打包结果不一致")
            problems += byte_diff_detail(rep, rep2, pkg2)
        if problems:
            add_fail(st, "结构等价", f"{path} 重打包结构不等价", problems)
        else:
            nsec = sum(len(f.sections) for f in ctx["pkg"].faces)
            nrec = len(all_records(ctx["pkg"]))
            print(f"OK   {path}  faces={len(ctx['pkg'].faces)} 段={nsec} 记录={nrec} 幂等=是")


# ---------------------------------------------------------------------------
# 3. RLE 往返
# ---------------------------------------------------------------------------
def section_rle(targets, state, cache):
    for path in targets:
        st, ctx = state[path], cache[path]
        if ctx["err"]:
            add_fail(st, "RLE 往返", f"{path} {ctx['err']}")
            continue
        pkg = ctx["pkg"]
        frames = 0
        problems = []
        for rec in image_records(pkg):
            try:
                kind, d = decode_record(pkg, rec)
            except Exception as e:                         # noqa: BLE001
                problems.append(f"记录 {rec.name} key=0x{rec.key:08X} 解码失败：{reason_of(e)}")
                continue
            raws = [d["raw"]] if kind == "image" else d["raws"]
            for i, want in enumerate(raws):
                frames += 1
                enc = rle.rle_v20_encode(want)
                got = rle.rle_v20_decode(enc, len(want))
                if got != want:
                    tag = f"记录 {rec.name} key=0x{rec.key:08X}"
                    if kind == "array":
                        tag += f" 第 {i} 帧"
                    problems.append(f"{tag} RLE 往返不一致（压缩 {len(enc)} 字节）")
                    problems += raw_diff_detail(want, got)
                    break
        if problems:
            add_fail(st, "RLE 往返", f"{path} RLE 往返失败", problems)
        else:
            print(f"OK   {path}  图块={len(image_records(pkg))} 帧={frames}")

    # RLE 边界用例（与具体包无关，跑一次）
    cases = [
        ("空数据", b""),
        ("单字节", b"\x7f"),
        ("两字节相同", b"\xaa\xaa"),
        ("3 字节游程", b"\x33" * 3),
        ("127 游程", b"\x11" * 127),
        ("128 游程", b"\x22" * 128),
        ("129 游程", b"\x66" * 129),
        ("字面量 127", bytes(range(127))),
        ("游程+字面量混合", b"\x00" * 200 + bytes(range(60)) + b"\xff" * 5),
        ("全随机 4096", bytes(random.Random(1).getrandbits(8) for _ in range(4096))),
    ]
    bad = []
    for name, want in cases:
        enc = rle.rle_v20_encode(want)
        for label, got in (("带 raw_len", rle.rle_v20_decode(enc, len(want))),
                           ("不带 raw_len", rle.rle_v20_decode(enc))):
            if got != want:
                bad.append(f"RLE 边界用例「{name}」{label} 不一致")
                bad += raw_diff_detail(want, got)
                break
    if bad:
        print("FAIL RLE 边界用例")
        for d in bad:
            print(f"       {d}")
        _GLOBAL_FAILS.append("RLE 边界用例失败")
    else:
        print(f"OK   RLE 边界用例（{len(cases)} 组：空/游程/字面量/随机）")


# ---------------------------------------------------------------------------
# 4. 图像块往返（encode_single -> decode_single）
# ---------------------------------------------------------------------------
def make_image_cases():
    """造 4 个不同 sign 的 raw：索引256 / 灰度 / 索引16 / 真彩32。"""
    rng = random.Random(7)
    cases = []

    w, h = 17, 13
    px = w * h
    pal = bytearray(1024)
    for i in range(256):
        pal[i * 4:i * 4 + 4] = bytes((rng.getrandbits(8), rng.getrandbits(8),
                                      rng.getrandbits(8), 0 if i == 0 else 255))
    idx = bytes(rng.getrandbits(8) for _ in range(px))
    cases.append(("索引256", w, h, image.SIGN_INDEX256, bytes(pal) + idx))

    w, h = 8, 8
    px = w * h
    cases.append(("灰度", w, h, image.SIGN_GRAY,
                  bytes(rng.getrandbits(8) for _ in range(px))))

    w, h = 8, 8
    px = w * h
    pal = bytearray(64)
    for i in range(16):
        pal[i * 4:i * 4 + 4] = bytes((rng.getrandbits(8), rng.getrandbits(8),
                                      rng.getrandbits(8), 0 if i == 0 else 255))
    nib = bytes(rng.getrandbits(8) for _ in range(px // 2))
    cases.append(("索引16", w, h, image.SIGN_INDEX16, bytes(pal) + nib))

    w, h = 5, 4
    px = w * h
    cases.append(("真彩32", w, h, image.SIGN_TRUE32,
                  bytes(rng.getrandbits(8) for _ in range(px * 4))))
    return cases


SIGN_NAMES = {getattr(image, n): n for n in dir(image) if n.startswith("SIGN_")}


def _palette_tables(pal, n):
    """BGRA 调色板 -> (R,G,B,A) 四个 256 项 bytes 查表（bytes.translate 要求表长 256）。

    n 只可能是 256（索引256）或 16（索引16）；索引 0..n-1 之外的位置补 0（用不到）。
    """
    tr = [0] * 256
    tg = [0] * 256
    tb = [0] * 256
    ta = [0] * 256
    for i in range(n):
        tr[i] = pal[4 * i + 2]
        tg[i] = pal[4 * i + 1]
        tb[i] = pal[4 * i]
        ta[i] = pal[4 * i + 3]
    return bytes(tr), bytes(tg), bytes(tb), bytes(ta)


def _expand_indexed(idx, tables, px):
    """索引面 -> 交错 RGBA（按通道步长切片赋值，C 层完成，不逐像素循环）。"""
    tr, tg, tb, ta = tables
    out = bytearray(px * 4)
    out[0::4] = idx.translate(tr)
    out[1::4] = idx.translate(tg)
    out[2::4] = idx.translate(tb)
    out[3::4] = idx.translate(ta)
    return bytes(out)


def decode_rgba_fast(w, h, sign, raw):
    """与 image.raw_to_rgba 等价，但用 bytes.translate + 步长切片，避免逐像素 Python 循环。

    量化检查要对 400 万+ 像素各解一次源图/量化结果，逐像素版占掉 ~40 s。这里按 sign 走
    查表路径；长度不足或未知 sign 一律回退到 image.raw_to_rgba，保证语义只此一份。
    等价性由 section_image_block 末尾的「快速解码等价」断言守住。
    """
    px = w * h
    if px <= 0:
        return image.raw_to_rgba(w, h, sign, raw)
    if sign == image.SIGN_INDEX256:
        if len(raw) < image.PALETTE_BYTES + px:
            return image.raw_to_rgba(w, h, sign, raw)
        idx = raw[image.PALETTE_BYTES:image.PALETTE_BYTES + px]
        return _expand_indexed(idx, _palette_tables(raw[:image.PALETTE_BYTES], 256), px)
    if sign == image.SIGN_GRAY:
        if len(raw) < px:
            return image.raw_to_rgba(w, h, sign, raw)
        vals = raw[:px]
        out = bytearray(px * 4)
        out[0::4] = vals
        out[1::4] = vals
        out[2::4] = vals
        out[3::4] = b"\xff" * px
        return bytes(out)
    if sign == image.SIGN_INDEX16:
        need = 64 + (px + 1) // 2
        if len(raw) < need:
            return image.raw_to_rgba(w, h, sign, raw)
        hi_t = bytes((b >> 4) for b in range(256))
        lo_t = bytes((b & 0x0F) for b in range(256))
        nib = raw[64:need]
        idx = bytearray(px)
        idx[0::2] = nib.translate(hi_t)[:(px + 1) // 2]      # 偶数像素取高半字节
        idx[1::2] = nib.translate(lo_t)[:px // 2]            # 奇数像素取低半字节
        return _expand_indexed(idx, _palette_tables(raw[:64], 16), px)
    if len(raw) >= px * 4:                     # 真彩 0x00/0x05：raw 是 BGRA 交错
        out = bytearray(px * 4)
        out[0::4] = raw[2:px * 4:4]
        out[1::4] = raw[1:px * 4:4]
        out[2::4] = raw[0:px * 4:4]
        out[3::4] = raw[3:px * 4:4]
        return bytes(out)
    return image.raw_to_rgba(w, h, sign, raw)


def make_odd_index16_case(w=5, h=3):
    """索引16 的奇数像素用例（保证 image.raw_to_rgba 的 ceil(w*h/2) 分支被覆盖）。"""
    rng = random.Random(23)
    pal = bytearray(64)
    for i in range(16):
        pal[i * 4:i * 4 + 4] = bytes((rng.getrandbits(8), rng.getrandbits(8),
                                      rng.getrandbits(8), 0 if i == 0 else 255))
    nib = bytes(rng.getrandbits(8) for _ in range((w * h + 1) // 2))
    return ("索引16-奇数像素", w, h, image.SIGN_INDEX16, bytes(pal) + nib)


def sign_name(sign):
    return SIGN_NAMES.get(sign, f"0x{sign:02X}")


def section_image_block(targets, state, cache):
    covered = set()
    for path in targets:
        st, ctx = state[path], cache[path]
        if ctx["err"]:
            add_fail(st, "图像块往返", f"{path} {ctx['err']}")
            continue
        pkg = ctx["pkg"]
        singles = arrays = frames = 0
        problems = []
        for rec in image_records(pkg):
            try:
                kind, d = decode_record(pkg, rec)
            except Exception as e:                         # noqa: BLE001
                problems.append(f"记录 {rec.name} key=0x{rec.key:08X} 解码失败：{reason_of(e)}")
                continue
            w, h, sign = d["w"], d["h"], d["sign"]
            covered.add(sign)
            raws = [d["raw"]] if kind == "image" else d["raws"]
            for i, want in enumerate(raws):
                frames += 1
                tag = f"记录 {rec.name} key=0x{rec.key:08X}"
                if kind == "array":
                    tag += f" 第 {i} 帧"
                exp = image.expected_raw_len(w, h, sign)
                if len(want) != exp:
                    problems.append(f"{tag} raw 长度 {len(want)} != expected_raw_len {exp}"
                                    f"（{w}×{h} sign={sign_name(sign)}）")
                try:
                    enc = image.encode_single(w, h, sign, want)
                    d2 = image.decode_single(enc)
                except Exception as e:                     # noqa: BLE001
                    problems.append(f"{tag} encode_single/decode_single 异常：{reason_of(e)}")
                    continue
                if (d2["w"], d2["h"], d2["sign"]) != (w, h, sign):
                    problems.append(f"{tag} 头字段不一致：w/h/sign 原={w}/{h}/{sign_name(sign)} "
                                    f"新={d2['w']}/{d2['h']}/{sign_name(d2['sign'])}")
                if d2["raw"] != want:
                    problems.append(f"{tag} 往返 raw 不一致（{w}×{h} sign={sign_name(sign)}）")
                    problems += raw_diff_detail(want, d2["raw"])
                elif kind == "image":
                    singles += 1
                if kind == "array":
                    arrays += 1
        # 图集块整体重打包（writer.encode_array_block 就绪时）
        enc_array = getattr(_writer, "encode_array_block", None) if _writer else None
        array_blocks = 0
        if enc_array is not None:
            for rec in image_records(pkg):
                if rec.type != TYPE_IMAGE_ARRAY:
                    continue
                try:
                    d = image.decode_list(pkg.blob(rec))
                    items = [(d["w"], d["h"], raw) for raw in d["raws"]]
                    blk = enc_array(items, sign=d["sign"])
                    d2 = image.decode_list(blk.raw)
                except Exception as e:                     # noqa: BLE001
                    problems.append(f"记录 ImageArray key=0x{rec.key:08X} "
                                    f"encode_array_block 往返异常：{reason_of(e)}")
                    continue
                if (d2["w"], d2["h"], d2["sign"], d2["count"]) != \
                        (d["w"], d["h"], d["sign"], d["count"]):
                    problems.append(f"记录 ImageArray key=0x{rec.key:08X} "
                                    f"图集头不一致：原 {d['w']}×{d['h']} sign={sign_name(d['sign'])} "
                                    f"count={d['count']} / 新 {d2['w']}×{d2['h']} "
                                    f"sign={sign_name(d2['sign'])} count={d2['count']}")
                for i, (want, got) in enumerate(zip(d["raws"], d2["raws"])):
                    if want != got:
                        problems.append(f"记录 ImageArray key=0x{rec.key:08X} 第 {i} 帧不一致")
                        problems += raw_diff_detail(want, got)
                        break
                array_blocks += 1
        if problems:
            add_fail(st, "图像块往返", f"{path} encode_single/decode_single 往返失败", problems)
        else:
            note = " 图集重打包=%d" % array_blocks if array_blocks else ""
            print(f"OK   {path}  单图={singles} 图集块={arrays} 帧={frames}"
                  f" 覆盖={','.join(sorted(sign_name(s) for s in covered))}{note}")

    # 合成样例：索引256 / 灰度 / 索引16 / 真彩32 各至少一例（样本里通常只有索引256）
    bad, tested = [], []
    for name, w, h, sign, want in make_image_cases():
        tested.append(f"{name}({w}×{h})")
        try:
            enc = image.encode_single(w, h, sign, want)
            got = image.decode_single(enc)
        except Exception as e:                             # noqa: BLE001
            bad.append(f"合成图像块「{name}」异常：{reason_of(e)}")
            continue
        if (got["w"], got["h"], got["sign"]) != (w, h, sign) or got["raw"] != want:
            bad.append(f"合成图像块「{name}」{w}×{h} sign={sign_name(sign)} 往返不一致")
            bad += raw_diff_detail(want, got["raw"])
    if bad:
        print("FAIL 合成图像块（索引/灰度/真彩）")
        for d in bad:
            print(f"       {d}")
        _GLOBAL_FAILS.append("合成图像块往返失败")
    else:
        print(f"OK   合成图像块 {' / '.join(tested)}")

    # 快速解码（量化检查用的就是它）必须与 image.raw_to_rgba 逐字节等价。
    # 覆盖 4 个 sign + 索引16 奇数像素 + 每个包一张真实小图，避免「优化把语义带偏」。
    eq_cases = [(f"合成{n}", w, h, sg, raw) for n, w, h, sg, raw in make_image_cases()]
    eq_cases.append(make_odd_index16_case())
    for path in targets:
        pkg = cache[path]["pkg"]
        if pkg is None:
            continue
        for rec in image_records(pkg):
            try:
                kind, d = decode_record(pkg, rec)
            except Exception:                              # noqa: BLE001
                continue
            if kind != "image" or d["w"] * d["h"] > 4096:
                continue
            eq_cases.append((f"{os.path.basename(path)} key=0x{rec.key:08X}",
                             d["w"], d["h"], d["sign"], d["raw"]))
            break
    eq_bad = []
    for label, w, h, sg, raw in eq_cases:
        try:
            fast = decode_rgba_fast(w, h, sg, raw)
            ref = image.raw_to_rgba(w, h, sg, raw)
        except Exception as e:                             # noqa: BLE001
            eq_bad.append(f"{label} 解码异常：{reason_of(e)}")
            continue
        if fast != ref:
            off = first_diff(fast, ref)
            eq_bad.append(f"{label} {w}×{h} sign={sign_name(sg)} 不等价："
                          f"首个不一致像素 #{off // 4}（字节 0x{off:X}）")
            eq_bad += raw_diff_detail(ref, fast)
    if eq_bad:
        print("FAIL 快速解码与 image.raw_to_rgba 不等价")
        for d in eq_bad:
            print(f"       {d}")
        _GLOBAL_FAILS.append("快速解码等价性失败")
    else:
        print(f"OK   快速解码 = image.raw_to_rgba（{len(eq_cases)} 例：索引256/灰度/索引16(奇偶)/真彩32/真实小图）")


# ---------------------------------------------------------------------------
# 5. 量化往返（逐帧：alpha_mae <= 8 且 alpha 加权可见像素 RGB MAE <= 12）
# ---------------------------------------------------------------------------
# 口径固定（Kotlin 轨照抄）：
#   alpha_mae       = Σ|a_src - a_q| / (w*h)                                   判据 ≤ 8
#   rgb_mae_visible = Σ_{a>0} (a/255)*(|Δr|+|Δg|+|Δb|)/3 / Σ_{a>0}(a/255)      判据 ≤ 12
#   rgb_mae_all     = Σ(|Δr|+|Δg|+|Δb|)/(3*w*h)（全像素，含透明像素 RGB）      仅参考
# 覆盖率统计：参与帧 / 总帧、失败帧数、覆盖像素；失败报到「文件 + 记录 key + 帧序号 +
# alpha_mae + rgb_mae_visible」。


def iter_quant_frames(pkg):
    """按「记录顺序 + 帧序」产出 (rec, kind, frame_index, w, h, sign, raw)。"""
    for rec in image_records(pkg):
        try:
            kind, d = decode_record(pkg, rec)
        except Exception:                                  # noqa: BLE001
            continue
        raws = [d["raw"]] if kind == "image" else d["raws"]
        for i, raw in enumerate(raws):
            yield rec, kind, i, d["w"], d["h"], d["sign"], raw


def _split_channels(buf, px):
    """按通道切成 4 条等长 bytes（C 层切片，比逐像素循环快一个量级）。"""
    return [buf[0:px * 4:4], buf[1:px * 4:4], buf[2:px * 4:4], buf[3:px * 4:4]]


def _absdiff_sum(a, b):
    """Σ|a[i]-b[i]|（bytes 等长），走 C 层的 map。"""
    return sum(map(abs, map(operator.sub, a, b)))


def mae_stats(orig, back):
    """逐帧统计：alpha_mae / alpha 加权可见 RGB MAE / 全像素 RGB MAE（仅参考）。

    口径：
        alpha_mae       = Σ|a_src - a_q| / (w*h)
        rgb_mae_visible = Σ_{a_src>0} (a_src/255)*(|Δr|+|Δg|+|Δb|)/3 ÷ Σ_{a_src>0}(a_src/255)
                        = Σ_{全像素} a_src*(|Δr|+|Δg|+|Δb|)/(3*Σ a_src)
                        （a_src==0 的权重为 0，自动排除，无需掩码）
        rgb_mae_all     = Σ(|Δr|+|Δg|+|Δb|)/(3*w*h)，仅参考
    """
    px = min(len(orig), len(back)) // 4
    if px == 0:
        return {"px": 0, "alpha_mae": None, "rgb_visible": None,
                "rgb_all": None, "wsum": 0.0, "vis_px": 0}
    oc = _split_channels(orig, px)
    qc = _split_channels(back, px)
    alpha_diff = _absdiff_sum(oc[3], qc[3])
    rgb_all_sum = sum(_absdiff_sum(oc[c], qc[c]) for c in range(3))
    sum_alpha = sum(oc[3])                       # Σ a_src
    weighted_sum = 0.0
    if sum_alpha:
        for c in range(3):                       # Σ a_src * |Δch|
            weighted_sum += sum(map(operator.mul, oc[3],
                                    map(abs, map(operator.sub, oc[c], qc[c]))))
    vis_px = px - oc[3].count(0)                 # a>0 的像素数
    return {
        "px": px,
        "alpha_mae": alpha_diff / px,
        "rgb_all": rgb_all_sum / (px * 3),
        "rgb_visible": (weighted_sum / 3.0 / sum_alpha) if sum_alpha else None,
        "wsum": sum_alpha / 255.0,
        "vis_px": vis_px,
    }


def worst_pixel(orig, back, px):
    """只在失败时调用：找通道差合计最大的像素（用于定位）。"""
    best = None
    for i in range(px):
        b = i * 4
        d = (abs(orig[b] - back[b]) + abs(orig[b + 1] - back[b + 1]) +
             abs(orig[b + 2] - back[b + 2]) + abs(orig[b + 3] - back[b + 3]))
        if best is None or d > best[0]:
            best = (d, i)
    return best


def _quant_fail_reason(m):
    """逐帧判据：返回失败原因列表（空 = 通过）。"""
    why = []
    if m["alpha_mae"] is not None and m["alpha_mae"] > QUANT_ALPHA_MAE_MAX:
        why.append(f"alpha_mae={m['alpha_mae']:.2f} > {QUANT_ALPHA_MAE_MAX:g}")
    if m["rgb_visible"] is not None and m["rgb_visible"] > QUANT_RGB_VISIBLE_MAX:
        why.append(f"rgb_mae_visible={m['rgb_visible']:.2f} > {QUANT_RGB_VISIBLE_MAX:g}")
    return why


def section_quant(targets, state, cache, enabled=True):
    if not enabled:
        mark_skip("量化往返", "命令行 --no-quant 跳过")
        return
    if not HAS_QUANT:
        mark_skip("量化往返", f"vfc.quant.quantize_index256 未就绪（{_QUANT_ERR}），"
                              "见 docs/m1-interface.md §2.3")
        return
    agg = {"total": 0, "quant": 0, "fail": 0, "px": 0,
           "alpha_num": 0.0, "rgb_num": 0.0, "wsum": 0.0,
           "worst_rgb": None, "spent": 0.0}
    for path in targets:
        st, ctx = state[path], cache[path]
        if ctx["err"]:
            add_fail(st, "量化往返", f"{path} {ctx['err']}")
            continue
        pkg = ctx["pkg"]
        frames = list(iter_quant_frames(pkg))
        if not frames:
            print(f"SKIP {path}  没有可量化的图像帧")
            st["skips"].append("量化往返（无可量化帧）")
            continue
        total_frames = len(frames)
        if total_frames > QUANT_FRAME_CAP:
            frames = sorted(frames, key=lambda f: f[3] * f[4], reverse=True)[:QUANT_FRAME_CAP]
            frames.sort(key=lambda f: (f[0].key, f[2]))
        covered_px = 0
        spent = 0.0
        worst_frame = None          # (rgb_visible, rec.key, frame_idx, kind, alpha_mae)
        fail_frames = 0
        fail_lines = []
        alpha_num = rgb_num = 0.0
        wsum = 0.0
        for rec, kind, fidx, w, h, sign, raw in frames:
            tag = f"记录 {rec.name} key=0x{rec.key:08X}"
            tag += f" 第 {fidx} 帧" if kind == "array" else " 单图"
            try:
                rgba = decode_rgba_fast(w, h, sign, raw)
            except Exception as e:                         # noqa: BLE001
                fail_frames += 1
                fail_lines.append(f"{tag} raw_to_rgba 解码失败：{reason_of(e)}")
                continue
            t0 = _NOW()
            try:
                qraw = quantize_index256(rgba, w, h, dither="none")   # 默认路径：不抖动
            except TypeError as e:
                fail_frames += 1
                fail_lines.append(f"{tag} quantize_index256(rgba, w, h, dither='none') "
                                  f"签名不匹配：{reason_of(e)}")
                continue
            except Exception as e:                         # noqa: BLE001
                fail_frames += 1
                fail_lines.append(f"{tag} quantize_index256 异常：{reason_of(e)}")
                continue
            spent += _NOW() - t0
            if len(qraw) != image.PALETTE_BYTES + w * h:
                fail_frames += 1
                fail_lines.append(f"{tag} 量化输出长度 {len(qraw)} != "
                                  f"1024+{w * h}={image.PALETTE_BYTES + w * h}")
                continue
            try:
                back = decode_rgba_fast(w, h, image.SIGN_INDEX256, qraw)
            except Exception as e:                         # noqa: BLE001
                fail_frames += 1
                fail_lines.append(f"{tag} 量化结果解码失败：{reason_of(e)}")
                continue
            m = mae_stats(rgba, back)
            covered_px += m["px"]
            alpha_num += m["alpha_mae"] * m["px"]
            if m["rgb_visible"] is not None:
                rgb_num += m["rgb_visible"] * m["wsum"]
                wsum += m["wsum"]
            if worst_frame is None or (m["rgb_visible"] is not None
                                       and m["rgb_visible"] > worst_frame[0]):
                worst_frame = (m["rgb_visible"] if m["rgb_visible"] is not None else -1.0,
                               rec.key, fidx, kind, m["alpha_mae"])
            why = _quant_fail_reason(m)
            if why:
                fail_frames += 1
                if len(fail_lines) < QUANT_FAIL_DETAIL_MAX * 3:
                    vis_txt = "—" if m["rgb_visible"] is None else f"{m['rgb_visible']:.2f}"
                    fail_lines.append(
                        f"{tag} {w}×{h} 不达标：{'；'.join(why)}"
                        f"（alpha_mae={m['alpha_mae']:.2f}，rgb_mae_visible={vis_txt}，"
                        f"rgb_mae_all={m['rgb_all']:.2f}，可见像素={m['vis_px']}/{m['px']}）")
                    worst = worst_pixel(rgba, back, m["px"])
                    if worst:
                        dmax, i = worst
                        fail_lines.append(
                            f"  最差像素 #{i}（x={i % w}, y={i // w}） "
                            f"原={tuple(rgba[i * 4:i * 4 + 4])} "
                            f"量化后={tuple(back[i * 4:i * 4 + 4])} 通道差合计={dmax}")
        agg["total"] += total_frames
        agg["quant"] += len(frames)
        agg["fail"] += fail_frames
        agg["px"] += covered_px
        agg["alpha_num"] += alpha_num
        agg["rgb_num"] += rgb_num
        agg["wsum"] += wsum
        agg["spent"] += spent
        if fail_frames:
            details = [f"参与帧 {len(frames)}/{total_frames}，失败帧 {fail_frames}，"
                       f"覆盖像素 {covered_px}，原型量化总耗时 {spent:.1f}s"]
            details += fail_lines
            shown = len(fail_lines) // 2
            if fail_frames > shown:
                details.append(f"…另有 {fail_frames - shown} 帧不达标（明细已截断）")
            add_fail(st, "量化往返", f"{path} 量化往返失败（{fail_frames}/{len(frames)} 帧）",
                     details)
        else:
            mean_alpha = alpha_num / covered_px if covered_px else 0.0
            mean_rgb = rgb_num / wsum if wsum else None
            wv = worst_frame
            worst_txt = (f"key=0x{wv[1]:08X}" + (f" 第 {wv[2]} 帧" if wv[3] == "array" else "")
                         + f"={wv[0]:.2f}") if wv else "—"
            print(f"OK   {path}  帧={len(frames)}/{total_frames} 失败帧=0"
                  f" 覆盖像素={covered_px} alpha_mae 均值={mean_alpha:.2f}"
                  f" rgb_mae_visible 均值=" + ("—" if mean_rgb is None else f"{mean_rgb:.2f}")
                  + f" 最差rgb={worst_txt} 耗时={spent:.2f}s")

    # 量化总覆盖率（Lead 要求：参与帧数 / 失败帧数）
    mean_alpha = agg["alpha_num"] / agg["px"] if agg["px"] else 0.0
    mean_rgb = agg["rgb_num"] / agg["wsum"] if agg["wsum"] else None
    wv = agg["worst_rgb"]
    flag = "FAIL" if agg["fail"] else "OK  "
    print(f"{flag} 量化覆盖：参与帧 {agg['quant']}/{agg['total']}，失败帧 {agg['fail']}，"
          f"覆盖像素 {agg['px']}，alpha_mae 加权均值={mean_alpha:.2f}，"
          f"rgb_mae_visible 加权均值=" + ("—" if mean_rgb is None else f"{mean_rgb:.2f}")
          + f"，耗时 {agg['spent']:.1f}s")
    if agg["fail"]:
        _GLOBAL_FAILS.append(f"量化往返有 {agg['fail']} 帧不达标")

    # 合成量化用例：>255 色，覆盖中位切分 + FS 抖动路径。样本包源图本身是索引色
    # （不透明颜色 <= 255），只会走精确调色板分支，覆盖不到 median cut。
    probs, lines = synthetic_quant_case()
    if probs:
        print("FAIL 合成量化（中位切分 + FS 抖动路径）")
        for line in probs:
            print(f"       {line}")
        _GLOBAL_FAILS.append("合成量化（中位切分路径）失败")
    else:
        for i, line in enumerate(lines):
            print(("OK   合成量化 " if i == 0 else "      ") + line)


def _clamp8(v):
    return 0 if v < 0 else (255 if v > 255 else v)


def _rgb332_mae(rgba, w, h):
    """旧 RGB332 固定表基线（§2.3 要求新量化器同图可见 RGB MAE 至少降 25%）。"""
    px = w * h
    pal = bytearray(image.PALETTE_BYTES)
    for code in range(1, 256):
        v = code - 1
        rr = (v >> 5) * 255 // 7
        gg = ((v >> 2) & 7) * 255 // 7
        bb = (v & 3) * 255 // 3
        pal[code * 4:code * 4 + 4] = bytes((bb, gg, rr, 255))
    idx = bytearray(px)
    for k in range(px):
        r, g, b = rgba[k * 4], rgba[k * 4 + 1], rgba[k * 4 + 2]
        idx[k] = 1 + (((r >> 5) << 5) | ((g >> 5) << 2) | (b >> 6)) % 254
    back = image.raw_to_rgba(w, h, image.SIGN_INDEX256, bytes(pal) + bytes(idx))
    m = mae_stats(rgba, back)
    return m["rgb_visible"], m["rgb_all"]


def block_error(src, out, w, h, bs=8):
    """8×8 块平均误差：每块先求源/量化后的平均 RGB，再取 |ΔR|+|ΔG|+|ΔB|/3，全图块平均。

    抖动（fs）会把量化噪声推给邻居：像素级 MAE 变差，但块平均色更准。所以 fs 用这个口径。
    """
    total = 0.0
    blocks = 0
    for by in range(0, h, bs):
        for bx in range(0, w, bs):
            ys = min(by + bs, h)
            xs = min(bx + bs, w)
            n = (ys - by) * (xs - bx)
            if n <= 0:
                continue
            sr = sg = sb = qr = qg = qb = 0
            for y in range(by, ys):
                row = y * w
                for x in range(bx, xs):
                    i = (row + x) * 4
                    sr += src[i]
                    sg += src[i + 1]
                    sb += src[i + 2]
                    qr += out[i]
                    qg += out[i + 1]
                    qb += out[i + 2]
            total += (abs(sr - qr) + abs(sg - qg) + abs(sb - qb)) / (3.0 * n)
            blocks += 1
    return (total / blocks) if blocks else None


def synthetic_quant_case():
    """造一张「照片感」的 128×128（>255 色）图，覆盖中位切分路径，分别验证 none 与 fs。

    判据（Lead 定稿）：
      * none：alpha_mae <= 8、alpha 加权可见 RGB MAE <= 12（与真实样本同一口径），
              且对旧 RGB332 基线的可见 RGB MAE 改善 >= 25%；
      * fs  ：不用像素级 MAE 判，改判 8×8 块平均误差必须优于 none；
              同时打印 fs/none 的 RLE 压缩字节数（属观察指标，不设门槛）。
    返回 (problems, lines)：problems 非空即失败；lines 逐行打印。
    """
    w = h = 128
    rng = random.Random(11)
    buf = bytearray(w * h * 4)
    for y in range(h):
        for x in range(w):
            base = (y * w + x) * 4
            r = int(127 + 120 * math.sin(x / 19.0) + rng.randint(-6, 6))
            g = int(110 + 100 * math.cos(y / 23.0) + rng.randint(-6, 6))
            b = int(80 + 90 * math.sin((x + y) / 27.0) + rng.randint(-6, 6))
            buf[base:base + 4] = bytes((_clamp8(r), _clamp8(g), _clamp8(b), 255))
    rgba = bytes(buf)
    distinct = len({rgba[i:i + 4] for i in range(0, len(rgba), 4)})

    def run(dither):
        t0 = _NOW()
        qraw = quantize_index256(rgba, w, h, dither=dither)
        elapsed = _NOW() - t0
        if len(qraw) != image.PALETTE_BYTES + w * h:
            raise ValueError(f"dither={dither} 输出长度 {len(qraw)} != 1024+{w * h}")
        out = decode_rgba_fast(w, h, image.SIGN_INDEX256, qraw)
        m = mae_stats(rgba, out)
        m["block"] = block_error(rgba, out, w, h)
        m["rle"] = len(rle.rle_v20_encode(qraw))
        m["elapsed"] = elapsed
        return qraw, m

    try:
        q_none, m_none = run("none")
    except TypeError as e:
        return [f"quantize_index256 不支持 dither 参数：{reason_of(e)}"], []
    except Exception as e:                                 # noqa: BLE001
        return [f"dither=none 量化异常：{reason_of(e)}"], []
    try:
        _q_fs, m_fs = run("fs")
    except Exception as e:                                 # noqa: BLE001
        return [f"dither=fs 量化异常：{reason_of(e)}"], []
    try:
        q_def = quantize_index256(rgba, w, h)              # 默认路径应当等于 none
    except Exception as e:                                 # noqa: BLE001
        q_def = None
        default_note = f"默认调用异常 {reason_of(e)}"
    else:
        default_note = "默认调用 == none：是" if q_def == q_none else "默认调用 == none：否（⚠ 建议默认改 none）"

    base_vis, _base_all = _rgb332_mae(rgba, w, h)
    improve = (1.0 - m_none["rgb_visible"] / base_vis) * 100 if base_vis else 0.0
    problems = []
    why = _quant_fail_reason(m_none)
    if why:
        problems.append(f"dither=none：{'；'.join(why)}"
                        f"（{distinct} 色，旧 RGB332 基线(可见)={base_vis:.2f}）")
    if m_none["block"] is not None and m_fs["block"] is not None \
            and m_fs["block"] >= m_none["block"]:
        problems.append(f"dither=fs 的 8×8 块平均误差 {m_fs['block']:.2f} "
                        f">= dither=none 的 {m_none['block']:.2f}（抖动实现疑似有 bug）")
    if improve < 25.0:
        problems.append(f"对旧 RGB332 基线改善仅 {improve:.1f}% < 25%（§2.3）")

    lines = [
        (f"{w}×{h} {distinct} 色（中位切分）")
        + (f"  像素级 MAE：none alpha_mae={m_none['alpha_mae']:.2f}"
           f" rgb_mae_visible={m_none['rgb_visible']:.2f}（≤{QUANT_RGB_VISIBLE_MAX:g}）"
           f" rgb_mae_all={m_none['rgb_all']:.2f}")
        + f"  块级误差：none={m_none['block']:.2f}"
        + f"  旧RGB332基线(可见)={base_vis:.2f} 改善={improve:.1f}%"
    ]
    lines.append(
        (f"dither=fs：像素级 MAE rgb_mae_visible={m_fs['rgb_visible']:.2f}"
         f"（不设门槛，抖动本就会变差） 块级误差 fs={m_fs['block']:.2f}"
         f" < none={m_none['block']:.2f}  "
         f"RLE 字节 fs={m_fs['rle']} / none={m_none['rle']}"
         f"（抖动显著变大属预期，只观察）")
        + f"  耗时 none={m_none['elapsed']:.2f}s fs={m_fs['elapsed']:.2f}s"
    )
    lines.append(f"默认 dither 行为：{default_note}")
    return problems, lines


# ---------------------------------------------------------------------------
# 6. 边界用例（用 writer 现造小包：无预览 / 空段 / 只有图集）
# ---------------------------------------------------------------------------
def _idempotent(data, path):
    """把重打包结果再解再打包，必须还是同一份字节。"""
    pkg2 = Package.from_file(path)
    again = PackageModel.from_package(pkg2).to_bytes()
    return pkg2, again


def _decode_all_images(pkg2):
    bad = []
    for rec in image_records(pkg2):
        try:
            kind, d = decode_record(pkg2, rec)
        except Exception as e:                             # noqa: BLE001
            bad.append(f"记录 {rec.name} key=0x{rec.key:08X} 解码失败：{reason_of(e)}")
    return bad


def run_boundary_case(base_pkg, name, mutate, verify):
    """mutate(model) 造包 -> 写 /tmp -> 重新解析 -> verify(pkg2) 校验 -> 幂等。"""
    tmp = f"/tmp/vela-roundtrip-{name}.bin"
    try:
        model = PackageModel.from_package(base_pkg)
    except Exception as e:                                 # noqa: BLE001
        return "skip", f"PackageModel.from_package 异常：{reason_of(e)}"
    try:
        mutate(model)
        data = model.to_bytes()
    except AttributeError as e:
        return "skip", f"writer API 与 §2.2 不一致：{reason_of(e)}"
    except Exception as e:                                 # noqa: BLE001
        return "fail", f"造包异常：{reason_of(e)}"
    try:
        with open(tmp, "wb") as fh:
            fh.write(data)
        pkg2, again = _idempotent(data, tmp)
    except Exception as e:                                 # noqa: BLE001
        return "fail", f"写出/重解析异常：{reason_of(e)}"
    problems = list(verify(pkg2))
    if again != data:
        problems.append("重打包幂等失败（再解再打包字节不同）")
        problems += byte_diff_detail(data, again, pkg2)
    if problems:
        return "fail", problems
    return "ok", f"{tmp} size={len(data)}"


def section_boundary(targets, state, cache):
    if not HAS_WRITER:
        return
    # 选最小的、能解析的样本当基底
    base = None
    base_path = None
    for path in targets:
        ctx = cache[path]
        if ctx["err"] or ctx["pkg"] is None:
            continue
        if base is None or len(ctx["raw"]) < len(base.data):
            base, base_path = ctx["pkg"], path
    if base is None:
        print("SKIP 边界用例：没有可解析的样本作基底")
        return

    def case_no_preview(model):
        model.preview = None
        for f in model.faces:
            if getattr(f, "preview_off", 0):
                f.preview_off = 0

    def verify_no_preview(pkg2):
        probs = _decode_all_images(pkg2)
        if getattr(pkg2, "preview_off", 1) != 0:
            probs.append(f"文件头 preview_off 期望=0 实际={pkg2.preview_off}")
        for f in pkg2.faces:
            po = getattr(f, "preview_off", 0)
            if f.index == 0 and po != 0:
                probs.append(f"face0.preview_off 期望=0 实际={po}")
        n_img = len(image_records(pkg2))
        if n_img != len(image_records(base)):
            probs.append(f"image 记录数变化：原={len(image_records(base))} 新={n_img}")
        return probs

    def case_empty_sections(model):
        for f in model.faces:
            for s in f.sections:
                if s.name in ("image", "imageArray"):
                    continue
                s.records = []

    cleared = None

    def verify_empty_sections(pkg2):
        probs = _decode_all_images(pkg2)
        keep = ("image", "imageArray")
        before = {((f.index, s.name)): s.count
                  for f in base.faces for s in f.sections if s.name not in keep}
        for f in pkg2.faces:
            for s in f.sections:
                if s.name in keep:
                    continue
                if s.count != 0:
                    probs.append(f"段 face{f.index}/{s.name} 期望 count=0 实际={s.count}")
        # 图像段不能被误伤
        for (fi, nm), cnt in before.items():
            if cnt == 0:
                continue
            f = pkg2.faces[fi]
            s = f.section(nm) if hasattr(f, "section") else None
            if s is not None and s.count != 0:
                probs.append(f"段 face{fi}/{nm} 本应清空，实际 count={s.count}")
        return probs

    def case_only_array(model):
        for f in model.faces:
            for s in f.sections:
                if s.name == "image":
                    s.records = []

    def verify_only_array(pkg2):
        probs = _decode_all_images(pkg2)
        n_img = sum(s.count for f in pkg2.faces for s in f.sections if s.name == "image")
        if n_img != 0:
            probs.append(f"image 段记录数期望=0 实际={n_img}")
        n_arr = sum(s.count for f in pkg2.faces for s in f.sections if s.name == "imageArray")
        want_arr = sum(s.count for f in base.faces for s in f.sections if s.name == "imageArray")
        if n_arr != want_arr:
            probs.append(f"imageArray 记录数变化：原={want_arr} 新={n_arr}")
        return probs

    cases = [
        ("无预览", case_no_preview, verify_no_preview),
        ("空段", case_empty_sections, verify_empty_sections),
        ("只有图集", case_only_array, verify_only_array),
    ]
    print(f"     基底 {base_path}（{len(base.data)} 字节）")
    for name, mutate, verify in cases:
        status, info = run_boundary_case(base, name, mutate, verify)
        if status == "ok":
            print(f"OK   边界用例「{name}」 {info} 幂等=是")
        elif status == "skip":
            mark_skip(f"边界用例「{name}」", info)
        else:
            print(f"FAIL 边界用例「{name}」")
            for line in info:
                print(f"       {line}")
            _GLOBAL_FAILS.append(f"边界用例「{name}」失败")


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
_GLOBAL_FAILS = []


def parse_args(argv):
    paths, opts = [], {"quant": True, "boundary": True}
    for a in argv:
        if a in ("-h", "--help"):
            print(__doc__)
            sys.exit(0)
        elif a == "--no-quant":
            opts["quant"] = False
        elif a == "--no-boundary":
            opts["boundary"] = False
        elif a.startswith("-"):
            print(f"未知选项 {a}（--no-quant / --no-boundary / -h）", file=sys.stderr)
            sys.exit(2)
        else:
            paths.append(a)
    return paths, opts


def run_section(index, title, fn, targets, state, cache, need_writer=False):
    print(f"\n[{index}/6] {title}")
    if need_writer and not HAS_WRITER:
        return
    try:
        fn(targets, state, cache)
    except Exception as e:                                 # noqa: BLE001
        import traceback
        print(f"FAIL {title} 未捕获异常：{reason_of(e)}")
        traceback.print_exc(limit=3)
        _GLOBAL_FAILS.append(f"{title} 未捕获异常：{reason_of(e)}")


def main(argv):
    paths, opts = parse_args(argv)
    if paths:
        targets = paths
    else:
        targets = sorted(glob.glob("samples/**/*.bin", recursive=True))
        if not targets:
            targets = sorted(glob.glob(os.path.join(ROOT, "samples", "**", "*.bin"), recursive=True))
        if not targets:
            print("没有找到任何 .bin。把样本放到 samples/<机型>/ 下，或带路径参数。")
            return 0

    seen, uniq = set(), []
    for p in targets:
        if p not in seen:
            seen.add(p)
            uniq.append(p)
    targets = uniq

    state = {p: new_state() for p in targets}
    cache = {p: load_ctx(p) for p in targets}
    for p in targets:
        if cache[p]["err"]:
            add_fail(state[p], "载入", f"{p} {cache[p]['err']}")

    run_section(1, "逐字节回环  PackageModel.from_package(pkg).to_bytes() == 原文件字节",
                section_byte_roundtrip, targets, state, cache)
    run_section(2, "结构等价  重打包后再解析：face/section/record 的 key+count+size 集合一致 + 幂等",
                section_structure, targets, state, cache)
    run_section(3, "RLE 往返  rle_v20_decode(rle_v20_encode(raw), len(raw)) == raw",
                section_rle, targets, state, cache)
    run_section(4, "图像块往返  encode_single -> decode_single（索引/灰度/真彩至少各一例）",
                section_image_block, targets, state, cache)
    run_section(5, "量化往返  逐帧 dither=none：alpha_mae<=8 且 alpha 加权可见 RGB MAE<=12（含帧级覆盖率）",
                lambda t, s, c: section_quant(t, s, c, enabled=opts["quant"]),
                targets, state, cache)
    run_section(6, "边界用例  writer 现造小包（无预览 / 空段 / 只有图集）",
                section_boundary, targets, state, cache, need_writer=True)

    passed = sum(1 for p in targets if not state[p]["fails"])
    total = len(targets)
    if _GLOBAL_FAILS:
        print()
        for gf in _GLOBAL_FAILS:
            print(f"FAIL {gf}")
    suffix = f"（另 {len(_SKIPS)} 项 SKIP）" if _SKIPS else ""
    print(f"\n{passed}/{total} 通过{suffix}")
    return 1 if (passed < total or _GLOBAL_FAILS) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
