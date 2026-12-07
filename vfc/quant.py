# SPDX-License-Identifier: GPL-3.0-or-later
"""量化层：RGBA -> 设备侧索引色 raw（索引256 / 索引16 / 灰度）。

设备侧布局（见 `probe/resource-bin-逆向记录.md` §4/§6，索引块 raw 指 RLE 解出来的部分）：
    索引256 sign=0x10：raw = 1024B 调色板（256 项 × BGRA）+ w*h 字节索引
    索引16  sign=0x09：raw =   64B 调色板（ 16 项 × BGRA）+ ceil(w*h/2) 字节 4bit 索引
                      （偶数像素放高半字节、奇数像素放低半字节，奇数像素时末字节低半字节补 0）
    灰度    sign=0x0E：raw = w*h 个灰度字节（设备把值写进 R 通道，A 视为 255）

透明度语义（★ 半透明必须保留，不能当成透明擦掉）：
    设备侧调色板条目是 BGRA **4 通道**，官方包实测条目里有 A=51/183/254 这类真实值，
    说明半透明是要原样显示的。所以：
      * 只有 **a == 0** 的像素映射到 0 号全透明条目（`TRANSPARENT_ALPHA = 0`）；
      * a > 0 的像素一律保留自己的 alpha（精确调色板分支逐位保留；量化分支用所在色盒
        的加权平均 alpha）。
    0 号条目固定为 BGRA = (0,0,0,0)。

量化策略：
    * 精确调色板：a>0 的不同颜色数 <= max_colors 时无损（优先），不抖动；
    * 否则中位切分（median cut）+ Floyd–Steinberg 抖动；
    * 切分在 **4D (R,G,B,A)** 空间做：色盒跨度把 alpha 也算一维，避免把半透明像素
      归进不透明色盒；最近色查找同样是 4D，alpha 权重 `ALPHA_WEIGHT = 1.5`
      （内部整数化为 RGB×4 / A×9，所以距离 = 4(dr²+dg²+db²) + 9·da²）；
    * 抖动（opt-in `dither="fs"`）只扩散 RGB 误差；alpha 不扩散，但参与最近色距离度量；
      默认走 `dither="none"`（RLE 更省、逐像素误差更小）
    * 降维直方图 RGB 5bit + A 4bit（`(r>>3,g>>3,b>>3,a>>4)`），色盒重心用精确颜色的
      加权和回填，所以调色板颜色本身是高精度的；
    * 抖动路径逐像素走「真最近色」（4D kd 树，先近侧后剪枝）；实测任何按分箱/缓存
      粒度复用索引的写法都会引入固定偏差、被误差扩散放大，块平均误差反而更差；
    * 误差扩散权重 7/3/5/1 用**向零截断**的预计算表（`_FS7/_FS3/_FS5/_FS1`），
      不用裸 `>> 4`（Python 对负数向 -∞ 取整会累积系统性负偏置）。

字布局：RGBA 字节流按小端装成 `array('I')`，每个元素 = r | g<<8 | b<<16 | a<<24
（首字节在低位，a 在最高字节，所以 a==0 等价于 word < 0x01000000 的低 24 位全 0 判断）。

纯标准库（禁止 pillow / numpy）；Python >= 3.10。
"""
import array
import sys
from collections import Counter

# ---------------------------------------------------------------------------
# 常量
# ---------------------------------------------------------------------------
TRANSPARENT_ALPHA = 0        # a <= 该值 -> 0 号全透明条目（0 = 只有 a==0 才算全透明）
PALETTE_BYTES = 1024         # 256 项 × BGRA
PALETTE16_BYTES = 64         #  16 项 × BGRA
MAX_COLORS = 255             # 0 号留给全透明，最多 255 个其它条目
ALPHA_WEIGHT = 1.5           # 4D 最近色距离里 alpha 的权重（写进文档）
_HIST_BITS_RGB = 5           # 降维直方图 RGB 位数（32 档）
_HIST_BITS_A = 4             # 降维直方图 A 位数（16 档 -> 最多 32768×16 箱）
_W_RGB2 = 4                  # RGB 轴距离权重平方（= 1.0² 的整数化，见 ALPHA_WEIGHT）
_W_A2 = 9                    # A 轴距离权重平方（= 1.5² 的整数化）
_GRAY_R, _GRAY_G, _GRAY_B = 299, 587, 114   # ITU-R BT.601 亮度权重（分母 1000）
_SR, _SG, _SB, _SA = 0, 8, 16, 24           # 打包字里的通道位移（r 在低字节）


def _trunc_div(v, num, den):
    """向零截断的整数除法（v*num/den），与 C 的 int 语义一致。"""
    x = v * num
    return x // den if x >= 0 else -((-x) // den)


# Floyd–Steinberg 的 4 个权重用「向零截断」查表：误差 dr 必定在 [-255, 255]，
# 预计算 4 张表避免热循环里做除法/裸右移（裸 `>> 4` 对负数是向 -∞ 取整，
# 会每次多丢一点负误差，形成系统性负偏置，块平均误差降不下来）。
_FS7 = [_trunc_div(v, 7, 16) for v in range(-255, 256)]
_FS3 = [_trunc_div(v, 3, 16) for v in range(-255, 256)]
_FS5 = [_trunc_div(v, 5, 16) for v in range(-255, 256)]
_FS1 = [_trunc_div(v, 1, 16) for v in range(-255, 256)]


class QuantError(Exception):
    """量化输入非法"""


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------
def _as_words(rgba):
    """RGBA 字节流 -> `array('I')`，元素 = r | g<<8 | b<<16 | a<<24（小端）。"""
    if len(rgba) % 4 != 0:
        raise QuantError(f"RGBA 字节数 {len(rgba)} 不是 4 的倍数")
    arr = array.array("I")
    arr.frombytes(bytes(rgba))
    if arr.itemsize != 4:
        raise QuantError("本机 array('I') 不是 4 字节，无法按 RGBA 打包")
    if sys.byteorder == "big":
        arr.byteswap()
    return arr


def _clamp_cap(max_colors):
    try:
        cap = int(max_colors)
    except (TypeError, ValueError):
        raise QuantError(f"max_colors 必须是整数，收到 {max_colors!r}")
    if cap < 1:
        cap = 1
    if cap > MAX_COLORS:
        cap = MAX_COLORS
    return cap


def _dither_mode(dither):
    """把 dither 参数规整成 'fs' / 'none'（兼容 bool 写法）。"""
    if dither is None or dither is False:
        return "none"
    if dither is True:
        return "fs"
    if isinstance(dither, str):
        s = dither.strip().lower()
        if s in ("none", "off", "no", "false", "0", ""):
            return "none"
        if s in ("fs", "floyd", "floyd-steinberg", "on", "yes", "true", "1"):
            return "fs"
    raise QuantError(f"未知抖动模式 {dither!r}（可选 'fs' / 'none'）")


def _is_transparent(word):
    """打包字 -> 是否算全透明（只看 alpha，a <= TRANSPARENT_ALPHA）。"""
    return (word >> _SA) <= TRANSPARENT_ALPHA


def _split_hist(words):
    """统计直方图，拆成 (全部直方图, 参与量化的颜色 dict, 透明像素数)。

    参与量化的颜色 = a > TRANSPARENT_ALPHA 的像素（半透明也参与，键仍是完整 RGBA）。
    """
    hist = Counter(words)          # `_count_elements` 在 C 里跑，2e5 像素约 20ms
    colors = {}
    n_trans = 0
    for word, cnt in hist.items():
        if (word >> _SA) <= TRANSPARENT_ALPHA:
            n_trans += cnt
        else:
            colors[word] = cnt
    return hist, colors, n_trans


def _index_bytes(hist, words, fn):
    """把每像素映射成索引字节：先对「唯一颜色」求值，再 C 级 map 铺开。"""
    mapper = {w: fn(w) for w in hist}
    return bytes(map(mapper.__getitem__, words))


def _bin4(r, g, b, a):
    """RGBA -> 4D 降维分箱键（RGB 各 5bit + A 4bit，21bit）。"""
    return ((r >> _HIST_BITS_RGB) << 13) | ((g >> _HIST_BITS_RGB) << 8) | \
        ((b >> _HIST_BITS_RGB) << 4) | (a >> _HIST_BITS_A)


def _word_bin(word):
    """打包字 -> 4D 分箱键（与 `_bin4` 同一套位宽）。"""
    return ((word & 0xFF) >> _HIST_BITS_RGB) << 13 | \
        (((word >> 8) & 0xFF) >> _HIST_BITS_RGB) << 8 | \
        (((word >> 16) & 0xFF) >> _HIST_BITS_RGB) << 4 | \
        ((word >> _SA) >> _HIST_BITS_A)


# ---------------------------------------------------------------------------
# 精确调色板（颜色数 <= cap，无损）
# ---------------------------------------------------------------------------
def _exact_palette(colors, cap):
    """按出现次数降序建精确调色板；返回 (palette_bgra, 颜色表, word->索引)。

    半透明（a>0）也进表，alpha 逐位保留。
    """
    order = sorted(colors.items(), key=lambda kv: (-kv[1], kv[0]))[:cap]
    pal_colors = []
    for word, _cnt in order:
        pal_colors.append((word & 0xFF, (word >> 8) & 0xFF,
                           (word >> 16) & 0xFF, word >> _SA))
    pal = bytearray(PALETTE_BYTES)
    for i, (r, g, b, a) in enumerate(pal_colors, 1):     # 1 号起；0 号留给全透明
        pal[i * 4:i * 4 + 4] = bytes((b, g, r, a))       # B G R A
    word_to_index = {word: idx for idx, (word, _cnt) in enumerate(order, 1)}
    return bytes(pal), pal_colors, word_to_index


# ---------------------------------------------------------------------------
# 中位切分（4D median cut）
# ---------------------------------------------------------------------------
def _reduce_hist(colors):
    """4bit/通道 降维直方图：key(r4,g4,b4,a4) -> [cnt, Σr, Σg, Σb, Σa]。"""
    red = {}
    for word, cnt in colors.items():
        r = word & 0xFF
        g = (word >> 8) & 0xFF
        b = (word >> 16) & 0xFF
        a = word >> _SA
        key = _bin4(r, g, b, a)
        slot = red.get(key)
        if slot is None:
            red[key] = [cnt, r * cnt, g * cnt, b * cnt, a * cnt]
        else:
            slot[0] += cnt
            slot[1] += r * cnt
            slot[2] += g * cnt
            slot[3] += b * cnt
            slot[4] += a * cnt
    return red


def _hist_items(red):
    """降维直方图 -> 中位切分条目 (r4,g4,b4,a4, cnt, Σr,Σg,Σb,Σa)。"""
    items = []
    for key, (cnt, sr, sg, sb, sa) in red.items():
        items.append((key >> 13, (key >> 8) & 31, (key >> 4) & 31, key & 15,
                      cnt, sr, sg, sb, sa))
    return items


def _stats(items):
    """一个色盒的统计：(cnt, 各通道 min/max, Σr,Σg,Σb,Σa)。"""
    cnt = sr = sg = sb = sa = 0
    rmin = gmin = bmin = 32
    amin = 16
    rmax = gmax = bmax = amax = -1
    for it in items:
        c = it[4]
        cnt += c
        sr += it[5]
        sg += it[6]
        sb += it[7]
        sa += it[8]
        r = it[0]
        g = it[1]
        b = it[2]
        a = it[3]
        if r < rmin:
            rmin = r
        if r > rmax:
            rmax = r
        if g < gmin:
            gmin = g
        if g > gmax:
            gmax = g
        if b < bmin:
            bmin = b
        if b > bmax:
            bmax = b
        if a < amin:
            amin = a
        if a > amax:
            amax = a
    return (cnt, rmin, rmax, gmin, gmax, bmin, bmax, amin, amax, sr, sg, sb, sa)


def _split_box(items, ch):
    """按第 ch 个通道（0..3 = R,G,B,A）的中位（按像素数）切成两半。"""
    srt = sorted(items, key=lambda it: it[ch])
    total = 0
    for it in srt:
        total += it[4]
    half = total >> 1
    acc = 0
    pos = len(srt) - 1
    for i in range(len(srt) - 1):
        acc += srt[i][4]
        if acc >= half:
            pos = i + 1
            break
    if pos < 1:
        pos = 1
    if pos > len(srt) - 1:
        pos = len(srt) - 1
    return srt[:pos], srt[pos:]


def _median_cut(items, n_boxes):
    """4D 中位切分：每次挑「像素数 × 最大通道跨度」最大的色盒，沿最宽通道切中位。"""
    boxes = [(items, _stats(items))]
    while len(boxes) < n_boxes:
        best = -1
        best_pri = 0
        best_ch = 0
        for i, (its, st) in enumerate(boxes):
            if len(its) < 2:
                continue
            ch = 0
            rng = st[2] - st[1]                          # R
            for k, (lo, hi) in enumerate(((3, 4), (5, 6), (7, 8)), 1):
                r2 = st[hi] - st[lo]
                if r2 > rng:
                    ch, rng = k, r2
            if rng <= 0:
                continue                                 # 全部落在同一分箱，切不动
            pri = st[0] * rng
            if pri > best_pri:
                best_pri, best, best_ch = pri, i, ch
        if best < 0:
            break
        its, _st = boxes.pop(best)
        left, right = _split_box(its, best_ch)
        if not left or not right:
            boxes.append((its, _stats(its)))
            break
        boxes.append((left, _stats(left)))
        boxes.append((right, _stats(right)))
    return boxes


def _cut_to_palette(items, cap):
    """中位切分 -> (palette_bgra, 颜色表(1 基), 4D bin -> 调色板索引)。"""
    boxes = _median_cut(items, cap)
    entries = []      # [r, g, b, a, cnt, box_index]
    bin_owner = {}    # 4D bin -> (该 bin 在此盒里的像素数, box_index)
    for bi, (its, st) in enumerate(boxes):
        cnt = st[0]
        if cnt <= 0:
            continue
        r = st[9] // cnt
        g = st[10] // cnt
        b = st[11] // cnt
        a = st[12] // cnt
        r = 255 if r > 255 else (0 if r < 0 else r)
        g = 255 if g > 255 else (0 if g < 0 else g)
        b = 255 if b > 255 else (0 if b < 0 else b)
        a = 255 if a > 255 else (1 if a < 1 else a)      # a>0 的半透明不能被抹成 0
        entries.append([r, g, b, a, cnt, bi])
        for it in its:
            key = (it[0] << 13) | (it[1] << 8) | (it[2] << 4) | it[3]
            prev = bin_owner.get(key)
            if prev is None or it[4] > prev[0]:
                bin_owner[key] = (it[4], bi)
    entries.sort(key=lambda e: -e[4])                    # 常见色排前面（也利于 RLE 压缩）
    pal_colors = [(e[0], e[1], e[2], e[3]) for e in entries]
    pal = bytearray(PALETTE_BYTES)
    box_to_idx = {}
    for idx, e in enumerate(entries, 1):
        box_to_idx[e[5]] = idx
        pal[idx * 4:idx * 4 + 4] = bytes((e[2], e[1], e[0], e[3]))   # B G R A
    bin_map = {key: box_to_idx[bi] for key, (_c, bi) in bin_owner.items()}
    return bytes(pal), pal_colors, bin_map


# ---------------------------------------------------------------------------
# 最近色查找（4D kd 树 + 缓存；alpha 权重 ALPHA_WEIGHT）
# ---------------------------------------------------------------------------
class _Nearest:
    """在调色板里找最近色；返回 1 基调色板索引。

    距离 = 4(dr²+dg²+db²) + 9·da²（等价于 RGB 权重 1.0、alpha 权重 1.5）。
    """

    __slots__ = ("cr", "cg", "cb", "ca", "_axes", "_tree")

    def __init__(self, colors):
        cr = [0]                 # 0 号是透明占位，这里只为下标对齐
        cg = [0]
        cb = [0]
        ca = [0]
        for col in colors:
            cr.append(col[0])
            cg.append(col[1])
            cb.append(col[2])
            ca.append(col[3])
        self.cr, self.cg, self.cb, self.ca = cr, cg, cb, ca
        self._axes = (cr, cg, cb, ca)
        self._tree = self._build(list(range(1, len(colors) + 1)), 0) if colors else None

    def _build(self, ids, depth):
        if not ids:
            return None
        ax = depth & 3
        ids.sort(key=self._axes[ax].__getitem__)
        mid = len(ids) >> 1
        return (ax, ids[mid], self._build(ids[:mid], depth + 1),
                self._build(ids[mid + 1:], depth + 1))

    def __call__(self, r, g, b, a):
        """真最近色（返回 1 基调色板索引）。"""
        tree = self._tree
        if tree is None:
            return 0
        cr, cg, cb, ca = self.cr, self.cg, self.cb, self.ca
        q = (r, g, b, a)
        best = [1 << 30, 1]

        def visit(node):
            if node is None:
                return
            ax, pi, left, right = node
            dr = cr[pi] - r
            dg = cg[pi] - g
            db = cb[pi] - b
            da = ca[pi] - a
            d = (dr * dr + dg * dg + db * db) * _W_RGB2 + da * da * _W_A2
            if d < best[0]:
                best[0] = d
                best[1] = pi
            if ax == 0:
                pv = cr[pi]
                w2 = _W_RGB2
            elif ax == 1:
                pv = cg[pi]
                w2 = _W_RGB2
            elif ax == 2:
                pv = cb[pi]
                w2 = _W_RGB2
            else:
                pv = ca[pi]
                w2 = _W_A2
            diff = q[ax] - pv
            if diff < 0:
                visit(left)
                if diff * diff * w2 < best[0]:
                    visit(right)
            else:
                visit(right)
                if diff * diff * w2 < best[0]:
                    visit(left)

        visit(tree)
        return best[1]


# ---------------------------------------------------------------------------
# 索引生成
# ---------------------------------------------------------------------------
def _map_plain(hist, words, bin_map):
    """不抖动：a>0 的像素按 4D 分箱直接查中位切分结果；a==0 映射 0 号。"""
    def fn(word):
        if (word >> _SA) <= TRANSPARENT_ALPHA:
            return 0
        return bin_map[_word_bin(word)]
    return _index_bytes(hist, words, fn)


def _map_dither(words, w, h, colors):
    """Floyd–Steinberg 抖动：RGB 误差扩散，alpha 参与最近色距离（不扩散）。"""
    px = w * h
    idx = bytearray(px)
    er = [0] * px
    eg = [0] * px
    eb = [0] * px
    nearest = _Nearest(colors)
    # 逐像素走「真最近色」：任何按分箱/缓存粒度复用索引的做法都会引入固定偏差，
    # 误差扩散会一直跟这个偏差打架（实测块平均误差反而比不抖动还差）。
    # kd 树单点查询约 30µs，464×464 抖动在十几秒预算内。
    cr, cg, cb, ca = nearest.cr, nearest.cg, nearest.cb, nearest.ca
    last_y = h - 1
    for y in range(h):
        base = y * w
        down = y != last_y
        for x in range(w):
            k = base + x
            word = words[k]
            if word < 0x01000000 and ((word >> _SA) <= TRANSPARENT_ALPHA):
                continue                                  # a==0：0 号条目，不扩散误差
            aa = word >> _SA
            rr = (word & 0xFF) + er[k]
            if rr < 0:
                rr = 0
            elif rr > 255:
                rr = 255
            gg = ((word >> 8) & 0xFF) + eg[k]
            if gg < 0:
                gg = 0
            elif gg > 255:
                gg = 255
            bb = ((word >> 16) & 0xFF) + eb[k]
            if bb < 0:
                bb = 0
            elif bb > 255:
                bb = 255
            pi = nearest(rr, gg, bb, aa)
            idx[k] = pi
            dr = rr - cr[pi]
            dg = gg - cg[pi]
            db = bb - cb[pi]
            i7 = dr + 255
            j7 = dg + 255
            k7 = db + 255
            if x + 1 < w:
                k1 = k + 1
                er[k1] += _FS7[i7]
                eg[k1] += _FS7[j7]
                eb[k1] += _FS7[k7]
            if down:
                kd = k + w
                if x:
                    kl = kd - 1
                    er[kl] += _FS3[i7]
                    eg[kl] += _FS3[j7]
                    eb[kl] += _FS3[k7]
                er[kd] += _FS5[i7]
                eg[kd] += _FS5[j7]
                eb[kd] += _FS5[k7]
                if x + 1 < w:
                    kp = kd + 1
                    er[kp] += _FS1[i7]
                    eg[kp] += _FS1[j7]
                    eb[kp] += _FS1[k7]
    return bytes(idx)


# ---------------------------------------------------------------------------
# 对外接口
# ---------------------------------------------------------------------------
def quantize(rgba, w, h, max_colors=255, dither="none"):
    """RGBA -> (palette_bgra(1024B), indices(w*h))。

    0 号条目固定为全透明（B G R A = 0,0,0,0）；只有 a==0 的像素映射到 0。
    a>0 不同颜色数 <= max_colors 时走精确调色板（无损、不抖动）。

    默认 `dither="none"`（表盘多为扁平图形，抖动会让 RLE 体积涨 30~55%、逐像素
    误差变大，只换来块平均误差更小）；需要抗渐变色带时显式传 `dither="fs"`
    （Floyd–Steinberg：RGB 误差扩散、alpha 只参与选色距离）。
    """
    w = int(w)
    h = int(h)
    if w <= 0 or h <= 0:
        raise QuantError(f"宽高必须为正，收到 {w}x{h}")
    px = w * h
    if len(rgba) != px * 4:
        raise QuantError(f"RGBA 字节数 {len(rgba)} 与 w×h×4={px * 4} 不符")
    mode = _dither_mode(dither)
    cap = _clamp_cap(max_colors)
    words = _as_words(rgba)
    hist, colors, _n_trans = _split_hist(words)
    if not colors:                                   # 整图全透明
        return bytes(PALETTE_BYTES), bytes(px)
    if len(colors) <= cap:                           # 无损优先
        pal, _pal_colors, word_to_index = _exact_palette(colors, cap)

        def fn(word, _w2i=word_to_index):
            if (word >> _SA) <= TRANSPARENT_ALPHA:
                return 0
            return _w2i[word]

        return pal, _index_bytes(hist, words, fn)

    red = _reduce_hist(colors)
    pal, pal_colors, bin_map = _cut_to_palette(_hist_items(red), cap)
    if mode == "fs":
        return pal, _map_dither(words, w, h, pal_colors)
    return pal, _map_plain(hist, words, bin_map)


def quantize_index256(rgba, w, h, max_colors=255, dither="none"):
    """索引块 raw = palette(1024B) + indices(w*h)，直接进 RLEv20。"""
    pal, idx = quantize(rgba, w, h, max_colors, dither)
    return pal + idx


def rgba_to_gray(rgba):
    """RGBA -> 灰度面（sign=0x0E，raw 就是 w*h 个字节）。

    取 ITU-R BT.601 亮度；a==0 的像素写 0（灰度面没有 alpha 通道）。
    """
    words = _as_words(rgba)
    out = bytearray(len(words))
    for k in range(len(words)):
        word = words[k]
        if (word >> _SA) <= TRANSPARENT_ALPHA:
            continue                                 # 透明 -> 0（bytearray 初值）
        r = word & 0xFF
        g = (word >> 8) & 0xFF
        b = (word >> 16) & 0xFF
        out[k] = (_GRAY_R * r + _GRAY_G * g + _GRAY_B * b) // 1000
    return bytes(out)


def rgba_to_index16(rgba):
    """RGBA -> 索引16 raw（sign=0x09）：64B 调色板 + 4bit 索引。

    * 0 号透明 + 最多 15 个其它条目（含半透明；颜色数 <= 15 时精确无损）；
    * 偶数下标像素放高半字节、奇数下标放低半字节（与 image.raw_to_rgba 对偶）；
    * 像素数为奇数时，末字节低半字节补 0。
    """
    if len(rgba) % 4 != 0:
        raise QuantError(f"RGBA 字节数 {len(rgba)} 不是 4 的倍数")
    px = len(rgba) // 4
    if px == 0:
        return bytes(PALETTE16_BYTES)
    pal, idx = quantize(rgba, px, 1, max_colors=15, dither="none")
    nib = bytearray((px + 1) // 2)
    for k, v in enumerate(idx):
        if k & 1:
            nib[k >> 1] |= v & 0x0F
        else:
            nib[k >> 1] |= (v & 0x0F) << 4
    return pal[:PALETTE16_BYTES] + bytes(nib)
