import test from 'node:test';
import assert from 'node:assert/strict';
import { dateKeyInTimeZone, lateMinutes, observedUsFederalHolidays } from '../src/attendance-time.js';

test('attendance date keys use New York time across UTC boundaries', () => {
  assert.equal(dateKeyInTimeZone(new Date('2027-01-02T02:00:00Z')), '2027-01-01');
});

test('late login is measured from the 9 AM shift and applies grace minutes', () => {
  assert.equal(lateMinutes(new Date('2027-01-02T16:00:00Z'), '09:00', 0), 120);
  assert.equal(lateMinutes(new Date('2027-01-02T14:00:00Z'), '09:00', 15), 0);
});

test('US federal calendar includes observed holidays', () => {
  const holidays = observedUsFederalHolidays(2027);
  assert.equal(holidays['2027-01-01'], "New Year's Day");
  assert.equal(holidays['2027-07-05'], 'Independence Day');
  assert.equal(holidays['2027-12-24'], 'Christmas Day');
});
