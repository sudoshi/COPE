"""Create a portable, offline COPE walkthrough with Python 3.10+ and pandoc."""

import base64
import html
import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
OUT = ROOT / "apps/ios/build/preview/COPE.html"
FONTS = ROOT / "apps/ios/Packages/DesignSystem"
TYPES = {".jpg": "image/jpeg", ".ttf": "font/ttf", ".m4a": "audio/mp4"}


def read_asset(name):
    path = (HERE / name).resolve()
    if not path.is_relative_to(ROOT) or path.suffix not in TYPES:
        raise ValueError(f"Unexpected asset {name}")
    return TYPES[path.suffix], base64.b64encode(path.read_bytes()).decode("ascii")


def inline_font(match):
    mime, data = read_asset(match[1])
    return f"url('data:{mime};base64,{data}')"


def constant(page, name):
    # The gallery declares its image catalogues as JSON arrays. Include only
    # listed images, even if there are other files in an asset directory.
    value = page.split(f"const {name} = ", 1)[1]
    return json.JSONDecoder().raw_decode(value)[0]


def article(key, title, path):
    md = path.read_text(encoding="utf-8")
    # Captures are already visible in the tour. Keep internal section links
    # and citations, and render links to source code as plain text.
    md = re.sub(r"\| Before \| Today \| Night \|.*?\n\n", "", md, flags=re.S)
    md = re.sub(r"\[Open the walkthrough\].*?(?=\[Engineering checks\])", "", md)
    md = re.sub(r"\[([^\[\]]+)\]\((?!https?://|#)[^)]+\)", r"\1", md)
    body = subprocess.run(
        ["pandoc", "-f", "gfm-raw_html", "-t", "html5", "--wrap=none"],
        input=md, capture_output=True, text=True, check=True,
    ).stdout
    body = re.sub(
        r'<a href="(https?://[^"]+)">',
        r'<a href="\1" target="_blank" rel="noopener noreferrer">',
        body,
    )
    body = body.replace("<table", '<div class="wide" tabindex="0"><table')
    body = body.replace("</table>", "</table></div>")
    if key == "sources":
        body += "<h2>Typeface licenses</h2>"
        for family in ("Figtree", "Fraunces"):
            text = (FONTS / f"OFL-{family}.txt").read_text(encoding="utf-8")
            body += (
                f"<details><summary>{family}</summary>"
                f"<pre>{html.escape(text)}</pre></details>"
            )
    return (
        f'<dialog id="{key}" aria-label="{title}"><div class="reader-head">'
        f'<strong>{title}</strong><form method="dialog"><button>Close ×</button>'
        f"</form></div><article>{body}</article></dialog>"
    )


STYLE = """
dialog{padding:0;border:1px solid var(--line);background:var(--paper);color:var(--ink);width:min(960px,96vw);max-height:90vh;border-radius:20px;overscroll-behavior:contain}
dialog::backdrop{background:rgba(10,35,34,.72)}
dialog article{padding:clamp(16px,4vw,46px);line-height:1.55;overflow-wrap:anywhere}
dialog .reader-head{position:sticky;z-index:1;top:0;display:flex;justify-content:space-between;align-items:center;padding:6px 20px;background:var(--pine);color:white}
dialog article p{max-width:none;margin-bottom:1em;color:var(--ink)}
dialog article h1{max-width:none;font-size:clamp(2rem,4vw,3.3rem);margin-bottom:1em}
dialog article h2,dialog article h3{font-size:1.7rem;margin:1.4em 0 .7em;scroll-margin:80px}
dialog article h3{font-size:1.36rem}
dialog .wide{overflow:auto;max-width:100%;margin:0 0 1.5em}
dialog table{width:100%;border-collapse:collapse;font-size:.95rem;min-width:min(660px,175vw)}
dialog th{background:var(--sea);text-align:left}
dialog td,dialog th{padding:.65em;vertical-align:top;border-bottom:1px solid #d2ddda}
dialog li{margin:.8em 0}dialog pre{white-space:pre-wrap}
dialog blockquote{margin:1.2em 0;border-left:4px solid #ecc492;padding-left:1em}
dialog code{font-size:.9em}
dialog pre{overflow-wrap:anywhere;font-size:.9rem;line-height:1.55}dialog summary{cursor:pointer;margin:1.2em 0;font-weight:650}
body:has(dialog[open]){overflow:hidden}
"""

SCRIPT = """
const localFiles = %s;
const objectURLs = {};
function localAsset(name){
  if(!objectURLs[name]){
    const [mime, encoded] = localFiles[name];
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    objectURLs[name] = URL.createObjectURL(new Blob([bytes],{type:mime}));
    delete localFiles[name];
  }
  return objectURLs[name];
}
document.querySelectorAll('[data-local-src]').forEach(tag => {tag.src=localAsset(tag.dataset.localSrc)});
document.querySelectorAll('[data-local-href]').forEach(tag => {tag.href=localAsset(tag.dataset.localHref)});
document.querySelectorAll('a[data-reader]').forEach(link => link.addEventListener('click',event=>{
  event.preventDefault();
  const reader=document.getElementById(link.dataset.reader);
  reader.showModal();
  reader.scrollTo(0,0);
}));
document.querySelectorAll('dialog a[href^="#"]').forEach(link=>link.addEventListener('click',event=>{
  event.preventDefault();
  const el=document.getElementById(link.hash.slice(1));
  if(el) el.scrollIntoView();
}));
"""


def main():
    page = (HERE / "index.html").read_text(encoding="utf-8")
    media = {}

    def register(name):
        if name not in media:
            media[name] = read_asset(name)
        return name

    def prepare(match):
        return f'data-local-{match[1]}="{register(match[2])}"'

    for _, _, chapter in constant(page, "chapters"):
        for name, *_ in chapter:
            register(f"{name}.jpg")
    for scene in constant(page, "scenes"):
        base = "scenePath" if scene["base"] == "bundled" else "extraPath"
        for mode in ["day", "night"]:
            register(constant(page, base) + scene[mode] + ".jpg")
    for action in re.findall(r'data-example="([a-z-]+)"', page):
        register(f"clinic-{action}.jpg")

    page = re.sub(r"url\('([^']+\.ttf)'\)", inline_font, page)
    page = re.sub(r'\b(src|href)="([^"]+\.(?:jpg|m4a))"', prepare, page)
    page = page.replace(
        'href="../../COPE-RETURN.md"', 'href="#research" data-reader="research"'
    ).replace('href="artwork.md"', 'href="#sources" data-reader="sources"')
    page = re.sub(
        r"<noscript>.*?</noscript>",
        "<noscript>This offline walkthrough requires JavaScript.</noscript>",
        page, flags=re.S,
    )
    docs = article("research", "Research &amp; decisions", HERE.parents[1] / "COPE-RETURN.md")
    docs += article("sources", "Art &amp; sound notes", HERE / "artwork.md")
    page = page.replace("<!-- Offline report slot -->", docs)
    page = page.replace("</style>", STYLE + "</style>")
    script = SCRIPT % json.dumps(media, separators=(",", ":"))
    page = page.replace("const localAsset = path => path;", script)

    if "/Users/" in page or "file://" in page or "function localAsset(" not in page:
        raise ValueError("Check the portable asset paths and script hook")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(page, encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)} contains {len(media)} images and audio clips")


if __name__ == "__main__":
    main()
