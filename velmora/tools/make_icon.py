"""Генерирует оригинальную иконку приложения: светящийся кристалл-осколок над холмами."""
import math
import sys
from PIL import Image, ImageDraw, ImageFilter

def make(size, path):
    S = size * 4
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # фон — скруглённый квадрат с вертикальным градиентом
    bg = Image.new("RGBA", (S, S))
    bd = ImageDraw.Draw(bg)
    for y in range(S):
        t = y / S
        r = int(20 + 30 * t); g = int(18 + 60 * t); b = int(60 + 40 * t)
        bd.line([(0, y), (S, y)], fill=(r, g, b, 255))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=S // 5, fill=255)
    img.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(img)
    # холмы
    d.polygon([(0, S * 0.78), (S * 0.3, S * 0.62), (S * 0.55, S * 0.74), (S * 0.8, S * 0.6), (S, S * 0.72), (S, S), (0, S)],
              fill=(30, 70, 50, 255))
    # свечение
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = S * 0.5, S * 0.44
    gd.ellipse([cx - S * 0.28, cy - S * 0.28, cx + S * 0.28, cy + S * 0.28], fill=(90, 230, 255, 140))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.07))
    img = Image.alpha_composite(img, glow)
    d = ImageDraw.Draw(img)
    # кристалл
    top = (cx, S * 0.12); bot = (cx, S * 0.80)
    l = (cx - S * 0.17, S * 0.40); r = (cx + S * 0.17, S * 0.40)
    d.polygon([top, r, bot, l], fill=(110, 235, 255, 255))
    d.polygon([top, (cx, S * 0.40), bot, l], fill=(60, 170, 230, 255))
    d.polygon([top, r, (cx, S * 0.40)], fill=(200, 250, 255, 255))
    d.line([top, (cx, S * 0.4), bot], fill=(230, 255, 255, 255), width=max(2, S // 120))
    img = Image.composite(img, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask)
    img = img.resize((size, size), Image.LANCZOS)
    img.save(path)

if __name__ == "__main__":
    out = sys.argv[1]
    make(int(sys.argv[2]) if len(sys.argv) > 2 else 192, out)
