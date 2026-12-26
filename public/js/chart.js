// Turns Sonolus LevelData (Project Sekai style engines: pjsekai, Next SEKAI, Next RUSH...)
// into a simple chart: notes, hold segments and sim lines, all in seconds.

// ---- easing (Next SEKAI EaseType ids) ----
const FAMILIES = [
  t => t * t,                                   // quad
  t => 1 - Math.cos(t * Math.PI / 2),           // sine
  t => t * t * t,                               // cubic
  t => t ** 4,                                  // quart
  t => t ** 5,                                  // quint
  t => (t <= 0 ? 0 : 2 ** (10 * t - 10)),       // expo
  t => 1 - Math.sqrt(1 - t * t),                // circ
  t => 2.70158 * t ** 3 - 1.70158 * t * t,      // back
];
export function ease(id, t) {
  t = Math.min(1, Math.max(0, t));
  if (!id || id <= 1) return t;
  const fam = FAMILIES[Math.floor((id - 2) / 4)];
  if (!fam) return t;
  const inF = fam, outF = x => 1 - fam(1 - x);
  switch ((id - 2) % 4) {
    case 0: return inF(t);
    case 1: return outF(t);
    case 2: return t < 0.5 ? inF(t * 2) / 2 : 0.5 + outF(t * 2 - 1) / 2;
    default: return t < 0.5 ? outF(t * 2) / 2 : 0.5 + inF(t * 2 - 1) / 2;
  }
}

export function holdAt(h, t) {
  const span = h.t1 - h.t0;
  const p = span > 0 ? (t - h.t0) / span : 1;
  const e = ease(h.ease, p);
  return { lane: h.l0 + (h.l1 - h.l0) * e, size: h.s0 + (h.s1 - h.s0) * e };
}

export function parseLevel(level) {
  const ents = Array.isArray(level && level.entities) ? level.entities : [];
  const recs = [];
  const byName = new Map();
  for (const e of ents) {
    const d = {};
    if (Array.isArray(e.data)) {
      for (const x of e.data) {
        if (!x || x.name == null) continue;
        d[x.name] = x.ref !== undefined ? { ref: String(x.ref) } : x.value;
      }
    }
    const r = { a: String(e.archetype || ''), d, name: e.name != null ? String(e.name) : null };
    recs.push(r);
    if (r.name != null) byName.set(r.name, r);
  }
  const ref = v => (v && v.ref != null ? byName.get(v.ref) : null);

  // ---- tempo ----
  const bpms = recs
    .filter(r => /BPM/i.test(r.a) && r.d['#BEAT'] != null && r.d['#BPM'] != null)
    .map(r => ({ beat: +r.d['#BEAT'], bpm: +r.d['#BPM'] }))
    .filter(b => b.bpm > 0)
    .sort((a, b) => a.beat - b.beat);
  if (!bpms.length || bpms[0].beat > 0) bpms.unshift({ beat: 0, bpm: bpms.length ? bpms[0].bpm : 120 });
  for (let i = 0; i < bpms.length; i++) {
    bpms[i].time = i === 0 ? 0 : bpms[i - 1].time + (bpms[i].beat - bpms[i - 1].beat) * 60 / bpms[i - 1].bpm;
  }
  const beatToTime = beat => {
    let i = bpms.length - 1;
    while (i > 0 && bpms[i].beat > beat) i--;
    return bpms[i].time + (beat - bpms[i].beat) * 60 / bpms[i].bpm;
  };

  // ---- timed points ----
  for (const r of recs) {
    if (r.d['#BEAT'] == null || /BPM|TIMESCALE|Skill|Fever|Stage|Initialization/i.test(r.a)) continue;
    r.time = beatToTime(+r.d['#BEAT']);
    if (r.d.lane != null) { r.lane = +r.d.lane; r.size = r.d.size != null ? +r.d.size : 1; }
  }

  // ---- hold segments (connectors) ----
  const holds = [];
  const holdByRec = new Map();
  for (const r of recs) {
    if (!/Connector/i.test(r.a)) continue;
    const head = ref(r.d.head), tail = ref(r.d.tail);
    if (!head || !tail || head.time == null || tail.time == null) continue;
    if (head.lane == null || tail.lane == null) continue;
    const kind = head.d.segmentKind != null ? +head.d.segmentKind : null;
    if (/Damage/i.test(r.a) || (kind != null && (kind === 3 || (kind >= 31 && kind <= 38) || kind === 53 || (kind >= 81 && kind <= 88)))) continue;
    let crit = /Critical/i.test(r.a);
    let guide = /Guide/i.test(r.a);
    if (kind != null) {
      if (kind === 2 || kind === 52 || (kind >= 21 && kind <= 28) || (kind >= 71 && kind <= 78)) crit = true;
      if (kind >= 101) guide = true;
    }
    let easeId = 1;
    if (head.d.connectorEase != null) easeId = +head.d.connectorEase;
    else if (r.d.ease != null) easeId = +r.d.ease > 0 ? 2 : +r.d.ease < 0 ? 3 : 1; // old pjsekai: 1 in, -1 out
    const alpha = head.d.segmentAlpha != null ? +head.d.segmentAlpha : 1;
    const h = {
      t0: head.time, t1: tail.time, l0: head.lane, s0: head.size, l1: tail.lane, s1: tail.size,
      ease: easeId, crit, guide, alpha: Math.max(0.15, Math.min(1, alpha)), held: false,
    };
    if (h.t1 < h.t0) continue;
    holds.push(h);
    holdByRec.set(r, h);
  }
  holds.sort((a, b) => a.t0 - b.t0);

  // ---- notes ----
  const notes = [];
  const noteByRec = new Map();
  for (const r of recs) {
    if (r.time == null || /Connector|SimLine/i.test(r.a)) continue;
    const a = r.a;
    if (/Anchor|Hidden|Ignored|Transient|Invisible|Fake/i.test(a)) continue;
    if (!/Note/i.test(a)) continue;
    let lane = r.lane, size = r.size;
    if (lane == null) {
      // attached tick: position comes from the connector it rides on
      const conn = ref(r.d.attach);
      const h = conn && holdByRec.get(conn);
      if (h) { const p = holdAt(h, r.time); lane = p.lane; size = p.size; }
    } else if (+r.d.isAttached === 1) {
      const ah = ref(r.d.attachHead), at = ref(r.d.attachTail);
      if (ah && at && ah.lane != null && at.lane != null && at.time > ah.time) {
        const p = holdAt({ t0: ah.time, t1: at.time, l0: ah.lane, s0: ah.size, l1: at.lane, s1: at.size,
          ease: ah.d.connectorEase != null ? +ah.d.connectorEase : 1 }, r.time);
        lane = p.lane; size = p.size;
      }
    }
    if (lane == null) continue;
    let type;
    if (/Damage/i.test(a)) type = 'damage';
    else if (/Tick/i.test(a)) type = 'tick';
    else if (/Trace/i.test(a)) type = 'trace';
    else if (/Flick/i.test(a)) type = 'flick';
    else if (/Release|SlideEnd|Tail/i.test(a)) type = 'release';
    else type = 'tap';
    const n = {
      type, t: r.time, lane, size: Math.max(0.25, size || 1),
      crit: /Critical/i.test(a),
      flick: /Flick/i.test(a),
      dir: r.d.direction != null ? +r.d.direction : 0,
      head: /Head|SlideStart/i.test(a),
      tail: /Tail|SlideEnd/i.test(a),
      judged: false, result: null,
    };
    notes.push(n);
    noteByRec.set(r, n);
  }
  notes.sort((a, b) => a.t - b.t || a.lane - b.lane);

  // ---- sim lines ----
  const sims = [];
  for (const r of recs) {
    if (!/SimLine/i.test(r.a)) continue;
    const refs = Object.values(r.d).filter(v => v && v.ref != null).map(ref).map(x => noteByRec.get(x)).filter(Boolean);
    if (refs.length >= 2) sims.push({ a: refs[0], b: refs[1], t: refs[0].t });
  }
  if (!sims.length) {
    // engine without sim lines: link judged notes that share a time
    const main = notes.filter(n => n.type !== 'tick' && n.type !== 'damage');
    for (let i = 1; i < main.length; i++) {
      if (Math.abs(main[i].t - main[i - 1].t) < 0.001) sims.push({ a: main[i - 1], b: main[i], t: main[i].t });
    }
  }
  sims.sort((a, b) => a.t - b.t);

  const judged = notes.filter(n => n.type !== 'damage');
  const last = Math.max(0, ...notes.map(n => n.t), ...holds.map(h => h.t1));
  return {
    notes, holds, sims,
    total: judged.length,
    bgmOffset: +(level && level.bgmOffset) || 0,
    firstTime: notes.length ? notes[0].t : 0,
    endTime: last,
    bpm: bpms[0].bpm,
  };
}
