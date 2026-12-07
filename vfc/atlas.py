# SPDX-License-Identifier: GPL-3.0-or-later
"""字体 -> 位图图集 -> ImageArray 块 + PNG + atlas.json（阶段 4）。

管线：
    字体度量 + profile.font_role(role)
        -> 统一帧几何（所有帧同尺寸，ImageArray 硬要求）
        -> 字形轮廓 ──raster.fill──> 覆盖率 ──coverage_to_rgba──> RGBA 帧
        -> 按 sign 编码成 raw（index256 = 1024B 调色板 + 索引面，等等）
        -> ImageArray 块（rle / none 两种分支）+ 每帧 PNG + atlas.json

约束（团队任务「阶段 4」/ docs/HANDOFF.md §6.2）：
* 几何全部由 profile + 字体度量推导；本文件不含任何机型分辨率 / 字号字面量
* 只用标准库；不依赖 Pillow / numpy
* 两种分支都能被 vfc.image.decode_list 解回：
    rle  : [0]=sign [1]=count [2]=4 [3]=0 | w,h | body_len=Σ段长 | count×u32 段长 | 各段(8B 头+RLE)
    none : [0]=sign [1]=count [2]=0 [3]=0 | w,h | body_len=count×expected_raw_len | 逐帧 raw 直拼
          （未压缩布局见 samples/<机型>/README.md §3.1）

几何公式（Lead 锁定，不许另发挥）：
    s = size / units_per_em
    ascent_px = ceil(ascent * s)          descent_px = ceil(-descent * s)
    frame_h   = pad_top + ascent_px + descent_px + pad_bottom
    baseline  = pad_top + ascent_px
    adv_ref   = max(advance(gid) for gid in chars) * s + spacing
    frame_w   = pad_left + ceil(adv_ref) + pad_right
    center=True : dx = (frame_w - advance*s)/2 + lsb*s
    否则        : dx = pad_left + lsb*s
    px = x_font*s + dx（sx=s, ox=dx）；py = baseline - y_font*s（sy=s, oy=baseline，翻转交给 raster）
    frame_w / frame_h / baseline 一律整数：像素取整用**整数 ceil 除法**，避免浮点 ceil 的边界噪声。

对外 API：
    AtlasError
    ROLES                      # ("large_time", "small_time", "label")
    SIGN_NAMES                 # sign 名 -> 字节
    LICENSE_ALLOWED            # ("OFL-1.1", "Apache-2.0", "own")
    sign_value(name_or_byte) -> int
    sign_name(byte) -> str
    license_info(spdx, source) -> dict        # 声明即校验白名单，越界抛 AtlasError
    load_font(path) -> Font                   # vfc.ttf.Font.load 的包装
    layout(font, cfg, chars) -> Layout        # 纯几何，无 IO
    render_rgba(font, lay, frame, outline=None, raster_mod=None, curve_steps=8) -> bytes
    rgba_to_raw(rgba, w, h, sign) -> bytes    # 按 sign 编码单帧 raw
    encode_array(items, sign, compress="rle") -> bytes   # ImageArray 块字节
    build(font, prof, role, outdir, **opts) -> dict      # 端到端落盘
"""
import hashlib
import json
import os

from . import image, png

#: 字号角色（顺序即报错时列出的顺序）
ROLES = ("large_time", "small_time", "label")

#: 许可证白名单（大小写不敏感）；不在白名单的字体打包有版权风险
LICENSE_ALLOWED = ("OFL-1.1", "Apache-2.0", "own")

#: sign 名 <-> 字节（与 vfc.builder.SIGN_NAMES / project.SIGN_NAMES 一致）
SIGN_NAMES = {
    "index256": image.SIGN_INDEX256,
    "gray": image.SIGN_GRAY,
    "index16": image.SIGN_INDEX16,
    "true32": image.SIGN_TRUE32,
    "true24": image.SIGN_TRUE24,
}

#: profile.font_role() 的缺省值（缺字段给默认、永不抛异常是 profile 侧的契约）
_ROLE_DEFAULT = {
    "size": 0,
    "chars": (),
    "pad_top": 0,
    "pad_bottom": 0,
    "pad_left": 0,
    "pad_right": 0,
    "center": True,
    "spacing": 0,
}

_PAD_KEYS = ("pad_top", "pad_bottom", "pad_left", "pad_right")

#: project.json arrays[] 里图集记录 key 的 type 半字节（type3 = ImageArray）
_TYPE_IMAGE_ARRAY = 3


class AtlasError(Exception):
    """图集无法生成（几何非法 / 字体缺字段 / 许可不明 / 输出写不动）"""


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------
def _ceil_div(num, den):
    """非负整数向上取整（num>=0, den>0）。整数运算，不会有 0.999→1 / 2.0001→3 的浮点噪声。"""
    if num <= 0:
        return 0
    if den <= 0:
        raise AtlasError(f"除数为 0/负数（{den}）")
    return (num + den - 1) // den


def sign_value(sign):
    """sign 名 / 整数字节 -> sign 字节。"""
    if isinstance(sign, int) and not isinstance(sign, bool):
        return int(sign)
    name = (sign or "").strip().lower()
    if name not in SIGN_NAMES:
        raise AtlasError(f'未知 sign="{sign}"；只认 {", ".join(SIGN_NAMES)}')
    return SIGN_NAMES[name]


def sign_name(sign):
    """sign 字节 -> 名字（反查，找不到抛 AtlasError）。"""
    value = sign_value(sign)
    for name, byte in SIGN_NAMES.items():
        if byte == value:
            return name
    raise AtlasError(f"sign 字节 0x{value:02X} 不在已知集合里")


def license_info(spdx=None, source=None):
    """许可证 -> dict(spdx, source, declared, allowed)。

    声明了（非空串）就校验白名单，越界**抛 AtlasError**（CLI 侧转 exit 2）；
    没声明（None / 空串）不阻断，返回 declared=False，由调用方打风险警告。
    """
    text = None if spdx is None else str(spdx).strip()
    src = None if source is None else str(source).strip() or None
    if not text:
        return dict(spdx=None, source=src, declared=False, allowed=False)
    canon = {k.lower(): k for k in LICENSE_ALLOWED}.get(text.lower())
    if canon is None:
        raise AtlasError(
            f'字体许可证 "{text}" 不在白名单（{", ".join(LICENSE_ALLOWED)}）：'
            f"本项目是 GPL-3.0-or-later，附带非白名单许可证的字体一起分发有版权/合规风险，已中止")
    return dict(spdx=canon, source=src, declared=True, allowed=True)


def load_font(path):
    """读字体 -> vfc.ttf.Font。任何失败都转成 AtlasError（CLI 侧统一 exit 2）。"""
    from . import ttf
    try:
        return ttf.Font.load(path)
    except AtlasError:
        raise
    except Exception as e:                                    # noqa: BLE001
        raise AtlasError(f"字体读取失败（{path}）：{type(e).__name__}: {e}") from None


def _font_units(font):
    """取字体度量（font units）；非法值直接抛。"""
    try:
        upe = int(getattr(font, "units_per_em", 0) or 0)
        ascent = int(getattr(font, "ascent", 0) or 0)
        descent = int(getattr(font, "descent", 0) or 0)
    except (TypeError, ValueError) as e:
        raise AtlasError(f"字体度量不是整数：{e}") from None
    if upe <= 0:
        raise AtlasError(f"字体 units_per_em 非法（{upe}）")
    if ascent <= 0:
        raise AtlasError(f"字体 ascent 非法（{ascent}）；上缘为 0 时帧高推不出来")
    return upe, ascent, descent


def _lsb(font, gid):
    """字形左侧留白（font units）。优先 font.lsb()，退化到 bbox.xmin，再退化到 0。"""
    fn = getattr(font, "lsb", None)
    if callable(fn):
        try:
            return int(fn(gid) or 0)
        except Exception:                                     # noqa: BLE001
            pass
    fn = getattr(font, "glyph_bbox", None)
    if callable(fn):
        try:
            bbox = fn(gid)
            if bbox:
                return int(bbox[0] or 0)
        except Exception:                                     # noqa: BLE001
            pass
    return 0


# ---------------------------------------------------------------------------
# 角色配置
# ---------------------------------------------------------------------------
def role_config(prof, role):
    """profile.font_role(role) -> 补全缺省值的 dict（不改动 profile 对象）。"""
    if role not in ROLES:
        raise AtlasError(f'未知角色 "{role}"；可用角色：{", ".join(ROLES)}')
    fn = getattr(prof, "font_role", None)
    if not callable(fn):
        raise AtlasError(
            f"机型 {getattr(prof, 'id', '?')} 的 profile 没有 font_role()："
            f"字号 / 边距 / 字符集必须由 vfc/profile.py + profiles/devices.json 提供")
    try:
        raw = fn(role) or {}
    except Exception as e:                                    # noqa: BLE001
        raise AtlasError(f"profile.font_role({role!r}) 失败：{type(e).__name__}: {e}") from None
    if not isinstance(raw, dict):
        raise AtlasError(f"profile.font_role({role!r}) 应返回 dict，实际 {type(raw).__name__}")
    cfg = dict(_ROLE_DEFAULT)
    for key in _ROLE_DEFAULT:
        if key in raw and raw[key] is not None:
            cfg[key] = raw[key]
    # 字符集键名兼容：契约写 chars；已落地的 profile.font_role() 用 frames。chars 优先。
    if raw.get("chars") is None and raw.get("frames") is not None:
        cfg["chars"] = raw["frames"]
    cfg["source"] = raw.get("source")
    for key in ("size", "spacing") + _PAD_KEYS:
        try:
            cfg[key] = int(cfg[key] or 0)
        except (TypeError, ValueError):
            raise AtlasError(f'profile 的 {key}="{cfg[key]}" 不是整数') from None
    for key in _PAD_KEYS:
        if cfg[key] < 0:
            raise AtlasError(f"profile 的 {key} 不能为负（{cfg[key]}）")
    if cfg["spacing"] < 0:
        raise AtlasError(f"profile 的 spacing 不能为负（{cfg['spacing']}）")
    cfg["center"] = bool(cfg["center"])
    return cfg


def _chars_list(value, origin):
    """字符集规整：字符串按字符切分；列表逐项校验必须是单个字符。"""
    if value is None:
        return None
    if isinstance(value, str):
        items = list(value)
    elif isinstance(value, (list, tuple)):
        items = [str(x) for x in value]
    else:
        raise AtlasError(f"{origin} 必须是字符串或字符串列表，实际 {type(value).__name__}")
    out = []
    for ch in items:
        if ch == "":
            raise AtlasError(f"{origin} 里有空元素")
        if len(ch) != 1:
            raise AtlasError(f'{origin} 的元素 "{ch}" 不是单个字符；请拆成逐字符（每个元素恰好 1 个字符）')
        out.append(ch)
    if not out:
        raise AtlasError(f"{origin} 为空")
    return out


# ---------------------------------------------------------------------------
# 几何
# ---------------------------------------------------------------------------
class Layout:
    """一次图集的全部几何：帧尺寸、基线、每帧 dx。所有尺寸都是 int。

    frames[i] = dict(char, gid, advance, advance_px, lsb, dx, missing)
    """

    __slots__ = ("size", "s", "units_per_em", "ascent_px", "descent_px", "frame_w",
                 "frame_h", "baseline", "spacing", "center", "pad_top", "pad_bottom",
                 "pad_left", "pad_right", "adv_ref_px", "max_advance", "chars",
                 "frames", "missing_chars")

    def __init__(self, **kw):
        for key in self.__slots__:
            setattr(self, key, kw[key])

    def as_dict(self):
        return dict(size=self.size, units_per_em=self.units_per_em,
                    frame_w=self.frame_w, frame_h=self.frame_h, baseline=self.baseline,
                    ascent_px=self.ascent_px, descent_px=self.descent_px,
                    spacing=self.spacing, center=self.center,
                    pads=dict(pad_top=self.pad_top, pad_bottom=self.pad_bottom,
                              pad_left=self.pad_left, pad_right=self.pad_right))


def layout(font, cfg, chars):
    """按 §几何公式 推导统一帧几何。纯计算，不读文件、不栅格化。"""
    upe, ascent, descent = _font_units(font)
    size = int(cfg.get("size") or 0)
    if size <= 0:
        raise AtlasError(
            f"profile 没有给该角色的字号（size 缺失或为 0，source={cfg.get('source')}）："
            f"请在 profiles/devices.json 补 font.<role>.size，或用 --size 临时调试")
    s = size / upe                                    # px / font unit（只用于栅格与 dx）
    ascent_px = _ceil_div(ascent * size, upe)
    descent_px = _ceil_div(-descent * size, upe)
    pad_top = int(cfg.get("pad_top") or 0)
    pad_bottom = int(cfg.get("pad_bottom") or 0)
    pad_left = int(cfg.get("pad_left") or 0)
    pad_right = int(cfg.get("pad_right") or 0)
    spacing = int(cfg.get("spacing") or 0)
    center = bool(cfg.get("center", True))
    frame_h = pad_top + ascent_px + descent_px + pad_bottom
    baseline = pad_top + ascent_px
    if frame_h <= 0:
        raise AtlasError(
            f"帧高推出来是 {frame_h}：ascent={ascent} descent={descent} size={size} "
            f"pad_top={pad_top} pad_bottom={pad_bottom}")

    frames = []
    for ch in chars:
        try:
            gid = int(font.glyph_index(ch) or 0)
        except Exception as e:                                # noqa: BLE001
            raise AtlasError(f"字体查字失败（{ch!r}）：{type(e).__name__}: {e}") from None
        try:
            advance = int(font.advance(gid) or 0)
        except Exception as e:                                # noqa: BLE001
            raise AtlasError(f"字体取 advance 失败（gid={gid}）：{type(e).__name__}: {e}") from None
        if advance < 0:
            raise AtlasError(f"字形 {ch!r}（gid={gid}）advance 为负（{advance}）")
        frames.append(dict(char=ch, gid=gid, advance=advance, lsb=_lsb(font, gid),
                           missing=(gid == 0)))
    if not frames:
        raise AtlasError("字符集为空，至少需要 1 个字符")
    if len(frames) > 255:
        raise AtlasError(f"图集帧数 {len(frames)} 超过上限 255（ImageArray 块头第 2 字节是 count）")

    max_advance = max(f["advance"] for f in frames)
    adv_ref_px = _ceil_div(max_advance * size, upe) + spacing
    frame_w = pad_left + adv_ref_px + pad_right
    if frame_w <= 0:
        raise AtlasError(f"帧宽推出来是 {frame_w}（max_advance={max_advance} size={size}）")

    for fr in frames:
        adv_px = fr["advance"] * s
        lsb_px = fr["lsb"] * s
        fr["advance_px"] = adv_px
        fr["dx"] = ((frame_w - adv_px) / 2 + lsb_px) if center else (pad_left + lsb_px)

    missing_chars = [fr["char"] for fr in frames if fr["missing"]]
    return Layout(size=size, s=s, units_per_em=upe, ascent_px=ascent_px,
                  descent_px=descent_px, frame_w=frame_w, frame_h=frame_h,
                  baseline=baseline, spacing=spacing, center=center,
                  pad_top=pad_top, pad_bottom=pad_bottom,
                  pad_left=pad_left, pad_right=pad_right, adv_ref_px=adv_ref_px,
                  max_advance=max_advance, chars=list(chars), frames=frames,
                  missing_chars=missing_chars)


def _try_outline(font, gid, curve_steps=8):
    """尽力取轮廓：失败返回 None（只用于「缺字 / 已显式允许退化」这两条降级路径）。"""
    try:
        return font.outline(gid, curve_steps=curve_steps)
    except Exception:                                         # noqa: BLE001
        return None


def render_rgba(font, lay, frame, outline=None, raster_mod=None, curve_steps=8):
    """单帧 -> RGBA 字节（w*h*4）。

    outline 可外部传入（build 里已经按缺字 / 复合字形两种情况预取过，避免重复解析）；
    为 None 时按 frame["gid"] 现场取。字形空（空格 / 退化帧等）给全透明帧，
    不依赖 raster 对空输入的行为。
    """
    w, h = lay.frame_w, lay.frame_h
    if outline is None:
        try:
            outline = font.outline(frame["gid"], curve_steps=curve_steps)
        except Exception as e:                                # noqa: BLE001
            raise AtlasError(
                f"字体取轮廓失败（{frame['char']!r} gid={frame['gid']}）："
                f"{type(e).__name__}: {e}") from None
    contours = list(getattr(outline, "contours", ()) or ())
    if not contours:
        return bytes(w * h * 4)
    if raster_mod is None:
        from . import raster as raster_mod
    cov = raster_mod.fill(contours, w, h, lay.s, lay.s, frame["dx"], lay.baseline)
    if len(cov) != w * h:
        raise AtlasError(f"raster.fill 返回长度 {len(cov)} != {w}x{h}={w * h}")
    rgba = raster_mod.coverage_to_rgba(cov, w, h, rgb=(255, 255, 255))
    if len(rgba) != w * h * 4:
        raise AtlasError(f"raster.coverage_to_rgba 返回长度 {len(rgba)} != {w}x{h}×4")
    return rgba


# ---------------------------------------------------------------------------
# 编码
# ---------------------------------------------------------------------------
def rgba_to_raw(rgba, w, h, sign):
    """RGBA -> 单帧 raw（按 sign）。raw 长度必须等于 image.expected_raw_len。"""
    from . import quant
    value = sign_value(sign)
    w, h = int(w), int(h)
    if len(rgba) != w * h * 4:
        raise AtlasError(f"RGBA 字节数 {len(rgba)} != {w}x{h}×4")
    try:
        if value == image.SIGN_INDEX256:
            pal, idx = quant.quantize(rgba, w, h)
            raw = bytes(pal) + bytes(idx)
        elif value == image.SIGN_GRAY:
            raw = bytes(quant.rgba_to_gray(rgba))
        elif value == image.SIGN_INDEX16:
            raw = bytes(quant.rgba_to_index16(rgba))
        elif value in (image.SIGN_TRUE32, image.SIGN_TRUE24):
            out = bytearray(len(rgba))
            for k in range(0, len(rgba), 4):
                r, g, b, a = rgba[k:k + 4]
                out[k:k + 4] = bytes((b, g, r, a))       # 设备侧调色板/真彩是 BGRA
            raw = bytes(out)
        else:
            raise AtlasError(f"不支持的 sign=0x{value:02X}")
    except AtlasError:
        raise
    except Exception as e:                                    # noqa: BLE001
        raise AtlasError(f"像素编码失败（sign=0x{value:02X} {w}x{h}）："
                         f"{type(e).__name__}: {e}") from None
    exp = image.expected_raw_len(w, h, value)
    if len(raw) != exp:
        raise AtlasError(
            f"编码后 raw 长度 {len(raw)} != 期望 {exp}（sign=0x{value:02X} {w}x{h}）")
    return raw


def encode_array(items, sign, compress="rle"):
    """ImageArray 块字节。items = [(w,h,raw), ...]，所有帧必须同尺寸。

    块头 / 长度表 / RLE 一律交给 vfc.writer.encode_array_block（不自己拼块头）：
        compress="rle"  -> encode_array_block(..., compress=True)   （[2]=4）
        compress="none" -> encode_array_block(..., compress=False)  （[2]=0，无长度表，body=逐帧 raw 直拼）
    编码前先做一遍友好校验（尺寸一致 / raw 长度 / 帧数上限），错误信息比 writer 的 ValueError 更具体。
    """
    value = sign_value(sign)
    pairs = []
    for item in items:
        try:
            iw, ih, raw = item
        except (TypeError, ValueError):
            raise AtlasError("items 的每项必须是 (w, h, raw) 三元组") from None
        pairs.append((int(iw), int(ih), bytes(raw)))
    if not pairs:
        raise AtlasError("图集至少要 1 帧")
    if len(pairs) > 255:
        raise AtlasError(f"图集帧数 {len(pairs)} 超过上限 255")
    w, h = pairs[0][0], pairs[0][1]
    if w <= 0 or h <= 0:
        raise AtlasError(f"图集尺寸非法：{w}x{h}")
    exp = image.expected_raw_len(w, h, value)
    for i, (iw, ih, raw) in enumerate(pairs):
        if (iw, ih) != (w, h):
            raise AtlasError(f"图集第 {i} 帧尺寸 {iw}x{ih} 与首帧 {w}x{h} 不一致（ImageArray 要求同尺寸）")
        if len(raw) != exp:
            raise AtlasError(f"图集第 {i} 帧 raw 长度 {len(raw)} != 期望 {exp}（sign=0x{value:02X}）")

    mode = ("rle" if compress is None else str(compress)).strip().lower()
    if mode not in ("rle", "none"):
        raise AtlasError(f'未知压缩方式 "{compress}"；只有 rle / none')
    from .writer import encode_array_block
    try:
        block = encode_array_block(pairs, value, sign_flag_1=4,
                                   compress=(mode == "rle"))
    except ValueError as e:                                   # writer 的前置校验
        raise AtlasError(f"图集块编码失败：{e}") from None
    return block.raw


# ---------------------------------------------------------------------------
# 落盘
# ---------------------------------------------------------------------------
def safe_char_label(ch):
    """字符 -> 文件名里的安全标签：ASCII 字母数字原样，其余 u+码点。"""
    cp = ord(ch)
    if ch.isascii() and ch.isalnum():
        return ch
    if cp <= 0xFFFF:
        return f"u{cp:04X}"
    return f"u{cp:06X}"


def _png_name(index, ch):
    return f"{index:04d}_{safe_char_label(ch)}.png"


def _parse_key(key):
    """--key -> int（接受 "0x0300000A" / 整数）；type 半字节必须是 3。"""
    value = key
    try:
        if isinstance(value, bool):
            raise ValueError
        if isinstance(value, int):
            parsed = int(value)
        elif isinstance(value, str) and value.strip():
            text = value.strip()
            parsed = int(text, 16) if text.lower().startswith("0x") else int(text, 10)
        else:
            raise ValueError
    except ValueError:
        raise AtlasError(f'--key="{key}" 不是整数或 "0x0300000A" 形式的字符串') from None
    if not (0 <= parsed <= 0xFFFFFFFF):
        raise AtlasError(f"--key={parsed} 超出 u32 范围")
    if ((parsed >> 24) & 0xFF) != _TYPE_IMAGE_ARRAY:
        raise AtlasError(
            f"--key=0x{parsed:08X} 的 type 半字节是 0x{(parsed >> 24) & 0xFF:02X}，"
            f"不是 0x{_TYPE_IMAGE_ARRAY:02X}（ImageArray）；图集 key 必须形如 0x03xxxxxx")
    return parsed


def _font_sha256(path):
    if not path:
        return None
    try:
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                h.update(chunk)
        return h.hexdigest()
    except OSError:
        return None


def _family_name(font):
    fn = getattr(font, "family_name", None)
    if not callable(fn):
        return None
    try:
        return fn()
    except Exception:                                         # noqa: BLE001
        return None


#: key 缺省占位 = face0 的第 0 个图集（必须改成目标包里实际要替换的 key）
_DEFAULT_ARRAY_KEY = 0x03000000


def build(font, prof, role, outdir, *, sign=None, compress="rle", size=None,
          chars=None, license_spdx=None, license_source=None, key=None,
          font_path=None, raster_mod=None, curve_steps=8, skip_unsupported=False):
    """端到端：字体 -> 每帧 PNG + atlas.json + atlas.bin（ImageArray 块）。

    字形边界策略（ttf-parser 实测后锁定的两条，不许默认静默降级）：
      A) 缺字（gid == 0）：正常渲染 glyph 0（豆腐块），**不报错**；
         stderr 打 [警告]，atlas.json 该帧标 missing=true。
      B) 复合字形 / 其它取不到轮廓的字形（gid != 0 但 outline 抛错）：
         默认**硬失败**抛 AtlasError（信息带字符 + 码位 + gid + 暂不支持 + 建议）；
         只有显式传 skip_unsupported=True 时才退化成 glyph 0 豆腐块，
         并在 stderr 列出被跳过的字符、atlas.json 该帧标 unsupported=true。

    返回汇总 dict（打印用），其中 warnings 是 stderr 提示文本（已带 [警告]/[提示] 前缀）。
    失败一律抛 AtlasError；CLI 侧转 exit 2。
    """
    warnings = []
    if role not in ROLES:
        raise AtlasError(f'未知角色 "{role}"；可用角色：{", ".join(ROLES)}')

    cfg = role_config(prof, role)
    size_overridden = False
    if size is not None:
        size = int(size)
        if size <= 0:
            raise AtlasError(f"--size 必须是正整数（收到 {size}）")
        cfg["size"] = size
        size_overridden = True

    chars_list = _chars_list(chars, "--chars") if chars is not None else None
    if chars_list is None:
        chars_list = _chars_list(cfg.get("chars"), f"profile 的 font.{role}.chars")
    if chars_list is None:
        raise AtlasError(f"profile 的 font.{role} 没有 chars / frames 字符集，且未传 --chars")

    sign_text = sign if sign is not None else (getattr(prof, "default_sign", None) or "index256")
    sign_byte = sign_value(sign_text)
    sign_label = sign_name(sign_byte)
    mode = ("rle" if compress is None else str(compress)).strip().lower()
    if mode not in ("rle", "none"):
        raise AtlasError(f'未知压缩方式 "{compress}"；只有 rle / none')

    lic = license_info(license_spdx, license_source)          # 越界直接抛（exit 2）
    if not lic["declared"]:
        warnings.append(
            "[警告] 未声明字体许可证（--license）：只允许 OFL-1.1 / Apache-2.0 / own；"
            "打包第三方字体前请先确认授权并写明 --license 与 --license-source，"
            "atlas.json 里记为 declared=false")

    if sign_byte == image.SIGN_GRAY:
        warnings.append(
            "[提示] sign=gray 没有 alpha 通道：透明背景会被写成黑色（灰度面），"
            "抗锯齿只剩黑白过渡，只适合整块不透明的图")
    elif sign_byte == image.SIGN_INDEX16:
        warnings.append(
            "[提示] sign=index16 只有 16 色：抗锯齿的 alpha 会被量化到很少色阶，边缘可能出阶梯；"
            "字体图集建议用 index256")

    lay = layout(font, cfg, chars_list)

    if size_overridden:
        warnings.append(
            f"[警告] --size={lay.size} 覆盖了 profile 里该角色的字号：仅供调试，"
            f"发布 / 出厂表盘必须去掉 --size 用 profile 值")
    if lay.missing_chars:
        shown = "".join(lay.missing_chars[:16])
        more = "" if len(lay.missing_chars) <= 16 else f" …共 {len(lay.missing_chars)} 个"
        warnings.append(
            f"[警告] 字体缺字 {len(lay.missing_chars)} 个（gid=0，会渲染成豆腐块/空白）："
            f"{shown!r}{more}；换字符集或换字体")

    # 逐帧渲染 + 编码（每帧只渲染一次：PNG 与 raw 用同一份 RGBA，避免重复栅格化）
    raws = []
    rgbs = []
    png_names = []
    skipped = []                       # 被 --skip-unsupported 退化的帧
    for i, fr in enumerate(lay.frames):
        char = fr["char"]
        gid = fr["gid"]
        code = ord(char)
        outline = None
        if gid == 0:
            # A) 缺字：正常渲染 glyph 0（豆腐块），不报错（missing 已在 layout 里标好）
            outline = _try_outline(font, 0, curve_steps)
            if outline is None:
                warnings.append(
                    f"[警告] glyph 0（豆腐块）也取不到轮廓，第 {i} 帧 {char!r} 用全透明帧")
        else:
            try:
                outline = font.outline(gid, curve_steps=curve_steps)
            except Exception as e:                            # noqa: BLE001
                if not skip_unsupported:
                    # B) 复合字形 / 不支持的轮廓类型：默认硬失败，绝不静默出坏图
                    raise AtlasError(
                        f"字体取轮廓失败：第 {i} 帧 char={char!r} 码位=U+{code:04X} gid={gid}；"
                        f"{type(e).__name__}: {e}\n"
                        f"  这类字形（复合字形 / 不支持的轮廓类型）暂不支持；"
                        f"请换一个不含它的静态字体，或用 --chars 去掉它，"
                        f"或加 --skip-unsupported 让它退化成 glyph 0 豆腐块"
                        f"（会明确记为 unsupported=true）") from None
                fr["unsupported"] = True
                skipped.append((i, char, code, gid))
                outline = _try_outline(font, 0, curve_steps)
        rgba = render_rgba(font, lay, fr, outline=outline,
                           raster_mod=raster_mod, curve_steps=curve_steps)
        rgbs.append(rgba)
        raws.append(rgba_to_raw(rgba, lay.frame_w, lay.frame_h, sign_byte))
        png_names.append(_png_name(i, char))
    if skipped:
        shown = "、".join(f"{c!r}(U+{code:04X} gid={gid})" for (_i, c, code, gid) in skipped[:8])
        more = "" if len(skipped) <= 8 else f" …共 {len(skipped)} 个"
        warnings.append(
            f"[警告] --skip-unsupported：{len(skipped)} 个复合字形字符退化成 glyph 0 豆腐块"
            f"（atlas.json 标 unsupported=true）：{shown}{more}")
    items = [(lay.frame_w, lay.frame_h, raw) for raw in raws]
    block = encode_array(items, sign_byte, mode)

    # 落盘
    try:
        os.makedirs(outdir, exist_ok=True)
    except OSError as e:
        raise AtlasError(f"输出目录建不出来（{outdir}）：{e}") from None
    if not os.path.isdir(outdir):
        raise AtlasError(f"输出路径不是目录（{outdir}）")
    try:
        for i, rgba in enumerate(rgbs):
            png.write_png(os.path.join(outdir, png_names[i]), lay.frame_w, lay.frame_h, rgba)
        with open(os.path.join(outdir, "atlas.bin"), "wb") as f:
            f.write(block)
    except OSError as e:
        raise AtlasError(f"写输出文件失败（{outdir}）：{e}") from None

    key_value = _parse_key(key) if key is not None else _DEFAULT_ARRAY_KEY
    snippet = {
        "key": f"0x{key_value:08X}",
        "srcs": list(png_names),
        "sign": sign_label,
    }
    snippet_note = (
        f"project_snippet 可直接粘进 project.json 的 arrays[] 条目。"
        f"srcs 相对 project.json 解析：请把 {len(png_names)} 张 PNG 拷进工程目录，"
        f"或把 srcs 改成相对路径。key 默认占位 0x{_DEFAULT_ARRAY_KEY:08X}"
        f"（face0 的第 0 个图集），必须改成目标包里实际要替换的图集 key"
        f"（用 python3 -m vfc parse 目标包查看 type3 记录的 key）。"
        if key is None else
        f"project_snippet 可直接粘进 project.json 的 arrays[] 条目。"
        f"srcs 相对 project.json 解析：请把 {len(png_names)} 张 PNG 拷进工程目录，"
        f"或把 srcs 改成相对路径。")

    meta = {
        "schema": "vfc.font-atlas/1",
        "generated_by": "vfc font",
        "device": getattr(prof, "id", None),
        "device_name": getattr(prof, "name", None),
        "role": role,
        "size": lay.size,
        "size_overridden": size_overridden,
        "units_per_em": lay.units_per_em,
        "frame_w": lay.frame_w,
        "frame_h": lay.frame_h,
        "baseline": lay.baseline,
        "ascent_px": lay.ascent_px,
        "descent_px": lay.descent_px,
        "pads": dict(pad_top=lay.pad_top, pad_bottom=lay.pad_bottom,
                     pad_left=lay.pad_left, pad_right=lay.pad_right),
        "spacing": lay.spacing,
        "center": lay.center,
        "chars": list(lay.chars),
        "missing_chars": list(lay.missing_chars),
        "frame_count": len(lay.frames),
        "sign": sign_label,
        "sign_value": sign_byte,
        "compress": mode,
        "frames": [
            dict(index=i, char=fr["char"], png=png_names[i], gid=fr["gid"],
                 advance_px=round(fr["advance_px"], 4), dx=round(fr["dx"], 4),
                 missing=fr["missing"], unsupported=bool(fr.get("unsupported", False)))
            for i, fr in enumerate(lay.frames)],
        "unsupported_chars": [
            dict(index=i, char=char, codepoint=f"U+{code:04X}", gid=gid)
            for (i, char, code, gid) in skipped],
        "font": {
            "path": font_path,
            "family": _family_name(font),
            "units_per_em": lay.units_per_em,
            "sha256": _font_sha256(font_path),
            "license": lic,
        },
        "atlas_bin": "atlas.bin",
        "atlas_bin_bytes": len(block),
        "project_snippet": snippet,
        "project_snippet_note": snippet_note,
    }
    try:
        with open(os.path.join(outdir, "atlas.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)
            f.write("\n")
    except OSError as e:
        raise AtlasError(f"写 atlas.json 失败（{outdir}）：{e}") from None

    return dict(device=meta["device"], role=role, size=lay.size,
                frame_w=lay.frame_w, frame_h=lay.frame_h, baseline=lay.baseline,
                count=len(lay.frames), sign=sign_label, compress=mode,
                outdir=outdir, missing_chars=list(lay.missing_chars),
                unsupported_chars=list(meta["unsupported_chars"]),
                atlas_bin=os.path.join(outdir, "atlas.bin"),
                atlas_json=os.path.join(outdir, "atlas.json"),
                bytes=len(block), warnings=warnings,
                size_overridden=size_overridden)

