/* ==========================================================================
   SpotMiniMap — Embedded Micro-Scale Interactive Guide Map for Every Spot
   Renders swisstopo / OSM street tiles + numbered sightseeing POIs ①→②→③→④
   ========================================================================== */
(function (global) {
  "use strict";

  const TILE = 256;
  const KIND_META = {
    gate:  { label: "入口/交通", color: "#2f607d" },
    view:  { label: "观景台",   color: "#3d6b56" },
    photo: { label: "经典机位", color: "#b64336" },
    play:  { label: "核心体验", color: "#7c5a85" },
    walk:  { label: "漫游路线", color: "#2e6a6e" },
    food:  { label: "餐饮补给", color: "#b87433" },
  };

  function lng2x(lng, z) {
    return ((lng + 180) / 360) * TILE * Math.pow(2, z);
  }
  function lat2y(lat, z) {
    const r = (lat * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * Math.pow(2, z);
  }
  function x2lng(wx, z) {
    return (wx / (TILE * Math.pow(2, z))) * 360 - 180;
  }
  function y2lat(wy, z) {
    const n = Math.PI - (2 * Math.PI * wy) / (TILE * Math.pow(2, z));
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  // Shared micro tile cache across page switches
  const SHARED_TILES = new Map();

  class SpotMiniMap {
    constructor(opts) {
      this.wrap = opts.wrap;
      this.canvas = opts.canvas;
      this.overlay = opts.overlay;
      this.scaleEl = opts.scaleEl;
      this.pois = opts.pois || [];
      this.routeCoords = opts.routeCoords || null;
      this.defaultLat = opts.lat;
      this.defaultLng = opts.lng;
      this.defaultZoom = opts.zoom || 14.2;
      this.onSelectPoi = opts.onSelectPoi || (() => {});

      this.ctx = this.canvas.getContext("2d");
      this.layer = "swisstopo"; // "swisstopo" | "osm" | "schematic"
      this.showTrails = false;
      this.activeIdx = 0;
      this.width = 640;
      this.height = 240;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.center = { lat: this.defaultLat, lng: this.defaultLng };
      this.zoom = this.defaultZoom;
      this._drag = null;
      this._destroyed = false;

      this._initBounds();
      this._bindEvents();
      this.resize();
      this._buildPins();
      this.render();
    }

    destroy() {
      this._destroyed = true;
      if (this._ro) this._ro.disconnect();
    }

    _initBounds() {
      const pts = this.pois.length
        ? this.pois.map((p) => [p.lat, p.lng])
        : Array.isArray(this.routeCoords) && this.routeCoords.length
        ? this.routeCoords
        : [[this.defaultLat, this.defaultLng]];

      if (pts.length === 1) {
        this.center = { lat: pts[0][0], lng: pts[0][1] };
        this.zoom = this.defaultZoom;
        return;
      }
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      for (const [la, ln] of pts) {
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
        if (ln < minLng) minLng = ln;
        if (ln > maxLng) maxLng = ln;
      }
      this.center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };

      const rect = this.wrap.getBoundingClientRect();
      const w = Math.max(280, rect.width || 620) - 88;
      const h = Math.max(160, rect.height || 240) - 74;

      let lo = 9.0, hi = Math.min(16.2, this.defaultZoom + 1.2);
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        const dx = Math.abs(lng2x(maxLng, mid) - lng2x(minLng, mid));
        const dy = Math.abs(lat2y(minLat, mid) - lat2y(maxLat, mid));
        if (dx <= w && dy <= h) lo = mid;
        else hi = mid;
      }
      this.zoom = Math.max(9.5, Math.min(16.0, lo));
      this._initCenter = { ...this.center };
      this._initZoom = this.zoom;
    }

    reset() {
      if (this._initCenter) {
        this.center = { ...this._initCenter };
        this.zoom = this._initZoom;
      } else {
        this.center = { lat: this.defaultLat, lng: this.defaultLng };
        this.zoom = this.defaultZoom;
      }
      this.render();
    }

    setLayer(layer) {
      this.layer = layer;
      this.render();
    }

    setTrails(on) {
      this.showTrails = !!on;
      this.render();
    }

    zoomBy(delta) {
      this.zoom = Math.max(8.5, Math.min(17.2, this.zoom + delta));
      this.render();
    }

    focusPoi(idx) {
      this.activeIdx = idx;
      const poi = this.pois[idx];
      if (poi) {
        this.center = { lat: poi.lat, lng: poi.lng };
        if (this.zoom < 14.0 && this.pois.length > 1) {
          this.zoom = Math.min(15.5, this.zoom + 0.6);
        }
      }
      this._syncActivePin();
      this.render();
    }

    resize() {
      if (this._destroyed) return;
      const rect = this.wrap.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;
      this.width = rect.width;
      this.height = rect.height;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.render();
    }

    project(lat, lng) {
      const cx = lng2x(this.center.lng, this.zoom);
      const cy = lat2y(this.center.lat, this.zoom);
      return [
        lng2x(lng, this.zoom) - cx + this.width / 2,
        lat2y(lat, this.zoom) - cy + this.height / 2,
      ];
    }

    _tileUrl(layer, z, x, y) {
      if (layer === "swisstopo") {
        return `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/${z}/${x}/${y}.jpeg`;
      }
      if (layer === "trails") {
        return `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swisstlm3d-wanderwege/default/current/3857/${z}/${x}/${y}.png`;
      }
      return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
    }

    _getTile(layer, z, x, y) {
      const key = `${layer}/${z}/${x}/${y}`;
      if (SHARED_TILES.has(key)) return SHARED_TILES.get(key);
      const img = new Image();
      img.crossOrigin = "anonymous";
      const rec = { img, loaded: false };
      img.onload = () => {
        rec.loaded = true;
        if (!this._destroyed) this.render();
      };
      img.src = this._tileUrl(layer, z, x, y);
      if (SHARED_TILES.size > 400) {
        SHARED_TILES.delete(SHARED_TILES.keys().next().value);
      }
      SHARED_TILES.set(key, rec);
      return rec;
    }

    _drawTiles(ctx, layerName, alpha = 1) {
      const tz = Math.max(8, Math.min(17, Math.round(this.zoom)));
      const scale = Math.pow(2, this.zoom - tz);
      const ts = TILE * scale;
      const cx = lng2x(this.center.lng, this.zoom);
      const cy = lat2y(this.center.lat, this.zoom);
      const minX = cx - this.width / 2;
      const minY = cy - this.height / 2;
      const x0 = Math.floor(minX / ts);
      const x1 = Math.floor((cx + this.width / 2) / ts);
      const y0 = Math.floor(minY / ts);
      const y1 = Math.floor((cy + this.height / 2) / ts);
      const maxI = Math.pow(2, tz) - 1;

      ctx.save();
      ctx.globalAlpha = alpha;
      for (let tx = x0; tx <= x1; tx++) {
        for (let ty = y0; ty <= y1; ty++) {
          if (tx < 0 || ty < 0 || tx > maxI || ty > maxI) continue;
          const rec = this._getTile(layerName, tz, tx, ty);
          if (rec.loaded) {
            ctx.drawImage(rec.img, tx * ts - minX, ty * ts - minY, ts + 0.5, ts + 0.5);
          }
        }
      }
      ctx.restore();
    }

    _drawSchematic(ctx) {
      const cs = getComputedStyle(document.documentElement);
      ctx.fillStyle = cs.getPropertyValue("--map-land").trim() || "#f3ecdc";
      ctx.fillRect(0, 0, this.width, this.height);

      // Subtle topographic grid + decorative contour ellipses around center
      ctx.save();
      ctx.strokeStyle = "rgba(120, 110, 92, 0.16)";
      ctx.lineWidth = 1;
      for (let x = 0; x < this.width; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.height);
        ctx.stroke();
      }
      for (let y = 0; y < this.height; y += 48) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(this.width, y);
        ctx.stroke();
      }
      const [cx, cy] = this.project(this.defaultLat, this.defaultLng);
      ctx.strokeStyle = "rgba(140, 125, 100, 0.2)";
      for (const r of [42, 86, 136]) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, r * 1.4, r * 0.85, -0.2, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawTrailLine(ctx) {
      const pts = this.pois.length >= 2
        ? this.pois.map((p) => [p.lat, p.lng])
        : Array.isArray(this.routeCoords) && this.routeCoords.length >= 2
        ? this.routeCoords
        : null;
      if (!pts) return;

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // White halo
      ctx.beginPath();
      pts.forEach(([la, ln], i) => {
        const [x, y] = this.project(la, ln);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "rgba(255, 253, 248, 0.9)";
      ctx.lineWidth = 5.5;
      ctx.stroke();

      // Vermilion dashed walking / touring path
      ctx.beginPath();
      pts.forEach(([la, ln], i) => {
        const [x, y] = this.project(la, ln);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "#b64336";
      ctx.lineWidth = 2.6;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Direction arrows on midpoints
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, y1] = this.project(pts[i][0], pts[i][1]);
        const [x2, y2] = this.project(pts[i + 1][0], pts[i + 1][1]);
        const dist = Math.hypot(x2 - x1, y2 - y1);
        if (dist < 38) continue;
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const ang = Math.atan2(y2 - y1, x2 - x1);
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.fillStyle = "#b64336";
        ctx.beginPath();
        ctx.moveTo(5, 0);
        ctx.lineTo(-4, -3.5);
        ctx.lineTo(-4, 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    _buildPins() {
      this.overlay.innerHTML = "";
      this._pinEls = [];
      const list = this.pois.length
        ? this.pois
        : [{ name: "核心地标位置", lat: this.defaultLat, lng: this.defaultLng, kind: "view" }];

      list.forEach((p, idx) => {
        const meta = KIND_META[p.kind] || KIND_META.view;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "mm-pin" + (idx === this.activeIdx ? " active" : "");
        btn.style.setProperty("--mm-col", meta.color);
        btn.innerHTML = `<span class="mm-num">${idx + 1}</span><span class="mm-lbl">${p.name}</span>`;
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.activeIdx = idx;
          this._syncActivePin();
          this.onSelectPoi(idx);
        });
        this.overlay.appendChild(btn);
        this._pinEls.push({ el: btn, poi: p });
      });
    }

    _syncActivePin() {
      if (!this._pinEls) return;
      this._pinEls.forEach(({ el }, i) => {
        el.classList.toggle("active", i === this.activeIdx);
      });
    }

    _positionPins() {
      if (!this._pinEls) return;
      for (const { el, poi } of this._pinEls) {
        const [x, y] = this.project(poi.lat, poi.lng);
        const vis = x > -30 && x < this.width + 30 && y > -20 && y < this.height + 20;
        el.style.display = vis ? "inline-flex" : "none";
        if (vis) {
          el.style.left = `${x.toFixed(1)}px`;
          el.style.top = `${y.toFixed(1)}px`;
        }
      }
    }

    _updateScale() {
      if (!this.scaleEl) return;
      const metersPerPx =
        (156543.03392 * Math.cos((this.center.lat * Math.PI) / 180)) / Math.pow(2, this.zoom);
      const rawM = metersPerPx * 72;
      const steps = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
      let best = steps[0];
      for (const s of steps) {
        if (rawM >= s * 0.7) best = s;
      }
      const px = Math.round(best / metersPerPx);
      this.scaleEl.style.width = `${Math.max(36, Math.min(110, px))}px`;
      this.scaleEl.textContent = best >= 1000 ? `${best / 1000} km` : `${best} m`;
    }

    render() {
      if (this._destroyed) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      this._drawSchematic(ctx);
      if (this.layer === "swisstopo" || this.layer === "osm") {
        this._drawTiles(ctx, this.layer, 1);
      }
      if (this.showTrails) {
        this._drawTiles(ctx, "trails", 0.9);
      }
      this._drawTrailLine(ctx);
      ctx.restore();

      this._positionPins();
      this._updateScale();
    }

    _bindEvents() {
      this.wrap.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".mm-pin, .mm-bar, .mm-zoom")) return;
        this.wrap.setPointerCapture(e.pointerId);
        this._drag = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          cx: lng2x(this.center.lng, this.zoom),
          cy: lat2y(this.center.lat, this.zoom),
        };
        this.wrap.classList.add("dragging");
      });
      this.wrap.addEventListener("pointermove", (e) => {
        if (!this._drag || this._drag.id !== e.pointerId) return;
        const nx = this._drag.cx - (e.clientX - this._drag.x);
        const ny = this._drag.cy - (e.clientY - this._drag.y);
        this.center = { lat: y2lat(ny, this.zoom), lng: x2lng(nx, this.zoom) };
        this.render();
      });
      const end = (e) => {
        if (this._drag && this._drag.id === e.pointerId) {
          this._drag = null;
          this.wrap.classList.remove("dragging");
        }
      };
      this.wrap.addEventListener("pointerup", end);
      this.wrap.addEventListener("pointercancel", end);

      if (typeof ResizeObserver !== "undefined") {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(this.wrap);
      }
    }
  }

  global.SpotMiniMap = SpotMiniMap;
  global.SPOT_POI_META = KIND_META;
})(window);
