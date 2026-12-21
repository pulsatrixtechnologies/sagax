// The device surface a send comes from, for the ledger's `via` field
// (server/usage/usage-turn-fields.ts): one word from the app's fixed
// catalog, never a device id. The desktop app answers behind its own
// bridge; a browser is a phone, a watch or the web by its user agent.

/** The surface this client sends as: desktop, phone, watch or web. */
export function clientTurnVia(): string {
  if (typeof window === "undefined") return "web";
  if (window.ogb?.desktopAppVersion) return "desktop";
  const agent = navigator.userAgent ?? "";
  if (/Apple Watch|WearOS|watch\s?os/i.test(agent)) return "watch";
  if (/Android|iPhone|iPad|iPod/i.test(agent)) return "phone";
  return "web";
}
