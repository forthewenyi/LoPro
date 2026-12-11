import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarFor, defaultYear } from '../reminders.js';
import { buildProtestTimeline } from '../protest-timeline.js';

const options = {year:2027, asOf:'2026-12-10', evidence:'PRIVATE'};
test('prepares for next year after fall and exports anonymous all-day reminders', () => {
  assert.equal(defaultYear(new Date('2026-12-11')),2027);
  assert.equal(defaultYear(new Date('2027-01-01')),2027);
  const calendar = calendarFor(options);
  assert.doesNotMatch(calendar,/PRIVATE/);
  assert.match(calendar,/DTSTART;VALUE=DATE:20270517\r\nDTEND;VALUE=DATE:20270518/);
  assert.match(calendar,/DTSTART;VALUE=DATE:20270503/);
  assert.equal(calendar.match(/BEGIN:VALARM/g).length,5);
  assert.ok(calendar.split('\r\n').every(line=>line.length <= 75));
});

test('updates reminders on late delivery and warns on conflicting dates', () => {
  const notice = {...options,mailedDate:'2027-05-01'};
  assert.match(calendarFor(notice),/DTSTART;VALUE=DATE:20270601/);
  assert.equal(calendarFor({...notice,asOf:'2027-06-02'}),'');
  const wrong = {...notice,deadline:'2027-06-30'};
  assert.equal(buildProtestTimeline(wrong).filing.conflict,true);
  assert.match(calendarFor(wrong),/DTSTART;VALUE=DATE:20270601/);
  assert.doesNotMatch(calendarFor(wrong),/20270630/);
});
