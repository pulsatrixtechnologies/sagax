// Dev preview of the Inbox tray with a bot's "needs you" card and a proactive
// proposal in it, for headless captures (QA 0.8.66 #12). It is the real tray
// of approvals-page.tsx over the synthetic fixtures of inbox-tray-scene.ts. Served by Vite in dev at
// /src/gallery/today-box.html; not part of the packaged app.
// ?n=0|3|40&lang=fr|en&skin=<id>&scope=org&routine=1 (same as approvals-page)
const params = new URLSearchParams(location.search);
params.set("today", "1");
if (!params.has("n")) params.set("n", "3");
history.replaceState(null, "", `${location.pathname}?${params}`);
// The gallery has no Sagax server: without this the live-events stream hits
// /api/events, gets a 404 and logs a console error on every capture.
class SilentEventSource {
  onmessage = null;
  onerror = null;
  onopen = null;
  readyState = 0;
  constructor(readonly url: string) {}
  addEventListener() {}
  removeEventListener() {}
  close() {}
}
(window as unknown as { EventSource: unknown }).EventSource = SilentEventSource;
await import("./approvals-page");
export {};
