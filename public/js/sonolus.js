// Sonolus custom-server client (https://wiki.sonolus.com/custom-server-specs)
// Talks to any public Sonolus server. If the browser blocks a direct request
// (no CORS), it retries through our own /api/proxy relay.

const PROXY = '/api/proxy?url=';
const directOK = new Map(); // origin -> true/false

export function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') return v.en || Object.values(v)[0] || '';
  return String(v);
}

export function normalizeServer(input) {
  let s = (input || '').trim();
  if (!s) throw new Error('Type a server address first.');
  s = s.replace(/^sonolus:\/\//i, 'https://');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u = new URL(s);
  if (u.hostname === 'open.sonolus.com') u = new URL('https://' + u.pathname.replace(/^\/+/, ''));
  let path = u.pathname.replace(/\/+$/, '');
  // Share links look like <server>/levels/<name> or <server>/levels/list - cut back to the server.
  path = path.replace(/\/(sonolus)(\/.*)?$/, '');
  path = path.replace(/\/(levels|skins|backgrounds|effects|particles|engines|posts|playlists|replays|rooms)(\/.*)?$/, '');
  return u.origin + path;
}

class HttpError extends Error {
  constructor(status, msg) { super(msg || 'Server answered ' + status); this.status = status; }
}

export async function fetchRaw(url) {
  const origin = new URL(url).origin;
  if (directOK.get(origin) !== false) {
    let r;
    try {
      r = await fetch(url, { credentials: 'omit' });
    } catch (e) {
      directOK.set(origin, false); // blocked by CORS or network -> use relay
    }
    if (r) {
      if (!r.ok) throw new HttpError(r.status, await errorText(r));
      directOK.set(origin, true);
      return r;
    }
  }
  const r = await fetch(PROXY + encodeURIComponent(url));
  if (!r.ok) throw new HttpError(r.status, await errorText(r));
  return r;
}

async function errorText(r) {
  try {
    const t = await r.text();
    try { const j = JSON.parse(t); return j.error || j.message || ('Server answered ' + r.status); } catch { }
    return 'Server answered ' + r.status;
  } catch { return 'Server answered ' + r.status; }
}

export async function fetchBytes(url) {
  return (await fetchRaw(url)).arrayBuffer();
}

export class SonolusServer {
  constructor(base) { this.base = base; }
  async info() { return (await fetchRaw(this.base + '/sonolus/info')).json(); }
  async levelInfo() { return (await fetchRaw(this.base + '/sonolus/levels/info?localization=en')).json(); }
  async levels(page = 0, keywords = '', extra = null) {
    const q = new URLSearchParams({ page: String(page), localization: 'en' });
    if (extra) {
      q.set('type', 'advanced');
      for (const [k, v] of Object.entries(extra)) q.set(k, v);
      if (keywords) q.set('keywords', keywords);
    } else if (keywords) { q.set('type', 'quick'); q.set('keywords', keywords); }
    return (await fetchRaw(this.base + '/sonolus/levels/list?' + q)).json();
  }
  async level(name) {
    return (await fetchRaw(this.base + '/sonolus/levels/' + encodeURIComponent(name) + '?localization=en')).json();
  }
  srl(s) {
    if (!s || !s.url) return null;
    if (/^https?:\/\//i.test(s.url)) return s.url;
    if (s.url.startsWith('/')) return this.base + s.url;
    return new URL(s.url, this.base + '/').href;
  }
}

export async function gunzipJSON(buf) {
  const bytes = new Uint8Array(buf);
  let str;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to unpack charts. Update iPadOS (16.4 or newer).');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    str = await new Response(stream).text();
  } else {
    str = new TextDecoder().decode(bytes);
  }
  return JSON.parse(str);
}

export async function loadLevelData(server, item) {
  const url = server.srl(item.data);
  if (!url) throw new Error('This level has no chart data.');
  return gunzipJSON(await fetchBytes(url));
}
