#!/usr/bin/env python3
"""
Swiss Techo v2.0 Full Encyclopedia Bundler
Merges data/regions/*.json into data/swiss.json, validates all IDs/tags/presets,
includes verified Wikimedia Commons CC photos (data/photos.json), and bundles
everything into a standalone single-file dist/index.html.
"""

import json
import pathlib
import sys
import math
import datetime
from winter_routes import compile_winter_routes

ROOT = pathlib.Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
REGIONS_DIR = DATA_DIR / "regions"
SRC_DIR = ROOT / "src"
DIST_DIR = ROOT / "dist"


def safe_inline_json(obj) -> str:
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    return raw.replace("</", "<\\/")


def build_book_tree() -> dict:
    region_files = sorted(REGIONS_DIR.glob("*.json"))
    if not region_files:
        raise RuntimeError(f"No region JSON files found in {REGIONS_DIR}")

    children = []
    for rf in region_files:
        data = json.loads(rf.read_text(encoding="utf-8"))
        if isinstance(data, list):
            children.extend(data)
        else:
            children.append(data)

    book = {
        "id": "root",
        "kind": "root",
        "name": "瑞士旅行手帖 · 完整百科版",
        "sub": "Schweiz · Suisse · Svizzera · Svizra",
        "badge": "卷首 · 阿尔卑斯全境总览",
        "lat": 46.78,
        "lng": 8.22,
        "zoom": 7.7,
        "lead": "横跨瑞士八大风物区与勃朗峰、列支敦士登周边，集结近百五十处深度景点、八条观光列车轨迹、Via Alpina 长线徒步与三大风物图鉴的互动立体旅行志。",
        "body": [
            "完整百科版将瑞士及阿尔卑斯周边完整梳理为八大地理卷与五大深度专题：从伯尔尼高地的冰川三峰与坎德秘湖、瓦莱州的马特洪峰与跨境夏慕尼勃朗峰、琉森湖畔的百年齿轨群山、日内瓦湖的拉沃梯田与汝拉绝壁，一路向东深入格劳宾登的红白世界遗产铁路、苏黎世与列支敦士登袖珍公国、伯尔尼与巴塞尔双都，直至翻越圣哥达抵达阳光炽烈的提契诺意语区。",
            "左侧地图新增瑞士联邦测绘局官方 swisstopo 国家地形图与「黄红蓝官方徒步路网」图层叠加，同时保留零网络依赖的手绘山河图与 OSM / 等高地形图。正文所有带蓝色虚线下划线的专有名词均可直接点击弹出随行辞典，每处景点页亦配有雪山实时摄像头、SBB 查时刻、周边住宿与美食快捷直达。",
            "看到心仪的雪峰、湖泊、古堡或观光列车，点击「+ 加入手帖」即可进入右上角「行程」页，一键按瑞士大区地理聚类自动生成多日时间轴、输出离线二维码短链或导出 2x 高清手账行程长图。"
        ],
        "highlights": [
            "四季黄金窗：6月下旬—9月高山步道与野花全开；10月中旬恩嘎丁与拉沃秋色封神；12月—次年3月滑雪与圣诞市集。",
            "地图玩法：左上角可随时切换「手绘山河 / swisstopo 国家图 / OSM / 等高图」，并一键叠加官方三色徒步路网。",
            "全书结构：8 大地理卷（含法属勃朗峰与列支敦士登）+ 5 大专题（8 条观光列车、长线徒步、美食/动植物/地质三辞典）。"
        ],
        "children": children,
    }
    return book


def validate_data(cfg: dict, glossary: list, book: dict, photos: dict) -> dict:
    seen_ids = set()
    counts = {"region": 0, "dest": 0, "spot": 0, "train": 0, "article": 0}
    unknown_tags = set()
    valid_tags = set(cfg.get("tags", {}).keys())

    def walk(node):
        nid = node.get("id")
        if not nid:
            raise ValueError(f"Node missing id: {node.get('name')}")
        if nid in seen_ids:
            raise ValueError(f"Duplicate node id: {nid}")
        seen_ids.add(nid)

        kind = node.get("kind")
        if kind in counts:
            counts[kind] += 1

        for t in node.get("tags", []):
            if t not in valid_tags:
                unknown_tags.add(t)

        for ch in node.get("children", []):
            walk(ch)

    walk(book)

    if unknown_tags:
        raise ValueError(f"Unknown tag IDs: {sorted(unknown_tags)}")

    for preset in cfg.get("presets", []):
        for sid in preset.get("spots", []):
            if sid not in seen_ids:
                raise ValueError(f"Preset '{preset['id']}' references missing spot '{sid}'")
        for d in preset.get("daysPlan", []):
            for sid in d.get("stops", []):
                if sid not in seen_ids:
                    raise ValueError(f"Preset '{preset['id']}' day {d.get('day')} missing stop '{sid}'")
            for bid in d.get("backupIds", []):
                if bid not in seen_ids:
                    raise ValueError(f"Preset '{preset['id']}' day {d.get('day')} missing backupId '{bid}'")

    # Dated February presets must include each travel date, including departure.
    for preset in cfg.get("presets", []):
        if not preset.get("id", "").startswith("feb-"):
            continue
        # Curated winter options must honor the user's maximum of three hotels.
        stays = preset.get("staySegments", [])
        hotel_keys = {s.get("hotelKey") for s in stays}
        if not stays or None in hotel_keys or "" in hotel_keys or not 1 <= len(hotel_keys) <= cfg["trip"]["maxHotels"]:
            raise ValueError(f"{preset['id']}: missing stays or exceeds hotel limit")
        if preset.get("hotelCount") != len(hotel_keys) or preset.get("hotelChanges") != len(stays) - 1:
            raise ValueError(f"{preset['id']}: hotel count/change metadata disagree")
        expected_checkin = preset["startDate"]
        for stay in stays:
            checkin = datetime.date.fromisoformat(stay["checkIn"])
            checkout = datetime.date.fromisoformat(stay["checkOut"])
            if stay["checkIn"] != expected_checkin or (checkout-checkin).days != stay["nights"] or stay["nights"] <= 0:
                raise ValueError(f"{preset['id']}: stay dates/nights disagree")
            expected_checkin = stay["checkOut"]
        if expected_checkin != preset["endDate"] or sum(s["nights"] for s in stays) != preset["nights"]:
            raise ValueError(f"{preset['id']}: stays must cover every night exactly once")
        start = datetime.date.fromisoformat(preset["startDate"])
        end = datetime.date.fromisoformat(preset["endDate"])
        days = preset.get("daysPlan", [])
        expected = (end - start).days + 1
        if len(days) != expected or preset.get("days") != expected or preset.get("nights") != expected - 1:
            raise ValueError(f"{preset['id']}: dates/days/nights disagree")
        for idx, day in enumerate(days):
            if day.get("day") != idx + 1 or day.get("date") != (start + datetime.timedelta(days=idx)).isoformat():
                raise ValueError(f"{preset['id']}: missing or misordered date")
            if not isinstance(day.get("transport"), list):
                raise ValueError(f"{preset['id']} D{idx+1}: missing explicit transport ledger")
            for sid in day.get("optionalStops", []):
                if sid not in seen_ids:
                    raise ValueError(f"{preset['id']}: unknown optional stop {sid}")
            for leg in day["transport"]:
                for key in ("full", "stp", "hf"):
                    value = leg.get(key)
                    if not isinstance(value, (int,float)) or not math.isfinite(value) or value < 0:
                        raise ValueError(f"{preset['id']}: invalid {key} fare")
                if leg.get("status") not in ("estimate", "verified") or not str(leg.get("source", "")).startswith("https://"):
                    raise ValueError(f"{preset['id']}: transport needs price status and source")
            for leg in day.get("legs", []):
                for key in ("fromCoord", "toCoord"):
                    point = leg.get(key)
                    if not isinstance(point, list) or len(point) != 2 or not all(isinstance(v,(int,float)) and math.isfinite(v) for v in point):
                        raise ValueError(f"{preset['id']}: invalid map coordinate")

    gloss_ids = set()
    for g in glossary:
        if g["id"] in gloss_ids:
            raise ValueError(f"Duplicate glossary id: {g['id']}")
        gloss_ids.add(g["id"])

    photo_matched = sum(1 for k in photos if k in seen_ids)

    return {
        "total_pages": len(seen_ids),
        "counts": counts,
        "glossary": len(glossary),
        "photos": photo_matched,
    }


def build():
    cfg = json.loads((DATA_DIR / "config.json").read_text(encoding="utf-8"))
    cfg = compile_winter_routes(cfg, DATA_DIR)
    glossary = json.loads((DATA_DIR / "glossary.json").read_text(encoding="utf-8"))
    photos_path = DATA_DIR / "photos.json"
    photos = json.loads(photos_path.read_text(encoding="utf-8")) if photos_path.exists() else {}
    spot_maps_path = DATA_DIR / "spot_maps.json"
    spot_maps = json.loads(spot_maps_path.read_text(encoding="utf-8")) if spot_maps_path.exists() else {}
    city_shops_path = DATA_DIR / "city_shops.json"
    city_shops = json.loads(city_shops_path.read_text(encoding="utf-8")) if city_shops_path.exists() else []
    stays_path = DATA_DIR / "stays_dining.json"
    stays_dining = json.loads(stays_path.read_text(encoding="utf-8")) if stays_path.exists() else []

    book = build_book_tree()

    # Assign signature verified cover photos to volume & destination cards from curated landmark children
    region_cover_picks = {
        "berner": "lauterbrunnen",
        "valais": "gornergrat",
        "central": "kapellbruecke",
        "geneva": "chillon",
        "graubuenden": "landwasser",
        "zurich-east": "rhine-falls-stein",
        "bern-basel": "bern-oldtown",
        "ticino": "verzasca",
        "trains-special": "bernina-express",
        "longhikes-special": "wengen-mannlichen",
        "food-special": "food-fondue",
        "wildlife-special": "wild-ibex",
        "geology-special": "aletsch",
        "winter-rain-backups": "leukerbad",
    }
    for rid, sid in region_cover_picks.items():
        if rid not in photos and sid in photos:
            photos[rid] = photos[sid]

    def inherit_dest_photos(node):
        for ch in node.get("children", []):
            inherit_dest_photos(ch)
        if node.get("kind") == "dest" and node["id"] not in photos:
            for ch in node.get("children", []):
                if ch["id"] in photos:
                    photos[node["id"]] = photos[ch["id"]]
                    break

    inherit_dest_photos(book)
    stats = validate_data(cfg, glossary, book, photos)
    (DATA_DIR / "config.json").write_text(json.dumps(cfg, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")

    # Also write merged data/swiss.json for dev-mode index.html
    (DATA_DIR / "swiss.json").write_text(
        json.dumps(book, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    template = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (SRC_DIR / "styles.css").read_text(encoding="utf-8")
    js_files = ["map.js", "minimap.js", "planner.js", "budget.js", "hotel-rates.js", "app.js"]
    js_bundle = "\n\n".join(
        f"/* --- {name} --- */\n" + (SRC_DIR / name).read_text(encoding="utf-8")
        for name in js_files
    ).replace("</script>", "<\\/script>")

    embedded_script = (
        "<script>window.__EMBEDDED_DATA__="
        + safe_inline_json({
            "cfg": cfg,
            "glossary": glossary,
            "book": book,
            "photos": photos,
            "spotMaps": spot_maps,
            "cityShops": city_shops,
            "staysDining": stays_dining,
        })
        + ";</script>"
    )

    out = template.replace(
        '<!-- BUILD:CSS -->\n  <link rel="stylesheet" href="src/styles.css">',
        f"<style>\n{css}\n</style>",
    )
    out = out.replace("<!-- BUILD:DATA -->", embedded_script)
    out = out.replace(
        '<!-- BUILD:JS -->\n  <script src="src/map.js"></script>\n  <script src="src/minimap.js"></script>\n  <script src="src/planner.js"></script>\n  <script src="src/budget.js"></script>\n  <script src="src/hotel-rates.js"></script>\n  <script src="src/app.js"></script>',
        f"<script>\n{js_bundle}\n</script>",
    )

    for marker in ("<!-- BUILD:CSS -->", "<!-- BUILD:DATA -->", "<!-- BUILD:JS -->"):
        if marker in out:
            raise RuntimeError(f"Template marker not replaced: {marker}")

    DIST_DIR.mkdir(parents=True, exist_ok=True)
    out_path = DIST_DIR / "index.html"
    out_path.write_text(out, encoding="utf-8")

    # Mirror compiled single-file bundle to docs/index.html for GitHub Pages
    docs_dir = ROOT / "docs"
    docs_dir.mkdir(parents=True, exist_ok=True)
    (docs_dir / "index.html").write_text(out, encoding="utf-8")
    (docs_dir / ".nojekyll").write_text("", encoding="utf-8")

    size_kb = out_path.stat().st_size / 1024
    c = stats["counts"]
    total_shops = sum(len(c.get("shops", [])) for c in city_shops)
    total_hotels = sum(len(c.get("hotels", [])) for c in stays_dining)
    total_rests = sum(len(c.get("restaurants", [])) for c in stays_dining)
    print(f"Built {out_path} ({size_kb:.1f} KB)")
    print(
        f"Validated: {stats['total_pages']} pages "
        f"({c['region']} volumes, {c['dest']} destinations, {c['spot']} spots, "
        f"{c['train']} scenic/trek routes, {c['article']} encyclopedia/guide articles) "
        f"+ {stats['glossary']} glossary terms + {stats['photos']} verified CC photos "
        f"+ {len(spot_maps)} detailed spot micro-maps + {total_shops} shops "
        f"+ {total_hotels} hotels + {total_rests} restaurants."
    )


if __name__ == "__main__":
    try:
        build()
    except Exception as exc:
        print(f"Build failed: {exc}", file=sys.stderr)
        sys.exit(1)
