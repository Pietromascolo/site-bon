"""Gera a pasta assets/ a partir das referências em images/.

Uso:  python3 tools/build_assets.py
Requer Pillow. Recorta fundos, corta bordas vazias e reduz tamanhos
para o jogo carregar rápido (a tela interna é 640x360).
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "images"
OUT = ROOT / "assets"
OUT.mkdir(exist_ok=True)


def load(name):
    return Image.open(SRC / name).convert("RGBA")


def key_white(im, thresh=38):
    """Remove fundo branco por flood fill a partir das bordas."""
    rgb = im.convert("RGB")
    w, h = rgb.size
    marker = (255, 0, 255)
    seeds = [(x, 0) for x in range(0, w, 8)] + [(x, h - 1) for x in range(0, w, 8)] + \
            [(0, y) for y in range(0, h, 8)] + [(w - 1, y) for y in range(0, h, 8)]
    for s in seeds:
        if rgb.getpixel(s) != marker and min(rgb.getpixel(s)) > 255 - thresh:
            ImageDraw.floodfill(rgb, s, marker, thresh=thresh)
    px, apx = rgb.load(), im.load()
    for y in range(h):
        for x in range(w):
            if px[x, y] == marker:
                apx[x, y] = (0, 0, 0, 0)
    return im


def trim(im):
    bb = im.getchannel("A").getbbox()
    return im.crop(bb) if bb else im


def fit(im, max_h=None, max_w=None):
    w, h = im.size
    k = 1.0
    if max_h and h > max_h: k = min(k, max_h / h)
    if max_w and w > max_w: k = min(k, max_w / w)
    if k < 1:
        im = im.resize((max(1, int(w * k)), max(1, int(h * k))), Image.LANCZOS)
    return im


def save(im, name):
    im.save(OUT / name, optimize=True)
    print(f"{name:18s} {im.size}")


def face(im, box, size=360):
    """Recorte proporcional (x0,y0,x1,y1 em fração) para closes de jumpscare."""
    w, h = im.size
    c = im.crop((int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h)))
    return fit(c, max_h=size, max_w=size)


# --- personagens (corpo inteiro) ------------------------------------------
bon = trim(load("bon.webp"))
suzie = trim(load("suzie.webp"))
sha = trim(key_white(load("sha.jpg")))
charles = trim(load("charles.png"))
gbon = trim(load("gbon man.webp"))
shadow = trim(load("shadow.webp"))
billy = trim(load("billy.png"))
rocket = trim(load("rocket.webp"))

for im, n in [(bon, "bon"), (suzie, "suzie"), (sha, "sha"), (charles, "charles"),
              (gbon, "gbon"), (billy, "billy"), (rocket, "rocket")]:
    save(fit(im, max_h=520), f"{n}.png")
save(fit(shadow, max_w=520), "shadow.png")

# --- closes (cabeças) -------------------------------------------------------
save(face(bon, (0.18, 0.0, 0.82, 0.17)), "face_bon.png")
save(face(suzie, (0.2, 0.0, 0.8, 0.28)), "face_suzie.png")
save(face(charles, (0.28, 0.0, 0.72, 0.2)), "face_charles.png")
save(face(gbon, (0.3, 0.0, 0.66, 0.1)), "face_gbon.png")

# --- cenários e texturas ----------------------------------------------------
save(fit(trim(load("the stage.png")), max_w=760), "stage.png")
save(load("wall.png"), "wall.png")
save(fit(load("A hallway in Bon's Burgers with four doors visible..png"), max_w=760), "hall.png")
save(fit(load("The front lobby of Bon's Burgers. .webp"), max_w=760), "lobby_color.png")
save(fit(load("A view from what is assumed to be a security camera of the lobby in Bon's Burgers..png"), max_w=760), "lobby.png")
save(fit(load("Bons outisede.png"), max_w=640), "outside.png")
save(fit(load("bons draw.webp"), max_h=300), "poster_logo.png")
save(fit(load("desenhos na parede.jpg"), max_h=300), "drawing_scream.png")
save(fit(load("Image_2024-08-04_113217300.png"), max_w=640), "doorway_ref.png")

# --- fotos de jumpscare -----------------------------------------------------
save(load("referencia de jumpscare.jpeg"), "js_bon.png")
save(fit(load("sha blod.jpeg"), max_w=640), "js_sha.png")
