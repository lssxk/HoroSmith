# SPDX-License-Identifier: GPL-3.0-or-later
"""M6 字体模块测试：TTF 解析 / 栅格化 / 图集往返 / 边界 / 装包端到端。

用法：
    python3 tests/font.py                # 自动挑字体（候选见下）
    python3 tests/font.py -v             # 额外逐条打印 PASS（默认只打印失败 / 跳过）
    python3 tests/font.py <字体.ttf>      # 指定字体（静态 TrueType 轮廓）

字体候选顺序：$VFC_TEST_FONT → /system/fonts/RobotoStatic-Regular.ttf
             → /system/fonts/DejaVuSans.ttf → samples/fonts/*.ttf
全都找不到：打印说明并 return 2（**不静默通过**）。

覆盖（口径见 docs/font-atlas-spec.md §8，打印里的编号就是用例编号）：
  1. TTF 解析稳定性：同字形两次 outline 的轮廓点数/bbox/advance 完全相等；
     curve_steps=4 与 16 点数不同、bbox 差 ≤1 unit；数字 0..9 的 gid≠0 且 advance 全相等。
  2. 栅格化确定性：同字形两次 fill 字节相同；同字形 PNG 字节完全一致（可作 golden）；
     4×4 超小画布与 >100px 超大字（含墨迹占高 >100px）都能跑。
  3. 图集往返：atlas.build() → image.decode_list 解回：帧数/帧尺寸/每帧 raw 长度/
     调色板（1024B 非空且含 alpha）/每帧 RGBA 有非零 alpha；压缩与未压缩两种都测
     （compress="none" 断块头 [2]==0 且 body_len == count×expected_raw_len）。
  4. 参数化：large_time 与 small_time 的 size 与 frame_w/frame_h 必须不同，
     且 size 等于 profile.font_role(role)["size"]；帧几何可按字体度量复算（不是常量）。
  5. 边界：空字符集明确报错且不产出空图集；缺字 U+4E00（gid 0）→ 渲染 glyph 0 豆腐块、
     不报错、atlas.json 该帧 missing=true。
  6. 明确失败：复合字形 ':'（Roboto gid 31）→ AtlasError 含「复合字形」；
     skip_unsupported=True → 退化豆腐块且标 unsupported=true；
     CFF/OTTO（NotoSansBassaVah-Regular.otf）→ TtfError。
  7. 多机型预留：没有 font 字段的机型调 font_role() 不抛异常；n67 size=[0,0] 走 fallback、
     mi7pro 220×358 走 ratio，且 mi7pro 的字号与 O62 不同。
  8. 阶段 5 端到端装包：atlas.build 的 12 帧 PNG + samples/O62/third/ext-01.bin 的**副本**
     → project.json v2（arrays=[{key:"0x03000000"}]) → vfc build → 解析/解回 12 帧且
     帧尺寸 == atlas 的 frame_w×frame_h → vfc verify 通过 → 库级 + CLI 级 rebuild 幂等。
  9. 不许退化：samples/O62/sample1.bin 逐字节回环（库级 + CLI 级 vfc rebuild）。
 10. CLI 冒烟：`python3 -m vfc font ... --role large_time/small_time` 两档尺寸不同。

所有产物写 tempfile.mkdtemp()，收尾 shutil.rmtree(..., ignore_errors=True)；
不写仓库 out/，不动 samples/ 原件（模板与 PNG 都在临时目录里）。
纯标准库 + 本仓库 vfc，不引第三方；无随机 / 无网络 / 不依赖时间，两次运行结果一致。
"""
import glob
import io
import json
import os
import shutil
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

#: 测试字体候选（顺序敏感：先环境变量，再系统 Roboto / DejaVu，最后仓库样本字体）
FONT_CANDIDATES = (
    "/system/fonts/RobotoStatic-Regular.ttf",
    "/system/fonts/DejaVuSans.ttf",
)

#: CFF/OTTO 候选：这是 Android 系统自带的 Bassa Vah 字体（CFF 轮廓），用来验证明确失败
OTF_CANDIDATE = "/system/fonts/NotoSansBassaVah-Regular.otf"

#: 阶段 5 端到端用的模板样本（有才跑）
SAMPLE_TEMPLATE = os.path.join(ROOT, "samples", "O62", "third", "ext-01.bin")
#: 回归哨兵样本（有才跑）
SAMPLE_REBUILD = os.path.join(ROOT, "samples", "O62", "sample1.bin")
#: 端到端要替换的图集 key（ext-01 的 face0 第 0 个 ImageArray，index256，10 帧 73×91）
TARGET_KEY = 0x03000000


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------
def _pick_font(argv):
    """按候选顺序挑一个测试字体；返回路径或 None。"""
    for arg in argv:
        if not arg.startswith("-") and os.path.isfile(arg):
            return arg
    env = os.environ.get("VFC_TEST_FONT")
    if env and os.path.isfile(env):
        return env
    for cand in FONT_CANDIDATES:
        if os.path.isfile(cand):
            return cand
    for path in sorted(glob.glob(os.path.join(ROOT, "samples", "fonts", "*.ttf"))):
        return path
    return None


def _ceil_div(num, den):
    """非负整数向上取整（与 vfc.atlas 的帧几何公式同口径）。"""
    if num <= 0 or den <= 0:
        return 0
    return (num + den - 1) // den


def _alpha_ink(rgba):
    """RGBA 里有墨像素数（alpha > 0）。"""
    return sum(1 for k in range(3, len(rgba), 4) if rgba[k])


def _ink_span(cov, w, h):
    """覆盖率的墨迹行区间 (first, last, height)；无墨返回 (0, -1, 0)。"""
    rows = [r for r in range(h) if any(cov[r * w:(r + 1) * w])]
    if not rows:
        return 0, -1, 0
    return rows[0], rows[-1], rows[-1] - rows[0] + 1


def _run_cli(cli_main, argv):
    """跑 vfc.cli.main 并捕获 stdout/stderr，避免污染本测试输出。

    返回 (rc, out, err)；CLI 内部异常不抛出，转成 rc=None + err 里带异常文本。
    """
    import contextlib
    out, err = io.StringIO(), io.StringIO()
    saved = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out, err
    rc = None
    try:
        rc = cli_main(list(argv))
    except Exception as e:                                   # noqa: BLE001
        err.write(f"{type(e).__name__}: {e}\n")
    finally:
        sys.stdout, sys.stderr = saved
    return rc, out.getvalue(), err.getvalue()


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def main(argv):
    from vfc import atlas, builder, image, png, profile, raster, ttf
    from vfc.cli import main as cli_main
    from vfc.container import Package, NotAPackage
    from vfc.writer import PackageModel

    checks = 0
    failures = []
    skips = []
    verbose = "-v" in argv or "--verbose" in argv
    argv = [a for a in argv if not a.startswith("-")]

    def check(cond, what):
        nonlocal checks
        checks += 1
        if not cond:
            failures.append(what)
        elif verbose:
            print(f"PASS  {what}")
        return bool(cond)

    def skip(what, why):
        skips.append(f"{what}（{why}）")
        print(f"SKIP  {what}（{why}）")

    def info(msg):
        print(msg)

    # ----------------------------------------------------------------- 准备
    font_path = _pick_font(argv)
    if not font_path:
        print("找不到可用测试字体。候选：$VFC_TEST_FONT / "
              "/system/fonts/RobotoStatic-Regular.ttf / /system/fonts/DejaVuSans.ttf / "
              "samples/fonts/*.ttf 全都不存在或不可读。")
        print("请设置 VFC_TEST_FONT 指向一个静态 TrueType 字体，或带路径参数："
              "python3 tests/font.py /path/to/font.ttf")
        return 2
    try:
        font = ttf.Font.load(font_path)
    except ttf.TtfError as e:
        print(f"测试字体无法解析：{font_path}（{e}）")
        return 2

    devices = profile.load()
    o62 = profile.find(devices, "O62")
    if o62 is None:
        print("机型表 profiles/devices.json 里没有 O62：无法验证 profile 参数化")
        return 2

    cfg_large = atlas.role_config(o62, "large_time")
    cfg_small = atlas.role_config(o62, "small_time")
    lay_large = atlas.layout(font, cfg_large, cfg_large["chars"])
    lay_small = atlas.layout(font, cfg_small, cfg_small["chars"])

    family = font.family_name() or ""
    is_roboto = "roboto" in family.lower() or "roboto" in os.path.basename(font_path).lower()
    info(f"字体：{font_path}")
    info(f"  family={family!r} units_per_em={font.units_per_em} num_glyphs={font.num_glyphs} "
         f"ascent={font.ascent} descent={font.descent}")
    info(f"  O62 large_time: size={lay_large.size} frame={lay_large.frame_w}x{lay_large.frame_h} "
         f"baseline={lay_large.baseline} frames={len(lay_large.frames)}")
    info(f"  O62 small_time: size={lay_small.size} frame={lay_small.frame_w}x{lay_small.frame_h} "
         f"baseline={lay_small.baseline} frames={len(lay_small.frames)}")

    tmpdir = tempfile.mkdtemp(prefix="vfc-font-test-")
    try:
        # =================================================================
        # 1. TTF 解析稳定性
        # =================================================================
        print("\n--- 1. TTF 解析稳定性 ---")
        check(font.units_per_em > 0 and font.num_glyphs > 1,
              "1.0 字体基本度量有效（units_per_em>0、numGlyphs>1）")
        check(isinstance(family, str) and family.strip() != "",
              f"1.1 family_name() 可读（{family!r}）")

        gid_digit0 = font.glyph_index("0")
        o_a = font.outline(gid_digit0, curve_steps=8)
        o_b = font.outline(gid_digit0, curve_steps=8)
        pts_a = sum(len(c) for c in o_a.contours)
        pts_b = sum(len(c) for c in o_b.contours)
        check(pts_a == pts_b and pts_a > 0,
              f"1.2 同字形两次 outline(curve_steps=8) 轮廓点数完全相等（{pts_a} 点）")
        check(o_a.bbox == o_b.bbox,
              f"1.3 同字形两次 outline 的 bbox 完全相等（{o_a.bbox}）")
        check(o_a.advance == o_b.advance and o_a.advance > 0,
              f"1.4 同字形两次 outline 的 advance 相等（{o_a.advance} units）")
        check(o_a.empty is False, "1.5 数字 '0' 不是空字形（empty=False）")

        o4 = font.outline(gid_digit0, curve_steps=4)
        o16 = font.outline(gid_digit0, curve_steps=16)
        pts4 = sum(len(c) for c in o4.contours)
        pts16 = sum(len(c) for c in o16.contours)
        check(pts4 != pts16,
              f"1.6 curve_steps=4 与 16 的轮廓点数不同（{pts4} vs {pts16}）")
        check(pts4 < pts16, f"1.7 curve_steps 越大点数越多（{pts4} < {pts16}）")
        bbox_dev = max(abs(o4.bbox[i] - o16.bbox[i]) for i in range(4))
        check(bbox_dev <= 1,
              f"1.8 curve_steps=4 与 16 的 bbox 逐分量差 ≤1 unit（实测最大差 {bbox_dev}）")

        digit_gids = [font.glyph_index(str(i)) for i in range(10)]
        check(all(g != 0 for g in digit_gids),
              f"1.9 数字 0..9 全部有字形（gid≠0；{digit_gids}）")
        advances = [font.advance(g) for g in digit_gids]
        check(len(set(advances)) == 1,
              f"1.10 数字 0..9 的 advance 全相等（tabular；{advances}）")

        bb0 = font.glyph_bbox(gid_digit0)
        check(bb0 is not None and all(abs(bb0[i] - o_a.bbox[i]) <= 1 for i in range(4)),
              f"1.11 glyph_bbox('0') 与 outline 展平后的 bbox 一致（≤1 unit，{bb0} vs {o_a.bbox}）")

        if is_roboto:
            check(font.glyph_index("#") == 8,
                  f"1.12 Roboto 事实：'#' 有字形（gid={font.glyph_index('#')}，按实测锁 8）")
        else:
            skip("1.12 Roboto '#' gid=8 事实", "当前测试字体不是 Roboto")

        # =================================================================
        # 2. 栅格化确定性
        # =================================================================
        print("\n--- 2. 栅格化确定性 ---")
        w_l, h_l = lay_large.frame_w, lay_large.frame_h
        fr0 = lay_large.frames[0]
        outline0 = font.outline(fr0["gid"], curve_steps=8)

        def fill_large(samples=4):
            return raster.fill(outline0.contours, w_l, h_l, lay_large.s, lay_large.s,
                               fr0["dx"], lay_large.baseline, samples=samples)

        cov_a = fill_large()
        cov_b = fill_large()
        check(cov_a == cov_b,
              f"2.1 同一字形两次 fill() 输出字节完全相同（{len(cov_a)} 字节）")
        check(len(cov_a) == w_l * h_l and max(cov_a) <= 255,
              f"2.2 覆盖率为 w×h={w_l}x{h_l} 个 0..255 字节")
        check(any(cov_a), "2.3 覆盖率为 0 之外确有墨迹（字形真的被栅格化）")

        rgba_a = atlas.render_rgba(font, lay_large, fr0, outline=outline0)
        rgba_b = atlas.render_rgba(font, lay_large, fr0,
                                   outline=font.outline(fr0["gid"], curve_steps=8))
        check(rgba_a == rgba_b and len(rgba_a) == w_l * h_l * 4,
              "2.4 同一字形两次 RGBA 渲染逐字节相同（w×h×4）")

        png_a = png.write_png_bytes(w_l, h_l, rgba_a)
        png_b = png.write_png_bytes(w_l, h_l, rgba_b)
        check(png_a == png_b,
              f"2.5 同一字形生成的 PNG 字节完全一致（golden 可复现，{len(png_a)} 字节）")
        png_a2 = png.write_png_bytes(w_l, h_l, rgba_a)
        check(png_a == png_a2, "2.6 同一份 RGBA 再写一次 PNG 依然逐字节相同（PNG 无时间戳/随机）")
        rw, rh, r_rgba = png.read_png_bytes(png_a)
        check((rw, rh) == (w_l, h_l) and r_rgba == rgba_a,
              "2.7 PNG 写→读回 RGBA 无损（尺寸与像素全等）")

        # 4px 超小：把字形缩到 4×4 画布（按 bbox 适配），另外再按 em=4px 缩放一次
        bw = outline0.bbox[2] - outline0.bbox[0]
        bh = outline0.bbox[3] - outline0.bbox[1]
        check(bw > 0 and bh > 0, f"2.8 字形 bbox 有面积（{bw}x{bh} units）")
        tiny_sx, tiny_sy = 4.0 / bw, 4.0 / bh
        cov_tiny = raster.fill(outline0.contours, 4, 4, tiny_sx, tiny_sy,
                               -outline0.bbox[0] * tiny_sx, outline0.bbox[3] * tiny_sy)
        check(len(cov_tiny) == 16,
              f"2.9 4×4 超小画布能跑不崩（覆盖率 16 字节，墨迹 {sum(cov_tiny)}）")
        check(cov_tiny == raster.fill(outline0.contours, 4, 4, tiny_sx, tiny_sy,
                                      -outline0.bbox[0] * tiny_sx, outline0.bbox[3] * tiny_sy),
              "2.10 4×4 超小画布同样确定性（两次字节相同）")
        cov_em4 = raster.fill(outline0.contours, 4, 4, 4.0 / font.units_per_em,
                              4.0 / font.units_per_em, 0.0, 4.0)
        check(len(cov_em4) == 16, "2.11 em=4px 的极小字号同样能跑不崩（4×4 画布）")

        # >100px 超大字：size=200 让帧高 >100，且墨迹占高必须 >100px
        cfg_big = dict(cfg_large, size=200)
        lay_big = atlas.layout(font, cfg_big, ["0"])
        check(lay_big.frame_h > 100,
              f"2.12 超大字帧高 >100px（size=200 → {lay_big.frame_w}x{lay_big.frame_h}）")
        o_big = font.outline(lay_big.frames[0]["gid"], curve_steps=8)
        cov_big = raster.fill(o_big.contours, lay_big.frame_w, lay_big.frame_h,
                              lay_big.s, lay_big.s, lay_big.frames[0]["dx"], lay_big.baseline)
        _, _, ink_h = _ink_span(cov_big, lay_big.frame_w, lay_big.frame_h)
        check(ink_h > 100,
              f"2.13 超大字墨迹占高 >100px（实测 {ink_h}px / 帧高 {lay_big.frame_h}px）")
        check(ink_h <= lay_big.frame_h, "2.14 超大字墨迹不越出帧高")

        # =================================================================
        # 3. 图集往返（ImageArray → decode_list）
        # =================================================================
        print("\n--- 3. 图集往返（atlas.build → image.decode_list） ---")
        out_rle = os.path.join(tmpdir, "atlas-rle")
        res_rle = atlas.build(font, o62, "large_time", out_rle, sign="index256",
                              compress="rle", license_spdx="own",
                              license_source="tests/font.py", font_path=font_path)
        with open(os.path.join(out_rle, "atlas.json"), encoding="utf-8") as fp:
            meta_rle = json.load(fp)
        with open(os.path.join(out_rle, "atlas.bin"), "rb") as fp:
            blk_rle = fp.read()
        d_rle = image.decode_list(blk_rle)
        exp_raw = image.expected_raw_len(d_rle["w"], d_rle["h"], d_rle["sign"])

        check(meta_rle["frame_count"] == 12,
              f"3.1 atlas.json frame_count==12（profile 字符集 12 帧，实测 {meta_rle['frame_count']}）")
        check(d_rle["count"] == meta_rle["frame_count"],
              f"3.2 解回帧数 == frame_count（{d_rle['count']}）")
        check((d_rle["w"], d_rle["h"]) == (meta_rle["frame_w"], meta_rle["frame_h"]),
              f"3.3 解回帧尺寸 == atlas.json 的 {meta_rle['frame_w']}x{meta_rle['frame_h']}")
        check(all(len(r) == exp_raw for r in d_rle["raws"]),
              f"3.4 每帧 raw 长度 == expected_raw_len(w,h,sign)（{exp_raw} 字节）")
        pal_ok = all(sum(r[:image.PALETTE_BYTES]) > 0 and
                     sum(r[3:image.PALETTE_BYTES:4]) > 0 for r in d_rle["raws"])
        check(pal_ok, "3.5 每帧前 1024B 调色板非空且含 alpha（调色板没坏）")
        ink_ok = all(_alpha_ink(image.raw_to_rgba(d_rle["w"], d_rle["h"],
                                                  d_rle["sign"], r)) > 0
                     for r in d_rle["raws"])
        check(ink_ok, "3.6 每帧解回的 RGBA 都有非零 alpha 像素（索引回查正确）")
        check(blk_rle[2] != 0 and d_rle["compressed"] is True,
              f"3.7 压缩分支块头 [2]={blk_rle[2]}（≠0，默认 rle）")
        check(blk_rle[1] == meta_rle["frame_count"],
              f"3.8 块头 count == frame_count（{blk_rle[1]}）")
        check(len(blk_rle) == meta_rle["atlas_bin_bytes"],
              f"3.9 atlas.bin 字节数 == atlas.json 记录的 {meta_rle['atlas_bin_bytes']}")

        frame_pngs = sorted(glob.glob(os.path.join(out_rle, "*.png")))
        check(len(frame_pngs) == 12, f"3.10 12 张帧 PNG 已落盘（实际 {len(frame_pngs)}）")
        png_dims = [png.read_png(p)[:2] for p in frame_pngs]
        check(all(d == (d_rle["w"], d_rle["h"]) for d in png_dims),
              f"3.11 每张帧 PNG 的尺寸 == 图集帧尺寸（{d_rle['w']}x{d_rle['h']}）")
        check(all(meta_rle["frames"][i]["png"] == os.path.basename(frame_pngs[i])
                  for i in range(12)),
              "3.12 atlas.json frames[].png 与落盘文件名一一对应")

        out_none = os.path.join(tmpdir, "atlas-none")
        res_none = atlas.build(font, o62, "large_time", out_none, sign="index256",
                               compress="none", license_spdx="own",
                               license_source="tests/font.py", font_path=font_path)
        with open(os.path.join(out_none, "atlas.json"), encoding="utf-8") as fp:
            meta_none = json.load(fp)
        with open(os.path.join(out_none, "atlas.bin"), "rb") as fp:
            blk_none = fp.read()
        d_none = image.decode_list(blk_none)
        exp_none = image.expected_raw_len(d_none["w"], d_none["h"], d_none["sign"])
        body_len = int.from_bytes(blk_none[8:12], "little")
        check(d_none["count"] == 12, f"3.13 未压缩解回帧数 == 12（{d_none['count']}）")
        check(blk_none[2] == 0 and d_none["compressed"] is False,
              f"3.14 未压缩分支块头 [2]==0（实测 {blk_none[2]}，无长度表）")
        check(body_len == d_none["count"] * exp_none,
              f"3.15 body_len == count×expected_raw_len（{body_len} == 12×{exp_none}）")
        check(all(len(r) == exp_none for r in d_none["raws"]),
              "3.16 未压缩每帧 raw 长度 == expected_raw_len")
        check(all(a == b for a, b in zip(d_rle["raws"], d_none["raws"])),
              "3.17 压缩与未压缩解回的帧 raw 逐字节相同（同一份渲染，编码形态无关）")
        check((d_none["w"], d_none["h"]) == (d_rle["w"], d_rle["h"]),
              "3.18 两种压缩形态的帧几何一致")
        check(meta_none["frame_w"] == meta_rle["frame_w"] and
              meta_none["frame_h"] == meta_rle["frame_h"],
              "3.19 atlas.json 帧几何与压缩方式无关")

        lic = meta_rle["font"]["license"]
        check(lic.get("declared") is True and lic.get("spdx") == "own"
              and lic.get("allowed") is True,
              f"3.20 许可证声明生效（spdx=own、declared、allowed，{lic}）")
        sha = meta_rle["font"]["sha256"]
        check(isinstance(sha, str) and len(sha) == 64,
              f"3.21 atlas.json 记了字体文件 sha256 溯源（{len(sha) if sha else 0} 位）")
        check(meta_rle["font"]["units_per_em"] == font.units_per_em,
              "3.22 atlas.json 的 units_per_em == 字体真实值")
        check(not any("未声明字体许可证" in w for w in res_rle["warnings"]),
              "3.23 已声明许可证时不再打「未声明」风险警告")

        # =================================================================
        # 4. 参数化：规格来自 profile，不是常量
        # =================================================================
        print("\n--- 4. 参数化：large_time / small_time 来自 profile ---")
        spec_large = o62.font_role("large_time")
        spec_small = o62.font_role("small_time")
        check(spec_large["source"] == "profile",
              f"4.1 O62 large_time 的规格来源是 profile（source={spec_large['source']}）")
        check(lay_large.size == spec_large["size"],
              f"4.2 large_time size == profile.font_role('large_time')['size']"
              f"（{lay_large.size} vs {spec_large['size']}）")
        check(lay_small.size == spec_small["size"],
              f"4.3 small_time size == profile.font_role('small_time')['size']"
              f"（{lay_small.size} vs {spec_small['size']}）")
        check(lay_large.size != lay_small.size,
              f"4.4 large_time 与 small_time 的 size 必须不同（{lay_large.size} vs {lay_small.size}）")
        check((lay_large.frame_w, lay_large.frame_h) !=
              (lay_small.frame_w, lay_small.frame_h),
              f"4.5 两档 frame_w×frame_h 必须不同"
              f"（{lay_large.frame_w}x{lay_large.frame_h} vs "
              f"{lay_small.frame_w}x{lay_small.frame_h}）")

        upe = font.units_per_em
        exp_h = (cfg_large["pad_top"] + _ceil_div(font.ascent * lay_large.size, upe)
                 + _ceil_div(-font.descent * lay_large.size, upe) + cfg_large["pad_bottom"])
        check(lay_large.frame_h == exp_h,
              f"4.6 frame_h 由字体 ascent/descent 推导（{lay_large.frame_h} == {exp_h}）")
        max_adv = max(f["advance"] for f in lay_large.frames)
        exp_w = (cfg_large["pad_left"] + _ceil_div(max_adv * lay_large.size, upe)
                 + cfg_large["spacing"] + cfg_large["pad_right"])
        check(lay_large.frame_w == exp_w,
              f"4.7 frame_w 由字符集 max advance 推导（{lay_large.frame_w} == {exp_w}）")
        check(lay_large.baseline == cfg_large["pad_top"] + lay_large.ascent_px,
              f"4.8 baseline == pad_top + ascent_px（{lay_large.baseline}）")

        out_small = os.path.join(tmpdir, "atlas-small")
        res_small = atlas.build(font, o62, "small_time", out_small, sign="index256",
                                license_spdx="own", license_source="tests/font.py",
                                font_path=font_path)
        check((res_small["frame_w"], res_small["frame_h"]) ==
              (lay_small.frame_w, lay_small.frame_h),
              f"4.9 small_time 落盘帧尺寸 == layout"
              f"（{res_small['frame_w']}x{res_small['frame_h']}）")
        check((res_small["frame_w"], res_small["frame_h"]) !=
              (res_rle["frame_w"], res_rle["frame_h"]),
              "4.10 两档落盘产物帧尺寸不同（规格确实参数化了）")
        check(res_small["size"] == spec_small["size"] and
              res_rle["size"] == spec_large["size"],
              "4.11 落盘汇总的 font_size 也来自 profile 的两档值")
        check(res_small["size"] != res_rle["size"],
              f"4.12 落盘汇总字号不同（{res_small['size']} vs {res_rle['size']}）")

        # =================================================================
        # 5. 边界：空字符集 / 缺字豆腐块
        # =================================================================
        print("\n--- 5. 边界：空字符集 / 缺字豆腐块 ---")
        empty_layout_err = None
        try:
            atlas.layout(font, cfg_large, "")
        except atlas.AtlasError as e:
            empty_layout_err = str(e)
        check(empty_layout_err is not None and "空" in empty_layout_err,
              f"5.1 layout 空字符集明确报错（{empty_layout_err!r}）")

        out_empty = os.path.join(tmpdir, "atlas-empty")
        empty_build_err = None
        try:
            atlas.build(font, o62, "large_time", out_empty, chars="",
                        font_path=font_path)
        except atlas.AtlasError as e:
            empty_build_err = str(e)
        check(empty_build_err is not None and "空" in empty_build_err,
              f"5.2 build 空字符集明确报错（{empty_build_err!r}）")
        check(not os.path.exists(os.path.join(out_empty, "atlas.bin")) and
              not os.path.exists(os.path.join(out_empty, "atlas.json")),
              "5.3 空字符集不许产出空图集（没有 atlas.bin / atlas.json 落盘）")

        gid_missing = font.glyph_index(0x4E00)
        if is_roboto:
            check(gid_missing == 0,
                  "5.4 Roboto 事实：未覆盖码位 U+4E00 无字形（gid=0）")
        else:
            skip("5.4 U+4E00 缺字事实", "当前测试字体不是 Roboto")

        if gid_missing != 0:
            skip("5.5-5.10 缺字豆腐块",
                 f"该测试字体覆盖了 U+4E00（gid={gid_missing}），换字体/换码位才能测")
            out_missing = None
        else:
            out_missing = os.path.join(tmpdir, "atlas-missing")
            res_missing = atlas.build(font, o62, "large_time", out_missing, chars="\u4e00",
                                      license_spdx="own", license_source="tests/font.py",
                                      font_path=font_path)
            with open(os.path.join(out_missing, "atlas.json"), encoding="utf-8") as fp:
                meta_missing = json.load(fp)
            check(res_missing["count"] == 1,
                  f"5.5 缺字不报错也不丢帧（chars='一' → {res_missing['count']} 帧）")
            check(meta_missing["frames"][0]["gid"] == 0 and
                  meta_missing["frames"][0]["missing"] is True,
                  f"5.6 atlas.json 该帧 missing=true 且 gid=0"
                  f"（gid={meta_missing['frames'][0]['gid']}）")
            check("\u4e00" in meta_missing["missing_chars"],
                  f"5.7 missing_chars 记了这个字符（{meta_missing['missing_chars']}）")
            lay_missing = atlas.layout(font, cfg_large, ["\u4e00"])
            expect_tofu = atlas.render_rgba(font, lay_missing, lay_missing.frames[0],
                                            outline=font.outline(0))
            _, _, got_tofu = png.read_png(os.path.join(
                out_missing, meta_missing["frames"][0]["png"]))
            check(got_tofu == expect_tofu,
                  "5.8 缺字帧渲染的就是 glyph 0 豆腐块（与直接渲 glyph 0 逐字节相同）")
            check(_alpha_ink(got_tofu) > 0,
                  f"5.9 豆腐块有墨而非全透明空帧（alpha 像素 {_alpha_ink(got_tofu)} 个）")
            check(any("缺字" in w for w in res_missing["warnings"]),
                  "5.10 缺字时 stderr 有 [警告]（不静默）")

        # =================================================================
        # 6. 明确失败：复合字形 / CFF(OTTO)
        # =================================================================
        print("\n--- 6. 明确失败：复合字形 / CFF(OTTO) ---")
        colon_gid = font.glyph_index(":")
        colon_is_composite = False
        try:
            font.outline(colon_gid)
        except ttf.TtfError:
            colon_is_composite = True
        if is_roboto:
            check(colon_gid == 31,
                  f"6.1 Roboto 事实：':' 是复合字形（gid={colon_gid}，按实测锁 31）")
            colon_composite = True
        else:
            skip("6.1 Roboto ':' gid=31 事实", "当前测试字体不是 Roboto")
            colon_composite = colon_is_composite
        if not colon_composite:
            skip("6.2-6.9 复合字形拒绝", f"该测试字体 ':' 不是复合字形（gid={colon_gid}）")

        out_comp = os.path.join(tmpdir, "atlas-composite")
        if colon_composite:
            comp_err = None
            try:
                atlas.build(font, o62, "large_time", out_comp, chars=":0",
                            font_path=font_path)
            except atlas.AtlasError as e:
                comp_err = str(e)
            check(comp_err is not None and "复合字形" in comp_err,
                  "6.2 复合字形默认硬失败，信息含「复合字形」"
                  + (f"（{comp_err.splitlines()[0][:80]}）" if comp_err else ""))
            check(not os.path.exists(os.path.join(out_comp, "atlas.bin")) and
                  not os.path.exists(os.path.join(out_comp, "atlas.json")),
                  "6.3 复合字形失败时不留残缺图集（没有 atlas.bin / atlas.json）")
            check(comp_err is not None and "skip-unsupported" in comp_err,
                  "6.4 报错信息给出 --skip-unsupported 逃生口")

            out_skip = os.path.join(tmpdir, "atlas-skip")
            res_skip = atlas.build(font, o62, "large_time", out_skip, chars=":0",
                                   skip_unsupported=True, license_spdx="own",
                                   license_source="tests/font.py", font_path=font_path)
            with open(os.path.join(out_skip, "atlas.json"), encoding="utf-8") as fp:
                meta_skip = json.load(fp)
            check(meta_skip["frames"][0]["unsupported"] is True,
                  "6.5 skip_unsupported=True 不抛异常，且该帧标 unsupported=true")
            check(all(f["unsupported"] is False for f in meta_skip["frames"][1:]),
                  "6.6 skip 只影响复合字形那一帧（其它帧 unsupported=false）")
            check(res_skip["count"] == 2 and len(meta_skip["unsupported_chars"]) == 1,
                  f"6.7 skip 后仍出 2 帧、只记 1 个被跳过字符"
                  f"（{meta_skip['unsupported_chars']}）")
            lay_skip = atlas.layout(font, cfg_large, [":", "0"])
            expect_skip_tofu = atlas.render_rgba(font, lay_skip, lay_skip.frames[0],
                                                 outline=font.outline(0))
            _, _, got_skip_tofu = png.read_png(os.path.join(
                out_skip, meta_skip["frames"][0]["png"]))
            check(got_skip_tofu == expect_skip_tofu,
                  "6.8 skip 后该帧退化成 glyph 0 豆腐块（逐字节相同）")
            check(any("豆腐块" in w for w in res_skip["warnings"]),
                  "6.9 skip 时 stderr 明确提示退化成豆腐块（不静默）")

        if os.path.isfile(OTF_CANDIDATE):
            otf_err = None
            try:
                ttf.Font.load(OTF_CANDIDATE)
            except ttf.TtfError as e:
                otf_err = str(e)
            check(otf_err is not None,
                  f"6.10 CFF/OTTO 字体 Font.load 必须抛 TtfError"
                  f"（{os.path.basename(OTF_CANDIDATE)}）")
            check(otf_err is not None and "CFF" in otf_err,
                  "6.11 错误信息直指 CFF 轮廓不支持（不是含糊的解析失败）")
            atlas_err = None
            try:
                atlas.load_font(OTF_CANDIDATE)
            except atlas.AtlasError as e:
                atlas_err = str(e)
            check(atlas_err is not None,
                  "6.12 atlas.load_font 把 OTF 失败包成 AtlasError（CLI 侧 exit 2 的入口）")
        else:
            skip("6.10-6.12 CFF/OTTO 必须被拒", f"{OTF_CANDIDATE} 不存在")

        # =================================================================
        # 7. 多机型预留：font_role() 不抛异常
        # =================================================================
        print("\n--- 7. 多机型预留：font_role() 永不抛异常 ---")
        n67 = profile.find(devices, "n67")
        mi7pro = profile.find(devices, "mi7pro")
        n67_err = mi7_err = None
        try:
            n67_spec = n67.font_role("large_time")
        except Exception as e:                               # noqa: BLE001
            n67_spec, n67_err = None, f"{type(e).__name__}: {e}"
        try:
            mi7_spec = mi7pro.font_role("large_time")
        except Exception as e:                               # noqa: BLE001
            mi7_spec, mi7_err = None, f"{type(e).__name__}: {e}"
        check(n67_err is None and isinstance(n67_spec, dict),
              f"7.1 n67（size=[0,0]，无 font 字段）font_role 不抛异常（{n67_err}）")
        check(mi7_err is None and isinstance(mi7_spec, dict),
              f"7.2 mi7pro（220×358，无 font 字段）font_role 不抛异常（{mi7_err}）")
        check(n67_spec["source"] == "fallback",
              f"7.3 n67 走 fallback（source={n67_spec['source']}）")
        defaults = (n67.font_defaults or {}).get("roles") or {}
        fallback_size = (defaults.get("large_time") or {}).get("fallback_size")
        check(n67_spec["size"] == fallback_size,
              f"7.4 n67 的 size == font_defaults 的 fallback_size"
              f"（{n67_spec['size']} vs {fallback_size}）")
        check(mi7_spec["source"] == "ratio",
              f"7.5 mi7pro 走 ratio（source={mi7_spec['source']}）")
        ratio = (defaults.get("large_time") or {}).get("ratio")
        expect_mi7 = max(1, int(round(mi7pro.short_side * ratio)))
        check(mi7_spec["size"] == expect_mi7,
              f"7.6 mi7pro 的 size == round(短边×ratio)"
              f"（{mi7_spec['size']} vs {expect_mi7}，短边 {mi7pro.short_side}）")
        check(mi7_spec["size"] != spec_large["size"],
              f"7.7 mi7pro 的 large_time 字号与 O62 的 {spec_large['size']} 不同"
              f"（{mi7_spec['size']}）")
        check(n67_spec["size"] == spec_large["size"],
              f"7.8 n67 无分辨率时回落的字号与 O62 相同（{n67_spec['size']}，这是 fallback 的定义）")
        check(spec_large["source"] == "profile" and n67_spec["source"] == "fallback"
              and mi7_spec["source"] == "ratio",
              "7.9 三种 source 互不相同（profile / fallback / ratio）")
        check(isinstance(spec_large.get("chars"), list) and
              spec_large["chars"] == spec_large["frames"] and
              len(spec_large["chars"]) == 12,
              "7.10 font_role 同时返回 frames/chars 别名且一致（12 帧）")
        role_ok = {"n67": True, "mi7pro": True}
        for name, prof in (("n67", n67), ("mi7pro", mi7pro)):
            for role in atlas.ROLES:
                try:
                    prof.font_role(role)
                except Exception:                            # noqa: BLE001
                    role_ok[name] = False
        check(role_ok["n67"], "7.11 n67 三个角色 font_role 全都不抛异常")
        check(role_ok["mi7pro"], "7.12 mi7pro 三个角色 font_role 全都不抛异常")

        # =================================================================
        # 8. 阶段 5 端到端装包
        # =================================================================
        print("\n--- 8. 阶段 5 端到端装包 ---")
        # 为什么不用 samples/O62/third/ext-04：它在 builder.check_references 上有 18 条既存
        # ref 错误（1.9.1 固件包的 Widget 子项 ref 解析问题，与本任务无关），vfc build 会在
        # 「替换图集」后被引用完整性检查拒绝。ext-01 引用完整（check_references == []），
        # 且带 4 个 index256 图集（key 0x03000000..0x03000003），正好适合当模板。
        if not os.path.isfile(SAMPLE_TEMPLATE):
            skip("8.x 端到端装包",
                 f"{os.path.relpath(SAMPLE_TEMPLATE, ROOT)} 不存在"
                 "（样本 .bin 不入库，请先放 O62 第三方样本）")
        else:
            tmpl_mtime = os.stat(SAMPLE_TEMPLATE).st_mtime_ns
            with open(SAMPLE_TEMPLATE, "rb") as fp:
                tmpl_orig = fp.read()
            tmpl_copy = os.path.join(tmpdir, "third-ext-01.bin")
            shutil.copyfile(SAMPLE_TEMPLATE, tmpl_copy)
            with open(tmpl_copy, "rb") as fp:
                tmpl_copy_bytes = fp.read()
            check(tmpl_copy_bytes == tmpl_orig,
                  f"8.1 模板是临时目录里的逐字节副本（{len(tmpl_orig)} 字节）")

            srcs = [os.path.join(res_rle["outdir"], f["png"])
                    for f in meta_rle["frames"]]
            check(len(srcs) == 12 and all(os.path.isfile(p) for p in srcs),
                  f"8.2 12 张帧 PNG 全部可读（{len(srcs)} 个绝对路径）")

            proj = {
                "version": 2, "target": "O62", "name": "font-atlas-test",
                "canvas": {"w": 464, "h": 464},
                "template": tmpl_copy, "images": [],
                "aod": {"enabled": True, "elements": []},
                "arrays": [{"key": "0x03000000", "srcs": srcs, "sign": "index256"}],
            }
            proj_path = os.path.join(tmpdir, "project.json")
            with open(proj_path, "w", encoding="utf-8") as fp:
                json.dump(proj, fp, ensure_ascii=False, indent=2)

            out_bin = os.path.join(tmpdir, "font-atlas-test.bin")
            rc_b, out_b, err_b = _run_cli(cli_main, ["build", proj_path, "-o", out_bin])
            check(rc_b == 0,
                  f"8.3 vfc build 出包成功（rc={rc_b}）"
                  + (f" stderr 尾部={err_b.strip()[-300:]}" if rc_b != 0 else ""))
            check("改动 1 处" in out_b,
                  "8.4 报告只改了 1 处（arrays 里的那一个图集）")
            check("替换图集 0x03000000" in out_b,
                  "8.5 报告里点名替换图集 0x03000000")
            check(os.path.isfile(out_bin), "8.6 产物 .bin 已落盘")

            pkg = None
            try:
                pkg = Package.from_file(out_bin)
            except NotAPackage as e:
                check(False, f"8.7 产物不是可解析的 vela 包：{e}")
            if pkg is not None:
                with open(out_bin, "rb") as fp:
                    out_bytes = fp.read()
                check(True, f"8.7 产物可被 Package.from_file 解析（{len(out_bytes)} 字节）")
                rec = next((r for r in pkg.images() if r.key == TARGET_KEY), None)
                check(rec is not None,
                      f"8.8 产物里存在图集 0x{TARGET_KEY:08X}（type3）")
                if rec is not None:
                    blk8 = pkg.blob(rec)
                    d8 = image.decode_list(blk8)
                    exp8 = image.expected_raw_len(d8["w"], d8["h"], d8["sign"])
                    check(d8["count"] == 12,
                          f"8.9 产物该图集解回 12 帧（{d8['count']}）")
                    check((d8["w"], d8["h"]) ==
                          (res_rle["frame_w"], res_rle["frame_h"]),
                          f"8.10 产物帧尺寸 == atlas 的 frame_w×frame_h"
                          f"（{d8['w']}x{d8['h']} vs 图集 {res_rle['frame_w']}x"
                          f"{res_rle['frame_h']}）")
                    check(all(len(r) == exp8 for r in d8["raws"]),
                          f"8.11 产物每帧 raw 长度 == expected_raw_len（{exp8}）")
                    check(all(_alpha_ink(image.raw_to_rgba(d8["w"], d8["h"],
                                                           d8["sign"], r)) > 0
                              for r in d8["raws"]),
                          "8.12 产物每帧解回的 RGBA 都有可见像素（图集内容没坏）")
                    check(not builder.check_references(pkg),
                          "8.13 换图集后全包引用仍完整（check_references 为空）")
                    rc_v, out_v, err_v = _run_cli(cli_main, ["verify", out_bin])
                    check(rc_v == 0 and "OK" in out_v and "bad=0" in out_v,
                          f"8.14 vfc verify 通过（rc={rc_v}，bad=0）"
                          + (f" stderr 尾部={err_v.strip()[-200:]}" if rc_v != 0 else ""))
                    model = PackageModel.from_package(pkg)
                    check(model.to_bytes() == out_bytes,
                          "8.15 库级 rebuild 幂等：PackageModel.to_bytes() 与产物逐字节相同")
                    re_bin = os.path.join(tmpdir, "font-atlas-test-rebuild.bin")
                    rc_r, out_r, err_r = _run_cli(
                        cli_main, ["rebuild", out_bin, "-o", re_bin])
                    same = (os.path.isfile(re_bin) and
                            open(re_bin, "rb").read() == out_bytes)
                    check(rc_r == 0 and same,
                          f"8.16 CLI 级 rebuild 幂等（rc={rc_r}，逐字节相同={same}）"
                          + (f" stderr 尾部={err_r.strip()[-200:]}" if rc_r != 0 else ""))
                    info(f"     产物 {len(out_bytes)} 字节 / 图集块 {len(blk8)} 字节 / "
                         f"{d8['count']} 帧 {d8['w']}x{d8['h']} / "
                         f"模板 {len(tmpl_orig)} 字节")
            check(os.stat(SAMPLE_TEMPLATE).st_mtime_ns == tmpl_mtime,
                  "8.17 样本原件 mtime 未变（只用了临时副本，没有就地改）")
            with open(SAMPLE_TEMPLATE, "rb") as fp:
                check(fp.read() == tmpl_orig,
                      "8.18 样本原件逐字节未变（端到端没动 samples/）")

        # =================================================================
        # 9. 不许退化：sample1 逐字节回环
        # =================================================================
        print("\n--- 9. 不许退化：samples/O62/sample1.bin 逐字节回环 ---")
        if not os.path.isfile(SAMPLE_REBUILD):
            skip("9.x sample1 逐字节回环",
                 f"{os.path.relpath(SAMPLE_REBUILD, ROOT)} 不存在（样本 .bin 不入库）")
        else:
            with open(SAMPLE_REBUILD, "rb") as fp:
                s1 = fp.read()
            pkg1 = Package.from_file(SAMPLE_REBUILD)
            check(PackageModel.from_package(pkg1).to_bytes() == s1,
                  f"9.1 库级：PackageModel.from_package(...).to_bytes() 与原文件逐字节相同"
                  f"（{len(s1)} 字节）")
            s1_re = os.path.join(tmpdir, "sample1-rebuild.bin")
            rc9, out9, err9 = _run_cli(
                cli_main, ["rebuild", SAMPLE_REBUILD, "-o", s1_re])
            same9 = (os.path.isfile(s1_re) and
                     open(s1_re, "rb").read() == s1)
            check(rc9 == 0 and same9,
                  f"9.2 CLI 级：vfc rebuild 逐字节一致（rc={rc9}，相同={same9}）"
                  + (f" stderr 尾部={err9.strip()[-200:]}" if rc9 != 0 else ""))

        # =================================================================
        # 10. CLI 冒烟：vfc font（docs/font-atlas-spec.md §8 的两条命令）
        # =================================================================
        print("\n--- 10. CLI 冒烟：vfc font 两档参数化 ---")
        cli_dims = {}
        for i, (role, lay) in enumerate((("large_time", lay_large),
                                         ("small_time", lay_small)), start=1):
            outd = os.path.join(tmpdir, f"cli-{role}")
            rc10, out10, err10 = _run_cli(cli_main, [
                "font", font_path, "--device", "O62", "--role", role,
                "-o", outd, "--license", "own", "--license-source", "tests/font.py"])
            check(rc10 == 0,
                  f"10.{i} vfc font --role {role} 退出码 0（rc={rc10}）"
                  + (f" stderr 尾部={err10.strip()[-200:]}" if rc10 != 0 else ""))
            meta_path = os.path.join(outd, "atlas.json")
            check(os.path.isfile(meta_path),
                  f"10.{i + 2} vfc font --role {role} 落盘了 atlas.json")
            if os.path.isfile(meta_path):
                with open(meta_path, encoding="utf-8") as fp:
                    meta10 = json.load(fp)
                check(meta10["size"] == lay.size and meta10["frame_w"] == lay.frame_w
                      and meta10["frame_h"] == lay.frame_h,
                      f"10.{i + 4} CLI 产出的 size/frame 与 profile 推导一致"
                      f"（{meta10['size']} / {meta10['frame_w']}x{meta10['frame_h']}）")
                check(meta10["frame_count"] == 12,
                      f"10.{i + 6} CLI 产出 12 帧（{meta10['frame_count']}）")
                cli_dims[role] = (meta10["frame_w"], meta10["frame_h"])
        check(len(cli_dims) == 2 and cli_dims["large_time"] != cli_dims["small_time"],
              f"10.9 两条 CLI 命令的帧尺寸不同"
              f"（{cli_dims.get('large_time')} vs {cli_dims.get('small_time')}）")
    except Exception as e:                                   # noqa: BLE001
        import traceback
        check(False, f"测试脚本异常中止：{type(e).__name__}: {e}")
        traceback.print_exc()
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    # ----------------------------------------------------------------- 汇总
    total = checks
    if skips:
        print(f"\n跳过 {len(skips)} 条（环境缺样本/字体，不是失败）：")
        for s in skips:
            print(f"SKIP  {s}")
    if failures:
        for f in failures:
            print(f"FAIL  {f}")
        print(f"\n{total - len(failures)}/{total} 通过")
        return 1
    print(f"\n{total}/{total} 通过")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
