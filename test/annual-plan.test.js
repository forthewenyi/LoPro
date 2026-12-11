import test from 'node:test';
import assert from 'node:assert/strict';
import { modelAnnualSavings } from '../annual-plan.js';

const parcel = { id:'101', entityCodes:['01','02','03','0A','68','2J'] };
const roll = { id:parcel.id, year:2026, verification:{countyRecord:true}, market:400000,
  assessed:400000, homesteadApplied:true, landValue:120000, lowerTierValue:100000, lowerTierCount:5 };
const inputs = { year:2027, homestead:'unknown' };
const model = (options={}) => modelAnnualSavings({ parcel, inputs, roll, ...options });

test('models the exact lower lot tier with five per-unit exemptions and flat market', () => {
  const plan = model();
  assert.equal(plan.basis,'land');
  assert.equal(plan.difference,20000);
  assert.equal(plan.net,400000);
  assert.equal(plan.after,380000);
  assert.equal(plan.units.length,5);
  assert.equal(plan.units.find(u => u.name === 'Austin ISD').baselineTaxable,260000);
  assert.equal(plan.units.find(u => u.name === 'Austin Community College').baselineTaxable,395000);
  assert.ok(Math.abs(plan.savings-380.25)<0.03);
  assert.equal(inputs.requestedValue,undefined);
  assert.equal(model({reduction:0}).savings,0);
  assert.equal(model({roll:{...roll,lowerTierCount:0}}).basis,'example');
});

test('an existing cap can absorb a reduction, and an entered notice takes precedence', () => {
  const capped = model({roll:{...roll,assessed:300000}});
  assert.equal(capped.net,330000);
  assert.equal(capped.savings,0);
  const notice = model({inputs:{...inputs,noticeMarket:415000,noticeCapped:385000,requestedValue:380000}});
  assert.equal(notice.net,385000);
  assert.equal(notice.after,380000);
  assert.equal(notice.basis,'notice');
  assert.ok(Math.abs(notice.savings-95.06)<0.03);
  assert.equal(model({inputs:{...inputs,year:2026},roll:{...roll,assessed:355000}}).net,355000);
});

test('holds back unsupported projections and never assumes a missing tax unit', () => {
  for (const options of [{ceilingApplies:true},{parcel:{...parcel,entityCodes:['03','02','XX']}},
    {roll:{...roll,id:'102'}},{roll:{...roll,homesteadApplied:null}},{reduction:500000},
    {inputs:{...inputs,year:2028}},{inputs:{...inputs,noticeMarket:500000}},
    {inputs:{...inputs,noticeMarket:200000,noticeCapped:210000}},{roll:null}]) {
    assert.equal(model(options).available,false);
  }
});
