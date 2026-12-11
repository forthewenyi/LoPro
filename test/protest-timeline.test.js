import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProtestTimeline } from '../protest-timeline.js';

function step(title, inputs = {}) {
  const { steps } = buildProtestTimeline({ year: 2027, asOf: '2026-12-10', ...inputs });
  const row = steps.find(item => title.test(item.title));
  assert.ok(row, `Missing timeline step ${title}`);
  return row;
}

const filing = /^File a notice/;

test('uses a planning date until a notice supplies the operative dates', () => {
  const planned = step(filing);
  assert.equal(planned.when, 'May 17, 2027'); // May 15 is a Saturday.
  assert.match(planned.status, /planning/i);
  assert.equal(step(filing, { year: 2026 }).when, 'May 15, 2026');
  assert.equal(step(filing, { mailedDate: '2027-02-30' }).when, planned.when);
});

test('uses the later mailing-based date and moves weekend or holiday deadlines forward', () => {
  assert.equal(step(filing, { mailedDate: '2027-04-01' }).when, 'May 17, 2027');
  assert.equal(step(filing, { mailedDate: '2027-05-04' }).when, 'June 3, 2027');
  // The 30th day is Sunday, May 30, followed by Memorial Day on Monday.
  assert.equal(step(filing, { mailedDate: '2027-04-30' }).when, 'June 1, 2027');
});

test('retains an earlier printed deadline and flags the conflict with the ordinary date', () => {
  const printed = step(filing, { mailedDate: '2027-04-01', deadline: '2027-05-07' });
  assert.equal(printed.when, 'May 7, 2027');
  assert.match(printed.status, /notice/i);
  assert.match(printed.detail, /differ|conflict|earlier/i);
});

test('does not present dates from a previous review year as this year’s notice or deadline', () => {
  const oldNotice = { mailedDate: '2026-05-04', deadline: '2026-06-03' };
  assert.doesNotMatch(step(/^Read the appraisal notice/, oldNotice).when, /2026/);
  assert.doesNotMatch(step(filing, oldNotice).when, /2026/);
});

test('keeps a hearing conditional until a date is entered and counts back 14 calendar days', () => {
  const evidence = /^Request and review/;
  const hearing = /^Attend the scheduled hearing/;
  assert.doesNotMatch(step(hearing).when, /\d{4}/);
  const known = { hearingDate: '2027-07-09', asOf: '2027-06-15' };
  assert.equal(step(evidence, known).when, 'June 25, 2027');
  assert.equal(step(hearing, known).when, 'July 9, 2027');
  assert.match(step(filing, known).detail, /passed/i);
});
