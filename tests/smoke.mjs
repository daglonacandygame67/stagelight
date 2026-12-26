import puppeteer from 'file:///C:/AClaude/KiraBeat/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
const base = process.argv[2] || 'http://localhost:5177';
const out = process.argv[3];
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new',
  args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1180,820'] });
const page = await browser.newPage();
await page.setViewport({ width: 1180, height: 820, deviceScaleFactor: 1, hasTouch: true, isMobile: false });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
await page.goto(base, { waitUntil: 'networkidle0' });

// demo, auto play
await page.click('#demo'); await sleep(300);
await page.click('#watch'); await sleep(6000);
let s = await page.evaluate(() => ({ judged: __game.stats.judged, perfect: __game.stats.perfect, t: __game.now() }));
console.log('demo auto', s);
if (out) await page.screenshot({ path: out + '-demo.png' });
// manual tap test: tap lanes during play
await page.click('#pause'); await sleep(200); await page.click('#quit'); await sleep(200);
await page.click('#play'); await sleep(2500);
for (let i = 0; i < 20; i++) { await page.touchscreen.tap(590 + (i % 2 ? 160 : -160), 650); await sleep(120); }
s = await page.evaluate(() => ({ judged: __game.stats.judged, perfect: __game.stats.perfect, great: __game.stats.great, good: __game.stats.good, miss: __game.stats.miss }));
console.log('demo manual taps', s);
await page.click('#pause'); await sleep(200); await page.click('#quit');

// real server
await page.goto(base + '/?server=untitledcharts.com', { waitUntil: 'networkidle2' });
await page.waitForSelector('.card:not(.skeleton)', { timeout: 30000 });
console.log('cards', await page.$$eval('.card:not(.skeleton)', c => c.length), await page.$eval('#pageinfo', e => e.textContent));
await page.type('#q', 'miku'); await page.click('#search button');
await sleep(500); await page.waitForSelector('.card:not(.skeleton)', { timeout: 30000 });
console.log('search cards', await page.$$eval('.card:not(.skeleton)', c => c.length));
await page.click('.card:not(.skeleton)'); await sleep(300);
console.log('detail', await page.$eval('#d-title', e => e.textContent), '|', await page.$eval('#d-engine', e => e.textContent));
await page.click('#watch');
await page.waitForFunction(() => window.__game && __game.now() > 3 || document.querySelector('#d-status.bad'), { timeout: 60000 }).catch(() => {});
await sleep(4000);
const st = await page.evaluate(() => window.__game ? ({ judged: __game.stats.judged, t: __game.now().toFixed(2), mode: __game.clock.mode, total: __game.chart.total }) : document.querySelector('#d-status').textContent);
console.log('real auto', st);
if (out) await page.screenshot({ path: out + '-real.png' });
console.log('errors', errors);
await browser.close();
