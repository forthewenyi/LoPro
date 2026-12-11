import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyPeers, loadLotPeers } from '../lot-peers.js';

const row = {id:'1001',landValue:120000,peerCount:3,lowerCount:1,equalCount:1,lowerTierValue:100000,lowerTierCount:1};
const rows = [[1002,130000,412000],[1003,120000,405000],[1004,100000,400000]];

test('displays lower, equal and higher peers and excludes partial cohorts', async t => {
  t.mock.method(globalThis,'fetch',async () => Response.json({features:[]}));
  const result = await loadLotPeers(row,rows);
  assert.deepEqual(result.map(r=>r.id),['1004','1003','1002']);
  for (const bad of [rows.slice(1), [rows[0],rows[1],rows[1]], [[1001,130000,412000],...rows.slice(1)],
    [rows[0],rows[1],[1004,99000,400000]], [[1002,130000,-1],...rows.slice(1)]]) {
    assert.deepEqual(verifyPeers(row,bad),[]);
  }
});
