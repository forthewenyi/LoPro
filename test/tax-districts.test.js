import assert from 'node:assert/strict';
import test from 'node:test';
import {parseEntityCodes, resolveDistrictRates} from '../tax-districts.js';
import {searchParcels} from '../parcel.js';

test('matches only the county-listed districts and counts each rate once', () => {
  const codes = parseEntityCodes('01,02,03; 0a | 2J / 68,03');
  const result = resolveDistrictRates(codes);
  assert.equal(result.complete,true);
  assert.equal(result.districts.length,5);
  assert.equal(result.districts.reduce((sum,row) => sum + row.ratePer100,0).toFixed(6),'2.121064');
  assert.deepEqual(result.unknownCodes,[]);
});

test('retains unmodeled codes and distinguishes partial and absent coverage', () => {
  const result = resolveDistrictRates(parseEntityCodes('03 XX'));
  assert.equal(result.complete,false);
  assert.deepEqual(result.unknownCodes,['XX']);
  assert.deepEqual(result.districts,[{name:'Travis County',ratePer100:0.386210}]);
  assert.equal(resolveDistrictRates([]).complete,false);
  assert.equal(resolveDistrictRates(['03']).complete,false);
});

test('looks up a five-digit unit without confusing it with the ZIP or the before-cap value', async t => {
  const features = [{attributes:{
    PROP_ID:123, situs_address:'123 TEST ST UNIT 78701', situs_num:'123', situs_street:'TEST',
    situs_street_suffix:'ST', situs_zip:'78701', market_value:500000, appraised_val:500000,
    assessed_val:400000, entities:'03 01',
  }}];
  t.mock.method(globalThis,'fetch', async url => {
    const fields = new URL(url).searchParams.get('outFields').split(',');
    assert.ok(fields.includes('assessed_val') && fields.includes('entities'));
    return {ok:true,json:async () => ({features})};
  });
  const [match] = await searchParcels('123 Test St Apt 78701','78701');
  assert.equal(match.assessedValue,400000);
  assert.deepEqual(match.entityCodes,['03','01']);
  assert.match(match.address,/UNIT 78701$/);
});

test('a notice ID can only open a single matching public parcel', async t => {
  const { findParcelById } = await import('../parcel.js');
  const parcel = {attributes:{PROP_ID:101,situs_address:'101 EXAMPLE ST',situs_zip:'78701'}};
  let features = [parcel];
  const service = t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(new URL(url).searchParams.get('where'),'PROP_ID = 101');
    return Response.json({features});
  });
  for (const invalid of ['0','101#invalid','101 OR 1=1','99999999999999']) assert.equal(await findParcelById(invalid),null);
  assert.equal(service.mock.callCount(),0);
  assert.equal((await findParcelById('101')).address,'101 EXAMPLE ST');
  features = [parcel,parcel];
  assert.equal(await findParcelById('101'),null);
  features = [{attributes:{...parcel.attributes,PROP_ID:102}}];
  assert.equal(await findParcelById('101'),null);
});
