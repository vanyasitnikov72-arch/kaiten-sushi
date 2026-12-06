from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "public" / "assets" / "raw" / "guide_icons_sheet.jpeg"
OUT_DIR = ROOT / "public" / "assets" / "sprites"


def is_checkerboard_bg(r: int, g: int, b: int) -> bool:
    mx = max(r, g, b)
    mn = min(r, g, b)
    return mx >= 170 and (mx - mn) <= 28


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

    # Defringe 1px edge touching transparent pixels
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
            if neighbors_transparent > 0 and max(r, g, b) > 145 and (max(r, g, b) - min(r, g, b)) < 35:
                to_soften.append((x, y, r, g, b))
    for x, y, r, g, b in to_soften:
        px[x, y] = (int(r * 0.45), int(g * 0.35), int(b * 0.28), 85)

    return rgba


def save_icon(sheet: Image.Image, box: tuple[int, int, int, int], out_name: str) -> None:
    crop = sheet.crop(box)
    cleaned = flood_fill_remove_bg(crop)
    cpx = cleaned.load()
    cw, ch = cleaned.size
    for y in range(ch):
        for x in range(cw):
            if cpx[x, y][3] < 95:
                cpx[x, y] = (0, 0, 0, 0)
    bbox = cleaned.getbbox()
    if bbox:
        cleaned = cleaned.crop(bbox)
    bw, bh = cleaned.size
    scale = 128 / max(bw, bh)
    resized = cleaned.resize((round(bw * scale), round(bh * scale)), Image.Resampling.LANCZOS)
    resized.save(OUT_DIR / out_name)
    print(f"Saved {out_name} ({resized.size[0]}x{resized.size[1]})")


def main() -> None:
    sheet = Image.open(SRC)
    w, h = sheet.size
    save_icon(sheet, (0, 0, w // 2, h), "ui_icon_bridge.png")
    save_icon(sheet, (w // 2, 0, w, h), "ui_icon_cloche.png")


if __name__ == "__main__":
    main()
