# SPDX-License-Identifier: GPL-3.0-or-later
"""命令行入口：python -m vfc <command>

已可用：parse / verify / devices / rebuild / build
M2-M3 占位：render / install（install 已暂停，见 待开发/README.md）

    python3 -m vfc parse   a.bin -o out/        # 解析并导出结构 + 图像
    python3 -m vfc verify  a.bin b.bin          # 结构自检
    python3 -m vfc rebuild a.bin -o b.bin       # 解析→重打包，逐字节比对（不等 exit 1）
    python3 -m vfc build   project.json -o b.bin  # 由工程打包（M1 只支持模板替换式）
"""
import argparse
import json
import os
import struct
import sys
import zlib

from . import __version__
from . import image, profile
from .container import Package, NotAPackage


def _ensure(p):
    if not os.path.isdir(p):
        os.makedirs(p, exist_ok=True)


def _png(path, w, h, rgba):
    raw = b"".join(b"\x00" + rgba[y * w * 4:(y + 1) * w * 4] for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def cmd_parse(args):
    try:
        pkg = Package.from_file(args.bin)
    except NotAPackage as e:
        print(f"不是 vela 表盘包：{e}", file=sys.stderr)
        return 2
    print(pkg.summary())
    for w in pkg.warnings:
        print(f"  [warn] {w}", file=sys.stderr)
    outdir = args.out
    ok = bad = 0
    exported = []
    for r in pkg.images():
        blob = pkg.blob(r)
        try:
            if r.type == 2:
                d = image.decode_single(blob)
                exp = image.expected_raw_len(d["w"], d["h"], d["sign"])
                if len(d["raw"]) != exp:
                    raise image.BlockError(f"raw 长度 {len(d['raw'])} != {exp}")
                items = [d]
                names = [f"{r.key:08X}_{d['w']}x{d['h']}"]
            else:
                d = image.decode_list(blob)
                exp = image.expected_raw_len(d["w"], d["h"], d["sign"])
                if any(len(x) != exp for x in d["raws"]):
                    raise image.BlockError("图集内 raw 长度不符")
                items = [dict(w=d["w"], h=d["h"], sign=d["sign"], raw=raw) for raw in d["raws"]]
                names = [f"{r.key:08X}_{i:02d}_{d['w']}x{d['h']}" for i in range(len(items))]
            ok += len(items)
            if outdir:
                _ensure(outdir)
            for it, name in zip(items, names):
                exported.append(dict(key=r.key, type=r.type, w=it["w"], h=it["h"],
                                     sign=it["sign"], name=name))
                if outdir:
                    rgba = image.raw_to_rgba(it["w"], it["h"], it["sign"], it["raw"])
                    _png(os.path.join(outdir, name + ".png"), it["w"], it["h"], rgba)
                    with open(os.path.join(outdir, name + ".raw"), "wb") as f:
                        f.write(it["raw"])
        except Exception as e:  # noqa: BLE001
            bad += 1
            print(f"  [{r.key:08X}] {r} 失败：{e}", file=sys.stderr)
    print(f"图像解码 {ok} 张，失败 {bad} 组")
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(dict(wf_id=pkg.wf_id, name=pkg.wf_name, images=exported), f,
                      ensure_ascii=False, indent=2)
        print(f"清单写入 {args.json}")
    return 0 if bad == 0 else 1


def cmd_verify(args):
    rc = 0
    for path in args.bins:
        try:
            pkg = Package.from_file(path)
        except NotAPackage as e:
            print(f"{path}: 不是表盘包（{e}）")
            rc = 2
            continue
        n_ok = n_bad = 0
        for r in pkg.images():
            blob = pkg.blob(r)
            try:
                if r.type == 2:
                    d = image.decode_single(blob)
                    exp = image.expected_raw_len(d["w"], d["h"], d["sign"])
                    good = len(d["raw"]) == exp
                else:
                    d = image.decode_list(blob)
                    exp = image.expected_raw_len(d["w"], d["h"], d["sign"])
                    good = all(len(x) == exp for x in d["raws"])
            except Exception:  # noqa: BLE001
                good = False
            n_ok += 1 if good else 0
            n_bad += 0 if good else 1
        flag = "OK" if n_bad == 0 else "FAIL"
        print(f"{flag}  {path}  images={n_ok + n_bad} ok={n_ok} bad={n_bad}  "
              f"name={pkg.wf_name}")
        for w in pkg.warnings:
            print(f"  [warn] {w}", file=sys.stderr)
        if n_bad:
            rc = 1
    return rc


def cmd_devices(args):
    devs = profile.load(args.profiles)
    w = max(len(k) for k in devs)
    for k, p in devs.items():
        size = f"{p.size[0]}x{p.size[1]}" if p.size[0] else "待样本确认"
        print(f"{k:<{w}}  {p.name:<14} {p.status:<9} {size:<11} rle={p.rle:<5} install={p.install.get('channel', '-'):<4}")
    return 0


def _todo(name, milestone):
    print(f"[{name}] 尚未实现，计划在 {milestone} 交付。\n"
          f"      进度见 docs/design-v1.md §11 里程碑，或运行 python -m vfc devices 查看机型支持度。",
          file=sys.stderr)
    return 3


def _paused(name):
    print(f"[{name}] 已暂停：安装 / 传输链路整体移入 待开发/（不入库）。\n"
          f"       当前范围只做「表盘编辑 → 导出」。装表盘请用现成工具（AstroBox 等）。\n"
          f"       详见 待开发/README.md。", file=sys.stderr)
    return 3


# ---------------------------------------------------------------------------
# rebuild：解析 -> 重打包 -> 逐字节比对
# ---------------------------------------------------------------------------
def _first_diff(a, b):
    """返回 (偏移, 原始片段, 新片段)；完全一致返回 None"""
    n = min(len(a), len(b))
    for i in range(n):
        if a[i] != b[i]:
            lo = max(0, i - 8)
            hi = min(n, i + 8)
            return i, a[lo:hi], b[lo:hi]
    if len(a) != len(b):
        lo = n
        return lo, a[lo:lo + 8], b[lo:lo + 8]
    return None


def cmd_rebuild(args):
    from .writer import PackageModel
    try:
        pkg = Package.from_file(args.bin)
    except NotAPackage as e:
        print(f"{args.bin}: 不是 vela 表盘包（{e}）", file=sys.stderr)
        return 2
    except OSError as e:
        print(f"读取 {args.bin} 失败：{e}", file=sys.stderr)
        return 2
    for w in pkg.warnings:
        print(f"[warn] {w}", file=sys.stderr)
    # 面块长度用包自身探测值（160 / 176 变体）；rebuild 是「复刻原件」，不覆盖成 profile 值
    model = PackageModel.from_package(pkg)
    for w in model.warnings:
        print(f"[warn] {w}", file=sys.stderr)
    data = model.to_bytes()
    orig = pkg.data
    if args.out:
        out_dir = os.path.dirname(os.path.abspath(args.out))
        _ensure(out_dir)
        with open(args.out, "wb") as f:
            f.write(data)
    for w in getattr(model, "layout_warnings", []):
        print(f"[warn] {w}", file=sys.stderr)
    diff = _first_diff(orig, data)
    if diff is None:
        print(f"OK  {args.bin} 逐字节一致（{len(orig)} 字节）" +
              (f"，已写入 {args.out}" if args.out else ""))
        return 0
    off, old, new = diff
    print(f"FAIL  {args.bin} 重打包后与原件不一致", file=sys.stderr)
    print(f"      长度：原 {len(orig)} / 新 {len(data)}，首个差异 @0x{off:X}", file=sys.stderr)
    print(f"      原  0x{off:06X}: {' '.join(f'{x:02x}' for x in old)}", file=sys.stderr)
    print(f"      新  0x{off:06X}: {' '.join(f'{x:02x}' for x in new)}", file=sys.stderr)
    return 1


# ---------------------------------------------------------------------------
# build：project.json -> bin（v1 模板替换 / v2 自由编辑）
# ---------------------------------------------------------------------------
def cmd_build(args):
    from . import builder as builder_mod
    from . import project as project_mod
    try:
        proj = project_mod.Project.load(args.project)
    except getattr(project_mod, "ProjectError", Exception) as e:
        print(f"工程文件错误：{e}", file=sys.stderr)
        return 2
    for w in proj.warnings():
        print(f"[提示] {w}", file=sys.stderr)

    template = proj.template_path
    if not template:
        print("工程必须写 template（指向一个已有的 .bin 作为容器模板）", file=sys.stderr)
        return 2
    tmpl_errors = proj.check_template()
    if tmpl_errors:
        for e in tmpl_errors:
            print(f"模板校验失败：{e}", file=sys.stderr)
        return 2
    try:
        pkg = Package.from_file(template)
    except NotAPackage as e:
        print(f"模板不是 vela 表盘包：{template}（{e}）", file=sys.stderr)
        return 2
    except OSError as e:
        print(f"读取模板失败：{template}（{e}）", file=sys.stderr)
        return 2

    from .writer import PackageModel
    # 面块长度由 profile.layout.face_block 定（将来 176B 变体只改 devices.json，不改 writer）
    model = PackageModel.from_package(pkg, device=proj.target)
    errors, report = builder_mod.apply_project(model, proj)
    for w in builder_mod.check_consistency(model):
        print(f"[提示] {w}", file=sys.stderr)
    if errors:
        for e in errors:
            print(f"错误：{e}", file=sys.stderr)
        return 2
    changed = bool(proj.images or getattr(proj, "arrays", None)
                   or getattr(proj, "edits", None)
                   or any((getattr(proj, "add", None) or {}).values()))
    if not changed:
        print("提示：工程里没有 images / arrays / edits / add，输出等于模板本身（只重排，不改内容）",
              file=sys.stderr)

    data = model.to_bytes()
    for w in getattr(model, "layout_warnings", []):
        print(f"[warn] {w}", file=sys.stderr)
    out = args.out or os.path.join(os.path.dirname(os.path.abspath(args.project)),
                                   (proj.name or "watchface") + ".bin")
    _ensure(os.path.dirname(os.path.abspath(out)))
    with open(out, "wb") as f:
        f.write(data)
    for line in report:
        print(f"  {line}")
    print(f"OK  {out}  {len(data)} 字节，改动 {len(report)} 处（模板 {os.path.basename(template)}）")
    # 回读自检：重打包结果必须能被重新解析
    try:
        check = Package(data)
    except NotAPackage as e:
        print(f"回读失败：{e}", file=sys.stderr)
        return 1
    for w in check.warnings:
        print(f"[warn] {w}", file=sys.stderr)
    return 0


# ---------------------------------------------------------------------------
# font：字体 -> 位图图集（每帧 PNG + atlas.json + ImageArray 块，阶段 4）
# ---------------------------------------------------------------------------
ROLES_TEXT = "large_time / small_time / label"
SIGNS_TEXT = "index256 / gray / index16 / true32 / true24"


def cmd_font(args):
    from . import atlas as atlas_mod
    devs = profile.load(args.profiles)
    if not args.device:
        known = " / ".join(sorted(devs))
        print(f"必须指定 --device（必填）；已知机型：{known}", file=sys.stderr)
        return 2
    prof = profile.find(devs, args.device)
    if prof is None:
        known = " / ".join(sorted(devs))
        print(f'未知机型 "{args.device}"；已知机型：{known}', file=sys.stderr)
        return 2
    if not args.role:
        print(f"必须指定 --role（必填）；可用角色：{ROLES_TEXT}", file=sys.stderr)
        return 2
    if args.role not in atlas_mod.ROLES:
        print(f'未知角色 "{args.role}"；可用角色：{ROLES_TEXT}', file=sys.stderr)
        return 2
    if not os.path.isfile(args.font):
        print(f"字体文件不存在：{args.font}", file=sys.stderr)
        return 2
    try:
        font = atlas_mod.load_font(args.font)
    except atlas_mod.AtlasError as e:
        print(f"{e}", file=sys.stderr)
        return 2
    try:
        res = atlas_mod.build(
            font, prof, args.role, args.out,
            sign=args.sign, compress=args.compress, size=args.size,
            chars=args.chars, license_spdx=args.license,
            license_source=args.license_source, key=args.key,
            skip_unsupported=args.skip_unsupported, font_path=args.font)
    except atlas_mod.AtlasError as e:
        print(f"{e}", file=sys.stderr)
        return 2
    for warn in res["warnings"]:
        print(warn, file=sys.stderr)
    print(f"device={res['device']} role={res['role']} font_size={res['size']} "
          f"frame={res['frame_w']}x{res['frame_h']} baseline={res['baseline']} "
          f"frames={res['count']} sign={res['sign']} compress={res['compress']} "
          f"-> {res['outdir']}")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="vfc", description="vela 表盘包工具（GPL-3.0）")
    ap.add_argument("--version", action="version", version=f"vfc {__version__}")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("parse", help="解析 resource.bin，导出结构与图像")
    p.add_argument("bin")
    p.add_argument("-o", "--out", help="导出目录（PNG + raw）")
    p.add_argument("--json", help="把图像清单写成 json")
    p.set_defaults(func=cmd_parse)

    p = sub.add_parser("verify", help="结构自检：所有图像必须能完整解码")
    p.add_argument("bins", nargs="+")
    p.set_defaults(func=cmd_verify)

    p = sub.add_parser("devices", help="列出机型 profile 与支持状态")
    p.add_argument("--profiles", help="devices.json 路径")
    p.set_defaults(func=cmd_devices)

    p = sub.add_parser("rebuild", help="解析 → 重打包，逐字节比对（不一致 exit 1）")
    p.add_argument("bin")
    p.add_argument("-o", "--out", help="把重打包结果写到这个路径（便于 diff/cmp）")
    p.set_defaults(func=cmd_rebuild)

    p = sub.add_parser("build",
                       help="由 project.json 打包出 bin（M1 只支持模板替换式："
                            "template 指向已有 .bin，images[] 逐张替换单图）")
    p.add_argument("project", help="project.json 路径")
    p.add_argument("-o", "--out", help="输出 .bin 路径（缺省为工程同名 .bin）")
    p.set_defaults(func=cmd_build)

    p = sub.add_parser("font",
                       help="字体 → 位图图集（每帧 PNG + atlas.json + ImageArray 块；阶段 4）")
    p.add_argument("font", help="TrueType 字体路径（.ttf，静态字重）")
    p.add_argument("--device", default=None, help="机型 id / 别名（必填，见 vfc devices）")
    p.add_argument("--role", default=None,
                   help=f"字号角色（必填）：{ROLES_TEXT}")
    p.add_argument("-o", "--out", required=True, metavar="DIR",
                   help="输出目录（0000_x.png … + atlas.json + atlas.bin）")
    p.add_argument("--size", type=int, default=None,
                   help="仅调试：覆盖 profile 字号（会打印醒目警告）")
    p.add_argument("--chars", default=None,
                   help="覆盖字符集（逐字符，如 0123456789）")
    p.add_argument("--sign", default=None,
                   help=f"像素编码：{SIGNS_TEXT}（缺省取机型默认）")
    p.add_argument("--compress", choices=("rle", "none"), default="rle",
                   help="ImageArray 压缩：rle（默认，[2]=4）/ none（[2]=0，逐帧 raw 直拼）")
    p.add_argument("--license", default=None,
                   help="字体的 SPDX 许可证：OFL-1.1 / Apache-2.0 / own（非白名单 exit 2）")
    p.add_argument("--license-source", default=None,
                   help="许可证来源说明（URL / 随包项目文件 / 作者声明）")
    p.add_argument("--key", default=None,
                   help='project_snippet 的图集 key（如 "0x0300000A"）；缺省写占位 0x03000000')
    p.add_argument("--skip-unsupported", action="store_true",
                   help="复合字形（如 ':'）退化成 glyph 0 豆腐块（默认硬失败 / exit 2；"
                        "给了会列出被跳过的字符并记 unsupported=true）")
    p.add_argument("--profiles", default=None, help="devices.json 路径")
    p.set_defaults(func=cmd_font)

    p = sub.add_parser("render", help="（M2）静态预览渲染")
    p.add_argument("project")
    p.add_argument("-o", "--out")
    p.set_defaults(func=lambda a: _todo("render", "M2"))

    p = sub.add_parser("install", help="（已暂停）直连安装到手表，见 待开发/README.md")
    p.add_argument("bin")
    p.add_argument("--device")
    p.set_defaults(func=lambda a: _paused("install"))

    args = ap.parse_args(argv)
    return args.func(args)
