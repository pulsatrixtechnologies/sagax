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

import { activeLocale, setLocale, t } from "@/lib/i18n";
import { LocalComputerSection } from "./LocalComputerSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(mode: "shared" | "per-bot", bridge: unknown, over: object = {}, part: "main" | "advanced" = "advanced", inventory: object = {}): Promise<HTMLElement> {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/me/desktop-bridge") return new Response(JSON.stringify(bridge), { status: 200 });
    if (path === "/api/local-computer") {
      return new Response(JSON.stringify({
        runtime: "docker", daemonUp: true, image: true, container: "stopped", managed: true, ready: false, problem: null, mode, max_instances: 2,
        idle_timeout_ms: 600_000, auto: null, commands: {}, shared_folder: null, shared_folder_guest_path: "/mnt/shared", ...over,
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      instances: path === "/api/local-computer/instances" ? [{ botId: "b1", name: "Ada", destination: "vm", container: "stopped", managed: true, ready: false, problem: null, inUse: false, sharedFolder: null }] : [],
      maxInstances: 2, available: true, problem: null, ...inventory,
    }), { status: 200 });
  }));
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(LocalComputerSection as FC<{ part?: "main" | "advanced" }>, { part })); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return host;
}

describe("the Local VM settings of a personal server", () => {
  it("names the missing runtime and copy button in French", async () => {
    const previous = activeLocale();
    setLocale("fr");
    try {
      const host = await mount("shared", { offered: true }, {
        runtime: null, daemonUp: false, container: "unknown", image: false, managed: false,
        problem: "Install a supported container runtime first", commands: { install: "install example" },
      });
      expect.soft(host.querySelector('[data-settings-row="localVm"]')?.textContent).toContain(t("vm.auto.problem.no_runtime"));
      expect.soft(host.querySelector("code + button")?.getAttribute("aria-label")).toBe("Copier la commande");
    } finally {
      setLocale(previous);
    }
  });

  it.each([true, false])("localizes the matching missing runtime in both inventory messages (same reason: %s)", async (same) => {
    const previous = activeLocale();
    setLocale("fr");
    try {
      const problem = "Install a supported container runtime first";
      const reason = same ? problem : "Inventory service unavailable";
      const host = await mount("per-bot", null, {
        runtime: null, daemonUp: false, image: false, problem,
      }, "advanced", { available: false, instances: [], problem: reason });
      const expected = same ? t("vm.auto.problem.no_runtime") : reason;
      const announcement = t("vm.perBot.unavailable", { reason: expected });
      expect.soft([...host.querySelectorAll('[role="status"]')].some((node) => node.textContent === announcement)).toBe(true);
      expect.soft(host.querySelector('[aria-busy="false"] > div')?.textContent).toContain(expected);
    } finally {
      setLocale(previous);
    }
  });

  it.each(["shared", "per-bot"] as const)("draw the shared folder control in %s mode with the server's own probe answer", async (mode) => {
    const host = await mount(mode, { offered: true });
    expect(host.querySelector('[data-settings-row="localVm"]')).not.toBeNull();
    expect(host.querySelector("[data-shared-folder]")).not.toBeNull();
    expect(host.querySelector("[data-org-computer]")).toBeNull();
  });

  it("offer no removal or re-creation of a desktop no engine showed", async () => {
    const setup = { daemonUp: false, image: false, managed: false, imageMatches: false, network: "unknown", security: "unknown", persistence: "unknown" };
    const words = async (container: string) => {
      const host = await mount("shared", { offered: true }, { ...setup, container });
      for (const closed of host.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')) await act(async () => closed.click());
      const text = host.textContent ?? "";
      act(() => root?.unmount());
      root = null;
      return text;
    };
    const stopped = await words("stopped");
    expect(stopped).toContain(t("vm.safety.deleteVm"));
    expect(stopped).toContain(t("vm.setup.step4Recreate"));
    const unknown = await words("unknown");
    expect(unknown).not.toContain(t("vm.safety.deleteVm"));
    expect(unknown).not.toContain(t("vm.setup.step4Recreate"));
  });

  it("keep the organization's own page when there is a bridge status", async () => {
    const host = await mount("shared", { connected: false, tunnel: false, desktops: [], activity: [] });
    expect(host.querySelector("[data-org-computer]")).not.toBeNull();
    expect(host.querySelector("[data-shared-folder]")).toBeNull();
  });
});
