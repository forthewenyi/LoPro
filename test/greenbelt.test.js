import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareGreenbelts, comparisonText, greenbeltCSV, greenbeltResults, loadGreenbelts, loadPlaces, percent,
} from '../greenbelt.js';

const row = {
  id:'1', year:2026, sourceId:'tcad_2026_supp_dec', market:350000, landValue:120000,
  lotSqFt:5000, landMethod:'LOT', landClass:'L1', neighborhoodCode:'N1', subdivisionCode:'S1',
};

function record({lot=5000, method='LOT', landClass='L1', hood='N1', sub='S1', lat=30.2, lon=-97.7,
  area=2000, built=2010, grade='R2', market=350000}={}) {
  return [lot,method,landClass,hood,sub,lat,lon,area,built,grade,market];
}

function sample(peers, home={}) {
  const sites = {1:[120000,1.2,'Greenbelt']};
  const records = {1:record(home)};
  peers.forEach((peer,i)=>{
    sites[i+2] = [peer.land ?? 110000,peer.factor ?? 1.1,'Greenbelt'];
    records[i+2] = record(peer);
  });
  return compareGreenbelts(row,sites,records);
}

const ids = entries => entries.map(p=>p.id);
const noProfile = {area:null,built:null,grade:null};

test('requires a matching dated subject and a complete, valid Greenbelt index',()=>{
  const sites = {1:[120000,1.2,'Greenbelt'],2:[110000,1.1,'Greenbelt'],3:[105000,1.05,'Creek']};
  const records = {1:record(),2:record()};
  assert.equal(compareGreenbelts(row,sites,records).total,2);
  for (const change of [{id:'3'}, {year:2027}, {sourceId:'unknown'}, {market:350001}, {landValue:119999},
    {lotSqFt:5001}, {landMethod:'SF'}, {landClass:'L2'}, {neighborhoodCode:'N2'}, {subdivisionCode:'S2'}]) {
    assert.equal(compareGreenbelts({...row,...change},sites,records),null);
  }
  for (const partial of [{1:record()}, {2:record()}, {...records,3:record()}, {...records,2:record({area:null})},
    {...records,2:record({lat:0})}, {...records,2:record({lon:NaN})}]) {
    assert.equal(compareGreenbelts(row,sites,partial),null);
  }
  assert.equal(compareGreenbelts(row,{...sites,2:[110000,1,'Greenbelt']},records),null);
});

test('lot size ±15% and pre-premium value ±20% are inclusive, and the land method must match',()=>{
  const data = sample([
    {lot:4250,land:88000}, {lot:5750,land:132000}, // $80,000 and $120,000 before the 10% premium
    {lot:4249}, {lot:5751}, {land:87999}, {land:132001}, {method:'SF'},
  ]);
  assert.deepEqual(ids(data.lots),['2','3']);
  assert.equal(data.neighbors,7);
  assert.equal(data.lowerNeighbors,7);
});

test('thresholds and rate comparisons use full precision before formatting',()=>{
  const data = sample([
    {land:132040,factor:1.10033}, // $120,000.36 before the premium is just above the limit
    {land:119999,factor:1.19999}, {land:120000,factor:1.2},
  ]);
  const result = greenbeltResults(data);
  assert.equal(result.count,2);
  assert.equal(result.equal,1);
  assert.deepEqual(ids(result.lower),['3']);
  assert.equal(percent(1.19999),'20%');
});

test('living area ±15% and construction year ±10 are inclusive, with class filtering optional',()=>{
  const data = sample([
    {area:1700,built:2000}, {area:2300,built:2020,grade:'R5'}, {area:1699}, {area:2301},
    {built:1999}, {built:2021}, noProfile,
  ]);
  assert.equal(data.mode,'homes');
  assert.deepEqual(ids(greenbeltResults(data).matches),['2','3']);
  assert.deepEqual(ids(greenbeltResults(data,'grade').matches),['2']);
  assert.equal(greenbeltResults(data,'lots').count,7);
  for (const lotOnly of [sample([noProfile]),sample([{}],noProfile)]) {
    assert.equal(lotOnly.mode,'lots');
    assert.equal(greenbeltResults(lotOnly,'homes').count,0);
    assert.equal(greenbeltResults(lotOnly,'grade').count,0);
    assert.deepEqual(ids(greenbeltResults(lotOnly).matches),['2']);
  }
});

test('filters by distance and rate without dropping equal and higher rates from the comparison',()=>{
  const data = sample([
    {lat:30.22,hood:'N2',factor:1.125,land:112500}, {lat:30.21},
    {factor:1.2,land:120000}, {factor:1.25,land:125000},
  ]);
  const results = greenbeltResults(data,'homes',2,1.125);
  assert.deepEqual(ids(results.lower),['3','2']);
  assert.deepEqual(ids(results.matches),['2']);
  assert.deepEqual([results.count,results.equal,results.higher],[4,1,1]);
  assert.deepEqual([data.neighbors,data.lowerNeighbors],[3,1]);
  assert.ok(Math.abs(results.lower[0].distance-0.691)<0.001);
  assert.equal(greenbeltResults(data,'homes',results.lower[0].distance).count,3);
  assert.deepEqual(ids(greenbeltResults(data,'homes',1).matches),['3']);
  assert.equal(percent(1.125),'12.5%');
  assert.match(comparisonText(data).join('\n'),/2 lower, 1 equal and 1 higher among 4 other matches/);
});

test('comparison CSV quotes addresses, prevents formula cells and preserves numeric coordinates',()=>{
  const data = sample([{grade:'+test',landClass:'-test',hood:'@test',lat:30.21}]);
  data.places.set('2',{address:'  =TEST("A,B")'});
  const lines = greenbeltCSV(data,data.lots).trimEnd().split('\r\n');
  assert.equal(lines.length,3);
  assert.ok(lines[1].startsWith('"Subject","2026","1"'));
  assert.ok(lines[2].startsWith('"Comparison","2026","2","\'  =TEST(""A,B"")","0.69","10%","110000","100000"'));
  assert.ok(lines[2].includes('"\'+test","\'-test","\'@test"'));
  assert.ok(lines[2].includes('"30.21","-97.7","https://travis.prodigycad.com/property-detail/2"'));
});

test('GIS addresses require one nearby polygon with a matching ID and subdivision',async t=>{
  const data = sample([{}]);
  const attributes = {PROP_ID:2,abs_subdv_cd:'S1',situs_zip:'78701',situs_address:'200 Example St 78701'};
  const ring = [[-97.701,30.199],[-97.699,30.199],[-97.699,30.201],[-97.701,30.201],[-97.701,30.199]];
  const feature = {attributes,geometry:{rings:[ring]}};
  const good = {spatialReference:{wkid:4326},features:[feature]};
  let payload;
  const service = t.mock.method(globalThis,'fetch',async ()=>Response.json(payload));
  for (const change of [
    {error:{code:400}}, {exceededTransferLimit:true}, {spatialReference:{wkid:3857}},
    {features:[feature,feature]}, {features:[{...feature,attributes:{...attributes,PROP_ID:3}}]},
    {features:[{...feature,attributes:{...attributes,abs_subdv_cd:'S2'}}]},
    {features:[{attributes,geometry:{rings:[ring.slice(1)]}}]},
    {features:[{attributes,geometry:{rings:[ring.map(([x,y])=>[x+0.1,y])]}}]},
  ]) {
    payload = {...good,...change};
    await loadPlaces(data,data.lots);
    assert.equal(data.places.size,0);
  }
  payload = good;
  await loadPlaces(data,data.lots);
  assert.equal(data.places.get('2').address,'200 Example St');
  const {arguments:[url,options]} = service.mock.calls.at(-1);
  assert.equal(new URL(url).searchParams.get('where'),'PROP_ID IN (2)');
  assert.equal(options.credentials,'omit');
  assert.equal(options.referrerPolicy,'no-referrer');
  const calls = service.mock.callCount();
  await loadPlaces(data,data.lots);
  assert.equal(service.mock.callCount(),calls);
});

test('the dated comparison remains usable offline when context and county GIS fail',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    if (String(url).endsWith('/greenbelt-2026.json')) return Response.json({1:record(),2:record()});
    throw new Error('offline');
  });
  const adjustment = {index:{1:[120000,1.2,'Greenbelt'],2:[110000,1.1,'Greenbelt']}};
  const data = await loadGreenbelts(row,adjustment);
  assert.equal(data.context,null);
  assert.equal(data.places.size,0);
  assert.deepEqual(ids(greenbeltResults(data).matches),['2']);
  await assert.rejects(loadGreenbelts({...row,market:1},adjustment),/reconciled/);
});
