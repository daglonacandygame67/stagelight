// The play field: Sekai-style 12-lane perspective stage, touch judging, effects and HUD.
// Geometry, approach curve, note speed and judgment windows follow the open-source
// Next SEKAI Sonolus engine; all drawing is original.
import { holdAt } from './chart.js';
import { Clock } from './sound.js';

const COL = {
  tap: ['#d9fbff', '#38d6ff', '#0f8fd8'],
  crit: ['#fffbe0', '#ffd84a', '#f59a00'],
  flick: ['#ffe3ef', '#ff5e9a', '#d61f62'],
  slide: ['#e6fff3', '#3df5a6', '#0bb36c'],
  damage: ['#efe2ff', '#9a6cff', '#5427c2'],
};
const RGB = { tap: '90,215,255', crit: '255,214,80', flick: '255,100,160', slide: '80,245,170', damage: '160,110,255' };
const JUDGE_STYLE = {
  perfect: ['#fff6c8', '#ff9ed8', '#a58bff'],
  great: ['#ffe0f4', '#ff6fc3'],
  good: ['#e0f6ff', '#53c3ff'],
  bad: ['#e8e0ff', '#8a78d8'],
  miss: ['#f0f0f0', '#9aa2b4'],
};

// ---- Sekai timing (frames at 60 fps -> seconds) ----
const f = n => n / 60;
const WIN = {
  tap: [f(2.5), f(5), f(6.5), f(7.5)],
  tapCrit: [f(3.3), f(4.5), f(6.5), f(7.5)],
  flick: [f(2.5), f(7), f(7.5), f(8)],
  flickCrit: [f(3.5), f(7), f(7.5), f(8)],
  release: [f(3.75), f(7.25), f(8), f(8)],
  trace: [f(5)],
};
const MAX_WIN = f(8.5);

// ---- Sekai stage layout (Next SEKAI lib/layout.py) ----
const APPROACH_SCALE = Math.pow(1.06, -45); // travel of a note when it spawns
const LANE_T = 47 / 850, LANE_B = 1176 / 850; // stage top/bottom, in travel units
const NOTE_H = 75 / 850 / 2;                   // half note thickness, in travel units
const NOTE_T = NOTE_H * 1.15;                  // drawn note thickness (thicker than stock for readability)
export function preemptTime(speed) {
  const u = (speed - 12) / (1 - 12);
  return 0.35 + (4 - 0.35) * Math.pow(Math.max(0, u), 1.31);
}

export class Game {
  constructor(canvas, chart, sound, track, opts) {
    this.cv = canvas;
    this.g = canvas.getContext('2d');
    this.chart = chart;
    this.sound = sound;
    this.opts = opts;
    this.auto = !!opts.auto;
    this.zoom = opts.zoom || 1;
    this.preempt = preemptTime(opts.speed);
    this.offset = (opts.offset || 0) / 1000;
    this.pointers = new Map();
    this.effects = [];
    this.stats = { perfect: 0, great: 0, good: 0, bad: 0, miss: 0, combo: 0, maxCombo: 0, weight: 0, judged: 0, early: 0, late: 0 };
    this.life = 1000;
    this.lastJudge = null;
    this.comboPop = 0;
    this.scoreShown = 0; this.scoreGain = 0; this.scoreGainAt = 0;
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
    // vanishing point (travel 0) and judgement line (travel 1)
    // framing measured from iPad gameplay: vanishing point 17% down, judgement line 72% down,
    // stage about as wide at the line as it is deep. zoom scales it around the judgement line.
    const z = this.zoom;
    this.yJ = H * 0.72;
    const base = H * 0.55;
    const depth = base * z;
    this.yV = this.yJ - depth;
    const halfW = Math.min(W * 0.5, z * Math.min(W * 0.45, base * 1.0));
    this.lu = halfW / 6;               // px per lane unit at the judgement line
    this.unit = this.lu;               // used for effect sizes
    this.depth = depth;
    this.tBottom = (H - this.yV) / depth;
  }
  // d = time until the note / preempt (1 = just spawned, 0 = on the line)
  sAt(d) { return Math.pow(APPROACH_SCALE, Math.max(-0.12, d)); }
  yAt(s) { return this.yV + this.depth * s; }
  xAt(lane, s) { return this.cx + lane * this.lu * s; }
  laneFromScreen(x, y) {
    let s = (y - this.yV) / this.depth;
    s = Math.min(this.tBottom, Math.max(0.6, s));
    return (x - this.cx) / (this.lu * s);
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
        const lx = this.laneFromScreen(x, y);
        const p = { x, y, lx, downLx: lx, downT: t, hist: [[e.timeStamp, x, y]], travel: 0, flicks: 0 };
        this.pointers.set(e.pointerId, p);
        try { cv.setPointerCapture(e.pointerId); } catch { }
        this.onDown(p, t);
      },
      move: e => {
        const p = this.pointers.get(e.pointerId);
        if (!p) return;
        e.preventDefault();
        const t = this.now();
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        for (const ce of (evs.length ? evs : [e])) {
          const [x, y] = pos(ce);
          const last = p.hist[p.hist.length - 1];
          p.travel += Math.hypot(x - last[1], y - last[2]);
          p.hist.push([ce.timeStamp || e.timeStamp, x, y]);
          p.x = x; p.y = y;
        }
        p.lx = this.laneFromScreen(p.x, p.y);
        this.checkFlick(p, t);
      },
      up: e => {
        const p = this.pointers.get(e.pointerId);
        if (!p) return;
        e.preventDefault();
        this.pointers.delete(e.pointerId);
        if (this.paused) return;
        const t = this.now();
        // a flick often ends with the finger leaving the glass mid-swipe
        const [x, y] = pos(e);
        const last = p.hist[p.hist.length - 1];
        if (x !== last[1] || y !== last[2]) { p.travel += Math.hypot(x - last[1], y - last[2]); p.hist.push([e.timeStamp, x, y]); }
        this.checkFlick(p, t, true);
        this.onUp(p, t);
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

  // touch hitboxes are generous like the real game: the note plus about a lane either side
  inRange(n, lx) { return Math.abs(lx - n.lane) <= n.size + 1; }
  touching(lane, size) {
    for (const p of this.pointers.values()) if (Math.abs(p.lx - lane) <= size + 1) return true;
    return false;
  }
  windows(n) {
    if (n.type === 'release') return WIN.release;
    if (n.flick) return n.crit ? WIN.flickCrit : WIN.flick;
    return n.crit ? WIN.tapCrit : WIN.tap;
  }
  grade(dt, n) {
    const a = Math.abs(dt), w = this.windows(n);
    if (a <= w[0]) return 'perfect';
    if (a <= w[1]) return 'great';
    if (a <= w[2]) return 'good';
    if (a <= w[3]) return 'bad';
    return null;
  }
  pick(t, filter, lx) {
    const notes = this.chart.notes;
    let best = null, bestScore = Infinity;
    for (let i = this.head; i < notes.length; i++) {
      const n = notes[i];
      if (n.t > t + MAX_WIN) break;
      if (n.judged || !filter(n) || !this.inRange(n, lx)) continue;
      const dt = Math.abs(t - n.t);
      if (dt > this.windows(n)[3]) continue;
      const score = dt + Math.abs(lx - n.lane) * 0.004;
      if (score < bestScore) { best = n; bestScore = score; }
    }
    return best;
  }
  onDown(p, t) {
    const n = this.pick(t, n => n.type === 'tap', p.lx);
    if (n) this.judge(n, this.grade(t - n.t, n), t - n.t);
  }
  // Flicks are speed based: measure the swipe over the last ~60 ms, not one jittery event.
  checkFlick(p, t, lifting = false) {
    const h = p.hist, now = h[h.length - 1][0];
    while (h.length > 2 && now - h[0][0] > 60) h.shift();
    const span = Math.max(8, now - h[0][0]) / 1000;
    const dist = Math.hypot(h[h.length - 1][1] - h[0][1], h[h.length - 1][2] - h[0][2]);
    const fast = dist / span >= Math.max(200, this.lu * 2.5);
    const far = p.travel >= Math.max(8, this.lu * 0.18);
    if (fast && far && this.onFlick(p, t)) { p.travel = 0; p.flicks++; }
    else if (lifting && !p.flicks && p.travel >= Math.max(14, this.lu * 0.3) && t - p.downT < 0.25) this.onFlick(p, t);
  }
  onFlick(p, t) {
    const ok = n => n.flick;
    // the swipe may have drifted off the note, so accept where the finger landed too
    let n = this.pick(t, ok, p.lx) || this.pick(t, ok, p.downLx);
    // a flick that starts with the touch counts from the moment the finger landed
    const tt = t - p.downT < 0.2 ? p.downT : t;
    if (!n && tt !== t) n = this.pick(tt, ok, p.downLx);
    if (!n) return false;
    const dt = Math.abs(tt - n.t) < Math.abs(t - n.t) ? tt - n.t : t - n.t;
    if (n.type === 'trace') this.judge(n, Math.abs(dt) <= f(7.5) ? 'perfect' : 'great', 0);
    else this.judge(n, this.grade(dt, n) || 'bad', dt);
    return true;
  }
  onUp(p, t) {
    const n = this.pick(t, n => n.type === 'release', p.lx);
    if (n) this.judge(n, this.grade(t - n.t, n) || 'bad', t - n.t);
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
      this.comboPop = performance.now();
    } else s.combo = 0;
    if (result === 'miss') this.life = Math.max(0, this.life - 50);
    else if (result === 'bad') this.life = Math.max(0, this.life - 30);
    if (result !== 'perfect' && result !== 'miss') { if (dt < 0) s.early++; else s.late++; }
    const before = this.score();
    s.weight += { perfect: 1, great: 0.75, good: 0.5, bad: 0.25, miss: 0 }[result];
    const gain = this.score() - before;
    if (gain > 0) { this.scoreGain = gain; this.scoreGainAt = performance.now(); }
    // ticks/traces don't change the judgement text in Sekai unless they miss
    if (!(n.type === 'tick' && result === 'perfect')) {
      this.lastJudge = { result, at: performance.now(), early: result !== 'perfect' && result !== 'miss' ? (dt < 0 ? 'FAST' : 'SLOW') : '' };
    }
    if (result !== 'miss') {
      const kind = n.type === 'damage' ? 'damage' : n.crit ? 'crit' : n.flick ? 'flick' : (n.type === 'tap' && !n.head) ? 'tap' : 'slide';
      const small = n.type === 'tick' || (n.type === 'trace' && !n.flick);
      this.effects.push({ lane: n.lane, size: n.size, at: performance.now(), kind, small, flick: n.flick, dir: n.dir });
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
        else if (Math.abs(dt) < 0.04 && this.touching(n.lane, n.size - 0.5)) { n.judged = true; n.result = 'hit'; this.stats.combo = 0; this.life = Math.max(0, this.life - 50); this.lastJudge = { result: 'miss', at: performance.now(), early: '' }; }
        continue;
      }
      if (this.auto) { if (dt >= 0) this.judge(n, 'perfect'); continue; }
      if ((n.type === 'tick' || (n.type === 'trace' && !n.flick)) && dt >= -WIN.trace[0] && this.touching(n.lane, n.size)) {
        if (dt >= 0 || n.type === 'trace') { this.judge(n, 'perfect'); continue; }
      }
      if (n.type === 'release' && dt >= 0 && this.touching(n.lane, n.size)) { this.judge(n, 'perfect'); continue; }
      const late = n.type === 'tick' || (n.type === 'trace' && !n.flick) ? WIN.trace[0] : this.windows(n)[3];
      if (dt > late) this.judge(n, 'miss');
    }
    while (this.head < notes.length && notes[this.head].judged) this.head++;
    for (const h of this.chart.holds) {
      if (h.t0 <= t && t <= h.t1 && !h.guide) {
        const p = holdAt(h, t);
        h.held = this.auto || this.touching(p.lane, p.size);
      } else h.held = false;
    }
  }

  frame() {
    const t = this.paused ? this.clock.frozen - this.chart.bgmOffset - this.offset : this.now();
    if (!this.paused) this.update(t);
    this.draw(t);
    if (!this.ended && !this.paused && t > this.songLen && this.head >= this.chart.notes.length) {
      this.ended = true;
      this.endAt = performance.now();
      setTimeout(() => this.opts.onEnd && this.opts.onEnd(this.result()), 2300);
    }
  }

  score() { return Math.round(1000000 * this.stats.weight / Math.max(1, this.chart.total)); }
  result() {
    const s = this.stats;
    return { ...s, total: this.chart.total, score: this.score(), fc: s.miss === 0 && s.good === 0 && s.bad === 0, ap: s.perfect === this.chart.total, auto: this.auto, life: this.life };
  }

  // ---------- drawing ----------
  draw(t) {
    const g = this.g;
    g.clearRect(0, 0, this.W, this.H);
    this.drawStage();
    this.drawHolds(t);
    this.drawSims(t);
    this.drawNotes(t);
    this.drawEffects();
    this.drawHud(t);
  }

  // perspective quad between lanes l0..l1 and travels s0 (far) .. s1 (near)
  quad(l0, l1, s0, s1) {
    const g = this.g;
    g.beginPath();
    g.moveTo(this.xAt(l0, s0), this.yAt(s0));
    g.lineTo(this.xAt(l1, s0), this.yAt(s0));
    g.lineTo(this.xAt(l1, s1), this.yAt(s1));
    g.lineTo(this.xAt(l0, s1), this.yAt(s1));
    g.closePath();
  }

  drawStage() {
    const g = this.g;
    const sB = this.tBottom;
    // lane body: see-through, darker toward the player
    const grd = g.createLinearGradient(0, this.yAt(LANE_T), 0, this.yAt(sB));
    grd.addColorStop(0, 'rgba(20,14,60,0.10)');
    grd.addColorStop(0.55, 'rgba(20,14,60,0.42)');
    grd.addColorStop(1, 'rgba(16,10,48,0.70)');
    g.fillStyle = grd;
    this.quad(-6, 6, LANE_T, sB); g.fill();
    // alternate lanes slightly
    g.fillStyle = 'rgba(255,255,255,0.035)';
    for (let l = -6; l < 6; l += 4) { this.quad(l, l + 2, LANE_T, sB); g.fill(); }
    // touched lane glow
    for (const p of this.pointers.values()) {
      const l = Math.floor(Math.max(-6, Math.min(5.999, p.lx)));
      const lg = g.createLinearGradient(0, this.yJ, 0, this.yAt(0.35));
      lg.addColorStop(0, 'rgba(170,220,255,0.38)');
      lg.addColorStop(1, 'rgba(170,220,255,0)');
      g.fillStyle = lg;
      this.quad(l, l + 1, 0.35, 1); g.fill();
    }
    // dividers (every 2 lanes)
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(220,225,255,0.22)';
    g.beginPath();
    for (let l = -4; l <= 4; l += 2) {
      g.moveTo(this.xAt(l, LANE_T), this.yAt(LANE_T));
      g.lineTo(this.xAt(l, sB), this.yAt(sB));
    }
    g.stroke();
    // outer borders run from the vanishing point to the bottom of the screen
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 1.6;
    g.beginPath();
    for (const l of [-6, 6]) {
      g.moveTo(this.xAt(l, 0.02), this.yAt(0.02));
      g.lineTo(this.xAt(l, this.tBottom), this.H);
    }
    g.stroke();
    // judgement strip: dark band with bright rails and cells
    const a = 1 - NOTE_H, b = 1 + NOTE_H;
    const jg = g.createLinearGradient(0, this.yAt(a), 0, this.yAt(b));
    jg.addColorStop(0, 'rgba(255,200,245,0.10)');
    jg.addColorStop(0.5, 'rgba(255,220,250,0.30)');
    jg.addColorStop(1, 'rgba(255,200,245,0.10)');
    g.fillStyle = jg;
    this.quad(-6, 6, a, b); g.fill();
    g.save();
    g.shadowColor = 'rgba(255,150,230,0.95)'; g.shadowBlur = 14;
    g.strokeStyle = 'rgba(255,235,252,0.95)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(this.xAt(-6, a), this.yAt(a)); g.lineTo(this.xAt(6, a), this.yAt(a));
    g.moveTo(this.xAt(-6, b), this.yAt(b)); g.lineTo(this.xAt(6, b), this.yAt(b));
    g.stroke();
    g.lineWidth = 3;
    g.beginPath(); g.moveTo(this.xAt(-6, 1), this.yJ); g.lineTo(this.xAt(6, 1), this.yJ); g.stroke();
    g.restore();
    g.strokeStyle = 'rgba(255,190,240,0.45)';
    g.lineWidth = 1;
    g.beginPath();
    for (let l = -4; l <= 4; l += 2) { g.moveTo(this.xAt(l, a), this.yAt(a)); g.lineTo(this.xAt(l, b), this.yAt(b)); }
    g.stroke();
  }

  drawHolds(t) {
    const g = this.g, A = this.preempt;
    const tMax = t + A;
    g.save();
    for (const h of this.chart.holds) {
      if (h.t1 < t || h.t0 > tMax) continue;
      const a = Math.max(h.t0, t), b = Math.min(h.t1, tMax);
      if (b < a) continue;
      const steps = Math.max(3, Math.min(28, Math.ceil((b - a) / A * 28) + 2));
      const L = [], R = [];
      for (let i = 0; i <= steps; i++) {
        const tt = a + (b - a) * i / steps;
        const p = holdAt(h, tt);
        const s = this.sAt((tt - t) / A), y = this.yAt(s);
        L.push(this.xAt(p.lane - p.size, s), y);
        R.push(this.xAt(p.lane + p.size, s), y);
      }
      const path = () => {
        g.beginPath();
        g.moveTo(L[0], L[1]);
        for (let i = 2; i < L.length; i += 2) g.lineTo(L[i], L[i + 1]);
        for (let i = R.length - 2; i >= 0; i -= 2) g.lineTo(R[i], R[i + 1]);
        g.closePath();
      };
      const rgb = h.crit ? RGB.crit : RGB.slide;
      const al = h.alpha * (h.guide ? 0.35 : 1);
      // body
      g.globalCompositeOperation = 'source-over';
      const yTop = L[L.length - 1], yBot = L[1];
      const bg = g.createLinearGradient(0, yTop, 0, yBot);
      bg.addColorStop(0, `rgba(${rgb},${0.62 * al})`);
      bg.addColorStop(1, `rgba(${rgb},${(h.held ? 0.95 : 0.85) * al})`);
      g.fillStyle = bg;
      path(); g.fill();
      // additive sheen in the middle
      if (!h.guide) {
        g.globalCompositeOperation = 'lighter';
        g.fillStyle = `rgba(255,255,255,${h.held ? 0.38 : 0.24})`;
        g.beginPath();
        for (let i = 0; i < L.length; i += 2) {
          const xm = (L[i] + R[i]) / 2, hw = (R[i] - L[i]) * 0.22;
          if (i === 0) g.moveTo(xm - hw, L[i + 1]); else g.lineTo(xm - hw, L[i + 1]);
        }
        for (let i = L.length - 2; i >= 0; i -= 2) {
          const xm = (L[i] + R[i]) / 2, hw = (R[i] - L[i]) * 0.22;
          g.lineTo(xm + hw, L[i + 1]);
        }
        g.closePath(); g.fill();
      }
      g.globalCompositeOperation = 'source-over';
      // bright side rails so the hold's shape reads clearly
      if (!h.guide) {
        g.strokeStyle = `rgba(255,255,255,${0.6 * al})`;
        g.lineWidth = Math.max(1.5, this.lu * 0.04);
        g.shadowColor = `rgba(${rgb},0.9)`; g.shadowBlur = 8;
        for (const side of [L, R]) {
          g.beginPath(); g.moveTo(side[0], side[1]);
          for (let i = 2; i < side.length; i += 2) g.lineTo(side[i], side[i + 1]);
          g.stroke();
        }
        g.shadowBlur = 0;
      }
      // sliding head pinned to the judgement line while the slide is live
      if (!h.guide && h.t0 <= t && t <= h.t1) {
        const p = holdAt(h, t);
        this.noteBar(p.lane, p.size, 1, h.crit ? COL.crit : COL.slide, h.held ? 1 : 0.75);
        if (h.held && Math.random() < 0.5) {
          this.effects.push({ lane: p.lane + (Math.random() - 0.5) * p.size * 1.6, size: 0.3, at: performance.now(), kind: 'spark', crit: h.crit, vx: (Math.random() - 0.5) * 2 });
        }
      }
    }
    g.restore();
  }

  drawSims(t) {
    const g = this.g, A = this.preempt, sims = this.chart.sims;
    while (this.simHead < sims.length && sims[this.simHead].t < t - 0.3) this.simHead++;
    for (let i = this.simHead; i < sims.length; i++) {
      const sm = sims[i];
      if (sm.t > t + A) break;
      if (sm.a.judged || sm.b.judged) continue;
      const s = this.sAt((sm.t - t) / A), y = this.yAt(s);
      const [l, r] = sm.a.lane < sm.b.lane ? [sm.a, sm.b] : [sm.b, sm.a];
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = Math.max(1, this.depth * NOTE_H * 0.35 * s);
      g.beginPath();
      g.moveTo(this.xAt(l.lane, s), y);
      g.lineTo(this.xAt(r.lane, s), y);
      g.stroke();
    }
  }

  drawFinish(now, sc, font) {
    const g = this.g, r = this.result();
    const label = this.auto ? 'AUTO PLAY' : r.ap ? 'ALL PERFECT!' : r.fc ? 'FULL COMBO!' : 'CLEAR!';
    const age = (now - this.endAt) / 1000;
    const k = Math.min(1, age / 0.35), e = 1 - Math.pow(1 - k, 3);
    const y = this.H * 0.42;
    g.save();
    // light band
    g.globalAlpha = Math.min(1, age * 3);
    const bh = 90 * sc;
    const bg = g.createLinearGradient(0, y - bh, 0, y + bh);
    bg.addColorStop(0, 'rgba(255,255,255,0)'); bg.addColorStop(0.5, 'rgba(255,255,255,0.22)'); bg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = bg;
    g.fillRect(0, y - bh, this.W * e, bh * 2);
    g.translate(this.cx, y + 22 * sc);
    const s = 1.6 - 0.6 * e;
    g.scale(s, s);
    g.textAlign = 'center';
    g.font = font(900, 64);
    const gr = g.createLinearGradient(-260 * sc, -50 * sc, 260 * sc, 0);
    if (r.ap && !this.auto) { gr.addColorStop(0, '#fff6c8'); gr.addColorStop(0.35, '#ffc531'); gr.addColorStop(0.65, '#ff8fd0'); gr.addColorStop(1, '#9fd8ff'); }
    else { gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.5, '#ffd6f2'); gr.addColorStop(1, '#c9b8ff'); }
    g.lineWidth = 8 * sc;
    g.strokeStyle = 'rgba(40,20,100,0.55)';
    g.strokeText(label, 0, 0);
    g.fillStyle = gr;
    g.fillText(label, 0, 0);
    g.restore();
    // sparkles
    if (age < 1.6 && Math.random() < 0.6) {
      this.effects.push({ lane: (Math.random() - 0.5) * 12, size: 0.3, at: now, kind: 'spark', crit: r.ap, vx: (Math.random() - 0.5) * 3 });
    }
  }

  // Sekai/Sonolus-style note: flat slab, white rim, darker end pieces, light centre stripe.
  noteBar(lane, size, s, col, alpha = 1, slim = false) {
    const g = this.g;
    const hh = NOTE_T * (slim ? 0.6 : 1);
    const st = s * (1 - hh), sb = s * (1 + hh);
    const l0 = lane - size + 0.06, l1 = lane + size - 0.06;
    const yt = this.yAt(st), yb = this.yAt(sb), h = yb - yt;
    const xtl = this.xAt(l0, st), xtr = this.xAt(l1, st), xbl = this.xAt(l0, sb), xbr = this.xAt(l1, sb);
    const r = Math.min(h * 0.45, (xbr - xbl) / 4);
    const shape = (inset = 0) => {
      const a = yt + inset, b = yb - inset, tl = xtl + inset, tr = xtr - inset, bl = xbl + inset, br = xbr - inset;
      const rr = Math.max(0, r - inset);
      g.beginPath();
      g.moveTo(tl + rr, a); g.lineTo(tr - rr, a);
      g.quadraticCurveTo(tr, a, (tr + br) / 2, (a + b) / 2);
      g.quadraticCurveTo(br, b, br - rr, b);
      g.lineTo(bl + rr, b);
      g.quadraticCurveTo(bl, b, (tl + bl) / 2, (a + b) / 2);
      g.quadraticCurveTo(tl, a, tl + rr, a);
      g.closePath();
    };
    g.globalAlpha = alpha;
    // white rim
    shape(); g.fillStyle = '#ffffff'; g.fill();
    // coloured body
    const rim = Math.max(1.2, h * 0.13);
    shape(rim);
    const grd = g.createLinearGradient(0, yt, 0, yb);
    grd.addColorStop(0, col[0]); grd.addColorStop(0.5, col[1]); grd.addColorStop(1, col[2]);
    g.fillStyle = grd; g.fill();
    g.save(); g.clip();
    const w = xbr - xbl, cap = Math.min(w * 0.16, this.lu * 0.42 * s);
    // darker end pieces with a white seam
    g.fillStyle = 'rgba(0,0,40,0.22)';
    g.fillRect(xbl - 2, yt, cap + 2, h); g.fillRect(xbr - cap, yt, cap + 2, h);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    const seam = Math.max(1, h * 0.08);
    g.fillRect(xbl + cap - seam / 2, yt + h * 0.22, seam, h * 0.56);
    g.fillRect(xbr - cap - seam / 2, yt + h * 0.22, seam, h * 0.56);
    // centre stripe
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillRect(xbl + cap + seam * 2, yt + h * 0.42, Math.max(0, w - (cap + seam * 2) * 2), Math.max(1, h * 0.16));
    g.restore();
    g.globalAlpha = 1;
  }

  // Stacked chevrons above flick notes, leaning with the flick direction.
  arrow(n, s) {
    const g = this.g, y = this.yAt(s * (1 - NOTE_T)), x = this.xAt(n.lane, s);
    const up = n.dir < 3;
    const lean = n.dir === 1 || n.dir === 4 ? -1 : n.dir === 2 || n.dir === 5 ? 1 : 0;
    const w = this.lu * s * Math.min(2.4, 0.9 + n.size * 0.35);
    const hgt = this.depth * NOTE_H * 2.2 * s;
    const sign = up ? -1 : 1;
    const bob = (Math.sin(performance.now() / 90) + 1) * 0.08 * hgt;
    for (let k = 0; k < 2; k++) {
      const base = y + sign * (hgt * 0.15 + k * hgt * 0.55 + bob);
      g.fillStyle = k ? (n.crit ? 'rgba(255,230,120,0.75)' : 'rgba(255,140,190,0.75)') : (n.crit ? '#ffe27a' : '#ff6f9f');
      g.strokeStyle = 'rgba(255,255,255,0.95)';
      g.lineWidth = Math.max(1, 1.6 * s);
      const tipX = x + lean * w * 0.45, tipY = base + sign * hgt * 0.8;
      g.beginPath();
      g.moveTo(x - w / 2, base);
      g.lineTo(tipX, tipY);
      g.lineTo(x + w / 2, base);
      g.lineTo(tipX * 0.5 + x * 0.5, base + sign * hgt * 0.25);
      g.closePath();
      g.fill(); g.stroke();
    }
  }

  diamond(lane, s, col, k = 0.42) {
    const g = this.g, y = this.yAt(s), x = this.xAt(lane, s);
    const rx = this.lu * k * s, ry = this.depth * NOTE_H * 1.3 * s;
    g.fillStyle = col[1];
    g.strokeStyle = '#fff';
    g.lineWidth = Math.max(1, 1.6 * s);
    g.beginPath();
    g.moveTo(x, y - ry); g.lineTo(x + rx, y); g.lineTo(x, y + ry); g.lineTo(x - rx, y); g.closePath();
    g.fill(); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.beginPath();
    g.moveTo(x, y - ry * 0.45); g.lineTo(x + rx * 0.45, y); g.lineTo(x, y + ry * 0.45); g.lineTo(x - rx * 0.45, y); g.closePath();
    g.fill();
  }

  drawNotes(t) {
    const A = this.preempt, notes = this.chart.notes;
    let end = this.head;
    while (end < notes.length && notes[end].t <= t + A) end++;
    for (let i = end - 1; i >= this.head; i--) {
      const n = notes[i];
      if (n.judged) continue;
      const d = (n.t - t) / A;
      if (d < -0.12) continue;
      const s = this.sAt(d);
      if (n.type === 'tick') { this.diamond(n.lane, s, n.crit ? COL.crit : COL.slide); continue; }
      let col;
      if (n.type === 'damage') col = COL.damage;
      else if (n.crit) col = COL.crit;
      else if (n.flick) col = COL.flick;
      else if (n.type === 'tap' && !n.head) col = COL.tap;
      else col = COL.slide;
      if (n.type === 'trace') {
        this.noteBar(n.lane, n.size, s, col, 1, true);
        this.diamond(n.lane, s, col, 0.3);
      } else {
        this.noteBar(n.lane, n.size, s, col, 1);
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
      const life = e.kind === 'spark' ? 0.35 : e.small ? 0.25 : 0.5;
      if (age > life) continue;
      keep.push(e);
      const k = age / life, inv = 1 - k;
      const rgb = e.kind === 'spark' ? (e.crit ? RGB.crit : RGB.slide) : RGB[e.kind] || RGB.tap;
      const x = this.xAt(e.lane, 1), y = this.yJ;
      if (e.kind === 'spark') {
        g.fillStyle = `rgba(${rgb},${inv * 0.9})`;
        const sx = this.xAt(e.lane + (e.vx || 0) * k, 1), sy = y - k * this.depth * 0.18;
        g.beginPath(); g.arc(sx, sy, 1.5 + 2.5 * inv, 0, Math.PI * 2); g.fill();
        continue;
      }
      const l0 = e.lane - e.size, l1 = e.lane + e.size;
      if (!e.small) {
        // light column rising up the lane
        const top = 1 - (0.75 + 0.1 * k);
        const lg = g.createLinearGradient(0, this.yJ, 0, this.yAt(top));
        lg.addColorStop(0, `rgba(${rgb},${0.75 * inv})`);
        lg.addColorStop(0.5, `rgba(${rgb},${0.3 * inv})`);
        lg.addColorStop(1, `rgba(${rgb},0)`);
        g.fillStyle = lg;
        const shrink = e.size * 0.1 * k - 0.15;
        this.quad(l0 + shrink, l1 - shrink, top, 1);
        g.fill();
      }
      // diamond flash on the line
      const rx = (e.size * this.lu * 0.75 + this.lu * 0.6) * (0.6 + k * (e.small ? 0.4 : 0.8));
      const ry = this.depth * NOTE_H * (2.2 + k * 2.4) * (e.small ? 0.6 : 1);
      g.fillStyle = `rgba(${rgb},${0.35 * inv})`;
      g.strokeStyle = `rgba(255,255,255,${0.85 * inv})`;
      g.lineWidth = 2 * inv + 0.5;
      g.beginPath();
      g.moveTo(x, y - ry); g.lineTo(x + rx, y); g.lineTo(x, y + ry); g.lineTo(x - rx, y); g.closePath();
      g.fill(); g.stroke();
      // big diamond outline that grows out from the hit (Sekai-style)
      if (!e.small) {
        const big = 0.5 + k * 0.7;
        const brx = (this.lu * (1.6 + e.size * 0.6)) * big, bry = this.depth * 0.26 * big;
        g.strokeStyle = `rgba(${rgb},${0.9 * inv})`;
        g.lineWidth = 3 * inv + 1;
        g.beginPath();
        g.moveTo(x, y - bry); g.lineTo(x + brx, y); g.lineTo(x, y + bry); g.lineTo(x - brx, y); g.closePath();
        g.stroke();
        g.strokeStyle = `rgba(255,255,255,${0.7 * inv})`;
        g.lineWidth = 1.2;
        g.stroke();
      }
      // core burst
      const rg = g.createRadialGradient(x, y, 0, x, y, rx * 0.8);
      rg.addColorStop(0, `rgba(255,255,255,${0.75 * inv})`);
      rg.addColorStop(0.4, `rgba(${rgb},${0.45 * inv})`);
      rg.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = rg;
      g.beginPath(); g.ellipse(x, y, rx * 0.8, ry * 0.9, 0, 0, Math.PI * 2); g.fill();
      // flick streak
      if (e.flick && !e.small) {
        const sign = e.dir >= 3 ? 1 : -1;
        const lean = e.dir === 1 || e.dir === 4 ? -1 : e.dir === 2 || e.dir === 5 ? 1 : 0;
        g.strokeStyle = `rgba(255,255,255,${0.8 * inv})`;
        g.lineWidth = 3 * inv + 1;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + lean * this.lu * 2 * k, y + sign * this.depth * 0.3 * (0.3 + k));
        g.stroke();
      }
    }
    this.effects = keep;
    g.restore();
  }

  drawHud(t) {
    const g = this.g, W = this.W, H = this.H, s = this.stats;
    const sc = Math.max(0.7, Math.min(W / 1180, H / 820) * 1.1);
    const font = (w, px, it = true) => `${it ? 'italic ' : ''}${w} ${Math.round(px * sc)}px "Avenir Next", "Segoe UI", system-ui, sans-serif`;
    const now = performance.now();

    // combo, right of the stage
    if (s.combo >= 3) {
      const cx = Math.min(W - 70 * sc, this.cx + this.lu * 6 * 0.78 + 40 * sc);
      const pop = 1 + Math.max(0, 1 - (now - this.comboPop) / 120) * 0.12;
      g.textAlign = 'center';
      g.font = font(800, 15);
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillText(this.auto ? 'AUTO' : 'COMBO', cx, H * 0.39);
      g.save();
      g.translate(cx, H * 0.39 + 52 * sc);
      g.scale(pop, pop);
      g.font = font(900, 58);
      g.lineWidth = 6 * sc;
      g.strokeStyle = 'rgba(40,20,90,0.45)';
      g.strokeText(String(s.combo), 0, 0);
      const cg = g.createLinearGradient(0, -46 * sc, 0, 0);
      cg.addColorStop(0, '#ffffff');
      cg.addColorStop(1, s.miss + s.good + s.bad === 0 ? '#ffd6f2' : '#d8e6ff');
      g.fillStyle = cg;
      g.fillText(String(s.combo), 0, 0);
      g.restore();
    }

    // judgement word, just above the line
    const j = this.lastJudge;
    if (j) {
      const age = (now - j.at) / 1000;
      if (age < 0.6) {
        const pop = 1 + Math.max(0, 0.08 - age) * 3;
        g.save();
        g.translate(this.cx, this.yJ - this.depth * 0.2);
        g.scale(pop, pop);
        g.textAlign = 'center';
        g.globalAlpha = age > 0.45 ? (0.6 - age) / 0.15 : 1;
        g.font = font(900, 30);
        const st = JUDGE_STYLE[j.result] || JUDGE_STYLE.miss;
        const jg = g.createLinearGradient(-90 * sc, -24 * sc, 90 * sc, 4 * sc);
        st.forEach((c, i) => jg.addColorStop(i / Math.max(1, st.length - 1), c));
        g.lineWidth = 5 * sc;
        g.strokeStyle = 'rgba(30,16,70,0.55)';
        g.strokeText(j.result.toUpperCase(), 0, 0);
        g.fillStyle = jg;
        g.fillText(j.result.toUpperCase(), 0, 0);
        if (j.early) {
          g.font = font(800, 12, false);
          g.fillStyle = j.early === 'FAST' ? '#9fdcff' : '#ffb19f';
          g.fillText(j.early, 0, 18 * sc);
        }
        g.restore();
      }
    }

    // score panel, top left
    const score = this.score();
    this.scoreShown += (score - this.scoreShown) * 0.25;
    const px = 76 * sc, py = 16 * sc;
    const rank = score >= 950000 ? 'S' : score >= 850000 ? 'A' : score >= 700000 ? 'B' : score >= 500000 ? 'C' : 'D';
    g.fillStyle = 'rgba(20,14,60,0.55)';
    g.fillRect(px, py, 44 * sc, 44 * sc);
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5;
    g.strokeRect(px, py, 44 * sc, 44 * sc);
    g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = font(900, 30, false);
    g.fillText(rank, px + 22 * sc, py + 33 * sc);
    const bx = px + 52 * sc, bw = Math.min(260 * sc, W * 0.26);
    g.textAlign = 'left';
    g.font = font(800, 10, false); g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillText('SCORE', bx, py + 10 * sc);
    g.fillStyle = 'rgba(10,8,40,0.55)'; g.fillRect(bx, py + 14 * sc, bw, 8 * sc);
    const sg = g.createLinearGradient(bx, 0, bx + bw, 0);
    sg.addColorStop(0, '#6ff2ff'); sg.addColorStop(1, '#c58bff');
    g.fillStyle = sg; g.fillRect(bx, py + 14 * sc, bw * Math.min(1, this.scoreShown / 1000000), 8 * sc);
    g.fillStyle = 'rgba(255,255,255,0.7)';
    for (const m of [0.5, 0.7, 0.85, 0.95]) g.fillRect(bx + bw * m - 1, py + 12 * sc, 2, 12 * sc);
    g.font = font(800, 18, false); g.fillStyle = '#fff';
    const shown = String(Math.round(this.scoreShown)).padStart(8, '0');
    g.fillText(shown, bx, py + 42 * sc);
    if (now - this.scoreGainAt < 700) {
      g.font = font(700, 11, false); g.fillStyle = 'rgba(200,240,255,0.9)';
      g.fillText('+' + this.scoreGain, bx + g.measureText(shown).width * 1.7 + 8, py + 41 * sc);
    }
    // progress
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, 0, W, 3);
    g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(0, 0, W * Math.max(0, Math.min(1, t / Math.max(1, this.songLen))), 3);

    // life, top right (pause button sits right of it)
    const lw = Math.min(170 * sc, W * 0.18), lx = W - 74 * sc - lw, ly = py + 6 * sc;
    g.font = font(800, 10, false); g.fillStyle = 'rgba(255,255,255,0.85)';
    g.textAlign = 'left'; g.fillText('LIFE', lx, ly + 4 * sc);
    g.textAlign = 'right'; g.font = font(800, 13, false); g.fillStyle = '#fff';
    g.fillText(String(this.life), lx + lw, ly + 5 * sc);
    g.fillStyle = 'rgba(10,8,40,0.55)'; g.fillRect(lx, ly + 10 * sc, lw, 8 * sc);
    g.fillStyle = this.life > 300 ? '#7cf5a0' : '#ff7a8a';
    g.fillRect(lx, ly + 10 * sc, lw * this.life / 1000, 8 * sc);

    if (this.endAt) this.drawFinish(now, sc, font);
    if (t < -0.2) {
      g.textAlign = 'center';
      g.fillStyle = `rgba(255,255,255,${Math.min(1, -t)})`;
      g.font = font(800, 20);
      g.fillText(this.auto ? 'AUTO PLAY' : 'READY', this.cx, this.yJ - this.depth * 0.35);
    }
  }
}
