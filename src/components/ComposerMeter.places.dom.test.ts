// @vitest-environment happy-dom
// Where the context's ring and the plan's stand after SEQUENCES of gestures
// (#10385, M-20261220-058), read from the real message box in the four
// layouts (composer-meter/meter-places-bench.ts).
//
// The rule. After a gesture that targets neither the context nor the plan,
// their places and hidden state, as drawn, are what they were. After a gesture
// on one of the two, the other does not move.
//
// The exception, only in a layout with one ring, where the two share a place:
// - a gesture on one of them may part them or join them into one ring; the
//   other keeps the seat it had;
// - with the plan above or under the box, the context goes there with it while
//   they are one ring, and comes back to the bar once they are not.
//
// The long draw is seeded and runs on demand only:
//   METER_DRAW=1/1 npx vitest run src/components/ComposerMeter.places.dom.test.ts
// (METER_DRAW=k/4 runs a quarter of it, so four processes share it.)
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { ZoneLayout } from "@/lib/ui-layout/types";
import type { Bot } from "@/state/store";

import type { Gesture, Layout, State } from "./composer-meter/meter-places-bench";

const NOW = Date.parse("2026-10-19T15:00:00Z");
// a plan with room left: the plan's ring has something to say
const LIMITS = vi.hoisted(() => [{ engine: "claude", name: "Claude", driver: "claude" as const, window: "weekly" as const, usedPercent: 44, resetsAt: Date.parse("2026-10-21T19:40:00Z"), blocked: false }]);

const PLAN = vi.hoisted(() => {
  const window = (used: number) => ({ available: true, usedPercent: used, remainingPercent: 100 - used, resetsAt: "2026-10-21T19:40:00Z" });
  return { fetchedAt: "2026-10-19T15:00:00Z", providers: [{ id: "claude", name: "ada@acme.test", driver: "claude", plan: "max", ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude", instanceIds: ["claude"], fiveHour: window(31), weekly: window(44) }] };
});

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  // one store and one dispatch: the long draw renders the box hundreds of
  // thousands of times, and a spy made at each render would be kept
  const dispatch = () => undefined;
  let store: unknown;
  return {
    ...original,
    useStore: () => (store ??= { state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "claude", driverKind: "claude", displayName: "Claude", capabilities: { queueing: true } }] }, dispatch }),
    api: async (path: unknown) => (String(path).startsWith("/api/plan-usage") ? PLAN : { auto: false, pick: null, chain: [], excluded: [], backups: [], checkedAt: NOW, engines: LIMITS }),
  };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

const { rememberLimits } = await import("@/lib/limit-resets");
const { setLocale } = await import("@/lib/i18n");
const { resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
const bench = await import("./composer-meter/meter-places-bench");

const bot: Bot = {
  id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "",
  color: "green", notifications: false, unread: false, messages: [],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
  tasks: [{ threadId: "t-nova", usage: { turns: 4, input: 100, output: 50, context: { tokens: 84_000, window: 200_000 } } }],
} as never;

let box: ReturnType<typeof bench.mountBench>;

beforeAll(async () => {
  localStorage.clear();
  resetUiLayoutStoreForTests();
  setLocale("en");
  vi.stubGlobal("fetch", async () => Response.json({}));
  // the focus after an arrow is not read, and its frames would pile up
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  rememberLimits({ checkedAt: NOW, engines: LIMITS });
  box = bench.mountBench(bot);
  // the message box's first reads answer
  await new Promise((resolve) => setTimeout(resolve, 100));
});
afterAll(() => {
  box.unmount();
  vi.unstubAllGlobals();
});

const PAIRS = 47_000;
/** 5,000 sequences for each of four seeds: 20,000 in all. */
const SEEDS = [1, 2, 3, 4];
const [part, parts] = (process.env.METER_DRAW ?? "0/1").split("/").map(Number) as [number, number?];

function expectHeld(tally: ReturnType<typeof bench.emptyTally>): void {
  expect(tally.failures.slice(0, 5), `${tally.failures.length} exceptions in ${tally.sequences} sequences, ${tally.comparisons} comparisons`).toEqual([]);
}

async function drawn(seed: number, sequences: number) {
  const tally = bench.emptyTally();
  const random = bench.seeded(seed);
  for (let at = 0; at < sequences; at++) {
    const { start, moves } = bench.draw(box, random);
    box.run(start, moves, tally);
    // let what React and the page scheduled run, and be freed
    if (at % 50 === 49) await new Promise((resolve) => setImmediate(resolve));
    if (process.env.METER_DRAW && at % 500 === 499) console.log(`seed ${seed}: ${at + 1} sequences, heap ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB`);
  }
  return tally;
}

/** A sequence written as the bench says it, run from `start`; what each layout
 * shows after each step. The whole sequence runs once, judged (the switch
 * carries through it), then is replayed for the readings. */
function steps(start: ZoneLayout, moves: string[]) {
  const tally = bench.emptyTally();
  const sequence = moves.map((text) => {
    const [made, rest] = text.split(": ") as [Layout, string];
    const gestures = rest.split(", then ").map((each) => {
      const [via, kind, id, , on] = each.split(" ");
      if (kind === "switch") return { via, kind } as Gesture;
      if (kind === "place") return { via, kind, to: id } as Gesture;
      return { via, kind, id, on } as Gesture;
    });
    return { made, gestures };
  });
  box.run(start, sequence, tally);
  let state: State = { zone: start, limits: "on" };
  const shown = () => Object.fromEntries(bench.LAYOUTS.map((layout) => [layout, bench.without(box.view(state.zone, state.limits, layout), "")]));
  const seen = [shown()];
  for (const move of sequence) {
    state = box.after(state, move);
    seen.push(shown());
  }
  expectHeld(tally);
  return seen;
}

describe("the sequences reported on the pull request", () => {
  it("a context dragged before + stays there when the plan follows it, then when the model moves", () => {
    const [, context, plan, model] = steps(bench.barOf(), ["sagax: customize drop context on plus", "sagax: customize drop usage on plus", "sagax: customize left model"]);
    expect(context!.claude).toBe("left: context plus usage | right: voice | under: model");
    expect(plan!.claude).toBe("left: context usage plus | right: voice | under: model");
    expect(model!.claude).toBe(plan!.claude);
    expect(plan!.sagax).toBe("left: context+usage plus | right: model voice");
  });

  it("a move of the plan in a layout with one ring leaves the context by the model in Claude's", () => {
    const [before, after] = steps(bench.barOf(), ["sagax: settings up usage"]);
    expect(before!.claude).toBe("left: plus usage | right: voice | under: model context");
    expect(after!.claude).toBe("left: plus | right: usage voice | under: model context");
  });

  it("a pill saved at the end: moving the plan in Claude's layout leaves the context at the end with one ring", () => {
    const [before, after] = steps(bench.barOf({ order: ["plus", "model", "voice", "usage"] }), ["claude: customize left usage"]);
    expect(before!.sagax).toBe("left: plus | right: model voice context+usage");
    expect(after!.sagax).toBe("left: plus | right: model usage voice context");
  });

  it("the plan under the box, moved in the row: the context it shares its ring with stays with it", () => {
    const [before, after] = steps(bench.barOf({ usagePlacement: "below" }), ["grok: settings down usage"]);
    expect(before!.grok).toBe("left: plus | right: voice | under: context+usage");
    expect(after!.grok).toBe(before!.grok);
  });
});

describe("the follow-ups of #10518", () => {
  // A: with the plan limits switched off, a placed context ring can move
  it("A: a switched-off plan neither takes the context out of the bar nor draws a seat", () => {
    const [, , off, down] = steps(bench.barOf(), [
      "sagax: settings down context",
      "sagax: settings switch",
      "sagax: customize down usage",
    ]);
    // the arrow on the switched-off plan moves nothing: the context ring stays
    // in the bar, as the switch left it
    expect(down!.sagax).toBe(off!.sagax);
  });

  // 2: the row out of the bar is drawn only where something stands in it
  it("2: a switched-off plan leaves no empty band above or under the box", () => {
    const above = bench.barOf({ usagePlacement: "above" });
    const below = bench.barOf({ usagePlacement: "below" });
    // switched off with nothing to bring it back: no row, empty band and all
    expect(box.bands(above, "off", "sagax")).toEqual({ above: false, under: false });
    expect(box.bands(below, "off", "sagax")).toEqual({ above: false, under: false });
    // the switch on, the plan stands at its saved place
    expect(box.bands(above, "on", "sagax")).toEqual({ above: true, under: false });
    expect(box.bands(below, "on", "sagax")).toEqual({ above: false, under: true });
  });

  // B: a context ring that was never placed follows moves of the plan that
  // leave no visible trace
  it("B: a context never placed comes back by the model when the plan above the box is hidden", () => {
    const [before, moved, hidden] = steps(bench.barOf({ usagePlacement: "above" }), [
      "sagax: customize right usage",
      "sagax: customize hide usage",
    ]);
    // the right arrow on the plan above the box leaves no visible trace
    expect(moved!.sagax).toBe(before!.sagax);
    // hidden, the context comes back next to the model, not after the voice button
    expect(hidden!.sagax).toBe("left: plus | right: model context voice");
  });
});

describe("sequences of gestures", () => {
  it("every sequence of two, from the bar nobody changed, each gesture made in any layout", async () => {
    const tally = bench.emptyTally();
    await bench.everyPair(box, bench.barOf(), tally);
    expect(tally.sequences).toBeGreaterThan(PAIRS);
    expectHeld(tally);
  }, 600_000);

  it("a seeded draw of long sequences, the two rings' gestures among them, from every saved pill", async () => {
    const tally = await drawn(10385, 700);
    expect(tally.gestures).toBeGreaterThan(4_000);
    // the draw reaches both sides of the exception
    expect(tally.shared).toBeGreaterThan(0);
    expect(tally.along).toBeGreaterThan(0);
    expectHeld(tally);
  }, 600_000);
});

describe.runIf(part > 0)("the long draw", () => {
  it.each(SEEDS.filter((_, at) => at % (parts ?? 1) === part - 1))("seed %i: 5,000 sequences of four gestures and more", async (seed) => {
    const tally = await drawn(seed, 5_000);
    console.log(`seed ${seed}: ${tally.sequences} sequences, ${tally.gestures} gestures, ${tally.comparisons} comparisons, ${tally.shared} parted or joined, ${tally.along} gone with the plan, ${tally.failures.length} exceptions`);
    expectHeld(tally);
  }, 3_600_000);

  it.each(bench.STARTS.slice(1).map((start, at) => [at, start] as const).filter(([at]) => at % (parts ?? 1) === part - 1))("every sequence of two from saved pill %i", async (at, start) => {
    const tally = bench.emptyTally();
    await bench.everyPair(box, start, tally);
    console.log(`saved pill ${at}: ${tally.sequences} sequences, ${tally.comparisons} comparisons, ${tally.failures.length} exceptions`);
    expectHeld(tally);
  }, 3_600_000);
});
