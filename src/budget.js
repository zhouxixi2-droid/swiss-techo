/* ==========================================================================
   SwissBudget — Live Swiss Rail Pass vs. Half Fare + Attractions + Dining + Hotel Calculator
   ========================================================================== */
(function (global) {
  "use strict";

  // 2026/2027 Benchmark Official Swiss Travel Pass (2nd Class Adult, CHF)
  const STP_TIERS = [
    { days: 3, price: 254, firstPrice: 405, label: "3天连续通票" },
    { days: 4, price: 309, firstPrice: 492, label: "4天连续通票" },
    { days: 6, price: 399, firstPrice: 634, label: "6天连续通票" },
    { days: 8, price: 439, firstPrice: 697, label: "8天连续通票" },
    { days: 15, price: 499, firstPrice: 787, label: "15天连续通票" },
  ];
  const HALF_FARE_PRICE = 150; // 30-day Swiss Half Fare Card (CHF)

  // Verified benchmark CHF pricing per adult for major Swiss sights, lifts & scenic trains
  // { full: base adult CHF, stp: pay with STP, hf: pay with Half Fare, note: short rule }
  const SPOT_PRICES = {
    "jungfraujoch": {"full":201.6,"stp":151.2,"hf":100.8,"note":"2027冬季Grindelwald/Terminal起往返201.60；HFC50%，STP按25%折扣推算151.20，最终依具体线路结账价；接驳另计"},
    "grindelwald-first": {"full":76,"stp":38,"hf":38,"note":"2027冬季 Grindelwald–First 往返；Cliff Walk无另收门票；步道看当天"},
    "schilthorn": {"full":91.4,"stp":45.7,"hf":45.7,"note":"2027 Mürren–Schilthorn 往返，不能再混用 Stechelberg 全程价"},
    "murren": {"full":24.8,"stp":0,"hf":12.4,"note":"上米伦村 STP 免费，半价卡5折"},
    "lauterbrunnen": {"full":0,"stp":0,"hf":0,"note":"山谷公共区域免费；Trümmelbach 洞内瀑布2月关闭，不计门票"},
    "wengen-mannlichen": {"full":60,"stp":30,"hf":30,"note":"曼利申缆车 STP/半价卡5折"},
    "schynige-platte": {"full":68,"stp":34,"hf":34,"note":"百年齿轨 STP/半价卡5折","closedMonths":[1,2]},
    "harder-kulm": {"full":40,"stp":20,"hf":20,"note":"地面缆索 STP/半价卡5折","closedMonths":[1,2]},
    "brienz-iseltwald": {"full":48,"stp":0,"hf":24,"note":"布里恩茨湖游船 STP 免费"},
    "spiez-thun": {"full":0,"stp":0,"hf":0,"note":"2月只看湖湾、老城与城堡外观；施皮茨城堡博物馆冬休"},
    "thun-oberhofen": {"full":0,"stp":0,"hf":0,"note":"2月只看公共湖岸与城堡外观，内部及园区不按开放安排"},
    "oeschinensee": {"full":34,"stp":17,"hf":17,"note":"缆车往返 STP/半价卡5折"},
    "blausee": {"full":13,"stp":13,"hf":13,"note":"蓝湖公园门票（无通票折扣）"},
    "brienz-rothorn": {"full":96,"stp":48,"hf":48,"note":"蒸汽齿轨 STP/半价卡5折","closedMonths":[1,2]},
    "gstaad-glacier3000": {"full":89,"stp":44.5,"hf":44.5,"note":"冰川3000缆车 STP/半价卡5折"},
    "gelmerbahn-trift": {"full":36,"stp":36,"hf":36,"note":"格尔默缆车往返（须提前抢票）","closedMonths":[1,2]},
    "ballenberg": {"full":34,"stp":0,"hf":34,"note":"露天博物馆 STP 免费","closedMonths":[1,2]},
    "aare-gorge-reichenbach": {"full":22,"stp":22,"hf":22,"note":"峡谷+瀑布联票","closedMonths":[1,2]},
    "gornergrat": {"full":114,"stp":57,"hf":57,"note":"齿轨往返 STP/半价卡均5折"},
    "glacier-paradise": {"full":114,"stp":57,"hf":57,"note":"3S缆车往返 STP/半价卡均5折"},
    "five-lakes": {"full":45,"stp":22.5,"hf":22.5,"note":"Blauherd联程缆车 5折","closedMonths":[1,2]},
    "zermatt-village": {"full":12,"stp":0,"hf":12,"note":"老街免费，马特洪峰博物馆 STP 免费"},
    "aletsch": {"full":56,"stp":28,"hf":28,"note":"山腰村STP免费，顶段缆车5折"},
    "leukerbad": {"full":32,"stp":32,"hf":32,"note":"悬崖大温泉3小时门票（巴士STP免费）"},
    "saas-fee": {"full":48,"stp":24,"hf":24,"note":"登山缆车参考（夏季住客卡免费）"},
    "chamonix-aiguille": {"full":78,"stp":78,"hf":78,"note":"法国境内，不适用瑞士通票/半价卡"},
    "montenvers-merdeglace": {"full":40,"stp":40,"hf":40,"note":"法国境内红火车+冰洞"},
    "kapellbruecke": {"full":0,"stp":0,"hf":0,"note":"廊桥老城免费；穆塞格城墙不按冬季登墙安排"},
    "lion-monument": {"full":0,"stp":0,"hf":0,"note":"狮子像免费；冰川公园为自选另购，未自动计入"},
    "lake-lucerne-boat": {"full":48,"stp":0,"hf":24,"note":"琉森湖蒸汽游船 STP 全免"},
    "swiss-transport-museum": {"full":37,"stp":18.5,"hf":37,"note":"瑞士交通博物馆 STP 享5折"},
    "rosengart-kkl": {"full":20,"stp":0,"hf":20,"note":"罗森加特美术馆 STP 免费"},
    "rigi": {"full":84,"stp":0,"hf":42,"note":"2027 Rigi山地铁路日票（不含到山脚的火车/湖船，另在交通账本计）"},
    "pilatus": {"full":108,"stp":54,"hf":54,"note":"金色环游 STP 游船免费、齿轨缆车5折"},
    "titlis": {"full":96,"stp":48,"hf":48,"note":"旋转缆车往返 STP/半价卡5折"},
    "stoos-ridge": {"full":56,"stp":32,"hf":28,"note":"啤酒桶缆车STP免费，山顶吊椅优惠"},
    "stanserhorn": {"full":82,"stp":0,"hf":41,"note":"敞篷缆车 STP 100%全免！","closedMonths":[1,2]},
    "burgenstock-hammetschwand": {"full":38,"stp":18,"hf":28,"note":"湖船+缆车STP免费，户外电梯另购"},
    "geneva-jet": {"full":0,"stp":0,"hf":0,"note":"大喷泉与老城免费"},
    "lausanne-olympic": {"full":20,"stp":0,"hf":20,"note":"奥林匹克博物馆 STP 免费"},
    "lavaux": {"full":0,"stp":0,"hf":0,"note":"世界遗产葡萄园步道免费"},
    "chillon": {"full":18,"stp":0,"hf":18,"note":"2027成人18CHF；STP按适用博物馆权益；冬季10–17时，末入16时"},
    "vevey-chaplin": {"full":29,"stp":29,"hf":29,"note":"卓别林世界门票"},
    "rochers-de-naye": {"full":76,"stp":38,"hf":38,"note":"登山齿轨 STP/半价卡5折"},
    "bex-salt-mines": {"full":25,"stp":25,"hf":25,"note":"地下盐矿小火车门票"},
    "gruyeres": {"full":19,"stp":7,"hf":19,"note":"古堡 STP 免费，奶酪工坊约7 CHF"},
    "maison-cailler-broc": {"full":17,"stp":17,"hf":17,"note":"凯雅巧克力工厂参观含畅吃"},
    "st-moritz": {"full":0,"stp":0,"hf":0,"note":"湖畔与小镇漫步免费"},
    "diavolezza": {"full":46,"stp":23,"hf":23,"note":"冰川缆车 STP/半价卡5折"},
    "muottas-muragl": {"full":46,"stp":46,"hf":23,"note":"日落缆索半价卡5折（夏季住客卡免费）"},
    "therme-vals": {"full":95,"stp":95,"hf":95,"note":"7132 建筑温泉门票（需提前预约）"},
    "scuol-tarasp": {"full":38,"stp":38,"hf":38,"note":"Bogn Engiadina 矿泉浴场"},
    "landwasser": {"full":0,"stp":0,"hf":0,"note":"高架桥观景台步行免费"},
    "zurich-oldtown": {"full":0,"stp":0,"hf":0,"note":"只计免费老城散步，不自动加国家博物馆或教堂登塔"},
    "lindt-chocolate-home": {"full":17,"stp":17,"hf":17,"note":"瑞士莲巧克力之家（须提前官网订票）"},
    "zurich-kunsthaus-west": {"full":24,"stp":0,"hf":24,"note":"苏黎世美术馆 STP 免费"},
    "rhine-falls-stein": {"full":5,"stp":5,"hf":5,"note":"南岸观景台暂留5CHF；2月不预设有瀑心小船"},
    "st-gallen": {"full":18,"stp":0,"hf":18,"note":"世界遗产修道院图书馆 STP 免费"},
    "santis-schwaegalp": {"full":58,"stp":29,"hf":29,"note":"森蒂斯峰缆车 STP/半价卡5折"},
    "appenzell-ascher": {"full":36,"stp":18,"hf":18,"note":"Ebenalp缆车 STP/半价卡5折"},
    "tamina-gorge-badragaz": {"full":42,"stp":42,"hf":42,"note":"塔米纳地热温泉门票"},
    "vaduz-liechtenstein": {"full":15,"stp":0,"hf":15,"note":"列支敦士登邮票/国家博物馆 STP 免费"},
    "bern-oldtown": {"full":0,"stp":0,"hf":0,"note":"只计免费老城拱廊与河湾，不自动加博物馆"},
    "zentrum-paul-klee": {"full":20,"stp":0,"hf":20,"note":"保罗·克利艺术中心 STP 免费"},
    "basel-art": {"full":28,"stp":28,"hf":28,"note":"贝耶勒美术馆门票（艺术博物馆STP免费）"},
    "basel-kunstmuseum-oldtown": {"full":18,"stp":0,"hf":18,"note":"巴塞尔艺术博物馆 STP 免费"},
    "lugano-gandria": {"full":26,"stp":13,"hf":13,"note":"湖船STP免费，布雷山缆车5折"},
    "bellinzona": {"full":28,"stp":0,"hf":28,"note":"三座世界遗产古堡联票 STP 免费"},
    "monte-san-salvatore": {"full":32,"stp":16,"hf":16,"note":"地面缆索 STP/半价卡5折"},
    "monte-generoso-fiore": {"full":64,"stp":32,"hf":32,"note":"石花峰齿轨 STP/半价卡5折"},
    "glacier-express": {"full":54,"stp":54,"hf":54,"isTrain":true,"note":"2027强制订座54CHF；区间车票另在交通账本计，不按全线票重复收费"},
    "bernina-express": {"full":0,"stp":0,"hf":0,"isTrain":true,"note":"2月方案采用同线区域列车；无强制全景订座费，车票另计"},
    "goldenpass": {"full":58,"stp":0,"hf":29,"isTrain":true,"note":"黄金山口东/西段 STP 免费，不强制订座"},
    "gotthard-panorama": {"full":119,"stp":24,"hf":71.5,"isTrain":true,"note":"专列订座24（乘普通湖船+老山线慢车免订座）","closedMonths":[1,2]},
    "voralpen-express": {"full":42,"stp":0,"hf":21,"isTrain":true,"note":"圣加仑—琉森直达快车 STP 免费"},
    "mont-blanc-express": {"full":44,"stp":16,"hf":30,"isTrain":true,"note":"瑞士段STP免费，法国段需补票"},
    "centovalli-express": {"full":36,"stp":0,"hf":18,"isTrain":true,"note":"洛迦诺—多莫多索拉 STP 免费"},
    "palm-express": {"full":62,"stp":12,"hf":37,"isTrain":true,"note":"全景邮政巴士 STP 仅付订座约12 CHF"}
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

  function computeTripBudget(opts = {}) {
    const plan = opts.plan || {};
    const cfg = opts.cfg || {};
    const getNode = opts.getNode || (() => null);
    const number = (v, fallback, min = 0, max = 1e7) => {
      const n = v === "" || v == null ? NaN : Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const money = n => Math.round((n + Number.EPSILON) * 100) / 100;
    const adults = Math.floor(number(opts.adults, 3, 1, 10));
    const kids = Math.floor(number(opts.kids, 0, 0, 6));
    const hotelRooms = Math.floor(number(opts.hotelRooms, 2, 1, 6));
    const diningPerAdultDay = number(opts.diningTier, 95);
    const hotelNightlyChf = number(opts.hotelNightlyChf, 380);
    const fxRate = number(opts.fxRate, 8.25, 0.01, 100);
    const firstClass = !!opts.firstClass;
    const schedule = Array.isArray(plan.schedule) && plan.schedule.length ? plan.schedule
      : Array.isArray(plan.saved) && plan.saved.length ? [{ day: 1, stops: plan.saved }] : [];
    const warnings = [];
    const parseDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? Date.parse(value + "T00:00:00Z") : NaN;
    const start = parseDate(plan.startDate), end = parseDate(plan.endDate);
    const dated = Number.isFinite(start) && Number.isFinite(end) && end >= start;
    const totalDays = dated ? Math.round((end - start) / 86400000) + 1
      : Math.max(1, schedule.length, number(plan.days, 1, 1, 60));
    const totalNights = dated ? totalDays - 1 : Math.floor(number(plan.nights, totalDays - 1, 0, 60));
    const month = dated ? new Date(start).getUTCMonth() + 1 : number(opts.month, 0, 0, 12);
    const railLegs = [];
    const attractionItems = [];
    let incomplete = false;
    const firstMult = firstClass ? 1.7 : 1;
    for (const d of schedule) {
      const stops = Array.isArray(d.stops) ? d.stops : [];
      const ledger = Array.isArray(d.transport) ? d.transport : null;
      if (!ledger) {
        incomplete = true;
        warnings.push(`D${d.day} 尚无逐段票价账本，交通未计入；请补查 SBB。没有按直线距离推算票价。`);
      } else {
        const seenLegs = new Set();
        for (const l of ledger) {
          if (l.id && seenLegs.has(l.id)) continue;
          if (l.id) seenLegs.add(l.id);
          const fullBase = number(l.full, NaN), hfBase = number(l.hf, NaN), stpBase = number(l.stp, NaN);
          if (![fullBase, hfBase, stpBase].every(Number.isFinite)) {
            incomplete = true; warnings.push(`D${d.day} ${l.label || "交通段"} 价格待核，未计价。`); continue;
          }
          const factor = l.hasFirstClass === false ? 1 : firstMult;
          const full = money(firstClass && Number.isFinite(l.firstFull) ? l.firstFull : fullBase * factor);
          const hfBeforeSaver = money(firstClass && Number.isFinite(l.firstHf) ? l.firstHf : hfBase * factor);
          // A sensitivity scenario, never an asserted universal Supersaver fare.
          const saver = !!opts.supersaverDiscount && l.supersaverEligible === true;
          railLegs.push({ ...l, day: d.day, label: `D${d.day} ${l.label}`, full,
            hf: money(hfBeforeSaver * (saver ? 0.8 : 1)), stp: money(stpBase),
            estimated: l.status !== "verified", km: l.km || "—", saver });
        }
      }
      const seenDay = new Set();
      for (const sid of stops) {
        if (seenDay.has(sid)) continue;
        seenDay.add(sid);
        const n = getNode(sid);
        if (!n) continue;
        const override = d.attractionOverrides && d.attractionOverrides[sid];
        const pr = { ...getSpotPrice(n), ...(override || {}) };
        if (month && pr.closedMonths && pr.closedMonths.includes(month)) {
          warnings.push(`${n.name}：本月常规关闭，预算不计门票；请从当天路线删除或仅看外观。`);
          continue;
        }
        if (month && n.season && !n.season.includes(month)) warnings.push(`${n.name} 不在标注推荐月份，须核验冬季通行。`);
        // Scenic train base tickets belong ONLY to the explicit rail ledger.
        if (pr.isTrain && ledger) {
          const reservation = number(d.reservations && d.reservations[sid], 0);
          attractionItems.push({ id:sid, day:d.day, name:n.name + " · 订座费", full:reservation,
            stp:reservation, hf:reservation, note:reservation ? "车票已在交通账本计入；这里只计独立订座费，不能打折" : "区域列车/无需订座；车票已在交通账本计入", isTrain:true });
        } else {
          const classPrices = firstClass && pr.first ? pr.first : {};
          attractionItems.push({ id:sid, day:d.day, name:n.name, ...pr, ...classPrices });
        }
      }
    }
    const sum = (arr, key) => money(arr.reduce((s, x) => s + number(x[key], 0), 0));
    const railFullPerAdult = sum(railLegs, "full"), railHfPerAdult = sum(railLegs, "hf");
    const railStpPerAdult = sum(railLegs, "stp");
    const attrFullPerAdult = sum(attractionItems, "full"), attrStpPerAdult = sum(attractionItems, "stp"), attrHfPerAdult = sum(attractionItems, "hf");
    const stpTier = pickStpTier(totalDays);
    if (totalDays > 15) { incomplete = true; warnings.push("超过15天需组合通票，当前只展示15天票本金，不能视作全程覆盖。"); }
    const stpBasePerAdult = firstClass ? stpTier.firstPrice : stpTier.price;
    const stpTotalPerAdult = money(stpBasePerAdult + railStpPerAdult + attrStpPerAdult);
    const hfTotalPerAdult = money(HALF_FARE_PRICE + railHfPerAdult + attrHfPerAdult);
    const rawTotalPerAdult = money(railFullPerAdult + attrFullPerAdult);
    const costs = { stp:stpTotalPerAdult, hf:hfTotalPerAdult, raw:rawTotalPerAdult };
    const bestStrategy = Object.keys(costs).reduce((best, key) => costs[key] < costs[best] ? key : best, "raw");
    const sorted = Object.values(costs).sort((a,b) => a-b);
    const diffChfPerAdult = money(sorted[1]-sorted[0]);
    const savedVsRawPerAdult = money(Math.max(0, rawTotalPerAdult-costs[bestStrategy]));
    // Children require proof of parentage and child-specific admissions. Do not invent a 25% multiplier.
    const childExtra = number(opts.childCostChf, 0);
    if (kids) { incomplete = true; warnings.push("儿童仅在符合 Swiss Family Card 条件且与持卡家长同行时享适用交通优惠；儿童门票/订座未自动报价，请补录。当前含所填儿童额外费用。"); }
    const stpGroupTotal = money(adults * stpTotalPerAdult + childExtra);
    const hfGroupTotal = money(adults * hfTotalPerAdult + childExtra);
    const rawGroupTotal = money(adults * rawTotalPerAdult + childExtra);
    const activePass = Object.hasOwn(costs, opts.selectedPass) ? opts.selectedPass : bestStrategy;
    const activeTransAttr = {stp:stpGroupTotal,hf:hfGroupTotal,raw:rawGroupTotal}[activePass];
    const pointsNights = Math.floor(number(opts.pointsNights, 0, 0, totalNights * hotelRooms));
    const paidNights = totalNights * hotelRooms - pointsNights; // ROOM-nights, not all rooms on a date.
    const diningGroup = money((adults + kids * 0.6) * diningPerAdultDay * totalDays);
    const hotelGroup = money(paidNights * hotelNightlyChf);
    const cityTaxGroup = money(number(opts.cityTaxPerNight, 4) * (adults + kids) * totalNights);
    const otherGroup = number(opts.otherChf, 300);
    const subtotalChf = money(activeTransAttr + diningGroup + hotelGroup + cityTaxGroup + otherGroup);
    const contingencyGroup = money(subtotalChf * number(opts.contingencyPct, 10, 0, 100) / 100);
    const grandTotalChf = money(subtotalChf + contingencyGroup);
    const perPersonChf = money(grandTotalChf / (adults + kids));
    if (adults > hotelRooms * 2) warnings.push("本预算按每房双人估算；三成人同房须先确认可售房型、加床/沙发床和总人数，升级不能代替入住许可。");
    if (opts.supersaverDiscount) warnings.push("早鸟开关仅把明确可用的铁路段假设再省20%；无库存保证，不适用于门票、通票本金或订座费，且可能绑定班次/不可退。");
    if (firstClass) warnings.push("STP使用官方一等座本金；未取得一等价的铁路段仅按1.7倍做敏感性估算，山地缆车/门票不随之加价。");
    warnings.push("普通铁路金额是逐段预留预算，不是 SBB 实时报价；可核实的通票/登山票价与估算分开。未计价项目存在时总额只是已计项目小计。");
    return { totalDays,totalNights,paidNights,pointsNights,adults,kids,fxRate,stpTier,stpBasePerAdult,
      railLegs,railFullPerAdult,railHfPerAdult,railStpPerAdult,attractionItems,attrFullPerAdult,attrStpPerAdult,attrHfPerAdult,
      stpTotalPerAdult,hfTotalPerAdult,rawTotalPerAdult,stpGroupTotal,hfGroupTotal,rawGroupTotal,bestStrategy,
      diffChfPerAdult,savedVsRawPerAdult,activePass,activeTransAttr,diningGroup,hotelGroup,cityTaxGroup,otherGroup,
      subtotalChf,contingencyGroup,grandTotalChf,perPersonChf,incomplete,warnings:[...new Set(warnings)],
      grandTotalRmb:Math.round(grandTotalChf*fxRate),perPersonRmb:Math.round(perPersonChf*fxRate) };
  }

  global.SwissBudget = { computeTripBudget,getSpotPrice,STP_TIERS,HALF_FARE_PRICE };
})(window);
