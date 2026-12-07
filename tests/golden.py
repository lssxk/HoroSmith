# SPDX-License-Identifier: GPL-3.0-or-later
"""Golden test：对样本包跑结构自检。

用法：
    python tests/golden.py                 # 检查 samples/ 下所有 .bin
    python tests/golden.py path/to.bin ... # 检查指定包
    python tests/golden.py --probe         # 额外检查 probe/ 里 3 个 O62 历史样本

判定：每个图像块都必须能完整解码，且 raw 长度与 sign/尺寸推出的一致。
"""
import glob
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from vfc import image                     # noqa: E402
from vfc.container import Package, NotAPackage   # noqa: E402


def check(path):
    try:
        pkg = Package.from_file(path)
    except NotAPackage as e:
        return path, None, f"不是表盘包：{e}"
    total = bad = 0
    for r in pkg.images():
        try:
            blob = pkg.blob(r)
            if r.type == 2:
                d = image.decode_single(blob)
                ok = len(d["raw"]) == image.expected_raw_len(d["w"], d["h"], d["sign"])
            else:
                d = image.decode_list(blob)
                exp = image.expected_raw_len(d["w"], d["h"], d["sign"])
                ok = all(len(x) == exp for x in d["raws"])
        except Exception:  # noqa: BLE001
            ok = False
        total += 1
        bad += 0 if ok else 1
    return path, dict(images=total, bad=bad, name=pkg.wf_name), None


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    use_probe = "--probe" in argv
    targets = []
    if args:
        targets = args
    else:
        targets = sorted(glob.glob("samples/**/*.bin", recursive=True))
        if use_probe:
            targets += sorted(glob.glob("probe/watchface*/resource.bin"))
    if not targets:
        print("没有找到任何 .bin。把样本放到 samples/<机型>/ 下，或带路径参数。")
        return 0

    fail = 0
    for path in targets:
        path, info, err = check(path)
        if err:
            print(f"ERROR {path}: {err}")
            fail += 1
            continue
        flag = "OK  " if info["bad"] == 0 else "FAIL"
        print(f"{flag} {path}  images={info['images']} bad={info['bad']}  {info['name']}")
        fail += 0 if info["bad"] == 0 else 1
    print(f"\n{len(targets) - fail}/{len(targets)} 通过")
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
