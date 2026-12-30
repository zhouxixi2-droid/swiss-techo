'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const cfg=JSON.parse(read('data/config.json'));
const book=JSON.parse(read('data/swiss.json'));
const nodes=new Map();
(function walk(n){nodes.set(n.id,n);(n.children||[]).forEach(walk)})(book);
let storage=null;
const context={window:{},localStorage:{getItem:()=>storage,setItem:(_,v)=>{storage=v}},console,Date,Math,Number,Set,Map,JSON,Uint8Array,TextEncoder};
vm.createContext(context);
for(const file of ['src/budget.js','src/planner.js'])vm.runInContext(read(file),context,{filename:file});
const B=context.window.SwissBudget;
const Planner=context.window.SwissPlanner;
const compute=(plan,opts={})=>B.computeTripBudget({plan,cfg,getNode:id=>nodes.get(id),...opts});
const create=()=>new Planner({cfg,getNode:id=>nodes.get(id),getAllPlannable:()=>[...nodes.values()].filter(n=>['spot','train'].includes(n.kind))});
let passed=0;
function test(name,fn){fn();passed++;console.log('PASS',name)}
const money=x=>Math.round(x*100)/100;
test('2027 STP exact first/second tiers and HFC principal',()=>{
 assert.equal(B.HALF_FARE_PRICE,150);
 assert.deepEqual(Array.from(B.STP_TIERS,t=>[t.days,t.price,t.firstPrice]),[[3,254,405],[4,309,492],[6,399,634],[8,439,697],[15,499,787]]);
});
for(const p of cfg.presets.filter(p=>p.id.startsWith('feb-'))){
 test(p.id+': dates, separate departure, complete ledger and identical active/compare budgets',()=>{
  storage=null;const planner=create();planner.loadPreset(p);const active=planner.getActive();
  assert.equal(active.schedule.length,8);assert.equal(active.schedule[7].date,'2027-02-11');assert.equal(active.schedule[7].stops.length,0);
  const b=compute(active),compare=compute({...p,schedule:p.daysPlan});
  assert.equal(b.totalDays,8);assert.equal(b.totalNights,7);assert.equal(b.incomplete,false);
  assert.equal(b.stpTier.days,8);assert.equal(b.stpBasePerAdult,439);assert.equal(b.hotelGroup,14*380);
  assert.equal(b.grandTotalChf,compare.grandTotalChf);
  assert.equal(b.railFullPerAdult,money(b.railLegs.reduce((a,l)=>a+l.full,0)));
  assert.equal(b.grandTotalChf,money(b.activeTransAttr+b.diningGroup+b.hotelGroup+b.cityTaxGroup+b.otherGroup+b.contingencyGroup));
  assert.equal(b.activePass,b.bestStrategy);assert.equal(b.perPersonChf,money(b.grandTotalChf/3));
  const airport=b.railLegs.filter(l=>/苏黎世HB → ZRH/.test(l.label));assert.equal(airport.length,1);assert.equal(airport[0].day,8);
  const reloaded=create().getActive();assert.equal(reloaded.schedule.length,8);assert.equal(compute(reloaded).grandTotalChf,b.grandTotalChf);
 });
}
const minimal=cfg.presets.find(p=>p.id==='feb-lake-slow-spiez-first-bern');
const base={...minimal,schedule:minimal.daysPlan};
test('one award ROOM-night does not erase both rooms; tax persists',()=>{
 const b=compute(base),p=compute(base,{pointsNights:1});
 assert.equal(p.hotelGroup,b.hotelGroup-380);assert.equal(p.cityTaxGroup,b.cityTaxGroup);assert.equal(p.paidNights,13);
 const all=compute(base,{pointsNights:999});assert.equal(all.hotelGroup,0);assert.equal(all.pointsNights,14);
});
test('cash purchase can win all three strategies',()=>{
 const b=compute({days:1,schedule:[{day:1,stops:[],transport:[{label:'short fare',full:10,hf:5,stp:0}]}]});
 assert.equal(b.bestStrategy,'raw');assert.equal(b.activePass,'raw');
});
test('return rail legs and repeated attraction days counted once per occurrence',()=>{
 const l={label:'A to B return',full:20,hf:10,stp:0};
 const b=compute({days:2,schedule:[{day:1,transport:[l],stops:['grindelwald-first','grindelwald-first']},{day:2,transport:[l],stops:['grindelwald-first']}]});
 assert.equal(b.railFullPerAdult,40);assert.equal(b.attrFullPerAdult,152);
});
test('scenic rail fare appears only in ledger, reservation never halved',()=>{
 const b=compute({days:1,schedule:[{day:1,stops:['glacier-express'],transport:[{label:'冰川快车 Brig → St.Moritz',full:125,hf:62.5,stp:0}],reservations:{'glacier-express':54}}]});
 const a=b.attractionItems.find(x=>x.id==='glacier-express');
 assert.equal(a.full,54);assert.equal(a.hf,54);assert.equal(a.stp,54);
 const rail=b.railLegs.find(x=>/冰川快车/.test(x.label));assert.equal(rail.full,125);assert.equal(rail.hf,62.5);
});
test('first class uses published STP 697 and leaves mountains unchanged',()=>{
 const second=compute(base),first=compute(base,{firstClass:true});
 assert.equal(first.stpBasePerAdult,697);assert.equal(first.attrHfPerAdult,second.attrHfPerAdult);
});
test('supersaver scenario only affects explicitly eligible rail, not mountains or reservation',()=>{
 const b=compute(base),s=compute(base,{supersaverDiscount:true});
 assert.equal(s.attrHfPerAdult,b.attrHfPerAdult);
 for(const l of s.railLegs.filter(l=>!l.supersaverEligible))assert.equal(l.hf,b.railLegs.find(x=>x.label===l.label).hf);
 assert.ok(s.railHfPerAdult<b.railHfPerAdult);
});
test('missing ledger, child admissions and 16-day trip cannot masquerade as complete totals',()=>{
 assert.equal(compute({days:1,schedule:[{day:1,stops:['kapellbruecke']}]}).incomplete,true);
 assert.equal(compute(base,{kids:1}).incomplete,true);
 assert.equal(compute({days:16,schedule:[]}).incomplete,true);
});
test('negative/NaN/Infinity inputs do not produce negative or nonfinite totals',()=>{
 for(const v of [-999,'bad',Infinity,NaN]){
  const b=compute(base,{adults:v,hotelRooms:v,hotelNightlyChf:v,fxRate:v,pointsNights:v,cityTaxPerNight:v,otherChf:v});
  assert.ok(Number.isFinite(b.grandTotalChf));assert.ok(b.grandTotalChf>=0);
 }
});
test('malformed saved plans normalize without crashing, unknown ids removed, opaque id safe',()=>{
 storage=JSON.stringify({activeId:'bad',plans:[{id:'\" onclick=\"alert(1)',name:'<img src=x onerror=alert(1)>',saved:['missing','kapellbruecke'],schedule:[null,{stops:'invalid'},{stops:['missing','kapellbruecke']}]}]});
 const p=create().getActive();assert.match(p.id,/^[a-zA-Z0-9_-]+$/);assert.equal(p.saved.length,1);assert.ok(p.schedule.every(d=>Array.isArray(d.stops)));
 storage='{bad';assert.equal(create().getPlans().length,1);
});
test('malformed share title cannot throw URIError',()=>{
 storage=null;const p=create();assert.equal(p.decodeShareHash('#share=v1|tb|0|%E0%A4%A'),null);
 p.loadPreset(minimal);assert.ok(p.decodeShareHash(p.encodeShareHash()));
});
test('map pin/tooltip interpolation escapes untrusted text',()=>{
 const s=read('src/map.js');assert.ok(s.includes('${esc(m.shortName || m.name)}'));assert.ok(s.includes('${esc(m.name)}</strong>'));
});
test('February closed attractions cost no invented admission',()=>{
 const b=compute({startDate:'2027-02-04',endDate:'2027-02-04',schedule:[{day:1,transport:[],stops:['harder-kulm','spiez-thun','lauterbrunnen']}]});
 assert.equal(b.attrFullPerAdult,0);assert.ok(b.warnings.some(x=>x.includes('关闭')));
});
test('v2 preset share preserves dates, empty departure day, accounting and revision',()=>{
 storage=null;const planner=create();planner.loadPreset(minimal);
 const decoded=planner.decodeShareHash(planner.encodeShareHash());
 assert.equal(decoded.schedule.length,8);assert.equal(decoded.endDate,'2027-02-11');
 const imported=planner.importSharedPlan(decoded);assert.equal(compute(imported).grandTotalChf,compute(base).grandTotalChf);assert.equal(imported.name,minimal.name);
 assert.equal(planner.decodeShareHash('#share=v2|p|'+minimal.id+'|999|'),null);
 const qr=context.window.SwissQR.encode('https://zhouxixi2-droid.github.io/swiss-techo/'+planner.encodeShareHash());assert.ok(qr);
});
test('v2 custom share uses stable IDs and retains an empty final day',()=>{
 storage=null;const planner=create();const p=planner.getActive();p.name='自选';p.startDate='2027-02-04';p.endDate='2027-02-05';
 p.saved=['kapellbruecke'];p.schedule=[{day:1,stops:p.saved},{day:2,stops:[]}];
 const hash=planner.encodeShareHash();assert.ok(hash.includes('kapellbruecke'));
 const decoded=planner.decodeShareHash(hash);assert.equal(decoded.schedule.length,2);assert.equal(decoded.schedule[1].stops.length,0);assert.equal(decoded.endDate,p.endDate);
});
test('merged options retain restored daily guidance through storage and v2 shares',()=>{
 assert.equal(cfg.presets.filter(p=>p.featured).length,3);
 const refs=cfg.presets.filter(p=>p.familyId);assert.equal(refs.length,40);
 for(const pr of refs){
  storage=null;const planner=create();planner.loadPreset(pr);
  const active=planner.getActive();assert.equal(active.schedule[3].title,pr.daysPlan[3].title);
  const reloaded=create();assert.equal(reloaded.getActive().schedule[3].timeline.length,pr.daysPlan[3].timeline.length);
  const decoded=reloaded.decodeShareHash(reloaded.encodeShareHash());assert.equal(decoded.presetId,pr.id);
  assert.equal(decoded.schedule[7].stops.length,0);assert.equal(compute(decoded).grandTotalChf,compute(active).grandTotalChf);
 }
});
test('town-only reference visits exclude composite museum and cable-car fees; GPX reservation stays separate',()=>{
 const find=id=>cfg.presets.find(p=>p.id===id);
 const b=compute({...find('feb-lake-riviera-spiez-first-castle'),schedule:find('feb-lake-riviera-spiez-first-castle').daysPlan});
 assert.equal(b.attractionItems.find(x=>x.id==='vevey-chaplin').full,0);
 assert.equal(b.attractionItems.find(x=>x.id==='wengen-mannlichen').full,0);
 const gpx=b.attractionItems.find(x=>x.id==='goldenpass');assert.equal(gpx.full,20);assert.equal(gpx.hf,20);assert.equal(gpx.stp,20);
 const l=compute({...find('feb-lake-riviera-spiez-first-lausanne'),schedule:find('feb-lake-riviera-spiez-first-lausanne').daysPlan});
 assert.equal(l.attractionItems.find(x=>x.id==='lausanne-olympic').full,0);
});
test('all main routes and branches stay within three hotels and cover seven nights without gaps',()=>{
 const options=cfg.presets.filter(p=>p.familyId);assert.equal(options.length,40);assert.equal(cfg.trip.maxHotels,3);
 for(const pr of options){
  const keys=new Set(pr.staySegments.map(s=>s.hotelKey));assert.ok(keys.size<=3);assert.equal(pr.hotelCount,keys.size);
  assert.equal(pr.hotelChanges,pr.staySegments.length-1);assert.equal(pr.staySegments.reduce((s,h)=>s+h.nights,0),7);
  assert.equal(pr.staySegments[0].checkIn,'2027-02-04');assert.equal(pr.staySegments.at(-1).checkOut,'2027-02-11');
  for(let i=1;i<pr.staySegments.length;i++)assert.equal(pr.staySegments[i-1].checkOut,pr.staySegments[i].checkIn);
 }

});
test('removed four-hotel presets cannot be loaded by canonical share; local edited drafts stay marked',()=>{
 for(const id of ['feb-classic-nonskier','feb-snow-trains']){
  assert.ok(!cfg.presets.some(p=>p.id===id));storage=null;assert.equal(create().decodeShareHash('#share=v2|p|'+id+'|2|'),null);
  storage=JSON.stringify({activeId:'old',plans:[{id:'old',name:'my old notes',presetId:id,saved:['kapellbruecke'],schedule:[{stops:['kapellbruecke']}]}]});
  const planner=create();assert.equal(planner.getActive().retiredPresetId,id);assert.equal(planner.getActive().name,'my old notes');
  planner.loadPreset(minimal);assert.equal(planner.getActive().retiredPresetId,undefined);
 }
});
test('three families expose all base, summit and activity combinations with different real ledgers',()=>{
 assert.equal(cfg.routeFamilies.length,3);
 for(const family of cfg.routeFamilies){
  const variants=cfg.presets.filter(p=>p.familyId===family.id);
  assert.equal(variants.length,2*2*family.branchChoices.length);
  assert.equal(variants.filter(p=>p.featured).length,1);
  for(const p of variants){
   assert.ok(p.staySegments.every(h=>!['interlaken','grindelwald'].includes(h.hotelKey)));
   assert.equal(p.staySegments[0].hotelKey,p.baseKey);
   const approaches=p.daysPlan[1].transport.filter(l=>/因特拉肯东往返预算/.test(l.label));
   assert.equal(approaches.length,1);assert.ok(approaches[0].label.startsWith(p.baseKey==='spiez'?'Spiez':'Thun'));
   assert.ok(p.daysPlan[1].stops.includes(p.summitKey==='first'?'grindelwald-first':'jungfraujoch'));
  }
 }
 const find=id=>cfg.presets.find(p=>p.id===id);
 const sp=find('feb-lake-slow-spiez-first-bern'),th=find('feb-lake-slow-thun-first-bern'),jg=find('feb-lake-slow-spiez-jungfrau-bern');
 assert.notEqual(compute({...sp,schedule:sp.daysPlan}).railFullPerAdult,compute({...th,schedule:th.daysPlan}).railFullPerAdult);
 assert.ok(compute({...jg,schedule:jg.daysPlan}).attrFullPerAdult>compute({...sp,schedule:sp.daysPlan}).attrFullPerAdult);
 const gp=find('feb-lake-riviera-spiez-first-castle').daysPlan[3];
 assert.equal(gp.legs[0].from,'Spiez');assert.ok(gp.legs.every(l=>l.to!=='Interlaken Ost'));
 const bern=find('feb-lake-lucerne-spiez-first-bern-stay');
 assert.equal(bern.staySegments[1].hotelKey,'bern');assert.ok(!bern.staySegments.some(s=>s.hotelKey==='lucerne'));
});
console.log(`${passed} regression checks passed.`);
