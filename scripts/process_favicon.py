from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "public" / "assets" / "raw" / "favicon_raw.jpeg"
PUBLIC_DIR = ROOT / "public"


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

    return rgba


def main() -> None:
    raw = Image.open(SRC)
    cleaned = flood_fill_remove_bg(raw)
    cpx = cleaned.load()
    cw, ch = cleaned.size
    for y in range(ch):
        for x in range(cw):
            if cpx[x, y][3] < 95:
                cpx[x, y] = (0, 0, 0, 0)

    bbox = cleaned.getbbox()
    if bbox:
        cleaned = cleaned.crop(bbox)

    # Apply smooth anti-aliased circular mask at high resolution
    size = min(cleaned.size)
    square = cleaned.resize((size, size), Image.Resampling.LANCZOS)
    mask = Image.new("L", (size * 2, size * 2), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((2, 2, size * 2 - 3, size * 2 - 3), fill=255)
    mask = mask.resize((size, size), Image.Resampling.LANCZOS)

    # Combine existing alpha with circular mask
    r, g, b, a = square.split()
    a_px = a.load()
    m_px = mask.load()
    for y in range(size):
        for x in range(size):
            a_px[x, y] = min(a_px[x, y], m_px[x, y])
    circular = Image.merge("RGBA", (r, g, b, a))

    for out_name, dim in (
        ("favicon-32x32.png", 32),
        ("favicon.png", 64),
        ("apple-touch-icon.png", 180),
    ):
        icon = circular.resize((dim, dim), Image.Resampling.LANCZOS)
        icon.save(PUBLIC_DIR / out_name)
        print(f"Saved {out_name} ({dim}x{dim})")


if __name__ == "__main__":
    main()
