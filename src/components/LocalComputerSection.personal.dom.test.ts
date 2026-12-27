// @vitest-environment happy-dom
// A personal server answers the app's bridge probe with { offered: true }
// (server/desktop/desktop-bridge-routes.ts), never with a bridge status. Its
// own Local VM, and the folder shared with each desktop (#9879), show there.
import { act, createElement, type FC } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ state: { config: {} }, dispatch: vi.fn() }),
}));
vi.mock("@/lib/viewer", async (original) => ({ ...await original<typeof import("@/lib/viewer")>(), canManageComputers: () => true }));
vi.mock("@/components/ConfirmProvider", () => ({ useConfirm: () => async () => true }));
vi.mock("./settings/ComputerCareSettings", () => ({ ComputerCareSettings: () => null }));
vi.mock("./settings/ComputerBrowserSettings", () => ({ ComputerBrowserSettings: () => null }));
vi.mock("./settings/OrgComputerSettings", () => ({ OrgComputerSettings: () => createElement("div", { "data-org-computer": "" }) }));

import { LocalComputerSection } from "./LocalComputerSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(mode: "shared" | "per-bot", bridge: unknown): Promise<HTMLElement> {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/me/desktop-bridge") return new Response(JSON.stringify(bridge), { status: 200 });
    if (path === "/api/local-computer") {
      return new Response(JSON.stringify({
        runtime: "docker", daemonUp: true, image: true, container: "stopped", managed: true, ready: false, problem: null, mode, max_instances: 2,
        idle_timeout_ms: 600_000, auto: null, commands: {}, shared_folder: null, shared_folder_guest_path: "/mnt/shared",
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      instances: path === "/api/local-computer/instances" ? [{ botId: "b1", name: "Ada", destination: "vm", container: "stopped", managed: true, ready: false, problem: null, inUse: false, sharedFolder: null }] : [],
      maxInstances: 2, available: true, problem: null,
    }), { status: 200 });
  }));
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(LocalComputerSection as FC<{ part?: "main" | "advanced" }>, { part: "advanced" })); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return host;
}

describe("the Local VM settings of a personal server", () => {
  it.each(["shared", "per-bot"] as const)("draw the shared folder control in %s mode with the server's own probe answer", async (mode) => {
    const host = await mount(mode, { offered: true });
    expect(host.querySelector('[data-settings-row="localVm"]')).not.toBeNull();
    expect(host.querySelector("[data-shared-folder]")).not.toBeNull();
    expect(host.querySelector("[data-org-computer]")).toBeNull();
  });

  it("keep the organization's own page when there is a bridge status", async () => {
    const host = await mount("shared", { connected: false, tunnel: false, desktops: [], activity: [] });
    expect(host.querySelector("[data-org-computer]")).not.toBeNull();
    expect(host.querySelector("[data-shared-folder]")).toBeNull();
  });
});
