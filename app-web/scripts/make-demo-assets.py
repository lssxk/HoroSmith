#!/usr/bin/env python3
"""生成 HoroSmith 内置示例工程的素材（全部由本脚本程序化生成，不使用任何第三方素材）。

输出：app-web/public/demo/resources/*.png
依赖：Pillow（仅开发期；运行期 App 只读 PNG，不需要 Python）
"""
from PIL import Image, ImageDraw
import math, os, json

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "demo", "resources")
os.makedirs(OUT, exist_ok=True)
S = 464

def bg():
    img = Image.new("RGBA", (S, S))
    px = img.load()
    for y in range(S):
        for x in range(S):
            d = math.hypot(x - S / 2, y - S / 2)
            t = d / (S / 2)
            r = int(12 + 18 * (1 - t))
            g = int(22 + 40 * (1 - t))
            b = int(38 + 70 * (1 - t))
            px[x, y] = (r, g, b, 255)
    d = ImageDraw.Draw(img)
    # 外环 + 内环
    d.ellipse([18, 18, S - 18, S - 18], outline=(90, 140, 255, 255), width=3)
    d.ellipse([64, 64, S - 64, S - 64], outline=(35, 60, 110, 255), width=2)
    d.ellipse([126, 126, S - 126, S - 126], fill=(8, 12, 20, 255), outline=(24, 34, 52, 255), width=2)
    # 12 个刻度
    for i in range(12):
        a = math.radians(i * 30)
        x1 = S / 2 + math.sin(a) * 200
        y1 = S / 2 - math.cos(a) * 200
        x2 = S / 2 + math.sin(a) * 218
        y2 = S / 2 - math.cos(a) * 218
        color = (235, 240, 255, 255) if i % 3 == 0 else (120, 140, 170, 255)
        d.line([x1, y1, x2, y2], fill=color, width=4 if i % 3 == 0 else 2)
    # 暖色弧（示例：电量占位）
    d.arc([40, 40, S - 40, S - 40], start=120, end=300, fill=(255, 184, 107, 255), width=7)
    # 底部数据条占位
    d.rounded_rectangle([110, 372, 354, 398], radius=13, fill=(20, 30, 46, 255), outline=(45, 60, 80, 255), width=1)
    d.rounded_rectangle([116, 378, 248, 392], radius=7, fill=(91, 140, 255, 255))
    img.save(os.path.join(OUT, "bg.png"))

def preview(name, accent):
    img = Image.new("RGBA", (S, S), (10, 14, 22, 255))
    d = ImageDraw.Draw(img)
    d.ellipse([26, 26, S - 26, S - 26], outline=accent, width=4)
    d.ellipse([150, 150, S - 150, S - 150], fill=(16, 22, 34, 255), outline=(40, 50, 68, 255), width=2)
    # 用块状“数字”示意时间，避免依赖字体
    for i, (x, w) in enumerate([(158, 30), (196, 30), (258, 30), (296, 30)]):
        d.rounded_rectangle([x, 196, x + w, 268], radius=8, fill=(235, 240, 255, 255))
    d.rounded_rectangle([226, 214, 236, 250], radius=5, fill=accent)
    d.rounded_rectangle([120, 340, 344, 352], radius=6, fill=(35, 45, 60, 255))
    d.rounded_rectangle([120, 340, 232, 352], radius=6, fill=accent)
    img.save(os.path.join(OUT, name))

def seven_seg_digit(value):
    img = Image.new("RGBA", (24, 40), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    on = (235, 240, 255, 255)
    off = (255, 255, 255, 28)
    segs = {
        "a": [(5, 2), (19, 2), (19, 8), (5, 8)],
        "b": [(19, 4), (22, 4), (22, 19), (19, 19)],
        "c": [(19, 22), (22, 22), (22, 36), (19, 36)],
        "d": [(5, 34), (19, 34), (19, 38), (5, 38)],
        "e": [(2, 22), (5, 22), (5, 36), (2, 36)],
        "f": [(2, 4), (5, 4), (5, 19), (2, 19)],
        "g": [(4, 19), (20, 19), (20, 23), (4, 23)],
    }
    sets = {
        "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
        "5": "afgcd", "6": "afgecd", "7": "abc", "8": "abcdefg", "9": "afgbcd",
        "-": "g", ".": "",
    }
    lit = sets[value]
    for key, poly in segs.items():
        d.polygon(poly, fill=on if key in lit else off)
    if value == ".":
        d.rectangle([16, 32, 22, 38], fill=on)
    return img

def digits():
    frames = [seven_seg_digit(str(i)) for i in range(10)] + [seven_seg_digit("-"), seven_seg_digit(".")]
    for i, frame in enumerate(frames):
        frame.save(os.path.join(OUT, f"digit_{i:02d}.png"))

def pointer():
    img = Image.new("RGBA", (10, 160), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([2, 12, 8, 156], radius=3, fill=(240, 244, 255, 235))
    d.ellipse([1, 1, 9, 11], fill=(255, 107, 122, 255))
    img.save(os.path.join(OUT, "pointer.png"))

def arc_icon():
    img = Image.new("RGBA", (72, 72), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([4, 4, 68, 68], outline=(255, 255, 255, 70), width=6)
    d.arc([4, 4, 68, 68], start=135, end=315, fill=(91, 140, 255, 255), width=6)
    img.save(os.path.join(OUT, "arc.png"))

def line_icon():
    img = Image.new("RGBA", (72, 72), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([8, 30, 64, 42], radius=6, fill=(91, 140, 255, 255))
    d.rounded_rectangle([8, 30, 30, 42], radius=6, fill=(255, 184, 107, 255))
    img.save(os.path.join(OUT, "line.png"))

def index():
    names = ["bg.png", "preview-1.png", "preview-2.png", "pointer.png", "arc.png", "line.png"]
    names += [f"digit_{i:02d}.png" for i in range(12)]
    with open(os.path.join(os.path.dirname(OUT), "index.json"), "w", encoding="utf-8") as f:
        json.dump(names, f, ensure_ascii=False, indent=2)
        f.write("\n")

if __name__ == "__main__":
    bg()
    preview("preview-1.png", (91, 140, 255, 255))
    preview("preview-2.png", (255, 184, 107, 255))
    digits()
    pointer()
    arc_icon()
    line_icon()
    index()
    print("demo assets written to", os.path.abspath(OUT))
