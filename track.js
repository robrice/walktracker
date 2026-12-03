// Walk-tracking logic, kept free of browser calls so it can be tested with node.
const Track = (() => {
  const MILE = 1609.344;
  const MAX_ACCURACY = 30; // metres; weaker GPS fixes are ignored
  const MIN_STEP = 5;      // metres; smaller moves are treated as GPS jitter
  const MAX_SPEED = 6;     // metres/second; faster than this is not walking

  function metres(a, b) {
    const rad = Math.PI / 180;
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) *
      Math.sin((b.lon - a.lon) * rad / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  }

  const newWalk = now => ({
    id: now, started: now, points: [], distance: 0,
    state: 'recording', since: now, banked: 0, breakNext: false,
  });

  const elapsed = (w, now) =>
    w.banked + (w.state === 'recording' ? Math.max(0, now - w.since) : 0);

  function pause(w, now) {
    if (w.state !== 'recording') return;
    w.banked = elapsed(w, now);
    w.state = 'paused';
  }

  function resume(w, now) {
    if (w.state !== 'paused') return;
    w.state = 'recording';
    w.since = now;
    w.breakNext = true; // do not count ground covered while paused
  }

  // fix = {lat, lon, acc, t}. Returns what was done with it.
  function addFix(w, fix) {
    if (w.state !== 'recording') return 'paused';
    if (!(fix.acc <= MAX_ACCURACY)) return 'weak';
    const last = w.points[w.points.length - 1];
    if (!last || w.breakNext) {
      w.points.push({ lat: fix.lat, lon: fix.lon, t: fix.t, brk: !!last });
      w.breakNext = false;
      return 'added';
    }
    const d = metres(last, fix);
    const dt = (fix.t - last.t) / 1000;
    if (dt <= 0) return 'old';
    if (d < Math.max(MIN_STEP, fix.acc / 2)) return 'still';
    if (d / dt > MAX_SPEED) return 'jump';
    w.distance += d;
    w.points.push({ lat: fix.lat, lon: fix.lon, t: fix.t, brk: false });
    return 'added';
  }

  function clock(ms) {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    const two = n => String(n).padStart(2, '0');
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
  }

  const miles = m => (m / MILE).toFixed(2);

  // minutes per mile; blank until there is enough distance to mean something
  const pace = (m, ms) => (m < 50 ? '--:--' : clock(ms / (m / MILE)));

  // split the route wherever recording was paused
  function segments(points) {
    const out = [];
    for (const p of points) {
      if (!out.length || p.brk) out.push([]);
      out[out.length - 1].push(p);
    }
    return out;
  }

  function gpx(w) {
    const segs = segments(w.points).map(s => '<trkseg>' + s.map(p =>
      `<trkpt lat="${p.lat}" lon="${p.lon}"><time>${new Date(p.t).toISOString()}</time></trkpt>`
    ).join('') + '</trkseg>').join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="Walk Tracker" xmlns="http://www.topografix.com/GPX/1/1">\n' +
      `<trk><name>Walk ${new Date(w.started).toISOString()}</name>\n${segs}\n</trk></gpx>\n`;
  }

  // ---------- 5-minute position log (independent of walks) ----------
  const PING_MS = 5 * 60 * 1000;
  const pingDue = (lastT, now, every = PING_MS) => !lastT || now - lastT >= every;

  const csvCell = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);

  // pings = [{t, lat, lon, acc, mode, locked}], oldest first
  function pingsCsv(pings) {
    const rows = pings.map(p => [new Date(p.t).toISOString(), p.lat, p.lon,
      Math.round(p.acc), p.mode, p.locked ? 'yes' : 'no'].map(csvCell).join(','));
    return ['time_utc,lat,lon,accuracy_m,mode,pocket_lock', ...rows].join('\n') + '\n';
  }

  function pingsGpx(pings) {
    const pts = pings.map(p =>
      `<wpt lat="${p.lat}" lon="${p.lon}"><time>${new Date(p.t).toISOString()}</time>` +
      `<desc>${p.mode}${p.locked ? ', pocket lock' : ''}, accuracy ${Math.round(p.acc)} m</desc></wpt>`).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="Walk Tracker" xmlns="http://www.topografix.com/GPX/1/1">\n' +
      pts + '\n</gpx>\n';
  }

  return { metres, newWalk, elapsed, pause, resume, addFix, clock, miles, pace, segments, gpx,
    PING_MS, pingDue, pingsCsv, pingsGpx };
})();

if (typeof module !== 'undefined') module.exports = Track;
