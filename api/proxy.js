// Read-only relay for Sonolus servers that don't allow browser (CORS) requests.
// GET /api/proxy?url=https://server/... -> streams the response back with CORS headers.
export const config = { runtime: 'edge' };

const PRIVATE = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?|\[?f[cd][0-9a-f]{2}:)/i;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
  });
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400' } });
  }
  if (req.method !== 'GET') return json(405, { error: 'Only GET is allowed.' });
  const raw = new URL(req.url).searchParams.get('url');
  let target;
  try { target = new URL(raw); } catch { return json(400, { error: 'Bad url.' }); }
  if (!/^https?:$/.test(target.protocol) || PRIVATE.test(target.hostname)) return json(400, { error: 'That address is not allowed.' });

  let upstream;
  try {
    upstream = await fetch(target.href, {
      headers: { 'user-agent': 'Stagelight/1.0 (web Sonolus client)', accept: '*/*' },
      redirect: 'follow',
    });
  } catch (e) {
    return json(502, { error: 'Could not reach that server.' });
  }
  const h = new Headers();
  for (const k of ['content-type', 'content-length', 'etag', 'last-modified', 'sonolus-version']) {
    const v = upstream.headers.get(k);
    if (v) h.set(k, v);
  }
  h.set('access-control-allow-origin', '*');
  h.set('access-control-expose-headers', 'sonolus-version');
  h.set('cache-control', /\/sonolus\/(info|.*\/list)/.test(target.pathname) ? 'public, max-age=30' : 'public, max-age=86400');
  return new Response(upstream.body, { status: upstream.status, headers: h });
}
