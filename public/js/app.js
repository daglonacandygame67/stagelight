import { SonolusServer, normalizeServer, loadLevelData, text } from './sonolus.js';
import { parseLevel } from './chart.js';
import { Sound } from './sound.js';
import { Game } from './game.js';
import { demoLevel, demoMusic } from './demo.js';

const $ = id => document.getElementById(id);
const sound = new Sound();

// ---------- settings ----------
const SKEY = 'stagelight.settings';
const settings = Object.assign({ speed: 10, offset: 0, sfx: true, dim: false }, JSON.parse(localStorage.getItem(SKEY) || '{}'));
const saveSettings = () => localStorage.setItem(SKEY, JSON.stringify(settings));
function syncSettingsUI() {
  $('spd').value = $('s-spd').value = settings.speed;
  $('spd-v').textContent = $('s-spd-v').textContent = Number(settings.speed).toFixed(1);
  $('s-off').value = settings.offset;
  $('s-off-v').textContent = (settings.offset > 0 ? '+' : '') + settings.offset + ' ms';
  $('s-sfx').checked = settings.sfx;
  $('s-dim').checked = settings.dim;
  sound.sfxOn = settings.sfx;
}
for (const id of ['spd', 's-spd']) $(id).addEventListener('input', e => { settings.speed = +e.target.value; saveSettings(); syncSettingsUI(); });
$('s-off').addEventListener('input', e => { settings.offset = +e.target.value; saveSettings(); syncSettingsUI(); });
$('s-sfx').addEventListener('change', e => { settings.sfx = e.target.checked; saveSettings(); syncSettingsUI(); });
$('s-dim').addEventListener('change', e => { settings.dim = e.target.checked; saveSettings(); syncSettingsUI(); });
$('open-settings').onclick = () => $('settings').classList.remove('hidden');
$('s-close').onclick = () => $('settings').classList.add('hidden');
syncSettingsUI();

// ---------- screens ----------
let screen = 'home';
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  screen = id;
}
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => show(b.dataset.back));
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- servers ----------
const RKEY = 'stagelight.recent';
const recent = () => JSON.parse(localStorage.getItem(RKEY) || '[]');
function remember(addr, title) {
  const list = recent().filter(r => r.addr !== addr);
  list.unshift({ addr, title });
  localStorage.setItem(RKEY, JSON.stringify(list.slice(0, 6)));
  renderRecent();
}
function renderRecent() {
  const box = $('recent');
  box.innerHTML = '';
  const list = recent();
  if (!list.length) return;
  const lab = document.createElement('span');
  lab.className = 'picks-label'; lab.textContent = 'Recent';
  box.append(lab);
  for (const r of list) {
    const b = document.createElement('button');
    b.className = 'chip recent';
    b.textContent = r.title || r.addr;
    b.onclick = () => connect(r.addr);
    box.append(b);
  }
}
renderRecent();

let server = null, page = 0, pageCount = 1, keywords = '', serverInfo = null;
let filter = 'rec', canFilter = false;
// Filters for servers with advanced search (UntitledCharts and others built the same way).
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
    const opts = (li.searches || []).flatMap(f => f.type === 'advanced' || !f.type ? (f.options || []) : []);
    const has = q => opts.find(o => o.query === q);
    const sort = has('sort_by');
    return !!(sort && (sort.values || []).some(v => v.name === 'likes') && has('tags_exclude'));
  } catch { return false; }
}
document.querySelectorAll('#filters .chip').forEach(c => c.onclick = () => {
  filter = c.dataset.f;
  document.querySelectorAll('#filters .chip').forEach(x => x.classList.toggle('on', x === c));
  page = 0; loadPage();
});
async function connect(input) {
  $('home-err').textContent = '';
  let base;
  try { base = normalizeServer(input); } catch (e) { $('home-err').textContent = e.message; return; }
  $('addr').value = base;
  $('go').disabled = true; $('go').textContent = 'Connecting…';
  try {
    const s = new SonolusServer(base);
    const info = await s.info();
    server = s; serverInfo = info;
    const title = text(info.title) || new URL(base).hostname;
    $('srv-title').textContent = title;
    $('srv-addr').textContent = base.replace(/^https?:\/\//, '');
    $('srv-desc').textContent = text(info.description).split('\n').filter(l => !/^-{4,}$/.test(l.trim())).join('\n');
    remember(base, title);
    page = 0; keywords = ''; $('q').value = '';
    canFilter = await detectFilters(s);
    $('filters').classList.toggle('hidden', !canFilter);
    show('browse');
    await loadPage();
  } catch (e) {
    console.error(e);
    $('home-err').textContent = `Couldn't open that server.\n${e.message || e}`;
  } finally {
    $('go').disabled = false; $('go').textContent = 'Connect';
  }
}
$('go').onclick = () => connect($('addr').value);
$('addr').addEventListener('keydown', e => { if (e.key === 'Enter') connect($('addr').value); });
document.querySelectorAll('.chip[data-addr]').forEach(c => c.onclick = () => connect(c.dataset.addr));

const SEKAI_RE = /sekai|pjsk|prsk|rush|chcy|cyanvas|untitled|colorful/i;
const isSekai = eng => eng && (SEKAI_RE.test(eng.name || '') || SEKAI_RE.test(text(eng.title)) || SEKAI_RE.test(text(eng.subtitle)));

async function loadPage() {
  const grid = $('grid');
  grid.innerHTML = '';
  for (let i = 0; i < 8; i++) { const sk = document.createElement('div'); sk.className = 'card skeleton'; grid.append(sk); }
  $('pageinfo').textContent = '';
  try {
    const res = await server.levels(page, keywords, canFilter ? FILTERS[filter] : null);
    pageCount = res.pageCount > 0 ? res.pageCount : 1;
    grid.innerHTML = '';
    const items = res.items || [];
    if (!items.length) {
      const e = document.createElement('div'); e.className = 'empty';
      e.textContent = keywords ? `Nothing found for "${keywords}".` : 'This server has no levels.';
      grid.append(e);
    }
    for (const it of items) grid.append(card(it));
    $('pageinfo').textContent = `Page ${page + 1} / ${pageCount}`;
    $('prev').disabled = page <= 0;
    $('next').disabled = page >= pageCount - 1;
    $('browse').scrollTop = 0;
  } catch (e) {
    grid.innerHTML = '';
    const d = document.createElement('div'); d.className = 'empty';
    d.textContent = 'Could not load the song list: ' + (e.message || e);
    grid.append(d);
  }
}
function card(it) {
  const c = document.createElement('div');
  c.className = 'card';
  const cv = document.createElement('div');
  cv.className = 'cv';
  const cover = server.srl(it.cover);
  if (cover) cv.style.backgroundImage = `url("${cover.replace(/"/g, '%22')}")`;
  const lv = document.createElement('span'); lv.className = 'lv'; lv.textContent = 'Lv ' + (it.rating ?? '?');
  const eng = document.createElement('span');
  const ok = isSekai(it.engine);
  eng.className = 'eng' + (ok ? '' : ' no');
  eng.textContent = text(it.engine && it.engine.title) || (it.engine && it.engine.name) || 'engine';
  cv.append(lv, eng);
  const tx = document.createElement('div'); tx.className = 'tx';
  const h = document.createElement('h3'); h.textContent = text(it.title);
  const a = document.createElement('p'); a.textContent = text(it.artists);
  const au = document.createElement('p'); au.textContent = '✎ ' + text(it.author);
  tx.append(h, a, au);
  c.append(cv, tx);
  c.onclick = () => openDetail(it);
  return c;
}
$('prev').onclick = () => { if (page > 0) { page--; loadPage(); } };
$('next').onclick = () => { if (page < pageCount - 1) { page++; loadPage(); } };
$('search').addEventListener('submit', e => { e.preventDefault(); keywords = $('q').value.trim(); page = 0; loadPage(); $('q').blur(); });

// ---------- detail ----------
let cur = null; // { item, demo, server }
let cache = null; // { key, chart, track }
function openDetail(it, demo = false) {
  cur = { item: it, demo, server: demo ? null : server };
  $('d-cover').src = demo ? 'icon.svg' : (server.srl(it.cover) || '');
  $('d-title').textContent = text(it.title);
  $('d-artists').textContent = text(it.artists);
  $('d-author').textContent = text(it.author);
  $('d-rating').textContent = 'Lv ' + (it.rating ?? '?');
  const eng = it.engine || {};
  $('d-engine').textContent = text(eng.title) || eng.name || '—';
  const tags = $('d-tags'); tags.innerHTML = '';
  for (const t of (it.tags || []).slice(0, 8)) { const s = document.createElement('span'); s.textContent = text(t.title); if (s.textContent) tags.append(s); }
  const st = $('d-status');
  st.className = 'status';
  st.textContent = !demo && !isSekai(eng) ? `Heads up: "${text(eng.title) || eng.name}" isn't a Project Sekai-style engine. It may not play correctly.` : '';
  document.querySelector('#detail [data-back]').dataset.back = demo ? 'home' : 'browse';
  document.querySelector('#detail [data-back]').textContent = demo ? '‹ Home' : '‹ Songs';
  show('detail');
}
$('demo').onclick = () => openDetail({ name: 'demo', title: 'Neon Crossing (demo)', artists: 'Stagelight', author: 'Stagelight', rating: 12, engine: { name: 'pjsekai', title: 'Built-in demo' }, tags: [{ title: 'Original' }, { title: 'Tutorial-ish' }] }, true);

function setStatus(msg, bad = false) { const st = $('d-status'); st.textContent = msg; st.className = 'status' + (bad ? ' bad' : ''); }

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
  sound.unlock(); // inside the tap, so iOS lets audio start
  $('play').disabled = $('watch').disabled = true;
  try {
    const { chart, track } = await prepare();
    setStatus('');
    startGame(chart, track, auto);
  } catch (e) {
    console.error(e);
    setStatus(e.message || String(e), true);
  } finally {
    $('play').disabled = $('watch').disabled = false;
  }
}
$('play').onclick = () => play(false);
$('watch').onclick = () => play(true);

function startGame(chart, track, auto) {
  if (game) game.destroy();
  lastAuto = auto;
  show('game');
  $('pausemenu').classList.add('hidden');
  const cover = cur.demo ? '' : (cur.server.srl(cur.item.cover) || '');
  $('game-bg').style.backgroundImage = cover ? `url("${cover.replace(/"/g, '%22')}")` : '';
  $('game-bg').classList.toggle('dim', settings.dim);
  $('game-jacket').style.backgroundImage = cover ? `url("${cover.replace(/"/g, '%22')}")` : '';
  $('game').classList.toggle('dim-bg', settings.dim);
  $('g-title').textContent = text(cur.item.title) + (auto ? '  ·  AUTO' : '');
  game = new Game($('cv'), chart, sound, track, {
    auto, speed: settings.speed, offset: settings.offset,
    onEnd: r => showResult(r),
  });
  game.start();
  window.__game = game;
}

// ---------- pause ----------
$('pause').onclick = () => { if (game) { game.pause(); $('pausemenu').classList.remove('hidden'); } };
$('resume').onclick = () => { sound.unlock(); $('pausemenu').classList.add('hidden'); game && game.resume(); };
$('retry').onclick = () => { sound.unlock(); if (cache) startGame(cache.chart, cache.track, lastAuto); };
$('quit').onclick = () => { if (game) game.destroy(); game = null; $('pausemenu').classList.add('hidden'); show('detail'); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game && screen === 'game' && !game.ended) { game.pause(); $('pausemenu').classList.remove('hidden'); }
});

// ---------- result ----------
function showResult(r) {
  if (game) { game.destroy(); game = null; }
  $('r-cover').src = cur.demo ? 'icon.svg' : (cur.server.srl(cur.item.cover) || '');
  $('r-title').textContent = text(cur.item.title);
  $('r-mode').textContent = r.auto ? 'AUTO PLAY' : 'LIVE RESULT';
  $('r-score').textContent = r.score.toLocaleString('en-US');
  const rank = r.score >= 980000 ? 'SS' : r.score >= 950000 ? 'S' : r.score >= 900000 ? 'A' : r.score >= 800000 ? 'B' : r.score >= 700000 ? 'C' : 'D';
  $('r-rank').textContent = rank;
  const badge = $('r-badge');
  badge.className = 'badge ' + (r.ap ? 'ap' : r.fc ? 'fc' : 'clear');
  badge.textContent = r.auto ? '' : r.ap ? 'ALL PERFECT' : r.fc ? 'FULL COMBO' : 'CLEAR';
  $('r-p').textContent = r.perfect; $('r-gr').textContent = r.great; $('r-go').textContent = r.good; $('r-b').textContent = r.bad; $('r-m').textContent = r.miss;
  $('r-c').textContent = r.maxCombo;
  $('r-el').textContent = `${r.early} / ${r.late}`;
  show('result');
}
$('r-retry').onclick = () => { sound.unlock(); if (cache) startGame(cache.chart, cache.track, lastAuto); };
$('r-back').onclick = () => show(cur && cur.demo ? 'home' : 'browse');

// ---------- start ----------
document.addEventListener('gesturestart', e => e.preventDefault());
const qs = new URLSearchParams(location.search);
if (qs.get('server')) connect(qs.get('server'));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
