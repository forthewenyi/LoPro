import test from 'node:test';
import assert from 'node:assert/strict';
import { readCountyRoll } from '../county-roll.js';

const parcel = { id: '257', address: 'Fictional Lane' };
const manifest = {
  version: 1, year: 2027, asOf: '2028-01-03', release: '20280103-abc012345678',
  sourceUrl: 'https://traviscad.org/wp-content/largefiles/2027%20Roll.zip',
};
const profile = id => [id, id + ' Fictional Lane', 2000, 2027, 390000, 390000, 'A', 'N', 5400, 120000];
const land = {
  property_id: 257, tax_year: 2027, subdivision_code: 'S', neighborhood_code: 'N',
  land_method: 'LOT', land_class: 'N', lot_sqft: 5400, land_value: 120000, market_value: 390000,
  appraised_value: 390000, assessed_value: 380000, homestead_applied: true, peer_count: 1,
  lower_count: 1, equal_count: 0, higher_count: 0, median_land_value: 110000, lower_tier_value: 110000,
  lower_tier_count: 1, source_id: 'tcad_' + manifest.release,
};

function serve(t, files) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const key = url.pathname.replace('/storage/v1/object/public/county-evidence/', '');
    calls.push({ key, options, url });
    const entry = files[key];
    if (entry instanceof Error) throw entry;
    if (entry instanceof Response) return entry.clone();
    return entry === undefined ? new Response(null, { status: 404 }) : Response.json(entry);
  });
  return calls;
}

const folder = 'releases/' + manifest.release + '/';
test('reads land and building profiles from one release, once per shard', async t => {
  const peers = [[123, 110000, 380000]];
  const calls = serve(t, {
    'releases/latest.json': manifest,
    [folder + '01.json']: { 257: { s: profile(257), c: [513, 514], l: land, p: peers }, 513: { s: profile(513) } },
    [folder + '02.json']: { 514: { s: profile(514) } },
  });
  const { caseEvidence, datedEvidence, warning } = await readCountyRoll(parcel, 2028);
  assert.equal(warning, '');
  assert.equal(caseEvidence.status, 'available');
  assert.deepEqual(caseEvidence.peers, peers);
  assert.equal(caseEvidence.rows[0].year, 2027);
  assert.equal(caseEvidence.rows[0].sourceId, land.source_id);
  assert.equal(datedEvidence.sourceUrl, manifest.sourceUrl);
  assert.equal(datedEvidence.subject.yearBuilt, 2027);
  assert.deepEqual(datedEvidence.comparables.map(c => c.id), ['513', '514']);
  assert.deepEqual(calls.map(call => call.key), ['releases/latest.json', folder + '01.json', folder + '02.json']);
  assert.equal(calls[0].options.cache, 'no-store');
  for (const { options, url } of calls) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(url.search, '');
  }
});

test('independent land and profile eligibility, invalid links and outages stay in one release', async t => {
  const entry = { s: profile(257), c: [] };
  const files = { 'releases/latest.json': manifest, [folder + '01.json']: { 257: entry } };
  const calls = serve(t, files);
  let result = await readCountyRoll(parcel, 2027);
  assert.equal(result.caseEvidence.status, 'empty');
  assert.equal(result.datedEvidence.status, 'verified');

  entry.l = { ...land, market_value: 380000 };
  result = await readCountyRoll(parcel, 2027);
  assert.equal(result.datedEvidence.status, 'unavailable');
  assert.equal(result.caseEvidence.status, 'unavailable');
  delete entry.s;
  entry.l = land;
  result = await readCountyRoll(parcel, 2027);
  assert.equal(result.datedEvidence.status, 'unavailable');
  assert.equal(result.caseEvidence.status, 'available');
  for (const bad of [{ property_id: 258 }, { tax_year: 2026 }, { source_id: 'tcad_2026_supp_dec' }]) {
    entry.l = { ...land, ...bad };
    assert.equal((await readCountyRoll(parcel, 2027)).caseEvidence.status, 'unavailable');
  }
  files[folder + '01.json'] = new Error('offline');
  result = await readCountyRoll(parcel, 2027);
  assert.equal(result.caseEvidence.status, 'unavailable');
  assert.equal(result.datedEvidence.status, 'unavailable');
  assert.ok(calls.every(call => call.key.startsWith('releases/')));
});

test('existing installations keep both legacy reads, with explicit warning for a stale review', async t => {
  const files = {
    'releases/latest.json': Response.json({ code: 'NoSuchKey' }, { status: 400 }),
    '/rest/v1/parcel_evidence': [{ ...land, tax_year: 2026, source_id: 'tcad_2026_supp_dec' }],
    '2026/01.json': { 257: { s: [257, '101 Example Lane', 2000, 2020, 390000, 390000, 'A', 'N'], c: [] } },
  };
  const calls = serve(t, files);
  const result = await readCountyRoll(parcel, 2027);
  assert.equal(result.warning, '');
  assert.equal(result.caseEvidence.status, 'available');
  assert.equal(result.datedEvidence.status, 'verified');
  assert.deepEqual(calls.map(call => call.key), ['releases/latest.json', '/rest/v1/parcel_evidence', '2026/01.json']);
  delete files['releases/latest.json'];
  assert.match((await readCountyRoll(parcel, 2028)).warning, /behind/);
});

test('malformed, newer-than-review or unreachable pointers never select arbitrary shard paths', async t => {
  const files = {};
  const calls = serve(t, files);
  for (const bad of [
    { version: 2 }, { year: 2024 }, { asOf: '2028-02-30' }, { asOf: '2027-02-02' },
    { release: '../2026' }, { sourceUrl: 'https://elsewhere.invalid/2027.zip' },
    { sourceUrl: 'https://traviscad.org/wp-content/largefiles/../2027.zip' },
  ]) {
    files['releases/latest.json'] = { ...manifest, ...bad };
    assert.match((await readCountyRoll(parcel, 2027)).warning, /could not be verified/);
  }
  files['releases/latest.json'] = manifest;
  assert.match((await readCountyRoll(parcel, 2026)).warning, /newer/);
  files['releases/latest.json'] = new Error('offline');
  assert.match((await readCountyRoll(parcel, 2027)).warning, /could not be verified/);
  assert.ok(calls.every(call => ['releases/latest.json', '/rest/v1/parcel_evidence', '2026/01.json'].includes(call.key)));
});

test('rejects unmapped parcels and unsupported years before network access', async t => {
  const calls = serve(t, {});
  for (const [subject, year] of [[{ id: '257?x' }, 2027], [parcel, 2025], [parcel, null]]) {
    const result = await readCountyRoll(subject, year);
    assert.equal(result.caseEvidence.status, 'unavailable');
    assert.equal(result.datedEvidence.status, 'unavailable');
  }
  assert.equal(calls.length, 0);
});
