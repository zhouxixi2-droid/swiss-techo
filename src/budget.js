/* ==========================================================================
   SwissBudget — Live Swiss Rail Pass vs. Half Fare + Attractions + Dining + Hotel Calculator
   ========================================================================== */
(function (global) {
  "use strict";

  // 2026/2027 Benchmark Official Swiss Travel Pass (2nd Class Adult, CHF)
  const STP_TIERS = [
    { days: 3, price: 244, label: "3天连续通票" },
    { days: 4, price: 295, label: "4天连续通票" },
    { days: 6, price: 379, label: "6天连续通票" },
    { days: 8, price: 419, label: "8天连续通票" },
    { days: 15, price: 459, label: "15天连续通票" },
  ];
  const HALF_FARE_PRICE = 120; // 30-day Swiss Half Fare Card (CHF)

  // Verified benchmark CHF pricing per adult for major Swiss sights, lifts & scenic trains
  // { full: base adult CHF, stp: pay with STP, hf: pay with Half Fare, note: short rule }
  const SPOT_PRICES = {
    // Berner Oberland
    "jungfraujoch": { full: 230, stp: 165, hf: 115, note: "STP顶段75折，半价卡全程5折" },
    "grindelwald-first": { full: 72, stp: 36, hf: 36, note: "往返缆车 STP/半价卡均5折" },
    "schilthorn": { full: 108, stp: 54, hf: 54, note: "登顶缆车 STP/半价卡均5折" },
    "murren": { full: 24, stp: 0, hf: 12, note: "上米伦村 STP 免费，半价卡5折" },
    "lauterbrunnen": { full: 14, stp: 14, hf: 14, note: "山谷免费，特吕默尔巴赫瀑布门票约14 CHF" },
    "wengen-mannlichen": { full: 60, stp: 30, hf: 30, note: "曼利申缆车 STP/半价卡5折" },
    "schynige-platte": { full: 68, stp: 34, hf: 34, note: "百年齿轨 STP/半价卡5折" },
    "harder-kulm": { full: 40, stp: 20, hf: 20, note: "地面缆索 STP/半价卡5折" },
    "brienz-iseltwald": { full: 48, stp: 0, hf: 24, note: "布里恩茨湖游船 STP 免费" },
    "spiez-thun": { full: 14, stp: 0, hf: 14, note: "施皮茨城堡 STP 免费" },
    "thun-oberhofen": { full: 14, stp: 0, hf: 14, note: "奥伯霍芬城堡 STP 免费" },
    "oeschinensee": { full: 34, stp: 17, hf: 17, note: "缆车往返 STP/半价卡5折" },
    "blausee": { full: 13, stp: 13, hf: 13, note: "蓝湖公园门票（无通票折扣）" },
    "brienz-rothorn": { full: 96, stp: 48, hf: 48, note: "蒸汽齿轨 STP/半价卡5折" },
    "gstaad-glacier3000": { full: 89, stp: 44.5, hf: 44.5, note: "冰川3000缆车 STP/半价卡5折" },
    "gelmerbahn-trift": { full: 36, stp: 36, hf: 36, note: "格尔默缆车往返（须提前抢票）" },
    "ballenberg": { full: 34, stp: 0, hf: 34, note: "露天博物馆 STP 免费" },
    "aare-gorge-reichenbach": { full: 22, stp: 22, hf: 22, note: "峡谷+瀑布联票" },
    // Valais & Mont Blanc
    "gornergrat": { full: 114, stp: 57, hf: 57, note: "齿轨往返 STP/半价卡均5折" },
    "glacier-paradise": { full: 114, stp: 57, hf: 57, note: "3S缆车往返 STP/半价卡均5折" },
    "five-lakes": { full: 45, stp: 22.5, hf: 22.5, note: "Blauherd联程缆车 5折" },
    "zermatt-village": { full: 12, stp: 0, hf: 12, note: "老街免费，马特洪峰博物馆 STP 免费" },
    "aletsch": { full: 56, stp: 28, hf: 28, note: "山腰村STP免费，顶段缆车5折" },
    "leukerbad": { full: 32, stp: 32, hf: 32, note: "悬崖大温泉3小时门票（巴士STP免费）" },
    "saas-fee": { full: 48, stp: 24, hf: 24, note: "登山缆车参考（夏季住客卡免费）" },
    "chamonix-aiguille": { full: 78, stp: 78, hf: 78, note: "法国境内，不适用瑞士通票/半价卡" },
    "montenvers-merdeglace": { full: 40, stp: 40, hf: 40, note: "法国境内红火车+冰洞" },
    // Central
    "kapellbruecke": { full: 0, stp: 0, hf: 0, note: "卡贝尔廊桥与古城墙免费" },
    "lion-monument": { full: 22, stp: 0, hf: 22, note: "狮子像免费，冰川公园 STP 免费" },
    "lake-lucerne-boat": { full: 48, stp: 0, hf: 24, note: "琉森湖蒸汽游船 STP 全免" },
    "swiss-transport-museum": { full: 37, stp: 18.5, hf: 37, note: "瑞士交通博物馆 STP 享5折" },
    "rosengart-kkl": { full: 20, stp: 0, hf: 20, note: "罗森加特美术馆 STP 免费" },
    "rigi": { full: 120, stp: 0, hf: 60, note: "游船+齿轨+缆车环线 STP 100%全免！" },
    "pilatus": { full: 108, stp: 54, hf: 54, note: "金色环游 STP 游船免费、齿轨缆车5折" },
    "titlis": { full: 96, stp: 48, hf: 48, note: "旋转缆车往返 STP/半价卡5折" },
    "stoos-ridge": { full: 56, stp: 32, hf: 28, note: "啤酒桶缆车STP免费，山顶吊椅优惠" },
    "stanserhorn": { full: 82, stp: 0, hf: 41, note: "敞篷缆车 STP 100%全免！" },
    "burgenstock-hammetschwand": { full: 38, stp: 18, hf: 28, note: "湖船+缆车STP免费，户外电梯另购" },
    // Lake Geneva & Romandy
    "geneva-jet": { full: 0, stp: 0, hf: 0, note: "大喷泉与老城免费" },
    "lausanne-olympic": { full: 20, stp: 0, hf: 20, note: "奥林匹克博物馆 STP 免费" },
    "lavaux": { full: 0, stp: 0, hf: 0, note: "世界遗产葡萄园步道免费" },
    "chillon": { full: 15, stp: 0, hf: 15, note: "西庸城堡门票 STP 免费" },
    "vevey-chaplin": { full: 29, stp: 29, hf: 29, note: "卓别林世界门票" },
    "rochers-de-naye": { full: 76, stp: 38, hf: 38, note: "登山齿轨 STP/半价卡5折" },
    "bex-salt-mines": { full: 25, stp: 25, hf: 25, note: "地下盐矿小火车门票" },
    "gruyeres": { full: 19, stp: 7, hf: 19, note: "古堡 STP 免费，奶酪工坊约7 CHF" },
    "maison-cailler-broc": { full: 17, stp: 17, hf: 17, note: "凯雅巧克力工厂参观含畅吃" },
    // Graubünden
    "st-moritz": { full: 0, stp: 0, hf: 0, note: "湖畔与小镇漫步免费" },
    "diavolezza": { full: 46, stp: 23, hf: 23, note: "冰川缆车 STP/半价卡5折" },
    "muottas-muragl": { full: 46, stp: 46, hf: 23, note: "日落缆索半价卡5折（夏季住客卡免费）" },
    "therme-vals": { full: 95, stp: 95, hf: 95, note: "7132 建筑温泉门票（需提前预约）" },
    "scuol-tarasp": { full: 38, stp: 38, hf: 38, note: "Bogn Engiadina 矿泉浴场" },
    "landwasser": { full: 0, stp: 0, hf: 0, note: "高架桥观景台步行免费" },
    // Zurich, East & Liechtenstein
    "zurich-oldtown": { full: 10, stp: 0, hf: 10, note: "老城免费，国家博物馆/教堂塔楼 STP 免费" },
    "lindt-chocolate-home": { full: 17, stp: 17, hf: 17, note: "瑞士莲巧克力之家（须提前官网订票）" },
    "zurich-kunsthaus-west": { full: 24, stp: 0, hf: 24, note: "苏黎世美术馆 STP 免费" },
    "rhine-falls-stein": { full: 20, stp: 20, hf: 20, note: "南岸观景台+登瀑心小船约20 CHF" },
    "st-gallen": { full: 18, stp: 0, hf: 18, note: "世界遗产修道院图书馆 STP 免费" },
    "santis-schwaegalp": { full: 58, stp: 29, hf: 29, note: "森蒂斯峰缆车 STP/半价卡5折" },
    "appenzell-ascher": { full: 36, stp: 18, hf: 18, note: "Ebenalp缆车 STP/半价卡5折" },
    "tamina-gorge-badragaz": { full: 42, stp: 42, hf: 42, note: "塔米纳地热温泉门票" },
    "vaduz-liechtenstein": { full: 15, stp: 0, hf: 15, note: "列支敦士登邮票/国家博物馆 STP 免费" },
    // Bern & Basel
    "bern-oldtown": { full: 10, stp: 0, hf: 10, note: "老城拱廊与玫瑰园免费，博物馆 STP 免费" },
    "zentrum-paul-klee": { full: 20, stp: 0, hf: 20, note: "保罗·克利艺术中心 STP 免费" },
    "basel-art": { full: 28, stp: 28, hf: 28, note: "贝耶勒美术馆门票（艺术博物馆STP免费）" },
    "basel-kunstmuseum-oldtown": { full: 18, stp: 0, hf: 18, note: "巴塞尔艺术博物馆 STP 免费" },
    // Ticino
    "lugano-gandria": { full: 26, stp: 13, hf: 13, note: "湖船STP免费，布雷山缆车5折" },
    "bellinzona": { full: 28, stp: 0, hf: 28, note: "三座世界遗产古堡联票 STP 免费" },
    "monte-san-salvatore": { full: 32, stp: 16, hf: 16, note: "地面缆索 STP/半价卡5折" },
    "monte-generoso-fiore": { full: 64, stp: 32, hf: 32, note: "石花峰齿轨 STP/半价卡5折" },
    // Scenic Trains (note: rail fare is included in point-to-point rail OR here as special fare/res)
    "glacier-express": { full: 208, stp: 49, hf: 128.5, isTrain: true, note: "全程票159 + 强制订座49（STP仅付49订座）" },
    "bernina-express": { full: 98, stp: 32, hf: 65, isTrain: true, note: "车票66 + 全景订座32（乘区间车免订座费！）" },
    "goldenpass": { full: 58, stp: 0, hf: 29, isTrain: true, note: "黄金山口东/西段 STP 免费，不强制订座" },
    "gotthard-panorama": { full: 119, stp: 24, hf: 71.5, isTrain: true, note: "专列订座24（乘普通湖船+老山线慢车免订座）" },
    "voralpen-express": { full: 42, stp: 0, hf: 21, isTrain: true, note: "圣加仑—琉森直达快车 STP 免费" },
    "mont-blanc-express": { full: 44, stp: 16, hf: 30, isTrain: true, note: "瑞士段STP免费，法国段需补票" },
    "centovalli-express": { full: 36, stp: 0, hf: 18, isTrain: true, note: "洛迦诺—多莫多索拉 STP 免费" },
    "palm-express": { full: 62, stp: 12, hf: 37, isTrain: true, note: "全景邮政巴士 STP 仅付订座约12 CHF" },
  };

  function getSpotPrice(node) {
    if (!node) return { full: 0, stp: 0, hf: 0, note: "" };
    if (SPOT_PRICES[node.id]) return SPOT_PRICES[node.id];
    const tags = node.tags || [];
    if (tags.includes("cable")) return { full: 42, stp: 21, hf: 21, note: "山地缆车估算（5折）" };
    if (tags.includes("spa")) return { full: 38, stp: 38, hf: 38, note: "温泉门票估算" };
    if (tags.includes("boat")) return { full: 32, stp: 0, hf: 16, note: "湖泊游船估算（STP免）" };
    if (tags.includes("museum")) {
      return tags.includes("stp-free")
        ? { full: 18, stp: 0, hf: 18, note: "博物馆门票（STP免费）" }
        : { full: 20, stp: 20, hf: 20, note: "博物馆门票估算" };
    }
    return { full: 0, stp: 0, hf: 0, note: "免费开放景点" };
  }

  function pickStpTier(days) {
    const d = Math.max(1, Number(days) || 7);
    for (const t of STP_TIERS) {
      if (t.days >= d) return t;
    }
    return STP_TIERS[STP_TIERS.length - 1];
  }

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

  // Approximate SBB 2nd-class point-to-point full fare from straight-line km
  function estimateRailFareChf(km) {
    if (km < 3) return 0;
    const trackKm = km * 1.32;
    return Math.round(Math.min(115, Math.max(6, trackKm * 0.44)));
  }

  function estimateHubCoords(hubStr, nodes, fallback) {
    if (!hubStr) return fallback;
    const primaryHub = hubStr.split(/[（(]/)[0];
    const hubs = [
      ["苏黎世", 47.3779, 8.5402],
      ["因特拉肯", 46.6904, 7.8693],
      ["格林德瓦", 46.6242, 8.0414],
      ["劳特布龙嫩", 46.5935, 7.9091],
      ["圣莫里茨", 46.4981, 9.8461],
      ["伯尔尼", 46.9489, 7.4391],
      ["琉森", 47.0502, 8.3102],
      ["采尔马特", 46.0244, 7.7478],
      ["蒙特勒", 46.4357, 6.9107],
      ["洛桑", 46.5168, 6.6291],
      ["日内瓦", 46.2102, 6.1424],
      ["库尔", 46.8531, 9.5289],
      ["巴塞尔", 47.5474, 7.5896],
      ["卢加诺", 46.0056, 8.9470],
    ];
    for (const [kw, la, ln] of hubs) {
      if (primaryHub.includes(kw)) return { name: kw, lat: la, lng: ln };
    }
    for (const [kw, la, ln] of hubs) {
      if (hubStr.includes(kw)) return { name: kw, lat: la, lng: ln };
    }
    return fallback;
  }

  function computeTripBudget(opts) {
    const plan = opts.plan;
    const cfg = opts.cfg;
    const getNode = opts.getNode;
    const adults = Math.max(1, Math.min(10, Number(opts.adults) || 3));
    const kids = Math.max(0, Math.min(6, Number(opts.kids) || 0)); // 6-15 yrs: FREE with Swiss Family Card!
    const diningPerAdultDay = Number(opts.diningTier) || 95; // 55 / 95 / 150 CHF
    const hotelRooms = Math.max(1, Math.min(6, Number(opts.hotelRooms) || 1));
    const hotelNightlyChf =
      opts.hotelNightlyChf != null && opts.hotelNightlyChf !== ""
        ? Math.max(0, Number(opts.hotelNightlyChf))
        : 380;
    const pointsNights = Math.max(0, Number(opts.pointsNights) || 0);
    const fxRate = Number(opts.fxRate) || 8.25; // CHF -> RMB
    const supersaverDiscount = !!opts.supersaverDiscount; // ~20% extra savings on point-to-point rail with Half Fare
    const firstClass = !!opts.firstClass;
    const classMult = firstClass ? 1.72 : 1.0;

    const schedule = plan.schedule && plan.schedule.length
      ? plan.schedule
      : plan.saved && plan.saved.length
      ? [{ day: 1, hub: "苏黎世", stops: plan.saved }]
      : [];

    const totalDays = Math.max(1, schedule.length || plan.days || 7);
    const totalNights = totalDays; // e.g., Feb 4-11 = 7 days / 7 nights
    const gw = (cfg.gateways || []).find((g) => g.id === plan.gateway) || {
      name: "苏黎世",
      lat: 47.3779,
      lng: 8.5402,
    };

    // 1. Compute inter-city / daily SBB rail legs (per adult, full 2nd-class fare)
    const railLegs = [];
    let prevHub = { name: `${gw.name}机场`, lat: gw.lat, lng: gw.lng };

    schedule.forEach((d, idx) => {
      const dayNodes = d.stops.map((id) => getNode(id)).filter((n) => n && n.lat != null);
      const dayHub = estimateHubCoords(d.hub, dayNodes, prevHub);

      // Transfer from previous night's hub to today's hub (if different)
      const hubJumpKm = haversineKm(prevHub.lat, prevHub.lng, dayHub.lat, dayHub.lng);
      const isTransferDay = hubJumpKm >= 12;
      const hasScenicCovering = dayNodes.some((n) => n.kind === "train");
      if (isTransferDay && !hasScenicCovering) {
        railLegs.push({
          label: `D${d.day} 跨城换乘：${prevHub.name} → ${dayHub.name}`,
          km: Math.round(hubJumpKm),
          full: Math.round(estimateRailFareChf(hubJumpKm) * classMult),
        });
      }

      // Day excursions or en-route detours
      if (isTransferDay) {
        // On a transfer day, stops near prevHub, near dayHub, or along the corridor are en-route (do NOT double-charge roundtrip!)
        let maxDetourKm = 0;
        let detourSpot = null;
        for (const n of dayNodes) {
          if (n.kind === "train") continue;
          const dPrev = haversineKm(prevHub.lat, prevHub.lng, n.lat, n.lng);
          const dDay = haversineKm(dayHub.lat, dayHub.lng, n.lat, n.lng);
          if (dPrev < 18 || dDay < 18) continue;
          const extraKm = dPrev + dDay - hubJumpKm;
          if (extraKm > maxDetourKm) {
            maxDetourKm = extraKm;
            detourSpot = n;
          }
        }
        if (hasScenicCovering && detourSpot && maxDetourKm < 25) {
          // Scenic train covered part of the transfer (e.g., GoldenPass Interlaken->Lucerne), add remaining connecting leg to dayHub
          const connKm = haversineKm(detourSpot.lat, detourSpot.lng, dayHub.lat, dayHub.lng);
          if (connKm >= 18) {
            railLegs.push({
              label: `D${d.day} 观景列车后衔接：→ ${dayHub.name}`,
              km: Math.round(connKm),
              full: Math.round(estimateRailFareChf(connKm) * classMult),
            });
          }
        } else if (detourSpot && maxDetourKm >= 22) {
          railLegs.push({
            label: `D${d.day} 沿途绕行支线：${detourSpot.name.slice(0, 10)}`,
            km: Math.round(maxDetourKm),
            full: Math.round(estimateRailFareChf(maxDetourKm) * classMult),
          });
        } else if (dayNodes.length > 0) {
          railLegs.push({
            label: `D${d.day} 市内电车/短驳（${dayHub.name}）`,
            km: 10,
            full: Math.round(10 * classMult),
          });
        }
      } else {
        // Base-camp day: check if a non-train spot is > 18km away from today's hub -> roundtrip rail!
        let farthestExcursion = null;
        let maxExKm = 0;
        for (const n of dayNodes) {
          if (n.kind === "train") continue;
          const dist = haversineKm(dayHub.lat, dayHub.lng, n.lat, n.lng);
          if (dist > maxExKm) {
            maxExKm = dist;
            farthestExcursion = n;
          }
        }
        if (farthestExcursion && maxExKm >= 18) {
          const rtFare = Math.round(estimateRailFareChf(maxExKm) * 2 * classMult);
          railLegs.push({
            label: `D${d.day} 当日往返：${dayHub.name} ↔ ${farthestExcursion.name.slice(0, 10)}`,
            km: Math.round(maxExKm * 2),
            full: rtFare,
          });
        } else if (dayNodes.length > 0) {
          // Local valley bus / regional S-Bahn hop
          railLegs.push({
            label: `D${d.day} 区域短驳/公交（${dayHub.name}周边）`,
            km: 15,
            full: Math.round(14 * classMult),
          });
        }
      }

      prevHub = dayHub;
    });

    // Return transfer to departure airport
    const retKm = haversineKm(prevHub.lat, prevHub.lng, gw.lat, gw.lng);
    railLegs.push({
      label: `返程去机场：${prevHub.name} → ${gw.name}机场`,
      km: Math.max(10, Math.round(retKm)),
      full: Math.round(Math.max(8, estimateRailFareChf(retKm)) * classMult),
    });

    const railFullPerAdult = railLegs.reduce((s, l) => s + l.full, 0);
    const railHfPerAdult = Math.round(
      railFullPerAdult * 0.5 * (supersaverDiscount ? 0.8 : 1.0)
    );

    // 2. Compute attractions / mountain lifts / scenic train fares (per adult)
    const seenAttract = new Set();
    const attractionItems = [];
    for (const d of schedule) {
      for (const sid of d.stops) {
        if (seenAttract.has(sid)) continue;
        seenAttract.add(sid);
        const n = getNode(sid);
        if (!n) continue;
        const pr = getSpotPrice(n);
        attractionItems.push({
          id: n.id,
          day: d.day,
          name: n.name,
          full: pr.full,
          stp: pr.stp,
          hf: pr.hf,
          note: pr.note,
          isTrain: !!pr.isTrain,
        });
      }
    }

    const attrFullPerAdult = attractionItems.reduce((s, x) => s + x.full, 0);
    const attrStpPerAdult = attractionItems.reduce((s, x) => s + x.stp, 0);
    const attrHfPerAdult = attractionItems.reduce((s, x) => s + x.hf, 0);

    // 3. Compare Pass Strategies (Per Adult & Total Group)
    const stpTier = pickStpTier(totalDays);
    const stpBasePerAdult = Math.round(stpTier.price * (firstClass ? 1.59 : 1.0));
    const stpTotalPerAdult = stpBasePerAdult + attrStpPerAdult; // rail legs are 0 CHF with STP!
    const hfTotalPerAdult = HALF_FARE_PRICE + railHfPerAdult + attrHfPerAdult;
    const rawTotalPerAdult = railFullPerAdult + attrFullPerAdult;

    // Best pass recommendation
    const bestStrategy = stpTotalPerAdult <= hfTotalPerAdult ? "stp" : "hf";
    const diffChfPerAdult = Math.abs(stpTotalPerAdult - hfTotalPerAdult);
    const savedVsRawPerAdult = Math.max(
      0,
      rawTotalPerAdult - Math.min(stpTotalPerAdult, hfTotalPerAdult)
    );

    // Kids (6-15) with Swiss Family Card: rail & Swiss lifts FREE, only small non-Swiss/museum/spa fees
    const kidsAttrCost = kids * Math.round(attrStpPerAdult * 0.25);

    const bestTransAttrGroup =
      adults * (bestStrategy === "stp" ? stpTotalPerAdult : hfTotalPerAdult) + kidsAttrCost;
    const stpGroupTotal = adults * stpTotalPerAdult + kidsAttrCost;
    const hfGroupTotal = adults * hfTotalPerAdult + kidsAttrCost;
    const rawGroupTotal = adults * rawTotalPerAdult + kids * Math.round(rawTotalPerAdult * 0.5);

    // 4. Dining & Hotels
    const diningGroup = Math.round((adults + kids * 0.6) * diningPerAdultDay * totalDays);
    const paidNights = Math.max(0, totalNights - pointsNights);
    const hotelGroup = Math.round(paidNights * hotelRooms * hotelNightlyChf);

    // Grand totals (using selected pass or best pass)
    const activePass = opts.selectedPass || bestStrategy; // "stp" | "hf" | "raw"
    const activeTransAttr =
      activePass === "stp"
        ? stpGroupTotal
        : activePass === "hf"
        ? hfGroupTotal
        : rawGroupTotal;

    const grandTotalChf = activeTransAttr + diningGroup + hotelGroup;
    const totalPeople = adults + kids;
    const perPersonChf = Math.round(grandTotalChf / Math.max(1, totalPeople));

    return {
      totalDays,
      totalNights,
      paidNights,
      pointsNights,
      adults,
      kids,
      fxRate,
      stpTier,
      stpBasePerAdult,
      railLegs,
      railFullPerAdult,
      railHfPerAdult,
      attractionItems,
      attrFullPerAdult,
      attrStpPerAdult,
      attrHfPerAdult,
      stpTotalPerAdult,
      hfTotalPerAdult,
      rawTotalPerAdult,
      stpGroupTotal,
      hfGroupTotal,
      rawGroupTotal,
      bestStrategy,
      diffChfPerAdult,
      savedVsRawPerAdult,
      activePass,
      activeTransAttr,
      diningGroup,
      hotelGroup,
      grandTotalChf,
      perPersonChf,
      grandTotalRmb: Math.round(grandTotalChf * fxRate),
      perPersonRmb: Math.round(perPersonChf * fxRate),
    };
  }

  global.SwissBudget = {
    computeTripBudget,
    getSpotPrice,
    STP_TIERS,
    HALF_FARE_PRICE,
  };
})(window);
