// The play field: 12-lane perspective stage, touch judging, effects and HUD.
import { holdAt } from './chart.js';
import { Clock } from './sound.js';

const COL = {
  tap: ['#7ee8ff', '#19b8f0'],
  crit: ['#fff1a0', '#ffb81f'],
  flick: ['#ff9ec0', '#ff3f7f'],
  slide: ['#9dffc8', '#21d97f'],
  damage: ['#c9a8ff', '#6c3bd6'],
};
const JUDGE_COL = { perfect: '#ffe36e', great: '#ff7fd0', good: '#7fd6ff', miss: '#b8c0d0' };
const GREAT = 0.085, GOOD = 0.11;

export class Game {
  constructor(canvas, chart, sound, track, opts) {
    this.cv = canvas;
    this.g = canvas.getContext('2d');
    this.chart = chart;
    this.sound = sound;
    this.opts = opts;
    this.auto = !!opts.auto;
    this.approach = 7.2 / (opts.speed + 2.0); // note speed 1..12 -> seconds on screen
    this.offset = (opts.offset || 0) / 1000;
    this.pointers = new Map();
    this.effects = [];
    this.stats = { perfect: 0, great: 0, good: 0, miss: 0, combo: 0, maxCombo: 0, weight: 0, judged: 0, early: 0, late: 0 };
    this.lastJudge = null;
    this.head = 0; this.simHead = 0;
    for (const n of chart.notes) { n.judged = false; n.result = null; }
    const lead = Math.max(1.6, 2.4 - (chart.firstTime - chart.bgmOffset));
    this.clock = new Clock(sound, track, lead);
    this.songLen = Math.max(chart.endTime + 1.5, track && track.duration ? Math.min(track.duration, chart.endTime + 6) : 0);
    this.running = false;
    this.ended = false;

    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
    this.resize();
    this.bindInput();
  }

  // ---------- layout / projection ----------
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = this.cv.clientWidth, H = this.cv.clientHeight;
    this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.W = W; this.H = H;
    this.cx = W / 2;
    this.yJ = H * 0.8;
    this.unit = Math.min(W * 0.96 / 12, H * 0.15);
    this.ts = 0.14;
    this.yTop = H * 0.05;
    this.yV = (this.yTop - this.yJ * this.ts) / (1 - this.ts);
    this.K = 1 / this.ts - 1;
    this.sBottom = (H - this.yV) / (this.yJ - this.yV);
  }
  sAt(d) { return 1 / (1 + this.K * Math.max(-0.09, d)); }
  yAt(s) { return this.yV + (this.yJ - this.yV) * s; }
  xAt(lane, s) { return this.cx + lane * this.unit * s; }
  laneFromScreen(x, y) {
    let s = (y - this.yV) / (this.yJ - this.yV);
    s = Math.min(this.sBottom, Math.max(0.55, s));
    return (x - this.cx) / (this.unit * s);
  }

  // ---------- time ----------
  now() { return this.clock.time() - this.chart.bgmOffset - this.offset; }

  start() {
    this.clock.start();
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    this.raf = requestAnimationFrame(loop);
  }
  pause() { if (!this.ended) { this.clock.pause(); this.paused = true; } }
  resume() { this.clock.resume(); this.paused = false; }
  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.clock.stop();
    window.removeEventListener('resize', this.onResize);
    this.unbindInput();
  }

  // ---------- input ----------
  bindInput() {
    const cv = this.cv;
    const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    this.h = {
      down: e => {
        e.preventDefault();
        if (this.paused || this.auto) return;
        const [x, y] = pos(e);
        const t = this.now();
        const p = { x, y, lx: this.laneFromScreen(x, y), ax: x, ay: y, at: t };
        this.pointers.set(e.pointerId, p);
        try { cv.setPointerCapture(e.pointerId); } catch { }
        this.onDown(p, t);
      },
      move: e => {
        const p = this.pointers.get(e.pointerId);
        if (!p) return;
        e.preventDefault();
        const [x, y] = pos(e);
        const t = this.now();
        p.x = x; p.y = y; p.lx = this.laneFromScreen(x, y);
        const thr = Math.max(14, this.unit * 0.2);
        if (t - p.at > 0.09) { p.ax = x; p.ay = y; p.at = t; }
        else if (Math.hypot(x - p.ax, y - p.ay) >= thr) {
          this.onFlick(p, t);
          p.ax = x; p.ay = y; p.at = t;
        }
      },
      up: e => {
        const p = this.pointers.get(e.pointerId);
        if (!p) return;
        e.preventDefault();
        this.pointers.delete(e.pointerId);
        if (!this.paused) this.onUp(p, this.now());
      },
      block: e => e.preventDefault(),
    };
    cv.addEventListener('pointerdown', this.h.down);
    cv.addEventListener('pointermove', this.h.move);
    cv.addEventListener('pointerup', this.h.up);
    cv.addEventListener('pointercancel', this.h.up);
    cv.addEventListener('touchstart', this.h.block, { passive: false });
    cv.addEventListener('touchmove', this.h.block, { passive: false });
    cv.addEventListener('contextmenu', this.h.block);
  }
  unbindInput() {
    const cv = this.cv, h = this.h;
    cv.removeEventListener('pointerdown', h.down);
    cv.removeEventListener('pointermove', h.move);
    cv.removeEventListener('pointerup', h.up);
    cv.removeEventListener('pointercancel', h.up);
    cv.removeEventListener('touchstart', h.block);
    cv.removeEventListener('touchmove', h.block);
    cv.removeEventListener('contextmenu', h.block);
  }

  inRange(n, lx) { return Math.abs(lx - n.lane) <= n.size + 0.75; }
  touching(lane, size) {
    for (const p of this.pointers.values()) if (Math.abs(p.lx - lane) <= size + 0.75) return true;
    return false;
  }
  grade(dt, n) {
    const a = Math.abs(dt);
    if (a <= (n.crit ? 0.055 : 0.045)) return 'perfect';
    if (a <= GREAT) return 'great';
    if (a <= GOOD) return 'good';
    return null;
  }
  // Earliest-matching unjudged note within the window.
  pick(t, filter, lx) {
    const notes = this.chart.notes;
    let best = null, bestScore = Infinity;
    for (let i = this.head; i < notes.length; i++) {
      const n = notes[i];
      if (n.t > t + GOOD) break;
      if (n.judged || !filter(n) || !this.inRange(n, lx)) continue;
      const dt = Math.abs(t - n.t);
      if (dt > GOOD) continue;
      const score = dt + Math.abs(lx - n.lane) * 0.004;
      if (score < bestScore) { best = n; bestScore = score; }
    }
    return best;
  }
  onDown(p, t) {
    const n = this.pick(t, n => n.type === 'tap', p.lx);
    if (n) this.judge(n, this.grade(t - n.t, n), t - n.t);
  }
  onFlick(p, t) {
    const n = this.pick(t, n => n.flick, p.lx);
    if (!n) return;
    if (n.type === 'trace') this.judge(n, 'perfect', 0);
    else this.judge(n, this.grade(t - n.t, n) || 'good', t - n.t);
  }
  onUp(p, t) {
    const n = this.pick(t, n => n.type === 'release', p.lx);
    if (n) this.judge(n, this.grade(t - n.t, n) || 'good', t - n.t);
  }

  judge(n, result, dt = 0) {
    n.judged = true;
    n.result = result;
    const s = this.stats;
    s[result]++;
    s.judged++;
    if (result === 'perfect' || result === 'great') {
      s.combo++;
      if (s.combo > s.maxCombo) s.maxCombo = s.combo;
    } else s.combo = 0;
    if (result !== 'perfect' && result !== 'miss') { if (dt < 0) s.early++; else s.late++; }
    s.weight += { perfect: 1, great: 0.75, good: 0.5, miss: 0 }[result];
    this.lastJudge = { result, at: performance.now(), early: result !== 'perfect' && result !== 'miss' ? (dt < 0 ? 'EARLY' : 'LATE') : '' };
    if (result !== 'miss') {
      this.effects.push({ lane: n.lane, size: n.size, at: performance.now(), kind: n.type, crit: n.crit, flick: n.flick });
      if (n.type === 'tick') this.sound.play('tick');
      else if (n.type === 'trace' && !n.flick) this.sound.play('trace');
      else if (n.flick) this.sound.play('flick');
      else this.sound.play(n.crit ? 'crit' : 'tap');
    }
  }

  // ---------- per-frame logic ----------
  update(t) {
    const notes = this.chart.notes;
    for (let i = this.head; i < notes.length; i++) {
      const n = notes[i];
      if (n.t > t + 0.12) break;
      if (n.judged) continue;
      const dt = t - n.t;
      if (n.type === 'damage') {
        if (this.auto || dt > 0.05) { n.judged = true; n.result = 'avoid'; }
        else if (Math.abs(dt) < 0.04 && this.touching(n.lane, n.size - 0.5)) { n.judged = true; n.result = 'hit'; this.stats.combo = 0; this.lastJudge = { result: 'miss', at: performance.now(), early: '' }; }
        continue;
      }
      if (this.auto) { if (dt >= 0) this.judge(n, 'perfect'); continue; }
      if ((n.type === 'tick' || (n.type === 'trace' && !n.flick)) && dt >= -0.045 && this.touching(n.lane, n.size)) { this.judge(n, 'perfect'); continue; }
      if (n.type === 'release' && dt >= 0 && this.touching(n.lane, n.size)) { this.judge(n, 'perfect'); continue; }
      if (dt > GOOD) this.judge(n, 'miss');
    }
    while (this.head < notes.length && notes[this.head].judged) this.head++;
    for (const h of this.chart.holds) {
      if (h.t1 < t - 0.5 || h.t0 > t) { h.held = false; continue; }
      if (h.t0 <= t && t <= h.t1) {
        const p = holdAt(h, t);
        h.held = this.auto ? !h.guide : this.touching(p.lane, p.size);
      } else h.held = false;
    }
  }

  frame() {
    const t = this.paused ? this.clock.frozen - this.chart.bgmOffset - this.offset : this.now();
    if (!this.paused) this.update(t);
    this.draw(t);
    if (!this.ended && !this.paused && t > this.songLen && this.head >= this.chart.notes.length) {
      this.ended = true;
      setTimeout(() => this.opts.onEnd && this.opts.onEnd(this.result()), 900);
    }
  }

  result() {
    const s = this.stats, total = Math.max(1, this.chart.total);
    const score = Math.round(1000000 * s.weight / total);
    return { ...s, total: this.chart.total, score, fc: s.miss === 0 && s.good === 0, ap: s.perfect === this.chart.total, auto: this.auto };
  }

  // ---------- drawing ----------
  draw(t) {
    const g = this.g, W = this.W, H = this.H;
    g.clearRect(0, 0, W, H);
    this.drawStage(t);
    this.drawHolds(t);
    this.drawSims(t);
    this.drawNotes(t);
    this.drawEffects();
    this.drawHud(t);
  }

  trapezoid(l0, l1, s0, s1) {
    const g = this.g;
    g.beginPath();
    g.moveTo(this.xAt(l0, s0), this.yAt(s0));
    g.lineTo(this.xAt(l1, s0), this.yAt(s0));
    g.lineTo(this.xAt(l1, s1), this.yAt(s1));
    g.lineTo(this.xAt(l0, s1), this.yAt(s1));
    g.closePath();
  }

  drawStage(t) {
    const g = this.g;
    const s0 = this.ts, s1 = this.sBottom;
    // body
    const grd = g.createLinearGradient(0, this.yAt(s0), 0, this.H);
    grd.addColorStop(0, 'rgba(14,18,40,0.25)');
    grd.addColorStop(0.75, 'rgba(14,18,40,0.82)');
    grd.addColorStop(1, 'rgba(14,18,40,0.9)');
    g.fillStyle = grd;
    this.trapezoid(-6.15, 6.15, s0, s1); g.fill();
    // touched lanes
    for (const p of this.pointers.values()) {
      const l = Math.floor(Math.max(-6, Math.min(5.999, p.lx)));
      const lg = g.createLinearGradient(0, this.yJ, 0, this.yAt(0.4));
      lg.addColorStop(0, 'rgba(140,240,255,0.35)');
      lg.addColorStop(1, 'rgba(140,240,255,0)');
      g.fillStyle = lg;
      this.trapezoid(l, l + 1, 0.4, 1); g.fill();
    }
    // dividers
    for (let l = -6; l <= 6; l += 2) {
      const edge = Math.abs(l) === 6;
      g.strokeStyle = edge ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.18)';
      g.lineWidth = edge ? 2.5 : 1;
      g.beginPath();
      g.moveTo(this.xAt(l, s0), this.yAt(s0));
      g.lineTo(this.xAt(l, s1), this.yAt(s1));
      g.stroke();
    }
    // judgement line
    const y = this.yJ, xl = this.xAt(-6, 1), xr = this.xAt(6, 1);
    const jb = g.createLinearGradient(0, y - this.unit * 0.3, 0, y + this.unit * 0.3);
    jb.addColorStop(0, 'rgba(120,230,255,0)');
    jb.addColorStop(0.5, 'rgba(120,230,255,0.35)');
    jb.addColorStop(1, 'rgba(120,230,255,0)');
    g.fillStyle = jb;
    g.fillRect(xl, y - this.unit * 0.3, xr - xl, this.unit * 0.6);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 3;
    g.beginPath(); g.moveTo(xl, y); g.lineTo(xr, y); g.stroke();
  }

  drawHolds(t) {
    const g = this.g, A = this.approach;
    const tMax = t + A;
    for (const h of this.chart.holds) {
      if (h.t1 < t || h.t0 > tMax) continue;
      const a = Math.max(h.t0, t), b = Math.min(h.t1, tMax);
      if (b <= a && h.t1 !== h.t0) continue;
      const steps = Math.max(2, Math.min(24, Math.ceil((b - a) / A * 24) + 1));
      const L = [], R = [];
      for (let i = 0; i <= steps; i++) {
        const tt = a + (b - a) * i / steps;
        const p = holdAt(h, tt);
        const s = this.sAt((tt - t) / A), y = this.yAt(s);
        L.push([this.xAt(p.lane - p.size, s), y]);
        R.push([this.xAt(p.lane + p.size, s), y]);
      }
      g.beginPath();
      g.moveTo(L[0][0], L[0][1]);
      for (const q of L) g.lineTo(q[0], q[1]);
      for (let i = R.length - 1; i >= 0; i--) g.lineTo(R[i][0], R[i][1]);
      g.closePath();
      const bright = h.held ? 1.35 : 1;
      if (h.guide) g.fillStyle = `rgba(120,255,210,${0.16 * h.alpha * bright})`;
      else if (h.crit) g.fillStyle = `rgba(255,214,70,${0.42 * h.alpha * bright})`;
      else g.fillStyle = `rgba(70,245,165,${0.42 * h.alpha * bright})`;
      g.fill();
      if (!h.guide) {
        g.strokeStyle = h.crit ? 'rgba(255,240,170,0.5)' : 'rgba(190,255,225,0.45)';
        g.lineWidth = 1;
        g.stroke();
      }
      // sliding head pinned to the judgement line
      if (!h.guide && h.t0 <= t && t <= h.t1) {
        const p = holdAt(h, t);
        this.noteBar(p.lane, p.size, 1, h.crit ? COL.crit : COL.slide, h.held ? 1 : 0.7);
        if (h.held && Math.random() < 0.35) this.effects.push({ lane: p.lane, size: p.size * 0.6, at: performance.now(), kind: 'spark', crit: h.crit });
      }
    }
  }

  drawSims(t) {
    const g = this.g, A = this.approach, sims = this.chart.sims;
    while (this.simHead < sims.length && sims[this.simHead].t < t - 0.3) this.simHead++;
    g.lineWidth = 2;
    for (let i = this.simHead; i < sims.length; i++) {
      const sm = sims[i];
      if (sm.t > t + A) break;
      if (sm.a.judged || sm.b.judged) continue;
      const s = this.sAt((sm.t - t) / A), y = this.yAt(s);
      const [l, r] = sm.a.lane < sm.b.lane ? [sm.a, sm.b] : [sm.b, sm.a];
      g.strokeStyle = 'rgba(255,255,255,0.75)';
      g.lineWidth = Math.max(1.5, 3 * s);
      g.beginPath();
      g.moveTo(this.xAt(l.lane + l.size, s), y);
      g.lineTo(this.xAt(r.lane - r.size, s), y);
      g.stroke();
    }
  }

  noteBar(lane, size, s, col, alpha = 1, thin = false) {
    const g = this.g;
    const y = this.yAt(s);
    const x0 = this.xAt(lane - size + 0.06, s), x1 = this.xAt(lane + size - 0.06, s);
    const h = this.unit * (thin ? 0.26 : 0.42) * s;
    const r = Math.min(h / 2, (x1 - x0) / 2);
    g.globalAlpha = alpha;
    const grd = g.createLinearGradient(0, y - h / 2, 0, y + h / 2);
    grd.addColorStop(0, col[0]);
    grd.addColorStop(1, col[1]);
    g.fillStyle = grd;
    g.beginPath();
    g.roundRect ? g.roundRect(x0, y - h / 2, x1 - x0, h, r) : g.rect(x0, y - h / 2, x1 - x0, h);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillRect(x0 + r, y - h * 0.08, Math.max(0, x1 - x0 - 2 * r), h * 0.16);
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = Math.max(1, 1.6 * s);
    g.stroke();
    g.globalAlpha = 1;
  }

  arrow(n, s) {
    const g = this.g, y = this.yAt(s), x = this.xAt(n.lane, s);
    const up = n.dir < 3;
    const tilt = n.dir === 1 || n.dir === 4 ? -1 : n.dir === 2 || n.dir === 5 ? 1 : 0;
    const w = this.unit * Math.min(0.9, 0.45 + n.size * 0.12) * s;
    const len = this.unit * 0.65 * s;
    const sign = up ? -1 : 1;
    const base = y + sign * this.unit * 0.25 * s;
    g.fillStyle = n.crit ? '#ffe27a' : '#ff6f9f';
    g.strokeStyle = '#fff';
    g.lineWidth = Math.max(1, 1.5 * s);
    g.beginPath();
    g.moveTo(x - w / 2, base);
    g.lineTo(x + w / 2, base);
    g.lineTo(x + tilt * w * 0.6, base + sign * len);
    g.closePath();
    g.fill(); g.stroke();
  }

  diamond(lane, s, col, k = 0.32) {
    const g = this.g, y = this.yAt(s), x = this.xAt(lane, s), r = this.unit * k * s;
    g.fillStyle = col[1];
    g.strokeStyle = '#fff';
    g.lineWidth = Math.max(1, 1.5 * s);
    g.beginPath();
    g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
    g.fill(); g.stroke();
  }

  drawNotes(t) {
    const A = this.approach, notes = this.chart.notes;
    let end = this.head;
    while (end < notes.length && notes[end].t <= t + A) end++;
    // far notes first so near ones draw on top
    for (let i = end - 1; i >= this.head; i--) {
      const n = notes[i];
      if (n.judged) continue;
      const d = (n.t - t) / A;
      if (d < -0.09) continue;
      const s = this.sAt(d);
      const fade = d > 0.85 ? (1 - d) / 0.15 : 1;
      if (n.type === 'tick') { this.diamond(n.lane, s, n.crit ? COL.crit : COL.slide); continue; }
      let col;
      if (n.type === 'damage') col = COL.damage;
      else if (n.crit) col = COL.crit;
      else if (n.flick) col = COL.flick;
      else if (n.type === 'tap' && !n.head) col = COL.tap;
      else col = COL.slide;
      if (n.type === 'trace') {
        this.noteBar(n.lane, n.size, s, col, fade, true);
        this.diamond(n.lane, s, col, 0.2);
      } else {
        this.noteBar(n.lane, n.size, s, col, fade);
      }
      if (n.flick) this.arrow(n, s);
    }
  }

  drawEffects() {
    const g = this.g, now = performance.now();
    g.save();
    g.globalCompositeOperation = 'lighter';
    const keep = [];
    for (const e of this.effects) {
      const age = (now - e.at) / 1000;
      const life = e.kind === 'spark' ? 0.25 : 0.4;
      if (age > life) continue;
      keep.push(e);
      const k = age / life;
      const x = this.xAt(e.lane, 1), y = this.yJ;
      const w = (e.size * 2 + 0.6) * this.unit;
      const c = e.crit ? '255,210,80' : e.flick ? '255,110,170' : e.kind === 'tap' ? '110,220,255' : '110,255,190';
      if (e.kind === 'spark') {
        g.fillStyle = `rgba(${c},${(1 - k) * 0.7})`;
        const sx = x + (Math.sin(e.at) * 0.5) * w, sy = y - k * this.unit * 1.2;
        g.beginPath(); g.arc(sx, sy, this.unit * 0.06 * (1 - k) + 1, 0, Math.PI * 2); g.fill();
        continue;
      }
      // light column
      const hgt = this.unit * (2.4 + (e.crit ? 1 : 0));
      const lg = g.createLinearGradient(0, y, 0, y - hgt);
      lg.addColorStop(0, `rgba(${c},${0.55 * (1 - k)})`);
      lg.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = lg;
      g.fillRect(x - w / 2 * (1 - k * 0.3), y - hgt, w * (1 - k * 0.3), hgt);
      // ring
      g.strokeStyle = `rgba(${c},${1 - k})`;
      g.lineWidth = 3 * (1 - k) + 1;
      g.beginPath();
      g.ellipse(x, y, w * (0.35 + k * 0.45), this.unit * (0.18 + k * 0.4), 0, 0, Math.PI * 2);
      g.stroke();
    }
    this.effects = keep;
    g.restore();
  }

  drawHud(t) {
    const g = this.g, W = this.W, H = this.H, s = this.stats;
    const scale = Math.min(W, H) / 800;
    // combo
    if (s.combo >= 2) {
      g.textAlign = 'center';
      g.fillStyle = 'rgba(255,255,255,0.92)';
      g.font = `italic 800 ${Math.round(64 * scale)}px "Avenir Next", "Segoe UI", system-ui, sans-serif`;
      g.fillText(String(s.combo), this.cx, H * 0.4);
      g.font = `800 ${Math.round(15 * scale)}px "Avenir Next", system-ui, sans-serif`;
      g.fillStyle = 'rgba(160,240,255,0.9)';
      g.fillText(this.auto ? 'AUTO  COMBO' : 'COMBO', this.cx, H * 0.4 + 24 * scale);
    }
    // judgement word
    const j = this.lastJudge;
    if (j) {
      const age = (performance.now() - j.at) / 1000;
      if (age < 0.5) {
        const pop = 1 + Math.max(0, 0.15 - age) * 2;
        g.save();
        g.translate(this.cx, H * 0.56);
        g.scale(pop, pop);
        g.textAlign = 'center';
        g.globalAlpha = age > 0.35 ? (0.5 - age) / 0.15 : 1;
        g.font = `italic 900 ${Math.round(36 * scale)}px "Avenir Next", system-ui, sans-serif`;
        g.lineWidth = 5 * scale;
        g.strokeStyle = 'rgba(20,20,50,0.6)';
        g.strokeText(j.result.toUpperCase(), 0, 0);
        g.fillStyle = JUDGE_COL[j.result] || '#fff';
        g.fillText(j.result.toUpperCase(), 0, 0);
        if (j.early) {
          g.font = `800 ${Math.round(13 * scale)}px "Avenir Next", system-ui, sans-serif`;
          g.fillStyle = j.early === 'EARLY' ? '#8fd4ff' : '#ff9f8f';
          g.fillText(j.early, 0, 20 * scale);
        }
        g.restore();
      }
    }
    // score + progress
    const res = this.result();
    g.textAlign = 'right';
    g.fillStyle = '#fff';
    g.font = `italic 800 ${Math.round(26 * scale)}px "Avenir Next", system-ui, sans-serif`;
    g.fillText(res.score.toLocaleString('en-US').padStart(7, '0'), W - 18, 38 * scale + 8);
    g.font = `700 ${Math.round(12 * scale)}px "Avenir Next", system-ui, sans-serif`;
    g.fillStyle = 'rgba(200,230,255,0.85)';
    g.fillText('SCORE', W - 18, 54 * scale + 8);
    const pw = Math.min(260, W * 0.3), px = W - 18 - pw, py = 62 * scale + 10;
    g.fillStyle = 'rgba(255,255,255,0.2)';
    g.fillRect(px, py, pw, 4);
    g.fillStyle = '#7ee8ff';
    g.fillRect(px, py, pw * Math.max(0, Math.min(1, t / Math.max(1, this.songLen))), 4);
    if (t < 0) {
      g.textAlign = 'center';
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.font = `italic 800 ${Math.round(22 * scale)}px "Avenir Next", system-ui, sans-serif`;
      g.fillText(this.auto ? 'AUTO PLAY' : 'GET READY', this.cx, H * 0.45);
    }
  }
}
