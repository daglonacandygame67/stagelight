# Stagelight

A Project Sekai-style 12-lane rhythm player that runs in the browser (made for iPad Safari) and
plays levels straight from public **Sonolus** servers.

- Type any Sonolus server address (or paste a share link) → browse, search, play.
- Reads Sekai-style engines: pjsekai, Next SEKAI, Next RUSH (taps, flicks, traces, slides, ticks, sim lines).
- Touch controls with multi-touch, flick detection, auto-play "watch" mode, note speed + timing offset.
- `api/proxy.js` is a read-only edge relay for servers/CDNs that block browser requests (CORS).
- Built-in original demo song so it works with no server.

Not affiliated with Sonolus, SEGA or Colorful Palette. Levels and music belong to their servers and authors.

Dev: `node tests/devserver.mjs` then open http://localhost:5177 · Tests: `npm test`
