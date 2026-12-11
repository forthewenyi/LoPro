import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFlood } from '../flood.js';

const rings = [[[-97.5,30.1],[-97.5,30.2],[-97.4,30.2],[-97.5,30.1]]];
const model = (code, name = 'Example Creek') => ({
  attributes: {REGULATORY_VERSION:code,WATERSHED_NAME:name},
});

function serve(t) {
  const layers = {
    7:{features:[model('Eff_COA'),model('Eff_FEMA')]},
    8:{count:0}, 9:{count:0},
  };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    const url = new URL(endpoint);
    requests.push({url, options});
    const data = layers[url.pathname.split('/').at(-2)];
    if (data instanceof Error) throw data;
    return Response.json(data);
  });
  return {layers, requests};
}

test('checks both effective study footprints and both floodplains using the whole parcel', async t => {
  const {requests} = serve(t);
  const result = await checkFlood(rings);
  assert.equal(result.url, 'https://maps.austintexas.gov/FloodPro/');
  assert.match(result.summary,/no FEMA or city floodplain overlap.*Example Creek.*still possible/i);
  assert.equal(requests.length,3);
  for (const {url, options} of requests) {
    assert.equal(url.host,'maps.austintexas.gov');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(url.searchParams.get('inSR'),'4326');
    assert.deepEqual(JSON.parse(url.searchParams.get('geometry')),{rings});
    assert.equal(url.searchParams.get('spatialRel'),url.pathname.endsWith('/7/query')
      ? 'esriSpatialRelWithin' : 'esriSpatialRelIntersects');
  }
});

test('distinguishes intersects, incomplete coverage, incomplete responses and outages', async t => {
  const {layers} = serve(t);
  layers[8].count = 1;
  assert.match((await checkFlood(rings)).summary,/intersects.*FEMA/);
  layers[9].count = 2;
  assert.match((await checkFlood(rings)).summary,/FEMA and Austin/);
  layers[8].count = 0;
  assert.match((await checkFlood(rings)).summary,/intersects.*Austin/);
  layers[9].count = 0;
  layers[7].features = [model('Eff_COA'),model('Eff_FEMA','Other Creek')];
  assert.match((await checkFlood(rings)).summary,/coverage is unconfirmed/);
  layers[7].features = [];
  assert.match((await checkFlood(rings)).summary,/coverage is unconfirmed/);
  for (const problem of [{error:{code:400}}, {}, {count:-1}, {count:0,exceededTransferLimit:true}, new Error('offline')]) {
    layers[8] = problem;
    assert.equal(await checkFlood(rings),null);
  }
});

test('rejects malformed or oversize boundaries before contacting FloodPro', async t => {
  const {requests} = serve(t);
  for (const input of [null, [], [[...rings[0].slice(0,-1)]], [[[1,2],[3,4],[5,91],[1,2]]],
    [[[1,2],[3,4],[5,6],[1,3]]], Array(200).fill(rings[0])]) {
    assert.equal(await checkFlood(input),null);
  }
  assert.equal(requests.length,0);
});
