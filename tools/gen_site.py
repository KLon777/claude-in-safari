#!/usr/bin/env python3
"""Generates the landing pages for GitHub Pages, one per language: docs/index.html (English, the fallback) and docs/<lang>/index.html,
plus docs/sitemap.xml and the root README files. The texts come from tools/i18n/<lang>/site.json, the languages and their order from tools/i18n/_meta.json
(a new language is a new folder there). Usage: python3 tools/gen_site.py"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
I18N = os.path.join(ROOT, "tools", "i18n")
BASE = "https://klon777.github.io/claude-in-safari/"
REL = "https://github.com/KLon777/claude-in-safari/releases/latest"
DL = REL + "/download/Claude-in-Safari.dmg"
META = json.load(open(os.path.join(I18N, "_meta.json"), encoding="utf-8"))
FALLBACK = META["fallback"]
LANGS = META["order"]
L = {lang: json.load(open(os.path.join(I18N, lang, "site.json"), encoding="utf-8")) for lang in LANGS}
for lang in LANGS:  # a key a language lacks falls back to the English text
    for k, v in L[FALLBACK].items():
        L[lang].setdefault(k, v)


def path(lang):
    return "" if lang == FALLBACK else lang + "/"


def assets(lang):
    return "" if lang == FALLBACK else "../"


CSS = """:root{color-scheme:dark light;--bg:#0d1117;--fg:#e6edf3;--mut:#8b949e;--card:#161b22;--line:#30363d;--acc:#2ea98f}
@media (prefers-color-scheme:light){:root{--bg:#fff;--fg:#1f2328;--mut:#59636e;--card:#f6f8fa;--line:#d1d9e0;--acc:#0f7d68}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
main{max-width:860px;margin:0 auto;padding:48px 20px 80px}
header{text-align:center}header img{width:110px;border-radius:24px}
h1{font-size:2.2rem;margin:.4em 0 .1em}h2{margin-top:2em;border-bottom:1px solid var(--line);padding-bottom:.3em}
p.lead{color:var(--mut);font-size:1.1rem;max-width:640px;margin:0 auto}
.btns{margin:24px 0;display:flex;gap:12px;justify-content:center;flex-wrap:wrap}
.btns a{padding:10px 18px;border-radius:8px;border:1px solid var(--line);color:var(--fg);text-decoration:none;font-weight:600}
.btns a.primary{background:var(--acc);border-color:var(--acc);color:#fff}
.lang{text-align:center;margin-top:8px}.lang a{color:var(--mut)}
.note{background:var(--card);border:1px solid var(--line);border-left:4px solid #d29922;border-radius:6px;padding:12px 16px;margin:20px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.grid div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 16px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}
img.shot{max-width:100%;border:1px solid var(--line);border-radius:8px}
footer{margin-top:3em;color:var(--mut);font-size:.9rem;text-align:center}"""

PAGE = """<!doctype html>
<html lang="{html_lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="canonical" href="{canon}">
{alternates}
<link rel="alternate" hreflang="x-default" href="{BASE}">
<meta name="description" content="{desc}">
<meta property="og:title" content="Claude in Safari">
<meta property="og:description" content="{og}">
<meta property="og:locale" content="{og_locale}">
<meta property="og:image" content="{BASE}social-preview.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{BASE}social-preview.png">
<link rel="icon" href="{assets}icon.png">
<style>
{css}
</style>
</head>
<body>
<main>
<header>
  <img src="{assets}icon.png" alt="Claude in Safari icon">
  <h1>Claude in Safari</h1>
  <p class="lead">{lead}</p>
  <div class="btns">
    <a class="primary" href="{dl_url}">{dl}</a>
    <a href="{guide_url}">{guide}</a>
    <a href="https://github.com/KLon777/claude-in-safari">GitHub</a>
  </div>
  <div class="lang">{switcher}</div>
</header>

<div class="note">{note}</div>

<img class="shot" src="{assets}screenshot-viewport.jpg" alt="{alt}">

<h2>{h_can}</h2>
<div class="grid">
{grid}
</div>
<p><img class="shot" src="{assets}screenshot-fullpage.jpg" alt="{alt_full}" style="max-width:320px"></p>

<h2>{h_inst}</h2>
<ol>
{steps}
</ol>

<footer>MIT License · © 2026 KLon777 · <a href="https://github.com/KLon777/claude-in-safari">GitHub</a> · {foot}</footer>
</main>
</body>
</html>
"""


def page(lang):
    d = L[lang]
    alternates = "\n".join('<link rel="alternate" hreflang="%s" href="%s%s">' % (META["html_lang"][l], BASE, path(l)) for l in LANGS)
    switcher = " · ".join('<a href="%s" hreflang="%s">%s</a>' % (assets(lang) + path(l) if (assets(lang) + path(l)) else "./", META["html_lang"][l], META["names"][l]) for l in LANGS if l != lang)
    return PAGE.format(
        css=CSS, BASE=BASE, canon=BASE + path(lang), og_locale={"en": "en_US", "ru": "ru_RU"}.get(lang, lang), html_lang=META["html_lang"][lang],
        dl_url=DL, alternates=alternates, switcher=switcher, assets=assets(lang),
        grid="\n".join("  <div><b>%s</b><br>%s</div>" % tuple(g) for g in d["grid"]),
        steps="\n".join("<li>%s</li>" % x.replace("{REL}", REL) for x in d["steps"]),
        **{k: v for k, v in d.items() if k not in ("grid", "steps", "html_lang")})


for lang in LANGS:
    out = os.path.join(ROOT, "docs", path(lang), "index.html")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, "w", encoding="utf-8").write(page(lang))
    print(out)

# The repository's README files are copies of tools/i18n/<lang>/readme.md (GitHub shows only the root ones): README.md for the fallback language, README.<lang>.md for the rest
for lang in LANGS:
    src = os.path.join(I18N, lang, "readme.md")
    if os.path.exists(src):
        dst = os.path.join(ROOT, "README.md" if lang == FALLBACK else "README.%s.md" % lang)
        open(dst, "w", encoding="utf-8").write(open(src, encoding="utf-8").read())
        print(dst)

sm = os.path.join(ROOT, "docs", "sitemap.xml")
alts = "".join('<xhtml:link rel="alternate" hreflang="%s" href="%s%s"/>' % (META["html_lang"][l], BASE, path(l)) for l in LANGS)
open(sm, "w").write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
                    + "".join("  <url><loc>%s</loc>%s</url>\n" % (BASE + path(l), alts) for l in LANGS)
                    + "</urlset>\n")
print(sm)
