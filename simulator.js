// simulator.js — generates the simulated E-Tongue sensor stream for one run.
// A run lasts 25–40 minutes (scaled by the playback speed) and moves through four phases.

const PHASES = ['Stabilisation', 'Electrode conditioning', 'Signal acquisition', 'Feature extraction'];
const SPLIT = [0.2, 0.25, 0.4, 0.15];               // share of the run each phase takes
const NOISE = [1, 2, 2, 2, 2, 2, 0.03, 4, 6, 1.5, 1.5, 1.5]; // noise per channel (same order as channels)
const READ_EVERY = 8;                               // simulated seconds between two readings

function phaseAt(fraction) {
  let acc = 0;
  for (let i = 0; i < SPLIT.length; i++) {
    acc += SPLIT[i];
    if (fraction <= acc) return i;
  }
  return SPLIT.length - 1;
}

class Run {
  constructor(liquidKey, beverage, send) {
    this.key = liquidKey;
    this.bev = beverage;
    this.send = send;                               // function that sends a message to the browser
    this.duration = (25 + Math.random() * 15) * 60; // seconds
    this.t = 0;
    this.lastRead = -READ_EVERY;
    this.phase = -1;
    this.speed = 1;
    this.latest = null;
    this.timer = null;
  }

  start() {
    this.send({ type: 'run-start', liquid: this.key, name: this.bev.name, duration: this.duration, phases: PHASES });
    let prev = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      this.step(((now - prev) / 1000) * this.speed);
      prev = now;
    }, 250);
  }

  step(dt) {
    this.t = Math.min(this.duration, this.t + dt);
    const f = this.t / this.duration;
    const p = phaseAt(f);
    if (p !== this.phase) {
      this.phase = p;
      this.send({ type: 'phase', index: p, name: PHASES[p] });
    }
    this.send({ type: 'progress', elapsed: this.t, remaining: this.duration - this.t, fraction: f });

    if (this.t - this.lastRead >= READ_EVERY || f >= 1) {
      this.lastRead = this.t;
      // noise is large at the start and settles as the electrodes stabilise
      const settle = Math.max(0.6, 4 * (1 - Math.min(1, f / 0.45)));
      const sensors = this.bev.sensors.map((v, i) => v + (Math.random() * 2 - 1) * NOISE[i] * settle);
      const taste = this.bev.taste.map((v) => Math.max(0, v + (Math.random() * 2 - 1) * 0.25 * settle));
      this.latest = { sensors, taste };
      this.send({ type: 'reading', sensors, taste });
    }

    if (f >= 1) {
      this.stop();
      this.send({ type: 'run-complete', ...this.latest });
    }
  }

  setSpeed(x) { this.speed = x; }
  stop() { clearInterval(this.timer); this.timer = null; }
}

module.exports = { Run, PHASES };
