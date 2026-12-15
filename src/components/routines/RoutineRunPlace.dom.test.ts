// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopBridgeStatus } from "@/lib/desktop-bridge";
import type { Routine } from "@/lib/routines";
import { routineRunPlace, type RoutinePlaceDevice } from "../../../shared/routine-run-place";
import { RoutineConfiguration } from "./RoutineConfiguration";
import { loadLocale } from "@/lib/i18n";

const laptop: RoutinePlaceDevice = { key: "laptop", name: "Laptop", online: true, access: "ask" };
const tower: RoutinePlaceDevice = { key: "tower", name: "Tower", online: true, access: "always" };
const order = ["computer:laptop", "computer:tower", "cloud"];
const routine = { id: "r1", name: "Morning pass", botId: "nimbus", prompt: "Look.", target: "bot", runOn: "maus", enabled: true, schedule: { type: "daily", time: "09:00", weekdays: [1] }, createdAt: 1, updatedAt: 1, nextRunAt: null, durationMinutes: 30 } as Routine;

// The live row (#7933): the bridge answer and the cloud peek, with no request.
const live: { bridge: DesktopBridgeStatus | null } = { bridge: null };
vi.mock("@/lib/desktop-bridge", async (original) => ({ ...await original<typeof import("@/lib/desktop-bridge")>(), useDesktopBridgeStatus: () => live.bridge }));
vi.mock("@/lib/computer-recover", async (original) => ({ ...await original<typeof import("@/lib/computer-recover")>(), loadComputerStatus: async () => ({ configured: true, state: "stopped" }) }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { flushSync(() => root.unmount()); host.remove(); });

function show(place: ReturnType<typeof routineRunPlace>, runOn: Routine["runOn"] = "maus") {
  flushSync(() => root.render(createElement(RoutineConfiguration, { routine: { ...routine, runOn }, bots: [], place })));
}

describe("where a routine will run", () => {
  it.each(["en", "fr"] as const)("shows the used computer and the skipped reason in %s", async (lang) => {
    await loadLocale(lang);
    show(routineRunPlace({ runOn: "maus", botComputer: null, personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false }));
    const row = host.querySelector("[data-routine-config-runs-on]")!;
    const used = row.querySelector("[data-routine-place-used]");
    expect(used?.querySelector("[data-routine-place-name]")?.textContent).toBe("Tower");
    expect(used?.querySelector("[data-routine-place-now]")?.textContent).toBe(lang === "fr" ? "S'exécute ici" : "Runs here");
    const skipped = row.querySelector("[data-routine-place-reason='ask']");
    expect(skipped?.querySelector("[data-routine-place-name]")?.textContent).toBe("Laptop");
    expect(skipped?.textContent).toContain(lang === "fr" ? "Demande chaque fois" : "Asks each time");
  });

  it("a cloud routine shows only the cloud", async () => {
    await loadLocale("en");
    show(routineRunPlace({ runOn: "cloud", botComputer: null, personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false }), "cloud");
    const row = host.querySelector("[data-routine-config-runs-on]")!;
    expect(row.querySelectorAll("[data-routine-place]")).toHaveLength(1);
    expect(row.querySelector("[data-routine-place-name]")?.textContent).toBe("Cloud");
    expect(row.textContent).not.toContain("Laptop");
    expect(row.textContent).not.toContain("Tower");
  });

  it.each(["en", "fr"] as const)("a run as someone else shows no computer name in %s", async (lang) => {
    await loadLocale(lang);
    show(routineRunPlace({ runOn: "maus", botComputer: null, personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: true }));
    const row = host.querySelector("[data-routine-config-runs-on]")!;
    expect(row.textContent).not.toContain("Laptop");
    expect(row.textContent).not.toContain("Tower");
    expect(row.textContent).toContain(lang === "fr" ? "Un ordinateur" : "A computer");
    expect(row.querySelector("[data-routine-place-used] [data-routine-place-name]")?.textContent).toBe(lang === "fr" ? "Un ordinateur" : "A computer");
  });
});

// #7933, from the issue's steps: the person's default is their own computer,
// first in their order, set to Always allow and connected; the bot has its
// own Cloud setting; the routine follows the bot and names no computer.
describe("the live Runs on row follows the bot's own computer setting (#7933)", () => {
  const bridge = {
    connected: true, tunnel: false, desktops: [{ id: "d1", name: "Tower", platform: "win32", online: true, busy: false, lastSeenAt: 1 }],
    devices: [{ key: "tower", name: "Tower", kind: "computer", platform: "win32", online: true, lastSeenAt: 1, access: "always", current: true, desktopId: "d1" }],
    order: ["computer:tower", "cloud"], workplace: { place: "computer", network: "all" }, activity: [],
  } as DesktopBridgeStatus;
  const bot = (place: { computer?: string; computerOrder?: string[] }) => ({ id: "nimbus", name: "Nimbus", ...place }) as never;
  const usedName = () => host.querySelector("[data-routine-config-runs-on] [data-routine-place-used] [data-routine-place-name]")?.textContent;
  function showLive(place: { computer?: string; computerOrder?: string[] }) {
    live.bridge = bridge;
    flushSync(() => root.render(createElement(RoutineConfiguration, { routine, bots: [bot(place)] })));
  }
  afterEach(() => { live.bridge = null; });

  it("a Cloud bot runs in the cloud, not on the person's first computer", async () => {
    await loadLocale("en");
    showLive({ computer: "cloud", computerOrder: ["cloud", "computers"] });
    expect(usedName()).toBe("Cloud");
  });

  it("a bot whose own order reaches the cloud runs there, not on the person's first computer", async () => {
    await loadLocale("en");
    for (const computerOrder of [["cloud", "computers"], ["cloud"], ["vm", "cloud"]]) {
      showLive({ computerOrder });
      expect(usedName()).toBe("Cloud");
    }
  });

  it("a bot with no computer setting keeps the person's default computer", async () => {
    await loadLocale("en");
    showLive({});
    expect(usedName()).toBe("Tower");
  });

  // #7995: a bridge status may carry no desktops list, and no devices list,
  // as the routines list in My profile can get it. The row still renders by
  // the same rule instead of throwing on the missing list.
  it("a bridge status with no desktops or devices list still shows the row (#7995)", async () => {
    await loadLocale("en");
    live.bridge = { ...bridge, desktops: undefined } as unknown as DesktopBridgeStatus;
    flushSync(() => root.render(createElement(RoutineConfiguration, { routine, bots: [bot({})] })));
    expect(usedName()).toBe("Tower");
    live.bridge = { ...bridge, desktops: undefined, devices: undefined } as unknown as DesktopBridgeStatus;
    flushSync(() => root.render(createElement(RoutineConfiguration, { routine, bots: [bot({})] })));
    expect(usedName()).toBe("Cloud");
  });
});

// #7933 review: a viewer who is not the owner reads the place the server
// resolved and returned, never the viewer's own computers: a cloud-only bot
// shows Cloud to a teammate, and no device name rides.
describe("the place a teammate reads comes from the server (#7933 review)", () => {
  const bridge = {
    connected: true, tunnel: false, desktops: [{ id: "d1", name: "Tower", platform: "win32", online: true, busy: false, lastSeenAt: 1 }],
    devices: [{ key: "tower", name: "Tower", kind: "computer", platform: "win32", online: true, lastSeenAt: 1, access: "always", current: true, desktopId: "d1" }],
    order: ["computer:tower", "cloud"], workplace: { place: "computer", network: "all" }, activity: [],
  } as DesktopBridgeStatus;
  const owner = { id: "pr_owner", name: "The owner" };
  afterEach(() => { live.bridge = null; });

  it("a cloud-only bot shows Cloud to a teammate, not the computer the row's bot names", async () => {
    await loadLocale("en");
    live.bridge = bridge;
    // The bot's own setting says a computer; only the server knows the bot is held in the cloud.
    const place = routineRunPlace({ runOn: "maus", botComputer: "cloud", botOrder: null, personOrder: ["computer:tower", "cloud"], devices: [tower], sandboxConfigured: true, hideNames: true })[0]!;
    flushSync(() => root.render(createElement(RoutineConfiguration, {
      routine: { ...routine, runPlace: { ...place, name: null }, owner },
      bots: [{ id: "nimbus", name: "Nimbus", computer: "local", computerOrder: ["computer:tower", "cloud"] }] as never,
    })));
    const row = host.querySelector("[data-routine-config-runs-on]")!;
    expect(row.querySelector("[data-routine-place-used] [data-routine-place-name]")?.textContent).toBe("Cloud");
    expect(row.textContent).not.toContain("Tower");
  });

  // #8047: a computer run with no server answer is the owner's computer, not
  // the viewer's: the row names a computer, never "This computer".
  it("with no server answer, a computer run invited to shows a computer, never this computer (#8047)", async () => {
    await loadLocale("en");
    live.bridge = bridge;
    flushSync(() => root.render(createElement(RoutineConfiguration, {
      routine: { ...routine, owner }, bots: [{ id: "nimbus", name: "Nimbus", computer: "local", computerOrder: ["computer:tower", "cloud"] }] as never,
    })));
    const row = host.querySelector("[data-routine-config-runs-on]")!;
    expect(row.textContent).not.toContain("This computer");
    expect(row.textContent).toContain("The bot's computer");
    expect(row.querySelector("[data-routine-place]")).toBeNull();
    expect(row.textContent).not.toContain("Tower");
  });

  it("with no server answer, a cloud run keeps the short cloud label (#8047)", async () => {
    await loadLocale("en");
    live.bridge = bridge;
    flushSync(() => root.render(createElement(RoutineConfiguration, {
      routine: { ...routine, runOn: "cloud", owner }, bots: [],
    })));
    const row = host.querySelector("[data-routine-config-runs-on]")!;
    expect(row.textContent).toContain("Cloud computer");
    expect(row.textContent).not.toContain("This computer");
  });

  it("with no server answer a teammate's row stays short, and never shows the viewer's computers", async () => {
    await loadLocale("en");
    live.bridge = bridge;
    flushSync(() => root.render(createElement(RoutineConfiguration, {
      routine: { ...routine, owner }, bots: [{ id: "nimbus", name: "Nimbus", computer: "local", computerOrder: ["computer:tower", "cloud"] }] as never,
    })));
    const row = host.querySelector("[data-routine-config-runs-on]")!;
    // #8047: the fallback now names a computer, never the viewer's computer.
    expect(row.textContent).toContain("The bot's computer");
    expect(row.textContent).not.toContain("This computer");
    expect(row.querySelector("[data-routine-place]")).toBeNull();
    expect(row.textContent).not.toContain("Tower");
  });
});
