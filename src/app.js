/* ==========================================================================
   Swiss Techo v2.0 — Core Interactive Full Encyclopedia Book Engine
   ========================================================================== */
(function (global) {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg, ms = 2200) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.hidden = true;
    }, ms);
  }

  /* ---------- App State ---------- */
  let CFG = null;
  let BOOK = null;
  let GLOSSARY = [];
  let PHOTOS = {};
  let SPOT_MAPS = {};
  let CITY_SHOPS = [];
  let STAYS_DINING = [];
  let TERM_MAP = new Map();
  let TERM_REGEX = null;
  let ALIAS_TO_TERM = new Map();

  const NODES = new Map();
  const FLAT_PAGES = [];
  let ALL_PLANNABLE = [];
  let ALL_ROUTES = [];

  let map = null;
  let planner = null;
  let activeMiniMap = null;

  let currentRoute = "root";
  let filterState = { tags: [], month: 0, region: "" };
  let shopFilter = { city: "", cat: "全部" };
  let stayFilter = { city: "", group: "全部", tier: "全部" };
  let focusedLeg = null; // { day: number, idx: number, leg: object }
  let budgetOpts = {
    adults: 3,
    kids: 0,
    diningTier: 95,
    hotelRooms: 2,
    hotelNightlyChf: 380,
    pointsNights: 0,
    fxRate: 8.25,
    cityTaxPerNight: 4,
    otherChf: 300,
    contingencyPct: 10,
    supersaverDiscount: false,
    firstClass: false,
    selectedPass: "", // "" = auto-pick cheapest
  };
  let glossaryCat = "全部";
  let pendingShared = null;
  let srActiveIdx = -1;

  const SPECIAL_IDS = new Set([
    "trains-special",
    "longhikes-special",
    "food-special",
    "wildlife-special",
    "geology-special",
  ]);

  /* ---------- Load Data (Embedded or Fetch) ---------- */
  async function loadData() {
    if (global.__EMBEDDED_DATA__) {
      return global.__EMBEDDED_DATA__;
    }
    const [cfgRes, glosRes, bookRes, photoRes, smRes, shRes, sdRes] = await Promise.all([
      fetch("data/config.json"),
      fetch("data/glossary.json"),
      fetch("data/swiss.json"),
      fetch("data/photos.json").catch(() => null),
      fetch("data/spot_maps.json").catch(() => null),
      fetch("data/city_shops.json").catch(() => null),
      fetch("data/stays_dining.json").catch(() => null),
    ]);
    if (!cfgRes.ok || !glosRes.ok || !bookRes.ok) {
      throw new Error("无法加载数据文件，请通过本地服务器打开或使用单文件构建版 dist/index.html。");
    }
    const photos = photoRes && photoRes.ok ? await photoRes.json() : {};
    const spotMaps = smRes && smRes.ok ? await smRes.json() : {};
    const cityShops = shRes && shRes.ok ? await shRes.json() : [];
    const staysDining = sdRes && sdRes.ok ? await sdRes.json() : [];
    return {
      cfg: await cfgRes.json(),
      glossary: await glosRes.json(),
      book: await bookRes.json(),
      photos,
      spotMaps,
      cityShops,
      staysDining,
    };
  }

  /* ---------- Index Tree & Glossary ---------- */
  function indexBook(root) {
    NODES.clear();
    FLAT_PAGES.length = 0;

    function walk(node, parent, region) {
      const reg = node.kind === "region" ? node : region;
      node._parent = parent ? parent.id : null;
      node._regionId = reg ? reg.id : null;
      node._regionName = reg ? reg.name : null;
      node._regionColor = reg && reg.color ? reg.color : "#2f607d";
      node._path = parent ? [...parent._path, node.id] : [node.id];

      NODES.set(node.id, node);
      FLAT_PAGES.push(node.id);

      if (Array.isArray(node.children)) {
        for (const ch of node.children) walk(ch, node, reg);
      }
    }
    walk(root, null, null);

    ALL_PLANNABLE = Array.from(NODES.values()).filter(
      (n) => (n.kind === "spot" || n.kind === "train") && n.lat != null
    );
    ALL_ROUTES = Array.from(NODES.values()).filter(
      (n) => Array.isArray(n.route) && n.route.length >= 2
    );
  }

  function indexGlossary(list) {
    TERM_MAP.clear();
    ALIAS_TO_TERM.clear();
    const aliases = [];
    for (const item of list) {
      TERM_MAP.set(item.id, item);
      const set = new Set([item.term, ...(item.aliases || [])]);
      for (const a of set) {
        if (!a || a.length < 2) continue;
        ALIAS_TO_TERM.set(a, item.id);
        aliases.push(a);
      }
    }
    aliases.sort((a, b) => b.length - a.length);
    const pattern = aliases.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    TERM_REGEX = pattern ? new RegExp(`(${pattern})`, "g") : null;
  }

  function linkTerms(text) {
    const safe = esc(text);
    if (!TERM_REGEX) return safe;
    return safe.replace(TERM_REGEX, (match) => {
      const tid = ALIAS_TO_TERM.get(match);
      if (!tid) return match;
      return `<button type="button" class="term-link" data-term="${tid}">${match}</button>`;
    });
  }

  function collectLeafSpots(node) {
    const out = [];
    function rec(n) {
      if ((n.kind === "spot" || n.kind === "train") && n.lat != null) out.push(n);
      if (Array.isArray(n.children)) n.children.forEach(rec);
    }
    rec(node);
    return out;
  }

  function collectAllLeaves(node) {
    const out = [];
    function rec(n) {
      if (!n.children || !n.children.length) out.push(n);
      else n.children.forEach(rec);
    }
    rec(node);
    return out;
  }

  /* ---------- Bespoke Alpine SVG Banner + Verified Wikimedia Photo Hero ---------- */
  function buildHeroSVG(node) {
    const accent = node._regionColor || "#2f607d";
    const isTrain = node.kind === "train";
    const isLake = (node.tags || []).includes("lake") || (node.tags || []).includes("boat");
    const isPeak = (node.tags || []).includes("peak") || (node.tags || []).includes("glacier");
    const seed = Array.from(node.id).reduce((a, c) => a + c.charCodeAt(0), 0);
    const p1 = 110 + (seed % 90);
    const p2 = 270 + ((seed * 7) % 120);
    const p3 = 480 + ((seed * 13) % 110);
    const coordStr =
      node.lat != null ? `${node.lat.toFixed(4)}°N · ${node.lng.toFixed(4)}°E` : "SWISS ALPS";
    const elevStr = node.info && node.info.elevation ? `ELEV ${node.info.elevation}` : node.badge || "";

    return `
      <svg class="hero-art" viewBox="0 0 720 132" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id="hg-${node.id}" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.24"/>
            <stop offset="100%" stop-color="${accent}" stop-opacity="0.05"/>
          </linearGradient>
        </defs>
        <rect width="720" height="132" fill="url(#hg-${node.id})"/>
        <g fill="none" stroke="${accent}" stroke-opacity="0.16" stroke-width="1">
          <ellipse cx="${p2}" cy="118" rx="220" ry="64"/>
          <ellipse cx="${p2}" cy="118" rx="160" ry="44"/>
          <ellipse cx="${p2}" cy="118" rx="95" ry="26"/>
          <path d="M0 28 H720 M0 64 H720 M0 100 H720" stroke-dasharray="3 6" stroke-opacity="0.12"/>
        </g>
        <path d="M0 132 L0 94 L${p1} ${isPeak ? 36 : 56} L${p1 + 78} 84 L${p2} ${isPeak ? 22 : 44} L${p2 + 95} 78 L${p3} ${isPeak ? 38 : 58} L${p3 + 110} 82 L720 52 L720 132 Z"
              fill="${accent}" fill-opacity="0.18"/>
        <path d="M0 132 L0 108 L${p1 + 40} 72 L${p2 + 20} 54 L${p3 - 20} 74 L650 66 L720 96 L720 132 Z"
              fill="${accent}" fill-opacity="0.28"/>
        ${isLake ? `<path d="M0 112 Q180 103 360 112 T720 110 L720 132 L0 132 Z" fill="#4f88a8" fill-opacity="0.28"/>` : ""}
        ${isTrain ? `<path d="M24 98 C180 62, 310 108, 490 66 S640 72, 700 50" fill="none" stroke="#b64336" stroke-width="2.4" stroke-dasharray="6 4" stroke-opacity="0.72"/>` : ""}
        <text x="20" y="24" font-family="ui-monospace, monospace" font-size="10.5" fill="${accent}" opacity="0.85" letter-spacing="1.2">${esc(coordStr)}</text>
        <text x="700" y="24" text-anchor="end" font-family="ui-monospace, monospace" font-size="10.5" fill="${accent}" opacity="0.85" letter-spacing="0.8">${esc(elevStr)}</text>
      </svg>
    `;
  }

  function buildHeroMedia(node) {
    const photo = PHOTOS[node.id];
    const svg = buildHeroSVG(node);
    if (!photo || !photo.src) {
      return `<div class="hero-media">${svg}</div>`;
    }
    const creditText = `📷 ${photo.by || "Wikimedia Commons"} · ${photo.lic || "CC"}`;
    const creditEl = photo.page
      ? `<a class="hero-credit" href="${esc(photo.page)}" target="_blank" rel="noopener noreferrer" title="查看 Wikimedia Commons 原图与许可">${esc(creditText)}</a>`
      : `<span class="hero-credit">${esc(creditText)}</span>`;
    return `
      <div class="hero-media">
        <div class="hero-photo-wrap" data-photo-fallback="1">
          <img class="hero-photo" src="${esc(photo.src)}" alt="${esc(node.name)}" loading="eager" referrerpolicy="no-referrer"
               onerror="this.parentElement.outerHTML=this.parentElement.nextElementSibling.innerHTML+'<p class=budget-scope>实景照片暂未加载，当前为导览示意；联网后可刷新重试。</p>'">
          ${creditEl}
        </div>
        <template>${svg}</template>
      </div>
    `;
  }

  /* ---------- Per-Spot Practical Travel Links (Webcam / SBB / Booking / Maps / Food) ---------- */
  function renderTravelLinks(node) {
    if (node.lat == null || node.kind === "root" || node.kind === "region" || node.kind === "dest") {
      return "";
    }
    const isSpotOrTrain = node.kind === "spot" || node.kind === "train";
    if (!isSpotOrTrain) return "";

    const qName = (node.sub || node.name).split("·")[0].split("–")[0].trim();
    const sbbStop = node.sbb || node.hub || qName;
    const isMountain = (node.tags || []).some((t) =>
      ["peak", "glacier", "ski", "cable", "hike", "longhike"].includes(t)
    );

    const links = [];

    // 1. Live Webcam / Weather
    if (node.webcam) {
      links.push({ icon: "📷", label: "实时摄像头", url: node.webcam });
    } else if (isMountain) {
      links.push({
        icon: "📷",
        label: "雪山实时画面",
        url: `https://www.google.com/search?q=${encodeURIComponent(qName + " webcam live roundshot")}`,
      });
    } else {
      links.push({
        icon: "☁",
        label: "MeteoSwiss 天气",
        url: "https://www.meteoswiss.admin.ch/",
      });
    }

    // 2. SBB Timetable
    links.push({
      icon: "🚆",
      label: `SBB 时刻 (${sbbStop.slice(0, 10)})`,
      url: `https://www.sbb.ch/en?stops=%5B%7B%22value%22%3A%22%22%2C%22type%22%3A%22ID%22%2C%22label%22%3A%22%22%7D%2C%7B%22value%22%3A%22${encodeURIComponent(sbbStop)}%22%2C%22type%22%3A%22NAME%22%2C%22label%22%3A%22${encodeURIComponent(sbbStop)}%22%7D%5D`,
    });

    // 3. Google Maps & Apple Maps
    links.push({
      icon: "📍",
      label: "Google 地图",
      url: `https://www.google.com/maps/search/?api=1&query=${node.lat},${node.lng}`,
    });

    // 4. Booking.com nearby lodging
    links.push({
      icon: "🏨",
      label: "Booking 周边住宿",
      url: `https://www.booking.com/searchresults.zh-cn.html?ss=${encodeURIComponent(qName + ", Switzerland")}&latitude=${node.lat}&longitude=${node.lng}`,
    });

    // 5. Nearby restaurants
    links.push({
      icon: "🍽",
      label: "周边餐厅",
      url: `https://www.google.com/maps/search/${encodeURIComponent("restaurant near " + qName)}/@${node.lat},${node.lng},14z`,
    });

    // 6. Wikipedia background
    if (node.wiki) {
      links.push({
        icon: "📖",
        label: "Wikipedia",
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(node.wiki.replace(/ /g, "_"))}`,
      });
    }

    return `
      <div class="travel-links">
        ${links
          .map(
            (l) =>
              `<a class="tlink" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer"><span>${l.icon}</span><span>${esc(l.label)}</span></a>`
          )
          .join("")}
      </div>
    `;
  }

  /* ---------- Embedded Spot Micro-Map & Play Walkthrough ---------- */
  function renderSpotMiniMapBlock(node) {
    if ((node.kind !== "spot" && node.kind !== "train") || node.lat == null) return "";
    const sm = SPOT_MAPS[node.id];
    const poiMeta = global.SPOT_POI_META || {};
    const hasCustomPois = sm && Array.isArray(sm.pois) && sm.pois.length > 0;
    const isRouteOnly = !hasCustomPois && Array.isArray(node.route) && node.route.length >= 2;

    const titleText = hasCustomPois
      ? `🗺 景点微缩导览图 · 具体在哪边玩（${sm.pois.length} 站动线）`
      : isRouteOnly
      ? "🗺 线路高精微缩地图"
      : "🗺 景点微观位置小地图 · 现场怎么玩";

    const zoneNote = sm && sm.zoneNote
      ? sm.zoneNote
      : (node.info && node.info.transit ? `抵达与入口：${node.info.transit}。` : "") +
        (node.info && node.info.tips ? ` ${node.info.tips}` : "");

    let stepsHtml = "";
    if (hasCustomPois) {
      stepsHtml = `<div class="poi-steps">${sm.pois
        .map((p, idx) => {
          const m = poiMeta[p.kind] || { label: "打卡点", color: "#b64336" };
          const navUrl = `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
          return `
            <div class="poi-step${idx === 0 ? " active" : ""}" data-mm-focus="${idx}">
              <div class="poi-step-left">
                <span class="poi-badge" style="background:${m.color}">${idx + 1}</span>
                <div>
                  <div class="poi-name">
                    <span>${esc(p.name)}</span>
                    <span class="poi-kind-tag">${esc(m.label)}</span>
                  </div>
                  <div class="poi-tip">${linkTerms(p.tip || "")}</div>
                </div>
              </div>
              <a class="poi-nav-link" href="${esc(navUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">📍 导航</a>
            </div>
          `;
        })
        .join("")}</div>`;
    } else if (node.highlights && node.highlights.length) {
      stepsHtml = `<div class="poi-steps">${node.highlights
        .map(
          (h, idx) => `
          <div class="poi-step">
            <div class="poi-step-left">
              <span class="poi-badge" style="background:${node._regionColor || "#2f607d"}">${idx + 1}</span>
              <div class="poi-tip" style="color:var(--ink)">${linkTerms(h)}</div>
            </div>
          </div>
        `
        )
        .join("")}</div>`;
    }

    return `
      <section class="minimap-card" id="spotMiniMapCard" data-noswipe="1">
        <div class="minimap-head">
          <h3>${esc(titleText)}</h3>
          ${sm && sm.bestArea ? `<span class="minimap-best">★ 核心区：${esc(sm.bestArea)}</span>` : ""}
        </div>
        <div class="minimap-stage" id="spotMiniStage">
          <canvas class="minimap-canvas" id="spotMiniCanvas"></canvas>
          <div class="minimap-overlay" id="spotMiniOverlay"></div>
          <div class="mm-bar">
            <div class="mm-seg" id="mmLayerSeg">
              <button type="button" class="active" data-mm-layer="swisstopo">swisstopo 地形</button>
              <button type="button" data-mm-layer="osm">OSM 街道</button>
              <button type="button" data-mm-layer="schematic">极简图</button>
            </div>
            <button type="button" class="mm-trail-btn" id="mmTrailBtn">➶ 徒步标</button>
          </div>
          <div class="mm-zoom">
            <button type="button" id="mmZoomIn" title="放大">+</button>
            <button type="button" id="mmZoomOut" title="缩小">−</button>
            <button type="button" id="mmReset" title="复位">⌖</button>
          </div>
          <div class="mm-scale" id="mmScale">200 m</div>
        </div>
        <div class="minimap-body">
          ${zoneNote ? `<p class="minimap-note"><strong>游玩动线：</strong>${linkTerms(zoneNote)}</p>` : ""}
          ${sm && sm.winterNote ? `<div class="minimap-winter">❄️ <strong>冬季 / 2月实玩贴士：</strong>${linkTerms(sm.winterNote)}</div>` : ""}
          ${stepsHtml}
        </div>
      </section>
    `;
  }

  function mountSpotMiniMap(node) {
    if (activeMiniMap) {
      activeMiniMap.destroy();
      activeMiniMap = null;
    }
    const stage = $("#spotMiniStage");
    if (!stage || !global.SpotMiniMap) return;
    const sm = SPOT_MAPS[node.id];
    const pois = sm && Array.isArray(sm.pois) ? sm.pois : [];

    activeMiniMap = new global.SpotMiniMap({
      wrap: stage,
      canvas: $("#spotMiniCanvas"),
      overlay: $("#spotMiniOverlay"),
      scaleEl: $("#mmScale"),
      pois,
      routeCoords: Array.isArray(node.route) ? node.route : null,
      lat: node.lat,
      lng: node.lng,
      zoom: (sm && sm.zoom) || Math.max(13.8, node.zoom || 14.2),
      onSelectPoi: (idx) => {
        $$(".poi-step").forEach((el, i) => el.classList.toggle("active", i === idx));
      },
    });

    const seg = $("#mmLayerSeg");
    if (seg) {
      seg.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-mm-layer]");
        if (!btn) return;
        $$("[data-mm-layer]", seg).forEach((b) => b.classList.toggle("active", b === btn));
        activeMiniMap.setLayer(btn.dataset.mmLayer);
      });
    }
    const trBtn = $("#mmTrailBtn");
    if (trBtn) {
      trBtn.addEventListener("click", () => {
        const next = !activeMiniMap.showTrails;
        trBtn.classList.toggle("active", next);
        activeMiniMap.setTrails(next);
      });
    }
    const zIn = $("#mmZoomIn"), zOut = $("#mmZoomOut"), rst = $("#mmReset");
    if (zIn) zIn.addEventListener("click", () => activeMiniMap.zoomBy(0.9));
    if (zOut) zOut.addEventListener("click", () => activeMiniMap.zoomBy(-0.9));
    if (rst) rst.addEventListener("click", () => activeMiniMap.reset());
  }

  /* ---------- City Must-Visit Local Shops ---------- */
  function matchCityShopsForNode(node) {
    if (!CITY_SHOPS.length || !node || node.kind === "root") return [];
    const exact = CITY_SHOPS.filter(
      (c) =>
        (c.matchNodes && c.matchNodes.includes(node.id)) ||
        (node.hub && (c.matchHubs || []).some((h) => node.hub.includes(h)))
    );
    if (exact.length) return exact;
    if (node.kind === "region") {
      return CITY_SHOPS.filter((c) => c.regionId === node.id);
    }
    return [];
  }

  function renderShopCard(shop, cityLabel) {
    const gUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(shop.name)}&query_place_id=&center=${shop.lat},${shop.lng}`;
    const coordUrl = `https://www.google.com/maps/search/?api=1&query=${shop.lat},${shop.lng}`;
    return `
      <article class="shop-card" data-hover-pin="${shop.id}">
        <div>
          <div class="shop-top">
            <div>
              <h4 class="shop-name">${esc(shop.name)}</h4>
              <div class="shop-area">${cityLabel ? esc(cityLabel) + " · " : ""}${esc(shop.area || "")}</div>
            </div>
            <span class="shop-cat">${esc(shop.cat)}</span>
          </div>
          <div class="shop-must" style="margin-top:8px"><strong>必买 / 招牌：</strong>${esc(shop.mustBuy)}</div>
          <p class="shop-why" style="margin-top:7px">${esc(shop.why)}</p>
        </div>
        <div class="shop-foot">
          <span>${esc(shop.tips || "周日多数店歇业，留意营业时间")}</span>
          <span style="display:inline-flex;gap:6px;flex-shrink:0">
            <button type="button" class="link-btn" data-fly-shop="${shop.lat},${shop.lng},${esc(shop.name)}">⌖ 地图</button>
            <a class="link-btn" href="${esc(coordUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">📍 导航</a>
          </span>
        </div>
      </article>
    `;
  }

  function renderContextualShops(node) {
    const groups = matchCityShopsForNode(node);
    if (!groups.length) return "";
    const first = groups[0];
    const shops = groups.flatMap((g) => g.shops.map((s) => ({ ...s, _city: g.city })));
    const shown = shops.slice(0, 6);
    return `
      <section class="shops-block">
        <div class="section-head" style="margin-top:0">
          <h2>🛍 ${esc(groups.map((g) => g.city).join(" / "))}必逛宝藏小店（${shops.length} 家）</h2>
          <small><button type="button" class="link-btn" data-nav="shops/${first.id}">查看全瑞小店总览 →</button></small>
        </div>
        ${first.areaTip ? `<div class="shops-area-tip"><strong>逛街片区贴士：</strong>${esc(first.areaTip)}</div>` : ""}
        <div class="shops-grid">
          ${shown.map((s) => renderShopCard(s, groups.length > 1 ? s._city : "")).join("")}
        </div>
      </section>
    `;
  }

  function renderShopsPage() {
    const cats = ["全部", "百年甜品", "手工巧克力", "奶酪与风物", "设计手作", "特色市集"];
    const cityTabs =
      `<button type="button" class="tag-pill${!shopFilter.city ? " active" : ""}" data-shop-city="">全部 ${CITY_SHOPS.length} 城</button>` +
      CITY_SHOPS.map(
        (c) =>
          `<button type="button" class="tag-pill${shopFilter.city === c.id ? " active" : ""}" data-shop-city="${c.id}">${esc(
            c.city
          )}</button>`
      ).join("");

    const catTabs = cats
      .map(
        (cat) =>
          `<button type="button" class="tag-pill${shopFilter.cat === cat ? " active" : ""}" data-shop-cat="${esc(
            cat
          )}">${esc(cat)}</button>`
      )
      .join("");

    const visibleCities = shopFilter.city
      ? CITY_SHOPS.filter((c) => c.id === shopFilter.city)
      : CITY_SHOPS;

    let totalShown = 0;
    const sections = visibleCities
      .map((cg) => {
        const list =
          shopFilter.cat === "全部"
            ? cg.shops
            : cg.shops.filter((s) => s.cat === shopFilter.cat);
        if (!list.length) return "";
        totalShown += list.length;
        return `
          <section class="shops-block">
            <div class="section-head" style="margin-top:0">
              <h2>${esc(cg.city)} · ${esc(cg.sub || "")}（${list.length} 家）</h2>
              <small><button type="button" class="link-btn" data-fly-shop="${cg.lat},${cg.lng},${esc(cg.city)}">⌖ 地图聚焦本城</button></small>
            </div>
            ${cg.areaTip ? `<div class="shops-area-tip">${esc(cg.areaTip)}</div>` : ""}
            <div class="shops-grid">${list.map((s) => renderShopCard(s, "")).join("")}</div>
          </section>
        `;
      })
      .join("");

    return `
      <div class="eyebrow">LOCAL SHOPS & CONFISERIES · 全瑞必逛宝藏小店</div>
      <h1 class="page-title">瑞士 14 城必逛百年甜品、手工巧克力、奶酪铺与设计小店</h1>
      <p class="page-sub">严选各地真实口碑老店与独立手作街区，点击任意城市或品类即可在左侧地图同步定位。</p>

      <div class="filter-group">
        <div class="filter-group-title">按城市 / 雪镇筛选</div>
        <div class="tag-list">${cityTabs}</div>
      </div>
      <div class="filter-group">
        <div class="filter-group-title">按小店品类筛选（当前匹配 ${totalShown} 家）</div>
        <div class="tag-list">${catTabs}</div>
      </div>

      ${sections || `<div class="highlights-box"><p style="margin:0">该城市下暂无此品类小店，切换「全部」查看全部推荐。</p></div>`}
    `;
  }

  /* ---------- Hotels (Marriott / Hilton Priority) & Curated Restaurants ---------- */
  function matchStaysForNode(node) {
    if (!STAYS_DINING.length || !node || node.kind === "root") return [];
    const exact = STAYS_DINING.filter(
      (c) =>
        (c.matchNodes && c.matchNodes.includes(node.id)) ||
        (node.hub && (c.matchHubs || []).some((h) => node.hub.includes(h)))
    );
    if (exact.length) return exact;
    if (node.kind === "region") {
      return STAYS_DINING.filter((c) => c.regionId === node.id);
    }
    return [];
  }

  function renderHotelPrices(h) {
    const p=h.priceEstimate;if(!p)return "";
    const R=global.SwissHotelRates,q=R.query(h.id);
    let ready=false;try{ready=!!R.endpoint(CFG.hotelRates?.endpoint);}catch(_){}
    return `<section class="hotel-prices" data-hotel-prices="${esc(h.id)}" aria-label="${esc(h.name)}房价参考">
      <strong>人工预算：CHF ${p.lowChf}–${p.highChf} / 间 / 晚</strong>
      <p>用于2027年2月行程预留，非查询到的可售报价；单人住第二间也按同区间保守计算。城市税、第三人及餐食差价另核。</p>
      <details><summary>公开价格基准 · 核对于 ${esc(p.checkedAt)}</summary><p>${esc(p.reference)}</p><p>${esc(p.terms)}</p><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">查看公开价格来源 ↗</a></details>
      <div class="hotel-price-controls"><label>湖区住宿 <select data-hotel-nights><option value="3">2/4–2/7 · 3晚</option><option value="4">2/4–2/8 · 4晚</option></select></label>
      <label>3位成人 <select data-hotel-rooms><option value="2">2间房（2＋1人）</option><option value="1">1间房（须准住3成人）</option></select></label></div>
      <p data-hotel-estimate>${esc(R.estimate(h,3,2))}</p>
      <div class="hotel-price-actions"><a data-hotel-booking class="link-btn" href="${esc(R.bookingUrl(h.name,q))}" target="_blank" rel="noopener noreferrer">去 Booking 查所选日期 ↗</a>
      ${ready?'<button type="button" class="link-btn" data-hotel-live>查询实时价</button>':'<span>站内实时价：尚未接通</span>'}</div>
      <p class="hotel-rate-status" data-hotel-result role="status" aria-live="polite">平台链接已带日期、3成人和房间数；进入后确认分房、房型、税费与取消条款。参考价不会自动改写全程住宿均价。</p>
    </section>`;
  }

  function hotelPriceSelection(box){
    return global.SwissHotelRates.query(box.dataset.hotelPrices,Number($('[data-hotel-nights]',box).value),Number($('[data-hotel-rooms]',box).value));
  }

  async function loadHotelRate(button){
    const box=button.closest('[data-hotel-prices]'),out=$('[data-hotel-result]',box),q=hotelPriceSelection(box);
    const ticket=Symbol();box._rateTicket=ticket;button.disabled=true;out.textContent='正在查询所选日期与实际人数…';
    try{
      const r=await global.SwissHotelRates.request(CFG.hotelRates?.endpoint,q);
      if(box._rateTicket!==ticket)return;
      const tax={included:'含已列税费',excluded:'另付税费',unknown:'税费未确认'}[r.taxStatus];
      out.textContent=`${r.status==='live'?'即时查询':'缓存报价'} · ${r.source} · 全部${q.occupancies.length}间房／全程 CHF ${r.totalChf.toFixed(2)}（${tax}）\n${r.roomDescription} · ${r.mealPlan}\n${r.cancellation} · ${r.taxes}\n查询于 ${new Date(r.queriedAt).toLocaleString('zh-CN')}；有效至 ${new Date(r.expiresAt).toLocaleString('zh-CN')}。最终以平台复核为准。`;
    }catch(_){if(box._rateTicket===ticket)out.textContent='本次未取得有效报价。请到 Booking 或酒店官网查询；人工预算仍可参考。';}
    finally{if(box._rateTicket===ticket)button.disabled=false;}
  }

  function renderHotelCard(h, cityLabel) {
    const bCls =
      h.group === "Marriott"
        ? "brand-marriott"
        : h.group === "Hilton"
        ? "brand-hilton"
        : "brand-local";
    const coordUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(h.name)}`;
    return `
      <article class="shop-card" data-hover-pin="${h.id}">
        <div>
          <div class="shop-top">
            <div>
              <h4 class="shop-name">${esc(h.name)}</h4>
              <div class="shop-area">${cityLabel ? esc(cityLabel) + " · " : ""}${esc(h.area || "")}</div>
            </div>
            <span class="brand-pill ${bCls}">${esc(h.brand || h.group)}</span>
          </div>
          <div style="margin-top:6px;display:flex;flex-wrap:wrap;align-items:center;gap:6px">
            ${h.priceEstimate ? `<span class="price-tag">人工预算区间见下方</span>` : h.priceChf ? `<span class="price-tag">预算参考 ${h.priceChf} CHF/间/晚（非指定日期报价）</span>` : `<span class="price-tag">指定日期三成人/两房待报价</span>`}
            ${h.pointsHint ? `<span class="pts-tag" style="margin-top:0">${esc(h.pointsHint)}</span>` : ""}
          </div>
          ${(h.offers||[]).map(o=>`<div class="hotel-prices"><strong>${esc(o.title)}</strong><p>${esc(o.text)}</p><a href="${esc(o.url)}" target="_blank" rel="noopener noreferrer">查优惠与条件 ↗</a></div>`).join("")}
          ${renderHotelPrices(h)}
          <p class="shop-why" style="margin-top:7px">${esc(h.why)}</p>
          <p class="hotel-verification">${esc(h.occupancyNote || "三成人入住须按可售房型和酒店书面确认，不以会员升级作为保证。")}</p>
          ${h.verification ? `<small>${esc(h.verification.status)} · ${esc(h.verification.checkedAt || "")} ${h.verification.url ? `<a href="${esc(h.verification.url)}" target="_blank" rel="noopener noreferrer">查官方来源</a>` : ""}</small>` : ""}
        </div>
        <div class="shop-foot">
          <span>${esc(h.tips || "")}</span>
          <span style="display:inline-flex;gap:6px;flex-shrink:0">
            ${Number.isFinite(h.lat)&&Number.isFinite(h.lng)?`<button type="button" class="link-btn" data-fly-shop="${h.lat},${h.lng},${esc(h.name)}">⌖ 地图</button>`:""}
            <a class="link-btn" href="${esc(coordUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">📍 导航</a>
          </span>
        </div>
      </article>
    `;
  }

  function renderRestaurantCard(r, cityLabel) {
    const coordUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.name+" "+(r.area||"Switzerland"))}`;
    return `
      <article class="shop-card" data-hover-pin="${r.id}">
        <div>
          <div class="shop-top">
            <div>
              <h4 class="shop-name">${esc(r.name)}</h4>
              <div class="shop-area">${cityLabel ? esc(cityLabel) + " · " : ""}${esc(r.area || "")}</div>
            </div>
            <span class="price-tag">${r.priceEstimate?`人均预算 CHF ${r.priceEstimate.lowChf}–${r.priceEstimate.highChf}`:`人均 ~${r.priceChf || 40} CHF`}</span>
          </div>
          <div class="shop-must" style="margin-top:7px"><strong>点菜参考（${esc(r.tier)}）：</strong>${esc(r.dishes)}</div>
          <p class="shop-why" style="margin-top:7px">${esc(r.why)}</p>
          ${r.priceEstimate?`<p class="hotel-verification">人工规划预留，非菜单报价；${esc(r.priceEstimate.scope)}。</p>`:""}
          ${r.hours?`<p class="hotel-verification"><strong>营业与厨房：</strong>${esc(r.hours)}</p>`:""}
          ${r.verification?`<small>${esc(r.verification.status)} · ${esc(r.verification.checkedAt)} <a href="${esc(r.verification.url)}" target="_blank" rel="noopener noreferrer">官网菜单 / 订位 ↗</a></small>`:""}
        </div>
        <div class="shop-foot">
          <span>${esc(r.tips || "")}</span>
          <span style="display:inline-flex;gap:6px;flex-shrink:0">
            ${Number.isFinite(r.lat)&&Number.isFinite(r.lng)?`<button type="button" class="link-btn" data-fly-shop="${r.lat},${r.lng},${esc(r.name)}">⌖ 地图</button>`:""}
            <a class="link-btn" href="${esc(coordUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">📍 导航</a>
          </span>
        </div>
      </article>
    `;
  }

  function renderContextualStaysDining(node) {
    const groups = matchStaysForNode(node);
    if (!groups.length) return "";
    const first = groups[0];
    const hotels = groups.flatMap((g) => (g.hotels || []).map((h) => ({ ...h, _city: g.city }))).slice(0, 7);
    const rests = groups.flatMap((g) => (g.restaurants || []).map((r) => ({ ...r, _city: g.city }))).slice(0, 7);
    const cityTitle = groups.map((g) => g.city).join(" / ");
    return `
      <section class="shops-block">
        <div class="section-head" style="margin-top:0">
          <h2>🏨 ${esc(cityTitle)}精选酒店（万豪 / 希尔顿优先）& 🍽 必吃餐厅</h2>
          <small><button type="button" class="link-btn" data-nav="stays/${first.id}">查看全瑞 ${STAYS_DINING.length} 城住·吃总览 →</button></small>
        </div>
        ${first.chainNote ? `<div class="shops-area-tip"><strong>万豪 / 希尔顿布局说明：</strong>${esc(first.chainNote)}</div>` : ""}
        ${hotels.length ? `<div class="filter-group-title" style="margin-top:4px">推荐落脚酒店</div><div class="shops-grid" style="margin-bottom:14px">${hotels.map((h) => renderHotelCard(h, groups.length > 1 ? h._city : "")).join("")}</div>` : ""}
        ${rests.length ? `<div class="filter-group-title">人气与高性价比餐厅</div><div class="shops-grid">${rests.map((r) => renderRestaurantCard(r, groups.length > 1 ? r._city : "")).join("")}</div>` : ""}
      </section>
    `;
  }

  function renderStaysPage() {
    const cityTabs =
      `<button type="button" class="tag-pill${!stayFilter.city ? " active" : ""}" data-stay-city="">全部 ${STAYS_DINING.length} 城</button>` +
      STAYS_DINING.map(
        (c) =>
          `<button type="button" class="tag-pill${stayFilter.city === c.id ? " active" : ""}" data-stay-city="${c.id}">${esc(c.city)}</button>`
      ).join("");

    const groupOpts = [
      ["全部", "全部酒店"],
      ["Marriott", "万豪 Bonvoy 系"],
      ["Hilton", "希尔顿 / SLH 系"],
      ["Local", "当地交通精选"],
    ];
    const groupTabs = groupOpts
      .map(
        ([v, l]) =>
          `<button type="button" class="tag-pill${stayFilter.group === v ? " active" : ""}" data-stay-group="${v}">${l}</button>`
      )
      .join("");

    const tierTabs = ["全部", "高性价比", "地道正餐", "景观/名店"]
      .map(
        (t) =>
          `<button type="button" class="tag-pill${stayFilter.tier === t ? " active" : ""}" data-stay-tier="${t}">${
            t === "全部" ? "全部餐厅档次" : t
          }</button>`
      )
      .join("");

    const visible = stayFilter.city
      ? STAYS_DINING.filter((c) => c.id === stayFilter.city)
      : STAYS_DINING;

    const sections = visible
      .map((cg) => {
        const hs =
          stayFilter.group === "全部"
            ? cg.hotels || []
            : (cg.hotels || []).filter((h) => h.group === stayFilter.group);
        const rs =
          stayFilter.tier === "全部"
            ? cg.restaurants || []
            : (cg.restaurants || []).filter((r) => r.tier === stayFilter.tier);
        if (!hs.length && !rs.length) return "";
        return `
          <section class="shops-block">
            <div class="section-head" style="margin-top:0">
              <h2>${esc(cg.city)} · ${esc(cg.sub || "")}</h2>
              <small><button type="button" class="link-btn" data-nav="plan">去算住宿餐饮总预算 →</button></small>
            </div>
            ${cg.chainNote ? `<div class="shops-area-tip"><strong>万豪 / 希尔顿选房贴士：</strong>${esc(cg.chainNote)}</div>` : ""}
            ${cg.diningNote ? `<div class="shops-area-tip"><strong>湖区吃饭怎么选：</strong>${esc(cg.diningNote)}</div>` : ""}
            ${hs.length ? `<div class="filter-group-title">🏨 精选酒店（${hs.length} 家）</div><div class="shops-grid" style="margin-bottom:14px">${hs.map((h) => renderHotelCard(h, "")).join("")}</div>` : ""}
            ${rs.length ? `<div class="filter-group-title">🍽 精选餐厅（${rs.length} 家）</div><div class="shops-grid">${rs.map((r) => renderRestaurantCard(r, "")).join("")}</div>` : ""}
          </section>
        `;
      })
      .join("");

    return `
      <div class="eyebrow">HOTELS & DINING · 万豪/希尔顿酒店与美食指南</div>
      <h1 class="page-title">全瑞 ${STAYS_DINING.length} 城酒店与餐饮候选</h1>
      <p class="page-sub">品牌参与情况与具体房型分开核验。Thun/Spiez新增酒店已补公开价格基准与人工预算区间；其他酒店保留旧版预算参考。均未取得2027年2月三成人实时可售报价，积分数也不是保证兑换价。以各卡片官方来源、实际日期和入住人数查询为准。</p>

      <div class="filter-group">
        <div class="filter-group-title">按城市 / 度假区筛选</div>
        <div class="tag-list">${cityTabs}</div>
      </div>
      <div class="filter-group">
        <div class="filter-group-title">按酒店集团筛选</div>
        <div class="tag-list">${groupTabs}</div>
      </div>
      <div class="filter-group">
        <div class="filter-group-title">按餐厅价位筛选</div>
        <div class="tag-list">${tierTabs}</div>
      </div>

      ${sections || `<div class="highlights-box"><p style="margin:0">该筛选条件下暂无匹配酒店或餐厅，切换「全部」查看该城精选。</p></div>`}
    `;
  }

  function renderWinterReview() {
    const r=CFG.review; if (!r) return "";
    return `<section class="review-box winter-review"><h2>2027年2月：已复核与待决定</h2><p>${esc(r.intro)}</p><p><strong>我的取舍：</strong>${esc(r.recommendation)}</p><p>${esc(r.carnival)}</p><p>${esc(r.weather)}</p><details><summary>基地选择与官方核验来源（${esc(r.date)}）</summary><p>${esc(r.weekend)}</p><ul>${r.sources.map(x=>`<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a></li>`).join("")}</ul></details></section>`;
  }

  const familyChoices = new Map();
  function familyPreset(family, plan) {
    const active=CFG.presets.find(p=>p.id===plan.presetId && p.familyId===family.id);
    return active || CFG.presets.find(p=>p.id===familyChoices.get(family.id)) || CFG.presets.find(p=>p.id===family.defaultPresetId);
  }
  function renderLakeBaseReview() {
    const r=CFG.planOptions?.lakeBaseReview;if(!r)return "";
    return `<section class="review-box"><h2>${esc(r.title)}</h2><p>${esc(r.recommendation)}</p><p>${esc(r.tradeoff)}</p><button type="button" class="btn" data-nav="stays/thun-spiez">比较Thun / Spiez酒店与餐厅</button><details><summary>站距、三成人与冬季限制</summary><ul>${r.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul><ul>${r.sources.map(x=>`<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a></li>`).join('')}</ul></details></section>`;
  }
  function renderTripOptions(plan, rows) {
    const refs=CFG.routeFamilies.map(f=>familyPreset(f,plan));
    const meta=CFG.planOptions;
    if (!meta || !refs.length) return "";
    return `<section class="reference-plans" aria-labelledby="tripOptionsTitle">
      <h2 id="tripOptionsTitle">三个主方案 · 卡片内选分支</h2>
      <p>${esc(meta.intro)}</p>
      <p class="budget-scope">下拉选择会应用完整分支，更新日序、交通和预算。要保留当前自定义编辑，请先点“+ 新建方案”。分支是替换，不是增加酒店。</p>
      <div class="reference-grid">${refs.map(pr=>{
        const family=CFG.routeFamilies.find(f=>f.id===pr.familyId);
        const info=pr.referenceInfo || pr.overviewInfo || {};
        const hotels=(info.hotelIds||[]).map(id=>meta.hotels.find(h=>h.id===id)).filter(Boolean);
        return `<article class="reference-card${plan.presetId===pr.id?' active':''}" data-route-family="${esc(family.id)}">
          <span class="preset-badge">最多${pr.hotelCount}家酒店</span><h3>${esc(family.title)}</h3><p class="hotel-count">${esc(pr.transitTag)}</p><p>${esc(pr.desc)}</p>
          <div class="route-branch-controls">${[['base','住宿基地',family.baseChoices],['summit','雪山日',family.summitChoices],['branch','玩法分支',family.branchChoices]].map(([key,label,choices])=>`<label for="${esc(family.id)}-${key}">${label}<select id="${esc(family.id)}-${key}" data-family-option="${esc(family.id)}" data-family-key="${key}">${choices.map(c=>`<option value="${esc(c.id)}"${pr[key+'Key']===c.id?' selected':''}>${esc(c.label)}</option>`).join('')}</select></label>`).join('')}</div><p class="branch-summary"><strong>当前分支：</strong>${esc(pr.baseLabel)} · ${esc(pr.summitLabel)} · ${esc(pr.branchLabel)}</p><p class="preset-stay">${esc(pr.stayPlan)}</p><p class="budget-scope">${esc(pr.hotelRule)}</p>
          <p><strong>能看到：</strong>${(info.scenes||[]).map(esc).join('；')}。</p>
          ${info.warning?`<p class="reference-condition">${esc(info.warning)}</p>`:""}
          <details><summary>看逐日安排、替换玩法与酒店参考</summary>
            <ol class="reference-preview">${pr.daysPlan.map(d=>`<li><strong>${esc(d.date)} · ${esc(d.title||d.hub)}</strong><span>${esc(d.scenery||(d.stops||[]).map(id=>NODES.get(id)?.name||id).join('、')||d.rainBackup||'')}</span></li>`).join('')}</ol>
            ${(info.focuses||[]).map(f=>`<p><strong>${esc(f.label)}：</strong>${esc(f.scenery)} ${esc(f.gate)}</p>`).join('')}
            ${hotels.length?`<div class="reference-hotel-snapshots"><strong>2026-12-22酒店查询快照（历史参考）</strong><p>以下是当时3成人一间适用房型、两晚合计；与预算默认2间房不可直接比较。当前房态、加床、早餐、取消条款和会员价须重新查询，不自动套入本页预算。</p>${hotels.map(h=>`<p><a href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">${esc(h.name)}</a> · ${esc(h.dates)} · 当时${esc(h.price)}<br>${esc(h.basis)}<br>${esc(h.location)}</p>`).join('')}</div>`:''}
            ${info.origin?`<p class="budget-scope">${esc(info.origin)} 酒店未预订；历史取消期限不作为新订单条款。</p>`:""}
          </details>
          <button type="button" class="btn reference-load" data-load-preset="${esc(pr.id)}">载入当前分支</button>
        </article>`;
      }).join('')}</div>
      <details class="reference-comparison"><summary>比较全部${refs.length}套方案的预算</summary>
        <p>使用当前${budgetOpts.adults}成人 / ${budgetOpts.hotelRooms}间房、相同酒店均价和餐饮参数；不代表酒店已报价。普通铁路为逐段预算预留。</p>
        <div class="compare-5-wrap" data-noswipe="1"><div class="reference-table-scroll"><table class="compare-5-table"><thead><tr><th>行程方案</th><th>住宿与移动</th><th>铁路卡比较</th><th>全员预估（含住吃）</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      </details>
    </section>`;
  }

  /* ---------- Live Trip Budget Calculator Panel (Inside #plan) ---------- */
  function renderBudgetPanel(plan) {
    if (!global.SwissBudget) return "";
    const b = global.SwissBudget.computeTripBudget({
      plan,
      cfg: CFG,
      getNode: (id) => NODES.get(id),
      ...budgetOpts,
    });
    const fx = b.fxRate;
    const toRmb = (chf) => Math.round(chf * fx).toLocaleString();
    const fmtC = (chf) => Math.round(chf).toLocaleString();

    const passCards = [
      {
        id: "stp",
        title: `瑞士旅行通票 (${b.stpTier.label})`,
        perAdult: b.stpTotalPerAdult,
        group: b.stpGroupTotal,
        sub: `通票 ${b.stpBasePerAdult} + 折后景点/订座 ${Math.round(b.attrStpPerAdult)} CHF/人（仅适用网络内交通及参与博物馆，额外费另计）`,
      },
      {
        id: "hf",
        title: `瑞士半价卡 (150 CHF) + 按适用范围购票`,
        perAdult: b.hfTotalPerAdult,
        group: b.hfGroupTotal,
        sub: `半价卡 150 + 折后铁路 ${b.railHfPerAdult} + 折后景点 ${Math.round(b.attrHfPerAdult)} CHF/人${
          budgetOpts.supersaverDiscount ? "（含部分可用铁路再省20%的假设）" : ""
        }`,
      },
      {
        id: "raw",
        title: "不办任何卡（原价裸买）",
        perAdult: b.rawTotalPerAdult,
        group: b.rawGroupTotal,
        sub: `原价铁路 ${b.railFullPerAdult} + 原价景点 ${Math.round(b.attrFullPerAdult)} CHF/人`,
      },
    ];

    const railRows = b.railLegs
      .map(
        (l) => `
        <tr>
          <td>${esc(l.label)}</td>
          <td>${l.estimated ? "估算预留" : "运营方票价"}</td>
          <td>${l.full} CHF</td>
          <td style="color:var(--spruce);font-weight:700">${l.stp} CHF</td>
          <td>${l.hf} CHF</td>
        </tr>
      `
      )
      .join("");

    const attrRows = b.attractionItems
      .map(
        (x) => `
        <tr>
          <td>D${x.day} · ${esc(x.name)}</td>
          <td>${x.full} CHF</td>
          <td style="${x.stp === 0 ? "color:var(--spruce);font-weight:700" : ""}">${x.stp === 0 ? "免费" : x.stp + " CHF"}</td>
          <td>${x.hf === 0 ? "免费" : x.hf + " CHF"}</td>
          <td>${esc(x.note)}</td>
        </tr>
      `
      )
      .join("");

    return `
      <section class="budget-panel" id="budgetPanel" data-noswipe="1">
        <div class="budget-head">
          <h2>💰 铁路 + 景点 + 餐饮 + 住宿 · 预算估算器</h2>
          <small>按当前行程实时核算（${b.totalDays}个日期 / ${b.totalNights}晚；汇率为手动假设1 CHF ≈ ¥${fx.toFixed(2)}；不含国际机票）</small>
        </div>

        <div class="budget-controls">
          <div class="field">
            <label for="bAdults">成人人数</label>
            <select id="bAdults">
              ${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}"${budgetOpts.adults === n ? " selected" : ""}>${n} 位成人</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="bKids">6–15岁儿童（资格/门票另核）</label>
            <select id="bKids">
              ${[0, 1, 2, 3].map((n) => `<option value="${n}"${budgetOpts.kids === n ? " selected" : ""}>${n} 位儿童</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="bDining">餐饮档次（人均/天）</label>
            <select id="bDining">
              <option value="55"${budgetOpts.diningTier === 55 ? " selected" : ""}>省钱超市+简餐 (~55 CHF)</option>
              <option value="95"${budgetOpts.diningTier === 95 ? " selected" : ""}>均衡经典馆子 (~95 CHF)</option>
              <option value="150"${budgetOpts.diningTier === 150 ? " selected" : ""}>品质正餐+甜品 (~150 CHF)</option>
            </select>
          </div>
          <div class="field">
            <label for="bRooms">酒店房间数</label>
            <select id="bRooms">
              ${[1, 2, 3, 4].map((n) => `<option value="${n}"${budgetOpts.hotelRooms === n ? " selected" : ""}>${n} 间房</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="bNightly">酒店均价 (CHF/间/晚)</label>
            <input type="number" id="bNightly" min="0" max="2000" step="20" value="${budgetOpts.hotelNightlyChf}">
          </div>
          <div class="field">
            <label for="bPtsNights">积分抵扣房晚数（间夜）</label>
            <select id="bPtsNights">
              ${Array.from({ length: b.totalNights * budgetOpts.hotelRooms + 1 }, (_, i) => i)
                .map((n) => `<option value="${n}"${budgetOpts.pointsNights === n ? " selected" : ""}>${n === 0 ? "不抵扣 (0晚)" : `积分换 ${n} 间夜免房费`}</option>`)
                .join("")}
            </select>
          </div>
          <div class="field"><label for="bCityTax">城市税预留 (CHF/人/晚)</label><input id="bCityTax" type="number" min="0" max="30" step="0.5" value="${budgetOpts.cityTaxPerNight}"></div>
          <div class="field"><label for="bOther">其他全员费用预留 (CHF)</label><input id="bOther" type="number" min="0" max="10000" step="10" value="${budgetOpts.otherChf}"></div>
          <div class="field"><label for="bBuffer">机动预留 (%)</label><input id="bBuffer" type="number" min="0" max="100" value="${budgetOpts.contingencyPct}"></div>
          <div class="field"><label for="bFx">手动汇率 CHF → CNY</label><input id="bFx" type="number" min="0.01" max="100" step="0.01" value="${budgetOpts.fxRate}"></div>
          <div class="budget-checks">
            <label><input type="checkbox" id="bSupersaver"${budgetOpts.supersaverDiscount ? " checked" : ""}> 敏感性情景：可用铁路段早鸟价再省20%（不保证有票）</label>
            <label><input type="checkbox" id="bFirstClass"${budgetOpts.firstClass ? " checked" : ""}> 全程升一等座（1st Class）</label>
          </div>
        </div>

        <div class="filter-group-title" style="margin-bottom:8px">
          🚆 铁路 + 景点门票三方自动比价（点击切换计入总预算 · 相比裸买人均立省 <strong>${Math.round(b.savedVsRawPerAdult)} CHF ≈ ¥${toRmb(b.savedVsRawPerAdult)}</strong>）
        </div>
        <div class="pass-compare-grid">
          ${passCards
            .map(
              (c) => `
            <button type="button" class="pass-opt${b.activePass === c.id ? " selected" : ""}${
                b.bestStrategy === c.id ? " best-win" : ""
              }" data-pick-pass="${c.id}">
              <div class="pass-opt-title">${esc(c.title)}</div>
              <div class="pass-opt-num">${fmtC(c.perAdult)} CHF <small style="font-size:11.5px;font-weight:400">/成人</small></div>
              <div class="pass-opt-sub">全员 ${fmtC(c.group)} CHF（≈ ¥${toRmb(c.group)}）<br>${esc(c.sub)}</div>
            </button>
          `
            )
            .join("")}
        </div>

        <div class="budget-kpi-grid">
          <div class="bkpi">
            <small>交通 + 景点门票（${b.activePass === "stp" ? "按通票" : b.activePass === "hf" ? "按半价卡" : "按原价"}）</small>
            <strong>${fmtC(b.activeTransAttr)} CHF</strong>
            <span>≈ ¥${toRmb(b.activeTransAttr)}</span>
          </div>
          <div class="bkpi">
            <small>餐饮与咖啡甜品（${b.totalDays}天）</small>
            <strong>${fmtC(b.diningGroup)} CHF</strong>
            <span>≈ ¥${toRmb(b.diningGroup)}</span>
          </div>
          <div class="bkpi">
            <small>酒店房费（${b.paidNights}间夜付费${b.pointsNights ? ` / ${b.pointsNights}间夜积分` : ""}）</small>
            <strong>${fmtC(b.hotelGroup)} CHF</strong>
            <span>≈ ¥${toRmb(b.hotelGroup)}</span>
          </div>
          <div class="bkpi total">
            <small>全员预估总花费（${b.adults}大${b.kids ? b.kids + "小" : ""}）</small>
            <strong>${fmtC(b.grandTotalChf)} CHF</strong>
            <span>≈ <strong>¥${b.grandTotalRmb.toLocaleString()}</strong>（人均 ¥${b.perPersonRmb.toLocaleString()}）</span>
          </div>
        </div>

        <p class="budget-scope">城市税预留 ${b.cityTaxGroup} CHF + 其他费用 ${b.otherGroup} CHF（保险、通信、储物柜、加床等按实际改填；未自动连接签证/酒店账单）+ 机动预留 ${b.contingencyGroup} CHF 已计入总额。积分只抵房费，不默认抵城市税。酒店均价不是三成人实时报价。</p>
        <details class="review-box" ${b.incomplete ? "open" : ""}><summary>${b.incomplete ? "存在未计价项目：当前只是已计项目小计" : "预算口径与待确认条件"}</summary><ul>${b.warnings.map(w=>`<li>${esc(w)}</li>`).join("")}</ul></details>
        <details class="budget-details">
          <summary>📋 展开查看：逐程 SBB 铁路票价明细（${b.railLegs.length} 程）& 逐景点缆车门票比价表（${b.attractionItems.length} 项）</summary>
          <div class="budget-details-body">
            <table class="techo-table" style="margin-bottom:12px">
              <caption>一、逐段交通账本：预算预留与运营方票价分开</caption>
              <thead><tr><th>路段</th><th>价格性质</th><th>裸买原价</th><th>瑞士旅行通票</th><th>半价卡实付</th></tr></thead>
              <tbody>
                ${railRows}
                <tr style="font-weight:700;background:var(--paper-2)">
                  <td>铁路单人小计</td><td>—</td><td>${b.railFullPerAdult} CHF</td><td style="color:var(--spruce)">${b.railStpPerAdult} CHF</td><td>${b.railHfPerAdult} CHF</td>
                </tr>
              </tbody>
            </table>
            <table class="techo-table">
              <caption>二、景点门票、登山缆车与观光列车单人比价</caption>
              <thead><tr><th>行程景点</th><th>原价</th><th>通票实付</th><th>半价卡实付</th><th>折扣规则说明</th></tr></thead>
              <tbody>
                ${attrRows}
                <tr style="font-weight:700;background:var(--paper-2)">
                  <td>景点/缆车单人小计</td><td>${Math.round(b.attrFullPerAdult)} CHF</td><td>${Math.round(b.attrStpPerAdult)} CHF</td><td>${Math.round(b.attrHfPerAdult)} CHF</td><td>不含通票本金(${b.stpBasePerAdult})与半价卡本金(150)</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>
    `;
  }

  /* ---------- Render Helpers ---------- */
  function renderBreadcrumbs(node) {
    if (!node || !node._path || node._path.length <= 1) return "";
    const parts = node._path.map((pid, idx) => {
      const n = NODES.get(pid);
      const isLast = idx === node._path.length - 1;
      if (isLast) return `<span>${esc(n.name)}</span>`;
      return `<button type="button" class="crumb-btn" data-nav="${pid}">${esc(n.name)}</button><span class="crumb-sep">/</span>`;
    });
    return `<nav class="crumbs" aria-label="面包屑导航">${parts.join("")}</nav>`;
  }

  function renderTags(tagIds, clickable = true) {
    if (!tagIds || !tagIds.length) return "";
    const pills = tagIds
      .map((tid) => {
        const t = CFG.tags[tid];
        if (!t) return "";
        const extra = tid === "stp-free" ? " pass-free" : "";
        if (clickable) {
          return `<button type="button" class="tag-pill${extra}" data-filter-tag="${tid}">${t.icon} ${esc(t.label)}</button>`;
        }
        return `<span class="tag-pill${extra}">${t.icon} ${esc(t.label)}</span>`;
      })
      .join("");
    return `<div class="tag-list">${pills}</div>`;
  }

  function renderRatings(r) {
    if (!r) return "";
    const dots = (val, cls) =>
      Array.from({ length: 5 }, (_, i) => `<span class="rdot${i < val ? " " + cls : ""}"></span>`).join("");
    return `
      <div class="rating-strip">
        <div class="rating-item"><small>风景指数</small><div class="rating-dots">${dots(r.scenic || 4, "on")}</div></div>
        <div class="rating-item"><small>体力需求</small><div class="rating-dots">${dots(r.effort || 1, "on-green")}</div></div>
        <div class="rating-item"><small>旺季人流</small><div class="rating-dots">${dots(r.crowd || 3, "on-blue")}</div></div>
      </div>
    `;
  }

  function renderSeasonStrip(months) {
    if (!months || !months.length) return "";
    const set = new Set(months);
    const boxes = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return `<span class="m-box${set.has(m) ? " best" : ""}">${m}</span>`;
    }).join("");
    return `<div class="season-strip" title="绿色为推荐造访月份">${boxes}</div>`;
  }

  function renderInfoGrid(node) {
    if (!node.info) return "";
    const order = ["elevation", "distance", "duration", "hours", "ticket", "pass", "transit", "tips"];
    const cells = [];
    for (const k of order) {
      if (!node.info[k]) continue;
      const wide = k === "transit" || k === "tips" || k === "pass" || k === "distance" ? " wide" : "";
      cells.push(`
        <div class="info-cell${wide}">
          <span class="info-k">${esc(CFG.infoLabels[k] || k)}</span>
          <span class="info-v">${linkTerms(node.info[k])}</span>
        </div>
      `);
    }
    if (node.season && node.season.length) {
      cells.push(`
        <div class="info-cell wide">
          <span class="info-k">推荐月份（1–12月）</span>
          ${renderSeasonStrip(node.season)}
        </div>
      `);
    }
    return `<div class="info-grid">${cells.join("")}</div>`;
  }

  function renderTable(tbl) {
    if (!tbl) return "";
    const ths = tbl.headers.map((h) => `<th>${esc(h)}</th>`).join("");
    const trs = tbl.rows
      .map((row) => `<tr>${row.map((c) => `<td>${linkTerms(c)}</td>`).join("")}</tr>`)
      .join("");
    return `
      <div class="table-wrap" data-noswipe="1">
        <table class="techo-table">
          ${tbl.caption ? `<caption>${esc(tbl.caption)}</caption>` : ""}
          <thead><tr>${ths}</tr></thead>
          <tbody>${trs}</tbody>
        </table>
        ${tbl.note ? `<div class="table-note">${linkTerms(tbl.note)}</div>` : ""}
      </div>
    `;
  }

  function renderNodeCard(n) {
    const canSave = n.kind === "spot" || n.kind === "train";
    const saved = canSave && planner.isSaved(n.id);
    const photo = PHOTOS[n.id];
    const kindLabel =
      n.kind === "region"
        ? n.badge || "大区"
        : n.kind === "dest"
        ? `分卷 · ${(n.children || []).length} 条目`
        : n.kind === "train"
        ? (n.tags || []).includes("longhike")
          ? "长线徒步"
          : "观光列车"
        : n.kind === "article"
        ? "百科 / 攻略"
        : (n.info && n.info.elevation) || "精选景点";
    const footLeft =
      n.kind === "region"
        ? `${collectAllLeaves(n).length} 条收录`
        : n.kind === "dest"
        ? `基地：${n.hub || "区域内"}`
        : n.duration
        ? `建议 ${global.SwissUtils.formatMin(n.duration)}`
        : "点击翻阅";

    const thumbHtml =
      photo && photo.src
        ? `<div class="card-thumb-wrap"><img class="card-thumb" src="${esc(photo.src)}" alt="${esc(n.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.remove()"></div>`
        : "";

    return `
      <article class="node-card" data-nav="${n.id}" data-hover-pin="${n.id}" style="--accent:${n._regionColor || "#2f607d"}">
        <div>
          ${thumbHtml}
          <div class="card-top">
            <div>
              <div class="card-kicker">${esc(kindLabel)}</div>
              <h3 class="card-title">${esc(n.name)}</h3>
            </div>
            ${
              canSave
                ? `<button type="button" class="card-save-btn${saved ? " saved" : ""}" data-toggle-save="${n.id}" title="${
                    saved ? "移出我的手帖清单" : "加入我的手帖清单"
                  }">${saved ? "✓" : "+"}</button>`
                : ""
            }
          </div>
          ${n.sub ? `<div class="card-sub">${esc(n.sub)}</div>` : ""}
          ${n.lead ? `<p class="card-lead">${esc(n.lead)}</p>` : ""}
        </div>
        <div class="card-foot">
          <span>${esc(footLeft)}</span>
          <span>翻阅 →</span>
        </div>
      </article>
    `;
  }

  /* ---------- Page Views ---------- */
  function renderBookNode(node) {
    const canSave = node.kind === "spot" || node.kind === "train";
    const saved = canSave && planner.isSaved(node.id);

    let html = renderBreadcrumbs(node);

    html += `
      <div class="hero-card">
        ${buildHeroMedia(node)}
        <div class="hero-body">
          <div class="eyebrow">${esc(node.badge || node._regionName || CFG.eyebrow)}</div>
          <h1 class="page-title">${esc(node.name)}</h1>
          ${node.sub ? `<div class="page-sub">${esc(node.sub)}</div>` : ""}
          ${node.lead ? `<p class="page-lead">${linkTerms(node.lead)}</p>` : ""}
          ${renderTags(node.tags, true)}
          ${
            canSave
              ? `<div class="action-row">
                  <button type="button" class="btn ${saved ? "btn-saved" : "btn-primary"}" data-toggle-save="${node.id}">
                    ${saved ? "✓ 已加入手帖清单" : "+ 加入我的手帖清单"}
                  </button>
                  <button type="button" class="btn" id="focusMapBtn">⌖ 地图居中定位</button>
                </div>`
              : ""
          }
          ${renderTravelLinks(node)}
          ${node.winterReview ? `<div class="winter-fact"><strong>二月出行核验 · ${esc(node.winterReview.date)}</strong><p>${esc(node.winterReview.note)}</p><a href="${esc(node.winterReview.url)}" target="_blank" rel="noopener noreferrer">查看运营方/旅游局来源</a></div>` : ""}
        </div>
      </div>
    `;

    // Root quick launchers & separated Regions vs 5 Special Encyclopedias
    if (node.kind === "root") {
      const geoRegions = node.children.filter((c) => !SPECIAL_IDS.has(c.id));
      const specials = node.children.filter((c) => SPECIAL_IDS.has(c.id));
      const totalSpots = Array.from(NODES.values()).filter((n) => n.kind === "spot").length;

      html += `
        <div class="quick-strip">
          <button type="button" class="quick-tile" data-nav="filter">
            <strong>◈ 四季时令 & 标签筛选</strong>
            <small>按月份、体力、通票筛选 ${totalSpots}+ 地点</small>
          </button>
          <button type="button" class="quick-tile" data-nav="trains-special">
            <strong>⊶ 八大观光列车与通票</strong>
            <small>全境 8 条列车轨迹 + 交通卡避坑表</small>
          </button>
          <button type="button" class="quick-tile" data-nav="longhikes-special">
            <strong>⟿ Via Alpina 长线徒步</strong>
            <small>穿越瑞士 1 号线、沃克尔高线与步道表</small>
          </button>
          <button type="button" class="quick-tile" data-nav="plan">
            <strong>✦ 2月首刷 4 套方案 & 行程</strong>
            <small>只住2酒店懒人版 · 全景版 · 列车环游</small>
          </button>
          <button type="button" class="quick-tile" data-nav="stays">
            <strong>🏨 万豪/希尔顿 & 必吃餐厅</strong>
            <small>${STAYS_DINING.length} 城酒店候选 + 人均餐饮参考</small>
          </button>
          <button type="button" class="quick-tile" data-nav="shops">
            <strong>🛍 14 城必逛宝藏小店</strong>
            <small>百年甜品、手工巧克力、奶酪铺与设计店</small>
          </button>
          <button type="button" class="quick-tile" data-nav="winter-rain-backups">
            <strong>☁ 2月雨雪/大雾天备选库</strong>
            <small>按驻地秒查温泉、古堡、室内馆平替</small>
          </button>
        </div>
      `;

      if (node.body && node.body.length) {
        html += `<div class="prose">${node.body.map((p) => `<p>${linkTerms(p)}</p>`).join("")}</div>`;
      }
      if (node.highlights && node.highlights.length) {
        html += `
          <div class="highlights-box">
            <h3>✦ 完整百科版使用指南</h3>
            <ul>${node.highlights.map((h) => `<li>${linkTerms(h)}</li>`).join("")}</ul>
          </div>
        `;
      }

      html += `
        <div class="section-head">
          <h2>八大地理风物卷（含勃朗峰与列支敦士登）</h2>
          <small>共 ${geoRegions.length} 卷 · ${totalSpots} 处精选景点</small>
        </div>
        <div class="cards-grid">${geoRegions.map(renderNodeCard).join("")}</div>

        <div class="section-head">
          <h2>五大深度专题与风物小辞典</h2>
          <small>观光火车 · 长线徒步 · 美食 · 动植物 · 地质</small>
        </div>
        <div class="cards-grid">${specials.map(renderNodeCard).join("")}</div>
      `;
      return html;
    }

    html += renderRatings(node.rating);
    html += renderSpotMiniMapBlock(node);
    html += renderInfoGrid(node);

    if (node.body && node.body.length) {
      html += `<div class="prose">${node.body.map((p) => `<p>${linkTerms(p)}</p>`).join("")}</div>`;
    }

    if (node.table) {
      html += renderTable(node.table);
    }

    if (node.highlights && node.highlights.length) {
      html += `
        <div class="highlights-box">
          <h3>✦ 手帖备忘与亮点</h3>
          <ul>${node.highlights.map((h) => `<li>${linkTerms(h)}</li>`).join("")}</ul>
        </div>
      `;
    }

    if (Array.isArray(node.children) && node.children.length) {
      const secTitle =
        node.kind === "region"
          ? SPECIAL_IDS.has(node.id)
            ? "专题分卷"
            : "下辖目的地与区域"
          : "收录条目与图鉴";
      html += `
        <div class="section-head">
          <h2>${secTitle}</h2>
          <small>共 ${node.children.length} 项 · 悬停卡片联动左图</small>
        </div>
        <div class="cards-grid">
          ${node.children.map(renderNodeCard).join("")}
        </div>
      `;
    }

    html += renderContextualStaysDining(node);
    html += renderContextualShops(node);

    return html;
  }

  function renderFilterPage() {
    const searchable = Array.from(NODES.values()).filter(
      (n) => (n.kind === "spot" || n.kind === "train" || n.kind === "article") && n.lat != null
    );
    const matches = searchable.filter((n) => {
      if (filterState.region && n._regionId !== filterState.region) return false;
      if (filterState.month && !(n.season || []).includes(filterState.month)) return false;
      for (const tid of filterState.tags) {
        if (!(n.tags || []).includes(tid)) return false;
      }
      return true;
    });

    const monthHdrs = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      const active = filterState.month === m ? " active" : "";
      return `<button type="button" class="sm-hdr m-btn${active}" data-sel-month="${m}">${m}月</button>`;
    }).join("");

    const rowsHtml = CFG.seasonCalendar
      .map((row) => {
        const rowActive = filterState.tags.includes(row.tag) ? " active" : "";
        const cells = row.months
          .map((lvl) => `<span class="sm-cell l${lvl}" style="${lvl > 0 ? `background:${row.color}` : ""}"></span>`)
          .join("");
        return `<button type="button" class="sm-row-label${rowActive}" data-toggle-tag="${row.tag}" title="${esc(row.desc)}">${esc(row.label)}</button>${cells}`;
      })
      .join("");

    const groupsHtml = CFG.tagGroups
      .map((g) => {
        const pills = g.tags
          .map((tid) => {
            const t = CFG.tags[tid];
            if (!t) return "";
            const on = filterState.tags.includes(tid) ? " active" : "";
            return `<button type="button" class="tag-pill${on}" data-toggle-tag="${tid}">${t.icon} ${esc(t.label)}</button>`;
          })
          .join("");
        return `<div class="filter-group"><div class="filter-group-title">${esc(g.label)}</div><div class="tag-list">${pills}</div></div>`;
      })
      .join("");

    const regPills =
      `<button type="button" class="tag-pill${!filterState.region ? " active" : ""}" data-sel-region="">全境</button>` +
      BOOK.children
        .map(
          (r) =>
            `<button type="button" class="tag-pill${filterState.region === r.id ? " active" : ""}" data-sel-region="${r.id}">${esc(
              r.name.replace(/^专题[一二三四五] · /, "")
            )}</button>`
        )
        .join("");

    return `
      <div class="eyebrow">FILTER & SEASONAL CALENDAR · 筛选与四季时令</div>
      <h1 class="page-title">按季节、兴趣与通票筛选瑞士</h1>
      <p class="page-sub">点击下方月份或任意标签组合，左侧地图与右侧列表同步过滤。</p>

      <div class="season-matrix" data-noswipe="1">
        <div style="font-size:12.5px;font-weight:700;margin-bottom:8px;display:flex;justify-content:space-between;">
          <span>阿尔卑斯四季时令表（点击月份列按月筛选）</span>
          ${filterState.month ? `<button type="button" class="link-btn" data-sel-month="0">取消月份筛选</button>` : ""}
        </div>
        <div class="sm-grid">
          <div class="sm-hdr" style="text-align:left">时令主题</div>
          ${monthHdrs}
          ${rowsHtml}
        </div>
      </div>

      <div class="filter-group">
        <div class="filter-group-title">按大区 / 专题范围</div>
        <div class="tag-list">${regPills}</div>
      </div>
      ${groupsHtml}

      <div class="filter-bar-summary">
        <span>匹配 <strong>${matches.length}</strong> 条目${filterState.month ? ` · ${filterState.month}月适宜` : ""}${
      filterState.tags.length ? ` · 已选 ${filterState.tags.length} 个标签` : ""
    }</span>
        <div>
          <button type="button" class="btn btn-sm" id="resetFilterBtn">重置筛选</button>
        </div>
      </div>

      ${
        matches.length
          ? `<div class="cards-grid">${matches.map(renderNodeCard).join("")}</div>`
          : `<div class="highlights-box"><p style="margin:0">没有同时满足所有条件的条目，试着减少一两个标签看看。</p></div>`
      }
    `;
  }

  function renderGlossaryPage(focusTermId) {
    const cats = ["全部", ...Array.from(new Set(GLOSSARY.map((g) => g.cat)))];
    const items =
      glossaryCat === "全部" ? GLOSSARY : GLOSSARY.filter((g) => g.cat === glossaryCat);

    return `
      <div class="eyebrow">GLOSSARY · 瑞士随行小辞典</div>
      <h1 class="page-title">交通、地貌、风物与实操词典</h1>
      <p class="page-sub">正文中所有带蓝色虚线下划线的专有名词均收录于此，共 ${GLOSSARY.length} 条原创释义。</p>

      <div class="glossary-cat-tabs">
        ${cats
          .map(
            (c) =>
              `<button type="button" class="tag-pill${glossaryCat === c ? " active" : ""}" data-gloss-cat="${esc(c)}">${esc(c)}</button>`
          )
          .join("")}
      </div>

      <div class="glossary-list">
        ${items
          .map(
            (g) => `
          <article class="glossary-card${focusTermId === g.id ? " highlight" : ""}" id="gloss-${g.id}">
            <div class="glossary-card-head">
              <h3>${esc(g.term)}</h3>
              <span class="sr-kind">${esc(g.cat)}</span>
            </div>
            <small>${esc(g.foreign)}</small>
            <p style="color:var(--ink);font-weight:500">${esc(g.summary)}</p>
            <p>${esc(g.detail)}</p>
          </article>
        `
          )
          .join("")}
      </div>
    `;
  }

  function renderPlanPage() {
    const p = planner.getActive();
    const plans = planner.getPlans();
    const modeLbl = p.mode === "drive" ? "自驾" : "SBB 公共交通";

    let sharedBanner = "";
    if (pendingShared) {
      sharedBanner = `
        <div class="highlights-box" style="margin-top:0">
          <h3>✦ 收到一份分享的瑞士行程：「${esc(pendingShared.name)}」</h3>
          <p style="margin:4px 0 10px;font-size:13.5px">共 ${pendingShared.days} 天、包含 ${pendingShared.saved.length} 个精选景点。</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-primary btn-sm" id="importSharedBtn">导入到我的方案</button>
            <button type="button" class="btn btn-sm" id="dismissSharedBtn">暂不导入</button>
          </div>
        </div>
      `;
    }

    const planTabsHtml = `
      <div class="plan-tabs">
        ${plans
          .map(
            (pl) =>
              `<button type="button" class="plan-tab${pl.id === p.id ? " active" : ""}" data-switch-plan="${pl.id}">${esc(
                pl.name
              )} (${pl.saved.length})</button>`
          )
          .join("")}
        <button type="button" class="btn btn-sm" id="newPlanBtn">+ 新建方案</button>
        <button type="button" class="btn btn-sm" id="renamePlanBtn">改名</button>
        <button type="button" class="btn btn-sm" id="deletePlanBtn">清空/删除</button>
      </div>
    `;

    const featuredPresets = CFG.routeFamilies.map(f=>familyPreset(f,p));

    const matchedPreset =
      CFG.presets.find((pr) => (p.presetId && pr.id === p.presetId) || pr.name === p.name) || null;
    const retiredPlan=(CFG.retiredPresets||[]).find(pr=>pr.id===p.retiredPresetId || pr.id===p.presetId);
    const legacyNotice = retiredPlan ? `<div class="review-box"><strong>这份本地旧草稿已不在候选方案中。</strong>${esc(retiredPlan.reason)} 请从下方三个主方案中选择新基地与分支。</div>` : matchedPreset && p.presetRevision !== matchedPreset.revision
      ? `<div class="review-box"><strong>这是已保存的旧版方案，已保留你的选择。</strong>旧版日期/交通账本未自动覆盖；点击下方同名预设可载入本次修正版。当前不把旧几何票价当作准确预算。</div>` : "";

    const renderCompareRows = presets => presets
      .map((pr) => {
        const isAct = p.name === pr.name || p.presetId === pr.id;
        let passText = "—";
        let totalText = "—";
        if (global.SwissBudget) {
          const simPlan = {
            id: pr.id,
            name: pr.name,
            days: pr.days, startDate: pr.startDate, endDate: pr.endDate, nights: pr.nights,
            gateway: pr.gateway || "zurich",
            schedule: (pr.daysPlan || []).map(d => ({ ...d })),
            saved: pr.spots || [],
          };
          const sb = global.SwissBudget.computeTripBudget({
            plan: simPlan,
            cfg: CFG,
            getNode: (id) => NODES.get(id),
            ...budgetOpts,
            selectedPass: "",
          });
          passText =
            sb.bestStrategy === "stp"
              ? `8天通票 ${Math.round(sb.stpTotalPerAdult)} F/人`
              : sb.bestStrategy === "hf" ? `半价卡 ${Math.round(sb.hfTotalPerAdult)} F/人` : `单买 ${Math.round(sb.rawTotalPerAdult)} F/人`;
          totalText = `${Math.round(sb.grandTotalChf).toLocaleString()} F (¥${Math.round(
            sb.grandTotalChf * sb.fxRate
          ).toLocaleString()})`;
        }
        return `
          <tr class="${isAct ? "is-active" : ""}" data-load-preset="${pr.id}">
            <td><strong>${esc(pr.badge || pr.name)}</strong>${pr.badge ? `<div style="font-size:11px;color:var(--muted)">${esc(pr.name.replace(/^2月/, ""))}</div>` : ""}</td>
            <td>${esc(pr.transitTag || "7天舒适节奏")}</td>
            <td style="white-space:nowrap">${passText}</td>
            <td style="white-space:nowrap;font-weight:700">${totalText}</td>
          </tr>
        `;
      })
      .join("");

    const featuredHtml = `${renderWinterReview()}${renderLakeBaseReview()}${legacyNotice}${renderTripOptions(p,renderCompareRows(featuredPresets))}`;

    const savedChips = p.saved.length
      ? `<div class="wishlist-chips">${p.saved
          .map((id) => {
            const n = NODES.get(id);
            if (!n) return "";
            return `<span class="wish-chip"><a href="#${id}" style="text-decoration:none;color:inherit">${esc(
              n.name
            )}</a><button type="button" data-toggle-save="${id}" title="移出清单">×</button></span>`;
          })
          .join("")}</div>`
      : `<p style="color:var(--muted);font-size:13.5px;margin:6px 0">还没有收藏景点——浏览左侧地图或下方 6 套精选预设路线，随时点击「+」加入清单。</p>`;

    let scheduleHtml = "";
    if (p.schedule.length) {
      scheduleHtml = p.schedule
        .map((d, dIdx) => {
          const stats = planner.computeDayStats(d, p.mode);
          const isSel = p.selectedDay === d.day;
          const stopsHtml = stats.nodes
            .map((n, sIdx) => {
              const leg =
                sIdx > 0 && !d.legs?.length && stats.legs[sIdx - 1]
                  ? `<div class="transit-leg">↓ ${modeLbl}约 ${stats.legs[sIdx - 1].min} 分钟（直线 ${stats.legs[sIdx - 1].km} km）</div>`
                  : "";
              return `
                ${leg}
                <div class="stop-row" data-hover-pin="${n.id}">
                  <div class="stop-main">
                    <span class="stop-idx">${sIdx + 1}</span>
                    <div class="stop-info">
                      <button type="button" class="stop-name-btn" data-nav="${n.id}">${esc(n.name)}</button>
                      <div class="stop-sub">${esc(n._regionName || "")} · 建议 ${global.SwissUtils.formatMin(
                n.duration || 120
              )}${n.info && n.info.elevation ? ` · 海拔 ${esc(n.info.elevation)}` : ""}</div>
                    </div>
                  </div>
                  <div class="stop-ops">
                    <button type="button" class="mini-icon-btn" data-move-stop="${dIdx}:${sIdx}:-1" title="上移">↑</button>
                    <button type="button" class="mini-icon-btn" data-move-stop="${dIdx}:${sIdx}:1" title="下移">↓</button>
                    <button type="button" class="mini-icon-btn" data-shift-day="${dIdx}:${sIdx}:-1" title="移到前一天">‹D</button>
                    <button type="button" class="mini-icon-btn" data-shift-day="${dIdx}:${sIdx}:1" title="移到后一天">D›</button>
                    <button type="button" class="mini-icon-btn danger" data-toggle-save="${n.id}" title="移除">×</button>
                  </div>
                </div>
              `;
            })
            .join("");

          const backupPills = (d.backupIds || [])
            .map((bid) => {
              const bn = NODES.get(bid);
              if (!bn) return "";
              return `<button type="button" class="backup-pill" data-nav="${bid}">${esc(bn.name)} →</button>`;
            })
            .join("");

          const rainBox = d.rainBackup
            ? `<div class="rain-backup-strip">
                 <div class="rb-text"><strong>☁ 雨雪 / 起雾备选：</strong>${esc(d.rainBackup)}</div>
                 ${backupPills ? `<div class="rb-pills">${backupPills}</div>` : ""}
               </div>`
            : "";

          const daySummaryBar =
            d.timeSummary || d.costSummary
              ? `<div class="day-summary-bar">
                   ${d.timeSummary ? `<span class="ds-time">⏱ ${esc(d.timeSummary)}</span>` : ""}
                   ${d.costSummary ? `<span class="ds-cost">💰 ${esc(d.costSummary)}</span>` : ""}
                 </div>`
              : "";

          const legsHtml =
            Array.isArray(d.legs) && d.legs.length
              ? `<div class="legs-block">
                   <div class="legs-block-head">
                     <span>🚉 DAY ${d.day} 逐段车程、换乘与花费明细（共 ${d.legs.length} 段）</span>
                     <span style="display:inline-flex;gap:8px;align-items:center">
                       ${
                         focusedLeg && focusedLeg.day === d.day
                           ? `<button type="button" class="link-btn" data-clear-leg="1">✕ 取消单段高亮</button>`
                           : ""
                       }
                       <button type="button" class="link-btn" data-select-day="${d.day}">🗺 左图看本日全部 ${d.legs.length} 段</button>
                     </span>
                   </div>
                   <div class="leg-list">
                     ${d.legs
                       .map((lg, lIdx) => {
                         const isLegAct = focusedLeg && focusedLeg.day === d.day && focusedLeg.idx === lIdx;
                         const kCls = lg.kind === "scenic" ? "scenic" : "transit";
                         const kLbl = lg.kind === "scenic" ? "✨ 观景体验" : "🚆 纯赶路";
                         return `
                           <div class="leg-row${isLegAct ? " active-leg" : ""}">
                             <div class="leg-main">
                               <div class="leg-top">
                                 <span class="leg-num">${lIdx + 1}</span>
                                 <span class="leg-kind ${kCls}">${kLbl}</span>
                                 <span class="leg-route-title">${esc(lg.from)} → ${esc(lg.to)}</span>
                               </div>
                               <div class="leg-meta-row">
                                 <span>🚊 ${esc(lg.mode)}</span>
                                 <span class="lm-dur">⏱ ${esc(lg.duration)}</span>
                                 <span class="lm-fare">🎫 ${esc(lg.fare)}</span>
                               </div>
                               ${lg.note ? `<div class="leg-note">${esc(lg.note)}</div>` : ""}
                             </div>
                             <button type="button" class="leg-map-btn" data-focus-leg="${d.day}:${lIdx}">
                               ${isLegAct ? "✓ 已在左图标出" : "⌖ 地图标出本段"}
                             </button>
                           </div>
                         `;
                       })
                       .join("")}
                   </div>
                 </div>`
              : "";

          return `
            <div class="day-card${isSel ? " active-day" : ""}">
              <div class="day-head" data-select-day="${d.day}" title="点击在左侧地图仅高亮这一天的路线">
                <div class="day-head-left">
                  <span class="day-num">DAY ${d.day}${d.date ? " · " + esc(d.date) : ""}</span>
                  <strong>建议落脚：${esc(d.hub)}</strong>
                </div>
                <div class="day-meta">
                  ${d.timeSummary ? esc(d.timeSummary) : `游玩 ${global.SwissUtils.formatMin(stats.visitMin)} · 交通约 ${global.SwissUtils.formatMin(stats.transitMin)}`} · ${isSel ? "地图单日聚焦中" : "点此地图聚焦"}
                </div>
              </div>
              ${d.title ? `<h3 class="day-reference-title">${esc(d.title)}</h3>` : ""}
              ${d.scenery ? `<p class="day-reference-scenery"><strong>今天看什么：</strong>${esc(d.scenery)}</p>` : ""}
              ${d.timeline?.length ? `<details class="day-reference-detail"><summary>建议时段与现场走法</summary><ol>${d.timeline.map(t=>`<li><strong>${esc(t.time)}</strong> ${esc(t.text)}</li>`).join('')}</ol>${d.walk?`<p>步行参考：${esc(d.walk)}</p>`:""}<p class="budget-scope">以上为规划时段，不是已预订车次或景点场次；以当天开放、交通及体力调整。</p></details>`:""}
              ${daySummaryBar}
              <div class="day-stops">${stopsHtml}</div>
              ${legsHtml}
              ${rainBox}
              ${d.optionalStops?.length ? `<div class="optional-stops"><strong>可替换选项（未计预算，需替换而非全叠加）：</strong>${d.optionalStops.map(id=>NODES.get(id)?`<button class="backup-pill" type="button" data-nav="${esc(id)}">${esc(NODES.get(id).name)}</button>`:"").join("")}</div>` : ""}
              ${d.trainVariant ? `<p class="budget-scope">列车产品：${esc(d.trainVariant)}</p>` : ""}
            </div>
          `;
        })
        .join("");
    } else if (p.saved.length) {
      scheduleHtml = `
        <div class="highlights-box">
          <p style="margin:0">你已收藏 <strong>${p.saved.length}</strong> 个地点，点击上方「<strong>✨ 智能生成多日行程</strong>」，系统会自动按瑞士大区地理聚类与最短路径排定逐日顺序与住宿建议。</p>
        </div>
      `;
    }

    return `
      ${sharedBanner}
      <div class="eyebrow">ITINERARY PLANNER · 我的手帖与行程规划</div>
      <h1 class="page-title">${esc(p.name)}</h1>
      <p class="page-sub">支持多版本方案管理、按地理聚类与交通耗时智能排程、短链二维码同步与手账风长图导出。</p>

      ${planTabsHtml}
      ${featuredHtml}
      ${
        p.stayPlan
          ? `<div class="stay-banner"><span>🏨 <strong>当前方案住宿节奏：</strong>${esc(p.stayPlan)}</span><button type="button" class="link-btn" data-nav="winter-rain-backups">☁ 完整雨雪避坑手册 →</button></div>`
          : ""
      }

      <div class="plan-controls">
        <div class="field">
          <label for="planDays">计划天数</label>
          <select id="planDays">
            ${Array.from({ length: 14 }, (_, i) => i + 1)
              .map((d) => `<option value="${d}"${p.days === d ? " selected" : ""}>${d} 天</option>`)
              .join("")}
          </select>
        </div>
        <div class="field">
          <label for="planPace">行程节奏</label>
          <select id="planPace">
            <option value="relaxed"${p.pace === "relaxed" ? " selected" : ""}>轻松漫游（每天 1–2 点）</option>
            <option value="balanced"${p.pace === "balanced" ? " selected" : ""}>经典均衡（每天 2–3 点）</option>
            <option value="active"${p.pace === "active" ? " selected" : ""}>充实深度（每天 3–4 点）</option>
          </select>
        </div>
        <div class="field">
          <label for="planMode">主要交通</label>
          <select id="planMode">
            <option value="transit"${p.mode === "transit" ? " selected" : ""}>瑞士公共交通 (SBB)</option>
            <option value="drive"${p.mode === "drive" ? " selected" : ""}>自驾公路</option>
          </select>
        </div>
        <div class="field">
          <label for="planGateway">出发门户</label>
          <select id="planGateway">
            ${CFG.gateways
              .map((g) => `<option value="${g.id}"${p.gateway === g.id ? " selected" : ""}>${esc(g.name)}</option>`)
              .join("")}
          </select>
        </div>
      </div>

      <div class="action-row" style="margin-bottom:18px">
        <button type="button" class="btn btn-primary" id="autoScheduleBtn">✨ 智能生成多日行程</button>
        <button type="button" class="btn btn-alpine" id="sharePlanBtn"${!p.saved.length ? " disabled" : ""}>↗ 分享链接与二维码</button>
        <button type="button" class="btn" id="posterBtn"${!p.saved.length ? " disabled" : ""}>▤ 生成手账行程长图</button>
      </div>

      <div class="section-head">
        <h2>已收藏清单 (${p.saved.length})</h2>
        <small><button type="button" class="link-btn" data-nav="filter">+ 去筛选更多景点</button></small>
      </div>
      ${savedChips}

      ${
        scheduleHtml
          ? `<div class="section-head"><h2>逐日行程时间轴</h2><small>点击「DAY X」标题栏可在左图聚焦单日轨迹</small></div>${scheduleHtml}`
          : ""
      }

      ${p.saved.length ? renderBudgetPanel(p) : ""}

    `;
  }

  /* ---------- Sync Left-Leaf Map With Current Route ---------- */
  const ROUTE_COLORS = {
    "glacier-express": "#b64336",
    "bernina-express": "#c85b2c",
    "goldenpass": "#b88a28",
    "gotthard-panorama": "#2f607d",
    "voralpen-express": "#3e7a5e",
    "mont-blanc-express": "#7c5a85",
    "centovalli-express": "#9c4d66",
    "palm-express": "#c26d4a",
    "via-alpina-overview": "#3d6b56",
    "via-alpina-berner": "#2e7d5b",
    "walkers-haute-route": "#8e4a3b",
  };

  function syncMap() {
    if (!map) return;
    const p = planner.getActive();
    const savedSet = new Set(p.saved);
    const mobileLabel = $("#mapMobileLabel");

    const baseRoutes = ALL_ROUTES.map((r) => ({
      id: r.id,
      name: r.name,
      coords: r.route,
      color: ROUTE_COLORS[r.id] || r._regionColor || "#b64336",
      active: false,
      dashed: true,
    }));

    if (currentRoute === "plan") {
      if (mobileLabel) mobileLabel.textContent = `行程路线图 · ${p.name}`;
      const schedule = p.schedule.length
        ? p.schedule
        : p.saved.length
        ? [{ day: 1, stops: p.saved }]
        : [];
      const dayPalette = ["#b64336", "#2f607d", "#3d6b56", "#b87433", "#7c5a85", "#2e6a6e", "#9e3b33"];

      // Hydrate legs from preset if needed for map sync
      const mp = CFG.presets.find((pr) => (p.presetId && pr.id === p.presetId) || pr.name === p.name);
      if (mp && Array.isArray(mp.daysPlan)) {
        schedule.forEach((d) => {
          const pd = mp.daysPlan.find((x) => x.day === d.day);
          if (pd && p.presetRevision === mp.revision && JSON.stringify(d.stops)===JSON.stringify(pd.stops) && !d.legs && Array.isArray(pd.legs)) d.legs = pd.legs;
        });
      }

      // Single-leg map focus mode (when user clicks "⌖ 地图标出本段")
      if (focusedLeg && focusedLeg.leg && focusedLeg.leg.fromCoord && focusedLeg.leg.toCoord) {
        const lg = focusedLeg.leg;
        const isScenic = lg.kind === "scenic";
        const col = isScenic ? "#1f7a55" : "#b64336";
        const routes = [];
        const markers = [];

        // Show other legs of same day subtly in background
        const dayObj = schedule.find((d) => d.day === focusedLeg.day);
        if (dayObj && Array.isArray(dayObj.legs)) {
          dayObj.legs.forEach((other, oIdx) => {
            if (oIdx === focusedLeg.idx || !other.fromCoord || !other.toCoord) return;
            routes.push({
              id: `bg-leg-${oIdx}`,
              coords: [other.fromCoord, other.toCoord],
              color: "#6b7280",
              active: false,
              dashed: true,
            });
          });
        }

        // Focused leg with directional arrow & duration/mode/fare pill
        routes.push({
          id: `focus-leg-${focusedLeg.day}-${focusedLeg.idx}`,
          coords: [lg.fromCoord, lg.toCoord],
          color: col,
          active: true,
          dashed: isScenic,
          arrow: true,
          label: `D${focusedLeg.day}第${focusedLeg.idx + 1}段 · ${lg.duration} · ${lg.mode}`,
          labelOffsetY: 18,
        });

        markers.push(
          {
            id: `leg-from-${focusedLeg.day}-${focusedLeg.idx}`,
            name: `起点：${lg.from}`,
            shortName: `起·${lg.from}`,
            sub: `${lg.mode} · ${lg.duration} · ${lg.fare}`,
            lat: lg.fromCoord[0],
            lng: lg.fromCoord[1],
            color: col,
            num: "起",
            active: true,
            saved: true,
          },
          {
            id: `leg-to-${focusedLeg.day}-${focusedLeg.idx}`,
            name: `终点：${lg.to}`,
            shortName: `终·${lg.to}`,
            sub: lg.note || `${lg.duration} · ${lg.fare}`,
            lat: lg.toCoord[0],
            lng: lg.toCoord[1],
            color: col,
            num: "终",
            active: true,
            saved: true,
          }
        );

        map.setData({ markers, routes });
        if (
          Math.abs(lg.fromCoord[0] - lg.toCoord[0]) < 0.01 &&
          Math.abs(lg.fromCoord[1] - lg.toCoord[1]) < 0.01
        ) {
          map.flyTo(lg.fromCoord[0], lg.fromCoord[1], 13.0, true);
        } else {
          map.fitPoints([lg.fromCoord, lg.toCoord], 90, 12.2, true);
        }
        return;
      }

      const activeDays = p.selectedDay ? schedule.filter((d) => d.day === p.selectedDay) : schedule;
      const markers = [];
      const routes = [];
      const fitPts = [];

      activeDays.forEach((d) => {
        const col = dayPalette[(d.day - 1) % dayPalette.length];

        // When focusing a single day that has structured legs, draw every individual leg with label & arrow!
        if (p.selectedDay && Array.isArray(d.legs) && d.legs.length) {
          d.legs.forEach((lg, lIdx) => {
            if (!lg.fromCoord || !lg.toCoord) return;
            const lCol = lg.kind === "scenic" ? "#1f7a55" : "#2f607d";
            routes.push({
              id: `d${d.day}-leg-${lIdx}`,
              coords: [lg.fromCoord, lg.toCoord],
              color: lCol,
              active: true,
              dashed: lg.kind === "scenic",
              arrow: true,
              label: `①②③④⑤`[lIdx] + ` ${lg.duration}`,
              labelOffsetY: lIdx % 2 === 0 ? 15 : -15,
            });
            fitPts.push(lg.fromCoord, lg.toCoord);
            markers.push({
              id: `d${d.day}-lp-${lIdx}-a`,
              name: `${lg.from} → ${lg.to}`,
              shortName: `${lIdx + 1}·${lg.from.slice(0, 6)}`,
              sub: `${lg.mode} · ${lg.duration} · ${lg.fare}`,
              lat: lg.fromCoord[0],
              lng: lg.fromCoord[1],
              color: lCol,
              num: lIdx + 1,
              active: true,
              saved: true,
            });
            if (lIdx === d.legs.length - 1) {
              markers.push({
                id: `d${d.day}-lp-${lIdx}-b`,
                name: lg.to,
                shortName: `终·${lg.to.slice(0, 6)}`,
                sub: lg.note || lg.fare,
                lat: lg.toCoord[0],
                lng: lg.toCoord[1],
                color: lCol,
                num: "终",
                active: true,
                saved: true,
              });
            }
          });
          return;
        }

        const coords = [];
        d.stops.forEach((id, idx) => {
          const n = NODES.get(id);
          if (!n || n.lat == null) return;
          coords.push([n.lat, n.lng]);
          fitPts.push([n.lat, n.lng]);
          markers.push({
            id: n.id,
            name: n.name,
            shortName: `D${d.day}·${n.name.slice(0, 7)}`,
            sub: n.sub,
            lat: n.lat,
            lng: n.lng,
            color: col,
            num: idx + 1,
            active: !!p.selectedDay,
            saved: true,
            elevation: n.info && n.info.elevation,
          });
        });
        if (coords.length > 1) {
          routes.push({ id: `day-${d.day}`, coords, color: col, active: true, dashed: false });
        }
      });

      map.setData({ markers, routes });
      if (fitPts.length) map.fitPoints(fitPts, 68, 11.6, true);
      else map.flyTo(CFG.defaultCenter[0], CFG.defaultCenter[1], CFG.defaultZoom, true);
      return;
    }

    if (currentRoute === "filter") {
      if (mobileLabel) mobileLabel.textContent = "筛选结果分布图";
      const allMapItems = Array.from(NODES.values()).filter(
        (n) => (n.kind === "spot" || n.kind === "train" || n.kind === "article") && n.lat != null
      );
      const matchSet = new Set(
        allMapItems
          .filter((n) => {
            if (filterState.region && n._regionId !== filterState.region) return false;
            if (filterState.month && !(n.season || []).includes(filterState.month)) return false;
            for (const tid of filterState.tags) if (!(n.tags || []).includes(tid)) return false;
            return true;
          })
          .map((n) => n.id)
      );

      const markers = allMapItems
        .filter((n) => matchSet.has(n.id) || n.kind === "spot")
        .map((n) => ({
          id: n.id,
          name: n.name,
          shortName: n.name.length > 8 ? n.name.slice(0, 7) + "…" : n.name,
          sub: n.sub,
          lat: n.lat,
          lng: n.lng,
          color: n._regionColor,
          saved: savedSet.has(n.id),
          dimmed: !matchSet.has(n.id),
          showLabel: matchSet.has(n.id),
          elevation: n.info && n.info.elevation,
        }));
      map.setData({ markers, routes: baseRoutes.filter((r) => !(NODES.get(r.id).tags || []).includes("longhike")) });
      const pts = allMapItems.filter((n) => matchSet.has(n.id)).map((n) => [n.lat, n.lng]);
      if (pts.length) map.fitPoints(pts, 56, 11.2, true);
      return;
    }

    if (currentRoute === "stays") {
      const visible = stayFilter.city
        ? STAYS_DINING.filter((c) => c.id === stayFilter.city)
        : STAYS_DINING;
      if (mobileLabel) {
        mobileLabel.textContent = stayFilter.city && visible[0]
          ? `酒店与餐厅 · ${visible[0].city}`
          : `全瑞 ${STAYS_DINING.length} 城酒店与美食地图`;
      }
      const markers = [];
      const fitPts = [];
      for (const cg of visible) {
        for (const h of cg.hotels || []) {
          if (stayFilter.group !== "全部" && h.group !== stayFilter.group) continue;
          if(!Number.isFinite(h.lat)||!Number.isFinite(h.lng))continue;
          fitPts.push([h.lat, h.lng]);
          markers.push({
            id: h.id,
            name: h.name,
            shortName: h.name.split("（")[0].slice(0, 10),
            sub: `${cg.city} · ${h.brand} · ${h.priceChf?`预算参考${h.priceChf} CHF`:'待报价'}`,
            lat: h.lat,
            lng: h.lng,
            color: h.group === "Marriott" ? "#8a2438" : h.group === "Hilton" ? "#104c97" : "#4a5568",
            saved: h.group !== "Local",
            showLabel: visible.length === 1,
          });
        }
        for (const r of cg.restaurants || []) {
          if (stayFilter.tier !== "全部" && r.tier !== stayFilter.tier) continue;
          if(!Number.isFinite(r.lat)||!Number.isFinite(r.lng))continue;
          fitPts.push([r.lat, r.lng]);
          markers.push({
            id: r.id,
            name: r.name,
            shortName: r.name.split("（")[0].slice(0, 9),
            sub: `${cg.city} · ${r.tier} · ${r.priceEstimate?`人均预算${r.priceEstimate.lowChf}–${r.priceEstimate.highChf}`:`人均~${r.priceChf}`} CHF`,
            lat: r.lat,
            lng: r.lng,
            color: "#b87433",
            showLabel: false,
          });
        }
      }
      map.setData({ markers, routes: [] });
      if (fitPts.length) map.fitPoints(fitPts, 60, visible.length === 1 ? 13.8 : 8.4, true);
      else map.flyTo(CFG.defaultCenter[0], CFG.defaultCenter[1], CFG.defaultZoom, true);
      return;
    }

    if (currentRoute === "shops") {
      const visibleCities = shopFilter.city
        ? CITY_SHOPS.filter((c) => c.id === shopFilter.city)
        : CITY_SHOPS;
      if (mobileLabel) {
        mobileLabel.textContent = shopFilter.city && visibleCities[0]
          ? `必逛小店 · ${visibleCities[0].city}`
          : "全瑞 14 城必逛小店地图";
      }
      const markers = [];
      const fitPts = [];
      for (const cg of visibleCities) {
        for (const s of cg.shops) {
          if (shopFilter.cat !== "全部" && s.cat !== shopFilter.cat) continue;
          fitPts.push([s.lat, s.lng]);
          markers.push({
            id: s.id,
            name: s.name,
            shortName: s.name.split(" ")[0].slice(0, 9),
            sub: `${cg.city} · ${s.cat} · ${s.area}`,
            lat: s.lat,
            lng: s.lng,
            color: "#b64336",
            saved: true,
            showLabel: visibleCities.length === 1,
          });
        }
      }
      map.setData({ markers, routes: [] });
      if (fitPts.length) map.fitPoints(fitPts, 60, visibleCities.length === 1 ? 14.5 : 8.5, true);
      else map.flyTo(CFG.defaultCenter[0], CFG.defaultCenter[1], CFG.defaultZoom, true);
      return;
    }

    if (currentRoute === "glossary") {
      if (mobileLabel) mobileLabel.textContent = "瑞士全境地图";
      const regionPins = BOOK.children
        .filter((r) => !SPECIAL_IDS.has(r.id) && r.lat != null)
        .map((r) => ({
          id: r.id,
          name: r.name,
          shortName: r.name,
          sub: r.sub,
          lat: r.lat,
          lng: r.lng,
          color: r.color,
          kind: "region",
          showLabel: true,
        }));
      map.setData({ markers: regionPins, routes: baseRoutes.slice(0, 8) });
      return;
    }

    const node = NODES.get(currentRoute) || BOOK;
    if (mobileLabel) mobileLabel.textContent = `地图 · ${node.name}`;

    if (node.kind === "root") {
      const regionPins = BOOK.children
        .filter((r) => !SPECIAL_IDS.has(r.id) && r.lat != null)
        .map((r) => ({
          id: r.id,
          name: r.name,
          shortName: r.name,
          sub: r.sub,
          lat: r.lat,
          lng: r.lng,
          color: r.color,
          kind: "region",
          showLabel: true,
        }));
      const spotPins = ALL_PLANNABLE.filter((n) => n.kind === "spot").map((n) => ({
        id: n.id,
        name: n.name,
        shortName: n.name.slice(0, 6),
        sub: n.sub,
        lat: n.lat,
        lng: n.lng,
        color: n._regionColor,
        saved: savedSet.has(n.id),
        dimmed: !savedSet.has(n.id),
        showLabel: savedSet.has(n.id),
        elevation: n.info && n.info.elevation,
      }));
      map.setData({
        markers: [...spotPins, ...regionPins],
        routes: baseRoutes.filter((r) => !(NODES.get(r.id).tags || []).includes("longhike")),
      });
      map.flyTo(CFG.defaultCenter[0], CFG.defaultCenter[1], CFG.defaultZoom, true);
      return;
    }

    // Scoped region / dest / spot / train / encyclopedia article
    const scopedLeaves = collectAllLeaves(node).filter((n) => n.lat != null);
    const scopedIds = new Set(scopedLeaves.map((n) => n.id));
    if (node.lat != null && (node.kind === "spot" || node.kind === "train" || node.kind === "article")) {
      scopedIds.add(node.id);
    }

    // Build marker set: show scoped items prominently + background spots dimmed
    const pool = new Map();
    ALL_PLANNABLE.forEach((n) => {
      if (n.kind === "spot") pool.set(n.id, n);
    });
    scopedLeaves.forEach((n) => pool.set(n.id, n));
    if (node.lat != null && node.kind !== "region" && node.kind !== "dest") pool.set(node.id, node);

    const markers = Array.from(pool.values()).map((n) => ({
      id: n.id,
      name: n.name,
      shortName: n.name.length > 9 ? n.name.slice(0, 8) + "…" : n.name,
      sub: n.sub,
      lat: n.lat,
      lng: n.lng,
      color: n._regionColor,
      active: n.id === node.id,
      saved: savedSet.has(n.id),
      dimmed: scopedIds.size > 0 && !scopedIds.has(n.id),
      showLabel: n.id === node.id || scopedIds.has(n.id),
      elevation: n.info && n.info.elevation,
    }));

    const isTrainSection = node.id === "trains-special" || node.id === "scenic-trains-group";
    const isHikeSection = node.id === "longhikes-special" || node.id === "via-alpina-group";

    const routes = baseRoutes
      .filter((rt) => {
        const isHike = (NODES.get(rt.id).tags || []).includes("longhike");
        if (isHikeSection || (node.tags || []).includes("longhike")) return isHike || rt.id === node.id;
        return !isHike || rt.id === node.id;
      })
      .map((rt) => {
        const active =
          rt.id === node.id ||
          (isTrainSection && !(NODES.get(rt.id).tags || []).includes("longhike")) ||
          (isHikeSection && (NODES.get(rt.id).tags || []).includes("longhike"));
        return { ...rt, active, dashed: !active };
      });

    map.setData({ markers, routes });

    if (Array.isArray(node.route) && node.route.length >= 2) {
      map.fitPoints(node.route, 54, 10.6, true);
    } else if (node.kind === "region" || node.kind === "dest") {
      const pts = scopedLeaves.map((n) => [n.lat, n.lng]);
      if (pts.length >= 2) map.fitPoints(pts, 58, 11.8, true);
      else if (node.lat != null) map.flyTo(node.lat, node.lng, node.zoom || 10.5, true);
    } else if (node.lat != null) {
      map.flyTo(node.lat, node.lng, node.zoom || 12.6, true);
    }
  }

  /* ---------- Main Router & Renderer ---------- */
  function navigate(route, opts = {}) {
    const oldScroll = $("#pageScroll")?.scrollTop || 0;
    const oldWindowY = window.scrollY;
    const oldFocusId = document.activeElement?.id;
    closeTermPopover();
    let target = route || "root";
    let focusTerm = null;

    if (target.startsWith("glossary/")) {
      focusTerm = target.slice("glossary/".length);
      target = "glossary";
      glossaryCat = "全部";
    } else if (target.startsWith("shops/")) {
      shopFilter.city = target.slice("shops/".length);
      shopFilter.cat = "全部";
      target = "shops";
    } else if (target.startsWith("stays/")) {
      stayFilter.city = target.slice("stays/".length);
      stayFilter.group = "全部";
      stayFilter.tier = "全部";
      target = "stays";
    }

    if (
      target !== "filter" &&
      target !== "glossary" &&
      target !== "shops" &&
      target !== "stays" &&
      target !== "plan" &&
      !NODES.has(target)
    ) {
      target = "root";
    }

    currentRoute = target;
    if (!opts.skipHash) {
      const hashTarget = focusTerm
        ? `#glossary/${focusTerm}`
        : target === "shops" && shopFilter.city
        ? `#shops/${shopFilter.city}`
        : target === "stays" && stayFilter.city
        ? `#stays/${stayFilter.city}`
        : `#${target}`;
      if (location.hash !== hashTarget) history.pushState(null, "", hashTarget);
    }

    const container = $("#pageContent");
    if (target === "filter") container.innerHTML = renderFilterPage();
    else if (target === "glossary") container.innerHTML = renderGlossaryPage(focusTerm);
    else if (target === "shops") container.innerHTML = renderShopsPage();
    else if (target === "stays") container.innerHTML = renderStaysPage();
    else if (target === "plan") container.innerHTML = renderPlanPage();
    else container.innerHTML = renderBookNode(NODES.get(target));

    if (NODES.has(target)) {
      mountSpotMiniMap(NODES.get(target));
    } else if (activeMiniMap) {
      activeMiniMap.destroy();
      activeMiniMap = null;
    }

    const scroller = $("#pageScroll");
    if (focusTerm) {
      setTimeout(() => {
        const el = $(`#gloss-${focusTerm}`);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 40);
    } else if (opts.preserveScroll) {
      if (scroller) scroller.scrollTop = oldScroll;
      window.scrollTo({top:oldWindowY});
      if (oldFocusId) document.getElementById(oldFocusId)?.focus({preventScroll:true});
    } else {
      if (scroller) scroller.scrollTop = 0;
      window.scrollTo({ top: 0 });
    }

    syncChrome();
    syncMap();
  }

  function syncChrome() {
    $("#filterBtn").classList.toggle("active", currentRoute === "filter");
    $("#glossaryBtn").classList.toggle("active", currentRoute === "glossary");
    if ($("#shopsBtn")) $("#shopsBtn").classList.toggle("active", currentRoute === "shops");
    if ($("#staysBtn")) $("#staysBtn").classList.toggle("active", currentRoute === "stays");
    $("#planBtn").classList.toggle("active", currentRoute === "plan");
    $("#mbFilter").classList.toggle("active", currentRoute === "filter");
    $("#mbPlan").classList.toggle("active", currentRoute === "plan");

    const cnt = planner.getActive().saved.length;
    const b1 = $("#planCount");
    const b2 = $("#mbPlanCnt");
    b1.textContent = String(cnt);
    b1.hidden = cnt === 0;
    b2.textContent = String(cnt);
    b2.hidden = cnt === 0;

    const navFooter = $("#pageNav");
    const idx = FLAT_PAGES.indexOf(currentRoute);
    const prevBtn = $("#prevPageBtn");
    const nextBtn = $("#nextPageBtn");
    const mbPrev = $("#mbPrev");
    const mbNext = $("#mbNext");

    if (idx < 0) {
      navFooter.hidden = true;
      mbPrev.disabled = false;
      mbNext.disabled = true;
    } else {
      navFooter.hidden = false;
      const prevId = idx > 0 ? FLAT_PAGES[idx - 1] : null;
      const nextId = idx < FLAT_PAGES.length - 1 ? FLAT_PAGES[idx + 1] : null;
      prevBtn.disabled = !prevId;
      nextBtn.disabled = !nextId;
      mbPrev.disabled = !prevId;
      mbNext.disabled = !nextId;
      prevBtn.dataset.nav = prevId || "";
      nextBtn.dataset.nav = nextId || "";
      $("#prevPageName").textContent = prevId ? NODES.get(prevId).name : "已是卷首";
      $("#nextPageName").textContent = nextId ? NODES.get(nextId).name : "已是卷末";
      $("#pageFolio").textContent = `${idx + 1} / ${FLAT_PAGES.length}`;
    }

    $$(".toc-link").forEach((el) => {
      el.classList.toggle("active", el.dataset.nav === currentRoute);
    });
  }

  /* ---------- TOC Drawer ---------- */
  function buildTOC() {
    const body = $("#tocBody");
    const savedSet = new Set(planner.getActive().saved);

    let html = `
      <div style="margin-bottom:10px;display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <button type="button" class="btn btn-sm" data-nav="root">⌂ 卷首总览</button>
        <button type="button" class="btn btn-sm" data-nav="filter">◈ 筛选·时令</button>
        <button type="button" class="btn btn-sm" data-nav="shops">🛍 必逛小店</button>
        <button type="button" class="btn btn-sm" data-nav="stays">🏨 酒店·餐厅</button>
        <button type="button" class="btn btn-sm" data-nav="glossary">文 随行辞典</button>
        <button type="button" class="btn btn-sm" data-nav="winter-rain-backups">☁ 雨雪备选</button>
        <button type="button" class="btn btn-sm btn-primary" data-nav="plan">✦ 2月方案 (${savedSet.size})</button>
      </div>
    `;

    const activeRegion = (NODES.get(currentRoute) || {})._regionId || "berner";

    for (const reg of BOOK.children) {
      const openAttr = reg.id === activeRegion ? " open" : "";
      let inner = `<button type="button" class="toc-link${currentRoute === reg.id ? " active" : ""}" data-nav="${reg.id}"><span>卷首导览</span><small>${SPECIAL_IDS.has(reg.id) ? "专题概览" : "大区概览"}</small></button>`;
      for (const dest of reg.children || []) {
        inner += `<div class="toc-dest-label">${esc(dest.name)}</div>`;
        for (const sp of dest.children || []) {
          const mark = savedSet.has(sp.id) ? "✦" : "";
          inner += `<button type="button" class="toc-link${currentRoute === sp.id ? " active" : ""}" data-nav="${sp.id}"><span>${esc(
            sp.name
          )}</span><span style="color:var(--seal);font-size:12px">${mark}</span></button>`;
        }
      }
      html += `
        <details class="toc-region"${openAttr}>
          <summary>
            <span style="display:inline-flex;align-items:center;gap:8px">
              <span class="toc-dot" style="background:${reg.color || "#2f607d"}"></span>
              <span>${esc(reg.name)}</span>
            </span>
            <span style="font-size:11px;color:var(--muted)">${collectAllLeaves(reg).length}</span>
          </summary>
          <div class="toc-children">${inner}</div>
        </details>
      `;
    }
    body.innerHTML = html;
  }

  function openTOC() {
    buildTOC();
    $("#drawerBackdrop").hidden = false;
    $("#tocDrawer").hidden = false;
  }
  function closeTOC() {
    $("#drawerBackdrop").hidden = true;
    $("#tocDrawer").hidden = true;
  }

  /* ---------- Inline Term Popover ---------- */
  function openTermPopover(termId, anchorEl) {
    const item = TERM_MAP.get(termId);
    if (!item) return;
    const pop = $("#termPopover");
    $("#termPopCat").textContent = item.cat;
    $("#termPopTitle").textContent = item.term;
    $("#termPopForeign").textContent = item.foreign || "";
    $("#termPopSum").textContent = item.summary;
    $("#termPopDetail").textContent = item.detail;
    $("#termPopAll").dataset.nav = `glossary/${item.id}`;

    pop.hidden = false;
    const rect = anchorEl.getBoundingClientRect();
    const popW = Math.min(340, window.innerWidth - 24);
    const popH = pop.offsetHeight || 220;
    let left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left + rect.width / 2 - popW / 2));
    let top = rect.bottom + 8;
    if (top + popH > window.innerHeight - 16) {
      top = Math.max(12, rect.top - popH - 8);
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function closeTermPopover() {
    $("#termPopover").hidden = true;
  }

  /* ---------- Instant Global Search ---------- */
  function runSearch(q) {
    const box = $("#searchResults");
    const clearBtn = $("#searchClear");
    const query = q.trim().toLowerCase();
    clearBtn.hidden = !query;
    srActiveIdx = -1;

    if (!query) {
      box.hidden = true;
      return;
    }

    const results = [];
    for (const n of NODES.values()) {
      if (n.kind === "root") continue;
      const hay = `${n.name} ${n.sub || ""} ${n.lead || ""} ${n.hub || ""} ${(n.tags || []).map((t) => (CFG.tags[t] ? CFG.tags[t].label : "")).join(" ")}`.toLowerCase();
      if (hay.includes(query)) {
        const boost = n.name.toLowerCase().includes(query) ? 2 : 1;
        const kindTxt =
          n.kind === "train"
            ? (n.tags || []).includes("longhike")
              ? "长线徒步"
              : "观光列车"
            : n.kind === "region"
            ? "大区/专题"
            : n.kind === "dest"
            ? "目的地"
            : n.kind === "article"
            ? "百科"
            : "景点";
        results.push({
          score: boost,
          nav: n.id,
          title: n.name,
          sub: n.sub || n._regionName || "",
          kind: kindTxt,
        });
      }
    }
    for (const g of GLOSSARY) {
      const hay = `${g.term} ${g.foreign || ""} ${(g.aliases || []).join(" ")} ${g.summary}`.toLowerCase();
      if (hay.includes(query)) {
        results.push({
          score: g.term.toLowerCase().includes(query) ? 2 : 1,
          nav: `glossary/${g.id}`,
          title: g.term,
          sub: g.summary,
          kind: "词典",
        });
      }
    }

    for (const cg of CITY_SHOPS) {
      for (const s of cg.shops) {
        const hay = `${s.name} ${cg.city} ${s.area || ""} ${s.cat} ${s.mustBuy || ""} ${s.why || ""}`.toLowerCase();
        if (hay.includes(query)) {
          results.push({
            score: s.name.toLowerCase().includes(query) ? 2 : 1,
            nav: `shops/${cg.id}`,
            title: s.name,
            sub: `${cg.city} · ${s.mustBuy || s.area}`,
            kind: "小店",
          });
        }
      }
    }

    for (const cg of STAYS_DINING) {
      for (const h of cg.hotels || []) {
        const hay = `${h.name} ${cg.city} ${h.brand || ""} ${h.group} ${h.area || ""} ${h.why || ""}`.toLowerCase();
        if (hay.includes(query)) {
          results.push({
            score: h.name.toLowerCase().includes(query) ? 2 : 1,
            nav: `stays/${cg.id}`,
            title: h.name,
            sub: `${cg.city} · ${h.brand} · ${h.priceChf?`预算参考 ${h.priceChf} CHF/间/晚（非指定日期报价）`:'指定日期待报价'}`,
            kind: "酒店",
          });
        }
      }
      for (const r of cg.restaurants || []) {
        const hay = `${r.name} ${cg.city} ${r.dishes || ""} ${r.area || ""} ${r.tier || ""}`.toLowerCase();
        if (hay.includes(query)) {
          results.push({
            score: r.name.toLowerCase().includes(query) ? 2 : 1,
            nav: `stays/${cg.id}`,
            title: r.name,
            sub: `${cg.city} · ${r.priceEstimate?`人均预算${r.priceEstimate.lowChf}–${r.priceEstimate.highChf}`:`人均~${r.priceChf}`} CHF · ${r.dishes}`,
            kind: "餐厅",
          });
        }
      }
    }

    results.sort((a, b) => b.score - a.score);
    const top = results.slice(0, 14);

    if (!top.length) {
      box.innerHTML = `<div class="sr-empty">未找到与「${esc(q)}」匹配的条目或词典</div>`;
    } else {
      box.innerHTML = top
        .map(
          (r) => `
        <button type="button" class="sr-item" data-search-nav="${r.nav}">
          <span class="sr-main">
            <span class="sr-title">${esc(r.title)}</span>
            <span class="sr-sub">${esc(r.sub)}</span>
          </span>
          <span class="sr-kind">${esc(r.kind)}</span>
        </button>
      `
        )
        .join("");
    }
    box.hidden = false;
  }

  /* ---------- Share & Poster Modal ---------- */
  function openShareModal() {
    const hash = planner.encodeShareHash();
    const base = location.href.split("#")[0];
    const shareUrl = `${base}${hash}`;
    const qrSvg = global.SwissQR.toSVG(shareUrl);

    $("#modalTitle").textContent = "分享链接与离线二维码";
    $("#modalBody").innerHTML = `
      <div class="share-box">
        <p style="margin:0;font-size:13.5px;color:var(--ink-2)">路线已编码为分享链接。修正版预设保留日期、返程日与交通账本；自定义路线保留景点日序和日期，仍需补查票价。预算参数不随链接传送。</p>
        <div class="share-url-row">
          <input type="text" id="shareUrlInput" value="${esc(shareUrl)}" readonly>
          <button type="button" class="btn btn-primary" id="copyShareUrlBtn">复制链接</button>
        </div>
        <div class="qr-wrap">
          <div class="qr-svg-box">${qrSvg || "链接较长，请使用复制链接分享。"}</div>
          <div>
            <strong style="display:block;margin-bottom:4px">手机扫码同步手帖</strong>
            <p style="margin:0;font-size:12.5px;color:var(--ink-2);line-height:1.55">内置 JavaScript 二维码生成器；分享使用完整网址。跨设备使用前请确认扫码打开的是本行程，过长链接请直接复制。</p>
          </div>
        </div>
      </div>
    `;
    $("#modalBackdrop").hidden = false;
  }

  function openPosterModal() {
    const p = planner.getActive();
    const hash = planner.encodeShareHash();
    const shareUrl = `${location.href.split("#")[0]}${hash}`;
    const dataUrl = planner.renderPosterDataURL(shareUrl);

    $("#modalTitle").textContent = "手账风瑞士行程长图";
    $("#modalBody").innerHTML = `
      <div class="share-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <span style="font-size:13px;color:var(--ink-2)">已按 2x 高清分辨率排版绘制，含路线缩略地图、逐日卡片与二维码。</span>
          <a class="btn btn-primary btn-sm" href="${dataUrl}" download="${esc(p.name)}.png" style="text-decoration:none">↓ 下载高清 PNG</a>
        </div>
        <img class="poster-preview" src="${dataUrl}" alt="瑞士行程长图预览">
      </div>
    `;
    $("#modalBackdrop").hidden = false;
  }

  function closeModal() {
    $("#modalBackdrop").hidden = true;
  }

  /* ---------- Theme Toggle ---------- */
  function applyThemeIcon() {
    const cur = document.documentElement.getAttribute("data-theme");
    const isDark =
      cur === "dark" ||
      (!cur && window.matchMedia("(prefers-color-scheme: dark)").matches);
    $("#themeIco").textContent = isDark ? "☾" : "☀";
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme");
    const isDark =
      cur === "dark" ||
      (!cur && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const next = isDark ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("swiss-techo-theme", next);
    } catch (e) {}
    applyThemeIcon();
    if (map) map.render();
    showToast(next === "dark" ? "已切换至夜间护眼模式" : "已切换至日间纸张模式");
  }

  /* ---------- Event Wiring ---------- */
  function bindGlobalEvents() {
    $("#homeBtn").addEventListener("click", () => navigate("root"));
    $("#tocBtn").addEventListener("click", openTOC);
    $("#tocClose").addEventListener("click", closeTOC);
    $("#drawerBackdrop").addEventListener("click", closeTOC);
    $("#filterBtn").addEventListener("click", () => navigate("filter"));
    $("#glossaryBtn").addEventListener("click", () => navigate("glossary"));
    if ($("#shopsBtn")) $("#shopsBtn").addEventListener("click", () => {
      shopFilter = { city: "", cat: "全部" };
      navigate("shops");
    });
    if ($("#staysBtn")) $("#staysBtn").addEventListener("click", () => {
      stayFilter = { city: "", group: "全部", tier: "全部" };
      navigate("stays");
    });
    $("#planBtn").addEventListener("click", () => navigate("plan"));
    $("#themeBtn").addEventListener("click", toggleTheme);

    $("#mbToc").addEventListener("click", openTOC);
    $("#mbFilter").addEventListener("click", () => navigate("filter"));
    $("#mbPlan").addEventListener("click", () => navigate("plan"));
    $("#mbPrev").addEventListener("click", () => {
      if (FLAT_PAGES.indexOf(currentRoute) < 0) navigate("root");
      else if ($("#prevPageBtn").dataset.nav) navigate($("#prevPageBtn").dataset.nav);
    });
    $("#mbNext").addEventListener("click", () => {
      if ($("#nextPageBtn").dataset.nav) navigate($("#nextPageBtn").dataset.nav);
    });

    $("#mapToggleMobile").addEventListener("click", () => {
      const leaf = $("#mapLeaf");
      const btn = $("#mapToggleMobile");
      if (leaf.classList.contains("expanded")) {
        leaf.classList.remove("expanded");
        leaf.classList.add("collapsed");
        btn.textContent = "显示地图 ▾";
      } else if (leaf.classList.contains("collapsed")) {
        leaf.classList.remove("collapsed");
        btn.textContent = "放大地图 ▾";
      } else {
        leaf.classList.add("expanded");
        btn.textContent = "收起地图 ▴";
      }
      setTimeout(() => map && map.resize(), 240);
    });

    $("#mapLayerGroup").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-layer]");
      if (!btn || !map) return;
      $$("#mapLayerGroup .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      map.setLayer(btn.dataset.layer);
    });

    $("#mapTrailToggle").addEventListener("click", () => {
      if (!map) return;
      const next = !map.showTrails;
      $("#mapTrailToggle").classList.toggle("active", next);
      map.setTrailsOverlay(next);
      showToast(next ? "已叠加 swisstopo 官方三色徒步路网（放大可看清详细步道）" : "已关闭徒步路网叠加");
    });

    $("#mapZoomIn").addEventListener("click", () => map && map.zoomBy(0.8));
    $("#mapZoomOut").addEventListener("click", () => map && map.zoomBy(-0.8));
    $("#mapReset").addEventListener("click", () => map && map.resetView());

    $("#prevPageBtn").addEventListener("click", () => {
      const id = $("#prevPageBtn").dataset.nav;
      if (id) navigate(id);
    });
    $("#nextPageBtn").addEventListener("click", () => {
      const id = $("#nextPageBtn").dataset.nav;
      if (id) navigate(id);
    });

    $("#termPopClose").addEventListener("click", closeTermPopover);
    $("#termPopAll").addEventListener("click", () => {
      const nav = $("#termPopAll").dataset.nav || "glossary";
      closeTermPopover();
      navigate(nav);
    });
    $("#modalClose").addEventListener("click", closeModal);
    $("#modalBackdrop").addEventListener("click", (e) => {
      if (e.target === $("#modalBackdrop")) closeModal();
    });

    // Global Search
    const sInput = $("#searchInput");
    sInput.addEventListener("input", () => runSearch(sInput.value));
    sInput.addEventListener("focus", () => {
      if (sInput.value.trim()) runSearch(sInput.value);
    });
    sInput.addEventListener("keydown", (e) => {
      const items = $$("#searchResults .sr-item");
      if (e.key === "Escape") {
        $("#searchResults").hidden = true;
        sInput.blur();
      } else if (e.key === "ArrowDown" && items.length) {
        e.preventDefault();
        srActiveIdx = (srActiveIdx + 1) % items.length;
        items.forEach((el, i) => el.classList.toggle("active", i === srActiveIdx));
      } else if (e.key === "ArrowUp" && items.length) {
        e.preventDefault();
        srActiveIdx = (srActiveIdx - 1 + items.length) % items.length;
        items.forEach((el, i) => el.classList.toggle("active", i === srActiveIdx));
      } else if (e.key === "Enter" && items.length) {
        e.preventDefault();
        const pick = items[Math.max(0, srActiveIdx)];
        if (pick) {
          navigate(pick.dataset.searchNav);
          $("#searchResults").hidden = true;
          sInput.blur();
        }
      }
    });
    $("#searchClear").addEventListener("click", () => {
      sInput.value = "";
      runSearch("");
      sInput.focus();
    });

    // Delegated clicks
    document.addEventListener("click", (e) => {
      const rateButton=e.target.closest('[data-hotel-live]');
      if(rateButton){loadHotelRate(rateButton);return;}
      if (!e.target.closest("#searchWrap")) $("#searchResults").hidden = true;
      if (!e.target.closest("#termPopover") && !e.target.closest(".term-link")) {
        closeTermPopover();
      }

      const srBtn = e.target.closest("[data-search-nav]");
      if (srBtn) {
        $("#searchResults").hidden = true;
        navigate(srBtn.dataset.searchNav);
        return;
      }

      const termBtn = e.target.closest("[data-term]");
      if (termBtn) {
        e.stopPropagation();
        openTermPopover(termBtn.dataset.term, termBtn);
        return;
      }

      const toggleSave = e.target.closest("[data-toggle-save]");
      if (toggleSave) {
        e.stopPropagation();
        const id = toggleSave.dataset.toggleSave;
        const n = NODES.get(id);
        const added = planner.toggleSpot(id);
        showToast(added ? `已加入手帖清单：${n ? n.name : id}` : `已移出清单：${n ? n.name : id}`);
        navigate(currentRoute, { skipHash: true });
        return;
      }

      if (e.target.closest("#focusMapBtn")) {
        const n = NODES.get(currentRoute);
        if (n && Array.isArray(n.route) && n.route.length >= 2) map.fitPoints(n.route, 50, 10.6, true);
        else if (n && n.lat != null) map.flyTo(n.lat, n.lng, Math.max(13, n.zoom || 13), true);
        return;
      }

      const filterTag = e.target.closest("[data-filter-tag]");
      if (filterTag) {
        filterState = { tags: [filterTag.dataset.filterTag], month: 0, region: "" };
        navigate("filter");
        return;
      }

      const toggleTag = e.target.closest("[data-toggle-tag]");
      if (toggleTag) {
        const tid = toggleTag.dataset.toggleTag;
        const i = filterState.tags.indexOf(tid);
        if (i >= 0) filterState.tags.splice(i, 1);
        else filterState.tags.push(tid);
        navigate("filter", { skipHash: true });
        return;
      }

      const selMonth = e.target.closest("[data-sel-month]");
      if (selMonth) {
        const m = Number(selMonth.dataset.selMonth);
        filterState.month = filterState.month === m ? 0 : m;
        navigate("filter", { skipHash: true });
        return;
      }

      const selRegion = e.target.closest("[data-sel-region]");
      if (selRegion) {
        filterState.region = selRegion.dataset.selRegion;
        navigate("filter", { skipHash: true });
        return;
      }

      if (e.target.closest("#resetFilterBtn")) {
        filterState = { tags: [], month: 0, region: "" };
        navigate("filter", { skipHash: true });
        return;
      }

      const glossCat = e.target.closest("[data-gloss-cat]");
      if (glossCat) {
        glossaryCat = glossCat.dataset.glossCat;
        navigate("glossary", { skipHash: true });
        return;
      }

      const mmStep = e.target.closest("[data-mm-focus]");
      if (mmStep && activeMiniMap) {
        const idx = Number(mmStep.dataset.mmFocus);
        $$(".poi-step").forEach((el, i) => el.classList.toggle("active", i === idx));
        activeMiniMap.focusPoi(idx);
        return;
      }

      const shopCityBtn = e.target.closest("[data-shop-city]");
      if (shopCityBtn) {
        shopFilter.city = shopCityBtn.dataset.shopCity;
        navigate("shops");
        return;
      }

      const shopCatBtn = e.target.closest("[data-shop-cat]");
      if (shopCatBtn) {
        shopFilter.cat = shopCatBtn.dataset.shopCat;
        navigate("shops", { skipHash: true });
        return;
      }

      const stayCityBtn = e.target.closest("[data-stay-city]");
      if (stayCityBtn) {
        stayFilter.city = stayCityBtn.dataset.stayCity;
        navigate("stays");
        return;
      }

      const stayGroupBtn = e.target.closest("[data-stay-group]");
      if (stayGroupBtn) {
        stayFilter.group = stayGroupBtn.dataset.stayGroup;
        navigate("stays", { skipHash: true });
        return;
      }

      const stayTierBtn = e.target.closest("[data-stay-tier]");
      if (stayTierBtn) {
        stayFilter.tier = stayTierBtn.dataset.stayTier;
        navigate("stays", { skipHash: true });
        return;
      }

      const pickPass = e.target.closest("[data-pick-pass]");
      if (pickPass) {
        budgetOpts.selectedPass = pickPass.dataset.pickPass;
        navigate("plan", { skipHash: true });
        return;
      }

      const flyShop = e.target.closest("[data-fly-shop]");
      if (flyShop && map) {
        const parts = flyShop.dataset.flyShop.split(",");
        const lat = Number(parts[0]), lng = Number(parts[1]);
        const name = parts.slice(2).join(",");
        if (!isNaN(lat) && !isNaN(lng)) {
          map.flyTo(lat, lng, 14.8, true);
          showToast(`已在左侧地图定位：${name}`);
        }
        return;
      }

      // Planner actions
      const switchPlan = e.target.closest("[data-switch-plan]");
      if (switchPlan) {
        focusedLeg = null;
        planner.switchPlan(switchPlan.dataset.switchPlan);
        navigate("plan", { skipHash: true });
        return;
      }
      if (e.target.closest("#newPlanBtn")) {
        const name = prompt("给新方案起个名字：", `瑞士方案 ${planner.getPlans().length + 1}`);
        if (name !== null) {
          planner.createPlan(name.trim() || undefined);
          navigate("plan", { skipHash: true });
        }
        return;
      }
      if (e.target.closest("#renamePlanBtn")) {
        const name = prompt("修改当前方案名称：", planner.getActive().name);
        if (name && name.trim()) {
          planner.renamePlan(name);
          navigate("plan", { skipHash: true });
        }
        return;
      }
      if (e.target.closest("#deletePlanBtn")) {
        if (confirm(`确定要清空/删除方案「${planner.getActive().name}」吗？`)) {
          planner.deleteActivePlan();
          navigate("plan", { skipHash: true });
        }
        return;
      }

      const presetBtn = e.target.closest("[data-load-preset]");
      if (presetBtn) {
        const pr = CFG.presets.find((x) => x.id === presetBtn.dataset.loadPreset);
        if (pr) {
          focusedLeg = null;
          planner.loadPreset(pr);
          showToast(`已载入并排程：${pr.name}`);
          navigate("plan", { skipHash: true });
        }
        return;
      }

      if (e.target.closest("#autoScheduleBtn")) {
        if (!planner.getActive().saved.length) {
          showToast("请先收藏至少 1 个地点，或载入下方官方预设路线");
          return;
        }
        focusedLeg = null;
        planner.autoSchedule(true);
        showToast("已按瑞士地理聚类与最短路径重排多日行程");
        navigate("plan", { skipHash: true });
        return;
      }

      const focusLegBtn = e.target.closest("[data-focus-leg]");
      if (focusLegBtn) {
        const [dNum, lIdx] = focusLegBtn.dataset.focusLeg.split(":").map(Number);
        if (focusedLeg && focusedLeg.day === dNum && focusedLeg.idx === lIdx) {
          focusedLeg = null;
        } else {
          const activeP = planner.getActive();
          const dayObj = (activeP.schedule || []).find((x) => x.day === dNum);
          let lg = dayObj && Array.isArray(dayObj.legs) ? dayObj.legs[lIdx] : null;
          if (!lg) {
            const mp = CFG.presets.find(
              (pr) => (activeP.presetId && pr.id === activeP.presetId) || pr.name === activeP.name
            );
            const pd = mp && mp.daysPlan ? mp.daysPlan.find((x) => x.day === dNum) : null;
            lg = pd && activeP.presetRevision === mp.revision && JSON.stringify(dayObj?.stops)===JSON.stringify(pd.stops) && Array.isArray(pd.legs) ? pd.legs[lIdx] : null;
          }
          if (lg) {
            focusedLeg = { day: dNum, idx: lIdx, leg: lg };
            showToast(`左图已标出 D${dNum} 第${lIdx + 1}段：${lg.from} → ${lg.to}（${lg.duration}）`);
          }
        }
        navigate("plan", { skipHash: true, preserveScroll: true });
        if (window.matchMedia("(max-width: 960px)").matches) {
          $("#mapLeaf").classList.remove("collapsed");
          $("#mapLeaf").classList.add("expanded");
          $("#mapLeaf").scrollIntoView({behavior:"smooth",block:"start"});
          $("#mapToggleMobile").textContent="收起地图";
        }
        return;
      }

      if (e.target.closest("[data-clear-leg]")) {
        focusedLeg = null;
        navigate("plan", { skipHash: true });
        return;
      }

      const selDay = e.target.closest("[data-select-day]");
      if (selDay) {
        focusedLeg = null;
        planner.setSelectedDay(Number(selDay.dataset.selectDay));
        navigate("plan", { skipHash: true });
        return;
      }

      const mvStop = e.target.closest("[data-move-stop]");
      if (mvStop) {
        const [d, s, delta] = mvStop.dataset.moveStop.split(":").map(Number);
        planner.moveStop(d, s, delta);
        navigate("plan", { skipHash: true });
        return;
      }

      const shDay = e.target.closest("[data-shift-day]");
      if (shDay) {
        const [d, s, delta] = shDay.dataset.shiftDay.split(":").map(Number);
        planner.shiftStopDay(d, s, delta);
        navigate("plan", { skipHash: true });
        return;
      }

      if (e.target.closest("#sharePlanBtn")) {
        openShareModal();
        return;
      }
      if (e.target.closest("#posterBtn")) {
        openPosterModal();
        return;
      }
      if (e.target.closest("#copyShareUrlBtn")) {
        const inp = $("#shareUrlInput");
        if (inp) {
          inp.select();
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(inp.value).then(() => showToast("分享链接已复制！"));
          } else {
            document.execCommand("copy");
            showToast("分享链接已复制！");
          }
        }
        return;
      }

      if (e.target.closest("#importSharedBtn") && pendingShared) {
        planner.importSharedPlan(pendingShared);
        showToast(`已导入行程：${pendingShared.name}`);
        pendingShared = null;
        navigate("plan");
        return;
      }
      if (e.target.closest("#dismissSharedBtn")) {
        pendingShared = null;
        navigate("plan");
        return;
      }

      const navEl = e.target.closest("[data-nav]");
      if (navEl) {
        closeTOC();
        navigate(navEl.dataset.nav);
      }
    });

    // Planner Settings
    document.addEventListener("change", (e) => {
      if(e.target.matches('[data-hotel-nights],[data-hotel-rooms]')){
        const box=e.target.closest('[data-hotel-prices]'),q=hotelPriceSelection(box);
        const h=STAYS_DINING.flatMap(c=>c.hotels||[]).find(h=>h.id===q.hotelId);
        if(!h)return;
        box._rateTicket=Symbol();
        $('[data-hotel-estimate]',box).textContent=global.SwissHotelRates.estimate(h,Number($('[data-hotel-nights]',box).value),q.occupancies.length);
        $('[data-hotel-booking]',box).href=global.SwissHotelRates.bookingUrl(h.name,q);
        $('[data-hotel-result]',box).textContent='已更新日期和人数，请重新查询。进入平台后确认2＋1分房或三成人同房许可。';
        const b=$('[data-hotel-live]',box);if(b)b.disabled=false;return;
      }
      if(e.target.dataset.familyOption){
        const family=CFG.routeFamilies.find(f=>f.id===e.target.dataset.familyOption);
        const card=e.target.closest('[data-route-family]');
        if(!family || !card)return;
        const values={};card.querySelectorAll('[data-family-key]').forEach(el=>values[el.dataset.familyKey]=el.value);
        const pr=CFG.presets.find(p=>p.familyId===family.id && ['base','summit','branch'].every(key=>p[key+'Key']===values[key]));
        if(!pr){showToast('分支组合不可用，请重新选择');return;}
        familyChoices.set(family.id,pr.id);focusedLeg=null;planner.loadPreset(pr);
        navigate('plan',{skipHash:true,preserveScroll:true});return;
      }

      if (e.target.id === "planDays") {
        planner.updateSettings({ days: Number(e.target.value) });
        if (planner.getActive().schedule.length) planner.autoSchedule(true);
        navigate("plan", { skipHash: true });
      } else if (e.target.id === "planPace") {
        planner.updateSettings({ pace: e.target.value });
        if (planner.getActive().schedule.length) planner.autoSchedule(true);
        navigate("plan", { skipHash: true });
      } else if (e.target.id === "planMode") {
        planner.updateSettings({ mode: e.target.value });
        navigate("plan", { skipHash: true });
      } else if (e.target.id === "planGateway") {
        planner.updateSettings({ gateway: e.target.value });
        if (planner.getActive().schedule.length) planner.autoSchedule(true);
        navigate("plan", { skipHash: true });
      } else if (e.target.id === "bAdults") {
        budgetOpts.adults = Number(e.target.value);
        navigate("plan", { skipHash: true, preserveScroll: true });
      } else if (e.target.id === "bKids") {
        budgetOpts.kids = Number(e.target.value);
        navigate("plan", { skipHash: true, preserveScroll: true });
      } else if (e.target.id === "bDining") {
        budgetOpts.diningTier = Number(e.target.value);
        navigate("plan", { skipHash: true, preserveScroll: true });
      } else if (e.target.id === "bRooms") {
        budgetOpts.hotelRooms = Number(e.target.value);
        navigate("plan", { skipHash: true, preserveScroll: true });
      } else if (e.target.id === "bNightly") {
        budgetOpts.hotelNightlyChf = Math.max(0, Number(e.target.value) || 0);
        navigate("plan", { skipHash: true, preserveScroll: true });
      } else if (e.target.id === "bPtsNights") {
        budgetOpts.pointsNights = Number(e.target.value);
        navigate("plan", { skipHash: true, preserveScroll: true });
      } else if (e.target.id === "bSupersaver") {
        budgetOpts.supersaverDiscount = !!e.target.checked;
        navigate("plan", { skipHash: true, preserveScroll: true });
      } else if (["bCityTax","bOther","bBuffer","bFx"].includes(e.target.id)) {
        const keys={bCityTax:"cityTaxPerNight",bOther:"otherChf",bBuffer:"contingencyPct",bFx:"fxRate"};
        budgetOpts[keys[e.target.id]]=Number(e.target.value);
        navigate("plan", {skipHash:true,preserveScroll:true});
      } else if (e.target.id === "bFirstClass") {
        budgetOpts.firstClass = !!e.target.checked;
        navigate("plan", { skipHash: true, preserveScroll: true });
      }
    });

    $("#pageContent").addEventListener("mouseover", (e) => {
      const card = e.target.closest("[data-hover-pin]");
      if (card && map) map.setHovered(card.dataset.hoverPin);
    });
    $("#pageContent").addEventListener("mouseout", (e) => {
      const card = e.target.closest("[data-hover-pin]");
      if (card && map) map.setHovered(null);
    });

    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        $("#searchInput").focus();
      } else if (e.key === "ArrowLeft" && $("#prevPageBtn").dataset.nav && !$("#prevPageBtn").disabled) {
        navigate($("#prevPageBtn").dataset.nav);
      } else if (e.key === "ArrowRight" && $("#nextPageBtn").dataset.nav && !$("#nextPageBtn").disabled) {
        navigate($("#nextPageBtn").dataset.nav);
      } else if (e.key === "Escape") {
        closeTOC();
        closeModal();
        closeTermPopover();
      }
    });

    // Mobile Swipe
    (function setupSwipe() {
      const target = $("#pageLeaf");
      const hint = $("#swipeHint");
      let x0 = 0, y0 = 0, t0 = 0, dx = 0, active = false;

      target.addEventListener(
        "touchstart",
        (e) => {
          if (window.innerWidth > 960 || e.touches.length !== 1) return;
          if (e.target.closest("[data-noswipe], input, select, textarea, .map-stage")) return;
          const t = e.touches[0];
          x0 = t.clientX;
          y0 = t.clientY;
          t0 = Date.now();
          dx = 0;
          active = x0 > 16 && x0 < window.innerWidth - 16;
        },
        { passive: true }
      );

      target.addEventListener(
        "touchmove",
        (e) => {
          if (!active) return;
          const t = e.touches[0];
          dx = t.clientX - x0;
          const dy = t.clientY - y0;
          if (Math.abs(dy) > Math.abs(dx) * 1.1 && Math.abs(dy) > 12) {
            active = false;
            hint.style.opacity = 0;
            return;
          }
          if (Math.abs(dx) > 28) {
            const next = dx < 0;
            const btn = next ? $("#nextPageBtn") : $("#prevPageBtn");
            if (btn.disabled || $("#pageNav").hidden) {
              hint.style.opacity = 0;
              return;
            }
            hint.textContent = next ? "›" : "‹";
            hint.style.left = next ? "auto" : "10px";
            hint.style.right = next ? "10px" : "auto";
            hint.style.opacity = String(Math.min(1, (Math.abs(dx) - 28) / 55));
          }
        },
        { passive: true }
      );

      target.addEventListener(
        "touchend",
        () => {
          hint.style.opacity = 0;
          if (!active) return;
          active = false;
          const fast = Date.now() - t0 < 420;
          if (Math.abs(dx) > (fast ? 58 : 105)) {
            const btn = dx < 0 ? $("#nextPageBtn") : $("#prevPageBtn");
            if (!btn.disabled && btn.dataset.nav) navigate(btn.dataset.nav);
          }
        },
        { passive: true }
      );
    })();

    window.addEventListener("hashchange", handleHash);
  }

  function handleHash() {
    const h = location.hash || "";
    if (/^#share=v[12]\|/.test(h)) {
      const dec = planner.decodeShareHash(h);
      if (dec) {
        pendingShared = dec;
        navigate("plan", { skipHash: true });
        return;
      }
    }
    const clean = h.replace(/^#/, "") || "root";
    navigate(clean, { skipHash: true });
  }

  /* ---------- Bootstrap ---------- */
  async function init() {
    applyThemeIcon();
    try {
      const data = await loadData();
      CFG = data.cfg;
      GLOSSARY = data.glossary;
      BOOK = data.book;
      PHOTOS = data.photos || {};
      SPOT_MAPS = data.spotMaps || {};
      CITY_SHOPS = data.cityShops || [];
      STAYS_DINING = data.staysDining || [];

      indexBook(BOOK);
      indexGlossary(GLOSSARY);

      planner = new global.SwissPlanner({
        cfg: CFG,
        getNode: (id) => NODES.get(id),
        getAllPlannable: () => ALL_PLANNABLE,
        onChange: () => syncChrome(),
      });

      map = new global.SwissMap({
        stage: $("#mapStage"),
        canvas: $("#mapCanvas"),
        overlay: $("#mapOverlay"),
        tooltip: $("#mapTooltip"),
        attribEl: $("#mapAttrib"),
        cfg: CFG,
        onSelect: (id) => {
          if (id && id.startsWith("shop-")) {
            for (const cg of CITY_SHOPS) {
              const s = cg.shops.find((x) => x.id === id);
              if (s) {
                map.flyTo(s.lat, s.lng, 15.2, true);
                showToast(`${s.name} · ${s.mustBuy.slice(0, 26)}`);
                return;
              }
            }
          }
          if (id && (id.startsWith("htl-") || id.startsWith("eat-"))) {
            for (const cg of STAYS_DINING) {
              const found = [...(cg.hotels || []), ...(cg.restaurants || [])].find((x) => x.id === id);
              if (found) {
                if(Number.isFinite(found.lat)&&Number.isFinite(found.lng))map.flyTo(found.lat, found.lng, 15.0, true);
                showToast(`${found.name} · ${found.priceChf?`预算参考 ${found.priceChf} CHF`:'指定日期待报价'}`);
                return;
              }
            }
          }
          if (id && (id.startsWith("leg-") || /^d\d+-lp-/.test(id))) {
            const m = (map.markers || []).find((x) => x.id === id);
            if (m) {
              map.flyTo(m.lat, m.lng, 12.6, true);
              showToast(`${m.name}${m.sub ? " · " + m.sub : ""}`);
            }
            return;
          }
          navigate(id);
        },
      });

      bindGlobalEvents();
      handleHash();
    } catch (err) {
      $("#pageContent").innerHTML = `
        <div class="highlights-box">
          <h3>加载失败</h3>
          <p>${esc(err.message || err)}</p>
        </div>
      `;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
