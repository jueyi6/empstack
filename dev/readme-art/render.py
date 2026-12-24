# Redraws the README's pictures of the sidebar from its code. Run it after the sidebar changes:
#   python dev/readme-art/render.py
# Writes assets/sidebar-<lang>-<theme>.gif and assets/social-preview.png.
# Needs `claude` on PATH, network for the fonts, and Python with playwright (chromium) and Pillow.
import html
import io
import json
import subprocess
import tempfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parent.parent / "assets"
WIDTH, BODY_HEIGHT = 540, 538
# The sidebar names its colors; these are GitHub's own values for the two themes.
THEMES = {
    "dark": dict(page="#0d1117", card="#151b23", head="#1c2129", line="#3d444d", text="#f0f6fc", dim="#9198a1", success="#3fb950", warning="#e3b341", error="#f85149", suggestion="#58a6ff", subtle="#30363d", inactive="#9198a1", claude="#d97757"),
    "light": dict(page="#ffffff", card="#ffffff", head="#f6f8fa", line="#d1d9e0", text="#1f2328", dim="#59636e", success="#1a7f37", warning="#9a6700", error="#cf222e", suggestion="#0969da", subtle="#d8dee4", inactive="#59636e", claude="#c15f3c"),
}
FONTS = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Noto+Sans+KR:wght@400;600;700&display=block"
CSS = f"""
*{{box-sizing:border-box}}
body{{margin:0;background:var(--page);color:var(--text);font:400 15px/22px Inter,'Noto Sans KR',sans-serif}}
#shot{{width:{WIDTH}px;padding-bottom:1px}}
#caption{{font-weight:600;font-size:20px;line-height:28px;text-align:center;padding:2px 0 10px}}
#dots{{display:flex;gap:6px;justify-content:center;padding-bottom:16px}}
#dots i{{width:24px;height:4px;border-radius:2px;background:var(--subtle)}}
#dots i.on{{background:var(--warning)}}
.card{{border:1px solid var(--line);border-radius:10px;background:var(--card);overflow:hidden}}
.head{{background:var(--head);border-bottom:1px solid var(--line);padding:8px 18px;font-weight:600;font-size:14px;line-height:20px}}
.body{{padding:14px 18px;height:{BODY_HEIGHT}px}}
.body span{{white-space:pre-wrap}}
.body>div>span{{display:block}}
"""


def draw(node):
    if node is None or isinstance(node, bool):
        return ""
    if isinstance(node, (str, int, float)):
        return html.escape(str(node))
    props = node.get("props") or {}
    if props.get("display") == "none":  # a tip that shows only under the pointer
        return ""
    inner = "".join(map(draw, node.get("children") or []))
    css = []
    if node["type"] != "Box":
        if props.get("bold"):
            css.append("font-weight:700")
        if props.get("strikethrough"):
            css.append("text-decoration:line-through")
        color = props.get("color") or ("dim" if props.get("dimColor") else None)
        if color:
            css.append(f"color:var(--{color})")
        return f'<span style="{";".join(css)}">{inner or html.escape(props.get("label", ""))}</span>'
    css.append(f"display:flex;flex-direction:{props.get('flexDirection', 'row')}")
    for name, rule in (("flexWrap", "flex-wrap:{}"), ("justifyContent", "justify-content:{}"), ("paddingLeft", "padding-left:{}ch"), ("gap", "gap:{}ch"), ("columnGap", "column-gap:{}ch")):
        if name in props:
            css.append(rule.format(props[name]))
    for name, rule in (("marginTop", "margin-top"), ("marginBottom", "margin-bottom")):
        if props.get(name):
            css.append(f"{rule}:10px")
    if "width" in props:
        width = props["width"]
        css.append(f"width:{width if isinstance(width, str) else f'{width}ch'}")
    if props.get("backgroundColor"):
        css.append(f"background:var(--{props['backgroundColor']});height:6px;border-radius:3px")
        if inner:
            css.append("margin:6px 0")
    return f'<div style="{";".join(css)}">{inner}</div>'


def text(node):
    return node if isinstance(node, str) else "".join(map(text, node.get("children") or [])) if isinstance(node, dict) else ""


# The sidebar down to its Switches block, which is a long settings list.
def card(tree):
    shown = [k for k in tree["children"] if not text(k).startswith(("Switches", "스위치"))]
    if len(shown) == len(tree["children"]):
        raise SystemExit("the Switches block is not where it was; fix card()")
    return f'<div class="card"><div class="head">empstack</div><div class="body">{"".join(map(draw, shown))}</div></div>'


def document(colors, body):
    names = ";".join(f"--{k}:{v}" for k, v in colors.items())
    return f'<link rel="stylesheet" href="{FONTS}"><style>:root{{{names}}}{CSS}</style>{body}'


def shoot(page, colors, body, selector, fonts=("Inter",)):
    page.set_content(document(colors, body), wait_until="networkidle")
    loaded = page.evaluate("document.fonts.ready.then(all => [...all].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('\"', '')))")
    if not set(fonts) <= set(loaded):
        raise SystemExit(f"fonts did not load: {sorted(set(fonts) - set(loaded))}")
    over = page.evaluate("Math.max(...[...document.querySelectorAll('.body')].map(b => b.scrollHeight - b.clientHeight))")
    if over > 0:
        raise SystemExit(f"a frame is {over}px taller than BODY_HEIGHT")
    return Image.open(io.BytesIO(page.locator(selector).screenshot())).convert("RGB")


def sidebar(page, lang, theme, frames):
    shots = []
    for i, frame in enumerate(frames):
        dots = "".join(f'<i class="{"on" if j <= i else ""}"></i>' for j in range(len(frames)))
        body = f'<div id="shot"><div id="caption">{html.escape(frame["caption"])}</div><div id="dots">{dots}</div>{card(frame["tree"])}</div>'
        shots.append(shoot(page, THEMES[theme], body, "#shot", ("Inter", "Noto Sans KR") if lang == "ko" else ("Inter",)))
    # One palette for every frame, from the one with the most colors, so nothing flickers.
    richest = max(shots, key=lambda s: len(s.getcolors(s.width * s.height)))
    palette = richest.quantize(128, method=Image.Quantize.MEDIANCUT)
    first, *rest = quantized = [s.quantize(palette=palette, dither=Image.Dither.NONE) for s in shots]
    # The quantizer averages the page color with its neighbors; set it back, or the picture shows as a box on GitHub.
    at = first.getpixel((2, 2)) * 3
    colors = first.getpalette()
    colors[at:at + 3] = shots[0].getpixel((2, 2))
    for frame in quantized:
        frame.putpalette(colors)
    out = ASSETS / f"sidebar-{lang}-{theme}.gif"
    first.save(out, save_all=True, append_images=rest, duration=[2600] * len(rest) + [4000], loop=0, optimize=True)
    print(out.name, first.size, out.stat().st_size)


def social(page, frame):
    logo = (ASSETS / "logo-dark.svg").read_text(encoding="utf8")
    body = f"""<style>
      #social{{width:1280px;height:640px;display:flex;align-items:center;gap:56px;padding:0 48px 0 72px}}
      #social svg{{width:480px;display:block;margin-left:-4px}}
      #social p{{font-size:34px;line-height:46px;font-weight:600;margin:30px 0 22px}}
      #social small{{font-size:22px;line-height:32px;color:var(--dim)}}
      #social .card{{width:{WIDTH}px;flex:none}} #social .left{{flex:1}}
    </style><div id="social"><div class="left">{logo}<p>An engineering workflow for Claude&nbsp;Code, in one plugin</p>
      <small>Wayfind › Decide › Decompose › Build › Ship</small></div>{card(frame["tree"])}</div>"""
    shoot(page, THEMES["dark"], body, "#social").resize((1280, 640), Image.Resampling.LANCZOS).save(ASSETS / "social-preview.png", optimize=True)


with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport=dict(width=1280, height=900), device_scale_factor=2)
    for lang in ("en", "ko"):
        trees = Path(tmp) / f"{lang}.json"
        subprocess.run(["node", str(HERE / "pane.mjs"), lang, str(trees)], check=True)
        frames = json.loads(trees.read_text(encoding="utf8"))
        for theme in THEMES:
            sidebar(page, lang, theme, frames)
        if lang == "en":
            social(page, frames[-2])
    browser.close()
