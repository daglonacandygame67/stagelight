// Audio: one AudioContext for music + hit sounds, unlocked on the first tap (iOS rule).
import { fetchBytes } from './sonolus.js';

const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=';

export class Sound {
  constructor() {
    this.ctx = null;
    this.el = null;
    this.sfxOn = true;
    this.lastSfx = {};
  }

  // Must be called inside a tap/click handler.
  unlock() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { }
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.music = this.ctx.createGain();
      this.music.gain.value = 0.9;
      this.music.connect(this.ctx.destination);
      this.sfx = this.ctx.createGain();
      this.sfx.gain.value = 0.55;
      this.sfx.connect(this.ctx.destination);
      this.buildSfx();
    }
    if (this.ctx.state !== 'running') this.ctx.resume();
    const b = this.ctx.createBuffer(1, 1, 22050);
    const s = this.ctx.createBufferSource();
    s.buffer = b; s.connect(this.ctx.destination); s.start(0);
    // Bless one <audio> element too, for songs we can only stream.
    if (!this.el) {
      this.el = new Audio();
      this.el.playsInline = true;
      this.el.setAttribute('playsinline', '');
      this.el.src = SILENT_WAV;
      const p = this.el.play();
      if (p && p.catch) p.catch(() => { });
    }
  }

  buildSfx() {
    const sr = this.ctx.sampleRate;
    const make = (dur, fn) => {
      const n = Math.floor(sr * dur);
      const buf = this.ctx.createBuffer(1, n, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = fn(i / sr, i / n);
      return buf;
    };
    const rnd = () => Math.random() * 2 - 1;
    // tiny biquad band-pass so the noise sounds like a drum hit, not static
    const bp = (freq, q) => {
      const w = 2 * Math.PI * freq / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al;
      const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      return x => { const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
    };
    // clap/snap: three quick noise bursts, then a short tail, plus a tight pitched click for the "tick"
    const clap = () => {
      const f1 = bp(2300, 1.1), f2 = bp(5200, 0.9);
      return (t) => {
        const bursts = t < 0.018 ? Math.exp(-((t % 0.006) * 900)) : Math.exp(-(t - 0.018) * 70);
        const n = rnd();
        const click = Math.sin(2 * Math.PI * (1900 - 9000 * Math.min(t, 0.012)) * t) * Math.exp(-t * 260);
        return (f1(n) * 1.6 + f2(n) * 0.9) * bursts + click * 0.55;
      };
    };
    const tapFn = clap();
    const critTap = clap();
    const sw = bp(1500, 0.8);
    const tk = bp(3600, 2.5), tr = bp(4400, 2.5);
    const bell = t => (Math.sin(2 * Math.PI * 2637 * t) * 0.5 + Math.sin(2 * Math.PI * 3951 * t) * 0.35 + Math.sin(2 * Math.PI * 5274 * t) * 0.18) * Math.exp(-t * 14);
    this.buf = {
      tap: make(0.11, t => tapFn(t) * 0.9),
      crit: make(0.32, t => critTap(t) * 0.75 + bell(t) * 0.42),
      flick: make(0.16, (t, p) => {
        // swoosh: band sweeps upward while the noise swells and fades
        const f = 1200 + 5200 * p;
        const w = 2 * Math.PI * f / sr;
        sw.k = (sw.k || 0) + w;
        const env = Math.sin(Math.PI * Math.min(1, p * 2.2)) * Math.exp(-t * 9);
        const click = Math.sin(2 * Math.PI * 2100 * t) * Math.exp(-t * 200);
        return sw(rnd()) * 1.9 * env + Math.sin(sw.k) * 0.18 * env + click * 0.5;
      }),
      tick: make(0.045, t => (tk(rnd()) * 1.2 + Math.sin(2 * Math.PI * 2600 * t) * 0.3) * Math.exp(-t * 110)),
      trace: make(0.035, t => (tr(rnd()) * 0.8 + Math.sin(2 * Math.PI * 3300 * t) * 0.18) * Math.exp(-t * 140)),
    };
    // normalise every sound to the same peak so none of them pops out
    for (const [k, b] of Object.entries(this.buf)) {
      const d = b.getChannelData(0); let m = 0;
      for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
      const target = { tap: 0.8, crit: 0.85, flick: 0.75, tick: 0.45, trace: 0.35 }[k];
      if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= target / m;
    }
  }

  play(name) {
    if (!this.sfxOn || !this.ctx || !this.buf) return;
    const now = this.ctx.currentTime;
    if (this.lastSfx[name] && now - this.lastSfx[name] < 0.018) return;
    this.lastSfx[name] = now;
    const s = this.ctx.createBufferSource();
    s.buffer = this.buf[name] || this.buf.tap;
    s.connect(this.sfx);
    s.start(0);
  }

  // Load a song: decode it with Web Audio if we can read the bytes,
  // otherwise stream it with the blessed <audio> element.
  async loadMusic(url, onStatus) {
    if (!url) return null;
    try {
      onStatus && onStatus('Downloading music…');
      const ab = await fetchBytes(url);
      onStatus && onStatus('Decoding music…');
      const buf = await new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej));
      return { kind: 'buffer', buf, duration: buf.duration };
    } catch (e) {
      console.warn('Web Audio load failed, streaming instead', e);
      onStatus && onStatus('Streaming music…');
      const el = this.el || new Audio();
      el.pause();
      el.src = url;
      el.preload = 'auto';
      el.load();
      await new Promise((res, rej) => {
        const done = () => { cleanup(); res(); };
        const fail = () => { cleanup(); rej(new Error('Could not load the music for this level.')); };
        const timer = setTimeout(done, 15000);
        function cleanup() { clearTimeout(timer); el.removeEventListener('canplaythrough', done); el.removeEventListener('error', fail); }
        el.addEventListener('canplaythrough', done);
        el.addEventListener('error', fail);
      });
      return { kind: 'element', el, duration: el.duration || 0 };
    }
  }
}

// Song clock: returns the music position in seconds (negative during the lead-in).
export class Clock {
  constructor(sound, track, lead) {
    this.sound = sound; this.track = track; this.lead = lead;
    this.ctx = sound.ctx;
    this.last = -Infinity;
    this.paused = false;
  }
  perf() { return performance.now() / 1000; }
  ctxNow() {
    const c = this.ctx;
    let t = c.currentTime;
    if (c.getOutputTimestamp) {
      const ts = c.getOutputTimestamp();
      if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
        t = ts.contextTime + Math.min(0.1, (performance.now() - ts.performanceTime) / 1000);
      }
    } else if (c.outputLatency) {
      t -= c.outputLatency;
    }
    return t;
  }
  start() {
    const tr = this.track;
    if (tr && tr.kind === 'buffer') {
      this.src = this.ctx.createBufferSource();
      this.src.buffer = tr.buf;
      this.src.connect(this.sound.music);
      this.t0 = this.ctx.currentTime + this.lead;
      this.src.start(this.t0);
      this.mode = 'ctx';
    } else {
      this.mode = 'perf';
      this.perf0 = this.perf() + this.lead;
      this.started = false;
      this.lastSync = 0;
    }
  }
  time() {
    if (this.paused) return this.frozen;
    let t;
    if (this.mode === 'ctx') {
      t = this.ctxNow() - this.t0;
    } else {
      t = this.perf() - this.perf0;
      const el = this.track && this.track.el;
      if (el) {
        if (!this.started && t >= 0) {
          this.started = true;
          try { el.currentTime = Math.max(0, t); } catch { }
          const p = el.play(); if (p && p.catch) p.catch(() => { });
        } else if (this.started && !el.paused && el.currentTime > 0.2) {
          const now = this.perf();
          if (now - this.lastSync > 0.25) {
            this.lastSync = now;
            const drift = t - el.currentTime;
            if (Math.abs(drift) > 0.03) { this.perf0 += drift * 0.5; t -= drift * 0.5; }
          }
        }
      }
    }
    if (t < this.last && this.last - t < 0.03) t = this.last;
    this.last = t;
    return t;
  }
  pause() {
    if (this.paused) return;
    this.frozen = this.time();
    this.paused = true;
    if (this.mode === 'ctx') this.ctx.suspend();
    else if (this.track && this.track.el) this.track.el.pause();
  }
  resume() {
    if (!this.paused) return;
    if (this.mode === 'ctx') {
      this.ctx.resume();
    } else {
      this.perf0 = this.perf() - this.frozen;
      if (this.started && this.track && this.track.el) { const p = this.track.el.play(); if (p && p.catch) p.catch(() => { }); }
    }
    this.last = -Infinity;
    this.paused = false;
  }
  stop() {
    try { if (this.src) this.src.stop(); } catch { }
    if (this.src) this.src.disconnect();
    if (this.track && this.track.el) this.track.el.pause();
    if (this.ctx.state !== 'running') this.ctx.resume();
  }
}
