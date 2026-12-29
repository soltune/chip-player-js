// Fork: the dashboard reports in Japan time (upstream: US Pacific).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../server/database.js');
const { TIMEZONE, formatDatePt, formatHourPt, getPacificDayBounds } = require('../server/dashboard-stats.js');

test('dashboard days run from midnight to midnight in Japan', () => {
  assert.equal(TIMEZONE, 'Asia/Tokyo');
  const { startSec, endSec } = getPacificDayBounds('2026-12-29');
  assert.equal(startSec, Date.parse('2026-12-29T00:00:00+09:00') / 1000);
  assert.equal(endSec, Date.parse('2026-12-30T00:00:00+09:00') / 1000);
  assert.equal(formatDatePt(startSec), '2026-12-29');
  assert.equal(formatDatePt(startSec - 1), '2026-12-28');
  assert.equal(formatHourPt(startSec + 13 * 3600), '2026-12-29 13:00');
});

test('SQLite buckets use the same timezone as the JS buckets', () => {
  const { startSec } = getPacificDayBounds('2026-12-29');
  const row = db.prepare("SELECT strftime('%Y-%m-%d %H:00', ?, 'unixepoch', 'localtime') AS bucket").get(startSec);
  assert.equal(row.bucket, '2026-12-29 00:00');
});
