// @vitest-environment happy-dom
// The journal per computer (#8611): the append-only audit of Settings >
// Computer > Your computer, grouped by the person's computers in their own
// order, each row its command and its turn (a link to the conversation).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { DesktopBridgeStatus } from "@/lib/desktop-bridge";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const f = vi.hoisted(() => ({
  dispatch: vi.fn(),
  openThread: vi.fn(() => true),
  state: {} as Record<string, unknown>,
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  openThread: f.openThread,
}));
vi.mock("@/state/store-selector", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-selector")>(),
  useStoreDispatch: () => f.dispatch,
  useStoreGetter: () => () => f.state,
}));
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => true,
}));
const { activityGroups, activityWhat, BotWorkplaceSettings: Settings } = await import("./BotWorkplaceSettings");

const BotWorkplaceSettings = Settings as (props: { status?: DesktopBridgeStatus }) => ReturnType<typeof Settings>;

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const devices = [
  { key: "a", name: "Studio computer", kind: "computer" as const, platform: "darwin", online: true, lastSeenAt: NOW, current: true, access: "always" as const, desktopId: "d1" },
  { key: "b", name: "Office desktop", kind: "computer" as const, platform: "win32", online: true, lastSeenAt: NOW, current: false, access: "ask" as const, desktopId: "d2" },
];
const status: DesktopBridgeStatus = {
  connected: true,
  tunnel: false,
  desktops: [],
  workplace: { network: "off", place: "server" },
  devices,
  activity: [
    { at: NOW, target: "user-desktop", kind: "tool", detail: "read_file notes.txt", ok: true, computer: "d2", botId: "bot-1", threadId: "th-1" },
    { at: NOW - 60_000, target: "user-desktop", kind: "tool", detail: "run_cmd ls", ok: false, computer: "d1" },
    { at: NOW - 120_000, target: "user-desktop", kind: "tool", detail: "old row", ok: true },
    { at: NOW - 180_000, target: "user-sandbox", kind: "tool", detail: "server run", ok: true },
  ],
};

let root: Root | null = null;
beforeEach(() => { setLocale("en"); f.openThread.mockClear(); });
afterEach(() => { root?.unmount(); root = null; document.body.innerHTML = ""; });

const mount = () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => { root!.render(createElement(BotWorkplaceSettings, { status })); });
  return host;
};

describe("the audit rows per computer", () => {
  it("orders the groups by the person's computers, then the rows without one", () => {
    const groups = activityGroups(status.activity!, devices);
    expect(groups.map((group) => [group.key, group.entries.length])).toEqual([
      ["computer:d1", 1], ["computer:d2", 1], ["target:user-desktop", 1], ["target:user-sandbox", 1],
    ]);
  });

  it("names a computer the device list no longer knows under your computer", () => {
    const groups = activityGroups([{ at: NOW, target: "user-desktop", kind: "tool", detail: "x", ok: true, computer: "gone" }], devices);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.computer).toBe("gone");
  });

  it("shows each computer's rows with the command and the turn's link", () => {
    const host = mount();
    act(() => { (host.querySelector("[data-bot-activity] button") as HTMLButtonElement).click(); });
    const groups = [...host.querySelectorAll("[data-activity-computer]")];
    expect(groups.map((group) => group.getAttribute("data-activity-computer"))).toEqual(["d1", "d2", "user-desktop", "user-sandbox"]);
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(["Studio computer", "Office desktop", "your computer", "server environment"]);
    expect(host.textContent).toContain("read_file notes.txt");
    expect(host.textContent).toContain("run_cmd ls · failed");
    // the row that knows its turn offers it as a link; the others do not
    const links = host.querySelectorAll("[data-activity-turn]");
    expect(links).toHaveLength(1);
    act(() => { (links[0] as HTMLButtonElement).click(); });
    expect(f.openThread).toHaveBeenCalledWith(f.dispatch, { botId: "bot-1", threadId: "th-1" }, f.state, true);
  });

  it("keeps the quiet link when there is nothing to show", () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => { root!.render(createElement(BotWorkplaceSettings, { status: { ...status, activity: [] } })); });
    expect(host.querySelector("[data-bot-activity]")).toBeNull();
  });
});

describe("activityWhat", () => {
  it("shows the command, and the failure when there is one", () => {
    expect(activityWhat({ at: NOW, target: "user-desktop", kind: "tool", detail: "run_cmd ls", ok: true })).toBe("run_cmd ls");
    expect(activityWhat({ at: NOW, target: "user-desktop", kind: "network", detail: "example.com:443", ok: false })).toBe("example.com:443 · failed");
  });
});