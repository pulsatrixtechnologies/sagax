import { describe, expect, it } from "vitest";
import { checkRoutineReadiness, type RoutineReadinessDeps } from "../server/routines/routine-readiness.ts";
import { routineOrderCloudCovers, routineRunPlace, type RoutinePlaceDevice } from "./routine-run-place.ts";

const laptop: RoutinePlaceDevice = { key: "laptop", name: "Laptop", online: true, access: "ask" };
const tower: RoutinePlaceDevice = { key: "tower", name: "Tower", online: true, access: "always" };
const order = ["computer:laptop", "computer:tower", "cloud"];
const routine = { botId: "nimbus", prompt: "Check the inbox." };
const run = { botId: routine.botId };
function deps(over: Partial<RoutineReadinessDeps> = {}): RoutineReadinessDeps {
  return { engine: () => undefined, skills: () => undefined, mcp: () => undefined, ...over };
}

describe("routine run place", () => {
  it("uses the first usable saved entry and keeps the skipped reason", () => {
    const entries = routineRunPlace({ runOn: "maus", botComputer: null, personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false });
    expect(entries.map((entry) => [entry.name, entry.used, entry.reason])).toEqual([
      ["Laptop", false, "ask"],
      ["Tower", true, null],
      [null, false, null],
    ]);
    expect(entries.find((entry) => entry.used)?.place).toBe("this_computer");
  });

  it("with no record, an Ask computer is skipped straight to the cloud and a later computer is not listed", () => {
    const entries = routineRunPlace({ runOn: "maus", botComputer: null, personOrder: null, devices: [laptop, tower], sandboxConfigured: true, hideNames: false });
    expect(entries.map((entry) => entry.name ?? entry.place)).toEqual(["Laptop", "cloud"]);
    expect(entries.find((entry) => entry.place === "this_computer")?.reason).toBe("ask");
    expect(entries.find((entry) => entry.used)?.place).toBe("cloud");
    expect(entries.some((entry) => entry.name === "Tower")).toBe(false);
  });

  it("with no record, uses the one online computer and does not list a later offline one", () => {
    const entries = routineRunPlace({
      runOn: "maus", botComputer: null, personOrder: null, sandboxConfigured: true, hideNames: false,
      devices: [{ ...tower, access: "always" }, { ...laptop, online: false, access: "always" }],
    });
    expect(entries).toEqual([expect.objectContaining({ name: "Tower", used: true, reason: null })]);
  });

  it("a cloud routine lists only the cloud", () => {
    const entries = routineRunPlace({ runOn: "cloud", botComputer: null, personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false });
    expect(entries).toEqual([{ token: "cloud", place: "cloud", name: null, used: true, reason: null }]);
    expect(JSON.stringify(entries)).not.toContain("Laptop");
    expect(JSON.stringify(entries)).not.toContain("Tower");
  });

  it("a cloud routine that is not set up is unavailable and still has no computer name", () => {
    const entries = routineRunPlace({ runOn: "cloud", botComputer: "local", personOrder: order, devices: [laptop, tower], sandboxConfigured: false, hideNames: false });
    expect(entries).toEqual([{ token: "cloud", place: "cloud", name: null, used: false, reason: "unavailable" }]);
  });

  it("drops computer names when the routine runs as someone else", () => {
    const entries = routineRunPlace({ runOn: "maus", botComputer: null, personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: true });
    expect(entries.every((entry) => entry.name === null)).toBe(true);
    expect(entries.find((entry) => entry.used)?.token).toBe("computer:tower");
  });

  // This test first expected Laptop with two computers connected: the page
  // took the first computer that was on, and read Ask as no skip on a bot
  // kept on This computer. The turn start does skip it for a routine (the
  // bot's order is walked with nobody there to answer a card,
  // shared/bot-order-turn.ts), and holds the run on Tower. The review of
  // #7933 asked the page to say what the turn does. A bot whose only
  // computer asks each time still stays on it: nothing else is in its order.
  it("keeps This computer fixed: on the first computer a routine may use, or on the only one when it asks each time", () => {
    const entries = routineRunPlace({ runOn: "maus", botComputer: "local", personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false });
    expect(entries).toEqual([expect.objectContaining({ name: "Tower", used: true, reason: null, place: "this_computer" })]);
    const alone = routineRunPlace({ runOn: "maus", botComputer: "local", personOrder: ["computer:laptop", "cloud"], devices: [laptop], sandboxConfigured: true, hideNames: false });
    expect(alone).toEqual([expect.objectContaining({ name: "Laptop", used: true, reason: null, place: "this_computer" })]);
  });

  it("a Cloud bot with a configured cloud starts there and does not walk the order", () => {
    const entries = routineRunPlace({ runOn: "maus", botComputer: "cloud", personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false });
    expect(entries).toEqual([{ token: "cloud", place: "cloud", name: null, used: true, reason: null }]);
  });

  it("describes Off and Local VM as that place alone", () => {
    expect(routineRunPlace({ runOn: "maus", botComputer: "off", personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false }).map((entry) => entry.place)).toEqual(["off"]);
    expect(routineRunPlace({ runOn: "maus", botComputer: "vm", personOrder: order, devices: [laptop, tower], sandboxConfigured: true, hideNames: false }).map((entry) => entry.place)).toEqual(["vm"]);
  });

  it("counts the cloud as the start when every desktop is offline and the cloud is set up", () => {
    const devices = [laptop, tower].map((device) => ({ ...device, online: false, access: "always" as const }));
    const input = { runOn: "maus" as const, botComputer: null, personOrder: order, devices, sandboxConfigured: true, hideNames: false };
    expect(routineOrderCloudCovers(input)).toBe(true);
    expect(routineRunPlace(input).find((entry) => entry.used)?.place).toBe("cloud");
    expect(routineOrderCloudCovers({ ...input, sandboxConfigured: false })).toBe(false);
    expect(routineOrderCloudCovers({ ...input, runOn: "cloud" })).toBe(false);
  });
});

// #7933: the person's default is their own computer, first in their order and
// set to Always allow; the bot has its own computer setting.
describe("a bot's own computer comes before the person's order (#7933)", () => {
  const mine = ["computer:tower", "cloud"];
  const place = (over: Partial<Parameters<typeof routineRunPlace>[0]>) => routineRunPlace({ runOn: "maus", botComputer: null, personOrder: mine, devices: [tower], sandboxConfigured: true, hideNames: false, ...over });
  const usedPlace = (over: Partial<Parameters<typeof routineRunPlace>[0]>) => place(over).find((entry) => entry.used)?.place;

  it("a Cloud bot starts in the cloud, never on the computer the person's order names first", () => {
    expect(place({ botComputer: "cloud", botOrder: ["cloud", "computers"] })).toEqual([{ token: "cloud", place: "cloud", name: null, used: true, reason: null }]);
  });

  it("a bot that lists the cloud after a place it cannot use starts in the cloud", () => {
    const entries = place({ botOrder: ["vm", "cloud"] });
    expect(entries.map((entry) => [entry.place, entry.used, entry.reason])).toEqual([["vm", false, "unavailable"], ["cloud", true, null]]);
    expect(JSON.stringify(entries)).not.toContain("Tower");
    expect(usedPlace({ botOrder: ["vm", "cloud"], personOrder: null })).toBe("cloud");
  });

  it("a bot that lists one computer then the cloud never lands on another computer of the person", () => {
    const away = { ...laptop, online: false, access: "always" as const };
    const entries = place({ botOrder: ["computer:laptop", "cloud"], devices: [away, tower] });
    expect(entries.map((entry) => [entry.name ?? entry.place, entry.used, entry.reason])).toEqual([["Laptop", false, "offline"], ["cloud", true, null]]);
  });

  it("the bot's order wins over the person's when both name the cloud and a computer", () => {
    expect(usedPlace({ botOrder: ["computers", "cloud"], personOrder: ["cloud", "computer:tower"] })).toBe("this_computer");
    expect(usedPlace({ botOrder: ["cloud", "computers"], botComputer: "cloud", personOrder: mine })).toBe("cloud");
  });

  it("a Local VM the bot lists first is the start on a computer that registered one", () => {
    const entries = place({ botOrder: ["vm", "cloud"], devices: [{ ...tower, localVm: true }] });
    expect(entries.map((entry) => [entry.place, entry.name, entry.used])).toEqual([["vm", null, true], ["cloud", null, false]]);
  });

  it("a Cloud bot whose setting is only its stored order starts in the cloud", () => {
    // The page used to read the computer field alone, so this bot followed the person's order.
    expect(place({ botComputer: null, botOrder: ["cloud", "computers"] }).map((entry) => [entry.name ?? entry.place, entry.used])).toEqual([["cloud", true], ["Tower", false]]);
    expect(usedPlace({ botComputer: null, botOrder: ["cloud"] })).toBe("cloud");
  });

  it("a bot kept on one computer shows that computer, never another one that is online", () => {
    const away = { ...laptop, online: false, access: "always" as const };
    const kept = place({ botComputer: "local", botOrder: ["computer:laptop"], devices: [tower, away] });
    expect(kept).toEqual([{ token: "computer:laptop", place: "this_computer", name: "Laptop", used: true, reason: null }]);
    // A computer that is not registered is not replaced by one that is.
    expect(place({ botComputer: "local", botOrder: ["computer:gone"], devices: [tower] })).toEqual([{ token: "this_computer", place: "this_computer", name: null, used: true, reason: null }]);
    // "Your computers" keeps every computer, in the person's order.
    expect(place({ botComputer: "local", botOrder: ["computers"], devices: [away, tower] })).toEqual([expect.objectContaining({ name: "Tower", used: true })]);
  });

  it("a bot with no computer setting keeps the person's order", () => {
    expect(place({})).toEqual(place({ botOrder: null }));
    expect(place({ botOrder: [] }).find((entry) => entry.used)).toMatchObject({ name: "Tower", place: "this_computer" });
  });

  it("the readiness rows count the cloud when the bot's own order ends there", () => {
    const input = { runOn: "maus" as const, botComputer: null, botOrder: ["vm", "cloud"], personOrder: mine, devices: [tower], sandboxConfigured: true, hideNames: false };
    expect(routineOrderCloudCovers(input)).toBe(true);
  });
});

describe("routine readiness follows the same place", () => {
  const offline = [
    { name: "Laptop", online: false },
    { name: "Tower", online: false },
  ];
  const covered = [...offline, { name: "Cloud computer", online: true }];

  it("does not fail a required computer when the cloud is the usable entry", async () => {
    const answer = await checkRoutineReadiness({ ...routine, requires: { computer: true } }, run, deps({ computers: () => covered }), "check");
    expect(answer.ok).toBe(true);
    expect(answer.checks.find((check) => check.code === "computer_offline")).toBeUndefined();
  });

  it("still fails when the prompt names an offline computer", async () => {
    const answer = await checkRoutineReadiness({ ...routine, prompt: "Read the file on Laptop." }, run, deps({ computers: () => covered }), "check");
    expect(answer.checks[0]).toMatchObject({ code: "computer_offline", params: { computer: "Laptop" } });
  });

  it("still fails a required computer when the cloud is not set up", async () => {
    const answer = await checkRoutineReadiness({ ...routine, requires: { computer: true } }, run, deps({ computers: () => offline }), "check");
    expect(answer.ok).toBe(false);
    expect(answer.checks[0]).toMatchObject({ code: "computer_offline" });
  });
});
