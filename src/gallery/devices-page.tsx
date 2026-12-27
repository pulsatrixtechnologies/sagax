/** Isolated gallery for screenshots of the Devices page (Settings > Permissions >
 * Devices, #6086), not shipped: the page's one device list, the way to add a
 * device, remote access to this computer, and the row Settings > Computer keeps
 * where its own device list used to be. &skin=<id>, &lang=<code>, and
 * &view=desktop (the desktop app on its own computer, Advanced; the default),
 * &view=simple (the same in Simple mode) or &view=browser (a browser on a
 * server that hands out pairing codes), &view=organization (desktop on a
 * remote organization server), &view=member (a signed-in browser without
 * installation permissions), or &view=error (a failed remote access switch).
 *
 * The host (window.ogb.companion and its secure access account), the server's
 * device bridge and its sessions are mocked here, so the page shows a steady
 * readable state: this computer, another one with what bots may do with it, a
 * phone paired to this computer (its own switches, on the row of that phone),
 * a phone only this computer knows and a browser signed in to the server,
 * which each get a row of the same list rather than a list of their own. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "../state/store";
import { BotWorkplaceSettings, DevicesPageEntry } from "../components/settings/BotWorkplaceSettings";
import { DevicesSettings } from "../components/settings/DevicesSettings";
import { SettingsGroup } from "../components/SettingsPrimitives";
import type { AccountBridge, CompanionBridge, CompanionState, PhoneDevice } from "../components/PhoneSetupFlow";
import type { DesktopBridgeStatus, MyDevice } from "../lib/desktop-bridge";
import { INTERFACE_MODE_KEY } from "../lib/interface-mode";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
const view = params.get("view") ?? "desktop";
const organization = view === "organization";
const member = view === "member";
const browser = view === "browser" || member;
// what a paired phone may do with the browser is an advanced row: the capture
// shows the page as a person in Advanced mode sees it, unless it asks for Simple
try {
  localStorage.setItem(INTERFACE_MODE_KEY, view === "simple" ? "simple" : "advanced");
} catch { /* storage refused */ }

const now = Date.now();
const pairedPhones: PhoneDevice[] = [
  { id: "ph-1", name: "Ada mobile", createdAt: now - 40 * 86_400_000, lastSeenAt: now - 60_000, cloudDesktopAccess: true, browserControlAccess: true },
  { id: "ph-2", name: "Nimbus mini", createdAt: now - 9 * 86_400_000, lastSeenAt: now - 2 * 86_400_000, cloudDesktopAccess: false, browserControlAccess: false },
];

const companionState: CompanionState = {
  enabled: true,
  keepAwake: true,
  routes: { wifi: true, tailscale: true },
  port: 8790,
  devices: pairedPhones,
  connectedDeviceIds: ["ph-1"],
  pairing: null,
  tailscale: "100.64.12.34",
  tailnetName: "studio.computer.acme.ts.net",
  lan: "192.168.1.24",
  addresses: ["100.64.12.34", "192.168.1.24", "127.0.0.1"],
  discovery: { advertising: true, name: "Studio computer" },
  // the routes the host advertises, in the shape the host sends them: an origin,
  // a tailnet MagicDNS name, the Wi-Fi address (src/lib/companion-pairing.ts)
  endpoints: [
    { url: "https://route.acme.example/", kind: "hosted", priority: 0 },
    { url: "http://studio.computer.acme.ts.net:8790", kind: "tailnet", priority: 1 },
    { url: "http://192.168.1.24:8790", kind: "lan", priority: 2 },
  ],
};

const companion: CompanionBridge = {
  state: async () => companionState,
  start: async () => companionState,
  stop: async () => {
    if (view === "error") throw new Error("fixture: remote access update failed");
    return companionState;
  },
  keepAwake: async () => companionState,
  refreshTailscale: async () => companionState,
  pairing: async () => companionState,
  cloudDesktop: async () => companionState,
  browserControl: async () => companionState,
  setRoute: async () => companionState,
  revoke: async () => companionState,
};
// the secure access account the secure route runs on, signed in
const account = { available: true, status: "ready" as const, email: "ada@example.com" };
const companionAccount: AccountBridge = {
  state: async () => account,
  requestCode: async () => account,
  verifyCode: async () => account,
  retry: async () => account,
  signOut: async () => account,
};
// a browser has no host: the page then offers the server's pairing code alone
const galleryWindow = globalThis as { ogb?: object };
if (organization) galleryWindow.ogb = { remoteClient: { active: true } };
else if (!browser) galleryWindow.ogb = { companion, companionAccount };

const devices: MyDevice[] = [
  { key: "this", name: "Studio computer", kind: "computer", platform: "darwin", online: true, lastSeenAt: now, current: true, access: "always", desktopId: "d1" },
  { key: "desk", name: "Office desktop", kind: "computer", platform: "win32", online: true, lastSeenAt: now - 30_000, current: false, access: "ask", desktopId: "d2" },
  { key: "laptop", name: "Travel laptop", kind: "computer", platform: "darwin", online: false, lastSeenAt: now - 3 * 86_400_000, current: false, access: "never", desktopId: "d3" },
  { key: "phone-ada", name: "Ada mobile", kind: "phone", platform: "ios", online: true, lastSeenAt: now - 60_000, current: false, access: null, desktopId: null },
];

const status: DesktopBridgeStatus = {
  connected: true,
  tunnel: false,
  workplace: { network: "all", place: "computer" },
  // the audit per computer (#8611): rows on two of the person's computers,
  // each with the turn it came from
  activity: [
    { at: now - 5 * 60_000, target: "user-desktop", kind: "tool", detail: "read_file quarterly-report.md", ok: true, computer: "d2", botId: "bot-demo", threadId: "th-demo" },
    { at: now - 12 * 60_000, target: "user-desktop", kind: "tool", detail: "run_cmd git status", ok: true, computer: "d1", botId: "bot-demo", threadId: "th-demo" },
    { at: now - 30 * 60_000, target: "user-desktop", kind: "tool", detail: "write_file notes/todo.md", ok: false, computer: "d1" },
    { at: now - 45 * 60_000, target: "user-sandbox", kind: "tool", detail: "run_cmd pytest -q", ok: true },
  ],
  routedThisSession: 2,
  devices,
  desktops: [
    { id: "d1", name: "Studio computer", platform: "darwin", online: true, busy: false, lastSeenAt: now },
    { id: "d2", name: "Office desktop", platform: "win32", online: true, busy: false, lastSeenAt: now - 30_000 },
    { id: "d3", name: "Travel laptop", platform: "darwin", online: false, busy: false, lastSeenAt: now - 3 * 86_400_000 },
  ],
};

const sessions = [
  { id: "s-1", label: browser ? "Browser on Travel laptop" : "Sagax on this computer", scopes: member ? ["client"] : ["admin", "client"], lastSeenAt: now, expiresAt: now + 30 * 86_400_000 },
  // an application with the name of a device keeps a row of its own (#9826)
  { id: "s-3", label: "Office desktop", scopes: ["client"], lastSeenAt: now - 3_600_000, expiresAt: now + 30 * 86_400_000, application: { space: { name: "Support" }, actions: ["agents.read"] } },
  // a one-time link opened one remote session on that computer (#9646)
  { id: "s-4", label: "Office desktop", scopes: ["client"], lastSeenAt: now - 600_000, expiresAt: now + 3_600_000, remoteSession: { id: "ab12cd34ef56" } },
  { id: "s-2", label: "Tablet browser", scopes: ["client"], lastSeenAt: now - 2 * 86_400_000, expiresAt: now + 30 * 86_400_000 },
];

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const original = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  // a browser on a solo server: no device bridge, the list is the sessions
  if (url.includes("/api/me/desktop-bridge")) return json(browser ? { offered: false } : status);
  if (url.includes("/api/settings/bot")) {
    return json({ settings: { autoReviewDefault: false, timeZone: "America/Toronto", timeZoneAuto: false }, scope: "person", hostTimeZone: "UTC", effectiveTimeZone: "America/Toronto" });
  }
  if (url.includes("/api/me/signals")) {
    return json({ budget: "10", quiet: JSON.stringify({ start: "22:00", end: "07:00", timeZone: "America/Toronto" }) });
  }
  const sessionPath = new URL(url, location.href).pathname;
  if (sessionPath === "/api/me/sessions") return json({ current: "s-1", sessions });
  if (sessionPath === "/api/me/sessions/s-2" && init?.method === "DELETE") {
    sessions.pop();
    return json({ ok: true });
  }
  if (sessionPath === "/api/auth/session") {
    return json({ kind: "session", ...sessions[0] });
  }
  if (url.includes("/api/config")) return json({ ...(member && { viewer: { role: "member", operator: false } }), membership: { authority: organization ? "portal" : "local", pairingCodes: !organization } });
  // A peek of the cloud computer: asleep, never a start (D-20261207-056).
  if (sessionPath === "/api/computer/status") return json({ configured: true, state: "stopped" });
  // Nothing else of the server exists here (not an organization, no bots): a
  // plain refusal, so the store keeps its empty state instead of reading the
  // dev server's own page as an answer.
  if (new URL(url, location.href).pathname.startsWith("/api/")) return new Response(JSON.stringify({ error: "not in the gallery" }), { status: 404, headers: { "content-type": "application/json" } });
  return original(input, init);
};

function Gallery() {
  return (
    <main className="min-h-screen bg-app p-6 text-ink" data-devices-gallery="">
      <div className="mx-auto flex max-w-[680px] flex-col gap-6">
        <div data-gallery-sample="devices" className="flex flex-col gap-4">
          <DevicesSettings />
        </div>
        {/* The same block Settings > Computer draws, as the "before" capture
            shot it (src/gallery/settings-2e.html): its device list became the
            row that opens the page above. */}
        <div data-gallery-sample="computer" className="flex flex-col gap-4">
          <SettingsGroup title={t("computer.group.yours")} groupId="computer">
            <BotWorkplaceSettings status={status} />
          </SettingsGroup>
          <DevicesPageEntry />
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><StoreProvider><Gallery /></StoreProvider></StrictMode>);
