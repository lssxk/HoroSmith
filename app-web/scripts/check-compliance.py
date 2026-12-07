#!/usr/bin/env python3
"""合规资产自检（CI 用，零依赖）。

检查三件事，任何一条不满足就退出码 1：
1. 关于页清单（`app/core/about-manifest.json`）是唯一数据源，字段齐全；
2. 清单里的许可证全文确实在 `public/licenses/`，且组件都有 license/distributed；
3. 版本号四处一致（package.json / android-host build.gradle.kts / 清单 app 段 / 源码 tag），
   并守住「不再随包 MiSans」这条合规结论。

用法：`python3 scripts/check-compliance.py`（在 app-web/ 下运行）。
"""

from __future__ import annotations

import json
import pathlib
import re
import sys

WEB = pathlib.Path(__file__).resolve().parent.parent
REPO = WEB.parent
MANIFEST = WEB / "app" / "core" / "about-manifest.json"
PUBLIC_LICENSES = WEB / "public" / "licenses"
GRADLE = REPO / "android-host" / "build.gradle.kts"
MAIN_TSX = WEB / "app" / "main.tsx"
STYLES = WEB / "app" / "styles.css"

errors: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


def load_json(path: pathlib.Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        fail(f"{path}: 读不了或不是合法 JSON（{exc}）")
        return {}


package = load_json(WEB / "package.json")
manifest = load_json(MANIFEST)
gradle_text = GRADLE.read_text(encoding="utf-8")

# ---- 1. 清单结构 ----
if manifest.get("schemaVersion") != 1:
    fail("about-manifest.json: schemaVersion 必须是 1")
app = manifest.get("app") or {}
for key in ("name", "version", "license", "copyright", "repository", "sourceTag", "sourceUrl",
            "applicationId", "versionCode", "minSdk"):
    if not app.get(key):
        fail(f"about-manifest.json app.{key} 缺失")
if not manifest.get("acknowledgements"):
    fail("about-manifest.json: acknowledgements 不能为空（旧文档里的 credits/fonts 字段不存在）")

components = manifest.get("components") or []
if not components:
    fail("about-manifest.json: components 不能为空")
for index, component in enumerate(components):
    for key in ("name", "version", "license", "url", "usage"):
        if not component.get(key):
            fail(f"components[{index}] 缺 {key}")
    if not isinstance(component.get("distributed"), bool):
        fail(f"components[{index}] ({component.get('name')}): distributed 必须是布尔")

# 上游 GPL 基座必须出现，且标了 modified
upstream = next((c for c in components if c.get("name") == "VelaWatchFaceEditor"), None)
if upstream is None:
    fail("components 里必须有 VelaWatchFaceEditor（GPL-3.0 上游基座）")
elif not upstream.get("modified") or "GPL" not in upstream.get("license", ""):
    fail("VelaWatchFaceEditor: 必须标 modified: true 且 license 含 GPL")

# ---- 2. 许可证全文 ----
license_files = manifest.get("licenseFiles") or []
if len(license_files) != 3:
    fail(f"licenseFiles 应为 3 份（GPL-3.0 / OFL-1.1 / Apache-2.0），当前 {len(license_files)} 份")
for entry in license_files:
    target = WEB / "public" / entry.get("file", "")
    if not target.is_file():
        fail(f"licenseFiles 指向的文件不存在：{target}")
    if target.is_file() and target.stat().st_size < 1000:
        fail(f"许可证全文过短，可能不是全文：{target}")

# ---- 3. 版本一致性 ----
version = package.get("version")
if app.get("version") != version:
    fail(f"版本不一致：package.json={version} / 清单 app.version={app.get('version')}")
if app.get("sourceTag") != f"v{version}":
    fail(f"源码 tag 与版本不一致：sourceTag={app.get('sourceTag')} / package.json={version}")

version_name = re.search(r'versionName\s*=\s*"([^"]+)"', gradle_text)
version_code = re.search(r"versionCode\s*=\s*(\d+)", gradle_text)
application_id = re.search(r'applicationId\s*=\s*"([^"]+)"', gradle_text)
min_sdk = re.search(r"minSdk\s*=\s*(\d+)", gradle_text)
if not version_name or version_name.group(1) != version:
    fail(f"android-host versionName 与 package.json 不一致：{version_name and version_name.group(1)} / {version}")
if not version_code or int(version_code.group(1)) != int(app.get("versionCode") or -1):
    fail("android-host versionCode 与清单 app.versionCode 不一致")
if not application_id or application_id.group(1) != app.get("applicationId"):
    fail("android-host applicationId 与清单 app.applicationId 不一致")
if not min_sdk or int(min_sdk.group(1)) != int(app.get("minSdk") or -1):
    fail("android-host minSdk 与清单 app.minSdk 不一致")

# ---- 4. 合规结论守护：不再随包 MiSans ----
for path in (MAIN_TSX, STYLES):
    text = path.read_text(encoding="utf-8")
    for line_number, line in enumerate(text.splitlines(), start=1):
        if line.lstrip().startswith("//") or line.lstrip().startswith("*") or line.lstrip().startswith("/*"):
            continue
        if re.search(r'["\']misans[vd]?[/"]', line) or 'font-family: "misans' in line:
            fail(f"{path.name}:{line_number} 仍在引用 MiSans：{line.strip()[:80]}")

# ---- 5. package-lock 与 package.json 一致（npm ci 的前提）+ 已移除依赖不得残留 ----
lock = load_json(WEB / "package-lock.json")
lock_packages = (lock.get("packages") or {}) if isinstance(lock, dict) else {}
lock_root = lock_packages.get("") or {}
for section in ("dependencies", "devDependencies"):
    want = set((package.get(section) or {}).keys())
    got = set((lock_root.get(section) or {}).keys())
    if want != got:
        fail(f"package-lock.json 的 {section} 与 package.json 不一致：多 {sorted(got - want)} / 少 {sorted(want - got)}")
for name in (package.get("dependencies") or {}):
    if f"node_modules/{name}" not in lock_packages:
        fail(f"package-lock.json 缺少直接依赖条目：node_modules/{name}")
# 已移除的依赖只看「直接声明 + 源码 import」：
# `@codemirror/theme-one-dark` 是 `@uiw/react-codemirror` 的**传递依赖**，必须留在 package-lock 里
# 才能让 `npm ci` 通过（2026-12 修：此前把它从 lock 里删掉，直接导致 npm ci EUSAGE 失败）。
# 判定标准是「不再声明、不再 import」，而不是「lock 里不许出现」。
# 注意：只认 import/require/@import，不认普通字符串 —— 表盘格式里的 `fontId: "misans"` 是
# **设备字体编号**（写进 resource.bin，由手表渲染），不是 npm 包名，属于合法用法。
for banned in ("misans", "@codemirror/theme-one-dark"):
    if banned in (package.get("dependencies") or {}):
        fail(f"package.json 仍声明已移除的依赖：{banned}")
    import_pattern = re.compile(
        r"(?:from\s*|import\s*|require\(\s*|@import\s*)['\"]" + re.escape(banned)
    )
    for path in WEB.glob("app/**/*"):
        if path.suffix not in {".ts", ".tsx", ".css"} or not path.is_file():
            continue
        for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            stripped = line.lstrip()
            if stripped.startswith(("//", "*", "/*")):
                continue
            if import_pattern.search(line):
                fail(f"{path.relative_to(WEB)}:{line_number} 仍在 import 已移除的依赖：{banned}")

# ---- 6. 传递依赖登记（随包传递依赖的版权行义务 + 版本以锁文件为准）----
transitive = manifest.get("transitiveDependencies")
if not isinstance(transitive, list) or not transitive:
    fail("about-manifest.json: transitiveDependencies 不能为空（MIT/ISC 要求随分发保留版权行）")
else:
    allowed = {"MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "OFL-1.1"}
    for index, dep in enumerate(transitive):
        for key in ("name", "version", "license"):
            if not dep.get(key):
                fail(f"transitiveDependencies[{index}] 缺 {key}")
        if dep.get("license") not in allowed:
            fail(f"transitiveDependencies[{index}] ({dep.get('name')}): 许可证 {dep.get('license')} 不在允许集合内")
        entry = lock_packages.get(f"node_modules/{dep.get('name')}")
        if entry is None:
            fail(f"transitiveDependencies[{index}] ({dep.get('name')}): package-lock.json 里没有这个包")
        elif entry.get("version") != dep.get("version"):
            fail(
                f"transitiveDependencies[{index}] ({dep.get('name')}): "
                f"版本 {dep.get('version')} 与锁文件 {entry.get('version')} 不一致"
            )

# ---- 结果 ----
if errors:
    print("合规自检失败：", file=sys.stderr)
    for item in errors:
        print(f"  ✗ {item}", file=sys.stderr)
    sys.exit(1)

print(
    f"合规自检通过：{len(components)} 个组件 / {len(transitive)} 个传递依赖 / "
    f"{len(license_files)} 份许可证全文 / 版本 {version}（versionCode {app.get('versionCode')}）"
)
