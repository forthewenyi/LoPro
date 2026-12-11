import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAddressInput } from '../address-input.js';

test('accepts a pasted Texas mailing address and ZIP+4', () => {
  const expected = { address: '101 N Example St #4', zip: '78701', conflict: false };
  for (const input of [
    '101 N Example St #4, Austin, TX 78701-1234, USA',
    '101 N Example St #4 Austin Texas 78701',
    '101 N Example St #4, Austin TX, 78701, United States',
    '101 N Example St #4\nAustin, TX 78701',
    '101 N Example St #4 78701',
  ]) assert.deepEqual(parseAddressInput(input, ''), expected, input);
  assert.deepEqual(parseAddressInput('101 N Example St #4, Austin', '78701'), expected);
});

test('retains street directions, unit numbers, and full street names', () => {
  for (const street of ['101 Pine St S', '101 Avenue G', '101 Via Austin', '101 N Austin',
    '101 Republic of Texas', '101 N Example St Apt 78701', '101 N Example St # 78701']) {
    assert.equal(parseAddressInput(street, '78702').address, street);
    assert.equal(parseAddressInput(street, '78702').conflict, false);
  }
  assert.equal(parseAddressInput('101 Test St, Bldg 2, Unit 4, Round Rock, TX 78664', '').address,
    '101 Test St, Bldg 2, Unit 4');
  assert.equal(parseAddressInput('101 Republic of Texas 78701', '').address, '101 Republic of Texas');
  assert.equal(parseAddressInput('101 N Austin, TX 78701', '').address, '101 N Austin');
  assert.equal(parseAddressInput('101 Briar St, Unit Austin, TX 78701', '').address, '101 Briar St, Unit Austin');
});

test('flags two different ZIPs and accepts matching ZIP+4 prefixes', () => {
  const input = '101 Example St, Del Valle, TX 78617-1234';
  assert.deepEqual(parseAddressInput(input, '78701'), {address:'101 Example St', zip:'78701', conflict:true});
  assert.deepEqual(parseAddressInput(input, '78617'), {address:'101 Example St', zip:'78617', conflict:false});
  assert.deepEqual(parseAddressInput('101 Example St', '78617-5123'),
    {address:'101 Example St', zip:'78617', conflict:false});
  assert.deepEqual(parseAddressInput('101 Example St', ''), {address:'101 Example St', zip:'', conflict:false});
});
