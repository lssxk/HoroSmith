# SPDX-License-Identifier: GPL-3.0-or-later
"""M5 语义层测试：字段解析 / 写回 / 往返 / 构建升级。

    python3 tests/semantic.py                 # 用 samples/O62/*.bin
    python3 tests/semantic.py a.bin ...

覆盖（口径见 docs/format-notes.md §4）：
  1. 载荷往返：每个记录的 `parse_payload → to_bytes` 必须与原始 blob 逐字节一致；
  2. 字段往返：改字段 → 写回 → 再解析，值必须等于改后的值（且 byte 只差在字段上）；
  3. 语义断言：Layout 引用存在、ImageNumber 引用 ImageArray、
     ImageValues 的区间值数量与帧数 1:1、Widget 跳转码与名字对应、数字图集分隔帧更小；
  4. 构建升级：v1 老工程仍能出包（字节数与 M1 一致）、v2 工程能改字段/换图集/新增记录，
     产物可再解析、`rebuild` 幂等；v1 里写 v2 字段必须被拒绝。
"""
import glob
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def main(argv):
    from vfc import builder, image, project, semantic as sem
    from vfc.container import Package
    from vfc.writer import PackageModel

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    paths = argv[1:] or sorted(glob.glob(os.path.join(root, "samples", "O62", "*.bin")))
    if not paths:
        print("找不到样本：samples/O62/*.bin（.bin 不入库，请先放样本）")
        return 2

    checks = 0
    failures = []

    def check(cond, what):
        nonlocal checks
        checks += 1
        if not cond:
            failures.append(what)
        return cond

    packages = {}
    for path in paths:
        packages[path] = Package.from_file(path)

    # -----------------------------------------------------------------
    # 1. 载荷往返
    # -----------------------------------------------------------------
    total_records = 0
    for path, pkg in packages.items():
        for rec in pkg.records:
            raw = pkg.blob(rec)
            label = f"{os.path.basename(path)} {sem.TYPE_NAMES.get(rec.type, rec.type)}" \
                    f"#{rec.index}"
            try:
                obj = sem.parse_payload(rec.type, raw)
            except sem.SemanticError as e:
                check(False, f"{label} 解析失败：{e}")
                continue
            total_records += 1
            check(obj.to_bytes() == raw, f"{label} 载荷往返不一致")

    # -----------------------------------------------------------------
    # 2. 字段往返：改 → 写 → 再解析，值不变
    # -----------------------------------------------------------------
    def roundtrip_fields(obj, fields, label):
        try:
            obj.apply(fields)
            raw = obj.to_bytes()
            again = sem.parse_payload(obj.TYPE, raw)
        except sem.SemanticError as e:
            check(False, f"{label} 字段写入失败：{e}")
            return
        for name, value in fields.items():
            if name == "ref":
                want = sem.ref_pair(value)
                got = (again.ref_index, again.ref_type)
            elif name == "source":
                want, got = sem.source_code(value), again.source
            elif name == "jump_app":
                want, got = sem.jump_code(value), again.app_code
            elif name in ("values", "items"):
                continue                     # 结构字段单独断言
            elif name == "rotation":
                want, got = int(round(float(value) * 10)), again.rotation   # 存储是「度 ×10」
            elif name == "align":
                code = sem.ALIGN_CODES[value] if isinstance(value, str) else value
                want, got = code, again.align
            else:
                want, got = value, getattr(again, name)
            check(want == got, f"{label} 字段 {name}: 期望 {want!r}，写回后是 {got!r}")

    mutated = 0
    for path, pkg in packages.items():
        name = os.path.basename(path)
        for rec in pkg.records:
            raw = pkg.blob(rec)
            try:
                obj = sem.parse_payload(rec.type, raw)
            except sem.SemanticError:
                continue
            label = f"{name} 0x{rec.key:08X}"
            mutated += 1
            if isinstance(obj, sem.Layout):
                roundtrip_fields(obj, {"x": (obj.x + 7) & 0xFFFF,
                                       "y": (obj.y + 5) & 0xFFFF}, label)
                roundtrip_fields(obj, {"ref": sem.ref_pair(rec.key)}, label + " ref")
            elif isinstance(obj, sem.DataItemImageNumber):
                roundtrip_fields(obj, {"parameter": 300, "align": "right",
                                       "leading_zero": not obj.leading_zero}, label)
                roundtrip_fields(obj, {"total_digits": 4, "space": 2,
                                       "rotation": 90}, label + " 数字参数")
            elif isinstance(obj, sem.DataItemImageValues):
                vals = list(obj.values) or [0, 1, 2]
                roundtrip_fields(obj, {"values": vals, "parameter": 500}, label)
                again = sem.parse_payload(obj.TYPE, obj.to_bytes())
                check(again.values == vals, f"{label} values 写回后 {again.values} != {vals}")
                check(len(again.to_bytes()) == 16 + 4 * len(vals),
                      f"{label} values 变更后长度不对")
            elif isinstance(obj, sem.DataItemLineProgress):
                roundtrip_fields(obj, {"bar_width": obj.bar_width + 1,
                                       "start_x": obj.start_x + 2}, label)
            elif isinstance(obj, sem.Widget):
                roundtrip_fields(obj, {"name": "测试组件", "jump_app": "alarm"}, label)
                items = [{"x": x + 1, "y": y + 2,
                          "ref": {"index": idx, "type": typ}}
                         for x, y, idx, typ in obj.items]
                roundtrip_fields(obj, {"items": items}, label)
                again = sem.parse_payload(obj.TYPE, obj.to_bytes())
                check([tuple(v) for v in again.items] ==
                      [(it["x"], it["y"], it["ref"]["index"], it["ref"]["type"]) for it in items],
                      f"{label} items 写回不一致")
                check(again.to_bytes() == obj.to_bytes(), f"{label} items 二次往返不稳定")
            elif isinstance(obj, (sem.ImageBlock, sem.ImageArray)):
                roundtrip_fields(obj, {"compression": obj.compression}, label + " noop")
            elif isinstance(obj, sem.DataItemText):
                roundtrip_fields(obj, {"parameter": 200, "opacity": 50}, label)
            elif isinstance(obj, sem.Slot):
                roundtrip_fields(obj, {"movable": obj.movable}, label)
            elif isinstance(obj, sem.Sprite):
                roundtrip_fields(obj, {"interval": obj.interval + 1}, label)
            elif isinstance(obj, sem.Translation):
                roundtrip_fields(obj, {"texts": list(obj.texts)}, label)
            elif isinstance(obj, sem.FilePayload):
                roundtrip_fields(obj, {}, label)

    # 非法字段必须报错（不是静默忽略）
    try:
        sem.Layout(b"\x00" * 16).set_field("z", 1)
        check(False, "Layout 未知字段 z 未报错")
    except sem.SemanticError:
        check(True, "Layout 未知字段报错")
    try:
        sem.Widget(sem.parse_payload(9, packages[paths[0]].blob(
            next(r for r in packages[paths[0]].records if r.type == 9))).to_bytes())
        sem.parse_payload(9, packages[paths[0]].blob(
            next(r for r in packages[paths[0]].records if r.type == 9))).set_field(
            "jump_app", "not-an-app")
        check(False, "未知 jump_app 未报错")
    except sem.SemanticError:
        check(True, "未知 jump_app 报错")

    # -----------------------------------------------------------------
    # 3. 语义断言（样本证据）
    # -----------------------------------------------------------------
    jump_expect = {"卡路里": 0x1132, "步数": 0x1132, "心率": 0x1052, "睡眠": 0x10C2,
                   "音乐控制器": 0x1152, "天气状况": 0x1212, "支付宝付款码": 0x11E2,
                   "闹钟": 0x1282, "微信支付": 0x1252}
    for path, pkg in packages.items():
        name = os.path.basename(path)
        present = {(r.type, r.index) for r in pkg.records}
        arrays = [sem.parse_payload(3, pkg.blob(r))
                  for r in pkg.records if r.type == 3]
        frames = {(3, rec.index): arr.count
                  for rec, arr in zip([r for r in pkg.records if r.type == 3], arrays)}
        for rec in pkg.records:
            obj = sem.parse_payload(rec.type, pkg.blob(rec))
            label = f"{name} 0x{rec.key:08X}"
            if isinstance(obj, sem.Layout):
                check((obj.ref_type, obj.ref_index) in present,
                      f"{label} Layout 引用了不存在的资源")
                check(0 <= obj.x <= 0xFFFF and 0 <= obj.y <= 0xFFFF,
                      f"{label} 坐标越界")
            elif isinstance(obj, sem.DataItemImageNumber):
                check(obj.ref_type == 3, f"{label} ImageNumber 未引用 ImageArray")
                n = frames.get((obj.ref_type, obj.ref_index))
                check(n is not None and n >= 10,
                      f"{label} 数字图集帧数 {n} < 10")
            elif isinstance(obj, sem.DataItemImageValues):
                check(obj.ref_type == 3, f"{label} ImageValues 未引用 ImageArray")
                n = frames.get((obj.ref_type, obj.ref_index))
                if obj.values and n is not None:
                    check(n == len(obj.values),
                          f"{label} 区间值 {len(obj.values)} 个 != 图集 {n} 帧")
            elif isinstance(obj, sem.Widget):
                expect_len = 44 + 8 * len(obj.items) + 4
                expect_len += 4 if obj.flags & sem.W_HAS_EDIT_BOX else 0
                expect_len += 4 if obj.flags & sem.W_HAS_FLEX else 0
                expect_len += 4 if obj.flags & sem.W_HAS_ARGS else 0
                check(expect_len == len(pkg.blob(rec)),
                      f"{label} Widget 长度公式 {expect_len} != 实际 {len(pkg.blob(rec))}")
                if obj.name in jump_expect:
                    check(obj.app_code == jump_expect[obj.name],
                          f"{label} 跳转码 0x{obj.app_code:04X} 与名字 {obj.name!r} 不符")

    # 数字图集：分隔帧（idx 10，11 帧图集）的可见像素应明显少于数字帧
    for path, pkg in packages.items():
        for rec in pkg.records:
            if rec.type != 3:
                continue
            blk = pkg.blob(rec)
            arr = sem.parse_payload(3, blk)
            if arr.count != 11:
                continue
            try:
                dec = image.decode_list(blk)
            except Exception:                                  # noqa: BLE001
                continue
            inks = []
            for raw in dec["raws"]:
                rgba = image.raw_to_rgba(dec["w"], dec["h"], dec["sign"], raw)
                inks.append(sum(1 for k in range(3, len(rgba), 4) if rgba[k] > 128))
            digits = inks[:10]
            sep = inks[10]
            check(sep < max(1, sum(digits) / 10 * 0.4),
                  f"{os.path.basename(path)} 图集#{rec.index} 第 11 帧不像分隔符"
                  f"（{sep} vs 数字均值 {sum(digits) / 10:.1f}）")

    # -----------------------------------------------------------------
    # 4. 构建升级
    # -----------------------------------------------------------------
    tmpdir = tempfile.mkdtemp(prefix="vfc-sem-")
    try:
        # 4.1 v1 老工程：必须仍能出包，且字节数与 M1 交付一致（164954）
        v1_path = os.path.join(root, "samples", "project-example", "project.json")
        if os.path.isfile(v1_path):
            proj = project.Project.load(v1_path)
            pkg = Package.from_file(proj.template_path)
            model = PackageModel.from_package(pkg)
            errors, report = builder.apply_project(model, proj)
            check(not errors, f"v1 工程构建报错：{errors}")
            data = model.to_bytes()
            check(len(data) == 164954, f"v1 产物字节数 {len(data)} != M1 的 164954")
            again = Package(data)
            check(len(again.images()) > 0, "v1 产物再解析失败")
            check(PackageModel.from_package(again).to_bytes() == data, "v1 产物 rebuild 不幂等")
        else:
            check(False, "缺 samples/project-example/project.json")

        # 4.2 v1 里写 v2 字段必须被拒绝
        bad = {
            "version": 1, "target": "O62", "name": "坏工程",
            "canvas": {"w": 464, "h": 464},
            "template": "../O62/sample1.bin",
            "images": [], "edits": [], "aod": {"enabled": False, "elements": []},
        }
        try:
            project.Project.from_dict(bad)
            check(False, "version=1 带 edits 未被拒绝")
        except project.ProjectError:
            check(True, "version=1 带 edits 被拒绝")

        # 4.3 v2 工程：改字段 + 换图集 + 新增记录
        v2_path = os.path.join(root, "samples", "project-edit-example", "project.json")
        if os.path.isfile(v2_path):
            proj = project.Project.load(v2_path)
            pkg = Package.from_file(proj.template_path)
            model = PackageModel.from_package(pkg)
            errors, report = builder.apply_project(model, proj)
            check(not errors, f"v2 工程构建报错：{errors}")
            check(len(report) >= 5, f"v2 工程只改动 {len(report)} 处，应不少于 5 处")
            data = model.to_bytes()
            after = Package(data)
            check(PackageModel.from_package(after).to_bytes() == data, "v2 产物 rebuild 不幂等")
            # 改动确实落到了产物上
            rec = next((r for r in after.records if r.key == 0x00000004), None)
            check(rec is not None, "v2 产物缺 Layout 0x00000004")
            if rec:
                lay = sem.parse_payload(0, after.blob(rec))
                check(lay.x == 40 and lay.y == 130, f"Layout 坐标未生效：({lay.x},{lay.y})")
            rec = next((r for r in after.records if r.key == 0x07000005), None)
            if rec:
                item = sem.parse_payload(7, after.blob(rec))
                check(item.parameter == 500 and len(item.values) == 3,
                      f"DataItem 字段未生效：{item.describe()}")
            rec = next((r for r in after.records if r.key == 0x09000000), None)
            if rec:
                w = sem.parse_payload(9, after.blob(rec))
                check(w.name == "我的卡路里" and w.jump_app == "heartrate",
                      f"Widget 字段未生效：{w.describe()}")
            # 新增记录存在，且 face0 段计数 +1 / +1 / +2
            f0 = after.face(0)
            check(len(f0.section("element").records) == 12, "新增 Layout 未进 face0 element 段")
            check(any(r.key == 0x0200000A for r in f0.section("image").records),
                  "新增 Image 0x0200000A 不存在")
            check(any(r.key == 0x03000014 for r in f0.section("imageArray").records),
                  "新增 ImageArray 0x03000014 不存在")
            check(not builder.check_references(after), "v2 产物引用不完整")
        else:
            check(False, "缺 samples/project-edit-example/project.json")
    finally:
        import shutil
        shutil.rmtree(tmpdir, ignore_errors=True)

    # -----------------------------------------------------------------
    total = checks
    print(f"记录 {total_records} 条：载荷往返、字段往返 {mutated} 处已覆盖")
    if failures:
        for f in failures:
            print(f"FAIL  {f}")
        print(f"\n{total - len(failures)}/{total} 通过")
        return 1
    print(f"\n{total}/{total} 通过")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
