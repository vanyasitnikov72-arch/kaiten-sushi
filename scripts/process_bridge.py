from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "public" / "assets" / "raw" / "bridge_sheet.jpeg"
OUT_DIR = ROOT / "public" / "assets" / "sprites"


def is_checkerboard_bg(r: int, g: int, b: int) -> bool:
    mx = max(r, g, b)
    mn = min(r, g, b)
    return mx >= 175 and (mx - mn) <= 28


def flood_fill_remove_bg(img: Image.Image) -> Image.Image:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    visited = [[False] * w for _ in range(h)]
    q = deque()

    for x in range(w):
        q.append((x, 0))
        q.append((x, h - 1))
    for y in range(h):
        q.append((0, y))
        q.append((w - 1, y))

    while q:
        x, y = q.popleft()
        if x < 0 or x >= w or y < 0 or y >= h or visited[y][x]:
            continue
        r, g, b, _ = px[x, y]
        if is_checkerboard_bg(r, g, b):
            visited[y][x] = True
            px[x, y] = (r, g, b, 0)
            q.append((x + 1, y))
            q.append((x - 1, y))
            q.append((x, y + 1))
            q.append((x, y - 1))

    # Soft defringe on 1px border touching transparent pixels
    to_soften = []
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            neighbors_transparent = sum(
                1
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                if px[x + dx, y + dy][3] == 0
            )
            if neighbors_transparent > 0 and max(r, g, b) > 150 and (max(r, g, b) - min(r, g, b)) < 35:
                to_soften.append((x, y, r, g, b))
    for x, y, r, g, b in to_soften:
        px[x, y] = (int(r * 0.4), int(g * 0.3), int(b * 0.25), 90)

    return rgba


def extract_shadow(img: Image.Image) -> Image.Image:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    for y in range(h):
        for x in range(w):
            r, g, b, _ = px[x, y]
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            sat = max(r, g, b) - min(r, g, b)
            if lum >= 145 and sat <= 30:
                px[x, y] = (0, 0, 0, 0)
            else:
                alpha = int(max(0, min(185, (155 - lum) * 1.55)))
                px[x, y] = (24, 12, 6, alpha)
    return rgba


def main() -> None:
    sheet = Image.open(SRC)
    w, h = sheet.size
    top_half = sheet.crop((0, 0, w, h // 2))
    bot_half = sheet.crop((0, h // 2, w, h))

    # 1. Straight bridge
    bridge_rgba = flood_fill_remove_bg(top_half)
    bbox = bridge_rgba.getbbox()
    if bbox:
        bridge_rgba = bridge_rgba.crop(bbox)

    # Scale so bridge height (across deck) is ~104px (slightly wider than 84px conveyor belt)
    bw, bh = bridge_rgba.size
    target_h = 104
    target_w = round(bw * (target_h / bh))
    bridge_resized = bridge_rgba.resize((target_w, target_h), Image.Resampling.LANCZOS)
    bridge_resized.save(OUT_DIR / "bridge_top.png")

    # 2. Bridge shadow (clean alpha; GameScene applies alpha: 0.45)
    shadow_rgba = extract_shadow(bot_half)
    sbbox = shadow_rgba.getbbox()
    if sbbox:
        shadow_rgba = shadow_rgba.crop(sbbox)
    sw, sh = shadow_rgba.size
    shadow_w = target_w + 12
    shadow_h = round(sh * (shadow_w / sw))
    shadow_resized = shadow_rgba.resize((shadow_w, shadow_h), Image.Resampling.LANCZOS)
    shadow_resized.save(OUT_DIR / "bridge_shadow.png")

    print(f"Saved bridge_top.png ({target_w}x{target_h}) and bridge_shadow.png ({shadow_w}x{shadow_h})")


if __name__ == "__main__":
    main()
