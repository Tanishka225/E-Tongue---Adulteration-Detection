// app.js — browser side of the E-Tongue Console.
// Talks to the backend over REST (/api/...) and a WebSocket (/stream).
{
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mmss = (s) => { s = Math.max(0, Math.round(s)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
const ts = () => new Date().toTimeString().slice(0, 8);
const fmt = (v, i) => (i === 6 ? v.toFixed(2) : i === 7 || i >= 9 ? String(Math.round(v)) : v.toFixed(2));

let cfg = null, ws = null, speed = 1, cur = null, live = null, liveT = null, running = false, phases = [];

// ---------- serial monitor ----------
function log(text, cls) {
  const term = $('term'), s = document.createElement('span');
  if (cls) s.className = cls;
  s.textContent = text + '\n';
  term.appendChild(s);
  while (term.childNodes.length > 400) term.removeChild(term.firstChild);
  term.scrollTop = term.scrollHeight;
}

// ---------- readings table + colour swatch ----------
function renderRows(v) {
  $('rows').innerHTML = cfg.channels.map((c, i) => {
    const unit = cfg.units[i];
    const val = v ? fmt(v[i], i) + (unit ? ' ' + unit : '') : '—';
    return `<tr><td>${c}${i >= 1 && i <= 5 ? ' electrode' : ''}</td><td class="n">${val}</td></tr>`;
  }).join('');
  $('sw').style.background = v ? `rgb(${Math.round(v[9])},${Math.round(v[10])},${Math.round(v[11])})` : 'transparent';
}

// ---------- taste radar ----------
const svg = $('radar');
function drawRadar() {
  if (!cfg) return;
  const W = svg.clientWidth, H = svg.clientHeight; if (!W) return;
  const cx = W / 2, cy = H / 2, r = Math.min(W, H) / 2 - 36, k = cfg.tastes.length;
  const pt = (i, f) => { const a = -Math.PI / 2 + i * 2 * Math.PI / k; return [cx + Math.cos(a) * r * f, cy + Math.sin(a) * r * f]; };
  let g = '';
  [0.25, 0.5, 0.75, 1].forEach((f) => { g += `<polygon points="${cfg.tastes.map((_, i) => pt(i, f).join(',')).join(' ')}" fill="none" stroke="var(--line)"/>`; });
  cfg.tastes.forEach((t, i) => {
    const [x, y] = pt(i, 1), [lx, ly] = pt(i, 1.15);
    g += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="var(--line)"/><text x="${lx}" y="${ly}" text-anchor="middle" dominant-baseline="middle" font-size="13" fill="var(--mute)">${t}</text>`;
  });
  const poly = (v, c, o, dash) => `<polygon points="${v.map((x, i) => pt(i, Math.min(1, x / 10)).join(',')).join(' ')}" fill="${c}" fill-opacity="${o}" stroke="${c}" stroke-width="2" ${dash ? 'stroke-dasharray="5 4"' : ''}/>`;
  if (cur && cfg.beverages[cur]) g += poly(cfg.beverages[cur].taste, '#1f7a7a', 0.06, true);
  if (liveT) g += poly(liveT, '#e0115f', 0.22);
  svg.innerHTML = g;
}
const radarObserver = new ResizeObserver(drawRadar);
radarObserver.observe(svg);

// ---------- timeline ----------
function buildTimeline(names) { phases = names; $('tl').innerHTML = names.map((p, i) => `<div class="ph" id="ph${i}">${p}</div>`).join(''); }
function setPhase(p) { phases.forEach((_, i) => { const e = $('ph' + i); e.classList.toggle('on', i === p); e.classList.toggle('done', i < p); }); }

// ---------- WebSocket stream ----------
function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/stream');
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'hello') log(`[${ts()}] ${m.message}`, 'h');
    if (m.type === 'run-start') {
      buildTimeline(m.phases);
      $('runnote').textContent = `Estimated run time ${Math.round(m.duration / 60)} minutes for ${m.name}.`;
      log(`[${ts()}] ---- New run: ${m.name} · est. ${Math.round(m.duration / 60)} min ----`, 'h');
    }
    if (m.type === 'phase') { setPhase(m.index); log(`[${ts()}] ${m.name} started`, 'w'); }
    if (m.type === 'progress') {
      $('bar').style.width = (m.fraction * 100).toFixed(2) + '%';
      $('el').textContent = mmss(m.elapsed); $('rm').textContent = mmss(m.remaining);
    }
    if (m.type === 'reading') {
      live = m.sensors; liveT = m.taste; const v = live;
      log(`[${ts()}] T=${fmt(v[0], 0)} SS=${fmt(v[1], 1)} Cu=${fmt(v[2], 2)} Zn=${fmt(v[3], 3)} Pt=${fmt(v[4], 4)} C=${fmt(v[5], 5)} | pH=${fmt(v[6], 6)} TDS=${Math.round(v[7])} UV=${v[8].toFixed(1)} RGB=${Math.round(v[9])},${Math.round(v[10])},${Math.round(v[11])}`);
      renderRows(live); drawRadar();
    }
    if (m.type === 'run-complete') {
      running = false; setPhase(phases.length);
      $('state').textContent = 'Complete';
      $('analyze').disabled = false; $('save').disabled = false; $('start').disabled = false; $('liq').disabled = false;
      log(`[${ts()}] Run complete · fingerprint ready`, 'w');
    }
  };
  ws.onclose = () => { log(`[${ts()}] Stream closed, reconnecting…`, 'w'); setTimeout(connect, 2000); };
}

// ---------- actions ----------
function start() {
  resetView(false);
  cur = $('liq').value; running = true;
  $('sname').textContent = cfg.beverages[cur].name; $('state').textContent = 'Running';
  $('start').disabled = true; $('liq').disabled = true;
  ws.send(JSON.stringify({ type: 'start', liquid: cur, speed }));
}

async function analyze() {
  if (!live || !cur) return;
  const res = await fetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ liquid: cur, sensors: live, taste: liveT }) });
  const r = await res.json();
  $('verdict').textContent = r.verdict;
  $('vsub').textContent = `Closest profile: ${r.closest.name} (${r.closest.similarity}% similar). TDS deviation from reference ${r.tdsDeviation}%.`;
  $('bars').innerHTML = r.scores.map((x) => `<div class="bar"><span>${esc(x.name)}</span><div class="track"><div class="fill" style="width:0" data-w="${x.similarity}"></div></div><b>${x.similarity}%</b></div>`).join('');
  requestAnimationFrame(() => document.querySelectorAll('.fill').forEach((f) => { f.style.width = f.dataset.w + '%'; }));
  $('refname').textContent = cfg.beverages[cur].name;
  $('cmp').querySelector('tbody').innerHTML = r.checks.map((c) => `<tr><td>${esc(c.parameter)}</td><td class="n">${esc(c.measured)}</td><td class="n">${esc(c.reference)}</td><td class="n ${c.ok ? 'pass' : 'fail'}">${c.ok ? 'Within range' : 'Out of range'}</td></tr>`).join('');
  log(`[${ts()}] ANALYZE → ${r.verdict}`, 'w');
}

let recordings = [];
async function loadRecordings(selectId) {
  recordings = await (await fetch('/api/recordings')).json();
  $('rec').innerHTML = recordings.map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`).join('');
  $('reccount').textContent = recordings.length + ' recordings';
  if (selectId) $('rec').value = selectId;
}

async function saveRecording() {
  if (!live || !cur) return;
  const res = await fetch('/api/recordings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ liquid: cur, sensors: live, taste: liveT }) });
  const item = await res.json();
  await loadRecordings(item.id);
  $('save').disabled = true;
  log(`[${ts()}] Saved to recorded data: ${item.label}`, 'h');
}

function viewRecording() {
  const r = recordings.find((x) => x.id === $('rec').value); if (!r) return;
  if (running) ws.send(JSON.stringify({ type: 'stop' }));
  running = false; cur = r.liquid; live = r.sensors.slice(); liveT = r.taste.slice();
  $('sname').textContent = r.label; $('state').textContent = 'Viewing recording';
  $('start').disabled = false; $('liq').disabled = false; $('analyze').disabled = false; $('save').disabled = true;
  renderRows(live); drawRadar();
  log(`[${ts()}] Loaded recording: ${r.label}`, 'h');
  analyze();
}

async function deleteRecording() {
  const id = $('rec').value; if (!id || id.startsWith('base-')) return;
  await fetch('/api/recordings/' + encodeURIComponent(id), { method: 'DELETE' });
  loadRecordings();
}

function resetView(full) {
  if (full !== false && running) ws.send(JSON.stringify({ type: 'stop' }));
  running = false; live = null; liveT = null;
  if (full !== false) { cur = null; $('term').textContent = ''; log(`[${ts()}] ESP32 ready · E-Tongue firmware · 4 ADC modules online`, 'h'); }
  setPhase(-1); $('bar').style.width = '0'; $('el').textContent = '00:00'; $('rm').textContent = '--:--'; $('state').textContent = 'Idle';
  $('start').disabled = false; $('liq').disabled = false; $('analyze').disabled = true; $('save').disabled = true; $('sname').textContent = '—';
  $('verdict').textContent = 'Awaiting analysis'; $('vsub').textContent = 'Complete a run, then press Analyze.';
  $('bars').innerHTML = ''; $('cmp').querySelector('tbody').innerHTML = ''; $('refname').textContent = '—';
  $('runnote').textContent = 'Immerse the electrode array, then start. A full run takes 25–40 minutes.';
  renderRows(null); drawRadar();
}

// ---------- start-up ----------
async function init() {
  cfg = await (await fetch('/api/config')).json();
  const status = await (await fetch('/api/status')).json();
  $('health').innerHTML = status.sensors.map((s) => `<div class="hs"><span>${esc(s.name)}</span><b>● ${esc(s.state)}</b></div>`).join('');
  $('liq').innerHTML = Object.entries(cfg.beverages).map(([k, b]) => `<option value="${k}">${esc(b.name)}</option>`).join('');
  $('reftab').innerHTML = Object.values(cfg.beverages).map((b) => { const r = b.ref; return `<tr><td>${esc(b.name)}</td><td class="n">${r.pH}</td><td class="n">${r.Brix}</td><td class="n">${r.TDS}</td><td class="n">${r.caffeine}</td><td class="n">${r.CO2}</td><td class="n">${r.acid}</td><td class="n">${cfg.limits.caffeine_mgL}</td></tr>`; }).join('');
  buildTimeline(['Stabilisation', 'Electrode conditioning', 'Signal acquisition', 'Feature extraction']);
  await loadRecordings();
  resetView(true);
  connect();

  $('start').addEventListener('click', start);
  $('reload').addEventListener('click', () => resetView(true));
  $('analyze').addEventListener('click', analyze);
  $('save').addEventListener('click', saveRecording);
  $('load').addEventListener('click', viewRecording);
  $('del').addEventListener('click', deleteRecording);
  // Hidden speed shortcut: Option/Alt + Shift + 1 / 2 / 3 / 4  →  1× / 10× / 60× / 300×
  const SPEEDS = { Digit1: 1, Digit2: 10, Digit3: 60, Digit4: 300 };
  document.addEventListener('keydown', (e) => {
    if (!(e.altKey && e.shiftKey) || !(e.code in SPEEDS)) return;
    e.preventDefault();
    speed = SPEEDS[e.code];
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'speed', speed }));
  });
}
init();
}
