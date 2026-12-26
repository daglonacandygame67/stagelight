import { parseLevel, ease } from '../public/js/chart.js';
import { demoLevel } from '../public/js/demo.js';
import assert from 'node:assert';
import fs from 'node:fs';
import zlib from 'node:zlib';

const c = parseLevel(demoLevel());
const types = {};
for (const n of c.notes) types[n.type] = (types[n.type] || 0) + 1;
console.log('demo', { notes: c.notes.length, holds: c.holds.length, sims: c.sims.length, end: c.endTime.toFixed(1) }, types);
assert(c.notes.length > 150);
assert(c.holds.length >= 8);
assert(c.sims.length > 10);
for (const t of ['tap', 'flick', 'trace', 'tick', 'release']) assert(types[t] > 0, 'demo has ' + t);
for (const n of c.notes) assert(Math.abs(n.lane) + n.size <= 6.01, 'note inside stage');
for (let id = 1; id < 34; id++) { assert(Math.abs(ease(id, 0)) < 1e-9, 'ease 0 ' + id); assert(Math.abs(ease(id, 1) - 1) < 1e-9, 'ease 1 ' + id); }

const real = process.argv[2];
if (real && fs.existsSync(real)) {
  let b = fs.readFileSync(real);
  if (b[0] === 0x1f) b = zlib.gunzipSync(b);
  const r = parseLevel(JSON.parse(b));
  console.log('real', { notes: r.notes.length, holds: r.holds.length, total: r.total });
  assert(r.notes.length > 100);
}
console.log('ok');
