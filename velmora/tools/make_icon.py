"""Иконка «Вельморы»: светящийся кристалл-осколок с двумя малыми гранями на ночном фоне.

Рисунок свой, процедурный (PIL), без внешних файлов. Рисуем с 4-кратным запасом и уменьшаем,
поэтому края ровные и на 48 px. Силуэт крупный и контрастный, мелких деталей нет.

Использование:
  python3 make_icon.py --res DIR          все размеры в DIR/mipmap-*dpi/ (так вызывает build_apk.sh):
                                          ic_launcher.png      классическая иконка 48 dp (Android 5–7);
                                          ic_launcher_bg.png   фон адаптивной иконки 108 dp (Android 8+);
                                          ic_launcher_fg.png   кристалл адаптивной иконки 108 dp;
                                          ic_launcher_mono.png одноцветный слой для тематических иконок (13+)
  python3 make_icon.py OUT.png [SIZE]     одна классическая иконка (по умолчанию 192 px)
  python3 make_icon.py --preview OUT.png  лист для просмотра: размеры 48–192 и адаптивные маски
"""
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFilter

SS = 4  # суперсэмплинг

# плотности: имя → множитель к dp
DENSITIES = [("mdpi", 1.0), ("hdpi", 1.5), ("xhdpi", 2.0), ("xxhdpi", 3.0), ("xxxhdpi", 4.0)]

# грани кристалла: верхняя левая, левая, нижняя левая, верхняя правая, правая, нижняя правая
MAIN_FACETS = [(236, 254, 255), (128, 226, 246), (66, 150, 222), (164, 238, 252), (40, 118, 204), (52, 58, 156)]
SIDE_FACETS = [(190, 236, 255), (96, 184, 238), (60, 112, 204), (130, 200, 245), (44, 86, 178), (48, 44, 128)]
MONO_ALPHA = [255, 255, 200, 235, 150, 120]


def _shard(cx, cy, h, w, ang, u):
    """Точки осколка: вершина, плечи, низ, ребро. Центр (cx, cy), высота h, ширина w, наклон ang (рад)."""
    pts = {
        "T": (0.06 * w, -0.5 * h),
        "UL": (-0.5 * w, -0.5 * h + 0.30 * h),
        "LL": (-0.40 * w, 0.5 * h - 0.22 * h),
        "B": (0.0, 0.5 * h),
        "LR": (0.44 * w, 0.5 * h - 0.24 * h),
        "UR": (0.5 * w, -0.5 * h + 0.28 * h),
        "M1": (-0.04 * w, -0.5 * h + 0.33 * h),
        "M2": (-0.03 * w, 0.5 * h - 0.20 * h),
    }
    ca, sa = math.cos(ang), math.sin(ang)
    out = {}
    for k, (x, y) in pts.items():
        out[k] = ((cx + x * ca - y * sa) * u, (cy + x * sa + y * ca) * u)
    return out


def _facets(p):
    return [
        [p["T"], p["UL"], p["M1"]],
        [p["UL"], p["LL"], p["M2"], p["M1"]],
        [p["LL"], p["B"], p["M2"]],
        [p["T"], p["M1"], p["UR"]],
        [p["M1"], p["M2"], p["LR"], p["UR"]],
        [p["M2"], p["B"], p["LR"]],
    ]


def _outline(p):
    return [p["T"], p["UR"], p["LR"], p["B"], p["LL"], p["UL"]]


def _star(d, cx, cy, r, fill):
    pts = []
    for i in range(8):
        a = i * math.pi / 4 - math.pi / 2
        rr = r if i % 2 == 0 else r * 0.22
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    d.polygon(pts, fill=fill)


def _shards(ox, oy, k):
    """Три осколка в единицах холста: (точки, палитра). Главный — по центру, малые — по бокам за ним."""
    return [
        (_shard(ox - 0.27 * k, oy + 0.17 * k, 0.40 * k, 0.15 * k, -0.42, 1), SIDE_FACETS),
        (_shard(ox + 0.27 * k, oy + 0.21 * k, 0.32 * k, 0.13 * k, 0.46, 1), SIDE_FACETS),
        (_shard(ox, oy, 1.0 * k, 0.38 * k, 0.0, 1), MAIN_FACETS),
    ]


def _scale(p, S):
    return {key: (x * S, y * S) for key, (x, y) in p.items()}


def emblem(S, ox=0.5, oy=0.5, k=0.62, glow=True, mono=False):
    """Кристалл с подсветкой на прозрачном холсте S×S. k — высота главного осколка в долях холста."""
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shards = [(_scale(p, S), pal) for p, pal in _shards(ox, oy, k)]
    if glow and not mono:
        g = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        gd = ImageDraw.Draw(g)
        r = 0.42 * k * S
        cx, cy = ox * S, (oy + 0.02 * k) * S
        gd.ellipse([cx - r, cy - r * 1.15, cx + r, cy + r * 1.15], fill=(70, 210, 255, 150))
        g = g.filter(ImageFilter.GaussianBlur(0.13 * k * S))
        img = Image.alpha_composite(img, g)
    d = ImageDraw.Draw(img)
    edge = max(1, int(0.006 * S))
    for p, pal in shards:
        # тёмная обводка отделяет малые осколки от главного и от фона
        if not mono:
            d.polygon(_outline(p), fill=(14, 20, 52, 255))
            d.line(_outline(p) + [_outline(p)[0]], fill=(14, 20, 52, 255), width=edge * 3, joint="curve")
        for i, f in enumerate(_facets(p)):
            if mono:
                d.polygon(f, fill=(255, 255, 255, MONO_ALPHA[i]))
            else:
                d.polygon(f, fill=pal[i] + (255,))
        if not mono:
            # светлое ребро и кромка вершины
            d.line([p["T"], p["M1"], p["M2"], p["B"]], fill=(240, 255, 255, 255), width=edge)
            d.line([p["UL"], p["T"], p["UR"]], fill=(250, 255, 255, 255), width=edge)
    # блик-звезда у вершины главного осколка
    main = shards[-1][0]
    tx, ty = main["T"]
    sx, sy, sr = tx + 0.16 * k * S, ty + 0.10 * k * S, 0.13 * k * S
    if mono:
        _star(d, sx, sy, sr, (255, 255, 255, 255))
    else:
        sg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sg)
        sd.ellipse([sx - sr * 0.5, sy - sr * 0.5, sx + sr * 0.5, sy + sr * 0.5], fill=(200, 250, 255, 200))
        sg = sg.filter(ImageFilter.GaussianBlur(sr * 0.35))
        img = Image.alpha_composite(img, sg)
        _star(ImageDraw.Draw(img), sx, sy, sr, (255, 255, 255, 255))
    return img


def background(S):
    """Ночной фон: вертикальный градиент индиго → морская волна, мягкий свет в центре."""
    bg = Image.new("RGBA", (S, S))
    bd = ImageDraw.Draw(bg)
    top, bot = (24, 18, 64), (10, 58, 78)
    for y in range(S):
        t = y / (S - 1)
        bd.line([(0, y), (S, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bot)) + (255,))
    light = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(light).ellipse([S * 0.18, S * 0.16, S * 0.82, S * 0.84], fill=(60, 120, 200, 90))
    light = light.filter(ImageFilter.GaussianBlur(S * 0.12))
    return Image.alpha_composite(bg, light)


def _down(img, size):
    return img.resize((size, size), Image.LANCZOS)


def legacy_icon(size):
    """Классическая иконка: скруглённый квадрат с фоном и кристаллом."""
    S = size * SS
    pad = int(S * 0.04)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, S - 1 - pad, S - 1 - pad], radius=int(S * 0.2), fill=255)
    art = Image.alpha_composite(background(S), emblem(S, 0.5, 0.49, 0.70))
    img.paste(art, (0, 0), mask)
    # тонкая светлая кайма, чтобы иконка не терялась на тёмных обоях
    ImageDraw.Draw(img).rounded_rectangle([pad, pad, S - 1 - pad, S - 1 - pad], radius=int(S * 0.2),
                                          outline=(120, 200, 240, 150), width=max(1, int(S * 0.012)))
    return _down(img, size)


def adaptive_layers(size):
    """Слои адаптивной иконки 108 dp: фон, кристалл (в безопасной зоне 66 dp), одноцветный слой."""
    S = size * SS
    bg = _down(background(S), size)
    fg = _down(emblem(S, 0.5, 0.49, 0.47), size)
    mono = _down(emblem(S, 0.5, 0.49, 0.47, glow=False, mono=True), size)
    return bg, fg, mono


def write_res(res_dir):
    for name, mul in DENSITIES:
        d = os.path.join(res_dir, "mipmap-" + name)
        os.makedirs(d, exist_ok=True)
        legacy_icon(int(round(48 * mul))).save(os.path.join(d, "ic_launcher.png"), optimize=True)
        bg, fg, mono = adaptive_layers(int(round(108 * mul)))
        bg.convert("RGB").save(os.path.join(d, "ic_launcher_bg.png"), optimize=True)
        fg.save(os.path.join(d, "ic_launcher_fg.png"), optimize=True)
        mono.save(os.path.join(d, "ic_launcher_mono.png"), optimize=True)


def preview(path):
    """Лист для глаз: классическая иконка 48/72/96/192 и адаптивная в круге и в квадрате со скруглением."""
    W, H = 760, 260
    sheet = Image.new("RGBA", (W, H), (236, 236, 236, 255))
    x = 10
    for s in (48, 72, 96, 192):
        sheet.alpha_composite(legacy_icon(s), (x, H - 10 - s))
        x += s + 14
    bg, fg, _ = adaptive_layers(216)
    full = Image.alpha_composite(bg.convert("RGBA"), fg)
    for shape in ("circle", "squircle"):
        m = Image.new("L", (216, 216), 0)
        md = ImageDraw.Draw(m)
        inset = 216 * (108 - 72) / 108 / 2  # видимая область 72 dp из 108
        box = [inset, inset, 216 - inset, 216 - inset]
        if shape == "circle":
            md.ellipse(box, fill=255)
        else:
            md.rounded_rectangle(box, radius=40, fill=255)
        cut = Image.new("RGBA", (216, 216), (0, 0, 0, 0))
        cut.paste(full, (0, 0), m)
        sheet.alpha_composite(cut, (x - 20, H - 10 - 216 + 18))
        x += 150
    sheet.convert("RGB").save(path)


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) == 2 and a[0] == "--res":
        write_res(a[1])
    elif len(a) == 2 and a[0] == "--preview":
        preview(a[1])
    elif len(a) in (1, 2) and not a[0].startswith("--"):
        legacy_icon(int(a[1]) if len(a) == 2 else 192).save(a[0])
    else:
        sys.stderr.write(__doc__)
        sys.exit(2)
