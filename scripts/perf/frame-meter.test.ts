import { describe, expect, it } from "vitest";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY } from "../../src/lib/interface-layout.ts";
import { INTERFACE_MODE_KEY } from "../../src/lib/interface-mode.ts";
import { LANGUAGE_KEY } from "../../src/lib/language-preference.ts";
import { SKINS, SKIN_KEY } from "../../src/lib/skins.ts";
import { SHOW_THREADS_KEY } from "../../src/lib/thread-preferences.ts";
import { BENCH_KEYS, LAYOUT_SKINS } from "./bench-keys.ts";
import { FRAME_BUDGET_MS, frameWork, parseGraphicsTime, processMeter, type WorkEvent } from "./frame-meter.ts";

const task = (ts: number, ms: number): WorkEvent => ({ name: "RunTask", ph: "X", ts: ts * 1000, dur: ms * 4000, tdur: ms * 1000 });
const commit = (ts: number): WorkEvent => ({ name: "Commit", ph: "X", ts: ts * 1000, dur: 100 });

describe("frameWork", () => {
  it("adds up the CPU time of the tasks that lead to each frame", () => {
    // frame 1: 2 + 3 ms (the task that commits is its own), frame 2: 12 ms, then a task that led to no frame
    const events = [task(0, 2), task(10, 3), commit(12), task(20, 12), commit(30), task(80, 40)];
    expect(frameWork(events)).toEqual({ frames: 2, p50Ms: 5, p95Ms: 12, maxMs: 12, over: 1 });
  });

  it("counts CPU time, not the time a busy machine made the task wait", () => {
    expect(frameWork([{ name: "RunTask", ph: "X", ts: 0, dur: 50_000, tdur: 4_000 }, commit(40)]).over).toBe(0);
  });

  it("answers zero for a page that drew nothing", () => {
    expect(frameWork([task(0, 5)])).toEqual({ frames: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, over: 0 });
  });

  it("holds the budget of a 120 Hz screen", () => {
    expect(FRAME_BUDGET_MS).toBeCloseTo(8.33, 2);
  });
});

describe("parseGraphicsTime", () => {
  it("sums each process's clients", () => {
    const text = `+-o AGXDeviceUserClient  <class>
      "AppUsage" = ({"API"="Metal","lastSubmittedTime"=1,"accumulatedGPUTime"=1500},{"API"="Metal","accumulatedGPUTime"=500})
      "IOUserClientCreator" = "pid 42, Browser"
    +-o AGXDeviceUserClient  <class>
      "IOUserClientCreator" = "pid 42, Browser"
      "AppUsage" = ({"API"="Metal","accumulatedGPUTime"=1000})
    +-o AGXDeviceUserClient  <class>
      "IOUserClientCreator" = "pid 7, Other"`;
    expect([...parseGraphicsTime(text)]).toEqual([[42, 3000], [7, 0]]);
  });
});

describe("processMeter", () => {
  it("follows the renderer the page's own work moved", async () => {
    const cpu = { page: 1, other: 5, graphics: 2 };
    const browser = { send: async () => ({ processInfo: [
      { type: "renderer", id: 1, cpuTime: cpu.other }, { type: "renderer", id: 2, cpuTime: cpu.page }, { type: "GPU", id: 3, cpuTime: cpu.graphics },
    ] }) };
    const measure = await processMeter(browser, async () => { cpu.page += 0.2; });
    const cost = await measure(async () => { cpu.page += 1; await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(cost.rendererCpuPct).toBeGreaterThan(100);
    expect(cost.graphicsCpuPct).toBe(0);
  });
});

describe("the bench's storage", () => {
  it("is the app's own", () => {
    expect(BENCH_KEYS).toMatchObject({ showThreads: SHOW_THREADS_KEY, language: LANGUAGE_KEY, interfaceMode: INTERFACE_MODE_KEY, interfaceLayout: INTERFACE_LAYOUT_KEY, skin: SKIN_KEY });
    expect(Object.keys(LAYOUT_SKINS).sort()).toEqual([...INTERFACE_LAYOUT_IDS].sort());
    const skins = SKINS.map((skin) => skin.id as string);
    for (const pair of Object.values(LAYOUT_SKINS)) for (const skin of pair) expect(skins).toContain(skin);
  });
});
