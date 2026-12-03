// run with: node --test test/
const test = require('node:test');
const assert = require('node:assert');
const T = require('../track.js');

// 0.0001 degree of latitude is about 11.1 metres
const fix = (n, secs, acc = 5) => ({ lat: 29 + n * 0.0001, lon: -81, acc, t: secs * 1000 });

test('counts a steady walk', () => {
  const w = T.newWalk(0);
  for (let i = 0; i <= 100; i++) T.addFix(w, fix(i, i * 8));
  assert.ok(Math.abs(w.distance - 1112) < 3, String(w.distance));
});

test('ignores weak fixes, jitter and jumps', () => {
  const w = T.newWalk(0);
  T.addFix(w, fix(0, 0));
  assert.equal(T.addFix(w, fix(1, 8, 80)), 'weak');
  assert.equal(T.addFix(w, fix(0.2, 9)), 'still');
  assert.equal(T.addFix(w, fix(50, 10)), 'jump');
  assert.equal(w.distance, 0);
});

test('paused ground and time are not counted', () => {
  const w = T.newWalk(0);
  T.addFix(w, fix(0, 0));
  T.addFix(w, fix(1, 10));
  T.pause(w, 10000);
  assert.equal(T.addFix(w, fix(10, 100)), 'paused');
  T.resume(w, 600000);
  T.addFix(w, fix(20, 601));
  T.addFix(w, fix(21, 611));
  assert.ok(Math.abs(w.distance - 22.2) < 0.5, String(w.distance));
  assert.equal(T.elapsed(w, 611000), 21000);
  assert.equal(T.segments(w.points).length, 2);
});

test('formats time, miles, pace and GPX', () => {
  assert.equal(T.clock(3723000), '1:02:03');
  assert.equal(T.miles(1609.344), '1.00');
  assert.equal(T.pace(1609.344, 20 * 60000), '20:00');
  assert.equal(T.pace(10, 60000), '--:--');
  const w = T.newWalk(0);
  T.addFix(w, fix(0, 0));
  assert.match(T.gpx(w), /<trkpt lat="29" lon="-81"><time>1970-01-01T00:00:00.000Z<\/time>/);
});

test('position log is due every five minutes', () => {
  assert.ok(T.pingDue(0, 1000));                       // nothing logged yet
  assert.ok(!T.pingDue(1000, 1000 + 299999));
  assert.ok(T.pingDue(1000, 1000 + 300000));
  assert.equal(T.PING_MS, 300000);
});

test('position log exports to CSV and GPX', () => {
  const pings = [
    { t: Date.UTC(2026, 11, 2, 15, 0), lat: 29.1, lon: -81.2, acc: 9.6, mode: 'idle', locked: false },
    { t: Date.UTC(2026, 11, 2, 15, 5), lat: 29.2, lon: -81.3, acc: 4, mode: 'recording', locked: true },
  ];
  const csv = T.pingsCsv(pings).trim().split('\n');
  assert.equal(csv[0], 'time_utc,lat,lon,accuracy_m,mode,pocket_lock');
  assert.equal(csv[1], '2026-12-02T15:00:00.000Z,29.1,-81.2,10,idle,no');
  assert.equal(csv[2], '2026-12-02T15:05:00.000Z,29.2,-81.3,4,recording,yes');
  const gpx = T.pingsGpx(pings);
  assert.equal((gpx.match(/<wpt /g) || []).length, 2);
  assert.ok(gpx.includes('recording, pocket lock'));
});
