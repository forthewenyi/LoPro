import test from 'node:test';
import assert from 'node:assert/strict';
import { readDatedEvidence } from '../dated-evidence.js';

const row = (id, overrides = {}) => {
  const record = {
    id, address: id + ' Example Lane', area: 2000, yearBuilt: 2000,
    market: 400000, appraised: 375000, classCode: 'R3', neighborhood: 'TEST-N',
    ...overrides,
  };
  return [record.id, record.address, record.area, record.yearBuilt, record.market,
    record.appraised, record.classCode, record.neighborhood];
};

// These identifiers and records are synthetic. 257 / 513 share shard 01.
function serve(t, files) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(url.search, '');
    const key = (url.protocol === 'file:' ? 'static:' : '') + url.pathname.split('/').at(-1);
    const file = files[key];
    if (file instanceof Error) throw file;
    return file === undefined ? new Response(null, { status: 404 }) : Response.json(file);
  });
  return calls;
}

test('one dated source, distinct shards, property-first ranking and no price filtering', async t => {
  const calls = serve(t, {
    '01.json': {
      257: { s: row(257), c: [258, 513, 514] },
      513: { s: row(513, { area: 2200, market: 300000, appraised: 280000 }), c: [] },
    },
    '02.json': {
      258: { s: row(258, { area: 2000, market: 475000, appraised: 450000 }), c: [] },
      514: { s: row(514, { area: 2000, yearBuilt: 2005 }), c: [] },
    },
  });
  const result = await readDatedEvidence({ id: '257', address: 'Do not send this to storage' });
  assert.equal(result.status, 'verified');
  assert.equal(result.year, 2026);
  assert.match(result.sourceLabel, /December 2026/);
  assert.equal(result.subject.id, '257');
  assert.equal(result.subject.area, 2000);
  assert.equal(result.subject.appraised, 375000);
  assert.deepEqual(result.comparables.map(c => c.id), ['258', '514', '513']);
  assert.deepEqual(calls.map(u => u.pathname), [
    '/storage/v1/object/public/county-evidence/2026/01.json',
    '/storage/v1/object/public/county-evidence/2026/02.json',
  ]);
});

test('accepts parcel and comparable rows with populated, missing, or legacy lot and land fields', async t => {
  const entry = { s: [...row(256), null, null], c: [512, 768] };
  serve(t, { '00.json': {
    256: entry, 512: { s: [...row(512), 6750, 0], c: [] }, 768: { s: row(768), c: [] },
  } });
  const result = await readDatedEvidence({ id: 256 });
  assert.equal(result.status, 'verified');
  assert.deepEqual([result.subject.lotSqFt, result.subject.landValue], [null, null]);
  assert.deepEqual(result.comparables.map(c => [c.lotSqFt, c.landValue]), [[6750, 0], [null, null]]);
  entry.s = [...row(256), 7200, 130000];
  const { subject } = await readDatedEvidence({ id: 256 });
  assert.deepEqual([subject.lotSqFt, subject.landValue], [7200, 130000]);
});

test('rejects different class or neighborhood and overly dissimilar building area or age', async t => {
  const records = { 256: { s: row(256), c: [] } };
  serve(t, { '00.json': records });
  for (const change of [{ area: 2301 }, { yearBuilt: 2011 }, { classCode: 'R8' }, { neighborhood: 'OTHER' }]) {
    records[256].c = [512];
    records[512] = { s: row(512, change), c: [] };
    assert.deepEqual((await readDatedEvidence({ id: 256 })).comparables, []);
  }
  records[512].s = row(512, { area: 2300, yearBuilt: 1990 });
  assert.deepEqual((await readDatedEvidence({ id: 256 })).comparables.map(c => c.id), ['512']);
});

test('drops duplicate properties, repeated ID, mismatched shard record, or same physical address', async t => {
  const records = {
    256: { s: row(256), c: [512, 512, 768] },
    512: { s: row(512, { address: ' 256 Example lane. ' }), c: [] },
    768: { s: row(769), c: [] },
  };
  serve(t, { '00.json': records });
  const result = await readDatedEvidence({ id: 256 });
  assert.equal(result.status, 'verified');
  assert.deepEqual(result.comparables, []);
  assert.match(result.reason, /No comparable/);
});

test('invalid ID or failed source returns an unavailable result without a valuation', async t => {
  const calls = serve(t, { '00.json': new Error('offline') });
  for (const id of ['DEMO-A', '', 'abc/22', '0', Number.MAX_SAFE_INTEGER + 1]) {
    const result = await readDatedEvidence({ id });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.subject, null);
  }
  assert.equal(calls.length, 0);
  const result = await readDatedEvidence({ id: 256 });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.subject, null);
  assert.match(result.reason, /Try again/);
  assert.equal(calls.length, 1);
});

test('a comparison service outage preserves the dated subject and any verified candidates', async t => {
  serve(t, {
    '00.json': { 256: { s: row(256), c: [512, 257] }, 512: { s: row(512), c: [] } },
    '01.json': new Error('timeout'),
  });
  const result = await readDatedEvidence({ id: 256 });
  assert.equal(result.status, 'verified');
  assert.deepEqual(result.comparables.map(c => c.id), ['512']);
  assert.match(result.reason, /Retry/);
});

test('a missing entry in an available dataset differs from a county service outage', async t => {
  serve(t, { '00.json': {} });
  const result = await readDatedEvidence({ id: 256 });
  assert.equal(result.status, 'unavailable');
  assert.match(result.reason, /no entry in the published comparison dataset/i);
});

test('static fallback is explicit, verifies subject ID and rejects missing official fields', async t => {
  const records = { 256: { s: row(256), c: [] } };
  const calls = serve(t, { 'static:00.json': records });
  assert.equal((await readDatedEvidence({ id: 256 })).status, 'unavailable');
  assert.equal(calls.length, 1);
  const lookup = () => readDatedEvidence({ id: 256 }, { includeStaticShards: true });
  assert.equal((await lookup()).status, 'verified');
  assert.match(calls.at(-1).pathname, /\/evidence\/2026\/00\.json$/);
  records[256].s = row(512);
  assert.equal((await lookup()).status, 'unavailable');
  records[256].s = row(256, { area: null });
  assert.equal((await lookup()).status, 'unavailable');
});
