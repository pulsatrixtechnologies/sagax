// Isolated views for headless comparisons. The store runs the same view
// actions as the app, and fixture responses keep all traffic in the gallery.
import { useReducer } from "react";
import { createRoot } from "react-dom/client";

import { ConfirmProvider } from "../components/ConfirmProvider";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { RemoteSessionsAdminPage } from "../components/remote-session/RemoteSessionsAdminPage";
import { profilePageEnabled } from "../lib/feature-flags";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type AppState, type Bot } from "../state/store";
import { computersFixture } from "./my-profile-computers-fixture";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skin = params.get("skin") as SkinId | null;
const enabled = params.get("profile") !== "0";
const organization = params.get("personal") !== "1";
const empty = params.get("empty") === "1";
const available = params.get("unavailable") !== "1";
applySkin(skin && SKIN_IDS.includes(skin) ? skin : readSkin());
await loadLocale(params.get("lang") ?? "en");

const { host, hosts, devices, sessions, log } = computersFixture();
if (params.get("desktop") === "1") {
  const bridge = {
    state: async () => ({
      enabled: true, keepAwake: false, pairing: null,
      discovery: { name: "Ada's computer" },
      devices: [{ id: "paired-1", name: "Ada's paired phone", lastSeenAt: Date.now() - 900_000, cloudDesktopAccess: false }],
    }),
  };
  (window as unknown as { ogb: { companion: typeof bridge } }).ogb = { companion: bridge };
}
const config = { profile: { name: "Ada" }, features: { profilePage: enabled } } as AppState["config"];
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
  if (!path.startsWith("/api/")) return realFetch(input, init);
  if (path === "/api/config") return Response.json(config);
  if (path === "/api/auth/session") return Response.json({ kind: "loopback" });
  if (path === "/api/org" && organization) {
    return Response.json({ org: { name: "Example", identity: { kind: "perspicax", issuer: "https://example.com" } }, link: { state: "ok" }, viewerRole: "member" });
  }
  if (path === "/api/me/desktop-bridge") return Response.json({ connected: true, tunnel: false, activity: [], desktops: [], devices: empty ? [] : organization ? devices : [] });
  if (path === "/api/admin/remote-sessions/hosts") return Response.json({ hosts: empty || !available ? [] : hosts, available });
  if (path === "/api/admin/remote-sessions") return Response.json({ sessions: empty ? [] : sessions, admin: false });
  if (path.startsWith("/api/admin/remote-sessions/") && path.endsWith("/logs")) return Response.json({ entries: path.endsWith("/live/logs") ? log : [] });
  if (path === "/api/host-computers") {
    return Response.json({ hosts: [{ hostId: host.hostId, name: host.hostname, os: "windows", online: true, botComputer: true, tags: ["Research"], shellOnly: false, access: "always", modes: {}, vm: null }] });
  }
  return Response.json({}, { status: 404 });
};

const start: AppState = {
  ...initialState, config, connected: true, hydrated: true,
  bots: [{ id: "nimbus", name: "Nimbus", chiefOfStaff: true }, { id: "ada", name: "Ada" }] as Bot[],
};
const opened = reducer(start, enabled
  ? { type: "showProfile", view: params.get("tab") === "sessions" ? "remote-sessions" : "remote" }
  : { type: "showRemoteSessions" });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function Gallery() {
  const [state, dispatch] = useReducer(reducer, opened);
  return (
    <BotEditorStore value={{ state, dispatch, ...commands } as never}>
      <ConfirmProvider>
        <div className="flex h-screen bg-app text-ink">
          <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
            {profilePageEnabled(state.config)
              ? <MyProfileHost organization={organization} onRoutinesBack={() => dispatch({ type: "showChat" })} onOpenRoom={() => {}} />
              : <RemoteSessionsAdminPage />}
          </div>
        </div>
      </ConfirmProvider>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
