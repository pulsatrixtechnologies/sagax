# Plugins icons (#10462)

The Plugins page keeps every plugin's real mark, asked of this server only
(`GET /api/plugins/icon?domain=`), never of a third-party favicon service.

- `before/` — origin/main: the page asked a third-party favicon service for
  every icon (the capture script logged those requests).
- `after/` — the change: every picture the page draws is same origin; the
  capture script logged no third-party favicon request on any shot.

Each pair is the same scene: Manage (Installed) and Discover, at 390 px
(narrow) and 1440 px (wide), light and dark. The marks are the sites' own
icons; a mark a server cannot reach falls back to the generic tile, as before.