// server.js — Express REST API + WebSocket stream for the E-Tongue Console prototype.
// Start it with:  npm start   then open  http://localhost:3000

const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { Run } = require('./simulator');

const PORT = process.env.PORT || 3000;
const DATA = path.join(__dirname, 'data');
const REC_FILE = path.join(DATA, 'recordings.json');
const cfg = JSON.parse(fs.readFileSync(path.join(DATA, 'beverages.json'), 'utf8'));

const readRecordings = () => { try { return JSON.parse(fs.readFileSync(REC_FILE, 'utf8')); } catch { return []; } };
const writeRecordings = (list) => fs.writeFileSync(REC_FILE, JSON.stringify(list, null, 2));

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ---- REST API ----
app.get('/api/config', (req, res) => res.json(cfg));

app.get('/api/status', (req, res) => res.json({
  links: { esp32: 'online', ads1115: 'online', wifi: 'online', websocket: 'online' },
  sensors: ['SS electrode', 'Cu electrode', 'Zn electrode', 'Pt electrode', 'C electrode', 'Ag reference',
    'pH probe', 'TDS probe', 'UV sensor', 'RGB sensor', 'Temp (DS18B20)', 'Power 3.3/5 V'].map((n) => ({ name: n, state: 'OK' })),
}));

app.get('/api/recordings', (req, res) => {
  const baseline = Object.entries(cfg.beverages).map(([k, b]) => ({ id: 'base-' + k, liquid: k, label: b.name + ' · baseline', sensors: b.sensors, taste: b.taste }));
  // Saved runs are named by number only (no date or time): "Cola (regular) · recording 2"
  const count = {};
  const saved = readRecordings().map((r) => {
    count[r.liquid] = (count[r.liquid] || 0) + 1;
    return { ...r, label: `${cfg.beverages[r.liquid].name} · recording ${count[r.liquid]}` };
  });
  res.json([...baseline, ...saved]);
});

app.post('/api/recordings', (req, res) => {
  const { liquid, sensors, taste } = req.body || {};
  if (!cfg.beverages[liquid] || !Array.isArray(sensors) || !Array.isArray(taste)) return res.status(400).json({ error: 'Invalid recording' });
  const d = new Date();
  const list = readRecordings();
  const n = list.filter((r) => r.liquid === liquid).length + 1;
  const item = { id: 'rec-' + d.getTime(), liquid, label: `${cfg.beverages[liquid].name} · recording ${n}`, sensors, taste };
  list.push(item); writeRecordings(list);
  res.status(201).json(item);
});

app.delete('/api/recordings/:id', (req, res) => {
  writeRecordings(readRecordings().filter((r) => r.id !== req.params.id));
  res.status(204).end();
});

app.post('/api/analyze', (req, res) => {
  const { liquid, sensors, taste } = req.body || {};
  const bev = cfg.beverages[liquid];
  if (!bev || !Array.isArray(sensors) || !Array.isArray(taste)) return res.status(400).json({ error: 'Invalid sample' });
  const similarity = (a, b) => Math.max(0, 100 - Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length) * 22);
  const scores = Object.entries(cfg.beverages).map(([k, b]) => ({ liquid: k, name: b.name, similarity: +similarity(taste, b.taste).toFixed(1) }))
    .sort((a, b) => b.similarity - a.similarity);
  const pH = sensors[6], tds = sensors[7];
  const tdsDev = Math.abs(tds - bev.ref.TDS) / (bev.ref.TDS || 1) * 100;
  const genuine = scores[0].liquid === liquid && tdsDev < 12;
  const verdict = genuine ? (liquid === 'water' ? 'Clean water baseline' : 'Genuine · ' + bev.name) : 'Possible adulteration';
  const checks = [
    { parameter: 'pH', measured: +pH.toFixed(2), reference: bev.ref.pH, ok: Math.abs(pH - bev.ref.pH) <= 0.2 },
    { parameter: 'TDS (ppm)', measured: Math.round(tds), reference: bev.ref.TDS, ok: tdsDev < 12 },
    { parameter: 'Colour R', measured: Math.round(sensors[9]), reference: Math.round(bev.sensors[9]), ok: Math.abs(sensors[9] - bev.sensors[9]) < 10 },
    { parameter: `Caffeine (FSSAI ≤${cfg.limits.caffeine_mgL} mg/L)`, measured: '—', reference: bev.ref.caffeine, ok: bev.ref.caffeine <= cfg.limits.caffeine_mgL },
    { parameter: `Saccharin (FSSAI ≤${cfg.limits.saccharin_mgL} mg/L)`, measured: '—', reference: '—', ok: true },
  ];
  res.json({ verdict, genuine, closest: scores[0], tdsDeviation: +tdsDev.toFixed(1), scores, checks });
});

// ---- WebSocket: one simulated run per browser connection ----
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/stream' });

wss.on('connection', (ws) => {
  let run = null;
  const send = (msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); };
  send({ type: 'hello', message: 'ESP32 ready · E-Tongue firmware · 4 ADC modules online' });

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'start' && cfg.beverages[msg.liquid]) {
      if (run) run.stop();
      run = new Run(msg.liquid, cfg.beverages[msg.liquid], send);
      run.setSpeed(msg.speed || 1);
      run.start();
    } else if (msg.type === 'speed' && run) {
      run.setSpeed(Number(msg.speed) || 1);
    } else if (msg.type === 'stop' && run) {
      run.stop(); run = null;
    }
  });
  ws.on('close', () => { if (run) run.stop(); });
});

server.listen(PORT, () => console.log(`E-Tongue Console running at http://localhost:${PORT}`));
