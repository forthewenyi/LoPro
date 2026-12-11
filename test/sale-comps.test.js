import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSales, filterSales} from '../sale-comps.js';

const header = 'Address,CloseDate,ClosePrice,LivingArea,YearBuilt,Latitude,Longitude,Source';
const subject = {address:'101 W Example', year:2026, market:400000, area:2000, yearBuilt:2000, lat:30, lon:-97};
const options = {asOf:'2026-09-01', source:'Authorized export'};
const parse = rows => parseSales([header,...rows].join('\n'), options);

test('reads quoted MLS and US formats, uses only the closed price, and requires attribution', () => {
  const csv = '\uFEFFStreet Address,Sold Date,Sold Price,Living Area,Year Built,List Price,MLS Status,Source\r\n'+
    '"103 Sample Drive, Austin, TX 78701",1/2/2026,"$410,000.00","2,150",2002,350000,Closed,"Test ""Broker"", Inc."\r\n'+
    '105 Sample Dr,1/2/2026,350000,2150,2002,395000,Pending,Broker';
  const {sales,skipped} = parseSales(csv,options);
  assert.equal(skipped,1);
  assert.equal(sales[0].source,'Test "Broker", Inc.');
  assert.equal(sales[0].price,410000);
  assert.equal(sales[0].date,'2026-01-02');
  assert.equal(sales[0].area,2150);
  assert.equal(sales[0].lat,null);
  assert.throws(()=>parseSales('Address,CloseDate,ClosePrice,LivingArea,YearBuilt'), /source/i);
  for (const bad of ['Price','List Price','AVM','Close Price,Sold Price']) {
    assert.throws(()=>parseSales(header.replace('ClosePrice',bad),options));
  }
  assert.throws(()=>parse(['"bad quote']),/quote/);
});

test('drops malformed, conflicting, future, blank and out-of-bounds data', () => {
  const row = '112 Example,2026-02-03,350000,2000,1999,30,-97,';
  const {sales,skipped} = parse([row, row.replace('350000','350001'),row,
    row.replace('112','113').replace('2026-02-03','2026-02-30'),
    row.replace('112','114').replace('2026-02-03','2026-09-02'),
    row.replace('112','115').replace('350000',''), row.replace('112','116').replace('350000','1'),
    row.replace('112','117').replace('1999','2030'), row.replace('112','118').replace('30,-97','92,-97'),
    row.replace('112','119').replace('350000','=1+2')]);
  assert.equal(skipped,10);
  assert.deepEqual(sales,[]);
});

test('excludes the subject, counts repeat sales once without price bias, and retains higher prices', () => {
  const {sales, skipped} = parse([
    '"101 Example West, Austin, TX 78701",2026-01-01,330000,2000,2000,30,-97,',
    '102 Example Street,2025-10-30,325000,2000,2000,30,-97,',
    '102 EXAMPLE ST,2025-10-30,325000,2000,2000,30,-97,',
    '102 Example St,2026-01-05,415000,2000,2000,30,-97,',
    '103 Example St,2026-01-05,400000,2000,2000,30,-97,',
  ]);
  assert.equal(skipped,1);
  const result=filterSales(sales,subject);
  assert.deepEqual(result.matches.map(s=>s.price),[415000,400000]);
  assert.deepEqual(result.lower,[]);
  assert.equal(result.matches[0].source,options.source);
});

test('applies inclusive calendar, area, age and radius screens and separates missing locations', () => {
  const {sales} = parse([
    '111 Test,2025-07-01,385000,1700,1990,30.01,-97,',
    '112 Test,2026-07-01,405000,2300,2010,30.014,-97,',
    '113 Test,2025-06-30,329000,2000,2000,30,-97,',
    '114 Test,2026-07-02,329000,2000,2000,30,-97,',
    '115 Test,2026-01-02,329000,2301,2000,30,-97,',
    '116 Test,2026-01-02,329000,2000,2011,30,-97,',
    '117 Test,2026-01-02,329000,2000,2000,30.015,-97,',
    '118 Test,2026-01-02,329000,2000,2000,,-97,',
    '119 Test,2026-01-02,440000,2000,2000,,,',
  ]);
  const {matches,lower,unlocated,lowerUnlocated}=filterSales(sales,subject);
  assert.deepEqual(matches.map(s=>s.address),['111 Test','112 Test']);
  assert.equal(lower.length,1);
  assert.ok(lower[0].distanceMiles > 0.68 && lower[0].distanceMiles < 0.70);
  assert.equal(unlocated.length,2);
  assert.equal(lowerUnlocated.length,1);
  assert.equal(lowerUnlocated[0].distanceMiles,null);
  assert.equal(filterSales(sales,{...subject,lat:null}).matches.length,0);
  assert.throws(()=>filterSales(sales,{...subject,market:null}),/market/);
});

test('a wider date window is optional and does not admit sales before the prior year', () => {
  const {sales}=parse(['111 Test,2025-06-02,385000,2000,2000,30,-97,',
    '112 Test,2024-12-31,380000,2000,2000,30,-97,']);
  assert.equal(filterSales(sales,subject).matches.length,0);
  const {matches}=filterSales(sales,{...subject,includeEarlier:true});
  assert.deepEqual(matches.map(s=>s.address),['111 Test']);
});
