# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 vela-watchface contributors
"""vfc —— vela 表盘包（resource.bin）解析 / 打包引擎。

本包只实现「格式」这一层：不认识具体机型，机型差异全部来自 profiles/devices.json。

模块地图：
    rle         RLEv20 编解码（其他族的 RLEv10/v11 见同文件占位）
    image       图像块读写（单图 / 图集），编解码对偶
    container   文件头 / 面块（160B）/ 段表 / 记录（只读解析）
    writer      容器打包：PackageModel 重排 + 回填 offset/size（M1）
    quant       索引色量化：4D（RGBA）中位切分 + FS 抖动（M1）
    png         最小 PNG 读写（8 位、非隔行、color type 2/6、filter 0..4）（M1）
    project     project.json 工程模型（v1 / v2）（M1+M5）
    semantic    载荷字段语义：Layout / DataItem* / Widget / ImageArray（M5）
    builder     工程 -> 容器（images / arrays / edits / add）（M1+M5）
    profile     设备参数表 + 字体角色读取（M6：font_role 缺字段不抛异常）
    ttf         零依赖 sfnt（TrueType）解析：cmap/loca/glyf -> 轮廓（M6）
    raster      闭合轮廓 -> 8-bit 覆盖率（非零环绕 + 灰度抗锯齿）（M6）
    atlas       TTF -> 位图图集管线：帧几何 + PNG + ImageArray 块（M6）
    cli         命令行入口（python -m vfc）
"""

__version__ = "0.3.0"
