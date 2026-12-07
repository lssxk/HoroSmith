# SPDX-License-Identifier: GPL-3.0-or-later
"""工程模型：project.json 的读写与校验（M1 最小可用版）。

契约见 docs/m1-interface.md §2.4，字段语义 / 边界见 docs/project-schema.md。

三层校验，错误信息都带字段位置（不会抛 traceback 给最终用户）：

1. **结构层**（`from_dict`）：缺必填字段、未知字段、类型不对 → 立刻抛 `ProjectError`；
2. **语义层**（`validate`）：机型是否存在、canvas 是否等于机型尺寸、sign 是否合法、
   template / src 文件是否存在、image key 是否重复且为单图（type=2）→ 返回错误列表；
3. **模板层**（`check_template`）：key 是否真实存在于模板 bin、PNG 尺寸是否与记录一致。
   这一层要用到 `samples/*.bin`（不入库），所以**不放进 `validate()`**，由 `build` 显式调用。

用法：

    from vfc import project
    p = project.Project.load("samples/project-example/project.json")   # 失败抛 ProjectError
    print(p.validate())                # [] = 通过
    print(p.check_template())          # [] = key / 尺寸都与模板吻合
    p.dump("/tmp/project.json")

字段严格按契约：version / target / name / canvas{w,h} / template / images[{key,src,sign}] /
aod{enabled,elements}。未知字段一律报错，不静默忽略。
"""
import json
import os

from . import profile as device_profile_mod

SCHEMA_VERSION = 2          # 当前（M5 语义层）：在 M1 的 v1 上追加 edits / arrays / add
SCHEMA_V1 = 1               # M1 老工程：只支持「模板替换」
SUPPORTED_VERSIONS = (SCHEMA_V1, SCHEMA_VERSION)

SIGN_NAMES = ("index256", "gray", "index16", "true32", "true24")
TYPE_IMAGE = 2
TYPE_IMAGE_ARRAY = 3
TYPE_DATA_ITEM = 7
TYPE_WIDGET = 9

#: 顶层字段（顺序即 dump 的书写顺序）
TOP_FIELDS_V1 = ("version", "target", "name", "canvas", "template", "images", "aod")
TOP_FIELDS = TOP_FIELDS_V1 + ("edits", "arrays", "add")
REQUIRED_FIELDS = TOP_FIELDS_V1
CANVAS_FIELDS = ("w", "h")
IMAGE_FIELDS = ("key", "src", "sign")
AOD_FIELDS = ("enabled", "elements")

EDIT_FIELDS = ("key", "face", "set")
ARRAY_FIELDS = ("key", "srcs", "sign", "face")
ADD_FIELDS = ("elements", "images", "image_arrays")
ADD_ELEMENT_FIELDS = ("face", "ref", "x", "y", "index")
ADD_IMAGE_FIELDS = ("face", "src", "sign", "index")
ADD_ARRAY_FIELDS = ("face", "srcs", "sign", "index")

_TYPE_NAMES = {0: "Layout", 2: "Image", 3: "ImageArray", 4: "Sprite", 5: "File",
               6: "Translation", 7: "DataItem", 8: "Slot", 9: "Widget"}

MAX_U16 = 0xFFFF
MAX_KEY = 0xFFFFFFFF


class ProjectError(Exception):
    """工程文件不合法。

    消息里带字段位置（如 `images[1].src`），可以直接展示给用户，不需要再包一层。
    """


def _type_name(t):
    return _TYPE_NAMES.get(t, f"Type{t}")


def _raise_errors(errors, what):
    if errors:
        raise ProjectError(f"{what}：\n" + "\n".join(f"  - {e}" for e in errors))


def _parse_key(value):
    """把 int / "0x02000001" / "33554433" 统一成 int；失败抛 ProjectError。"""
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ProjectError(f'key 必须是整数或 "0x02000001" 形式的字符串，收到 {type(value).__name__}')
    v = value
    if isinstance(v, str):
        text = v.strip()
        if not text:
            raise ProjectError("key 不能是空字符串")
        try:
            if text.lower().startswith("0x"):
                v = int(text[2:], 16)
            elif text.isdigit():
                v = int(text, 10)
            else:
                raise ValueError
        except ValueError:
            raise ProjectError(f'key 无法解析："{value}"（应为十进制整数或 "0x02000001"）')
    if not (0 <= v <= MAX_KEY):
        raise ProjectError(f"key 超出 u32 范围：{v}")
    return v


def _png_size(path):
    """只读 PNG IHDR 拿宽高（不依赖 vfc.png，避免样例校验被 PNG 模块阻塞）。"""
    with open(path, "rb") as f:
        head = f.read(24)
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        raise ValueError("不是 PNG（缺 IHDR）")
    return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")


class ImageSpec:
    """一条「要替换的图像」：目标记录 key + PNG 素材 + 编码 sign。"""

    def __init__(self, key, src, sign=None):
        if isinstance(key, str):
            self.key_text = key
            self.key = _parse_key(key)
        else:
            self.key_text = None
            self.key = _parse_key(key)
        if not isinstance(src, str) or not src.strip():
            raise ProjectError("src 必须是非空的 PNG 路径字符串")
        self.src = src
        if sign is not None and not isinstance(sign, str):
            raise ProjectError("sign 必须是字符串（index256 / gray / index16）")
        self.sign = sign

    # -- 派生信息 ----------------------------------------------------------
    @property
    def type(self):
        return (self.key >> 24) & 0xFF

    @property
    def index(self):
        return self.key & 0xFFFFFF

    @property
    def key_label(self):
        return f"0x{self.key:08X}"

    def to_dict(self):
        # key 保留源文件的写法（"0x02000001" 或十进制）；sign 为空时照原样省略
        d = {"key": self.key_text if self.key_text is not None else self.key, "src": self.src}
        if self.sign is not None:
            d["sign"] = self.sign
        return d

    def __repr__(self):
        return f"<ImageSpec {self.key_label} src={self.src!r} sign={self.sign}>"


def _face_or_error(value, loc, errors):
    """face 字段：None 或非负整数（面序号）。"""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        errors.append(f"{loc}.face 必须是整数（面序号 0/1），收到 {type(value).__name__}")
        return None
    if value < 0:
        errors.append(f"{loc}.face 不能为负数：{value}")
        return None
    return value


class EditSpec:
    """一条「按 key 改已有记录字段」的编辑（version=2）。"""

    def __init__(self, key, face=None, set_fields=None):
        self.key_text = key if isinstance(key, str) else None
        self.key = _parse_key(key)
        self.face = face
        if set_fields is None:
            raise ProjectError("edit 缺少 set（要改的字段 -> 值）")
        if not isinstance(set_fields, dict):
            raise ProjectError(f"set 必须是对象，实际是 {type(set_fields).__name__}")
        self.set = dict(set_fields)

    @property
    def key_label(self):
        return f"0x{self.key:08X}"

    def to_dict(self):
        d = {"key": self.key_text if self.key_text is not None else self.key, "set": dict(self.set)}
        if self.face is not None:
            d["face"] = self.face
        return d

    def __repr__(self):
        return f"<EditSpec {self.key_label} face={self.face} set={list(self.set)}>"


class ArraySpec:
    """替换一个 ImageArray 的全部帧（version=2）。"""

    def __init__(self, key, srcs, sign=None, face=None):
        self.key_text = key if isinstance(key, str) else None
        self.key = _parse_key(key)
        if not isinstance(srcs, list) or not srcs:
            raise ProjectError("srcs 必须是非空数组（每个元素是一帧 PNG 路径）")
        for i, src in enumerate(srcs):
            if not isinstance(src, str) or not src.strip():
                raise ProjectError(f"srcs[{i}] 必须是非空字符串")
        if sign is not None and not isinstance(sign, str):
            raise ProjectError("sign 必须是字符串（index256 / gray / index16 / true32 / true24）")
        self.srcs = list(srcs)
        self.sign = sign
        self.face = face

    @property
    def type(self):
        return (self.key >> 24) & 0xFF

    @property
    def key_label(self):
        return f"0x{self.key:08X}"

    def to_dict(self):
        d = {"key": self.key_text if self.key_text is not None else self.key,
             "srcs": list(self.srcs)}
        if self.sign is not None:
            d["sign"] = self.sign
        if self.face is not None:
            d["face"] = self.face
        return d

    def __repr__(self):
        return f"<ArraySpec {self.key_label} frames={len(self.srcs)}>"


def _parse_edits(d, errors, v1_only):
    out = []
    if "edits" not in d:
        return out
    if v1_only:
        errors.append("version=1 不支持 edits；要自由编辑请把 version 改成 2")
        return out
    raw = d.get("edits")
    if not isinstance(raw, list):
        errors.append(f"edits 必须是数组，实际是 {type(raw).__name__}")
        return out
    for i, item in enumerate(raw):
        loc = f"edits[{i}]"
        if not isinstance(item, dict):
            errors.append(f"{loc} 必须是对象")
            continue
        for key in item:
            if key not in EDIT_FIELDS:
                errors.append(f'未知字段 "{key}"（{loc}）；允许：{", ".join(EDIT_FIELDS)}')
        if "key" not in item or "set" not in item:
            errors.append(f"{loc} 必须同时写 key 与 set")
            continue
        face = _face_or_error(item.get("face"), loc, errors)
        try:
            spec = EditSpec(item["key"], face, item.get("set"))
        except ProjectError as e:
            errors.append(f"{loc}：{e}")
            continue
        out.append(spec)
    return out


def _parse_arrays(d, errors, v1_only):
    out = []
    if "arrays" not in d:
        return out
    if v1_only:
        errors.append("version=1 不支持 arrays；要替换图集请把 version 改成 2")
        return out
    raw = d.get("arrays")
    if not isinstance(raw, list):
        errors.append(f"arrays 必须是数组，实际是 {type(raw).__name__}")
        return out
    for i, item in enumerate(raw):
        loc = f"arrays[{i}]"
        if not isinstance(item, dict):
            errors.append(f"{loc} 必须是对象")
            continue
        for key in item:
            if key not in ARRAY_FIELDS:
                errors.append(f'未知字段 "{key}"（{loc}）；允许：{", ".join(ARRAY_FIELDS)}')
        for key in ("key", "srcs"):
            if key not in item:
                errors.append(f"缺少必填字段 {loc}.{key}")
        if "key" not in item or "srcs" not in item:
            continue
        face = _face_or_error(item.get("face"), loc, errors)
        try:
            spec = ArraySpec(item["key"], item["srcs"], item.get("sign"), face)
        except ProjectError as e:
            errors.append(f"{loc}：{e}")
            continue
        if spec.type != TYPE_IMAGE_ARRAY:
            errors.append(f"{loc}.key={spec.key_label} 的 type={spec.type}"
                          f"（{_type_name(spec.type)}）：arrays 只能替换图集（type=3）")
        out.append(spec)
    return out


def _parse_add(d, errors, v1_only):
    out = {"elements": [], "images": [], "image_arrays": []}
    if "add" not in d:
        return out
    if v1_only:
        errors.append("version=1 不支持 add；要新增记录请把 version 改成 2")
        return out
    raw = d.get("add")
    if not isinstance(raw, dict):
        errors.append(f"add 必须是对象 {{elements, images, image_arrays}}，实际是 {type(raw).__name__}")
        return out
    for key in raw:
        if key not in ADD_FIELDS:
            errors.append(f'未知字段 "{key}"（add）；允许：{", ".join(ADD_FIELDS)}')

    def _each(name, allowed, required):
        items = raw.get(name, [])
        loc_name = f"add.{name}"
        if not isinstance(items, list):
            errors.append(f"{loc_name} 必须是数组，实际是 {type(items).__name__}")
            return []
        good = []
        for i, item in enumerate(items):
            loc = f"{loc_name}[{i}]"
            if not isinstance(item, dict):
                errors.append(f"{loc} 必须是对象")
                continue
            for key in item:
                if key not in allowed:
                    errors.append(f'未知字段 "{key}"（{loc}）；允许：{", ".join(allowed)}')
            missing = [key for key in required if key not in item]
            if missing:
                errors.append(f"{loc} 缺少必填字段：{', '.join(missing)}")
                continue
            face = _face_or_error(item.get("face"), loc, errors)
            index = item.get("index")
            if index is not None and (isinstance(index, bool) or not isinstance(index, int)
                                      or not (0 <= index <= 0xFFFFFF)):
                errors.append(f"{loc}.index 必须是 0..16777215 的整数，收到 {index!r}")
                continue
            entry = {"face": face if face is not None else 0, "index": index}
            for key in allowed:
                if key in ("face", "index"):
                    continue
                if key in item:
                    entry[key] = item[key]
            for key in required:
                entry.setdefault(key, item.get(key))
            good.append(entry)
        return good

    out["elements"] = _each("elements", ADD_ELEMENT_FIELDS, ("ref",))
    out["images"] = _each("images", ADD_IMAGE_FIELDS, ("src",))
    out["image_arrays"] = _each("image_arrays", ADD_ARRAY_FIELDS, ("srcs",))
    return out


class AodSpec:
    """息屏面（AOD）：M1 只记录 enabled，元素列表必须为空（语义属 M5）。"""

    def __init__(self, enabled=False, elements=None):
        self.enabled = enabled
        self.elements = list(elements) if elements else []

    def to_dict(self):
        return {"enabled": self.enabled, "elements": list(self.elements)}

    def __repr__(self):
        return f"<AodSpec enabled={self.enabled} elements={len(self.elements)}>"


class Project:
    """一个表盘工程。

    坐标 / 尺寸全部以机型 profile 为准；`base_dir` 是 project.json 所在目录，
    所有相对路径（template / images[].src）都相对它解析。
    """

    def __init__(self, version=SCHEMA_VERSION, target="", name="", canvas=(0, 0),
                 template=None, images=None, edits=None, arrays=None, add=None,
                 aod=None, base_dir=None):
        self.version = version
        self.target = target
        self.name = name
        self._canvas = (int(canvas[0]), int(canvas[1]))
        self.template = template
        self.images = list(images or [])
        self.edits = list(edits or [])
        self.arrays = list(arrays or [])
        self.add = dict(add or {})
        self.aod = aod if isinstance(aod, AodSpec) else AodSpec()
        self.base_dir = base_dir

    # -- 派生信息 ----------------------------------------------------------
    @property
    def canvas(self):
        """(w, h)"""
        return self._canvas

    @property
    def device_profile(self):
        """target 对应的机型 profile；找不到返回 None；机型表读不了抛 ProjectError。"""
        ident = (self.target or "").strip()
        if not ident:
            return None
        try:
            devices = device_profile_mod.load()
        except (OSError, ValueError) as e:  # ValueError 覆盖 json.JSONDecodeError
            raise ProjectError(f"读取机型表 profiles/devices.json 失败：{e}")
        return device_profile_mod.find(devices, ident)

    @property
    def device_default_sign(self):
        """机型默认 sign（新增记录没写 sign 时用它）；读不到机型表返回 index256。"""
        try:
            dev = self.device_profile
        except ProjectError:
            dev = None
        return (dev.default_sign if dev is not None and dev.default_sign else "index256")

    def resolve_path(self, path):
        """相对 project.json 的路径 → 绝对路径（绝对路径原样规范化）。"""
        if not isinstance(path, str) or not path:
            raise ProjectError("路径必须是非空字符串")
        if os.path.isabs(path):
            return os.path.normpath(path)
        base = self.base_dir or os.getcwd()
        return os.path.normpath(os.path.join(base, path))

    @property
    def template_path(self):
        """template 的绝对路径；未配置返回 None。"""
        if not self.template:
            return None
        return self.resolve_path(self.template)

    def image_path(self, spec):
        """某条 ImageSpec 的 PNG 绝对路径。"""
        return self.resolve_path(spec.src)

    # -- 构造 --------------------------------------------------------------
    @classmethod
    def load(cls, path):
        """读 project.json → 结构校验 → 语义校验，任一失败抛 ProjectError。"""
        if not isinstance(path, str) or not path:
            raise ProjectError("工程文件路径不能为空")
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except OSError as e:
            raise ProjectError(f"读取工程文件失败：{path}：{e}")
        except UnicodeDecodeError as e:
            raise ProjectError(f"工程文件不是 UTF-8 文本：{path}：{e}")
        except json.JSONDecodeError as e:
            raise ProjectError(f"工程文件不是合法 JSON：{path}：{e}")
        base_dir = os.path.dirname(os.path.abspath(path))
        p = cls.from_dict(data, base_dir=base_dir)
        errors = p.validate()
        if errors:
            _raise_errors(errors, f"工程文件校验失败（{path}）")
        return p

    @classmethod
    def from_dict(cls, d, base_dir=None):
        """从已解析的 JSON 对象构造；结构错误（缺字段 / 未知字段 / 类型错）抛 ProjectError。

        语义与资源错误（机型、canvas、文件是否存在）留给 `validate()`，
        这样调用方可以先拿到对象再一次性看全部问题。
        """
        if not isinstance(d, dict):
            raise ProjectError(f"工程文件顶层必须是 JSON 对象，实际是 {type(d).__name__}")

        errors = []
        version = d.get("version")
        v1_only = (isinstance(version, int) and not isinstance(version, bool)
                   and version == SCHEMA_V1)
        allowed = TOP_FIELDS_V1 if v1_only else TOP_FIELDS
        for key in d:
            if key not in allowed:
                errors.append(f'未知字段 "{key}"（顶层）；version={version} 允许：{", ".join(allowed)}')
        for key in REQUIRED_FIELDS:
            if key not in d:
                errors.append(f"缺少必填字段 {key}（顶层）")

        if "version" in d:
            if isinstance(version, bool) or not isinstance(version, int):
                errors.append(f"version 必须是整数，收到 {type(version).__name__}")
            elif version not in SUPPORTED_VERSIONS:
                errors.append(f"不支持的 version={version}；本 schema 支持 "
                              f"{', '.join(str(v) for v in SUPPORTED_VERSIONS)}"
                              "（演进约定见 docs/project-schema.md）")

        target = d.get("target")
        if "target" in d and (not isinstance(target, str) or not target.strip()):
            errors.append("target 必须是非空字符串（机型 id / 别名，如 \"O62\"、\"ws4\"）")

        name = d.get("name")
        if "name" in d and (not isinstance(name, str) or not name.strip()):
            errors.append("name 必须是非空字符串（工程显示名）")

        cw = ch = 0
        canvas = d.get("canvas")
        if "canvas" in d:
            if not isinstance(canvas, dict):
                errors.append(f"canvas 必须是对象 {{w, h}}，实际是 {type(canvas).__name__}")
            else:
                for key in canvas:
                    if key not in CANVAS_FIELDS:
                        errors.append(f'未知字段 "{key}"（canvas）；允许：{", ".join(CANVAS_FIELDS)}')
                for key in CANVAS_FIELDS:
                    if key not in canvas:
                        errors.append(f"缺少必填字段 canvas.{key}")
                for key in ("w", "h"):
                    if key not in canvas:
                        continue
                    val = canvas.get(key)
                    if isinstance(val, bool) or not isinstance(val, int):
                        errors.append(f"canvas.{key} 必须是整数，收到 {type(val).__name__}")
                    elif not (1 <= val <= MAX_U16):
                        errors.append(f"canvas.{key} 必须在 1..{MAX_U16} 之间，收到 {val}")
                    elif key == "w":
                        cw = val
                    else:
                        ch = val

        template = d.get("template")
        if "template" in d and template is not None:
            if not isinstance(template, str) or not template.strip():
                errors.append("template 必须是非空字符串（相对 project.json 的 .bin 路径，或 null）")

        image_list = []
        images = d.get("images")
        if "images" in d:
            if not isinstance(images, list):
                errors.append(f"images 必须是数组，实际是 {type(images).__name__}")
            else:
                for i, item in enumerate(images):
                    loc = f"images[{i}]"
                    if not isinstance(item, dict):
                        errors.append(f"{loc} 必须是对象，实际是 {type(item).__name__}")
                        continue
                    for key in item:
                        if key not in IMAGE_FIELDS:
                            errors.append(f'未知字段 "{key}"（{loc}）；允许：{", ".join(IMAGE_FIELDS)}')
                    for key in ("key", "src"):
                        if key not in item:
                            errors.append(f"缺少必填字段 {loc}.{key}")
                    if "key" not in item or "src" not in item:
                        continue
                    try:
                        spec = ImageSpec(item["key"], item["src"], item.get("sign"))
                    except ProjectError as e:
                        errors.append(f"{loc}：{e}")
                        continue
                    image_list.append(spec)

        enabled = False
        elements = []
        aod = d.get("aod")
        if "aod" in d:
            if not isinstance(aod, dict):
                errors.append(f"aod 必须是对象 {{enabled, elements}}，实际是 {type(aod).__name__}")
            else:
                for key in aod:
                    if key not in AOD_FIELDS:
                        errors.append(f'未知字段 "{key}"（aod）；允许：{", ".join(AOD_FIELDS)}')
                for key in AOD_FIELDS:
                    if key not in aod:
                        errors.append(f"缺少必填字段 aod.{key}")
                if "enabled" in aod:
                    enabled = aod.get("enabled")
                    if not isinstance(enabled, bool):
                        errors.append(f"aod.enabled 必须是布尔值，收到 {type(enabled).__name__}")
                if "elements" in aod:
                    elements = aod.get("elements")
                    if not isinstance(elements, list):
                        errors.append(f"aod.elements 必须是数组，实际是 {type(elements).__name__}")
                    # 非空元素列表属于 M1 语义边界，交给 validate() 统一报告

        edits = _parse_edits(d, errors, v1_only)
        arrays = _parse_arrays(d, errors, v1_only)
        add = _parse_add(d, errors, v1_only)

        _raise_errors(errors, "工程文件不合法")

        p = cls(
            version=version,
            target=target.strip() if isinstance(target, str) else target,
            name=name.strip() if isinstance(name, str) else name,
            canvas=(cw, ch),
            template=template,
            images=image_list,
            edits=edits,
            arrays=arrays,
            add=add,
            aod=AodSpec(enabled, elements if isinstance(elements, list) else []),
            base_dir=base_dir,
        )
        # sign 缺省值取机型 profile.default_sign（契约 §2.4）
        try:
            dev = p.device_profile
        except ProjectError:
            dev = None
        if dev is not None and dev.default_sign:
            for spec in p.images:
                if spec.sign is None:
                    spec.sign = dev.default_sign
        return p

    # -- 输出 --------------------------------------------------------------
    def to_dict(self):
        """返回与 schema 等价的 dict（version 决定字段集合，见 docs/project-schema.md）。"""
        d = {
            "version": self.version,
            "target": self.target,
            "name": self.name,
            "canvas": {"w": self.canvas[0], "h": self.canvas[1]},
            "template": self.template,
            "images": [spec.to_dict() for spec in self.images],
        }
        if self.version != SCHEMA_V1:
            d["edits"] = [spec.to_dict() for spec in self.edits]
            d["arrays"] = [spec.to_dict() for spec in self.arrays]
            d["add"] = {
                "elements": [dict(e) for e in self.add.get("elements", [])],
                "images": [dict(e) for e in self.add.get("images", [])],
                "image_arrays": [dict(e) for e in self.add.get("image_arrays", [])],
            }
        d["aod"] = self.aod.to_dict()
        return d

    def dump(self, path):
        """写 project.json（UTF-8 / 2 空格缩进 / 末尾换行）。"""
        if not isinstance(path, str) or not path:
            raise ProjectError("dump 路径不能为空")
        parent = os.path.dirname(os.path.abspath(path))
        if parent and not os.path.isdir(parent):
            os.makedirs(parent, exist_ok=True)
        text = json.dumps(self.to_dict(), ensure_ascii=False, indent=2) + "\n"
        try:
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
        except OSError as e:
            raise ProjectError(f"写工程文件失败：{path}：{e}")

    # -- 校验 --------------------------------------------------------------
    def validate(self):
        """语义校验，返回错误列表（空列表 = 通过）；无副作用，不修改自身状态。"""
        errors = []

        if isinstance(self.version, bool) or not isinstance(self.version, int) \
                or self.version not in SUPPORTED_VERSIONS:
            errors.append(f"version={self.version!r} 不受支持；本 schema 支持 "
                          f"{', '.join(str(v) for v in SUPPORTED_VERSIONS)}")

        dev = None
        ident = (self.target or "").strip()
        if not ident:
            errors.append("target 为空：请写机型 id（如 \"O62\"）")
        else:
            profile_load_failed = False
            try:
                dev = self.device_profile
            except ProjectError as e:
                errors.append(str(e))
                profile_load_failed = True
            if dev is None and not profile_load_failed:
                errors.append(f'target "{self.target}" 不在机型表 profiles/devices.json 中；'
                              "可用机型见 `python3 -m vfc devices`")

        w, h = self.canvas
        if not (1 <= w <= MAX_U16) or not (1 <= h <= MAX_U16):
            errors.append(f"canvas 尺寸 {w}x{h} 必须是 1..{MAX_U16} 的正整数")
        elif dev is not None and dev.size and tuple(dev.size) != (0, 0) and (w, h) != tuple(dev.size):
            errors.append(f"canvas 尺寸 {w}x{h} 与机型 {dev.id} 的 {dev.size[0]}x{dev.size[1]} 不一致"
                          "（canvas 必须等于机型 profile 的 size）")

        if not self.template:
            errors.append("template 为空：M1 只支持「模板替换式」，必须指向一个已有的 .bin")
        else:
            tp = self.template_path
            if not os.path.isfile(tp):
                errors.append(f"template 不存在：{tp}（示例工程需先把 O62 样本放到 samples/O62/）")

        seen = {}
        for i, spec in enumerate(self.images):
            loc = f"images[{i}]"
            if not isinstance(spec, ImageSpec):
                errors.append(f"{loc} 不是 ImageSpec")
                continue
            if spec.type != TYPE_IMAGE:
                errors.append(f"{loc}.key={spec.key_label} 的 type={spec.type}（{_type_name(spec.type)}）"
                              "：images 只能替换单图（type=2）；图集请写 arrays，字段请写 edits")
            if spec.sign is None:
                errors.append(f"{loc}.sign 未设置；请显式写 {' / '.join(SIGN_NAMES)}"
                              "（经 Project.load / from_dict 载入时会套用机型默认值）")
            elif spec.sign not in SIGN_NAMES:
                errors.append(f'{loc}.sign="{spec.sign}" 未知；只认 {", ".join(SIGN_NAMES)}')
            elif dev is not None and dev.signs and spec.sign not in dev.signs:
                errors.append(f'{loc}.sign="{spec.sign}" 不被机型 {dev.id} 支持'
                              f'（支持：{", ".join(dev.signs)}）')
            if spec.src.strip():
                sp = self.image_path(spec)
                if not os.path.isfile(sp):
                    errors.append(f"{loc}.src 不存在：{sp}")
            if spec.key in seen:
                errors.append(f"{loc}.key={spec.key_label} 与 images[{seen[spec.key]}] 重复"
                              "（一个记录只能替换一次）")
            else:
                seen[spec.key] = i

        for i, spec in enumerate(self.arrays):
            loc = f"arrays[{i}]"
            if not isinstance(spec, ArraySpec):
                errors.append(f"{loc} 不是 ArraySpec")
                continue
            if spec.type != TYPE_IMAGE_ARRAY:
                errors.append(f"{loc}.key={spec.key_label} 的 type={spec.type}：只能替换图集（type=3）")
            if spec.sign is None:
                errors.append(f"{loc}.sign 未设置；请显式写 {' / '.join(SIGN_NAMES)}")
            elif spec.sign not in SIGN_NAMES:
                errors.append(f'{loc}.sign="{spec.sign}" 未知；只认 {", ".join(SIGN_NAMES)}')
            elif dev is not None and dev.signs and spec.sign not in dev.signs:
                errors.append(f'{loc}.sign="{spec.sign}" 不被机型 {dev.id} 支持')
            for j, src in enumerate(spec.srcs):
                sp = self.resolve_path(src)
                if not os.path.isfile(sp):
                    errors.append(f"{loc}.srcs[{j}] 不存在：{sp}")

        for i, spec in enumerate(self.edits):
            loc = f"edits[{i}]"
            if not isinstance(spec, EditSpec):
                errors.append(f"{loc} 不是 EditSpec")
                continue
            if not spec.set:
                errors.append(f"{loc}.set 为空：没有要改的字段")
            if spec.face is not None and not (0 <= spec.face < 2):
                errors.append(f"{loc}.face={spec.face}：当前只支持 0/1 两个面")

        if not isinstance(self.add, dict):
            errors.append("add 不是对象")
        else:
            for name in ADD_FIELDS:
                entries = self.add.get(name) or []
                if not isinstance(entries, list):
                    errors.append(f"add.{name} 必须是数组")
                    continue
                for i, entry in enumerate(entries):
                    loc = f"add.{name}[{i}]"
                    if not isinstance(entry, dict):
                        errors.append(f"{loc} 必须是对象")
                        continue
                    face = entry.get("face", 0)
                    if not isinstance(face, int) or isinstance(face, bool) or not (0 <= face < 2):
                        errors.append(f"{loc}.face={face!r}：当前只支持 0/1 两个面")
                    if name == "images":
                        sp = self.resolve_path(entry.get("src", ""))
                        if not os.path.isfile(sp):
                            errors.append(f"{loc}.src 不存在：{sp}")
                        if entry.get("sign") not in (None,) and entry.get("sign") not in SIGN_NAMES:
                            errors.append(f'{loc}.sign="{entry.get("sign")}" 未知')
                    elif name == "image_arrays":
                        for j, src in enumerate(entry.get("srcs") or []):
                            sp = self.resolve_path(src)
                            if not os.path.isfile(sp):
                                errors.append(f"{loc}.srcs[{j}] 不存在：{sp}")
                        if entry.get("sign") not in (None,) and entry.get("sign") not in SIGN_NAMES:
                            errors.append(f'{loc}.sign="{entry.get("sign")}" 未知')

        if not isinstance(self.aod, AodSpec):
            errors.append("aod 不是 AodSpec")
        else:
            if not isinstance(self.aod.enabled, bool):
                errors.append("aod.enabled 必须是布尔值")
            if self.aod.elements:
                errors.append(f"aod.elements 非空（{len(self.aod.elements)} 项）："
                              "M1 只支持空元素列表")

        return errors

    def warnings(self):
        """不阻断构建的提示（CLI 可以打印一行）。"""
        out = []
        try:
            dev = self.device_profile
        except ProjectError:
            dev = None
        if dev is not None:
            if not dev.ready:
                out.append(f"机型 {dev.id} 状态为 {dev.status}：读侧已验证，写侧（打包）在 M1 验收后转 ready")
            if not dev.size or tuple(dev.size) == (0, 0):
                out.append(f"机型 {dev.id} 尺寸未知，canvas 不做机型一致性检查")
        return out

    def check_template(self):
        """跨模板 bin 的交叉校验：key 是否存在、PNG 尺寸是否与记录一致。

        模板 bin 不入库（`.gitignore` 排除 `samples/**/*.bin`），所以这一层
        不放进 `validate()`；`build` 应显式调用并把它当硬错误。
        """
        errors = []
        tp = self.template_path
        if not tp:
            return ["template 为空：无法做 key / 尺寸交叉校验"]
        if not os.path.isfile(tp):
            return [f"template 不存在：{tp}"]
        try:
            from .container import NotAPackage, Package
        except ImportError as e:  # pragma: no cover - 正常仓库不会发生
            return [f"无法导入 vfc.container：{e}"]
        try:
            pkg = Package.from_file(tp)
        except NotAPackage as e:
            return [f"template 不是 vela 表盘包：{tp}（{e}）"]
        except OSError as e:
            return [f"读取 template 失败：{tp}（{e}）"]

        records = {}
        for rec in pkg.images():
            if rec.type == TYPE_IMAGE:
                records[rec.key] = rec
        allowed = ", ".join(f"0x{k:08X}" for k in sorted(records)) or "（无）"
        arrays_by_key = {rec.key: rec for rec in pkg.images() if rec.type == TYPE_IMAGE_ARRAY}
        all_keys = sorted({rec.key for rec in pkg.records})

        for i, spec in enumerate(self.images):
            if not isinstance(spec, ImageSpec):
                continue
            loc = f"images[{i}]"
            if spec.type != TYPE_IMAGE:
                errors.append(f"{loc}.key={spec.key_label} 不是单图记录（type={spec.type}）")
                continue
            rec = records.get(spec.key)
            if rec is None:
                errors.append(f"{loc}.key={spec.key_label} 在模板里不存在；"
                              f"模板可用的单图 key：{allowed}")
                continue
            blob = pkg.blob(rec)
            if len(blob) < 8:
                errors.append(f"{loc}.key={spec.key_label} 的模板块太短（{len(blob)} 字节）")
                continue
            bw = int.from_bytes(blob[4:6], "little")
            bh = int.from_bytes(blob[6:8], "little")
            try:
                pw, ph = _png_size(self.image_path(spec))
            except (OSError, ValueError) as e:
                errors.append(f"{loc}.src 不是可读 PNG：{self.image_path(spec)}（{e}）")
                continue
            if (pw, ph) != (bw, bh):
                if int(self.version) == SCHEMA_V1:
                    errors.append(f"{loc}.src 是 {pw}x{ph}，但模板记录 {spec.key_label} 是 {bw}x{bh}"
                                  "（version=1 要求尺寸与目标记录一致；要改尺寸请用 version=2）")
                # version=2：允许换尺寸（Layout 只给左上角坐标，尺寸随图变），build 会重算块体

        for i, spec in enumerate(self.arrays):
            loc = f"arrays[{i}]"
            rec = arrays_by_key.get(spec.key)
            if rec is None:
                errors.append(f"{loc}.key={spec.key_label} 在模板里不是图集记录（type=3）")
                continue
            blob = pkg.blob(rec)
            if len(blob) < 12:
                errors.append(f"{loc}.key={spec.key_label} 的模板块太短（{len(blob)} 字节）")
                continue
            bw = int.from_bytes(blob[4:6], "little")
            bh = int.from_bytes(blob[6:8], "little")
            for j, src in enumerate(spec.srcs):
                try:
                    pw, ph = _png_size(self.resolve_path(src))
                except (OSError, ValueError) as e:
                    errors.append(f"{loc}.srcs[{j}] 不是可读 PNG：{self.resolve_path(src)}（{e}）")
                    continue
                if int(self.version) == SCHEMA_V1 and (pw, ph) != (bw, bh):
                    errors.append(f"{loc}.srcs[{j}] 是 {pw}x{ph}，模板图集是 {bw}x{bh}")

        for i, spec in enumerate(self.edits):
            if spec.key not in all_keys:
                errors.append(f"edits[{i}].key={spec.key_label} 在模板里不存在；"
                              f"模板可用 key 共 {len(all_keys)} 个")
        return errors

    def __repr__(self):
        return (f"<Project {self.target!r} {self.name!r} {self.canvas[0]}x{self.canvas[1]} "
                f"images={len(self.images)} template={self.template!r}>")
