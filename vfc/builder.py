# SPDX-License-Identifier: GPL-3.0-or-later
"""构建引擎：把 `project.json`（v1/v2）应用到 `PackageModel` 上。

M1 时代 `build` 只能「拿模板换单图」；这里把它升级成可编辑：

    images[]     替换单图（type=2），允许换尺寸（v2）
    arrays[]     替换图集（type=3）的全部帧
    edits[]      改已有记录的字段（Layout 坐标 / DataItem 参数 / Widget 名字与子项…）
    add{}        新增记录（Layout / Image / ImageArray）

所有写入都走 `vfc.semantic` 的字段模型 + `vfc.writer` 的重新分配，
所以改完仍然是「解析 → 重打包逐字节」那套容器逻辑，产物 `vfc rebuild` 幂等。
"""

from . import image as image_mod
from . import semantic as sem
from .project import SCHEMA_V1, TYPE_IMAGE, TYPE_IMAGE_ARRAY
from .writer import Block, encode_array_block, encode_image_block

__all__ = ["BuildError", "apply_project", "sign_value", "quality_mae",
           "MAE_ALPHA_MAX", "MAE_RGB_VISIBLE_MAX"]

# 质量口径与 M1 一致（docs/m1-interface.md §2.3）
MAE_ALPHA_MAX = 8.0
MAE_RGB_VISIBLE_MAX = 12.0
MAE_ENFORCED_SIGNS = (image_mod.SIGN_INDEX256, image_mod.SIGN_INDEX16)

SIGN_NAMES = {
    "index256": image_mod.SIGN_INDEX256,
    "gray": image_mod.SIGN_GRAY,
    "index16": image_mod.SIGN_INDEX16,
    "true32": image_mod.SIGN_TRUE32,
    "true24": image_mod.SIGN_TRUE24,
}


class BuildError(Exception):
    """工程无法落成字节（字段非法 / 引用不存在 / 像素不合格）。"""


def sign_value(sign):
    """工程里的 sign 名 / 整数字节 -> sign 字节。"""
    if isinstance(sign, int) and not isinstance(sign, bool):
        return sign
    name = (sign or "").strip().lower()
    if name not in SIGN_NAMES:
        raise BuildError(f'未知 sign="{sign}"；只认 {", ".join(sorted(SIGN_NAMES))}')
    return SIGN_NAMES[name]


def _read_png(path):
    from .png import read_png
    return read_png(path)


def quality_mae(src_rgba, dst_rgba):
    """(alpha_mae, rgb_mae_visible, rgb_mae_all, n_visible)；口径同 M1。"""
    n = len(src_rgba) // 4
    if len(dst_rgba) != len(src_rgba):
        raise BuildError("比较的两张图长度不同")
    a_sum = 0
    rgb_vis_num = 0.0
    rgb_vis_den = 0.0
    rgb_all = 0
    n_vis = 0
    for k in range(n):
        sr, sg, sb, sa = src_rgba[4 * k:4 * k + 4]
        dr, dg, db, da = dst_rgba[4 * k:4 * k + 4]
        a_sum += abs(sa - da)
        rgb_all += abs(sr - dr) + abs(sg - dg) + abs(sb - db)
        if sa > 0:
            n_vis += 1
            w = sa / 255.0
            rgb_vis_num += w * (abs(sr - dr) + abs(sg - dg) + abs(sb - db))
            rgb_vis_den += 3 * w
    alpha_mae = a_sum / n if n else 0.0
    rgb_vis = (rgb_vis_num / rgb_vis_den) if rgb_vis_den else 0.0
    rgb_all_mae = (rgb_all / (3 * n)) if n else 0.0
    return alpha_mae, rgb_vis, rgb_all_mae, n_vis


# ---------------------------------------------------------------------------
# 帧像素面（给图集用：先得到 raw，再交给 encode_array_block 压 RLE）
# ---------------------------------------------------------------------------
def _frame_raw(rgba, w, h, sign):
    from . import quant
    if sign == image_mod.SIGN_INDEX256:
        pal, idx = quant.quantize(rgba, w, h)
        return bytes(pal) + bytes(idx)
    if sign == image_mod.SIGN_GRAY:
        return bytes(quant.rgba_to_gray(rgba))
    if sign == image_mod.SIGN_INDEX16:
        return bytes(quant.rgba_to_index16(rgba))
    if sign in (image_mod.SIGN_TRUE32, image_mod.SIGN_TRUE24):
        out = bytearray(len(rgba))
        for k in range(0, len(rgba), 4):
            r, g, b, a = rgba[k:k + 4]
            out[k:k + 4] = bytes((b, g, r, a))
        return bytes(out)
    raise BuildError(f"不支持的 sign=0x{sign:02X}")


def _encode_single(rgba, w, h, sign):
    return encode_image_block(rgba, w, h, sign)


# ---------------------------------------------------------------------------
# 引用检查（新增记录后做一遍，防止「新增了但指向不存在的资源」）
# ---------------------------------------------------------------------------
def _refs_of(obj):
    """从语义对象里收集 (index, type) 引用。"""
    refs = []
    if isinstance(obj, sem.Layout):
        refs.append(("ref", obj.ref_index, obj.ref_type))
    elif isinstance(obj, sem.Widget):
        if obj.name_index or obj.name_type:
            refs.append(("name_ref", obj.name_index, obj.name_type))
        refs.append(("preview", obj.preview_index, obj.preview_type))
        for i, (_, _, index, type_code) in enumerate(obj.items):
            refs.append((f"items[{i}]", index, type_code))
        refs.append(("edit_box", obj.edit_box_index, obj.edit_box_type))
        refs.append(("args", obj.args_index, obj.args_type))
    elif isinstance(obj, sem.DataItemImageNumber):
        refs.append(("ref", obj.ref_index, obj.ref_type))
        refs.append(("unit_icon", obj.unit_index, obj.unit_type))
    elif isinstance(obj, (sem.DataItemImageValues, sem.DataItemPointer)):
        refs.append(("ref", obj.ref_index, obj.ref_type))
    elif isinstance(obj, (sem.DataItemLineProgress, sem.DataItemArcProgress)):
        refs.append(("ref", obj.ref_index, obj.ref_type))
        refs.append(("bg", obj.bg_index, obj.bg_type))
        refs.append(("indicator", obj.indicator_index, obj.indicator_type))
    elif isinstance(obj, sem.Sprite):
        refs.append(("ref", obj.ref_index, obj.ref_type))
    elif isinstance(obj, sem.Slot):
        for i, (index, type_code) in enumerate(obj.items):
            refs.append((f"items[{i}]", index, type_code))
    return [(label, index, type_code) for label, index, type_code in refs
            if index or type_code]


def _iter_blobs(container):
    """(face_index, record, 载荷字节)：PackageModel 与 Package 都支持。"""
    if hasattr(container, "iter_records"):
        for face_index, _, rec in container.iter_records():
            yield face_index, rec, rec.block.raw
    else:
        for face_index, face in enumerate(container.faces):
            for section in face.sections:
                for rec in section.records:
                    yield face_index, rec, container.blob(rec)


def check_references(container):
    """全包引用完整性：Layout/Widget/DataItem 指向的资源必须真的存在。"""
    present = set()
    for _, rec, _ in _iter_blobs(container):
        present.add((rec.type, rec.index))
    errors = []
    for face_index, rec, raw in _iter_blobs(container):
        try:
            obj = sem.parse_payload(rec.type, raw)
        except sem.SemanticError:
            continue
        for label, index, type_code in _refs_of(obj):
            if (type_code, index) not in present:
                errors.append(
                    f"face{face_index} {sem.TYPE_NAMES.get(rec.type, rec.type)}"
                    f"#{rec.index} 的 {label} 指向不存在的 "
                    f"{sem.TYPE_NAMES.get(type_code, type_code)}#{index}"
                    f"（key=0x{(type_code << 24) | index:08X}）")
    return errors


def check_consistency(container):
    """语义一致性提示（不阻断）：数字图集帧数是否够用、区间图片数量是否 1:1。"""
    frames_by_key = {}
    for _, rec, raw in _iter_blobs(container):
        if rec.type == TYPE_IMAGE_ARRAY:
            try:
                frames_by_key[(rec.type, rec.index)] = sem.parse_payload(rec.type, raw).count
            except sem.SemanticError:
                pass
    warnings = []
    for face_index, rec, raw in _iter_blobs(container):
        try:
            obj = sem.parse_payload(rec.type, raw)
        except sem.SemanticError:
            continue
        if isinstance(obj, sem.DataItemImageNumber):
            count = frames_by_key.get((obj.ref_type, obj.ref_index))
            if count is not None and count < 10:
                warnings.append(
                    f"face{face_index} DataItemImageNumber#{rec.index} 引用的图集只有 "
                    f"{count} 帧（数字 0..9 需要 ≥10 帧），设备可能显示不出来")
        elif isinstance(obj, sem.DataItemImageValues):
            count = frames_by_key.get((obj.ref_type, obj.ref_index))
            if count is not None and obj.values and count != len(obj.values):
                warnings.append(
                    f"face{face_index} DataItemImageValues#{rec.index} 有 "
                    f"{len(obj.values)} 个区间值，但引用图集有 {count} 帧（应 1:1）")
    return warnings


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def apply_project(model, proj, report=None):
    """把工程应用到 model（就地修改）。返回 (errors, report_lines)。"""
    errors = []
    report = report if report is not None else []
    strict_lossless = int(getattr(proj, "version", 2)) == SCHEMA_V1

    # 1) 替换单图 ---------------------------------------------------------
    for i, spec in enumerate(proj.images):
        loc = f"images[{i}]"
        try:
            sign = sign_value(spec.sign)
        except BuildError as e:
            errors.append(f"{loc}：{e}")
            continue
        path = proj.image_path(spec)
        try:
            pw, ph, rgba = _read_png(path)
        except (OSError, ValueError) as e:
            errors.append(f"{loc} 读 PNG 失败：{path}（{e}）")
            continue
        try:
            block = _encode_single(rgba, pw, ph, sign)
        except Exception as e:  # noqa: BLE001 - 编码器内部错误统一转成构建错误
            errors.append(f"{loc} 编码 0x{spec.key:08X} 失败：{e}")
            continue
        try:
            model.replace_image(spec.key, block)
        except KeyError as e:
            errors.append(f"{loc}：{e}")
            continue
        back = image_mod.decode_single(block.raw)
        dst = image_mod.raw_to_rgba(back["w"], back["h"], back["sign"], back["raw"])
        a_mae, rgb_vis, rgb_all, n_vis = quality_mae(rgba, dst)
        enforced = sign in MAE_ENFORCED_SIGNS
        report.append(f"替换 0x{spec.key:08X} {pw}x{ph} sign=0x{sign:02X} "
                      f"块 {len(block.raw)}B alpha_mae={a_mae:.2f} "
                      f"rgb_mae_visible={rgb_vis:.2f}"
                      f"（可见像素 {n_vis}/{pw * ph}）rgb_mae_all={rgb_all:.2f}"
                      + ("" if enforced else "（该 sign 仅报数）"))
        if enforced:
            if a_mae > MAE_ALPHA_MAX:
                errors.append(f"{loc} 0x{spec.key:08X} alpha_mae={a_mae:.2f} > {MAE_ALPHA_MAX:g}")
            if rgb_vis > MAE_RGB_VISIBLE_MAX:
                hint = ("（index16 只有 16 色；可改用 sign=index256）"
                        if sign == image_mod.SIGN_INDEX16 else "")
                errors.append(f"{loc} 0x{spec.key:08X} rgb_mae_visible={rgb_vis:.2f} "
                              f"> {MAE_RGB_VISIBLE_MAX:g}{hint}")

    # 2) 替换图集 ---------------------------------------------------------
    for i, spec in enumerate(proj.arrays):
        loc = f"arrays[{i}]"
        try:
            sign = sign_value(spec.sign)
        except BuildError as e:
            errors.append(f"{loc}：{e}")
            continue
        frames = []
        dims = None
        for j, src in enumerate(spec.srcs):
            path = proj.resolve_path(src)
            try:
                pw, ph, rgba = _read_png(path)
            except (OSError, ValueError) as e:
                errors.append(f"{loc}.srcs[{j}] 读 PNG 失败：{path}（{e}）")
                break
            if dims is None:
                dims = (pw, ph)
            elif (pw, ph) != dims:
                errors.append(f"{loc}.srcs[{j}] 是 {pw}x{ph}，与第 1 帧 {dims[0]}x{dims[1]} 不一致"
                              "（图集所有帧必须同尺寸）")
                break
            try:
                frames.append((pw, ph, _frame_raw(rgba, pw, ph, sign)))
            except Exception as e:  # noqa: BLE001
                errors.append(f"{loc}.srcs[{j}] 量化失败：{e}")
                break
        else:
            if not frames:
                continue
            try:
                block = encode_array_block(frames, sign)
            except ValueError as e:
                errors.append(f"{loc} 编码图集失败：{e}")
                continue
            try:
                model.replace_image(spec.key, block)
            except KeyError as e:
                errors.append(f"{loc}：{e}")
                continue
            back = image_mod.decode_list(block.raw)
            worst = 0.0
            for j, src in enumerate(spec.srcs):
                rgba = _read_png(proj.resolve_path(src))[2]
                d = image_mod.raw_to_rgba(back["w"], back["h"], back["sign"], back["raws"][j])
                maes = quality_mae(rgba, d)
                worst = max(worst, maes[1])
            report.append(f"替换图集 0x{spec.key:08X} {dims[0]}x{dims[1]} "
                          f"帧={len(frames)} sign=0x{sign:02X} 块 {len(block.raw)}B "
                          f"rgb_mae_visible_max={worst:.2f}")

    # 3) 改已有记录字段 ---------------------------------------------------
    for i, spec in enumerate(proj.edits):
        loc = f"edits[{i}]"
        try:
            face, rec = model.scope(spec.key, spec.face)
        except (KeyError, ValueError) as e:
            errors.append(f"{loc}：{e}")
            continue
        if rec.type in (TYPE_IMAGE, TYPE_IMAGE_ARRAY):
            errors.append(f"{loc} 0x{spec.key:08X} 是图像记录：像素要通过 images / arrays 换，"
                          "edits 只改字段；改 w/h 会让像素面与块头不一致")
            continue
        try:
            obj = sem.parse_payload(rec.type, rec.block.raw)
            obj.apply(spec.set)
        except sem.SemanticError as e:
            errors.append(f"{loc} 0x{spec.key:08X}（{sem.TYPE_NAMES.get(rec.type, rec.type)}）：{e}")
            continue
        try:
            raw = obj.to_bytes()
        except sem.SemanticError as e:
            errors.append(f"{loc} 0x{spec.key:08X} 写回失败：{e}")
            continue
        rec.block = Block.from_raw(raw, kind=rec.block.kind, key=rec.key)
        report.append(f"修改 face{face} {sem.TYPE_NAMES.get(rec.type, rec.type)}"
                      f"#{rec.index} (0x{spec.key:08X}) 字段 {', '.join(sorted(spec.set))}"
                      f" -> {obj.describe()}")

    # 4) 新增记录 ---------------------------------------------------------
    for i, entry in enumerate(proj.add.get("images") or []):
        loc = f"add.images[{i}]"
        face = int(entry.get("face", 0))
        path = proj.resolve_path(entry["src"])
        try:
            pw, ph, rgba = _read_png(path)
        except (OSError, ValueError) as e:
            errors.append(f"{loc} 读 PNG 失败：{path}（{e}）")
            continue
        try:
            sign = sign_value(entry.get("sign") or proj.device_default_sign)
            block = _encode_single(rgba, pw, ph, sign)
            rec = model.add_record(face, TYPE_IMAGE, block, entry.get("index"))
        except (BuildError, KeyError, ValueError) as e:
            errors.append(f"{loc}：{e}")
            continue
        report.append(f"新增 Image #{rec.index} face{face} {pw}x{ph} sign=0x{sign:02X}"
                      f"（key=0x{rec.key:08X}）")

    for i, entry in enumerate(proj.add.get("image_arrays") or []):
        loc = f"add.image_arrays[{i}]"
        face = int(entry.get("face", 0))
        try:
            sign = sign_value(entry.get("sign") or proj.device_default_sign)
        except BuildError as e:
            errors.append(f"{loc}：{e}")
            continue
        frames = []
        dims = None
        for j, src in enumerate(entry["srcs"]):
            path = proj.resolve_path(src)
            try:
                pw, ph, rgba = _read_png(path)
            except (OSError, ValueError) as e:
                errors.append(f"{loc}.srcs[{j}] 读 PNG 失败：{path}（{e}）")
                frames = []
                break
            if dims is None:
                dims = (pw, ph)
            elif (pw, ph) != dims:
                errors.append(f"{loc}.srcs[{j}] 尺寸 {pw}x{ph} 与第 1 帧不一致")
                frames = []
                break
            frames.append((pw, ph, _frame_raw(rgba, pw, ph, sign)))
        if not frames:
            continue
        try:
            block = encode_array_block(frames, sign)
            rec = model.add_record(face, TYPE_IMAGE_ARRAY, block, entry.get("index"))
        except (KeyError, ValueError) as e:
            errors.append(f"{loc}：{e}")
            continue
        report.append(f"新增 ImageArray #{rec.index} face{face} {dims[0]}x{dims[1]} "
                      f"帧={len(frames)}（key=0x{rec.key:08X}）")

    for i, entry in enumerate(proj.add.get("elements") or []):
        loc = f"add.elements[{i}]"
        face = int(entry.get("face", 0))
        try:
            ref_index, ref_type = sem.ref_pair(entry["ref"])
        except sem.SemanticError as e:
            errors.append(f"{loc}：{e}")
            continue
        try:
            x = int(entry.get("x", 0))
            y = int(entry.get("y", 0))
            layout = sem.Layout(b"\x00" * 16)
            layout.set_field("ref", {"index": ref_index, "type": ref_type})
            layout.set_field("x", x)
            layout.set_field("y", y)
            rec = model.add_record(face, 0, Block.from_raw(layout.to_bytes(), kind="element"),
                                   entry.get("index"))
        except (sem.SemanticError, KeyError, ValueError) as e:
            errors.append(f"{loc}：{e}")
            continue
        report.append(f"新增 Layout #{rec.index} face{face} -> "
                      f"{sem.TYPE_NAMES.get(ref_type, ref_type)}#{ref_index} at ({x},{y})"
                      f"（key=0x{rec.key:08X}）")

    # 5) 引用完整性 -------------------------------------------------------
    errors.extend(check_references(model))
    return errors, report
