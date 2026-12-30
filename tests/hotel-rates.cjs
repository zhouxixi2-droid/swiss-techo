'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx={window:{},URL,AbortController,setTimeout,clearTimeout,Date};vm.createContext(ctx);
vm.runInContext(fs.readFileSync('src/hotel-rates.js','utf8'),ctx);const R=ctx.window.SwissHotelRates;
const hotels=JSON.parse(fs.readFileSync('data/stays_dining.json','utf8'))[0].hotels;
(async()=>{
 let count=0;
 for(const h of hotels){
  assert.ok(h.priceEstimate.url.startsWith('https://'));assert.equal(h.priceChf,null);
  for(const nights of [3,4])for(const rooms of [1,2]){
   const q=R.query(h.id,nights,rooms),url=new URL(R.bookingUrl(h.name,q));
   assert.equal(q.occupancies.reduce((a,b)=>a+b,0),3);assert.equal(q.occupancies.length,rooms);
   assert.equal(url.searchParams.get('ss'),h.name);assert.equal(url.searchParams.get('group_adults'),'3');
   assert.equal(url.searchParams.get('no_rooms'),String(rooms));assert.equal(url.searchParams.get('checkout'),q.checkout);
   const txt=R.estimate(h,nights,rooms);
   assert.ok(rooms===1?txt.includes('须核准'):txt.includes(String(h.priceEstimate.lowChf*nights*2)));
   count++;
  }
 }
 const q=R.query(hotels[0].id),now=Date.now();
 const quote={...q,environment:'production',status:'live',totalChf:1800,source:'Test supplier',roomDescription:'2 rooms, 2+1 adults',mealPlan:'Breakfast included',cancellation:'Non-refundable',taxes:'Tourist tax at property',taxStatus:'excluded',queriedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+120000).toISOString()};
 assert.equal(R.validate(quote,q,now).totalChf,1800);
 for(const diff of [{environment:'sandbox'},{occupancies:[2]},{occupancies:[1,2]},{hotelId:'other'},{currency:'EUR'},{totalChf:'1800'},{totalChf:0},{taxStatus:null},{cancellation:''},{checkin:'2027-02-05'},{queriedAt:new Date(now+120000).toISOString()},{expiresAt:new Date(now-1000).toISOString()},{queriedAt:new Date(now-600000).toISOString()}]){assert.throws(()=>R.validate({...quote,...diff},q,now));count++;}
 assert.equal(R.validate({...quote,status:'cached',queriedAt:new Date(now-600000).toISOString()},q,now).status,'cached');
 assert.throws(()=>R.validate({...quote,status:'cached',queriedAt:new Date(now-3600000).toISOString()},q,now));
 for(const url of ['http://api.example.com','https://user:secret@example.com','https://example.com?key=abc','javascript:alert(1)'])assert.throws(()=>R.endpoint(url));
 assert.equal(R.endpoint(''),'');
 let called=false;await assert.rejects(()=>R.request('',q,async()=>{called=true}));assert.equal(called,false);
 const success=await R.request('https://rates.example.com/api',q,async(url,opts)=>{assert.equal(opts.credentials,'omit');assert.deepEqual(JSON.parse(opts.body),JSON.parse(JSON.stringify(q)));return {ok:true,json:async()=>quote}});assert.equal(success.totalChf,1800);
 await assert.rejects(()=>R.request('https://rates.example.com/api',q,async()=>({ok:false,status:429})),/上限/);
 await assert.rejects(()=>R.request('https://rates.example.com/api',q,async()=>({ok:true,json:async()=>({...quote,environment:'sandbox'})})),/不匹配/);
 console.log(`${count+12} hotel price checks passed (date/occupancy/amount/expiry/test-data rejection/network failures).`);
})().catch(e=>{console.error(e);process.exitCode=1});
