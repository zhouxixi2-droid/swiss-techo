/* ==========================================================================
   SwissMap v2 — Zero-dependency Alpine Vector + swisstopo + OSM/Topo + Trails
   ========================================================================== */
(function (global) {
  "use strict";

  const TILE_SIZE = 256;
  const esc = value => String(value ?? "").replace(/[&<>"\']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","\'":"&#39;"}[c]));

  function lng2worldX(lng, z) {
    return ((lng + 180) / 360) * TILE_SIZE * Math.pow(2, z);
  }
  function lat2worldY(lat, z) {
    const rad = (lat * Math.PI) / 180;
    return (
      ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
      TILE_SIZE *
      Math.pow(2, z)
    );
  }
  function worldX2lng(wx, z) {
    return (wx / (TILE_SIZE * Math.pow(2, z))) * 360 - 180;
  }
  function worldY2lat(wy, z) {
    const n = Math.PI - (2 * Math.PI * wy) / (TILE_SIZE * Math.pow(2, z));
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  class SwissMap {
    constructor(opts) {
      this.stage = opts.stage;
      this.canvas = opts.canvas;
      this.overlay = opts.overlay;
      this.tooltip = opts.tooltip;
      this.attribEl = opts.attribEl;
      this.cfg = opts.cfg;
      this.onSelect = opts.onSelect || (() => {});

      this.ctx = this.canvas.getContext("2d");
      this.layer = "vector"; // "vector" | "swisstopo" | "osm" | "topo"
      this.showTrails = false; // swisstopo official hiking trails overlay
      this.center = { lat: this.cfg.defaultCenter[0], lng: this.cfg.defaultCenter[1] };
      this.zoom = this.cfg.defaultZoom || 7.7;
      this.minZoom = 6.5;
      this.maxZoom = 15.5;

      this.width = 480;
      this.height = 640;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.tileCache = new Map();
      this.markers = [];
      this.routes = [];
      this.hoveredId = null;
      this.pinElements = new Map();

      this._anim = null;
      this._drag = null;
      this._lastTarget = null;

      this._bindEvents();
      this.resize();
    }

    _cssVar(name, fallback) {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
    }

    resize() {
      const rect = this.stage.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      this.width = rect.width;
      this.height = rect.height;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.render();
    }

    project(lat, lng) {
      const cx = lng2worldX(this.center.lng, this.zoom);
      const cy = lat2worldY(this.center.lat, this.zoom);
      const px = lng2worldX(lng, this.zoom) - cx + this.width / 2;
      const py = lat2worldY(lat, this.zoom) - cy + this.height / 2;
      return [px, py];
    }

    unproject(px, py) {
      const cx = lng2worldX(this.center.lng, this.zoom);
      const cy = lat2worldY(this.center.lat, this.zoom);
      return {
        lat: worldY2lat(cy + (py - this.height / 2), this.zoom),
        lng: worldX2lng(cx + (px - this.width / 2), this.zoom),
      };
    }

    _updateAttrib() {
      if (!this.attribEl) return;
      let base = "手绘山河示意图 · WGS84";
      if (this.layer === "swisstopo") base = "© swisstopo 瑞士联邦测绘局";
      else if (this.layer === "osm") base = "© OpenStreetMap contributors";
      else if (this.layer === "topo") base = "© OpenTopoMap (CC-BY-SA) · OSM";
      if (this.showTrails) base += " + 徒步路网 © swisstopo";
      this.attribEl.textContent = base;
    }

    setLayer(layer) {
      this.layer = layer;
      this._updateAttrib();
      this.render();
    }

    setTrailsOverlay(on) {
      this.showTrails = !!on;
      this._updateAttrib();
      if (this.showTrails && this.zoom < 10.2) {
        this.zoomBy(10.5 - this.zoom);
      } else {
        this.render();
      }
    }

    setData({ markers, routes }) {
      this.markers = markers || [];
      this.routes = routes || [];
      this._rebuildPins();
      this.render();
    }

    setHovered(id) {
      this.hoveredId = id || null;
      this.pinElements.forEach((el, mid) => {
        el.classList.toggle("hover", mid === this.hoveredId);
      });
    }

    flyTo(lat, lng, zoom, animate = true) {
      const targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
      this._lastTarget = { type: "point", lat, lng, zoom: targetZoom };
      if (!animate) {
        this.center = { lat, lng };
        this.zoom = targetZoom;
        this.render();
        return;
      }
      this._animateTo(lat, lng, targetZoom);
    }

    fitPoints(points, padding = 58, maxZ = 12.2, animate = true) {
      if (!points || !points.length) return;
      if (points.length === 1) {
        this.flyTo(points[0][0], points[0][1], Math.min(maxZ, 12.4), animate);
        return;
      }
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      for (const [lat, lng] of points) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }
      const cLat = (minLat + maxLat) / 2;
      const cLng = (minLng + maxLng) / 2;
      const availW = Math.max(120, this.width - padding * 2);
      const availH = Math.max(120, this.height - padding * 2);

      let lo = this.minZoom, hi = Math.min(maxZ, this.maxZoom);
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        const dx = Math.abs(lng2worldX(maxLng, mid) - lng2worldX(minLng, mid));
        const dy = Math.abs(lat2worldY(minLat, mid) - lat2worldY(maxLat, mid));
        if (dx <= availW && dy <= availH) lo = mid;
        else hi = mid;
      }
      this._lastTarget = { type: "points", points, padding, maxZ };
      if (!animate) {
        this.center = { lat: cLat, lng: cLng };
        this.zoom = lo;
        this.render();
      } else {
        this._animateTo(cLat, cLng, lo);
      }
    }

    resetView() {
      if (!this._lastTarget) {
        this.flyTo(this.cfg.defaultCenter[0], this.cfg.defaultCenter[1], this.cfg.defaultZoom, true);
      } else if (this._lastTarget.type === "points") {
        this.fitPoints(this._lastTarget.points, this._lastTarget.padding, this._lastTarget.maxZ, true);
      } else {
        this.flyTo(this._lastTarget.lat, this._lastTarget.lng, this._lastTarget.zoom, true);
      }
    }

    zoomBy(delta, anchorPx, anchorPy) {
      if (this._anim) cancelAnimationFrame(this._anim);
      const nextZ = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom + delta));
      if (Math.abs(nextZ - this.zoom) < 0.001) return;
      if (anchorPx != null && anchorPy != null) {
        const before = this.unproject(anchorPx, anchorPy);
        this.zoom = nextZ;
        const afterPx = this.project(before.lat, before.lng);
        const cx = lng2worldX(this.center.lng, this.zoom) + (afterPx[0] - anchorPx);
        const cy = lat2worldY(this.center.lat, this.zoom) + (afterPx[1] - anchorPy);
        this.center = { lat: worldY2lat(cy, this.zoom), lng: worldX2lng(cx, this.zoom) };
      } else {
        this.zoom = nextZ;
      }
      this.render();
    }

    _animateTo(tLat, tLng, tZoom) {
      if (this._anim) cancelAnimationFrame(this._anim);
      const sLat = this.center.lat;
      const sLng = this.center.lng;
      const sZoom = this.zoom;
      const start = performance.now();
      const dur = 420;
      const step = (now) => {
        const p = Math.min(1, (now - start) / dur);
        const ease = 1 - Math.pow(1 - p, 3);
        this.center.lat = sLat + (tLat - sLat) * ease;
        this.center.lng = sLng + (tLng - sLng) * ease;
        this.zoom = sZoom + (tZoom - sZoom) * ease;
        this.render();
        if (p < 1) this._anim = requestAnimationFrame(step);
        else this._anim = null;
      };
      this._anim = requestAnimationFrame(step);
    }

    _tileUrl(layer, z, x, y) {
      if (layer === "swisstopo") {
        return `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/${z}/${x}/${y}.jpeg`;
      }
      if (layer === "trails") {
        return `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swisstlm3d-wanderwege/default/current/3857/${z}/${x}/${y}.png`;
      }
      if (layer === "osm") {
        return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
      }
      return `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`;
    }

    _getTile(layer, z, x, y) {
      const key = `${layer}/${z}/${x}/${y}`;
      if (this.tileCache.has(key)) return this.tileCache.get(key);
      const img = new Image();
      img.crossOrigin = "anonymous";
      const rec = { img, loaded: false, failed: false };
      img.onload = () => {
        rec.loaded = true;
        this.render();
      };
      img.onerror = () => {
        rec.failed = true;
      };
      img.src = this._tileUrl(layer, z, x, y);
      if (this.tileCache.size > 320) {
        const firstKey = this.tileCache.keys().next().value;
        this.tileCache.delete(firstKey);
      }
      this.tileCache.set(key, rec);
      return rec;
    }

    _drawTileLayer(ctx, layerName, alpha = 1, applyDarkDim = true) {
      const tz = Math.max(6, Math.min(16, Math.round(this.zoom)));
      const scale = Math.pow(2, this.zoom - tz);
      const tileScreen = TILE_SIZE * scale;
      const cx = lng2worldX(this.center.lng, this.zoom);
      const cy = lat2worldY(this.center.lat, this.zoom);

      const minWorldX = cx - this.width / 2;
      const minWorldY = cy - this.height / 2;
      const maxWorldX = cx + this.width / 2;
      const maxWorldY = cy + this.height / 2;

      const x0 = Math.floor(minWorldX / tileScreen);
      const x1 = Math.floor(maxWorldX / tileScreen);
      const y0 = Math.floor(minWorldY / tileScreen);
      const y1 = Math.floor(maxWorldY / tileScreen);
      const maxIdx = Math.pow(2, tz) - 1;

      let anyLoaded = false;
      ctx.save();
      ctx.globalAlpha = alpha;
      for (let tx = x0; tx <= x1; tx++) {
        for (let ty = y0; ty <= y1; ty++) {
          if (tx < 0 || ty < 0 || tx > maxIdx || ty > maxIdx) continue;
          const rec = this._getTile(layerName, tz, tx, ty);
          if (rec.loaded) {
            anyLoaded = true;
            const dx = tx * tileScreen - minWorldX;
            const dy = ty * tileScreen - minWorldY;
            ctx.drawImage(rec.img, dx, dy, tileScreen + 0.5, tileScreen + 0.5);
          }
        }
      }
      ctx.restore();

      const isDark =
        document.documentElement.getAttribute("data-theme") === "dark" ||
        (!document.documentElement.getAttribute("data-theme") &&
          window.matchMedia("(prefers-color-scheme: dark)").matches);
      if (applyDarkDim && anyLoaded && isDark) {
        ctx.fillStyle = "rgba(18, 24, 34, 0.24)";
        ctx.fillRect(0, 0, this.width, this.height);
      }
      return anyLoaded;
    }

    _drawVectorBase(ctx) {
      const geo = this.cfg.geo;
      const bg = this._cssVar("--map-bg", "#e7e1d1");
      const land = this._cssVar("--map-land", "#f3ecdc");
      const ridge = this._cssVar("--map-ridge", "#d9ceb5");
      const water = this._cssVar("--map-water", "#9cc0d6");
      const river = this._cssVar("--map-river", "#7ea8c4");
      const border = this._cssVar("--map-border", "#8d7f68");
      const label = this._cssVar("--map-label", "#4a453b");

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, this.width, this.height);

      // Subtle topographic lat/lng graticule
      ctx.save();
      ctx.strokeStyle = "rgba(128, 120, 102, 0.14)";
      ctx.lineWidth = 1;
      for (let lat = 45.5; lat <= 48.0; lat += 0.5) {
        const [, y] = this.project(lat, 8.0);
        if (y < -10 || y > this.height + 10) continue;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(this.width, y);
        ctx.stroke();
      }
      for (let lng = 5.5; lng <= 11.0; lng += 0.5) {
        const [x] = this.project(46.8, lng);
        if (x < -10 || x > this.width + 10) continue;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.height);
        ctx.stroke();
      }
      ctx.restore();

      // Switzerland polygon
      if (geo && geo.border) {
        ctx.save();
        ctx.beginPath();
        geo.border.forEach(([lat, lng], i) => {
          const [x, y] = this.project(lat, lng);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.shadowColor = "rgba(40, 35, 25, 0.16)";
        ctx.shadowBlur = 18;
        ctx.shadowOffsetY = 4;
        ctx.fillStyle = land;
        ctx.fill();
        ctx.shadowColor = "transparent";

        ctx.save();
        ctx.clip();

        if (geo.alpsRidge) {
          ctx.beginPath();
          geo.alpsRidge.forEach(([lat, lng], i) => {
            const [x, y] = this.project(lat, lng);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = ridge;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.lineWidth = Math.max(24, (this.zoom - 5) * 16);
          ctx.globalAlpha = 0.52;
          ctx.stroke();
          ctx.lineWidth = Math.max(10, (this.zoom - 5) * 6);
          ctx.globalAlpha = 0.68;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        if (geo.rivers) {
          ctx.strokeStyle = river;
          ctx.lineWidth = Math.max(1.3, (this.zoom - 5.5) * 0.6);
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          for (const rv of geo.rivers) {
            ctx.beginPath();
            rv.coords.forEach(([lat, lng], i) => {
              const [x, y] = this.project(lat, lng);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            });
            ctx.stroke();
          }
        }
        ctx.restore();

        ctx.strokeStyle = border;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Liechtenstein highlight
      if (geo && geo.liechtenstein) {
        ctx.save();
        ctx.beginPath();
        geo.liechtenstein.forEach(([lat, lng], i) => {
          const [x, y] = this.project(lat, lng);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.fillStyle = "rgba(182, 67, 54, 0.12)";
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }

      // Lakes
      if (geo && geo.lakes) {
        ctx.save();
        for (const lk of geo.lakes) {
          ctx.beginPath();
          lk.coords.forEach(([lat, lng], i) => {
            const [x, y] = this.project(lat, lng);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.closePath();
          ctx.fillStyle = water;
          ctx.fill();
          ctx.strokeStyle = river;
          ctx.lineWidth = 0.85;
          ctx.stroke();

          if (this.zoom >= 8.3) {
            const mid = lk.coords[Math.floor(lk.coords.length / 3)];
            const [lx, ly] = this.project(mid[0], mid[1]);
            ctx.font = "italic 10px system-ui, sans-serif";
            ctx.fillStyle = river;
            ctx.textAlign = "center";
            ctx.fillText(lk.name, lx, ly + 10);
          }
        }
        ctx.restore();
      }

      // Major Alpine peaks
      if (geo && geo.peaks) {
        ctx.save();
        ctx.font = "10px system-ui, sans-serif";
        ctx.textAlign = "center";
        for (const pk of geo.peaks) {
          const [x, y] = this.project(pk.lat, pk.lng);
          if (x < -40 || x > this.width + 40 || y < -30 || y > this.height + 30) continue;
          ctx.fillStyle = border;
          ctx.beginPath();
          ctx.moveTo(x, y - 5);
          ctx.lineTo(x - 4.2, y + 3);
          ctx.lineTo(x + 4.2, y + 3);
          ctx.closePath();
          ctx.fill();

          if (this.zoom >= 7.7) {
            ctx.fillStyle = label;
            ctx.globalAlpha = 0.72;
            ctx.fillText(pk.name, x, y + 13);
            ctx.globalAlpha = 1;
          }
        }
        ctx.restore();
      }

      // Neighbor watermarks
      if (this.zoom <= 9.2) {
        ctx.save();
        ctx.font = "600 10.5px Georgia, serif";
        ctx.fillStyle = label;
        ctx.globalAlpha = 0.34;
        ctx.textAlign = "center";
        const neighbors = [
          ["DE · 德国", 47.80, 8.30],
          ["FR · 法国", 46.85, 6.12],
          ["FR · 夏慕尼勃朗峰", 45.88, 6.82],
          ["IT · 意大利", 45.82, 8.35],
          ["AT · 奥地利", 47.25, 10.12],
          ["LI · 列支敦士登", 47.17, 9.78],
        ];
        for (const [txt, lat, lng] of neighbors) {
          const [x, y] = this.project(lat, lng);
          ctx.fillText(txt, x, y);
        }
        ctx.restore();
      }
    }

    _drawRoutes(ctx) {
      if (!this.routes || !this.routes.length) return;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const rt of this.routes) {
        if (!rt.coords || rt.coords.length < 2) continue;
        if (rt.active) {
          ctx.beginPath();
          rt.coords.forEach(([lat, lng], i) => {
            const [x, y] = this.project(lat, lng);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = "rgba(255, 252, 245, 0.88)";
          ctx.lineWidth = 6.5;
          ctx.setLineDash([]);
          ctx.stroke();
        }

        ctx.beginPath();
        rt.coords.forEach(([lat, lng], i) => {
          const [x, y] = this.project(lat, lng);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = rt.color || this._cssVar("--seal", "#b64336");
        ctx.lineWidth = rt.active ? 3.4 : 1.8;
        ctx.globalAlpha = rt.active ? 0.96 : 0.34;
        ctx.setLineDash(rt.dashed ? [5, 5] : []);
        ctx.stroke();

        if (rt.active) {
          ctx.setLineDash([]);
          for (const [lat, lng] of rt.coords) {
            const [x, y] = this.project(lat, lng);
            ctx.beginPath();
            ctx.arc(x, y, 3.6, 0, Math.PI * 2);
            ctx.fillStyle = "#fff";
            ctx.fill();
            ctx.strokeStyle = rt.color || "#b64336";
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }

          // Directional arrowhead at midpoint when requested
          if (rt.arrow && rt.coords.length >= 2) {
            const p0 = this.project(rt.coords[0][0], rt.coords[0][1]);
            const p1 = this.project(rt.coords[rt.coords.length - 1][0], rt.coords[rt.coords.length - 1][1]);
            const dx = p1[0] - p0[0];
            const dy = p1[1] - p0[1];
            const dist = Math.hypot(dx, dy);
            if (dist > 28) {
              const mx = (p0[0] + p1[0]) / 2;
              const my = (p0[1] + p1[1]) / 2;
              const ang = Math.atan2(dy, dx);
              ctx.save();
              ctx.translate(mx, my);
              ctx.rotate(ang);
              ctx.beginPath();
              ctx.moveTo(7, 0);
              ctx.lineTo(-5, -5.2);
              ctx.lineTo(-5, 5.2);
              ctx.closePath();
              ctx.fillStyle = rt.color || "#b64336";
              ctx.fill();
              ctx.strokeStyle = "#fff";
              ctx.lineWidth = 1.4;
              ctx.stroke();
              ctx.restore();
            }
          }

          // Floating route pill label (duration / mode / fare)
          if (rt.label && rt.coords.length >= 2) {
            const midIdx = Math.floor(rt.coords.length / 2);
            const pa = this.project(rt.coords[Math.max(0, midIdx - 1)][0], rt.coords[Math.max(0, midIdx - 1)][1]);
            const pb = this.project(rt.coords[midIdx][0], rt.coords[midIdx][1]);
            const lx = (pa[0] + pb[0]) / 2;
            const ly = (pa[1] + pb[1]) / 2 - (rt.labelOffsetY || 16);
            ctx.save();
            ctx.font = "600 11px -apple-system, 'PingFang SC', sans-serif";
            const tw = ctx.measureText(rt.label).width;
            const bw = tw + 14;
            const bh = 20;
            const bx = lx - bw / 2;
            const by = ly - bh / 2;
            ctx.fillStyle = "rgba(255, 253, 248, 0.96)";
            ctx.strokeStyle = rt.color || "#b64336";
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 9) : ctx.rect(bx, by, bw, bh);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = "#1f2937";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(rt.label, lx, ly + 0.5);
            ctx.restore();
          }
        }
      }
      ctx.restore();
    }

    _rebuildPins() {
      this.overlay.innerHTML = "";
      this.pinElements.clear();
      for (const m of this.markers) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "map-pin";
        if (m.kind === "region") btn.classList.add("is-region");
        if (m.active) btn.classList.add("active");
        if (m.saved) btn.classList.add("is-saved");
        if (m.dimmed) btn.classList.add("dimmed");
        if (m.id === this.hoveredId) btn.classList.add("hover");
        if (m.color) btn.style.setProperty("--pin-color", m.color);

        const dotHtml =
          m.num != null
            ? `<span class="pin-num">${esc(m.num)}</span>`
            : `<span class="pin-dot"></span>`;
        const showLabel = m.showLabel !== false;
        btn.innerHTML = `${dotHtml}${showLabel ? `<span class="pin-label">${esc(m.shortName || m.name)}</span>` : ""}`;

        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.onSelect(m.id);
        });
        btn.addEventListener("mouseenter", () => {
          this.setHovered(m.id);
          this._showTooltip(m);
        });
        btn.addEventListener("mouseleave", () => {
          this.setHovered(null);
          this._hideTooltip();
        });

        this.overlay.appendChild(btn);
        this.pinElements.set(m.id, btn);
      }
    }

    _positionPins() {
      const boxes = [];
      // Prioritize active, numbered, saved, region pins first
      const sorted = this.markers.slice().sort((a, b) => {
        const score = (m) =>
          (m.active ? 100 : 0) +
          (m.num != null ? 80 : 0) +
          (m.kind === "region" ? 60 : 0) +
          (m.saved ? 40 : 0) +
          (m.dimmed ? -20 : 10);
        return score(b) - score(a);
      });

      for (const m of sorted) {
        const el = this.pinElements.get(m.id);
        if (!el) continue;
        const [x, y] = this.project(m.lat, m.lng);
        const visible = x > -40 && x < this.width + 40 && y > -30 && y < this.height + 30;
        el.style.display = visible ? "inline-flex" : "none";
        if (!visible) continue;
        el.style.left = `${x.toFixed(1)}px`;
        el.style.top = `${y.toFixed(1)}px`;

        const lbl = el.querySelector(".pin-label");
        if (lbl) {
          const forceShow = m.active || m.num != null || m.kind === "region";
          if (!forceShow && m.dimmed) {
            lbl.style.display = "none";
          } else {
            const box = { x1: x - 6, y1: y - 12, x2: x + 94, y2: y + 12 };
            const collides = boxes.some(
              (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
            );
            if (!forceShow && collides) {
              lbl.style.display = "none";
            } else {
              lbl.style.display = "";
              boxes.push(box);
            }
          }
        }
      }
    }

    _showTooltip(m) {
      if (!this.tooltip) return;
      const [x, y] = this.project(m.lat, m.lng);
      this.tooltip.innerHTML = `<strong>${esc(m.name)}</strong>${
        m.elevation ? `<div style="font-size:11px;opacity:.78">海拔 ${esc(m.elevation)}</div>` : ""
      }${m.sub ? `<div style="font-size:11px;opacity:.7">${esc(m.sub)}</div>` : ""}`;
      this.tooltip.hidden = false;
      const left = Math.min(this.width - 200, Math.max(10, x + 14));
      const top = Math.max(58, y - 42);
      this.tooltip.style.left = `${left}px`;
      this.tooltip.style.top = `${top}px`;
    }

    _hideTooltip() {
      if (this.tooltip) this.tooltip.hidden = true;
    }

    render() {
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      this._drawVectorBase(ctx);
      if (this.layer === "swisstopo" || this.layer === "osm" || this.layer === "topo") {
        this._drawTileLayer(ctx, this.layer, 1, true);
      }
      if (this.showTrails) {
        this._drawTileLayer(ctx, "trails", 0.92, false);
      }
      this._drawRoutes(ctx);
      ctx.restore();
      this._positionPins();
    }

    _bindEvents() {
      this.stage.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".map-pin, .map-ctrl-top, .map-ctrl-bottom")) return;
        if (this._anim) cancelAnimationFrame(this._anim);
        this.stage.setPointerCapture(e.pointerId);
        this._drag = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          cx: lng2worldX(this.center.lng, this.zoom),
          cy: lat2worldY(this.center.lat, this.zoom),
        };
        this.stage.classList.add("dragging");
      });

      this.stage.addEventListener("pointermove", (e) => {
        if (!this._drag || this._drag.id !== e.pointerId) return;
        const dx = e.clientX - this._drag.x;
        const dy = e.clientY - this._drag.y;
        const nx = this._drag.cx - dx;
        const ny = this._drag.cy - dy;
        this.center = {
          lat: Math.max(44.8, Math.min(48.6, worldY2lat(ny, this.zoom))),
          lng: Math.max(4.8, Math.min(11.6, worldX2lng(nx, this.zoom))),
        };
        this.render();
      });

      const endDrag = (e) => {
        if (this._drag && this._drag.id === e.pointerId) {
          this._drag = null;
          this.stage.classList.remove("dragging");
        }
      };
      this.stage.addEventListener("pointerup", endDrag);
      this.stage.addEventListener("pointercancel", endDrag);

      this.stage.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const rect = this.stage.getBoundingClientRect();
          const delta = e.deltaY < 0 ? 0.45 : -0.45;
          this.zoomBy(delta, e.clientX - rect.left, e.clientY - rect.top);
        },
        { passive: false }
      );

      this.stage.addEventListener("dblclick", (e) => {
        if (e.target.closest(".map-pin, .map-ctrl-top")) return;
        const rect = this.stage.getBoundingClientRect();
        this.zoomBy(0.9, e.clientX - rect.left, e.clientY - rect.top);
      });

      if (typeof ResizeObserver !== "undefined") {
        new ResizeObserver(() => this.resize()).observe(this.stage);
      } else {
        window.addEventListener("resize", () => this.resize());
      }
    }
  }

  global.SwissMap = SwissMap;
})(window);
