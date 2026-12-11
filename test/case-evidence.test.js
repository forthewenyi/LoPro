import assert from 'node:assert/strict';
import test from 'node:test';
import { readCaseEvidence } from '../case-evidence.js';

const syntheticRow = {
  property_id: 100001, tax_year: 2026, subdivision_code: 'EX', neighborhood_code: 'N1',
  land_method: 'LT', land_class: 'TEST', lot_sqft: 5000, land_value: 125000,
  market_value: 430000, appraised_value: 380000, assessed_value: 350000, homestead_applied: null,
  peer_count: 4, lower_count: 2, equal_count: 1, higher_count: 1,
  median_land_value: 124999.5, lower_tier_value: 124999, lower_tier_count: 2,
  source_id: 'tcad_2026_supp_dec',
};
const subject = { id: '100001', address: 'Do not include this in the request' };

test('matches the dated parcel, source and importer fields; the request only identifies the selected parcel and year', async t => {
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requested = url;
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.body, undefined);
    assert.ok(options.headers.apikey.startsWith('sb_publishable_'));
    return Response.json([syntheticRow]);
  });
  const result = await readCaseEvidence(subject, '2026');
  assert.equal(result.status, 'available');
  assert.equal(requested.pathname, '/rest/v1/parcel_evidence');
  assert.equal(requested.searchParams.get('property_id'), 'eq.100001');
  assert.equal(requested.searchParams.get('tax_year'), 'eq.2026');
  assert.deepEqual(requested.searchParams.get('select').split(','), Object.keys(syntheticRow));
  assert.ok(!requested.href.includes('Do+not'));
  const [row] = result.rows;
  assert.equal(row.subject, undefined);
  assert.equal(row.id, subject.id);
  assert.equal(row.homesteadApplied, null);
  assert.equal(row.medianLandValue, 124999.5);
  assert.equal(row.assessed, 350000);
  assert.equal(row.appraised, 380000);
  assert.deepEqual(row.verification, {
    countyRecord: true, peerCounts: 'computed_from_roll', closedSale: false,
    recordError: false, missingExemption: false, indicatedValue: false, finalSavings: false,
  });
});

test('zero eligible peers and source unknowns are separate from a missing row', async t => {
  const row = { ...syntheticRow, peer_count: 0, lower_count: 0, equal_count: 0, higher_count: 0,
    median_land_value: null, lower_tier_value: null, lower_tier_count: 0, assessed_value: 0 };
  let payload = [row];
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  const result = await readCaseEvidence(subject, 2026);
  assert.equal(result.status, 'available');
  assert.equal(result.rows[0].peerCount, 0);
  assert.equal(result.rows[0].medianLandValue, null);
  assert.equal(result.rows[0].assessed, 0);
  for (const flag of [true, false, null]) {
    payload = [{ ...row, homestead_applied: flag }];
    const checked = (await readCaseEvidence(subject, 2026)).rows[0];
    assert.equal(checked.homesteadApplied, flag);
    assert.equal(checked.verification.missingExemption, false);
  }
  payload = [];
  assert.equal((await readCaseEvidence(subject, 2026)).status, 'empty');
});

test('rejects duplicate or foreign rows, inconsistent counts and missing provenance', async t => {
  let payload;
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  for (const problem of [
    [syntheticRow, syntheticRow], [{ ...syntheticRow, tax_year: 2025 }], [{ ...syntheticRow, property_id: 100002 }],
    [{ ...syntheticRow, source_id: 'unverified' }], [{ ...syntheticRow, lower_tier_count: 3 }],
    [{ ...syntheticRow, lower_tier_value: 180000 }], [{ ...syntheticRow, peer_count: 12 }],
    [{ ...syntheticRow, lower_count: null }], [{ ...syntheticRow, homestead_applied: 'missing' }],
    [{ ...syntheticRow, neighborhood_code: '' }],
  ]) {
    payload = problem;
    const report = await readCaseEvidence(subject, 2026);
    assert.equal(report.status, 'unavailable');
    assert.deepEqual(report.rows, []);
  }
});

test('unpublished years, invalid parcel IDs and external service outages stay distinguishable', async t => {
  const service = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const future = await readCaseEvidence(subject, 2027);
  assert.equal(future.status, 'empty');
  assert.match(future.reason, /outside/);
  assert.equal((await readCaseEvidence({ id: '10001&select=other' }, 2026)).status, 'unavailable');
  assert.equal(service.mock.callCount(), 0);
  assert.equal((await readCaseEvidence(subject, 2026)).status, 'unavailable');
  assert.equal(service.mock.callCount(), 1);
});
