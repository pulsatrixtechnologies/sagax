// @vitest-environment happy-dom
// The Devices page mounted whole (Settings > Permissions > My devices, #6086), in the
// contexts a person opens it from: the desktop app on its own computer, the
// same app on an organization server, a browser on a server. What it must
// hold: every control of the former Remote access screen, reached and working;
// one device list, with a device's session as a row of it and never a list of
// its own, and nobody else's session; "Pairing code" only where a code can be
// made; the shared segmented control for the choice; every word in the page's
// language.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { settingSpec } from "../../../shared/settings-actions";
import type { CompanionAccountState } from "@/types/ogb";
import type { CompanionState } from "../PhoneSetupFlow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const f = vi.hoisted(() => ({
  advanced: true,
  reveal: vi.fn((root: unknown) => Boolean(root)),
  phonePairing: 0,
  org: null as null | { link: { state: string } },
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => f.advanced, setAdvancedMode: () => {}, INTERFACE_MODE_KEY: "interface-mode" }));
vi.mock("../../lib/perspicax-org", () => ({ loadPerspicaxOrg: () => Promise.resolve(f.org) }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  useStore: () => ({ state: { config: { profile: { email: "ada@example.com" } }, appSettingsPhonePairing: f.phonePairing }, dispatch: vi.fn() }),
}));
vi.mock("@/lib/phone-pairing", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/phone-pairing")>(),
  revealPhonePairing: f.reveal,
}));
const { DevicesSettings } = await import("./DevicesSettings");

/** The host of the desktop app on its own computer, as the page reads and changes it. */
function hostState(over: Partial<CompanionState> = {}): CompanionState {
  return {
    enabled: true,
    keepAwake: false,
    routes: { wifi: false, tailscale: true },
    port: 8790,
    devices: [
      { id: "ph-1", name: "Ada mobile", createdAt: NOW, lastSeenAt: NOW, cloudDesktopAccess: true },
      { id: "ph-2", name: "Nimbus mini", createdAt: NOW, lastSeenAt: NOW, cloudDesktopAccess: true, browserControlAccess: true },
    ],
    connectedDeviceIds: ["ph-1"],
    pairing: null,
    tailscale: "100.64.12.34",
    tailnetName: "studio.acme.ts.net",
    lan: "192.168.1.24",
    addresses: ["100.64.12.34", "192.168.1.24"],
    discovery: { advertising: true, name: "Studio computer" },
    endpoints: [
      { url: "https://route.acme.example/", kind: "hosted", priority: 0 },
      { url: "http://192.168.1.24:8790", kind: "lan", priority: 2 },
    ],
    ...over,
  };
}

interface Server {
  session: object;
  config: object;
  bridge: object;
  sessions: { current: string | null; sessions: object[] };
  ended: string[];
  /** What the server answers to a request for a pairing code. */
  offer: object;
}
let server: Server;
let host: CompanionState;
let account: CompanionAccountState;
const companion = {
  state: vi.fn(async () => host),
  start: vi.fn(async () => host),
  stop: vi.fn(async () => host),
  keepAwake: vi.fn(async () => host),
  setRoute: vi.fn(async () => host),
  refreshTailscale: vi.fn(async () => host),
  // a pairing window that opens, as the host answers when it can
  pairing: vi.fn(async (open: boolean) => { host = { ...host, pairing: open ? { code: "123456", token: `sgx_pair_${"a".repeat(43)}`, expiresAt: Date.now() + 300_000 } : null }; return host; }),
  cloudDesktop: vi.fn(async () => host),
  browserControl: vi.fn(async () => host),
  revoke: vi.fn(async () => host),
};
const companionAccount = {
  state: vi.fn(async () => account),
  requestCode: vi.fn(async () => account),
  verifyCode: vi.fn(async () => account),
  retry: vi.fn(async () => account),
  signOut: vi.fn(async () => account),
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  const ended = /\/api\/me\/sessions\/([\w-]+)$/.exec(url);
  if (ended && init?.method === "DELETE") {
    server.ended.push(ended[1]!);
    server.sessions.sessions = server.sessions.sessions.filter((session) => (session as { id: string }).id !== ended[1]);
    return json({ ok: true });
  }
  if (url.endsWith("/api/auth/pairing") && init?.method === "POST") return json(server.offer);
  if (url.endsWith("/api/me/sessions")) return json(server.sessions);
  if (url.endsWith("/api/auth/session")) return json(server.session);
  if (url.endsWith("/api/config")) return json(server.config);
  if (url.endsWith("/api/me/desktop-bridge")) return json(server.bridge);
  return json({ error: "not in this test" }, 404);
});

let root: Root;
let page: HTMLDivElement;
const settle = async () => { for (let turn = 0; turn < 6; turn++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
async function mount(where: "desktop" | "browser" | "server-mode" = "desktop") {
  (globalThis as { ogb?: unknown }).ogb = where === "desktop" ? { companion, companionAccount } : where === "server-mode" ? {} : undefined;
  await act(async () => { root.render(createElement(DevicesSettings)); });
  await settle();
}
const row = (id: string) => page.querySelector<HTMLElement>(`[data-settings-row="${id}"]`)!;
const toggle = (id: string) => row(id).querySelector<HTMLElement>('[role="switch"]')!;
const click = async (element: Element | null | undefined) => { await act(async () => { (element as HTMLElement).click(); }); await settle(); };
const deviceRow = (name: string) => [...page.querySelectorAll<HTMLElement>("[data-my-device]")].find((candidate) => candidate.querySelector("[data-my-device-name]")?.textContent === name);
const names = () => [...page.querySelectorAll("[data-my-device-name]")].map((name) => name.textContent);
const methods = () => page.querySelector<HTMLElement>('[role="radiogroup"]');

beforeEach(() => {
  setLocale("en");
  vi.clearAllMocks();
  f.advanced = true; f.phonePairing = 0; f.org = null;
  host = hostState();
  account = { available: true, status: "ready", email: "ada@example.com" };
  // the desktop app on its own server: the owner on the box, codes on, no organization bridge
  server = { session: { kind: "loopback" }, config: { membership: { authority: "local", pairingCodes: true } }, bridge: { offered: false }, sessions: { current: null, sessions: [] }, ended: [], offer: { id: "o-1", code: "ABCD-EFGH-JKLM", expiresAt: Date.now() + 300_000, url: "https://bots.example.com/pair#code=ABCD-EFGH-JKLM", hint: null } };
  vi.stubGlobal("fetch", fetchStub);
  page = document.createElement("div");
  document.body.append(page);
  root = createRoot(page);
});
afterEach(() => {
  act(() => root.unmount());
  page.remove();
  vi.unstubAllGlobals();
  delete (globalThis as { ogb?: unknown }).ogb;
});

describe("remote access keeps every control of the former screen", () => {
  // #6385: every switch of this group is a registered settings action, so a
  // bot that asks for it changes it instead of hearing "Unknown setting key"
  it("each switch of the Remote access group has a sagax_settings key", () => {
    const screen = readFileSync(join(__dirname, "RemoteAccessGroup.tsx"), "utf8");
    const switches: Array<[string, string]> = [
      // the screen's row id, the registered key
      ["remoteAccess", "device.remoteAccess"],
      ["remoteKeepAwake", "device.remoteKeepAwake"],
      ["remoteWifiRoute", "device.remoteRoute"],
      ["remoteTailnetRoute", "device.remoteRoute"],
    ];
    for (const [rowId, key] of switches) {
      // the row exists on the screen...
      expect(screen, rowId).toContain(`rowId="${rowId}"`);
      // ...and names a registered setting a bot can read and change
      expect(settingSpec(key), key).toBeDefined();
    }
  });
  it.each(["phone", "code"])("reports a failed switch once with %s selected", async (method) => {
    companion.stop.mockRejectedValueOnce(new Error("internal failure"));
    await mount();
    if (method === "code") await click(methods()!.querySelectorAll('[role="radio"]')[1]);
    await click(toggle("remoteAccess"));
    const errors = [...page.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
    expect(errors).toEqual(["Remote access could not be updated. Try again."]);
    expect(page.textContent).not.toContain("Advanced & troubleshooting");
  });

  it("reports a host failure once in the Tailscale row", async () => {
    host = hostState({ error: "The host could not open the route." });
    await mount();
    expect(page.textContent!.split(host.error!)).toHaveLength(2);
    expect(row("remoteTailscale").textContent).toContain(host.error);
    expect(page.querySelector("[data-devices-paired]")).toBeNull();
  });

  it("gives each direct way in its own switch, and each one turns off again", async () => {
    await mount();
    expect(row("remoteWifiRoute").textContent).toContain("Same Wi-Fi");
    expect(toggle("remoteWifiRoute").getAttribute("aria-checked")).toBe("false");
    await click(toggle("remoteWifiRoute"));
    expect(companion.setRoute).toHaveBeenCalledWith("wifi", true);

    expect(row("remoteTailnetRoute").textContent).toContain("Private network");
    expect(toggle("remoteTailnetRoute").getAttribute("aria-checked")).toBe("true");
    await click(toggle("remoteTailnetRoute"));
    expect(companion.setRoute).toHaveBeenCalledWith("tailscale", false);
    expect(companion.stop).not.toHaveBeenCalled();
  });

  it("turns the private network on through the check, which learns its name", async () => {
    host = hostState({ routes: { wifi: true, tailscale: false } });
    await mount();
    await click(toggle("remoteTailnetRoute"));
    expect(companion.refreshTailscale).toHaveBeenCalledTimes(1);
    expect(companion.setRoute).not.toHaveBeenCalled();
  });

  it("pairs on this Wi-Fi with a secure access account already signed in", async () => {
    await mount();
    const pairOnWifi = row("remoteWifiPairing").querySelector<HTMLElement>('[data-pair-through="wifi"]')!;
    expect(pairOnWifi.textContent).toBe("Pair on this Wi-Fi");
    expect(page.querySelector("[data-pairing-route]")!.textContent).toContain("Secure HTTPS pairing");
    await click(pairOnWifi);
    // the phone flow now goes through this network, and says so
    expect(page.querySelector("[data-pairing-route]")!.textContent).toContain("Direct Wi-Fi pairing");
    expect(page.querySelector<HTMLElement>('[data-phone-pairing="computer"]')!.hidden).toBe(false);
    expect(companion.pairing).toHaveBeenCalledWith(true);
  });

  it("shows who the secure access account is, and signs it out", async () => {
    await mount();
    expect(row("remoteAccount").textContent).toContain("Signed in as ada@example.com.");
    expect(row("remoteAccount").querySelector("[data-secure-account-retry]")).toBeNull();
    await click(row("remoteAccount").querySelector("[data-secure-account-signout]"));
    expect(companionAccount.signOut).toHaveBeenCalledTimes(1);
  });

  it("offers a retry when secure access needs attention, and nothing to press when signed out", async () => {
    account = { available: true, status: "error", message: "Secure access needs attention." };
    await mount();
    expect(row("remoteAccount").textContent).toContain("Secure access needs attention.");
    await click(row("remoteAccount").querySelector("[data-secure-account-retry]"));
    expect(companionAccount.retry).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    root = createRoot(page);
    account = { available: true, status: "signed-out" };
    await mount();
    expect(row("remoteAccount").textContent).toContain("You’ll be asked to sign in when you pair a device.");
    expect(row("remoteAccount").querySelector("button")).toBeNull();
  });

  it("shows the secure account failure once when the phone sign-in is open", async () => {
    host = hostState({ endpoints: [] });
    account = { available: true, status: "error", message: "Secure access needs attention." };
    await mount();
    await click(page.querySelector('[data-phone-pairing="computer"] [data-phone-pairing-action]'));
    expect(page.querySelector('[data-phone-pairing="computer"]')?.textContent).toContain(account.message);
    expect(page.textContent!.split(account.message!)).toHaveLength(2);

    await click(methods()!.querySelectorAll('[role="radio"]')[1]);
    expect(row("remoteAccount").textContent).toContain(account.message);
    expect(page.textContent!.split(account.message!)).toHaveLength(2);
  });

  it("says a paired device keeps working away from this network once the secure route is up", async () => {
    await mount();
    expect(page.querySelector("[data-works-away]")?.textContent).toContain("Works away from home");
    expect(row("remoteAccess")).not.toBeNull();
    expect(row("remoteKeepAwake")).not.toBeNull();
    expect(row("remoteTailscale").textContent).toContain("Pair over Tailscale");
    expect(page.querySelector("[data-connection-routes]")!.getAttribute("data-connection-routes")).toBe("4");
  });
});

describe("the page's one device list", () => {
  it("names this computer where the server lists no device, with the phones paired to it", async () => {
    await mount();
    expect(names()).toEqual(["Studio computer", "Ada mobile", "Nimbus mini"]);
    expect(page.querySelectorAll("[data-my-devices]")).toHaveLength(1);
    expect(deviceRow("Studio computer")!.querySelector("[data-my-device-current]")).not.toBeNull();
  });

  it("puts a device's session on a row of the same list, and never draws a second list", async () => {
    server.sessions = { current: null, sessions: [
      { id: "s-2", label: "Travel laptop", scopes: ["admin", "client"], lastSeenAt: NOW, expiresAt: NOW + 1 },
      { id: "s-3", label: "Nimbus mini", scopes: ["client"], lastSeenAt: NOW, expiresAt: NOW + 1 },
    ] };
    await mount();
    // the session of a device already listed joins its row; another gets a row of the same list
    expect(names()).toEqual(["Studio computer", "Ada mobile", "Nimbus mini", "Travel laptop"]);
    expect(page.querySelectorAll("[data-my-devices]")).toHaveLength(1);
    expect(page.textContent).not.toContain("Paired devices");
    expect(page.textContent).not.toContain("Signed-in devices");
    expect(deviceRow("Travel laptop")!.textContent).toContain("Browser or app");
    expect(deviceRow("Travel laptop")!.textContent).toContain("Full access");
    expect(deviceRow("Nimbus mini")!.textContent).toContain("Chat and approvals only");

    await click(deviceRow("Travel laptop")!.querySelector("[data-my-device-more]"));
    const items = [...deviceRow("Travel laptop")!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Sign out"]);
    await click(items[0]);
    expect(server.ended).toEqual(["s-2"]);
    expect(names()).toEqual(["Studio computer", "Ada mobile", "Nimbus mini"]);
  });

  it("lets a member sign out another device without showing a pairing code", async () => {
    server.session = { kind: "session", id: "s-me", label: "This browser", scopes: ["client"], expiresAt: NOW + 1 };
    server.sessions = { current: "s-me", sessions: [
      { id: "s-me", label: "This browser", scopes: ["client"], lastSeenAt: NOW, expiresAt: NOW + 1 },
      { id: "s-mine", label: "Ada tablet", scopes: ["client"], lastSeenAt: NOW, expiresAt: NOW + 1 },
    ] };
    await mount("browser");
    expect(names()).toEqual(["This browser", "Ada tablet"]);
    expect(deviceRow("This browser")!.querySelector("[data-my-device-more]")).toBeNull();
    expect(page.querySelector("[data-add-device-code]")).toBeNull();
    expect(fetchStub.mock.calls.some(([url]) => String(url).endsWith("/api/auth/sessions"))).toBe(false);

    await click(deviceRow("Ada tablet")!.querySelector("[data-my-device-more]"));
    await click(deviceRow("Ada tablet")!.querySelector("[data-my-device-signout]"));
    expect(server.ended).toEqual(["s-mine"]);
    expect(names()).toEqual(["This browser"]);
  });

  it("keeps a phone's browser access off until granted, and hides that switch in Simple", async () => {
    await mount();
    const switches = (name: string) => [...deviceRow(name)!.querySelectorAll<HTMLElement>('[data-my-device-paired] [role="switch"]')];
    // an older host that says nothing about the browser means "no"
    expect(switches("Ada mobile").map((control) => control.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(switches("Nimbus mini").map((control) => control.getAttribute("aria-checked"))).toEqual(["true", "true"]);

    act(() => root.unmount());
    root = createRoot(page);
    f.advanced = false;
    await mount();
    expect(switches("Ada mobile")).toHaveLength(1);
    expect(page.querySelector('[data-settings-group="devicesRemote"]')).toBeNull();
    expect(deviceRow("Ada mobile")!.textContent).toContain("Allow computer view");
    expect(page.textContent).not.toContain("Allow browser control");
  });
});

describe("Add a device offers only what works here", () => {
  it("offers the phone or a pairing code on the desktop app's own server, with the shared segmented control", async () => {
    await mount();
    const choice = methods()!;
    const radios = [...choice.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.map((radio) => radio.textContent)).toEqual(["Your phone", "Pairing code"]);
    // the shared control: only the chosen segment is in the tab order, and the arrow keys pick
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1]);
    await act(async () => { choice.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(methods()!.getAttribute("data-add-device-method")).toBe("code");
    expect(page.querySelector<HTMLElement>("[data-add-device-code]")!.hidden).toBe(false);
    expect(page.querySelector("[data-add-device-code]")!.textContent).toContain("Create pairing code");
    expect(page.querySelector<HTMLElement>('[data-phone-pairing="computer"]')!.hidden).toBe(true);
  });

  it("draws no pairing code on an organization server: the phone flow alone, no choice", async () => {
    server.session = { kind: "session", id: "s-me", label: "Studio computer", scopes: ["admin", "client"], expiresAt: NOW + 1 };
    f.org = { link: { state: "linked" } };
    await mount();
    expect(methods()).toBeNull();
    expect(page.textContent).not.toContain("Pairing code");
    expect(page.textContent).not.toContain("pairing codes are turned off");
    expect(page.querySelector("[data-add-device-code]")).toBeNull();
    expect(page.querySelector<HTMLElement>('[data-phone-pairing="computer"]')!.hidden).toBe(false);
  });

  it("draws no pairing code where the server turned codes off, or for a session that may not make one", async () => {
    server.config = { membership: { authority: "portal", pairingCodes: false } };
    await mount();
    expect(methods()).toBeNull();
    expect(page.querySelector("[data-add-device-code]")).toBeNull();

    act(() => root.unmount());
    root = createRoot(page);
    server.config = { membership: { authority: "local", pairingCodes: true } };
    server.session = { kind: "session", id: "s-chat", label: "Staff phone", scopes: ["client"], expiresAt: NOW + 1 };
    await mount();
    expect(methods()).toBeNull();
    expect(page.querySelector("[data-add-device-code]")).toBeNull();
    expect(page.querySelector('[data-phone-pairing="server"]')).toBeNull();
  });

  it("offers the pairing code alone in a browser on a server that hands codes out", async () => {
    server.session = { kind: "session", id: "s-me", label: "Browser", scopes: ["admin", "client"], expiresAt: NOW + 1 };
    await mount("browser");
    expect(methods()).toBeNull();
    expect(page.querySelector('[data-phone-pairing="computer"]')).toBeNull();
    expect(page.querySelector("[data-add-device-code]")!.textContent).toContain("Create pairing code");
    const hint = page.querySelector("[data-add-device-desktop-only]")!;
    expect(hint.textContent).toContain("Open Devices in the desktop app");
    expect(hint.querySelector("a, button")).toBeNull();
    // no host here: remote access is this computer's, in the desktop app
    expect(page.querySelector('[data-settings-group="devicesRemote"]')).toBeNull();
  });

  it.each(["browser", "server-mode"] as const)("hides Add a device on an organization server in %s", async (where) => {
    server.session = { kind: "session", id: "s-me", label: "Browser", scopes: ["client"], expiresAt: NOW + 1 };
    f.org = { link: { state: "linked" } };
    await mount(where);
    expect(page.querySelector('[data-settings-group="devicesAdd"]')).toBeNull();
  });

  it("reveals a requested phone flow only once, after the host has loaded", async () => {
    f.phonePairing = 1;
    let finish!: (state: CompanionState) => void;
    companion.state.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await mount();
    expect(f.reveal).not.toHaveBeenCalled();
    await act(async () => { finish(host); });
    await settle();
    expect(f.reveal).toHaveBeenCalledExactlyOnceWith(page.querySelector('[data-phone-pairing="computer"]'));
    await act(async () => { root.render(createElement(DevicesSettings)); });
    expect(f.reveal).toHaveBeenCalledTimes(1);
  });

  it("does not reveal the phone flow on a plain visit", async () => {
    await mount();
    expect(f.reveal).not.toHaveBeenCalled();
  });

  it("reveals the phone flow again on a new request after leaving Settings", async () => {
    f.phonePairing = 1;
    await mount();
    await act(async () => { root.render(null); });
    f.phonePairing = 2;
    await mount();
    expect(f.reveal).toHaveBeenCalledTimes(2);
  });

  it("goes back to the phone flow when a pairing request opens the page", async () => {
    await mount();
    await click(methods()!.querySelectorAll<HTMLElement>('[role="radio"]')[1]);
    expect(methods()!.getAttribute("data-add-device-method")).toBe("code");
    f.phonePairing = 1;
    await act(async () => { root.render(createElement(DevicesSettings)); });
    await settle();
    expect(methods()!.getAttribute("data-add-device-method")).toBe("phone");
    expect(page.querySelector<HTMLElement>('[data-phone-pairing="computer"]')!.hidden).toBe(false);
  });
});

describe("the pairing notes reach the page", () => {
  it("shows no phone QR for an address the phone app refuses, and names that address", async () => {
    server.offer = { id: "o-1", code: "ABCD-EFGH-JKLM", expiresAt: Date.now() + 300_000, url: "http://homeserver:8799/pair#code=ABCD-EFGH-JKLM", hint: null };
    await mount();
    await click(methods()!.querySelectorAll<HTMLElement>('[role="radio"]')[1]);
    await click(page.querySelector('[data-add-device-code] [data-phone-pairing-action]'));
    const code = page.querySelector<HTMLElement>("[data-add-device-code]")!;
    expect(code.textContent).toContain("ABCD-EFGH-JKLM");
    expect(code.querySelector("[data-pair-app-refuses]")!.textContent).toContain("homeserver:8799");
    expect(code.querySelector("svg")).toBeNull();
  });

  it("shows the QR for an address the phone app takes", async () => {
    await mount();
    await click(methods()!.querySelectorAll<HTMLElement>('[role="radio"]')[1]);
    await click(page.querySelector('[data-add-device-code] [data-phone-pairing-action]'));
    const code = page.querySelector<HTMLElement>("[data-add-device-code]")!;
    expect(code.querySelector("[data-pair-app-refuses]")).toBeNull();
    expect(code.querySelector("svg")).not.toBeNull();
  });

  it("names a host firewall that would drop the phone, on the Wi-Fi pairing", async () => {
    host = hostState({ hostFirewall: "ufw" });
    await mount();
    expect(page.querySelector("[data-host-firewall]")).toBeNull();
    await click(row("remoteWifiPairing").querySelector('[data-pair-through="wifi"]'));
    expect(page.querySelector('[data-phone-pairing="computer"] [data-host-firewall]')!.textContent).toContain("sudo ufw allow 8790/tcp");
  });
});

describe("the page in French", () => {
  it("has no English word on its address rows, and one word for pairing", async () => {
    setLocale("fr");
    await mount();
    const routes = page.querySelector<HTMLElement>("[data-connection-routes]")!;
    const reveal = [...routes.querySelectorAll("button")].map((button) => button.textContent).filter(Boolean);
    expect(reveal).toEqual(["Afficher", "Afficher", "Afficher", "Afficher"]);
    expect(routes.querySelector('button[aria-label^="Copier"]')).not.toBeNull();
    expect(routes.textContent).not.toMatch(/Reveal|Hide/);
    await click(routes.querySelector("button"));
    expect(routes.querySelector("button")!.textContent).toBe("Masquer");
    expect(page.textContent).not.toMatch(/[Aa]ppairage|[Aa]ssoci/);
    expect(page.textContent).not.toMatch(/[–—]/);
    setLocale("en");
  });
});
