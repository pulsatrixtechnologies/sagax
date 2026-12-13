// @vitest-environment happy-dom
// A pane of the two-desktop view shows a bot's Local VM screen, whose address
// carries the VNC password on the person's own computer. Picking a bot is the
// open: that one read asks for the address by name and hands it to the native
// view. The re-checks that follow are routine and never ask for it.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const PASSWORD = "demo-invented-password";
const VIEWER = `http://127.0.0.1:6080/vnc.html#autoconnect=true&password=${PASSWORD}`;
const ready = { mode: "per-bot", max_instances: 1, container: "running", network: "loopback", security: "hardened", persistence: "durable", desktopReady: true, ready: true };

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), api }));

import { LocalVmPane } from "./LocalVmWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  delete (window as unknown as { ogb?: unknown }).ogb;
  vi.useRealTimers();
  vi.restoreAllMocks();
  api.mockReset();
});

describe("a Local VM pane", () => {
  it("asks for the screen's address when a bot is picked, and never on the re-checks that follow", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    // Like the server: the address only on the read that names the open.
    api.mockImplementation(async (path: string) => (path.endsWith("?viewer=open") ? { ...ready, viewer_url: VIEWER } : ready));
    const open = vi.fn(async (request: { contextId: string; url: string }) => ({ contextId: request.contextId, open: true, status: "ready", interactive: false }));
    (window as unknown as { ogb?: unknown }).ogb = {
      desktopWorkspace: { onState: () => () => {}, close: async () => {}, layout: async () => {}, open },
    };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 640, height: 480 } as DOMRect);
    const bot = { id: "b1", name: "Demo" } as never;
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(createElement(LocalVmPane, {
        index: 0, bot, bots: [bot], otherBotId: null, obscured: false, active: false, heldElsewhere: false, controlPending: false,
        onSelect: () => {}, onTake: () => {}, onRelease: () => {}, onOpenComputer: () => {},
      }));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });

    expect(api.mock.calls.map(([path]) => path)).toEqual(["/api/bots/b1/local-computer?viewer=open"]);
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0]![0].url).toBe(VIEWER);
    expect(host.innerHTML).not.toContain(PASSWORD);

    // The slow re-check of a ready desktop is a routine read.
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(api.mock.calls.map(([path]) => path)).toEqual(["/api/bots/b1/local-computer?viewer=open", "/api/bots/b1/local-computer"]);
    expect(open).toHaveBeenCalledOnce();
  });
});
