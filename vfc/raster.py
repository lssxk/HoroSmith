# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 vela-watchface contributors
"""栅格化：闭合多边形轮廓 -> 8-bit 覆盖率（抗锯齿），不做 Subpixel。

契约（签名由 Lead 锁定）：
    RasterError
    fill(contours, w, h, sx, sy, ox, oy, samples=4) -> bytes  # 长度 w*h，0..255
      contours: list[list[(float,float)]]，font units、y 向上（TTF 原生方向）
      (x,y) -> 像素坐标：px = x*sx + ox ; py = oy - y*sy   （y 轴翻转由本函数负责）
      填充规则：非零环绕（nonzero winding），与 TrueType 一致
      覆盖率：0=无墨，255=全墨；只做灰度抗锯齿，不做 subpixel
    coverage_to_rgba(cov, w, h, rgb=(255,255,255)) -> bytes  # w*h*4，透明背景

实现（横向解析 + 纵向 samples 倍超采样，无 subpixel）：
  1. 轮廓先映射到像素空间（py = oy - y*sy 由本模块做翻转），每条边预存
     (ymin, ymax, x_at_ymin, dx/dy, winding_delta)，之后不再做除法。
  2. 每个像素行取 samples 条水平子扫描线 ys = row + (k+0.5)/samples；
     与所有边求交，用半开区间 ymin <= ys < ymax 判定，顶点落在扫描线上只计一次。
  3. 交点按 x 排序后累加环绕数，环绕数 != 0 的相邻交点对即「内部区间」，
     区间与像素列做解析积分（整列记 1，两端列记小数），所以横向是解析精度；
     纵向靠 samples 条子扫描线超采样。
  4. 每行累加值 / samples -> 0..1 覆盖率 -> 0..255（四舍五入），写入 bytearray。
  5. 画布外自然裁剪：纵向只遍历有墨的行，横向区间先夹到 [0, w)。
性能：约 60 条边的 41x84 画布（samples=4）在毫秒级；复杂度
O(rows * samples * edges + rows * w)，没有 O(w*h*edges*samples) 的点测试。
确定性：纯 float64 定点运算序列，无 random、无 dict/set 迭代顺序依赖。
"""

__all__ = ["RasterError", "fill", "coverage_to_rgba"]


class RasterError(Exception):
    """栅格化入参非法（画布尺寸 / samples / rgb / 覆盖率缓冲区长度不匹配）。"""


# ---- 小工具：全部自带，不 import 任何模块（保持「零依赖 / 零 import」）----


def _isfinite(v):
    """v 有限（非 NaN、非 ±inf）。NaN-NaN 与 inf-inf 都是 nan，故 != 0。"""
    return (v - v) == 0.0


def _iflo(v):
    """向下取整。int() 是向零截断，负值需要再减一。"""
    i = int(v)
    return i if i <= v else i - 1


def _iceil(v):
    """向上取整。"""
    i = int(v)
    return i if i >= v else i + 1


def _pixel_edges(contours, sx, sy, ox, oy):
    """font units 轮廓 -> 像素空间规格化边表。

    每条边是 (ymin, ymax, x_at_ymin, dx_dy, winding_delta)：
      ymin/ymax  半开区间 [ymin, ymax)，顶点在扫描线上不会被两侧重复计入；
      x_at_ymin  在 ymin 处的 x（避免逐子扫描线做除法）；
      dx_dy      dx/dy（斜率的倒数形式，横向解析积分用）；
      winding_delta  +1 = 像素空间里向下（py 增大），-1 = 向上；
                     同号全翻转不影响 nonzero 判定，孔洞（反向轮廓）自然抵消。
    水平边（dy == 0）不产生交点，直接丢弃（顺带避开除零）；
    坐标含 NaN/±inf 的边也丢弃，避免污染 x 排序。
    轮廓按闭合处理：末点连回首点；重复点形成的零长边因 dy == 0 被丢弃。
    """
    edges = []
    for contour in contours:
        if not contour:
            continue
        try:
            n = len(contour)
        except TypeError:
            raise RasterError("contours 必须是 list[list[(x, y)]]：%r" % (contours,))
        if n < 2:
            continue
        for i in range(n):
            j = i + 1
            if j == n:
                j = 0
            try:
                ux0, uy0 = contour[i]
                ux1, uy1 = contour[j]
            except (TypeError, ValueError):
                raise RasterError(
                    "contours 结构非法：每个点必须是 (x, y) 数值对（第 %d 条轮廓）" % i)
            try:
                px0 = ux0 * sx + ox
                py0 = oy - uy0 * sy
                px1 = ux1 * sx + ox
                py1 = oy - uy1 * sy
            except TypeError:
                raise RasterError("坐标变换参数不是数值：sx=%r sy=%r ox=%r oy=%r"
                                  % (sx, sy, ox, oy))
            if not (_isfinite(px0) and _isfinite(py0)
                    and _isfinite(px1) and _isfinite(py1)):
                continue
            dy = py1 - py0
            if dy == 0.0:
                continue  # 水平边：无交点
            slope = (px1 - px0) / dy
            if dy > 0.0:
                edges.append((py0, py1, px0, slope, 1))
            else:
                edges.append((py1, py0, px1, slope, -1))
    return edges


def fill(contours, w, h, sx, sy, ox, oy, samples=4):
    """轮廓 -> 8-bit 覆盖率（长度 w*h，0 = 无墨，255 = 全墨）。"""
    try:
        w = int(w)
        h = int(h)
    except (TypeError, ValueError):
        raise RasterError("画布尺寸必须是整数：w=%r h=%r" % (w, h))
    if w <= 0 or h <= 0:
        raise RasterError("画布尺寸必须为正：w=%r h=%r" % (w, h))
    try:
        samples = int(samples)
    except (TypeError, ValueError):
        raise RasterError("samples 必须是正整数：%r" % (samples,))
    if samples < 1:
        raise RasterError("samples 必须 >= 1：%r" % (samples,))

    n = w * h
    if not contours:
        return bytes(n)  # 空轮廓 = 全 0

    try:
        edges = _pixel_edges(contours, sx, sy, ox, oy)
    except TypeError:
        # 只剩一种可能：contours 本身不可迭代（内部结构问题已单独抛 RasterError）
        raise RasterError("contours 必须是 list[list[(x, y)]]：%r" % (type(contours),))
    if not edges:
        return bytes(n)  # 全水平边 / 退化轮廓

    # 纵向可落墨的行范围：行 r 覆盖 [r, r+1)，与 (gymin, gymax) 相交才可能有墨
    gymin = edges[0][0]
    gymax = edges[0][1]
    for e in edges:
        if e[0] < gymin:
            gymin = e[0]
        if e[1] > gymax:
            gymax = e[1]
    r0 = _iflo(gymin)
    r1 = _iceil(gymax) - 1
    if r0 < 0:
        r0 = 0
    if r1 > h - 1:
        r1 = h - 1
    if r1 < r0:
        return bytes(n)  # 完全落在画布外

    out = bytearray(n)
    inv_samples = 1.0 / samples
    scale = inv_samples * 255.0
    sub_offsets = [(k + 0.5) * inv_samples for k in range(samples)]
    wf = float(w)

    # 活动边表：按 ymin 排序后逐行增删，每行只扫「可能穿过本行 (row, row+1)」的边。
    # 行投影 [row, row+1) 与边区间 [ymin, ymax) 相交 <=> ymin < row+1 且 ymax > row。
    # 边的处理顺序不影响结果（交点最后统一按 x 排序），因此排序只影响耗时。
    edges_y = sorted(edges)
    cursor = 0  # 下一条待加入的边（edges_y 已按 ymin 排序）
    total = len(edges_y)
    active = []

    for row in range(r0, r1 + 1):
        row_end = row + 1.0
        while cursor < total and edges_y[cursor][0] < row_end:
            active.append(edges_y[cursor])
            cursor += 1
        if active:
            active = [e for e in active if e[1] > row]
        if not active:
            continue  # 本行无墨

        cov = [0.0] * w  # 本行每列的「子扫描线覆盖长度」累加器（0..samples）
        for dy_sub in sub_offsets:
            ys = row + dy_sub
            # 求交：半开区间判定天然处理顶点/水平边，且允许自交
            xs = []
            push = xs.append
            for emin, emax, ex, eslope, esign in active:
                if emin <= ys < emax:
                    push((ex + (ys - emin) * eslope, esign))
            if not xs:
                continue
            xs.sort()  # 同 x 的交点顺序不影响结果（其间宽度为 0）
            winding = 0
            prev_x = 0.0
            for x, delta in xs:
                if winding:
                    a = prev_x
                    b = x
                    if a < 0.0:
                        a = 0.0
                    elif a >= wf:
                        a = wf
                    if b > wf:
                        b = wf
                    elif b < 0.0:
                        b = 0.0
                    if b > a:
                        ia = int(a)  # a >= 0，即向下取整
                        ib = int(b)
                        if ib >= w:
                            ib = w - 1
                        if ia == ib:
                            cov[ia] += b - a  # 区间落在单列内
                        else:
                            cov[ia] += (ia + 1) - a  # 左端列的小数部分
                            for c in range(ia + 1, ib):
                                cov[c] += 1.0  # 整列
                            cov[ib] += b - ib  # 右端列的小数部分
                winding += delta
                prev_x = x

        base = row * w
        for c, cval in enumerate(cov):
            v = cval * scale
            if v <= 0.0:
                continue  # out 里已经是 0
            if v > 255.0:
                v = 255.0
            out[base + c] = int(v + 0.5)

    return bytes(out)


def coverage_to_rgba(cov, w, h, rgb=(255,255,255)):
    """8-bit 覆盖率 -> w*h*4 的 RGBA（透明背景：alpha = 覆盖率，RGB 恒定）。"""
    try:
        w = int(w)
        h = int(h)
    except (TypeError, ValueError):
        raise RasterError("画布尺寸必须是整数：w=%r h=%r" % (w, h))
    if w <= 0 or h <= 0:
        raise RasterError("画布尺寸必须为正：w=%r h=%r" % (w, h))
    n = w * h

    try:
        alpha = bytes(cov)
    except (TypeError, ValueError):
        raise RasterError("覆盖率必须是 0..255 的字节序列（bytes/bytearray/可迭代 int）")
    if len(alpha) != n:
        raise RasterError("覆盖率长度 %d != w*h = %d" % (len(alpha), n))

    try:
        r, g, b = rgb
    except (TypeError, ValueError):
        raise RasterError("rgb 必须是 (r,g,b) 三元组：%r" % (rgb,))
    channels = []
    for name, value in (("r", r), ("g", g), ("b", b)):
        try:
            value = int(value)
        except (TypeError, ValueError):
            raise RasterError("rgb 分量 %s 不是整数：%r" % (name, value))
        if value < 0 or value > 255:
            raise RasterError("rgb 分量 %s 超出 0..255：%r" % (name, value))
        channels.append(value)
    r, g, b = channels

    out = bytearray(n * 4)
    out[0::4] = bytes((r,)) * n
    out[1::4] = bytes((g,)) * n
    out[2::4] = bytes((b,)) * n
    out[3::4] = alpha
    return bytes(out)
