// @vitest-environment happy-dom
// The Local VM's direct viewer address carries its VNC password in the
// fragment. Settings shows a "Watch screen" control for the shared VM: the
// address must never sit in the page (state, a link's href), and is asked for
// only at the click. The routine status read (on mount, then every few
// seconds) does not even receive it: the fake server below answers like the
// real one, with the address only on the read that names the open.
import { act, createElement, type FC } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ state: { config: {} }, dispatch: vi.fn() }),
}));
vi.mock("@/lib/viewer", async (original) => ({ ...await original<typeof import("@/lib/viewer")>(), canManageComputers: () => true }));
vi.mock("@/lib/desktop-bridge", async (original) => ({ ...await original<typeof import("@/lib/desktop-bridge")>(), useDesktopBridgeStatus: () => null }));
vi.mock("@/components/ConfirmProvider", () => ({ useConfirm: () => async () => true }));
vi.mock("./settings/ComputerCareSettings", () => ({ ComputerCareSettings: () => null }));
vi.mock("./settings/ComputerBrowserSettings", () => ({ ComputerBrowserSettings: () => null }));
vi.mock("./settings/YourComputerCard", () => ({ YourComputerCard: () => null }));
vi.mock("./settings/OrgComputerSettings", () => ({ OrgComputerSettings: () => null }));

import { LocalComputerSection } from "./LocalComputerSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PASSWORD = "demo-invented-password";
const VIEWER = `http://127.0.0.1:6080/vnc.html#autoconnect=true&password=${PASSWORD}`;
const readyStatus = {
  runtime: "docker",
  daemonUp: true,
  image: true,
  imageMatches: true,
  container: "running",
  managed: true,
  network: "loopback",
  security: "hardened",
  persistence: "durable",
  desktopReady: true,
  ready: true,
  problem: null,
  mode: "shared",
  max_instances: 1,
  idle_timeout_ms: 600_000,
  auto: null,
  commands: { install: null, runtimeStart: null, pull: null, run: null, start: null, stop: null, remove: null, view: "http://127.0.0.1:6080/vnc.html" },
};

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount(): Promise<{ host: HTMLElement; statusReads: () => number; viewerAsks: () => number }> {
  let reads = 0;
  let asks = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/local-computer") {
      reads += 1;
      return new Response(JSON.stringify(readyStatus), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (path === "/api/local-computer?viewer=open") {
      asks += 1;
      return new Response(JSON.stringify({ ...readyStatus, viewer_url: VIEWER }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ instances: [], maxInstances: 1 }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(LocalComputerSection as FC<{ part?: "main" | "advanced" }>, { part: "advanced" })); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { host, statusReads: () => reads, viewerAsks: () => asks };
}

const watchControl = (host: HTMLElement) =>
  [...host.querySelectorAll("a, button")].find((node) => node.textContent?.includes("Watch screen")) as HTMLElement | undefined;

describe("Local VM settings: Watch screen", () => {
  it("offers the control for a ready shared VM without the viewer address anywhere in the page", async () => {
    const { host, statusReads, viewerAsks } = await mount();

    // Mounting read the status and never asked for the address.
    expect(statusReads()).toBeGreaterThan(0);
    expect(viewerAsks()).toBe(0);
    const control = watchControl(host);
    expect(control).toBeDefined();
    expect(control!.getAttribute("href")).toBeNull();
    expect(host.innerHTML).not.toContain(PASSWORD);
    expect(host.innerHTML).not.toContain("vnc.html");
  });

  it("asks for the address at the click and hands it straight to the opener", async () => {
    const openExternal = vi.fn(async (_url: string) => true);
    (window as unknown as { ogb?: unknown }).ogb = { openExternal };
    try {
      const { host, viewerAsks } = await mount();
      expect(viewerAsks()).toBe(0);

      await act(async () => {
        watchControl(host)!.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(viewerAsks()).toBe(1);
      expect(openExternal).toHaveBeenCalledExactlyOnceWith(VIEWER);
      expect(host.innerHTML).not.toContain(PASSWORD);
    } finally {
      delete (window as unknown as { ogb?: unknown }).ogb;
    }
  });

  it("on the web, reserves a tab during the click and sends it to the address once it is known", async () => {
    const tab = { closed: false, opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const { host } = await mount();

    await act(async () => {
      watchControl(host)!.click();
      expect(open).toHaveBeenCalledExactlyOnceWith("", "_blank");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(tab.opener).toBeNull();
    expect(tab.location.replace).toHaveBeenCalledExactlyOnceWith(VIEWER);
    expect(host.innerHTML).not.toContain(PASSWORD);
  });
});
