const $ = id => document.getElementById(id);
const SAVE_KEY = 'walk.current';

let walk = null;      // the walk in progress
let viewing = null;   // a saved walk being shown on the map
let watchId = null;
let wakeLock = null;
let lastSave = 0;

// ---------- saved walks (IndexedDB, stays on this phone) ----------
const db = new Promise((ok, fail) => {
  const req = indexedDB.open('walks', 2);
  req.onupgradeneeded = () => {
    const d = req.result;
    if (!d.objectStoreNames.contains('walks')) d.createObjectStore('walks', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('pings')) d.createObjectStore('pings', { keyPath: 't' });
  };
  req.onsuccess = () => ok(req.result);
  req.onerror = () => fail(req.error);
});
async function store(mode, op, name = 'walks') {
  const tx = (await db).transaction(name, mode);
  const req = op(tx.objectStore(name));
  return new Promise((ok, fail) => {
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => fail(tx.error);
  });
}

function saveCurrent(force) {
  if (!walk || (!force && Date.now() - lastSave < 5000)) return;
  lastSave = Date.now();
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ walk, at: lastSave }));
  } catch (e) {
    say('Could not auto-save this walk.');
  }
}

// ---------- map (optional: everything else works without it) ----------
let map = null, route = null, here = null;
if (window.L) {
  map = L.map('map', { zoomControl: false }).setView([39.5, -98.35], 3); // until the first GPS fix
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map);
  route = L.polyline([], { color: '#0a6cff', weight: 5 }).addTo(map);
}

function drawRoute(points, fit) {
  if (!map) return;
  const lines = Track.segments(points).map(s => s.map(p => [p.lat, p.lon]));
  route.setLatLngs(lines);
  if (fit && points.length) map.fitBounds(route.getBounds().pad(0.2), { maxZoom: 17 });
}

function showHere(fix) {
  if (!map) return;
  const at = [fix.lat, fix.lon];
  if (!here) {
    here = L.circleMarker(at, { radius: 8, color: '#fff', weight: 3, fillColor: '#0a6cff', fillOpacity: 1 }).addTo(map);
    map.setView(at, 17);
  } else {
    here.setLatLng(at);
    if (!viewing) map.panTo(at);
  }
}

// ---------- screen and GPS ----------
const say = text => { $('status').textContent = text; };

// the screen stays on while the app is showing and either a walk is recording
// or the 5-minute position log is on (iOS stops web apps once the screen locks)
const wantAwake = () => document.visibilityState === 'visible' &&
  ((walk && walk.state === 'recording') || pingOn);
async function keepAwake() {
  if (!wantAwake() || (wakeLock && !wakeLock.released)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) {
    $('awake').hidden = false; // ask the user to turn Auto-Lock off
  }
}
function letSleep() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

function startGps() {
  if (watchId !== null) return;
  if (!navigator.geolocation) { say('This browser has no GPS access.'); return; }
  say('Waiting for GPS…');
  watchId = navigator.geolocation.watchPosition(onFix, onGpsError,
    { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
function stopGps() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}

function onFix(pos) {
  const fix = {
    lat: +pos.coords.latitude.toFixed(6), lon: +pos.coords.longitude.toFixed(6),
    acc: pos.coords.accuracy, t: pos.timestamp,
  };
  const feet = Math.round(fix.acc * 3.28084);
  const result = walk ? Track.addFix(walk, fix) : 'idle';
  say(result === 'weak' ? `Weak GPS (±${feet} ft)` : `GPS ±${feet} ft`);
  if (result !== 'weak') showHere(fix);
  if (result === 'added') {
    if (!viewing) drawRoute(walk.points);
    saveCurrent();
  }
  render();
}

function onGpsError(err) {
  if (err.code === 1) {
    say('Location is blocked. Allow it in Settings > Privacy & Security > Location Services.');
    stopGps();
    if (walk) { Track.pause(walk, Date.now()); saveCurrent(true); }
    letSleep(); keepAwake();
    render();
  } else {
    say('Searching for GPS…');
  }
}

// ---------- screen drawing ----------
function render() {
  const shown = viewing || walk;
  const ms = !shown ? 0 : viewing ? viewing.ms : Track.elapsed(walk, Date.now());
  const dist = shown ? shown.distance : 0;
  $('miles').textContent = $('lockMiles').textContent = Track.miles(dist);
  $('time').textContent = $('lockTime').textContent = Track.clock(ms);
  $('pace').textContent = Track.pace(dist, ms);

  const state = viewing ? 'viewing' : walk ? walk.state : 'idle';
  $('start').hidden = state !== 'idle';
  $('pause').hidden = state !== 'recording';
  $('lock').hidden = state !== 'recording';
  $('resume').hidden = state !== 'paused';
  $('finish').hidden = state !== 'paused';
  $('close').hidden = state !== 'viewing';
  $('export').hidden = state !== 'viewing';
  $('historyBtn').hidden = state === 'recording';
}

// ---------- buttons ----------
$('start').onclick = () => {
  walk = Track.newWalk(Date.now());
  drawRoute([]);
  startGps();
  keepAwake();
  saveCurrent(true);
  render();
};
$('pause').onclick = () => {
  Track.pause(walk, Date.now());
  stopGps(); letSleep(); keepAwake(); saveCurrent(true); say('Paused'); render();
};
$('resume').onclick = () => {
  Track.resume(walk, Date.now());
  startGps(); keepAwake(); saveCurrent(true); render();
};
$('finish').onclick = async () => {
  if (walk.points.length < 2) {
    say('No distance recorded, so nothing was saved.');
  } else {
    const done = { id: walk.id, started: walk.started, ms: walk.banked,
      distance: walk.distance, points: walk.points };
    try {
      await store('readwrite', s => s.put(done));
    } catch (e) {
      say('Could not save. The walk is still here; try Finish again.');
      return;
    }
    say('Walk saved');
    viewing = done;
    drawRoute(done.points, true);
  }
  walk = null;
  localStorage.removeItem(SAVE_KEY);
  letSleep(); keepAwake();
  render();
};
$('close').onclick = () => {
  viewing = null;
  drawRoute(walk ? walk.points : []);
  say('Ready');
  render();
};
$('export').onclick = () => shareText(
  `walk-${new Date(viewing.started).toISOString().slice(0, 10)}.gpx`, Track.gpx(viewing), 'application/gpx+xml');
async function shareText(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file] }).catch(() => {});
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

async function showHistory() {
  const walks = (await store('readonly', s => s.getAll())).reverse();
  const total = walks.reduce((sum, w) => sum + w.distance, 0);
  $('total').textContent = walks.length
    ? `${walks.length} walk${walks.length > 1 ? 's' : ''}, ${Track.miles(total)} miles`
    : 'No walks saved yet.';
  $('list').replaceChildren(...walks.map(w => {
    const li = document.createElement('li');
    const open = document.createElement('button');
    const when = new Date(w.started).toLocaleString([],
      { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    open.className = 'item';
    open.textContent = `${when}\n${Track.miles(w.distance)} mi · ${Track.clock(w.ms)} · ${Track.pace(w.distance, w.ms)} /mi`;
    open.onclick = () => {
      viewing = w;
      $('history').hidden = true;
      drawRoute(w.points, true);
      say(when);
      render();
    };
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = 'Delete';
    del.onclick = async () => {
      if (!confirm(`Delete the walk from ${when}?`)) return;
      await store('readwrite', s => s.delete(w.id));
      if (viewing && viewing.id === w.id) { viewing = null; drawRoute(walk ? walk.points : []); render(); }
      showHistory();
    };
    li.append(open, del);
    return li;
  }));
  $('history').hidden = false;
}
$('historyBtn').onclick = showHistory;
$('historyClose').onclick = () => { $('history').hidden = true; };

// pocket lock: a dark screen that ignores touches until the button is held
$('lock').onclick = () => { $('pocket').hidden = false; };
let holdTimer = null;
const release = () => { clearTimeout(holdTimer); $('unlock').classList.remove('holding'); };
$('unlock').addEventListener('pointerdown', () => {
  $('unlock').classList.add('holding');
  holdTimer = setTimeout(() => { $('pocket').hidden = true; release(); }, 1200);
});
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) $('unlock').addEventListener(type, release);

// ---------- 5-minute position log: runs in every mode (idle, walking, paused, viewing, pocket lock) ----------
let pingOn = localStorage.getItem('walk.pinglog') !== 'off';
let lastPing = +localStorage.getItem('walk.lastping') || 0;
let pinging = false;
let pingStarted = 0;
let retryAt = 0;

const hhmm = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const currentMode = () => (viewing ? 'viewing' : walk ? walk.state : 'idle');

function pingTick() {
  const now = Date.now();
  if (!pingOn || document.visibilityState !== 'visible' || !navigator.geolocation) return;
  if (pinging && now - pingStarted < 60000) return; // a stuck request is given up after a minute
  if (!Track.pingDue(lastPing, now) || now < retryAt) return;
  pinging = true;
  pingStarted = now;
  const started = now;
  navigator.geolocation.getCurrentPosition(async pos => {
    const p = {
      t: Date.now(), lat: +pos.coords.latitude.toFixed(6), lon: +pos.coords.longitude.toFixed(6),
      acc: pos.coords.accuracy, mode: currentMode(), locked: !$('pocket').hidden,
    };
    try {
      await store('readwrite', s => s.put(p), 'pings');
      lastPing = started; // cadence runs from when the request began, so it does not drift
      localStorage.setItem('walk.lastping', String(lastPing));
    } catch (e) {
      retryAt = Date.now() + 30000;
    }
    pinging = false;
    updateLogBar();
  }, err => {
    pinging = false;
    retryAt = Date.now() + (err.code === 1 ? 60000 : 30000);
    if (err.code === 1) say('Position log: location is blocked. Allow it in Settings > Privacy & Security > Location Services.');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}

async function updateLogBar() {
  let n = 0;
  try { n = await store('readonly', s => s.count(), 'pings'); } catch (e) {}
  $('logText').textContent = pingOn
    ? `Position log: every 5 min · ${lastPing ? 'last ' + hhmm(lastPing) : 'waiting for first fix'} · ${n} saved`
    : `Position log is off · ${n} saved`;
}

async function showLog() {
  const pings = (await store('readonly', s => s.getAll(), 'pings')).sort((x, y) => x.t - y.t);
  $('logInfo').textContent = `${pings.length} point${pings.length === 1 ? '' : 's'} saved on this phone. ` +
    (pingOn ? 'Logging every 5 minutes while the app is open on screen.' : 'Logging is off.');
  $('logToggle').textContent = pingOn ? 'Turn off' : 'Turn on';
  $('loglist').replaceChildren(...pings.slice(-100).reverse().map(p => {
    const li = document.createElement('li');
    const when = new Date(p.t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    li.textContent = `${when}  ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}\n±${Math.round(p.acc * 3.28084)} ft · ${p.mode}${p.locked ? ' · pocket lock' : ''}`;
    return li;
  }));
  $('logsheet').hidden = false;
}
$('logBtn').onclick = showLog;
$('logClose').onclick = () => { $('logsheet').hidden = true; };
$('logToggle').onclick = () => {
  pingOn = !pingOn;
  localStorage.setItem('walk.pinglog', pingOn ? 'on' : 'off');
  if (pingOn) { keepAwake(); pingTick(); } else { letSleep(); keepAwake(); }
  updateLogBar(); showLog();
};
const allPings = async () => (await store('readonly', s => s.getAll(), 'pings')).sort((x, y) => x.t - y.t);
$('logCsv').onclick = async () => shareText(`position-log-${new Date().toISOString().slice(0, 10)}.csv`,
  Track.pingsCsv(await allPings()), 'text/csv');
$('logGpx').onclick = async () => shareText(`position-log-${new Date().toISOString().slice(0, 10)}.gpx`,
  Track.pingsGpx(await allPings()), 'application/gpx+xml');
$('logClear').onclick = async () => {
  if (!confirm('Delete every saved position point?')) return;
  await store('readwrite', s => s.clear(), 'pings');
  updateLogBar(); showLog();
};
setInterval(pingTick, 1000);

// ---------- app lifecycle ----------
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { saveCurrent(true); return; }
  if (walk && walk.state === 'recording') {
    stopGps(); startGps(); // iOS drops both while the app is hidden
  }
  keepAwake();
  pingTick();
});
document.addEventListener('pointerdown', () => keepAwake());
window.addEventListener('pagehide', () => saveCurrent(true));
setInterval(() => { if (walk && walk.state === 'recording') { render(); saveCurrent(); } }, 1000);

// bring back a walk that was interrupted (app closed or phone restarted)
try {
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
  if (saved) {
    walk = saved.walk;
    Track.pause(walk, saved.at);
    drawRoute(walk.points, true);
    say('Unfinished walk restored. Tap Resume or Finish.');
  }
} catch (e) {
  localStorage.removeItem(SAVE_KEY);
}
render();
updateLogBar();
keepAwake();
pingTick();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
