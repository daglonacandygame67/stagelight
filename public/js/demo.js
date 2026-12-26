// Built-in demo: an original synth track + a hand-made chart in Sekai-style LevelData,
// so the game can be tried with no server and no network.

const BPM = 140, BARS = 34;

export function demoLevel() {
  const ents = [];
  let id = 0;
  const add = (archetype, data) => {
    const name = String(id++);
    ents.push({ archetype, name, data: Object.entries(data).map(([k, v]) => (v && v.ref ? { name: k, ref: v.ref } : { name: k, value: v })) });
    return name;
  };
  add('Initialization', {});
  add('#BPM_CHANGE', { '#BEAT': 0, '#BPM': BPM });
  const note = (arch, beat, lane, size, extra = {}) =>
    add(arch, { '#BEAT': beat, lane, size, direction: 0, connectorEase: 1, segmentKind: /Critical/.test(arch) ? 2 : 1, ...extra });
  const slide = (crit, pts) => {
    // pts: [beat, lane, size, kind('head'|'tick'|'tail'|'flick'|'anchor'), ease]
    const N = crit ? 'Critical' : 'Normal';
    const names = pts.map(([b, l, s, k, e]) => {
      const arch = k === 'head' ? `${N}HeadTapNote` : k === 'tick' ? `${N}TickNote` : k === 'tail' ? `${N}TailReleaseNote` : k === 'flick' ? `${N}TailFlickNote` : 'AnchorNote';
      return note(arch, b, l, s, { connectorEase: e || 1, segmentKind: crit ? 2 : 1 });
    });
    for (let i = 1; i < names.length; i++) add('Connector', { head: { ref: names[i - 1] }, tail: { ref: names[i] } });
  };

  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lanePick = (size) => Math.round((rnd() * (12 - size * 2) - (6 - size)) * 2) / 2;

  for (let bar = 2; bar < BARS - 1; bar++) {
    const b0 = bar * 4;
    const sec = Math.floor((bar - 2) / 4);
    switch (sec) {
      case 0: // gentle taps
        for (let k = 0; k < 4; k++) note(k === 0 && bar % 2 === 0 ? 'CriticalTapNote' : 'NormalTapNote', b0 + k, k % 2 ? 2.5 : -2.5, 1.5);
        break;
      case 1: // slides + taps
        if (bar % 2 === 0) slide(false, [[b0, -4, 1.5, 'head', 3], [b0 + 2, 0, 1.5, 'tick'], [b0 + 3.5, 3.5, 1.5, 'tail']]);
        else for (let k = 0; k < 4; k++) note('NormalTapNote', b0 + k, [3, 1, -1, -3][k], 1.5);
        break;
      case 2: // flicks and trace sweeps
        for (let k = 0; k < 6; k++) note('NormalTraceNote', b0 + k * 0.5, -5 + k * 2, 1);
        note(bar % 2 ? 'CriticalFlickNote' : 'NormalFlickNote', b0 + 3, bar % 2 ? 3 : -3, 2, { direction: bar % 2 ? 2 : 1 });
        break;
      case 3: { // doubles (sim lines appear automatically)
        for (let k = 0; k < 4; k++) {
          const l = 1.5 + (k % 2) * 2;
          note('NormalTapNote', b0 + k, -l, 1.5);
          note('NormalTapNote', b0 + k, l, 1.5);
        }
        break;
      }
      case 4: // eighth-note stream
        for (let k = 0; k < 8; k++) note('NormalTapNote', b0 + k * 0.5, lanePick(1.5), 1.5);
        break;
      case 5: // long critical slide ending in a flick
        if (bar % 2 === 0) slide(true, [[b0, 0, 2, 'head', 4], [b0 + 2, -3, 2, 'tick', 4], [b0 + 4, 3, 2, 'tick', 4], [b0 + 7, 0, 2.5, 'flick']]);
        else { note('NormalTapNote', b0 + 1, -4.5, 1.5); note('NormalTapNote', b0 + 2, 4.5, 1.5); }
        break;
      case 6: // flick pairs + taps
        note('NormalTapNote', b0, -3, 2); note('NormalTapNote', b0 + 1, 3, 2);
        note('NormalFlickNote', b0 + 2, -3, 2, { direction: 1 }); note('NormalFlickNote', b0 + 2, 3, 2, { direction: 2 });
        note('CriticalTapNote', b0 + 3, 0, 3);
        break;
      default: // finale
        for (let k = 0; k < 4; k++) note('NormalTapNote', b0 + k, lanePick(2), 2);
    }
  }
  note('CriticalFlickNote', (BARS - 1) * 4, 0, 6);
  return { bgmOffset: 0, entities: ents };
}

// Original little synthwave loop, rendered straight into an AudioBuffer.
export function demoMusic(ctx) {
  const sr = ctx.sampleRate, beat = 60 / BPM;
  const len = Math.ceil((BARS * 4 + 2) * beat * sr);
  const buf = ctx.createBuffer(2, len, sr);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
  const hz = m => 440 * 2 ** ((m - 69) / 12);
  const addAt = (start, dur, fn, gl = 1, gr = 1) => {
    const s0 = Math.floor(start * sr), n = Math.floor(dur * sr);
    for (let i = 0; i < n && s0 + i < len; i++) {
      const v = fn(i / sr);
      L[s0 + i] += v * gl; R[s0 + i] += v * gr;
    }
  };
  let noise = 1;
  const rnd = () => ((noise = (noise * 48271) % 2147483647) / 1073741823.5 - 1);
  for (let bar = 0; bar < BARS; bar++) {
    const ch = chords[bar % 4];
    const tb = bar * 4 * beat;
    const full = bar >= 2 && bar < BARS - 1;
    // pad
    addAt(tb, 4 * beat, t => {
      const env = Math.min(1, t * 4) * Math.min(1, (4 * beat - t) * 4);
      let v = 0;
      for (const m of ch) v += Math.sin(2 * Math.PI * hz(m) * t) + 0.3 * Math.sin(2 * Math.PI * hz(m) * 2.003 * t);
      return v * 0.035 * env;
    }, 0.9, 1);
    if (!full) continue;
    for (let k = 0; k < 4; k++) {
      const tk = tb + k * beat;
      // kick
      addAt(tk, 0.25, t => Math.sin(2 * Math.PI * (50 + 110 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9) * 0.55);
      // snare on 2 & 4
      if (k % 2 === 1) addAt(tk, 0.2, t => (rnd() * 0.5 + Math.sin(2 * Math.PI * 190 * t) * 0.3) * Math.exp(-t * 18) * 0.4);
      // hats on off-beats
      addAt(tk + beat / 2, 0.05, t => rnd() * Math.exp(-t * 90) * 0.12, 0.7, 1);
      // bass (eighths)
      for (let e = 0; e < 2; e++) {
        const f = hz(ch[0] - 24);
        addAt(tk + e * beat / 2, beat / 2 * 0.9, t => {
          const ph = (f * t) % 1;
          return (ph < 0.5 ? 1 : -1) * 0.09 * Math.exp(-t * 4);
        });
      }
      // arp (sixteenths)
      for (let q = 0; q < 4; q++) {
        const m = ch[(k * 4 + q) % 3] + 12 + ((k * 4 + q) % 6 === 5 ? 12 : 0);
        const f = hz(m);
        addAt(tk + q * beat / 4, beat / 4, t => {
          const ph = (f * t) % 1;
          return (Math.abs(ph * 4 - 2) - 1) * 0.06 * Math.exp(-t * 14);
        }, q % 2 ? 0.6 : 1, q % 2 ? 1 : 0.6);
      }
    }
  }
  // soft limiter
  for (let i = 0; i < len; i++) { L[i] = Math.tanh(L[i] * 1.2); R[i] = Math.tanh(R[i] * 1.2); }
  return { kind: 'buffer', buf, duration: buf.duration };
}
