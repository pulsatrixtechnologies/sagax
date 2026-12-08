// 2026-10-29: the bar under a routine's page. Words and icon while there is
// room, the icon alone (tooltip and aria-label) when there is not, and no two
// actions with the same icon (two identical "play" buttons were reported).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import type { Routine } from "@/lib/routines";

const fixture = vi.hoisted(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  return { routineRuns: [] as unknown[] };
});
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, routineRuns: fixture.routineRuns }, dispatch: vi.fn() }) };
});
afterAll(() => vi.unstubAllGlobals());

const { RoutinePanelActions } = await import("./RoutinesSection");
const { RoutineDetail } = await import("../routines/RoutineDetail");
const { RoutineRunDetail } = await import("../routines/RoutineRunDetail");

const bot = { id: "atlas", name: "Atlas", threadId: "t", color: "blue", tasks: [] } as unknown as Bot;
const routine = (enabled: boolean) => ({
  id: "r1", botId: "atlas", name: "Project health watch", prompt: "Check.", target: "bot", runOn: "maus", enabled, canRun: true, canEdit: true,
  schedule: { type: "daily", time: "09:00", weekdays: [1] }, nextRunAt: null, createdAt: 1, updatedAt: 1, timeoutMinutes: 30,
}) as unknown as Routine;
const noop = () => {};
const panel = (enabled: boolean) => renderToStaticMarkup(createElement(RoutinePanelActions, {
  routine: routine(enabled), bot, onStarted: noop, onToggle: noop, onDelete: noop,
}));
const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*>.*?<\/button>/g)].map((match) => match[0]);
const iconOf = (button: string) => /lucide-([a-z-]+)/.exec(button.replace(/lucide lucide-/, "lucide-"))?.[1];

describe("a routine's action bar", () => {
  it("keeps the primary label and three named icon buttons at every width", () => {
    const markup = panel(false);
    const all = buttons(markup);
    // 2026-11-06 (the owner, one pane): [Run now] [Check] [Disable or Enable] [Delete], no Edit.
    expect(all).toHaveLength(4);
    expect(all.map((button) => /aria-label="([^"]+)"/.exec(button)?.[1])).toEqual(["Run now", "Check routine", "Enable", "Delete"]);
    for (const button of all) {
      const label = /aria-label="([^"]+)"/.exec(button)?.[1];
      expect(label).toBeTruthy();
      expect(button).toContain(`title="${label}"`);
    }
    expect(all[0]).toContain('<span class="whitespace-nowrap">Run now</span>');
    for (const button of all.slice(1)) expect(button).not.toContain("<span");
  });

  it("keeps the same buttons in the same places while a run is in flight (#4436)", () => {
    for (const enabled of [true, false]) {
      fixture.routineRuns = [];
      const idle = buttons(panel(enabled));
      fixture.routineRuns = [{ id: "x1", routineId: "r1", status: "running" }];
      const running = buttons(panel(enabled));
      fixture.routineRuns = [];
      expect(running).toHaveLength(idle.length);
      const classOf = (button: string) => /class="([^"]+)"/.exec(button)?.[1];
      expect(running.map(classOf)).toEqual(idle.map(classOf));
      // only the run slot changes: it says Running in its own box
      expect(running.slice(1)).toEqual(idle.slice(1));
      expect(running[0]).toContain("data-run-now");
      expect(running[0]).toContain(`<span class="whitespace-nowrap">Running…</span>`);
    }
  });

  it("the routine's page keeps Run now's pill in place while a run is in flight, saying Running (#4436)", () => {
    const render = (inFlight: boolean) => buttons(renderToStaticMarkup(createElement(RoutineDetail, {
      routine: routine(true), runs: [], bots: [bot], canRun: true, inFlight, onOpenRun: noop, onRunNow: noop, onToggle: noop, onDelete: noop,
    })).split("data-routine-actions")[1] ?? "");
    const idle = render(false);
    const running = render(true);
    expect(running).toHaveLength(idle.length);
    expect(running.slice(1)).toEqual(idle.slice(1));
    expect(running[0]).toContain("data-run-now");
    expect(running[0]).toContain("Running");
    expect(running[0]).toContain('aria-disabled="true"');
  });

  it("a read-only routine keeps Run now and hides Check, Pause and Delete", () => {
    const readOnly = { ...routine(true), canEdit: false, canRun: true, redacted: true } as Routine;
    const markup = renderToStaticMarkup(createElement(RoutinePanelActions, { routine: readOnly, bot, onStarted: noop, onToggle: noop, onDelete: noop }));
    expect(markup).toContain("data-run-now");
    expect(markup).not.toContain("data-routine-check");
    expect(markup).not.toContain("data-routine-toggle");
    expect(markup).not.toContain("data-routine-delete");
  });

  it("never draws two actions with the same icon (Run now and Resume differ)", () => {
    for (const enabled of [true, false]) {
      const icons = buttons(panel(enabled)).map(iconOf);
      expect(icons.every(Boolean)).toBe(true);
      expect(new Set(icons).size).toBe(icons.length);
    }
    const paused = buttons(panel(false));
    expect(paused[0]).toContain('fill="currentColor"');
    expect(iconOf(paused[2]!)).toMatch(/circle-play|play-circle/);
  });

  it("the routine's page and the run's detail give each action its own icon and a tooltip", () => {
    const page = renderToStaticMarkup(createElement(RoutineDetail, {
      routine: routine(false), runs: [], bots: [bot], canRun: true, onOpenRun: noop, onRunNow: noop, onToggle: noop, onDelete: noop,
    }));
    const pageButtons = buttons(page.slice(page.indexOf("data-routine-actions")));
    const pageIcons = pageButtons.map(iconOf);
    expect(new Set(pageIcons).size).toBe(pageIcons.length);
    for (const button of pageButtons) expect(button).toMatch(/title="[^"]+"/);
    expect(page).toMatch(/data-routine-delete[^>]*aria-label="Delete"/);
    expect(page).not.toContain("data-routine-duplicate");
    expect(page).not.toContain("data-routine-logs");

    const run = { id: "x1", routineId: "r1", routineName: "Project health watch", prompt: "Check.", target: "bot", botId: "atlas", runOn: "maus", scheduledFor: 1, createdAt: 1, status: "completed", manual: false, executionThreadId: "e", resultsThreadId: "t", output: "ok" };
    const detail = renderToStaticMarkup(createElement(RoutineRunDetail, {
      run: run as never, routine: routine(true), bots: [bot], canRunAgain: true, canContinue: true,
      onRunAgain: noop, onContinue: noop, onOpenRoutine: noop, onLogs: noop,
    }));
    const runButtons = buttons(detail.slice(detail.indexOf("data-run-actions")));
    const runIcons = runButtons.map(iconOf);
    // 2026-10-29: no "Open results thread" any more (one conversation).
    expect(runIcons.length).toBeGreaterThanOrEqual(4);
    expect(detail).not.toContain("Open results thread");
    expect(new Set(runIcons).size).toBe(runIcons.length);
    for (const button of runButtons) expect(button).toMatch(/title="[^"]+"/);
  });
});
