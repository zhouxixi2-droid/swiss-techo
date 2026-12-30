/* ==========================================================================
   SwissPlanner — Wishlist, Multi-Version Auto-Itinerary, QR & Poster Export
   ========================================================================== */
(function (global) {
  "use strict";

  const STORAGE_KEY = "swiss-techo-plans-v1";

  /* ---------- Geographic Distance & Swiss Transit Estimation ---------- */
  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function estimateTransitMin(a, b, mode) {
    if (!a || !b || a.lat == null || b.lat == null) return 20;
    const km = haversineKm(a.lat, a.lng, b.lat, b.lng);
    if (km < 1.2) return 10;
    // Swiss alpine terrain factor
    const roadKm = km * 1.38;
    if (mode === "drive") {
      return Math.round(Math.min(300, Math.max(12, (roadKm / 58) * 60 + 8)));
    }
    // SBB train + bus average including transfer buffer
    const speedKmh = km > 45 ? 64 : 42;
    return Math.round(Math.min(320, Math.max(15, (roadKm / speedKmh) * 60 + 14)));
  }

  function formatMin(mins) {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60);
    const r = m % 60;
    if (!h) return `${r} 分钟`;
    if (!r) return `${h} 小时`;
    return `${h} 小时 ${r} 分`;
  }

  /* ---------- Minimal ISO/IEC 18004 QR Code Generator (Byte Mode, EC-M, V1-V10) ---------- */
  const QR = (function () {
    const EXP = new Uint8Array(512);
    const LOG = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

    function gfMul(a, b) {
      return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
    }

    function rsGenPoly(ecLen) {
      let poly = [1];
      for (let i = 0; i < ecLen; i++) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = EXP[i];
        for (let j = 0; j < poly.length; j++) {
          next[j] ^= poly[j];
          next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
      }
      return poly;
    }

    function rsEncode(data, ecLen) {
      const gen = rsGenPoly(ecLen);
      const rem = new Uint8Array(ecLen);
      for (let i = 0; i < data.length; i++) {
        const coef = data[i] ^ rem[0];
        for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], coef);
        rem[ecLen - 1] = gfMul(gen[ecLen], coef);
      }
      return rem;
    }

    // Version 1-10, Error Correction Level M
    // [maxBytes, blocks: [[count, totalCW, dataCW], ...], alignPositions, versionBits]
    const SPEC = [
      null,
      [14, [[1, 26, 16]], [], 0],
      [26, [[1, 44, 28]], [6, 18], 0],
      [42, [[1, 70, 44]], [6, 22], 0],
      [62, [[2, 50, 32]], [6, 26], 0],
      [84, [[2, 67, 43]], [6, 30], 0],
      [106, [[4, 43, 27]], [6, 34], 0],
      [122, [[4, 49, 31]], [6, 22, 38], 0x07c94],
      [152, [[2, 60, 38], [2, 61, 39]], [6, 24, 42], 0x085bc],
      [180, [[3, 58, 36], [2, 59, 37]], [6, 26, 46], 0x09a99],
      [213, [[4, 69, 43], [1, 70, 44]], [6, 28, 50], 0x0a4d3],
    ];

    function formatBits(mask) {
      // EC level M = 00
      let d = mask & 7;
      let rem = d << 10;
      for (let i = 4; i >= 0; i--) {
        if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
      }
      return ((d << 10) | rem) ^ 0x5412;
    }

    function encode(text) {
      const bytes = Array.from(new TextEncoder().encode(text));
      let ver = 0;
      for (let v = 1; v < SPEC.length; v++) {
        if (bytes.length <= SPEC[v][0]) {
          ver = v;
          break;
        }
      }
      if (!ver) return null;
      const [, blockSpec, alignPos, verBits] = SPEC[ver];
      const totalDataCW = blockSpec.reduce((s, [c, , d]) => s + c * d, 0);

      // Build bit stream
      const bits = [];
      const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
      };
      pushBits(0b0100, 4); // Byte mode
      pushBits(bytes.length, ver <= 9 ? 8 : 16);
      for (const b of bytes) pushBits(b, 8);
      pushBits(0, Math.min(4, totalDataCW * 8 - bits.length));
      while (bits.length % 8 !== 0) bits.push(0);

      const cw = [];
      for (let i = 0; i < bits.length; i += 8) {
        let v = 0;
        for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
        cw.push(v);
      }
      let pad = 0;
      while (cw.length < totalDataCW) {
        cw.push(pad % 2 === 0 ? 0xec : 0x11);
        pad++;
      }

      // Split into RS blocks & interleave
      const dataBlocks = [];
      const ecBlocks = [];
      let ptr = 0;
      for (const [count, totalLen, dataLen] of blockSpec) {
        const ecLen = totalLen - dataLen;
        for (let i = 0; i < count; i++) {
          const blk = cw.slice(ptr, ptr + dataLen);
          ptr += dataLen;
          dataBlocks.push(blk);
          ecBlocks.push(rsEncode(blk, ecLen));
        }
      }
      const finalBytes = [];
      const maxD = Math.max(...dataBlocks.map((b) => b.length));
      for (let i = 0; i < maxD; i++) {
        for (const b of dataBlocks) if (i < b.length) finalBytes.push(b[i]);
      }
      const maxE = Math.max(...ecBlocks.map((b) => b.length));
      for (let i = 0; i < maxE; i++) {
        for (const b of ecBlocks) if (i < b.length) finalBytes.push(b[i]);
      }

      // Build matrix
      const size = ver * 4 + 17;
      const mat = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
      const func = Array.from({ length: size }, () => new Uint8Array(size));

      const setFunc = (r, c, val) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        mat[r][c] = val ? 1 : 0;
        func[r][c] = 1;
      };

      const drawFinder = (r0, c0) => {
        for (let r = -1; r <= 7; r++) {
          for (let c = -1; c <= 7; c++) {
            const on =
              r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
              (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
            setFunc(r0 + r, c0 + c, on);
          }
        }
      };
      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);

      // Timing patterns
      for (let i = 8; i < size - 8; i++) {
        setFunc(6, i, i % 2 === 0);
        setFunc(i, 6, i % 2 === 0);
      }

      // Alignment patterns
      for (const ar of alignPos) {
        for (const ac of alignPos) {
          if (func[ar][ac]) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
              setFunc(ar + dr, ac + dc, on);
            }
          }
        }
      }

      // Dark module & reserve format areas
      setFunc(size - 8, 8, true);
      for (let i = 0; i < 9; i++) {
        if (!func[8][i]) setFunc(8, i, false);
        if (!func[i][8]) setFunc(i, 8, false);
      }
      for (let i = 0; i < 8; i++) {
        if (!func[8][size - 1 - i]) setFunc(8, size - 1 - i, false);
        if (!func[size - 1 - i][8]) setFunc(size - 1 - i, 8, false);
      }

      // Version info (V >= 7)
      if (ver >= 7) {
        for (let i = 0; i < 18; i++) {
          const bit = ((verBits >> i) & 1) === 1;
          const a = Math.floor(i / 3);
          const b = (i % 3) + size - 11;
          setFunc(a, b, bit);
          setFunc(b, a, bit);
        }
      }

      // Place data bits (mask 0: (r+c)%2 === 0, clean & reliable)
      const maskId = 0;
      let bitIdx = 0;
      const totalBits = finalBytes.length * 8;
      let upward = true;
      for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
          const r = upward ? size - 1 - vert : vert;
          for (let j = 0; j < 2; j++) {
            const c = right - j;
            if (func[r][c]) continue;
            let bit = 0;
            if (bitIdx < totalBits) {
              bit = (finalBytes[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            if ((r + c) % 2 === 0) bit ^= 1;
            mat[r][c] = bit;
          }
        }
        upward = !upward;
      }

      // Write format info
      const fmt = formatBits(maskId);
      for (let i = 0; i <= 5; i++) mat[8][i] = (fmt >> (14 - i)) & 1;
      mat[8][7] = (fmt >> 8) & 1;
      mat[8][8] = (fmt >> 7) & 1;
      mat[7][8] = (fmt >> 6) & 1;
      for (let i = 9; i < 15; i++) mat[14 - i][8] = (fmt >> (14 - i)) & 1;
      for (let i = 0; i < 8; i++) mat[8][size - 1 - i] = (fmt >> i) & 1;
      for (let i = 8; i < 15; i++) mat[size - 15 + i][8] = (fmt >> i) & 1;

      return mat;
    }

    function toSVG(text, fg = "#1e242d") {
      const mat = encode(text);
      if (!mat) return "";
      const n = mat.length;
      const q = 2;
      const total = n + q * 2;
      let d = "";
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (mat[r][c] === 1) d += `M${c + q},${r + q}h1v1h-1z`;
        }
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="100%" height="100%" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="${fg}"/></svg>`;
    }

    return { encode, toSVG };
  })();

  /* ---------- Planner State & Auto-Scheduler ---------- */
  class SwissPlanner {
    constructor(opts) {
      this.cfg = opts.cfg;
      this.getNode = opts.getNode;
      this.getAllPlannable = opts.getAllPlannable;
      this.onChange = opts.onChange || (() => {});

      this.state = this._load();
    }

    _defaultPlan(name = "我的瑞士方案") {
      return {
        id: "plan-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        name,
        days: 6,
        pace: "balanced", // relaxed | balanced | active
        mode: "transit",  // transit | drive
        gateway: "zurich",
        saved: [],        // list of spot IDs
        schedule: [],     // array of { day, hub, regionId, stops: [id, ...] }
        selectedDay: 0,   // 0 = all days, 1..N = specific day highlight
      };
    }

    _load() {
      try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        if (parsed && Array.isArray(parsed.plans)) {
          const plans = parsed.plans.filter(p => p && typeof p === "object").slice(0, 30).map((p, i) => {
            const base = this._defaultPlan();
            const validIds = list => Array.isArray(list) ? [...new Set(list.filter(id => typeof id === "string" && this.getNode(id)))].slice(0,250) : [];
            const clean = { ...base, id:/^[a-zA-Z0-9_-]{1,80}$/.test(p.id || "") ? p.id : base.id,
              name:typeof p.name === "string" ? p.name.slice(0,100) : base.name,
              days:Math.max(1,Math.min(30,Number(p.days)||6)), pace:["relaxed","balanced","active"].includes(p.pace)?p.pace:"balanced",
              mode:p.mode === "drive" ? "drive" : "transit", gateway:(this.cfg.gateways || []).some(g => g.id===p.gateway) ? p.gateway : base.gateway,
              saved:validIds(p.saved), selectedDay:Math.max(0, Math.min(30, Number(p.selectedDay)||0)), schedule:[] };
            const preset = (this.cfg.presets || []).find(pr => pr.id === p.presetId);
            if (preset) clean.presetId=preset.id;
            const retired=(this.cfg.retiredPresets||[]).find(pr=>pr.id===p.presetId || pr.id===p.retiredPresetId);
            if (retired) clean.retiredPresetId=retired.id;
            for (const key of ["startDate","endDate"]) if (/^\d{4}-\d{2}-\d{2}$/.test(p[key] || "")) clean[key]=p[key];
            clean.presetRevision=Number(p.presetRevision)||0;
            if (typeof p.stayPlan === "string") clean.stayPlan=p.stayPlan.slice(0,1000);
            if (typeof p.transitTag === "string") clean.transitTag=p.transitTag.slice(0,1000);
            clean.schedule=(Array.isArray(p.schedule)?p.schedule:[]).filter(d=>d&&typeof d==='object').slice(0,30).map((d,j)=>{
              const stops=validIds(d.stops), rec=this._buildDayRecord(j+1,stops);
              if (typeof d.hub === "string") rec.hub=d.hub.slice(0,300);
              if (preset && clean.presetRevision === preset.revision) {
                // Only restore canonical legs when stops still match; edited days need new transport pricing.
                const canonical=preset.daysPlan && preset.daysPlan[j];
                if (canonical && JSON.stringify(stops)===JSON.stringify(canonical.stops)) {
                  for (const key of ["legs","transport","optionalStops","attractionOverrides","reservations","date","rainBackup","backupIds","timeSummary","trainVariant","title","scenery","timeline","walk"]) {
                    if (canonical[key] != null) rec[key]=JSON.parse(JSON.stringify(canonical[key]));
                  }
                }
              }
              return rec;
            });
            clean.saved=validIds([...clean.saved,...clean.schedule.flatMap(d=>d.stops)]);
            return clean;
          });
          const ids=new Set(); const unique=plans.filter(p=>!ids.has(p.id)&&ids.add(p.id));
          if (unique.length) return {activeId:unique.some(p=>p.id===parsed.activeId)?parsed.activeId:unique[0].id,plans:unique};
        }
      } catch (e) { /* Invalid/blocked storage falls back to an intact empty plan. */ }
      const p=this._defaultPlan("我的瑞士手帖");
      return {activeId:p.id,plans:[p]};
    }

    _save() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (e) {}
      this.onChange();
    }

    getActive() {
      return (
        this.state.plans.find((p) => p.id === this.state.activeId) || this.state.plans[0]
      );
    }

    getPlans() {
      return this.state.plans;
    }

    switchPlan(planId) {
      if (this.state.plans.some((p) => p.id === planId)) {
        this.state.activeId = planId;
        this._save();
      }
    }

    createPlan(name) {
      const p = this._defaultPlan(name || `方案 ${this.state.plans.length + 1}`);
      this.state.plans.push(p);
      this.state.activeId = p.id;
      this._save();
      return p;
    }

    renamePlan(name) {
      const p = this.getActive();
      if (name && name.trim()) {
        p.name = name.trim().slice(0, 32);
        this._save();
      }
    }

    deleteActivePlan() {
      if (this.state.plans.length <= 1) {
        const p = this.getActive();
        p.saved = [];
        p.schedule = [];
        p.selectedDay = 0;
        this._save();
        return;
      }
      this.state.plans = this.state.plans.filter((p) => p.id !== this.state.activeId);
      this.state.activeId = this.state.plans[0].id;
      this._save();
    }

    isSaved(spotId) {
      return this.getActive().saved.includes(spotId);
    }

    toggleSpot(spotId) {
      const p = this.getActive();
      const idx = p.saved.indexOf(spotId);
      let added = false;
      if (idx >= 0) {
        p.saved.splice(idx, 1);
        p.schedule.forEach((d) => {
          d.stops = d.stops.filter((id) => id !== spotId);
        });
        if (!p.startDate) p.schedule = p.schedule.filter((d) => d.stops.length > 0);
        this._reindexDays(p);
      } else {
        p.saved.push(spotId);
        added = true;
      }
      this._save();
      return added;
    }

    updateSettings(patch) {
      const p = this.getActive();
      Object.assign(p, patch);
      this._save();
    }

    setSelectedDay(dayNum) {
      const p = this.getActive();
      p.selectedDay = p.selectedDay === dayNum ? 0 : dayNum;
      this._save();
    }

    loadPreset(preset) {
      const p = this.getActive();
      p.presetId = preset.id || "";
      delete p.retiredPresetId;
      p.presetRevision = preset.revision || 0;
      p.startDate = preset.startDate || "";
      p.endDate = preset.endDate || "";
      p.nights = preset.nights;
      p.name = preset.name;
      p.stayPlan = preset.stayPlan || "";
      p.transitTag = preset.transitTag || "";
      p.days = preset.days;
      p.pace = preset.pace || "balanced";
      p.mode = preset.mode || "transit";
      p.gateway = preset.gateway || "zurich";
      p.saved = preset.spots.filter((id) => !!this.getNode(id));
      p.selectedDay = 0;
      if (Array.isArray(preset.daysPlan) && preset.daysPlan.length) {
        p.schedule = preset.daysPlan.map((d, i) => {
          const validStops = (d.stops || []).filter((id) => !!this.getNode(id));
          const rec = this._buildDayRecord(i + 1, validStops);
          if (d.hub) rec.hub = d.hub;
          if (d.rainBackup) rec.rainBackup = d.rainBackup;
          if (d.timeSummary) rec.timeSummary = d.timeSummary;
          if (d.costSummary) rec.costSummary = d.costSummary;
          for (const key of ["legs","transport","optionalStops","attractionOverrides","reservations","date","trainVariant","title","scenery","timeline","walk"]) {
            if (d[key] != null) rec[key]=JSON.parse(JSON.stringify(d[key]));
          }
          if (Array.isArray(d.backupIds)) {
            rec.backupIds = d.backupIds.filter((id) => !!this.getNode(id));
          }
          return rec;
        });
      } else {
        this.autoSchedule(false);
      }
      this._save();
    }

    /* ---------- Geographic Clustering + TSP Auto-Scheduler ---------- */
    autoSchedule(persist = true) {
      const p = this.getActive();
      const spots = p.saved.map((id) => this.getNode(id)).filter((n) => n && n.lat != null);
      if (!spots.length) {
        p.schedule = [];
        p.selectedDay = 0;
        if (persist) this._save();
        return [];
      }

      const targetDays = Math.max(1, Math.min(14, Number(p.days) || 5));
      const paceBudget = p.pace === "relaxed" ? 330 : p.pace === "active" ? 560 : 440;
      const gw = (this.cfg.gateways || []).find((g) => g.id === p.gateway) || {
        lat: 47.3769,
        lng: 8.5417,
      };

      // 1. Group spots by region (trains are treated as standalone scenic leg buckets)
      const groupsMap = new Map();
      for (const s of spots) {
        const key = s.kind === "train" ? `train:${s.id}` : s._regionId || "other";
        if (!groupsMap.has(key)) groupsMap.set(key, []);
        groupsMap.get(key).push(s);
      }

      const groups = Array.from(groupsMap.entries()).map(([key, items]) => {
        const avgLat = items.reduce((sum, s) => sum + s.lat, 0) / items.length;
        const avgLng = items.reduce((sum, s) => sum + s.lng, 0) / items.length;
        return { key, items, lat: avgLat, lng: avgLng };
      });

      // 2. Order regions by nearest-neighbor starting from gateway
      const orderedGroups = [];
      let curPt = { lat: gw.lat, lng: gw.lng };
      const remGroups = groups.slice();
      while (remGroups.length) {
        let bestIdx = 0;
        let bestD = Infinity;
        for (let i = 0; i < remGroups.length; i++) {
          const d = haversineKm(curPt.lat, curPt.lng, remGroups[i].lat, remGroups[i].lng);
          if (d < bestD) {
            bestD = d;
            bestIdx = i;
          }
        }
        const chosen = remGroups.splice(bestIdx, 1)[0];
        orderedGroups.push(chosen);
        curPt = { lat: chosen.lat, lng: chosen.lng };
      }

      // 3. Order stops within each region using nearest-neighbor chain
      const flatChain = [];
      let prevPt = { lat: gw.lat, lng: gw.lng };
      for (const g of orderedGroups) {
        const rem = g.items.slice();
        while (rem.length) {
          let bi = 0;
          let bd = Infinity;
          for (let i = 0; i < rem.length; i++) {
            const d = haversineKm(prevPt.lat, prevPt.lng, rem[i].lat, rem[i].lng);
            if (d < bd) {
              bd = d;
              bi = i;
            }
          }
          const pick = rem.splice(bi, 1)[0];
          flatChain.push(pick);
          prevPt = { lat: pick.lat, lng: pick.lng };
        }
      }

      // 4. Pack stops into natural days considering duration + transit + region switches
      const days = [];
      let curDay = [];
      let curLoad = 0;

      for (const spot of flatChain) {
        const dur = spot.duration || 150;
        const prev = curDay[curDay.length - 1];
        const leg = prev ? estimateTransitMin(prev, spot, p.mode) : 0;
        const isTrain = spot.kind === "train";
        const prevIsTrain = prev && prev.kind === "train";
        const farJump = prev && haversineKm(prev.lat, prev.lng, spot.lat, spot.lng) > 95;

        if (
          curDay.length > 0 &&
          (isTrain || prevIsTrain || farJump || curLoad + leg + dur > paceBudget * 1.15)
        ) {
          days.push(curDay);
          curDay = [spot];
          curLoad = dur;
        } else {
          curDay.push(spot);
          curLoad += leg + dur;
        }
      }
      if (curDay.length) days.push(curDay);

      // 5. Rebalance towards user's requested targetDays
      while (days.length > targetDays && days.length > 1) {
        // Merge the two adjacent days with smallest combined load
        let bestIdx = 0;
        let bestSum = Infinity;
        for (let i = 0; i < days.length - 1; i++) {
          const sum =
            days[i].reduce((a, s) => a + (s.duration || 140), 0) +
            days[i + 1].reduce((a, s) => a + (s.duration || 140), 0);
          if (sum < bestSum) {
            bestSum = sum;
            bestIdx = i;
          }
        }
        days[bestIdx] = days[bestIdx].concat(days[bestIdx + 1]);
        days.splice(bestIdx + 1, 1);
      }

      while (days.length < targetDays && days.some((d) => d.length >= 2)) {
        // Split the heaviest day with >=2 stops
        let heavyIdx = -1;
        let heavyScore = -1;
        for (let i = 0; i < days.length; i++) {
          if (days[i].length < 2) continue;
          const sc = days[i].reduce((a, s) => a + (s.duration || 140), 0) + days[i].length * 40;
          if (sc > heavyScore) {
            heavyScore = sc;
            heavyIdx = i;
          }
        }
        if (heavyIdx < 0) break;
        const arr = days[heavyIdx];
        const mid = Math.ceil(arr.length / 2);
        days.splice(heavyIdx, 1, arr.slice(0, mid), arr.slice(mid));
      }

      p.schedule = days.map((stops, idx) => this._buildDayRecord(idx + 1, stops.map((s) => s.id)));
      p.selectedDay = 0;
      p.presetRevision = 0;
      if (persist) this._save();
      return p.schedule;
    }

    _buildDayRecord(dayNum, stopIds) {
      const nodes = stopIds.map((id) => this.getNode(id)).filter(Boolean);
      const hubCounts = new Map();
      let regionId = "";
      for (const n of nodes) {
        if (n.hub) hubCounts.set(n.hub, (hubCounts.get(n.hub) || 0) + 1);
        if (!regionId && n._regionId) regionId = n._regionId;
      }
      let bestHub = "沿途落脚";
      let maxC = 0;
      hubCounts.forEach((c, h) => {
        if (c > maxC) {
          maxC = c;
          bestHub = h;
        }
      });
      return { day: dayNum, hub: bestHub, regionId, stops: stopIds };
    }

    _reindexDays(p) {
      p.schedule = p.schedule.map((d, i) => {
        const rec = this._buildDayRecord(i + 1, d.stops);
        if (d.hub && d.rainBackup) rec.hub = d.hub;
        if (d.rainBackup) rec.rainBackup = d.rainBackup;
        if (d.backupIds) rec.backupIds = d.backupIds;
        if (d.date) rec.date=d.date;
        // Preserve the departure-only day; edited sightseeing days must be re-priced.
        if (d.day===8 && d.date===p.endDate && !d.stops.length && d.transport) { rec.transport=d.transport; rec.legs=d.legs; }
        return rec;
      });
    }

    moveStop(dayIdx, stopIdx, delta) {
      const p = this.getActive();
      const day = p.schedule[dayIdx];
      if (!day) return;
      const target = stopIdx + delta;
      if (target < 0 || target >= day.stops.length) return;
      const tmp = day.stops[stopIdx];
      day.stops[stopIdx] = day.stops[target];
      day.stops[target] = tmp;
      this._reindexDays(p);
      this._save();
    }

    shiftStopDay(dayIdx, stopIdx, dayDelta) {
      const p = this.getActive();
      const src = p.schedule[dayIdx];
      if (!src) return;
      const nextDayIdx = dayIdx + dayDelta;
      const [id] = src.stops.splice(stopIdx, 1);
      if (nextDayIdx < 0) {
        p.schedule.unshift(this._buildDayRecord(1, [id]));
      } else if (nextDayIdx >= p.schedule.length) {
        p.schedule.push(this._buildDayRecord(p.schedule.length + 1, [id]));
      } else {
        p.schedule[nextDayIdx].stops.push(id);
      }
      if (!p.startDate) p.schedule = p.schedule.filter((d) => d.stops.length > 0);
      this._reindexDays(p);
      this._save();
    }

    computeDayStats(dayObj, mode) {
      const nodes = dayObj.stops.map((id) => this.getNode(id)).filter(Boolean);
      let visitMin = 0;
      let transitMin = 0;
      const legs = [];
      for (let i = 0; i < nodes.length; i++) {
        visitMin += nodes[i].duration || 120;
        if (i > 0) {
          const t = estimateTransitMin(nodes[i - 1], nodes[i], mode);
          const km = Math.round(
            haversineKm(nodes[i - 1].lat, nodes[i - 1].lng, nodes[i].lat, nodes[i].lng)
          );
          transitMin += t;
          legs.push({ min: t, km });
        }
      }
      return { visitMin, transitMin, totalMin: visitMin + transitMin, legs, nodes };
    }

    /* ---------- Compact Share Link Encoding & Decoding ---------- */
    encodeShareHash() {
      const p=this.getActive();
      const preset=(this.cfg.presets || []).find(pr => pr.id===p.presetId && pr.revision===p.presetRevision);
      const canonical=preset && p.gateway===preset.gateway && p.mode===preset.mode && p.pace===preset.pace &&
        p.startDate===preset.startDate && p.endDate===preset.endDate &&
        JSON.stringify(p.schedule.map(d=>d.stops))===JSON.stringify(preset.daysPlan.map(d=>d.stops));
      if (canonical) {
        const title=p.name===preset.name ? "" : encodeURIComponent(p.name.slice(0,32));
        return `#share=v2|p|${preset.id}|${preset.revision}|${title}`;
      }
      // Stable node IDs; empty departure days and dates survive the round trip.
      const days=(p.schedule.length?p.schedule:[{stops:p.saved}]).map(d=>d.stops.join(",")).join("~");
      const flags=(p.mode==="drive"?"d":"t")+(p.pace==="relaxed"?"r":p.pace==="active"?"a":"b");
      return `#share=v2|c|${flags}|${days}|${encodeURIComponent(p.name.slice(0,32))}|${p.startDate||""},${p.endDate||""}`;
    }

    decodeShareHash(hash) {
      if (typeof hash!=="string" || hash.length>16000) return null;
      if (hash.startsWith("#share=v2|")) {
        try {
          const parts=hash.slice(10).split("|");
          if (parts[0]==="p") {
            const preset=(this.cfg.presets||[]).find(p=>p.id===parts[1] && p.revision===Number(parts[2]));
            if (!preset) return null; // Never reinterpret a changed preset revision silently.
            return { name:parts[3]?decodeURIComponent(parts[3]).slice(0,100):preset.name,
              presetId:preset.id, presetRevision:preset.revision, days:preset.days,
              startDate:preset.startDate,endDate:preset.endDate,nights:preset.nights,
              mode:preset.mode,pace:preset.pace,gateway:preset.gateway,
              saved:[...preset.spots],schedule:JSON.parse(JSON.stringify(preset.daysPlan)) };
          }
          if (parts[0]!=="c" || parts.length<5) return null;
          const lists=parts[2].split("~").slice(0,30).map(seg=>seg.split(",").slice(0,100).filter(id=>this.getNode(id)));
          if (!lists.some(x=>x.length)) return null;
          const dates=parts[4].split(",");
          const result={name:decodeURIComponent(parts[3]).slice(0,100),mode:parts[1][0]==="d"?"drive":"transit",
            pace:parts[1][1]==="r"?"relaxed":parts[1][1]==="a"?"active":"balanced",days:lists.length,
            saved:[...new Set(lists.flat())],schedule:lists.map((ids,i)=>this._buildDayRecord(i+1,ids))};
          if (dates.every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d))) {result.startDate=dates[0];result.endDate=dates[1];}
          return result;
        } catch (_) { return null; }
      }
      if (!hash.startsWith("#share=v1|")) return null;
      if (hash.length > 8000) return null;
      const parts = hash.slice("#share=v1|".length).split("|");
      if (parts.length < 3) return null;
      const flags = parts[0] || "tb";
      const daysStr = parts[1] || "";
      let title;
      try { title = parts[2] ? decodeURIComponent(parts[2]).slice(0,100) : "分享的瑞士行程"; } catch (_) { return null; }
      const catalog = this.getAllPlannable().map((n) => n.id);
      const dayLists = daysStr
        .split("~").slice(0,30)
        .map((seg) =>
          seg
            .split(".").slice(0,100)
            .map((tok) => catalog[parseInt(tok, 36)])
            .filter(Boolean)
        )
        .filter((arr) => arr.length > 0);
      if (!dayLists.length) return null;
      return {
        name: title,
        mode: flags[0] === "d" ? "drive" : "transit",
        pace: flags[1] === "r" ? "relaxed" : flags[1] === "a" ? "active" : "balanced",
        days: dayLists.length,
        saved: Array.from(new Set(dayLists.flat())),
        schedule: dayLists.map((ids, i) => this._buildDayRecord(i + 1, ids)),
      };
    }

    importSharedPlan(decoded) {
      const p = this.createPlan(decoded.name);
      if (decoded.presetId) {
        const preset=(this.cfg.presets||[]).find(x=>x.id===decoded.presetId && x.revision===decoded.presetRevision);
        if (preset) { this.loadPreset(preset); if(decoded.name!==preset.name)this.renamePlan(decoded.name); return p; }
      }
      p.startDate=decoded.startDate||"";p.endDate=decoded.endDate||"";
      p.mode = decoded.mode;
      p.pace = decoded.pace;
      p.days = decoded.days;
      p.saved = decoded.saved;
      p.schedule = decoded.schedule;
      p.selectedDay = 0;
      this._save();
      return p;
    }

    /* ---------- Editorial Hand-Bound Long Poster PNG Exporter ---------- */
    renderPosterDataURL(shareUrl) {
      const p = this.getActive();
      const schedule = p.schedule.length
        ? p.schedule
        : p.saved.length
        ? [this._buildDayRecord(1, p.saved)]
        : [];
      const W = 760;
      const PAD = 38;

      // Pre-measure height
      let totalH = 260; // header + mini-map
      for (const d of schedule) {
        totalH += 56 + d.stops.length * 46 + 22;
      }
      totalH += 170; // footer + QR

      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = W * scale;
      canvas.height = totalH * scale;
      const ctx = canvas.getContext("2d");
      ctx.scale(scale, scale);

      // Paper background
      ctx.fillStyle = "#f8f4ec";
      ctx.fillRect(0, 0, W, totalH);

      // Outer subtle editorial frame
      ctx.strokeStyle = "rgba(45, 40, 32, 0.16)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(14, 14, W - 28, totalH - 28);

      // Vermilion seal
      ctx.fillStyle = "#b64336";
      ctx.beginPath();
      ctx.roundRect(PAD, 36, 44, 44, 8);
      ctx.fill();
      ctx.fillStyle = "#fffaf5";
      ctx.font = 'bold 24px "Songti SC", Georgia, serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("瑞", PAD + 22, 59);

      // Title block
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#b64336";
      ctx.font = '600 11px "SF Mono", monospace';
      ctx.fillText("SWISS TECHO · 瑞士旅行手帖定制行程", PAD + 58, 51);

      ctx.fillStyle = "#22252b";
      ctx.font = 'bold 26px "Songti SC", Georgia, serif';
      ctx.fillText(p.name, PAD + 58, 79);

      const modeLbl = p.mode === "drive" ? "自驾" : "瑞士公共交通 (SBB)";
      const paceLbl = p.pace === "relaxed" ? "轻松漫游" : p.pace === "active" ? "充实深度" : "经典均衡";
      ctx.fillStyle = "#6c727e";
      ctx.font = "13px system-ui, sans-serif";
      ctx.fillText(
        `共 ${schedule.length} 天 · ${p.saved.length} 个精选地点 · ${modeLbl} · ${paceLbl}`,
        PAD,
        108
      );

      // Mini Alpine route overview box
      const mapX = PAD;
      const mapY = 124;
      const mapW = W - PAD * 2;
      const mapH = 112;
      ctx.fillStyle = "#eee7d8";
      ctx.beginPath();
      ctx.roundRect(mapX, mapY, mapW, mapH, 10);
      ctx.fill();
      ctx.strokeStyle = "rgba(45, 40, 32, 0.14)";
      ctx.stroke();

      // Project Switzerland border + planned stops into mini-map
      const b = this.cfg.bounds;
      const proj = (lat, lng) => {
        const nx = (lng - b.minLng) / (b.maxLng - b.minLng);
        const ny = 1 - (lat - b.minLat) / (b.maxLat - b.minLat);
        return [mapX + 24 + nx * (mapW - 48), mapY + 14 + ny * (mapH - 28)];
      };

      if (this.cfg.geo && this.cfg.geo.border) {
        ctx.beginPath();
        this.cfg.geo.border.forEach(([lat, lng], i) => {
          const [x, y] = proj(lat, lng);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.fillStyle = "#f9f5eb";
        ctx.fill();
        ctx.strokeStyle = "#a59880";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      const allStops = schedule.flatMap((d) => d.stops).map((id) => this.getNode(id)).filter((n) => n && n.lat);
      if (allStops.length > 1) {
        ctx.beginPath();
        allStops.forEach((n, i) => {
          const [x, y] = proj(n.lat, n.lng);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = "#b64336";
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      allStops.forEach((n) => {
        const [x, y] = proj(n.lat, n.lng);
        ctx.beginPath();
        ctx.arc(x, y, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = "#b64336";
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      });

      // Draw day cards
      let y = 258;
      for (const d of schedule) {
        const stats = this.computeDayStats(d, p.mode);
        const cardH = 48 + d.stops.length * 46 + 10;

        ctx.fillStyle = "#fcfaf5";
        ctx.beginPath();
        ctx.roundRect(PAD, y, W - PAD * 2, cardH, 10);
        ctx.fill();
        ctx.strokeStyle = "rgba(45, 40, 32, 0.14)";
        ctx.lineWidth = 1;
        ctx.stroke();

        // Day header bar
        ctx.fillStyle = "#efe9dc";
        ctx.beginPath();
        ctx.roundRect(PAD, y, W - PAD * 2, 38, [10, 10, 0, 0]);
        ctx.fill();

        ctx.fillStyle = "#b64336";
        ctx.beginPath();
        ctx.roundRect(PAD + 12, y + 8, 56, 22, 5);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = 'bold 11.5px "SF Mono", monospace';
        ctx.textAlign = "center";
        ctx.fillText(`DAY ${d.day}`, PAD + 40, y + 23);

        ctx.textAlign = "left";
        ctx.fillStyle = "#22252b";
        ctx.font = "bold 13.5px system-ui, sans-serif";
        ctx.fillText(`建议落脚：${d.hub}`, PAD + 80, y + 24);

        ctx.textAlign = "right";
        ctx.fillStyle = "#6c727e";
        ctx.font = "12px system-ui, sans-serif";
        ctx.fillText(
          `游玩 ${formatMin(stats.visitMin)} · 交通约 ${formatMin(stats.transitMin)}`,
          W - PAD - 14,
          y + 24
        );

        // Stops rows
        ctx.textAlign = "left";
        let sy = y + 58;
        stats.nodes.forEach((n, idx) => {
          ctx.fillStyle = "rgba(47, 96, 125, 0.14)";
          ctx.beginPath();
          ctx.arc(PAD + 24, sy, 10, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#2f607d";
          ctx.font = 'bold 11px "SF Mono", monospace';
          ctx.textAlign = "center";
          ctx.fillText(String(idx + 1), PAD + 24, sy + 4);

          ctx.textAlign = "left";
          ctx.fillStyle = "#22252b";
          ctx.font = "bold 14px system-ui, sans-serif";
          ctx.fillText(n.name, PAD + 44, sy + 2);

          ctx.fillStyle = "#7a808c";
          ctx.font = "11.5px system-ui, sans-serif";
          const elev = n.info && n.info.elevation ? `海拔 ${n.info.elevation} · ` : "";
          const stay = `建议 ${formatMin(n.duration || 120)}`;
          const legTxt = idx > 0 && stats.legs[idx - 1] ? ` · 距上站约 ${stats.legs[idx - 1].min} 分钟` : "";
          ctx.fillText(`${elev}${stay}${legTxt}`, PAD + 44, sy + 19);

          sy += 46;
        });

        y += cardH + 16;
      }

      // Footer with QR Code
      const qrMat = QR.encode(shareUrl);
      const footY = totalH - 138;
      ctx.strokeStyle = "rgba(45, 40, 32, 0.14)";
      ctx.beginPath();
      ctx.moveTo(PAD, footY - 12);
      ctx.lineTo(W - PAD, footY - 12);
      ctx.stroke();

      if (qrMat) {
        const qn = qrMat.length;
        const cell = Math.floor(92 / qn);
        const qrSize = cell * qn;
        const qx = W - PAD - qrSize - 10;
        const qy = footY + 4;
        ctx.fillStyle = "#fff";
        ctx.fillRect(qx - 6, qy - 6, qrSize + 12, qrSize + 12);
        ctx.fillStyle = "#1f252e";
        for (let r = 0; r < qn; r++) {
          for (let c = 0; c < qn; c++) {
            if (qrMat[r][c] === 1) ctx.fillRect(qx + c * cell, qy + r * cell, cell, cell);
          }
        }
      }

      ctx.textAlign = "left";
      ctx.fillStyle = "#22252b";
      ctx.font = 'bold 15px "Songti SC", Georgia, serif';
      ctx.fillText("扫码同步或继续编辑这份瑞士行程", PAD, footY + 26);
      ctx.fillStyle = "#6c727e";
      ctx.font = "12px system-ui, sans-serif";
      ctx.fillText("出发前建议通过 SBB Mobile 核对当日列车时刻，并查看雪山实时摄像头。", PAD, footY + 50);
      ctx.fillText("由「瑞士旅行手帖 · Swiss Techo」生成", PAD, footY + 74);

      return canvas.toDataURL("image/png");
    }
  }

  global.SwissPlanner = SwissPlanner;
  global.SwissQR = QR;
  global.SwissUtils = { haversineKm, estimateTransitMin, formatMin };
})(window);
