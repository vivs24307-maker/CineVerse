import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidDate, parseLocal, toLocalDate, toLocalDateTime } from '../src/lib/time.js';

test('venue timestamps use IST across the UTC date boundary', () => {
  const instant = new Date('2027-01-01T19:00:00Z');
  assert.equal(toLocalDate(instant), '2027-01-02');
  assert.equal(toLocalDateTime(instant), '2027-01-02T00:30');
  assert.equal(parseLocal('2027-01-02T00:30').toISOString(), instant.toISOString());
  assert.equal(parseLocal('2027-01-02').toISOString(), '2027-01-01T18:30:00.000Z');
});

test('invalid calendar dates and times are rejected', () => {
  assert.equal(isValidDate('2027-02-29'), false);
  assert.equal(isValidDate('2028-02-29'), true);
  assert.ok(Number.isNaN(parseLocal('2027-01-02T24:00').getTime()));
});
