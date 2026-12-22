#!/usr/bin/env python3
"""
Fetches verified open-licensed (CC / Public Domain) Wikimedia Commons photo URLs,
author credits, and license strings via batched official Wikipedia & Wikimedia Commons APIs
for every node in data/regions/*.json that defines a `wiki` article title.
Outputs data/photos.json.
"""
from __future__ import annotations

import html
import json
import pathlib
import re
import subprocess
import time
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent
REGIONS_DIR = ROOT / "data" / "regions"
OUT_PATH = ROOT / "data" / "photos.json"

UA = "SwissTechoHandbook/2.0 (https://github.com/swiss-techo; open-source travel guide)"
ALLOWED_LICENSE_RE = re.compile(r"(cc[- ]?(by|zero|0)|public domain|pd|gfdl)", re.I)


def strip_html(s: str) -> str:
    txt = re.sub(r"<[^>]+>", "", s or "")
    txt = html.unescape(txt).strip()
    txt = re.sub(r"\s+", " ", txt)
    return txt[:80]


def api_get(url: str) -> dict:
    for attempt in range(3):
        res = subprocess.run(
            ["curl", "-sS", "--fail", "--max-time", "25", "-A", UA, url],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0 and res.stdout.strip():
            return json.loads(res.stdout)
        time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(f"API fetch failed: {url[:100]} -> {res.stderr[:200]}")


def chunks(seq, size):
    for i in range(0, len(seq), size):
        yield seq[i : i + size]


def batch_wiki_pageimages(titles: list[str]) -> dict[str, str]:
    """Returns map: original_requested_title -> File:... image name"""
    out = {}
    for grp in chunks(titles, 40):
        params = urllib.parse.urlencode(
            {
                "action": "query",
                "format": "json",
                "redirects": 1,
                "titles": "|".join(grp),
                "prop": "pageimages",
                "piprop": "name",
            }
        )
        data = api_get(f"https://en.wikipedia.org/w/api.php?{params}")
        q = data.get("query", {})
        norm_map = {n["from"]: n["to"] for n in q.get("normalized", [])}
        redir_map = {r["from"]: r["to"] for r in q.get("redirects", [])}
        page_img = {}
        for page in q.get("pages", {}).values():
            if page.get("pageimage"):
                page_img[page["title"]] = page["pageimage"]

        for orig in grp:
            t = norm_map.get(orig, orig)
            t = redir_map.get(t, t)
            if t in page_img:
                out[orig] = page_img[t]
        time.sleep(0.15)
    return out


def batch_commons_info(filenames: list[str]) -> dict[str, dict]:
    """Returns map: original_filename -> {src, by, lic, page}"""
    out = {}
    unique = list(dict.fromkeys(filenames))
    for grp in chunks(unique, 35):
        prefixed = [f if f.startswith("File:") else f"File:{f}" for f in grp]
        params = urllib.parse.urlencode(
            {
                "action": "query",
                "format": "json",
                "titles": "|".join(prefixed),
                "prop": "imageinfo",
                "iiprop": "url|extmetadata|mime|size",
                "iiurlwidth": 880,
            }
        )
        data = api_get(f"https://commons.wikimedia.org/w/api.php?{params}")
        q = data.get("query", {})
        norm_map = {n["from"]: n["to"] for n in q.get("normalized", [])}
        by_title = {}
        for page in q.get("pages", {}).values():
            infos = page.get("imageinfo") or []
            if not infos:
                continue
            ii = infos[0]
            mime = ii.get("mime", "")
            if not mime.startswith("image/") or "svg" in mime or "tiff" in mime:
                continue
            meta = ii.get("extmetadata", {})
            lic = strip_html(meta.get("LicenseShortName", {}).get("value", ""))
            if not lic or not ALLOWED_LICENSE_RE.search(lic):
                continue
            artist = strip_html(meta.get("Artist", {}).get("value", "")) or "Wikimedia Commons"
            thumb = ii.get("thumburl") or ii.get("url")
            if thumb:
                by_title[page["title"]] = {
                    "src": thumb,
                    "by": artist,
                    "lic": lic,
                    "page": ii.get("descriptionurl", ""),
                }

        for orig, pref in zip(grp, prefixed):
            t = norm_map.get(pref, pref)
            if t in by_title:
                out[orig] = by_title[t]
        time.sleep(0.15)
    return out


ALT_QUERIES = {
    "giessbach-falls": "Giessbachfall Brienz",
    "five-lakes": "Stellisee Matterhorn Zermatt",
    "swiss-transport-museum": "Verkehrshaus Luzern",
    "rosengart-kkl": "KKL Luzern",
    "soglio-bregaglia": "Soglio Bregaglia",
    "st-gallen": "Stiftsbibliothek St. Gallen",
    "vaduz-liechtenstein": "Schloss Vaduz Liechtenstein",
    "zentrum-paul-klee": "Zentrum Paul Klee Bern",
    "emmental-cheese-kambly": "Emmental landscape Bern",
    "basel-kunstmuseum-oldtown": "Kunstmuseum Basel building",
    "augusta-raurica": "Augusta Raurica theater",
    "locarno-madonna": "Madonna del Sasso Locarno",
    "valle-maggia-foroglio": "Foroglio waterfall Ticino",
    "mont-blanc-express": "Mont Blanc Express train",
    "hike-matrix": "Swiss Alps hiking trail",
    "geo-glacier-potholes": "Gletschergarten Luzern",
}


def search_commons_fallback(query_title: str, nid: str = "") -> dict | None:
    q = ALT_QUERIES.get(nid, query_title)
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrsearch": f"{q} filetype:bitmap",
            "gsrnamespace": 6,
            "gsrlimit": 6,
            "prop": "imageinfo",
            "iiprop": "url|extmetadata|mime|size",
            "iiurlwidth": 880,
        }
    )
    data = api_get(f"https://commons.wikimedia.org/w/api.php?{params}")
    pages = data.get("query", {}).get("pages", {})
    for page in sorted(pages.values(), key=lambda x: x.get("index", 99)):
        infos = page.get("imageinfo") or []
        if not infos:
            continue
        ii = infos[0]
        mime = ii.get("mime", "")
        w = ii.get("width", 0)
        h = ii.get("height", 1)
        if not mime.startswith("image/") or "svg" in mime or "tiff" in mime:
            continue
        if w < 600 or w < h * 0.85:
            continue
        meta = ii.get("extmetadata", {})
        lic = strip_html(meta.get("LicenseShortName", {}).get("value", ""))
        if not lic or not ALLOWED_LICENSE_RE.search(lic):
            continue
        artist = strip_html(meta.get("Artist", {}).get("value", "")) or "Wikimedia Commons"
        thumb = ii.get("thumburl") or ii.get("url")
        if thumb:
            return {
                "src": thumb,
                "by": artist,
                "lic": lic,
                "page": ii.get("descriptionurl", ""),
            }
    return None


def collect_nodes():
    items = []
    for rf in sorted(REGIONS_DIR.glob("*.json")):
        data = json.loads(rf.read_text(encoding="utf-8"))
        roots = data if isinstance(data, list) else [data]

        def walk(n):
            if n.get("wiki"):
                items.append((n["id"], n["wiki"]))
            for ch in n.get("children", []):
                walk(ch)

        for r in roots:
            walk(r)
    return items


def main():
    existing = json.loads(OUT_PATH.read_text(encoding="utf-8")) if OUT_PATH.exists() else {}
    nodes = collect_nodes()
    todo = [(nid, wt) for nid, wt in nodes if nid not in existing]
    print(f"Total wiki-tagged nodes: {len(nodes)}, cached: {len(existing)}, fetching: {len(todo)}")
    if not todo:
        return

    # Pass 1: Batched Wikipedia pageimages -> Batched Wikimedia Commons imageinfo
    titles = list(dict.fromkeys(wt for _, wt in todo))
    title_to_file = batch_wiki_pageimages(titles)
    print(f"Pass 1 Wikipedia matches: {len(title_to_file)} / {len(titles)}")

    file_to_info = batch_commons_info(list(title_to_file.values()))
    print(f"Pass 1 Commons CC-verified photos: {len(file_to_info)}")

    missed = []
    for nid, wt in todo:
        fn = title_to_file.get(wt)
        if fn and fn in file_to_info:
            existing[nid] = file_to_info[fn]
        else:
            missed.append((nid, wt))

    # Pass 2: Fallback Commons search for missed entries
    fallback_ok = 0
    still_missed = []
    for nid, wt in missed:
        try:
            res = search_commons_fallback(wt, nid)
            if res:
                existing[nid] = res
                fallback_ok += 1
            else:
                still_missed.append((nid, wt))
            time.sleep(0.12)
        except Exception:
            still_missed.append((nid, wt))

    OUT_PATH.write_text(json.dumps(existing, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Pass 2 fallback matches: {fallback_ok} / {len(missed)}")
    print(f"Total verified CC photos saved: {len(existing)} / {len(nodes)}")
    if still_missed:
        print("Remaining without photo (will use crisp SVG fallback):", still_missed[:20])


if __name__ == "__main__":
    main()
