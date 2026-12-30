/* Public rate UI helpers. Supplier keys belong only in an authorized backend. */
(function(global){
  'use strict';
  const checkin='2027-02-04';
  const roomsFor=n=>n===1?[3]:[2,1];
  function query(hotelId,nights=3,rooms=2){
    if(![3,4].includes(nights)||![1,2].includes(rooms))throw Error('查询参数无效');
    return {hotelId,checkin,checkout:nights===3?'2027-02-07':'2027-02-08',currency:'CHF',occupancies:roomsFor(rooms)};
  }
  function bookingUrl(name,q){
    const u=new URL('https://www.booking.com/searchresults.zh-cn.html');
    for(const [k,v] of Object.entries({ss:name,checkin:q.checkin,checkout:q.checkout,group_adults:3,group_children:0,no_rooms:q.occupancies.length,selected_currency:'CHF'}))u.searchParams.set(k,v);
    return u.href;
  }
  function estimate(h,nights,rooms){
    if(rooms!==2)return '三成人同房须核准房型，暂不按双人价估算';
    const p=h.priceEstimate;
    return `两间房 × ${nights}晚：约 CHF ${p.lowChf*2*nights}–${p.highChf*2*nights}（人工预留）`;
  }
  function endpoint(value){
    if(!value)return '';
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw Error('查价服务配置无效');
    return u.href;
  }
  function validate(r,q,now=Date.now()){
    if(!r||r.environment!=='production'||r.hotelId!==q.hotelId||r.checkin!==q.checkin||r.checkout!==q.checkout||r.currency!=='CHF'||JSON.stringify(r.occupancies)!==JSON.stringify(q.occupancies))throw Error('报价日期、人数或来源不匹配');
    if(!['live','cached'].includes(r.status)||!Number.isFinite(r.totalChf)||r.totalChf<=0||r.totalChf>1000000)throw Error('报价金额无效');
    const at=Date.parse(r.queriedAt),until=Date.parse(r.expiresAt),age=now-at;
    if(!Number.isFinite(at)||!Number.isFinite(until)||age< -60000||age>1800000||until<=now||until<=at||(r.status==='live'&&age>300000))throw Error('报价已过期，请重新查询');
    for(const key of ['source','roomDescription','mealPlan','cancellation','taxes'])if(typeof r[key]!=='string'||!r[key].trim()||r[key].length>2000)throw Error('报价条款不完整');
    if(!['included','excluded','unknown'].includes(r.taxStatus))throw Error('税费口径不完整');
    return r;
  }
  async function request(url,q,fetcher=global.fetch){
    const service=endpoint(url);if(!service)throw Error('实时查价尚未接通');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const res=await fetcher(service,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',body:JSON.stringify(q),signal:controller.signal});
      if(!res.ok)throw Error(res.status===429?'查询次数已达上限，稍后再试':'供应商暂无可用报价，请到平台查询');
      return validate(await res.json(),q);
    }finally{clearTimeout(timer);}
  }
  global.SwissHotelRates={query,bookingUrl,estimate,endpoint,validate,request};
})(window);
