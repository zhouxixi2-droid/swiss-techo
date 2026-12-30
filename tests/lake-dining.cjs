const assert=require('node:assert/strict'),fs=require('node:fs');
const groups=JSON.parse(fs.readFileSync('data/stays_dining.json','utf8')),g=groups.find(g=>g.id==='thun-spiez');
assert.equal(g.hotels.length,5);assert.equal(g.restaurants.length,7);
const ids=groups.flatMap(g=>[...g.hotels,...g.restaurants].map(x=>x.id));assert.equal(new Set(ids).size,ids.length);
for(const r of g.restaurants){assert.match(r.verification.url,/^https:\/\//);assert.ok(r.hours&&r.dishes&&r.area);assert.equal(r.priceChf,null);assert.ok(r.priceEstimate.lowChf>0&&r.priceEstimate.highChf>=r.priceEstimate.lowChf);assert.ok((r.lat===null&&r.lng===null)||(Number.isFinite(r.lat)&&Number.isFinite(r.lng)));}
const h=g.hotels.find(h=>h.id==='htl-thun-spedition');assert.match(h.area,/Thun/);assert.match(h.occupancyNote,/19㎡/);assert.ok(h.offers.some(o=>o.title.includes('Community')));assert.ok(!h.offers.some(o=>/30%|七折/.test(o.text)));
assert.match(g.restaurants.find(r=>r.id==='eat-thun-spedition').hours,/周日\/周一晚餐关闭/);
console.log('Lake dining sources, budgets, missing-coordinate handling and hotel offer identity checks passed.');
