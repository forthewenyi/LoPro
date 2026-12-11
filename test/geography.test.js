import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSubdivision, landPattern, locationFinding, recentDeeds } from '../geography.js';
import { locateSales, transferLeads } from '../sales-view.js';
import { adjustmentFor, readAdjustment } from '../land-adjustment.js';

const row = {id:'1',year:2026,sourceId:'tcad_2026_supp_dec',landValue:120000,peerCount:2,lotSqFt:5000};
const peers = [{id:'2',land:120000},{id:'3',land:100000}];
function parcel(id,points,park=false) {
  return {
    attributes:{PROP_ID:id,situs_address:(100+id)+' Test St 78701',situs_zip:'78701',
      land_state_cd:park?'EX':'A1',legal_desc:park?'Lot X (PARK)':'TEST PARK',
      deed_date:Date.UTC(2026,3,id),deed_num:'D'+id},
    geometry:{rings:[[...points,points[0]].map(([x,y])=>[-97+x/1000,30+y/1000])]},
  };
}
const data = {spatialReference:{wkid:4326},features:[
  parcel(1,[[0,0],[0,1],[1,1],[1,0]]),
  parcel(2,[[0,1],[0,2],[1,2],[1,1]]),
  parcel(3,[[0,2],[0,3],[1,3],[1,2]]),
  parcel(4,[[1,0],[1,1],[1,2],[2,2],[2,0]],true),
]};

test('recognizes actual shared park segments in reverse order and excludes corner contact',()=>{
  const map = analyzeSubdivision(data,'1');
  assert.deepEqual(map.home.parkIds,['4']);
  assert.deepEqual(map.lots.get('2').parkIds,['4']);
  assert.deepEqual(map.lots.get('3').parkIds,[]);
  assert.equal(map.lots.get('3').park,false);
  const result = landPattern(map,row,peers);
  assert.equal(result.distinctGroups,true);
  assert.equal(result.shared.length,1);
  assert.match(locationFinding(result),/park parcel 4/);
  assert.equal(landPattern(map,row,[{id:'2',land:100000},{id:'3',land:120000}]).distinctGroups,false);
  assert.equal(landPattern(map,row,peers.slice(1)),null);
  assert.equal(landPattern(map,row,[peers[0],{id:'9',land:100000}]),null);
});

test('does not draw a partial, duplicated, misprojected or malformed subdivision',()=>{
  for (const change of [{exceededTransferLimit:true},{spatialReference:{wkid:3857}},
    {features:[...data.features,data.features[0]]},{features:[...data.features,{}]}]) {
    assert.equal(analyzeSubdivision({...data,...change},'1'),null);
  }
  assert.equal(analyzeSubdivision(data,'99'),null);
});

test('deeds exclude the subject, non-residential lots, future dates and stale years',()=>{
  const map = analyzeSubdivision(data,'1');
  assert.deepEqual(recentDeeds(map,2027,'2026-04-02').map(p=>p.id),['2']);
  assert.deepEqual(recentDeeds(map,2028,'2029-12-05'),[]);
  assert.deepEqual(transferLeads(map,2027,'2026-12-01').map(p=>[p.id,p.samePark]),[['2',true],['3',false]]);
});

test('locates unique local addresses only, preserves coordinates and rejects conflicting ZIPs',()=>{
  const map = analyzeSubdivision(data,'1');
  const input = [{address:'102 Test Street, Austin, TX 78701'},{address:'102 Test St 78688'},
    {address:'102 Test St, Manor, TX'},{address:'103 Test St',lat:30,lon:-98}];
  const [local,other,ambiguous,located] = locateSales(input,map);
  assert.equal(local.lat,map.lots.get('2').lat);
  assert.equal(local.samePark,true);
  assert.equal(other.lon,undefined);
  assert.equal(ambiguous.lat,undefined);
  assert.equal(located.lon,-98);
  map.lots.set('9',{...map.lots.get('2'),id:'9'});
  assert.deepEqual(locateSales(input,map),input);
});

test('never infers an adjustment from a price ratio, stale release or unsupported label',async t=>{
  const index = {1:[120000,1.2,'Greenbelt'],2:[120000,0.8,'Terrain']};
  assert.match(adjustmentFor(row,index).description,/increased.*100,000.*120,000/);
  for (const change of [{id:'99'},{year:2027},{landValue:110000},{sourceId:'tcad_20270101-abcde1234567'}]) {
    assert.equal(adjustmentFor({...row,...change},index),null);
  }
  for (const factor of [1,0,Infinity,NaN,'1.2']) assert.equal(adjustmentFor(row,{1:[120000,factor,'Greenbelt']}),null);
  assert.equal(adjustmentFor(row,{1:[120000,1.2,'Other']}),null);
  t.mock.method(globalThis,'fetch',async()=>Response.json(index));
  const info = await readAdjustment(row,peers);
  assert.equal(info.label,'20% Greenbelt');
  assert.match(info.peers.get('2').description,/reduced/);
  assert.equal(info.peers.has('3'),false);
});
