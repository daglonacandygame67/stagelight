import { SonolusServer, normalizeServer, loadLevelData, text } from './sonolus.js';
import { parseLevel } from './chart.js';
import { Sound } from './sound.js';
import { Game } from './game.js';
import { demoLevel, demoMusic } from './demo.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const css = u => `url("${String(u).replace(/"/g, '%22')}")`;
const sound = new Sound();

// ---------- settings ----------
const SKEY = 'stagelight.settings';
const settings = Object.assign({ speed: 10, offset: 0, sfx: true, dim: false, previews: true, zoom: 1 }, JSON.parse(localStorage.getItem(SKEY) || '{}'));
// v2 framing matches the real game at 100%; old saved zoom values were relative to the old framing
if (!settings.frame2) { settings.zoom = 1; settings.frame2 = true; localStorage.setItem(SKEY, JSON.stringify(settings)); }
const saveSettings = () => localStorage.setItem(SKEY, JSON.stringify(settings));
function syncSettingsUI() {
  $('spd').value = $('s-spd').value = settings.speed;
  $('spd-v').textContent = $('s-spd-v').textContent = Number(settings.speed).toFixed(1);
  $('s-off').value = settings.offset;
  $('s-off-v').textContent = (settings.offset > 0 ? '+' : '') + settings.offset + ' ms';
  $('s-zoom').value = settings.zoom;
  $('s-zoom-v').textContent = Math.round(settings.zoom * 100) + '%';
  $('s-sfx').checked = settings.sfx;
  $('s-dim').checked = settings.dim;
  $('s-prev').checked = settings.previews;
  sound.sfxOn = settings.sfx;
}
for (const id of ['spd', 's-spd']) $(id).addEventListener('input', e => { settings.speed = +e.target.value; saveSettings(); syncSettingsUI(); });
$('s-off').addEventListener('input', e => { settings.offset = +e.target.value; saveSettings(); syncSettingsUI(); });
$('s-zoom').addEventListener('input', e => { settings.zoom = +e.target.value; saveSettings(); syncSettingsUI(); if (game) { game.zoom = settings.zoom; game.resize(); } });
$('s-sfx').addEventListener('change', e => { settings.sfx = e.target.checked; saveSettings(); syncSettingsUI(); });
$('s-dim').addEventListener('change', e => { settings.dim = e.target.checked; saveSettings(); syncSettingsUI(); });
$('s-prev').addEventListener('change', e => { settings.previews = e.target.checked; saveSettings(); syncSettingsUI(); if (!settings.previews) stopPreview(); });
const openSettings = () => $('settings').classList.remove('hidden');
$('open-settings').onclick = openSettings;
$('sel-settings').onclick = openSettings;
$('s-close').onclick = () => $('settings').classList.add('hidden');
$('settings').addEventListener('click', e => { if (e.target.id === 'settings') $('settings').classList.add('hidden'); });
syncSettingsUI();

// ---------- screens ----------
let screen = 'home';
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  screen = id;
  if (id !== 'select') stopPreview();
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3200);
}
function lvClass(r) {
  r = +r || 0;
  return r >= 33 ? 'lv-append' : r >= 28 ? 'lv-master' : r >= 23 ? 'lv-expert' : r >= 17 ? 'lv-hard' : r >= 10 ? 'lv-normal' : 'lv-easy';
}
function lvPill(node, rating) {
  node.className = 'lvpill ' + lvClass(rating);
  node.textContent = 'Lv ' + (rating ?? '?');
}

// ---------- home: server tiles ----------
const PRESETS = [
  { addr: 'https://untitledcharts.com', title: 'UntitledCharts', note: 'RECOMMENDED', desc: 'Thousands of Sekai-style charts by players', grad: 'linear-gradient(120deg, #2fd6c4, #4aa8ff 55%, #8a6bff)' },
];
const RKEY = 'stagelight.recent';
const recent = () => JSON.parse(localStorage.getItem(RKEY) || '[]');
function remember(addr, title) {
  const list = recent().filter(r => r.addr !== addr);
  list.unshift({ addr, title });
  localStorage.setItem(RKEY, JSON.stringify(list.slice(0, 6)));
  renderTiles();
}
const GRADS = ['linear-gradient(120deg,#ff6fb1,#8a6bff)', 'linear-gradient(120deg,#ffc531,#ff6fb1)', 'linear-gradient(120deg,#5ad66f,#2fd6c4)', 'linear-gradient(120deg,#4aa8ff,#2fd6c4)'];
function renderTiles() {
  const box = $('server-tiles');
  box.innerHTML = '';
  const seen = new Set();
  const add = (s, i, removable) => {
    if (seen.has(s.addr)) return;
    seen.add(s.addr);
    const t = el('button', 'tile');
    const band = el('div', 'band');
    band.style.setProperty('--grad', s.grad || GRADS[i % GRADS.length]);
    const host = s.addr.replace(/^https?:\/\//, '');
    const mark = el('div', 'mark', (s.title || host).trim().charAt(0).toUpperCase());
    const tx = el('div', 'tx');
    tx.append(el('b', '', s.title || host), el('small', '', s.desc || host));
    t.append(band, mark, tx);
    if (s.note) t.append(el('span', 'note', s.note));
    if (removable) {
      const x = el('span', 'x', '✕');
      x.onclick = e => { e.stopPropagation(); localStorage.setItem(RKEY, JSON.stringify(recent().filter(r => r.addr !== s.addr))); renderTiles(); };
      t.append(x);
    }
    t.onclick = () => connect(s.addr, t);
    box.append(t);
  };
  PRESETS.forEach((s, i) => add(s, i, false));
  recent().forEach((r, i) => add({ addr: r.addr, title: r.title, desc: r.addr.replace(/^https?:\/\//, '') }, i + 1, true));
}
renderTiles();

// ---------- server + song list ----------
let server = null, page = 0, pageCount = 1, keywords = '', loading = false, listToken = 0;
let filter = 'rec', canFilter = false;
const FILTERS = {
  rec: { rated: 'staff_pick,spotlight', sort_by: 'likes', sort_order: 'desc', tags_exclude: 'gimmick,dynamic_stages,showcase,epilepsy_warning' },
  trend: { sort_by: 'decaying_likes', sort_order: 'desc', tags_exclude: 'gimmick,dynamic_stages,epilepsy_warning' },
  liked: { sort_by: 'likes', sort_order: 'desc' },
  new: { sort_by: 'published_at', sort_order: 'desc' },
  all: null,
};
async function detectFilters(s) {
  try {
    const li = await s.levelInfo();
    const opts = (li.searches || []).flatMap(f => f.options || []);
    const sort = opts.find(o => o.query === 'sort_by');
    return !!(sort && (sort.values || []).some(v => v.name === 'likes') && opts.some(o => o.query === 'tags_exclude'));
  } catch { return false; }
}
document.querySelectorAll('#filters .tab').forEach(c => c.onclick = () => {
  filter = c.dataset.f;
  document.querySelectorAll('#filters .tab').forEach(x => x.classList.toggle('on', x === c));
  resetList();
});

async function connect(input, tile) {
  $('home-err').textContent = '';
  let base;
  try { base = normalizeServer(input); } catch (e) { $('home-err').textContent = e.message; return; }
  if (tile) tile.classList.add('busy');
  $('go').disabled = true;
  try {
    const s = new SonolusServer(base);
    const info = await s.info();
    server = s;
    const title = text(info.title) || new URL(base).hostname;
    $('srv-title').textContent = title;
    $('srv-addr').textContent = base.replace(/^https?:\/\//, '');
    if (!PRESETS.some(p => p.addr === base)) remember(base, title);
    keywords = ''; $('q').value = '';
    canFilter = await detectFilters(s);
    $('filters').classList.toggle('hidden', !canFilter);
    clearPreview();
    show('select');
    resetList();
  } catch (e) {
    console.error(e);
    $('home-err').textContent = `Couldn't open that server.\n${e.message || e}`;
  } finally {
    if (tile) tile.classList.remove('busy');
    $('go').disabled = false;
  }
}
$('go').onclick = () => connect($('addr').value);
$('addr').addEventListener('keydown', e => { if (e.key === 'Enter') connect($('addr').value); });
$('sel-back').onclick = () => show('home');
$('search').addEventListener('submit', e => { e.preventDefault(); keywords = $('q').value.trim(); $('q').blur(); resetList(); });

const SEKAI_RE = /sekai|pjsk|prsk|rush|chcy|cyanvas|untitled|colorful/i;
const isSekai = eng => eng && (SEKAI_RE.test(eng.name || '') || SEKAI_RE.test(text(eng.title)) || SEKAI_RE.test(text(eng.subtitle)));

function resetList() {
  listToken++;
  loading = false;
  page = 0; pageCount = 1;
  const list = $('list');
  list.innerHTML = '';
  list.scrollTop = 0;
  for (let i = 0; i < 7; i++) list.append(el('div', 'row skel'));
  loadMore(true);
}
async function loadMore(first = false) {
  if (loading || page >= pageCount) return;
  loading = true;
  const token = listToken;
  const list = $('list');
  try {
    const res = await server.levels(page, keywords, canFilter ? FILTERS[filter] : null);
    if (token !== listToken) return;
    pageCount = res.pageCount > 0 ? res.pageCount : page + 1;
    list.querySelectorAll('.skel, .more, .empty').forEach(n => n.remove());
    const items = res.items || [];
    if (first && !items.length) {
      list.append(el('div', 'empty', keywords ? `Nothing found for "${keywords}".` : 'This server has no levels here.'));
    }
    let firstRow = null;
    const hideGimmick = canFilter && (filter === 'rec' || filter === 'trend');
    for (const it of items) {
      if (hideGimmick && /gimmick|ギミック|showcase/i.test(text(it.title))) continue;
      const r = row(it); list.append(r); firstRow = firstRow || r;
    }
    page++;
    if (page < pageCount) {
      const more = el('div', 'more', 'Loading more…');
      list.append(more);
      observer.observe(more);
    } else if (items.length) list.append(el('div', 'more', '— end —'));
    if (first && firstRow) firstRow.click();
  } catch (e) {
    if (token !== listToken) return;
    list.querySelectorAll('.skel, .more').forEach(n => n.remove());
    list.append(el('div', 'empty', 'Could not load songs: ' + (e.message || e)));
  } finally {
    if (token === listToken) loading = false;
  }
}
const observer = new IntersectionObserver(entries => {
  for (const en of entries) if (en.isIntersecting) { observer.unobserve(en.target); loadMore(); }
}, { root: $('list'), rootMargin: '300px' });

function row(it) {
  const r = el('div', 'row');
  const img = el('img');
  img.loading = 'lazy';
  img.alt = '';
  const cover = server.srl(it.cover);
  if (cover) img.src = cover;
  const rt = el('div', 'rt');
  const b = el('b', '', text(it.title));
  if (!isSekai(it.engine)) b.append(el('span', 'warn', 'OTHER ENGINE'));
  rt.append(b, el('small', '', text(it.artists)), el('small', '', '✎ ' + text(it.author)));
  const lv = el('span');
  lvPill(lv, it.rating);
  r.append(img, rt, lv);
  r.onclick = () => {
    document.querySelectorAll('.row.sel').forEach(x => x.classList.remove('sel'));
    r.classList.add('sel');
    selectItem(it);
  };
  return r;
}

// ---------- preview panel ----------
let cur = null;   // { item, demo, server }
let cache = null; // { key, chart, track }
let pv = null;    // preview <audio>
function clearPreview() {
  cur = null;
  $('preview').classList.add('empty-pv');
  $('pv-cover').removeAttribute('src');
  $('pv-title').textContent = 'Pick a song';
  $('pv-artists').textContent = '';
  $('pv-tags').innerHTML = '';
  $('pv-lv').className = 'hidden'; $('pv-lv').textContent = '';
  setStatus('');
}
function selectItem(it) {
  cur = { item: it, demo: false, server };
  $('preview').classList.remove('empty-pv');
  const img = $('pv-cover');
  img.src = server.srl(it.cover) || '';
  img.classList.remove('swap'); void img.offsetWidth; img.classList.add('swap');
  $('pv-title').textContent = text(it.title);
  $('pv-artists').textContent = text(it.artists);
  $('pv-author').textContent = text(it.author);
  const eng = it.engine || {};
  $('pv-engine').textContent = text(eng.title) || eng.name || '—';
  lvPill($('pv-lv'), it.rating);
  const tags = $('pv-tags'); tags.innerHTML = '';
  for (const t of (it.tags || [])) {
    const s = text(t.title);
    if (s && !/ago$|^\d+$/.test(s)) tags.append(el('span', '', s));
  }
  setStatus(!isSekai(eng) ? `Heads up: "${text(eng.title) || eng.name}" isn't a Sekai-style engine, so it may not play right.` : '');
  playPreview(server.srl(it.preview));
}
function playPreview(url) {
  stopPreview();
  if (!url || !settings.previews) return;
  try {
    if (!pv) { pv = new Audio(); pv.playsInline = true; pv.loop = true; pv.volume = 0.7; }
    pv.src = url;
    const p = pv.play();
    $('preview').classList.add('playing');
    if (p && p.catch) p.catch(() => $('preview').classList.remove('playing'));
  } catch { }
}
function stopPreview() {
  if (pv) pv.pause();
  $('preview').classList.remove('playing');
}
function setStatus(msg, bad = false) { const st = $('d-status'); st.textContent = msg; st.className = 'status' + (bad ? ' bad' : ''); }

const DEMO = { name: 'demo', title: 'Neon Crossing', artists: 'Stagelight (original)', author: 'Stagelight', rating: 12, engine: { name: 'pjsekai', title: 'Built-in demo' }, tags: [] };
$('demo').onclick = () => { cur = { item: DEMO, demo: true, server: null }; play(false); };

async function prepare() {
  const key = cur.demo ? 'demo' : cur.server.base + '|' + cur.item.name;
  if (cache && cache.key === key) return cache;
  setStatus('Loading chart…');
  const data = cur.demo ? demoLevel() : await loadLevelData(cur.server, cur.item);
  const chart = parseLevel(data);
  if (!chart.notes.length) {
    const eng = cur.item.engine || {};
    throw new Error(`No playable notes found. This level uses the "${text(eng.title) || eng.name}" engine, which Stagelight can't read.`);
  }
  const track = cur.demo ? demoMusic(sound.ctx) : await sound.loadMusic(cur.server.srl(cur.item.bgm), m => setStatus(m));
  cache = { key, chart, track };
  return cache;
}

let game = null, lastAuto = false;
async function play(auto) {
  if (!cur) return;
  sound.unlock(); // inside the tap, so iOS lets audio start
  stopPreview();
  $('play').disabled = $('watch').disabled = true;
  try {
    const { chart, track } = await prepare();
    setStatus('');
    startGame(chart, track, auto);
  } catch (e) {
    console.error(e);
    if (cur.demo) toast(e.message || String(e));
    setStatus(e.message || String(e), true);
  } finally {
    $('play').disabled = $('watch').disabled = false;
  }
}
$('play').onclick = () => play(false);
$('watch').onclick = () => play(true);

function coverOf() { return cur.demo ? 'icon.svg' : (cur.server.srl(cur.item.cover) || ''); }
function startGame(chart, track, auto) {
  if (game) game.destroy();
  lastAuto = auto;
  show('game');
  $('pausemenu').classList.add('hidden');
  const cover = cur.demo ? '' : coverOf();
  $('game-bg').style.backgroundImage = cover ? css(cover) : '';
  $('game-bg').classList.toggle('dim', settings.dim);
  $('game-jacket').style.backgroundImage = cover ? css(cover) : '';
  $('game').classList.toggle('dim-bg', settings.dim);
  $('g-title').textContent = text(cur.item.title) + (auto ? '  ·  AUTO' : '');
  // intro card
  $('in-cover').src = coverOf();
  lvPill($('in-lv'), cur.item.rating);
  $('in-title').textContent = text(cur.item.title);
  $('in-artists').textContent = text(cur.item.artists);
  $('in-author').textContent = 'Chart by ' + text(cur.item.author);
  const intro = $('intro');
  intro.classList.remove('hidden');
  const card = intro.firstElementChild;
  card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
  clearTimeout(startGame.t);
  startGame.t = setTimeout(() => intro.classList.add('hidden'), 2500);
  game = new Game($('cv'), chart, sound, track, {
    auto, speed: settings.speed, offset: settings.offset, zoom: settings.zoom,
    onEnd: r => showResult(r),
  });
  game.start();
  window.__game = game;
}

// ---------- pause ----------
const backTo = () => show(cur && cur.demo ? 'home' : 'select');
$('pause').onclick = () => { if (game && !game.ended) { game.pause(); $('pausemenu').classList.remove('hidden'); } };
$('resume').onclick = () => { sound.unlock(); $('pausemenu').classList.add('hidden'); game && game.resume(); };
$('retry').onclick = () => { sound.unlock(); if (cache) startGame(cache.chart, cache.track, lastAuto); };
$('quit').onclick = () => { if (game) game.destroy(); game = null; $('pausemenu').classList.add('hidden'); $('intro').classList.add('hidden'); backTo(); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game && screen === 'game' && !game.ended) { game.pause(); $('pausemenu').classList.remove('hidden'); }
  if (document.hidden) stopPreview();
});

// ---------- result ----------
function showResult(r) {
  if (game) { game.destroy(); game = null; }
  const cover = coverOf();
  $('r-cover').src = cover; $('r-art').src = cover;
  $('r-title').textContent = text(cur.item.title);
  lvPill($('r-lv'), cur.item.rating);
  $('r-mode').textContent = r.auto ? 'AUTO PLAY' : 'LIVE RESULT';
  const rank = r.score >= 950000 ? 'S' : r.score >= 850000 ? 'A' : r.score >= 700000 ? 'B' : r.score >= 500000 ? 'C' : 'D';
  $('r-rank').textContent = rank;
  const badge = $('r-badge');
  badge.className = 'badge ' + (r.ap ? 'ap' : r.fc ? 'fc' : 'clear');
  badge.textContent = r.auto ? '' : r.ap ? 'ALL PERFECT' : r.fc ? 'FULL COMBO' : 'CLEAR';
  $('r-p').textContent = r.perfect; $('r-gr').textContent = r.great; $('r-go').textContent = r.good; $('r-b').textContent = r.bad; $('r-m').textContent = r.miss;
  $('r-c').textContent = r.maxCombo; $('r-fast').textContent = r.early; $('r-slow').textContent = r.late;
  $('r-life').textContent = r.life; $('r-n').textContent = r.total;
  for (const n of [$('r-rank'), badge]) { n.style.animation = 'none'; void n.offsetWidth; n.style.animation = ''; }
  show('result');
  const fill = $('r-barfill');
  fill.style.width = '0';
  requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = Math.min(100, r.score / 10000) + '%'; }));
  const t0 = performance.now(), target = r.score;
  const tick = now => {
    const k = Math.min(1, (now - t0) / 1300), e = 1 - Math.pow(1 - k, 3);
    $('r-score').textContent = Math.round(target * e).toLocaleString('en-US');
    if (k < 1 && screen === 'result') requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
$('r-retry').onclick = () => { sound.unlock(); if (cache) startGame(cache.chart, cache.track, lastAuto); };
$('r-back').onclick = backTo;

// ---------- start ----------
document.addEventListener('gesturestart', e => e.preventDefault());
const qs = new URLSearchParams(location.search);
if (qs.get('server')) connect(qs.get('server'));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
