// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Routine } from "@/lib/routines";
import { routineRunPlace, type RoutinePlaceDevice } from "../../../shared/routine-run-place";
import { RoutineConfiguration } from "./RoutineConfiguration";
import { loadLocale } from "@/lib/i18n";

const laptop: RoutinePlaceDevice = { key: "laptop", name: "Laptop", online: true, access: "ask" };
const tower: RoutinePlaceDevice = { key: "tower", name: "Tower", online: true, access: "always" };
const order = ["computer:laptop", "computer:tower", "cloud"];
const routine = { id: "r1", name: "Morning pass", botId: "nimbus", prompt: "Look.", target: "bot", runOn: "maus", enabled: true, schedule: { type: "daily", time: "09:00", weekdays: [1] }, createdAt: 1, updatedAt: 1, nextRunAt: null, durationMinutes: 30 } as Routine;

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
