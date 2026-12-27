// @vitest-environment happy-dom
// The Computer page's inline device list (DevicesSettings listOnly, M-20261208-056):
// AddDeviceGroup and RemoteAccessGroup are gone from it, so the only way a
// paired phone's control (Allow computer view, Allow browser, Unpair) can say
// why it failed (c.error, usePhoneSetupController.ts act()) must be drawn here
// too. Without this, a failed access change or unpair on that page left no
// reason on the page at all: it silently did nothing visible.
//
// Everything below the page's own list is mocked to a shape this test controls
// (a paired phone, a full but quiet controller): only c.error is the variable
// under test. The full Devices page is mounted for real, through the same
// mock, to show the reason is not drawn twice there.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MyDevice } from "@/lib/desktop-bridge";
import type { CompanionState, PhoneSetupController } from "../PhoneSetupFlow";
import type { CompanionAccountState } from "@/types/ogb";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PAIRED_PHONE: MyDevice = {
  key: "paired:ph-1",
  name: "Ada mobile",
  kind: "phone",
  platform: "ios",
  online: true,
  lastSeenAt: Date.UTC(2026, 11, 9, 12, 0, 0),
  access: null,
  current: false,
  desktopId: null,
};

const FAULT = "The phone could not be updated. Try again.";

/** A quiet, fully drawn host: nothing of its own says anything is wrong, so
 * the only reason the page can have is the one c.error carries. */
const HOST: CompanionState = {
  enabled: true,
  keepAwake: false,
  routes: { wifi: false, tailscale: true },
  port: 8790,
  devices: [{ id: "ph-1", name: "Ada mobile", createdAt: 1, lastSeenAt: 2, cloudDesktopAccess: true }],
  connectedDeviceIds: ["ph-1"],
  pairing: null,
  tailscale: "100.64.12.34",
  tailnetName: "studio.acme.ts.net",
  lan: "192.168.1.24",
  addresses: ["100.64.12.34", "192.168.1.24"],
  discovery: { advertising: true, name: "Studio computer" },
  endpoints: [{ url: "http://192.168.1.24:8790", kind: "lan", priority: 2 }],
};

const ACCOUNT: CompanionAccountState = { available: true, status: "ready", email: "ada@example.com" };

const f = vi.hoisted(() => ({
  advanced: true,
  api: vi.fn(), addSession: vi.fn(), copy: vi.fn(),
  phonePairing: 0,
  error: null as string | null,
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => f.advanced, setAdvancedMode: () => {}, INTERFACE_MODE_KEY: "interface-mode" }));
vi.mock("@/state/store", () => ({
  api: f.api,
  useStore: () => ({ state: { sections: ["Editorial"], config: { profile: { email: "ada@example.com" } }, appSettingsPhonePairing: f.phonePairing }, dispatch: vi.fn() }),
}));
vi.mock("@/lib/phone-pairing", () => ({ revealPhonePairing: () => true }));
// DevicesSettings imports usePhoneSetupController from the barrel "../PhoneSetupFlow";
// this mock replaces that one export, the rest of the barrel left real. Every
// other field is a real, quiet value: nothing this test drives but c.error.
vi.mock("../PhoneSetupFlow", async (importOriginal) => {
  const original = await importOriginal<typeof import("../PhoneSetupFlow")>();
  const controller = (): PhoneSetupController => ({
    state: HOST,
    account: ACCOUNT,
    phase: "qr",
    email: "ada@example.com",
    code: "",
    codeSent: false,
    busy: false,
    accountBusy: false,
    error: f.error,
    accountError: null,
    pairingLink: null,
    secondsLeft: 0,
    address: undefined,
    pairingPort: HOST.port,
    addressText: undefined,
    hostedReady: false,
    localFallback: false,
    tailscaleFallback: false,
    tailscaleAvailable: true,
    pairingExpired: false,
    setupTimedOut: false,
    setEmail: () => {},
    setCode: () => {},
    changeEmail: () => {},
    start: () => {},
    useLocal: () => {},
    useTailscale: () => {},
    refreshTailscale: () => {},
    requestCode: () => {},
    verifyCode: () => {},
    retryAccount: () => {},
    cancel: () => {},
    refreshCode: () => {},
    finish: () => {},
    skip: () => {},
    act: vi.fn(),
    accountAct: vi.fn(),
  });
  return { ...original, companionBridge: () => ({}), usePhoneSetupController: controller };
});
vi.mock("../remote-session/computer-order-rows", async (importOriginal) => {
  const original = await importOriginal<typeof import("../remote-session/computer-order-rows")>();
  return { ...original, useCloudPeek: () => "" };
});
vi.mock("../usePairingCodeAccess", async (importOriginal) => {
  const original = await importOriginal<typeof import("../usePairingCodeAccess")>();
  return { ...original, usePairingCodeAccess: () => ({ offered: false }) };
});
vi.mock("../remote-session/useMyDeviceRows", () => ({
  useMyDeviceRows: () => ({
    devices: [PAIRED_PHONE], addSession: f.addSession,
    paired: {
      [PAIRED_PHONE.key]: {
        busy: false,
        view: { value: true, disabled: false, onChange: vi.fn() },
        browser: null,
        onRemove: vi.fn(),
      },
    },
    signedIn: {}, error: null, loading: false, hasBridge: false, order: null,
  }),
}));

const { DevicesSettings } = await import("./DevicesSettings");

let root: Root;
let page: HTMLDivElement;
const settle = async () => { for (let turn = 0; turn < 4; turn++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const renderPage = async (listOnly: boolean) => {
  await act(async () => { root.render(createElement<{ listOnly: boolean }>(DevicesSettings, { listOnly })); });
  await settle();
};
const list = () => page.querySelector('[data-settings-group="devicesList"]')!;

beforeEach(() => {
  vi.clearAllMocks();
  f.advanced = true; f.phonePairing = 0; f.error = null;
  page = document.createElement("div");
  document.body.append(page);
  root = createRoot(page);
});
afterEach(() => {
  act(() => root.unmount());
  page.remove();
});

describe("the Computer page's inline device list shows a paired phone's failure", () => {
  it("draws c.error, the reason a failed access change or unpair leaves, inside the device list", async () => {
    await renderPage(true);
    // nothing to show before anything fails
    expect(list().textContent).not.toContain(FAULT);

    await act(async () => { f.error = FAULT; });
    await renderPage(true);

    // shown where the person just acted: the device list itself, not only a group
    // (AddDeviceGroup, RemoteAccessGroup) that listOnly removed
    expect(list().textContent).toContain(FAULT);
  });

  it("does not show it twice on the full Devices page, where RemoteAccessGroup already does", async () => {
    await act(async () => { f.error = FAULT; });
    await renderPage(false);

    // c.error is RemoteAccessGroup's one reason here (c.error === companion.error, and this
    // host's own status line says nothing of it), so it shows once, there, not twice.
    expect(page.textContent!.split(FAULT)).toHaveLength(2);
    expect(list().textContent).not.toContain(FAULT);
  });
});
vi.mock("@/lib/copy-text", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/copy-text")>(), copyText: f.copy,
}));

it("authorizes only the reviewed actions, retries, copies once shown and keeps only the public row", async () => {
  const session = { id: "new", label: "Plumier" };
  f.api.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ session, token: "example-only" });
  f.copy.mockResolvedValue("copied");
  const click = async (selector: string) => {
    const target = page.querySelector<HTMLElement>(selector);
    expect(target, selector).toBeTruthy();
    await act(async () => target!.click());
  };
  await renderPage(true);
  expect(page.querySelector("[data-add-application]")).toBeNull();
  await renderPage(false);
  await click("[data-add-application]");
  expect(page.querySelector("[data-review-application]")).toBeNull();
  const name = page.querySelector<HTMLInputElement>("input")!;
  const team = page.querySelector("select")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, " Plumier ");
    name.dispatchEvent(new Event("input", { bubbles: true }));
    team.value = "Editorial";
    team.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("[data-review-application]");
  expect(f.api).not.toHaveBeenCalled();
  await click('[role="switch"][aria-checked="true"]');
  expect(page.querySelector("[data-authorize]")).toBeNull();
  await click('[role="switch"]');
  await click("[data-authorize]");
  expect(page.querySelector('[role="alert"]')).toBeTruthy();
  await click("[data-authorize]");
  expect(f.api).toHaveBeenLastCalledWith("/api/me/applications", expect.objectContaining({
    method: "POST", body: JSON.stringify({ name: "Plumier", space: "Editorial", actions: ["agents.read"] }),
  }));
  expect(f.addSession).toHaveBeenCalledExactlyOnceWith(session);
  await click("[data-copy-application]");
  expect(f.copy).toHaveBeenCalledWith("example-only");
  await click("[data-close-application]");
  expect(page.textContent).not.toContain("example-only");
  await click("[data-add-application]");
  expect(page.textContent).not.toContain("example-only");
});
