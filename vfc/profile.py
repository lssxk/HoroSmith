# SPDX-License-Identifier: GPL-3.0-or-later
"""设备参数表：机型差异全部在这里，引擎不写分支。

新增机型的标准流程见 CONTRIBUTING.md：
  1) 在 profiles/devices.json 加一行（未知值写 0 或 "todo"，附 TODO 注释）
  2) 放一个该机型的真实样本包到 samples/<id>/
  3) 跑 python -m vfc verify samples/<id>/*.bin 通过即收

字体（M6）相关字段也在本文件：
  types         该机型会出现的记录类型（格式级名字，见 TYPE_NAMES）
  font.<role>   {size: em 像素, frames: [字符...]}，另有可选
                pad_top/pad_bottom/pad_left/pad_right/center/spacing
  font_defaults 机型没写 font 时的兜底阶梯（ratio × 画布短边）

**读取接口一律不抛异常**：其他机型还没有真实数据，缺字段要给合理默认，
调用方用一个 `source` 字段就能知道这个值是从哪来的（profile / ratio / fallback / unknown）。
"""
import json
import os

DEFAULT_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "profiles", "devices.json")

#: 字体角色（任务书要求至少这三种）
ROLES = ("large_time", "small_time", "label")

#: 格式级记录类型（不是机型级：所有 vela 包都用这套 type 编码）
TYPE_NAMES = ("layout", "image", "imageArray", "sprite", "file",
              "translation", "dataItem", "slot", "widget")

#: 兜底：连 profiles/devices.json 都读不到时才用（正常情况下 font_defaults 才生效）
_LAST_RESORT_RATIO = {"large_time": 0.1552, "small_time": 0.0776, "label": 0.0517}


def _as_int(value, default=None):
    try:
        iv = int(value)
    except (TypeError, ValueError):
        return default
    return iv


def _as_size_list(value):
    try:
        seq = list(value)
    except TypeError:
        return (0, 0)
    if len(seq) < 2:
        return (0, 0)
    w = _as_int(seq[0], 0)
    h = _as_int(seq[1], 0)
    return (max(0, w), max(0, h))


def _as_char_list(value):
    """frames 既允许 ["0","1"...]，也允许紧凑写法 "0123"（每个字符一帧）。"""
    if not value:
        return []
    if isinstance(value, str):
        return [ch for ch in value]
    out = []
    for item in value:
        if not isinstance(item, str):
            item = str(item)
        out.extend([ch for ch in item])
    return out


class Profile:
    def __init__(self, key, raw, font_defaults=None):
        self.id = key
        self.raw = raw
        self.name = raw.get("name", key)
        self.family = raw.get("family", key)
        self.size = _as_size_list(raw.get("size", (0, 0)))
        self.signs = list(raw.get("signs", []))
        self.default_sign = raw.get("default_sign") or (self.signs[0] if self.signs else None)
        self.rle = raw.get("rle", "todo")
        self.alpha = raw.get("alpha", "auto")
        self.install = raw.get("install", {})
        self.status = raw.get("status", "planned")
        self.golden = list(raw.get("golden", []))
        self.aliases = list(raw.get("aliases", []))
        self.layout = dict(raw.get("layout") or {})
        self.types = list(raw.get("types") or [])
        self.font = dict(raw.get("font") or {})
        self.font_defaults = dict(font_defaults or {})

    @property
    def ready(self):
        return self.status == "ready"

    # -- 机型级记录类型 ---------------------------------------------------
    def supports(self, kind):
        """该机型是否会出现 / 引擎是否认这类记录（未知机型按格式全集返回 True）。"""
        if not self.types:
            return kind in TYPE_NAMES
        return kind in self.types

    # -- 字体角色 ---------------------------------------------------------
    @property
    def font_roles(self):
        """本机型显式声明了 font 的角色（可能为空）。"""
        return tuple(k for k in self.font if k in ROLES)

    @property
    def short_side(self):
        w, h = self.size
        return min(w, h) if w and h else 0

    def font_role(self, role):
        """角色 -> 图集规格 dict（**永不抛异常**）。

        返回键：
            role / ok(bool)          ok=False 表示这个角色在本机型/默认表里都没有数据
            size(int|None)           em 像素（unitsPerEm 缩放到该像素数）
            frames(list[str])        图集帧序（字符集，顺序即帧序）
            chars(list[str])         同 frames（别名，方便下游按「字符」语义读）
            pad_top/pad_bottom/pad_left/pad_right(int)   透明边距（像素）
            center(bool)             字形是否在帧内水平居中（默认 True，保证等宽对齐）
            spacing(int)             额外字间距（像素，默认 0）
            source(str)              profile / ratio / fallback / unknown
        """
        role = str(role or "").strip()
        raw = self.font.get(role) if isinstance(self.font, dict) else None
        raw = raw if isinstance(raw, dict) else {}
        defaults = self.font_defaults.get("roles") if isinstance(self.font_defaults, dict) else None
        defaults = defaults if isinstance(defaults, dict) else {}
        fallback = defaults.get(role) if isinstance(defaults.get(role), dict) else {}

        spec = {
            "role": role,
            "ok": bool(raw or fallback or role in ROLES),
            "size": None,
            "frames": [],
            "pad_top": 0, "pad_bottom": 0, "pad_left": 0, "pad_right": 0,
            "center": True,
            "spacing": 0,
            "source": "unknown",
        }

        # 1) 字号：机型显式值 -> 短边 × ratio -> fallback_size
        size = _as_int(raw.get("size"))
        if size and size > 0:
            spec["size"] = size
            spec["source"] = "profile"
        else:
            ratio = fallback.get("ratio")
            try:
                ratio = float(ratio) if ratio is not None else None
            except (TypeError, ValueError):
                ratio = None
            if ratio is None:
                ratio = _LAST_RESORT_RATIO.get(role)
            if ratio and self.short_side:
                spec["size"] = max(1, int(round(self.short_side * ratio)))
                spec["source"] = "ratio"
            else:
                fb = _as_int(fallback.get("fallback_size"))
                if fb and fb > 0:
                    spec["size"] = fb
                    spec["source"] = "fallback"

        # 2) 字符集：机型 frames -> 机型 chars -> 默认 frames
        frames = _as_char_list(raw.get("frames"))
        if not frames:
            frames = _as_char_list(raw.get("chars"))
        if not frames:
            frames = _as_char_list(fallback.get("frames"))
        # 数字图集至少前 10 帧必须是 0..9（帧序硬约束，缺了就补）
        if role in ("large_time", "small_time") and frames[:10] != [str(i) for i in range(10)]:
            if len(frames) < 10:
                frames = [str(i) for i in range(10)] + frames
        spec["frames"] = frames
        spec["chars"] = list(frames)      # 别名：查表用 frames（devices.json 字段名），下游习惯叫 chars

        # 3) 边距 / 居中 / 字间距（未声明就取 0 / True）
        for key in ("pad_top", "pad_bottom", "pad_left", "pad_right"):
            v = _as_int(raw.get(key), 0)
            spec[key] = max(0, v)
        if isinstance(raw.get("center"), bool):
            spec["center"] = raw["center"]
        spec["spacing"] = max(0, _as_int(raw.get("spacing"), 0))

        # 4) 未知角色：不抛异常，返回 ok=False 的空壳
        if not spec["ok"]:
            spec["frames"] = spec["frames"] or []
        return spec

    def face_block_len(self):
        """面块长度来自 profile.layout.face_block（当前 O62 是 160）。"""
        v = _as_int(self.layout.get("face_block"))
        return v if v and v > 0 else None

    def __repr__(self):
        return f"<Profile {self.id} {self.name} {self.status}>"


def load(path=None):
    path = path or DEFAULT_PATH
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    defaults = data.get("font_defaults") or {}
    devices = {k: Profile(k, v, font_defaults=defaults)
               for k, v in data.get("devices", {}).items()}
    return devices


def find(devices, ident):
    """按 id / 别名 / deviceType 查找"""
    ident = (ident or "").strip()
    for p in devices.values():
        if ident == p.id or ident in p.aliases:
            return p
    for p in devices.values():
        if ident.lower() == p.id.lower():
            return p
    return None


def font_role(devices, ident, role):
    """按机型 id 查角色规格；机型不存在时按「机型无关默认」返回（不抛异常）。"""
    prof = find(devices, ident) if isinstance(devices, dict) else devices
    if prof is None:
        shell = Profile(ident or "?", {}, font_defaults={})
        spec = shell.font_role(role)
        spec["source"] = "unknown"
        spec["ok"] = False
        return spec
    return prof.font_role(role)


def face_block_len(ident=None, path=None):
    """面块长度：读 profile.layout.face_block；查不到时退回 container 的常量。

    writer 用它取代写死的 FACE_BLOCK_LEN（将来支持 176B 变体不用改 writer）。
    """
    try:
        devices = load(path)
    except (OSError, ValueError):
        devices = {}
    if ident:
        prof = find(devices, ident)
        if prof is not None:
            v = prof.face_block_len()
            if v:
                return v
    for prof in devices.values():
        v = prof.face_block_len()
        if v:
            return v
    from .container import FACE_BLOCK_LEN
    return FACE_BLOCK_LEN


def detect(package):
    """从包里识别机型：wf_id 不能判断，暂用 profile.golden 反查；未识别返回 None。

    v0.1 说明：O62 的包在 description.xml 里有 deviceType，但 resource.bin 本身不带机型字段，
    所以要识别机型需要把 description.xml / capability.json 一起读进来（M1 补）。
    """
    return None
