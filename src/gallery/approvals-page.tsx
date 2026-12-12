// Dev preview of the Inbox tray alone (src/components/approvals/InboxTray.tsx,
// D-20261212-052), for headless captures: the real tray over the fixtures of
// inbox-tray-scene.ts, opened above the real bell on a plain ground. The tray
// inside the real shell is app-shell-sidebar.html?tray=…. Served by Vite in
// dev at /src/gallery/approvals-page.html; not part of the packaged app.
// ?n=0|3|40&lang=fr|en&skin=<id>&scope=org (adds organization and team cards) &today=1 (a "needs you" card and a proactive proposal, #2689)
// &routine=1 (2026-11-04: the oldest card is a routine run's, named by its routine)
// &xpost=1 (#4638: the oldest card is a bot's own X post call, shown as the X draft card)
// &held=1 (#4233: what waited while the person was quiet, the "While you were quiet" group)
// &notices=1 ([M-20261210-019]: the notices that moved into the Inbox, in the app's own words;
// a ready or failed update, the release notes, and the server's state including Perspicax unreachable stay in the sidebar, M-20261210-022, D-20261210-037, D-20261210-038)
// &tab=history|journal &tray=<state> (inbox-tray-scene.ts)
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";

import { DesktopCapabilitiesProvider } from "@/components/DesktopCapabilities";
import { InboxTrayHost } from "@/components/approvals/InboxTrayHost";
import { SidebarInboxBell } from "@/components/SidebarInboxBell";
import { loadLocale } from "@/lib/i18n";
import { applySkin, type SkinId } from "@/lib/skins";
import { StoreProvider, useStore, type Bot } from "@/state/store";
import { inboxSceneRoute, publishSceneNotices, startInboxScene } from "./inbox-tray-scene";
import "../styles.css";

const params = new URLSearchParams(location.search);
await loadLocale(params.get("lang") ?? "fr");
applySkin((params.get("skin") ?? "pulsatrix") as SkinId);

const BOTS = [
  { id: "b-nova", name: "Nova", color: "green" },
  { id: "b-pixel", name: "Pixel", color: "orange" },
  { id: "b-echo", name: "Echo", color: "purple" },
  { id: "b-atlas", name: "Atlas", color: "blue" },
] as const;

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.origin);
  const served = inboxSceneRoute(url, init);
  if (served) return served;
  if (url.pathname.startsWith("/api/")) return new Response(JSON.stringify({ error: "preview" }), { status: 404, headers: { "content-type": "application/json" } });
  return realFetch(input, init);
};

function Hydrate() {
  const { dispatch } = useStore();
  useEffect(() => {
    const bots = BOTS.map((bot) => ({ ...bot, soul: "", tasks: [], messages: [] }) as unknown as Bot);
    dispatch({ type: "hydrate", bots, groups: [], sections: [] } as never);
    if (params.get("notices") === "1") publishSceneNotices();
    startInboxScene(BOTS);
  }, [dispatch]);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DesktopCapabilitiesProvider>
      <StoreProvider>
        <Hydrate />
        <div className="flex h-screen items-end bg-app p-3 text-ink">
          {/* the sidebar's foot row, the tray's anchor */}
          <div data-sidebar-account-row="" className="flex items-center gap-1.5 rounded-full bg-sidebar p-1"><SidebarInboxBell /></div>
        </div>
        <InboxTrayHost />
      </StoreProvider>
    </DesktopCapabilitiesProvider>
  </StrictMode>,
);
