from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "public" / "assets" / "raw" / "decor_extra_sheet.jpeg"
OUT_DIR = ROOT / "public" / "assets" / "sprites"

CELL_NAMES = [
    ["decor_bonsai.png", "decor_teapot.png", "decor_fan.png"],
    ["decor_oshibori.png", "decor_lantern.png", "decor_sakura_cup.png"],
]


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


def main() -> None:
    sheet = Image.open(SRC)
    w, h = sheet.size
    cw = w // 3
    ch = h // 2

    for row in range(2):
        for col in range(3):
            x0 = col * cw
            y0 = row * ch
            x1 = w if col == 2 else (col + 1) * cw
            y1 = h if row == 1 else (row + 1) * ch
            cell = sheet.crop((x0, y0, x1, y1))
            cleaned = flood_fill_remove_bg(cell)
            bbox = cleaned.getbbox()
            if bbox:
                cleaned = cleaned.crop(bbox)
            # Normalize max dimension to 220px for crisp high-DPI table props
            bw, bh = cleaned.size
            scale = 220 / max(bw, bh)
            resized = cleaned.resize((round(bw * scale), round(bh * scale)), Image.Resampling.LANCZOS)
            out_path = OUT_DIR / CELL_NAMES[row][col]
            resized.save(out_path)
            print(f"Saved {CELL_NAMES[row][col]} ({resized.size[0]}x{resized.size[1]})")


if __name__ == "__main__":
    main()
