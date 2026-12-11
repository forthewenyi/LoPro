import assert from 'node:assert/strict';
import test from 'node:test';
import {previewSavings} from '../savings-preview.js';

const subject = {marketValue: 400000, appraisedValue: 380000, reductionPercent: 10, ratePer100: 2};

test('reduces market value first and applies the rate only to the appraised-value decline', () => {
  assert.deepEqual(previewSavings(subject), {
    available: true, proposedMarket: 360000, proposedAppraised: 360000,
    marketReduction: 40000, appraisedReduction: 20000, savings: 400,
    thresholdReduction: 20000, thresholdPercent: 5,
  });
});

test('at or below the market-to-appraised gap the scenario saves exactly zero', () => {
  for (const reductionPercent of [0, 2, 5]) {
    const result = previewSavings({...subject, reductionPercent});
    assert.equal(result.available, true);
    assert.equal(result.appraisedReduction, 0);
    assert.equal(result.savings, 0);
  }
});

test('allows a 100% scenario, a zero rate and explicitly zero appraised values', () => {
  assert.equal(previewSavings({...subject, reductionPercent: 100}).savings, 7600);
  assert.equal(previewSavings({...subject, ratePer100: 0}).savings, 0);
  const exempt = previewSavings({...subject, appraisedValue: 0});
  assert.equal(exempt.savings, 0);
  assert.equal(exempt.thresholdPercent, 100);
  const zero = previewSavings({...subject, marketValue: 0, appraisedValue: 0});
  assert.equal(zero.available, true);
  assert.equal(zero.thresholdPercent, null);
  assert.equal(zero.savings, 0);
});

test('supports fractional rates per $100 and rounds annual savings to cents', () => {
  const result = previewSavings({...subject, ratePer100: 0.38621});
  assert.equal(result.savings, 77.24);
});

test('never treats missing inputs as zero or calculates from inconsistent values', () => {
  for (const key of Object.keys(subject)) {
    for (const value of [null, undefined, '', '0', Number.NaN, Infinity, -1]) {
      const result = previewSavings({...subject, [key]: value});
      assert.equal(result.available, false, key + ' = ' + value);
      assert.equal(result.savings, null);
      assert.ok(result.reason);
    }
  }
  for (const input of [null, {}, {...subject, reductionPercent: 101},
    {...subject, appraisedValue: 400001}, {...subject, marketValue: Number.MAX_VALUE},
    {...subject, ratePer100: Number.MAX_VALUE}]) {
    assert.equal(previewSavings(input).available, false);
  }
});
