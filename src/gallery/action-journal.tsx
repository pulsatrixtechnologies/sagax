/** The Inbox tray on its Journal tab (2026-10-26), for headless screenshots:
 * the real tray of approvals-page.tsx over the journal, history and rule test
 * fixtures of inbox-tray-scene.ts. Not shipped in the app.
 * ?lang=<code>&skin=<id>&tab=journal|history */
const params = new URLSearchParams(location.search);
if (params.get("tab") !== "history") params.set("tab", "journal");
if (!params.has("n")) params.set("n", "0");
history.replaceState(null, "", `${location.pathname}?${params}`);
await import("./approvals-page");
export {};
