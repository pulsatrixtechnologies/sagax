// Where the context's ring and the plan's stand (#10385): the layout's own
// seats, the places saved before the two were apart, and what an edit of the
// bar SAVES. The rule the table at the end holds: what the person sees of a
// ring they did not touch never changes, in any layout.
import { afterEach, describe, expect, it } from "vitest";

import { barSlotsFor, meterRows } from "@/components/Composer.tsx-parts/composer-layout";
import { mergeUiLayout } from "../../shared/ui-layout";
import { composerBarLayoutOfZone, withResearchSlot } from "./composer-bar-layout";
import { editMessageBar, meterSeats, seated, seatedZone } from "./composer-meter-seats";
import { hideInZone, moveInZone, placeComposerResearch, restoreInZone, setComposerSide } from "./ui-layout/draft";
import { resetZone, stepComposerItem } from "./ui-layout/bot-panel-order";
import { defaultUiLayout, getUiLayout, parseUiLayout, resetLayoutDraft, resetUiLayoutStoreForTests, resetUiLayoutToDefaults, serializeUiLayout, setUiLayout } from "./ui-layout/preference";
import { composerBarIds, type UiLayoutV1, type ZoneLayout } from "./ui-layout/types";
import { INTERFACE_LAYOUTS, type InterfaceLayoutId } from "./interface-layout";

const zone = (over: Partial<ZoneLayout> = {}): ZoneLayout => ({ order: ["plus", "model", "usage", "voice"], hidden: [], left: 1, usagePlacement: "inBar", ...over });
const line = ({ order, left = 0 }: ZoneLayout) => `${order.slice(0, left).join(" ")} | ${order.slice(left).join(" ")}`;
const bar = (layout: UiLayoutV1) => layout.zones.composerBar;
const withBar = (next: ZoneLayout): UiLayoutV1 => { const layout = defaultUiLayout(); return { ...layout, zones: { ...layout.zones, composerBar: next } }; };

describe("a layout the person never changed", () => {
  it("one ring: the context after the model, the plan right after it", () => {
    expect(line(seatedZone(zone(), "one"))).toBe("plus | model context usage voice");
  });

  it("two rings: the plan at the start of the box, the context beside the model", () => {
    expect(line(seatedZone(zone(), "two"))).toBe("plus usage | model context voice");
    // Research keeps its place beside the +
    expect(line(seatedZone(zone({ order: ["plus", "research", "model", "usage", "voice"], left: 2 }), "two"))).toBe("plus research usage | model context voice");
  });

  it("moving another button leaves both at the layout's seats", () => {
    expect(line(seatedZone(zone({ order: ["voice", "plus", "model", "usage"], left: 2 }), "two"))).toBe("voice plus usage | model context");
    expect(line(seatedZone(zone({ order: ["plus", "usage", "voice", "model"] }), "two"))).toBe("plus usage | voice model context");
  });
});

describe("what was saved for the pill that held both", () => {
  it("hidden: both stay hidden", () => {
    for (const meter of ["one", "two"] as const) {
      const seated = seatedZone(zone({ order: ["plus", "model", "voice"], hidden: ["usage"] }), meter);
      expect([line(seated), seated.hidden]).toEqual(["plus | model voice", ["usage", "context"]]);
    }
  });

  it("moved: the one ring stands where the pill did; two rings keep the plan there and the context by the model", () => {
    const left = zone({ order: ["usage", "plus", "model", "voice"], left: 2 });
    expect(line(seatedZone(left, "one"))).toBe("context usage plus | model voice");
    expect(line(seatedZone(left, "two"))).toBe("usage plus | model context voice");
    const end = zone({ order: ["plus", "model", "voice", "usage"] });
    expect(line(seatedZone(end, "one"))).toBe("plus | model voice context usage");
    expect(line(seatedZone(end, "two"))).toBe("plus | model context voice usage");
  });

  it("above or under the box: the plan stays there", () => {
    expect(line(seatedZone(zone({ usagePlacement: "below" }), "two"))).toBe("plus | model context usage voice");
    expect(seatedZone(zone({ usagePlacement: "below" }), "one").usagePlacement).toBe("below");
  });

  it("a document from before reads the same after a parse, and gains no field until something is moved", () => {
    const saved = parseUiLayout(JSON.stringify({ version: 1, zones: { composerBar: { order: ["plus", "voice", "usage", "model"], hidden: [], left: 1, usagePlacement: "above" } } }));
    expect(line(bar(saved))).toBe("plus | voice usage model");
    expect(bar(saved).hidden).toEqual([]);
  });
});

/** Every order of `ids`. */
const orders = (ids: readonly string[]): string[][] => (ids.length < 2 ? [[...ids]] : ids.flatMap((id) => orders(ids.filter((other) => other !== id)).map((rest) => [id, ...rest])));

/** Every bar a person could have saved with the pill: each order, each split,
 * each place of the pill (in the bar, above, under), one button hidden or none. */
const EVERY_SAVED: ZoneLayout[] = [[], ["plus"], ["model"], ["usage"], ["voice"]].flatMap((hidden) =>
  orders(["plus", "model", "usage", "voice"].filter((id) => !hidden.includes(id))).flatMap((order) =>
    Array.from({ length: order.length + 1 }, (_, left) => left).flatMap((left) =>
      (["inBar", "above", "below"] as const).map((usagePlacement) => ({ order, hidden, left, usagePlacement })))));
/** The bars with the pill at each place of its own, the other buttons as the app has them. */
const PILL_PLACES: ZoneLayout[] = EVERY_SAVED.filter(({ order, hidden, left }) => {
  const others = order.filter((id) => id !== "usage");
  return !hidden.some((id) => id !== "usage") && others.join() === "plus,model,voice" && order.slice(0, left).filter((id) => id !== "usage").join() === "plus";
});

const LAYOUTS = Object.values(INTERFACE_LAYOUTS).filter((layout) => ["sagax", "claude", "grok", "dots"].includes(layout.id));

describe("what an edit of the bar saves", () => {
  it("the table covers every place of the pill, in the four layouts", () => {
    expect(LAYOUTS.map((layout) => layout.composer.meter).sort()).toEqual(["one", "one", "one", "two"]);
    expect(PILL_PLACES.filter((place) => place.usagePlacement === "inBar").map(line)).toEqual(expect.arrayContaining([
      "usage plus | model voice", "plus usage | model voice", "plus | usage model voice", "plus | model usage voice", "plus | model voice usage",
    ]));
    expect(EVERY_SAVED.length).toBeGreaterThan(600);
  });

  describe.each(LAYOUTS.map((layout) => [layout.id, layout.composer] as const))("%s", (_id, composer) => {
    const { meter } = composer;
    const ids = composerBarIds(composer);
    const places = (at: UiLayoutV1) => { const view = seated(at, meter).zones.composerBar; return [line(view), [...view.hidden].sort(), view.usagePlacement]; };

    it("an edit that changes nothing gives back the very same layout", () => {
      for (const before of EVERY_SAVED) {
        const layout = withBar(before);
        for (const id of ["plus", "model", "usage", "voice", "context"]) {
          expect(editMessageBar(layout, meter, id, (view) => view)).toBe(layout);
          expect(editMessageBar(layout, meter, id, (view) => moveInZone(view, "composerBar", id, bar(view).order.indexOf(id)))).toBe(layout);
        }
      }
    });

    it("the context or the plan moved away and back is saved as it was", () => {
      for (const before of EVERY_SAVED) {
        const layout = withBar(before);
        for (const id of ["context", "usage"]) for (const delta of [-1, 1] as const) {
          const away = editMessageBar(layout, meter, id, (view) => stepComposerItem(view, id, delta, ids), layout);
          if (away === layout) continue;
          const back = editMessageBar(away, meter, id, (view) => stepComposerItem(view, id, -delta as -1 | 1, ids), layout);
          if (places(back)[0] === places(layout)[0]) expect(bar(back)).toEqual(before);
        }
      }
    });

    it("every press of an arrow moves the other button on screen, or it is at the end", () => {
      for (const before of EVERY_SAVED) for (const id of ["plus", "model", "voice"].filter((entry) => ids.includes(entry) && before.order.includes(entry))) {
        const layout = withBar(before);
        const after = editMessageBar(layout, meter, id, (view) => stepComposerItem(view, id, 1, ids));
        const view = bar(seated(layout, meter));
        const others = view.order.slice(view.order.indexOf(id) + 1).filter((entry) => ids.includes(entry) && entry !== "context");
        if (after === layout) expect(others.filter((entry) => entry !== "usage")).toEqual([]);
        else expect(line(bar(seated(after, meter)))).not.toBe(line(view));
      }
    });
  });

  // the reviewer's case: "Done" with nothing moved brought the plan back to the right
  it("Claude: a pill saved left of the field stays there when another button moves", () => {
    const left = withBar(zone({ order: ["plus", "usage", "model", "voice"], left: 2 }));
    const moved = editMessageBar(left, "two", "voice", (view) => stepComposerItem(view, "voice", -1));
    expect(line(bar(moved))).toBe("plus usage | voice model");
    expect(line(bar(seated(moved, "one")))).toBe("plus context usage | voice model");
  });

  it("Claude: a pill saved at the end stays at the end when the voice button passes it", () => {
    const end = withBar(zone({ order: ["plus", "model", "voice", "usage"] }));
    const moved = editMessageBar(end, "two", "voice", (view) => stepComposerItem(view, "voice", 1));
    expect(line(bar(seated(moved, "two")))).toBe("plus | model context usage voice");
    expect(line(bar(seated(moved, "one")))).toBe("plus | model context usage voice");
  });

  it("Claude: moving voice, the model or + leaves the plan unplaced, and the other layouts with one ring", () => {
    const step = (id: string, delta: -1 | 1) => editMessageBar(withBar(zone()), "two", id, (view) => stepComposerItem(view, id, delta));
    const seen = ([["voice", -1], ["model", 1], ["model", -1], ["plus", 1]] as const).map(([id, delta]) => {
      const after = step(id, delta);
      const one = bar(seated(after, "one"));
      expect(meterSeats([one.order.slice(0, one.left), one.order.slice(one.left)]).paired).toBe(true);
      return [line(bar(after)), line(bar(seated(after, "two"))), line(one)];
    });
    expect(seen).toEqual([
      ["plus | voice model usage", "plus usage | voice model context", "plus | voice model context usage"],
      ["plus | usage voice model", "plus usage | voice model context", "plus | context usage voice model"],
      ["plus model | usage voice", "plus model context usage | voice", "plus model | context usage voice"],
      [" | plus model usage voice", "usage | plus model context voice", " | plus model context usage voice"],
    ]);
  });

  it("keeps each one's own place and its own hiding once the person chose", () => {
    const edit = (id: string, change: (view: UiLayoutV1) => UiLayoutV1, from = withBar(zone())) => editMessageBar(from, "one", id, change);
    const hidden = bar(edit("context", (view) => hideInZone(view, "composerBar", "context")));
    expect([line(hidden), hidden.hidden]).toEqual(["plus | model usage voice", ["context"]]);
    const planHidden = bar(edit("usage", (view) => hideInZone(view, "composerBar", "usage")));
    expect([line(planHidden), planHidden.hidden]).toEqual(["plus | model context voice", ["usage"]]);
    const moved = bar(edit("context", (view) => moveInZone(view, "composerBar", "context", 0)));
    expect(line(moved)).toBe("context plus | model usage voice");
    // read back from storage, they are where they were left
    const read = parseUiLayout(JSON.stringify(withBar(moved)));
    expect(line(seatedZone(bar(read), "one"))).toBe("context plus | model usage voice");
    // shown again after the hidden pill, one of the two alone
    const pillHidden = withBar(zone({ order: ["plus", "model", "voice"], hidden: ["usage"] }));
    const shown = bar(edit("usage", (view) => restoreInZone(view, "composerBar", "usage"), pillHidden));
    expect([line(shown), shown.hidden]).toEqual(["plus | model voice usage", ["context"]]);
  });
});

const NAMES: readonly InterfaceLayoutId[] = ["sagax", "claude", "grok", "dots"];

/** What layout `name` shows of the two, drawn as the composer draws it, the
 * button `aside` left out. A Research chip the order does not hold only
 * follows the +, so it is no landmark. */
function seenIn(zone: ZoneLayout, name: InterfaceLayoutId, aside: string, research: boolean): string {
  const { composer } = INTERFACE_LAYOUTS[name];
  const layout = composerBarLayoutOfZone(seatedZone(zone, composer.meter));
  const under = composer.model === "under";
  const placement = zone.usagePlacement ?? "inBar";
  const rows = meterRows(layout, placement, composer.meter === "one", under);
  const slots = withResearchSlot(barSlotsFor(rows.slots, under || composer.model === "none"), composer.plus === "connections");
  const has = (id: string) => (layout.order as readonly string[]).includes(id);
  const bar = [slots.left, slots.right].map((ids) => ids.filter((id) => id !== aside && (research || id !== "research")
    && ((id !== "context" && id !== "usage") || has(id))).join(" "));
  // beside the model: before or after it, unless the model is what moved
  const byModel = rows.byModel && has("context") ? (aside === "model" ? "by the model" : rows.byModel) : "";
  const apart = placement !== "inBar" && has("usage") ? `${placement} ${rows.paired && has("context") ? "with the context" : "alone"}` : "";
  const oneRing = composer.meter === "one" && rows.paired && has("context") && has("usage");
  return `${bar.join(" | ")} ; under: ${byModel} ; apart: ${apart} ; one ring: ${oneRing} ; hidden: ${has("context") ? "" : "context"} ${has("usage") ? "" : "usage"}`;
}

/** Every gesture on a button other than the two that layout `name` offers:
 * hide, show, one step either way, and a drop on each other button (the
 * Customize mode's two edits, ComposerCustomize.tsx). */
function otherGestures(from: ZoneLayout, name: InterfaceLayoutId): { id: string; what: string; run: () => UiLayoutV1 }[] {
  const { composer } = INTERFACE_LAYOUTS[name];
  const ids = composerBarIds(composer);
  const layout = withBar(from);
  const view = seatedZone(from, composer.meter);
  const edit = (at: UiLayoutV1, id: string, change: (view: UiLayoutV1) => UiLayoutV1) => editMessageBar(at, composer.meter, id, change, layout);
  const onLeft = (id: string) => view.order.indexOf(id) < (view.left ?? 0);
  return ["plus", "model", "voice", "research"].filter((id) => ids.includes(id)).flatMap((id) => {
    if (view.hidden.includes(id)) return [{ id, what: "show", run: () => edit(layout, id, (at) => restoreInZone(at, "composerBar", id)) }];
    if (!view.order.includes(id)) return [];
    return [
      { id, what: "hide", run: () => edit(layout, id, (at) => hideInZone(at, "composerBar", id)) },
      ...([-1, 1] as const).map((delta) => ({ id, what: `step ${delta}`, run: () => edit(layout, id, (at) => stepComposerItem(at, id, delta, ids)) })),
      ...view.order.filter((target) => target !== id && ids.includes(target)).map((target) => ({ id, what: `drop on ${target}`, run: () => {
        const next = edit(layout, id, (at) => moveInZone(at, "composerBar", id, view.order.indexOf(target)));
        return onLeft(id) === onLeft(target) ? next : edit(next, id, (at) => setComposerSide(at, id, onLeft(target) ? "left" : "right"));
      } })),
    ];
  });
}

/** Every bar the table starts from: saved with the pill; the same once the
 * Customize mode placed Research; after a move or a hide of one of the two;
 * and after another button left a note beside the order. */
function everyState(): ZoneLayout[] {
  const states = new Map<string, ZoneLayout>();
  const add = (next: ZoneLayout) => states.set(JSON.stringify([next.order, next.hidden, next.left, next.usagePlacement, next.ringPins ?? null]), next);
  const pill = [...EVERY_SAVED, ...EVERY_SAVED.map((from) => bar(placeComposerResearch(withBar(from))))];
  pill.forEach(add);
  for (const from of pill) for (const name of ["sagax", "claude"] as const) {
    const { composer } = INTERFACE_LAYOUTS[name];
    const ids = composerBarIds(composer);
    for (const id of ["context", "usage"]) for (const change of [
      (at: UiLayoutV1) => stepComposerItem(at, id, -1, ids), (at: UiLayoutV1) => stepComposerItem(at, id, 1, ids),
      (at: UiLayoutV1) => hideInZone(at, "composerBar", id),
    ]) add(bar(editMessageBar(withBar(from), composer.meter, id, change)));
  }
  for (const from of pill) for (const name of NAMES) for (const { run } of otherGestures(from, name)) {
    const after = bar(run());
    if (after.ringPins) add(after);
  }
  return [...states.values()];
}

describe("a button that is not one of the two never changes what is seen of them", () => {
  const states = everyState();
  const written = ({ order, hidden }: ZoneLayout) => order.includes("context") || hidden.includes("context");

  it("the table holds each kind of saved bar", () => {
    expect(states.length).toBeGreaterThan(6_000);
    expect(states.filter(written).length).toBeGreaterThan(3_000);
    expect(states.filter((from) => from.ringPins).length).toBeGreaterThan(100);
  });

  it.each(NAMES)("made in %s: every gesture, from every state, looked at in the four layouts", (made) => {
    const changed: string[] = [];
    let compared = 0;
    for (const from of states) {
      const research = from.order.includes("research");
      const before = new Map<string, string>();
      const was = (name: InterfaceLayoutId, aside: string) => {
        let seen = before.get(`${name} ${aside}`);
        if (seen === undefined) before.set(`${name} ${aside}`, seen = seenIn(from, name, aside, research));
        return seen;
      };
      // the Customize mode gives Research its place as it opens there
      const gestures = [...otherGestures(from, made), ...(INTERFACE_LAYOUTS[made].composer.plus === "connections"
        ? [{ id: "research", what: "placed", run: () => placeComposerResearch(withBar(from)) }] : [])];
      for (const { id, what, run } of gestures) {
        const after = bar(run());
        // no place is ever written for the context by another button
        if (written(after) !== written(from)) changed.push(`${line(from)} : ${what} ${id} wrote the context`);
        for (const name of NAMES) {
          compared++;
          const now = seenIn(after, name, id, research);
          if (now !== was(name, id)) changed.push(`${line(from)} : ${what} ${id}, seen in ${name}: ${was(name, id)} => ${now}`);
        }
      }
    }
    // #10518 B: a context never placed, hidden with the plan out of the bar,
    // comes back by the model, so saved bars that once differed now agree and
    // the sweep holds a few thousandths fewer states
    expect(compared).toBeGreaterThan(295_000);
    expect(changed.slice(0, 5)).toEqual([]);
  }, 180_000);

  // the reviewer's two cases
  it("a pill moved to the end stays there in Claude when the voice button is hidden in Sagax", () => {
    const end = withBar(zone({ order: ["plus", "model", "voice", "usage"] }));
    const after = editMessageBar(end, "one", "voice", (view) => hideInZone(view, "composerBar", "voice"));
    expect([line(bar(after)), bar(after).ringPins]).toEqual(["plus | model usage", { planStart: false }]);
    expect(line(seatedZone(bar(after), "two"))).toBe("plus | model context usage");
  });

  it("Claude: a pill right of the field stays right when the voice button before it is hidden", () => {
    const right = withBar(zone({ order: ["plus", "model", "voice", "usage"], left: 2 }));
    const after = editMessageBar(right, "two", "voice", (view) => hideInZone(view, "composerBar", "voice"));
    expect([line(bar(after)), bar(after).ringPins]).toEqual(["plus model | usage", { planStart: false }]);
    expect(line(seatedZone(bar(after), "two"))).toBe("plus model context | usage");
  });

  it("a note is kept through a save and a merge, cleared once the order says it again, and by a reset", () => {
    const end = withBar(zone({ order: ["plus", "model", "voice", "usage"] }));
    const hidden = editMessageBar(end, "one", "voice", (view) => hideInZone(view, "composerBar", "voice"));
    const stored = serializeUiLayout(hidden);
    expect(bar(parseUiLayout(stored)).ringPins).toEqual({ planStart: false });
    // shown again after the plan, the order says it by itself: the note goes, over the stored one too
    const restored = editMessageBar(hidden, "one", "voice", (view) => restoreInZone(view, "composerBar", "voice"));
    expect(bar(restored).ringPins).toEqual({ planStart: false });
    const shown = editMessageBar(restored, "one", "voice", (view) => stepComposerItem(view, "voice", -1));
    expect([line(bar(shown)), bar(shown).ringPins]).toEqual(["plus | model voice usage", null]);
    expect(bar(parseUiLayout(mergeUiLayout(stored, JSON.stringify(shown)))).ringPins).toBeNull();
    for (const reset of [resetZone(hidden, "composerBar"), resetLayoutDraft(hidden)]) {
      expect(bar(parseUiLayout(mergeUiLayout(stored, JSON.stringify(reset)))).ringPins).toBeNull();
    }
    expect(resetZone(end, "composerBar").zones.composerBar).not.toHaveProperty("ringPins");
  });
});

describe("what this app writes says it knows the context (shared/ui-layout.ts)", () => {
  afterEach(() => resetUiLayoutStoreForTests());

  it("marks a bar that holds it, says when it removes it, and adds nothing to a bar that never did", () => {
    resetUiLayoutStoreForTests();
    setUiLayout(withBar(zone()));
    expect(bar(getUiLayout())).not.toHaveProperty("contextKept");
    setUiLayout(editMessageBar(getUiLayout(), "one", "context", (view) => hideInZone(view, "composerBar", "context")));
    expect([bar(getUiLayout()).hidden, bar(getUiLayout()).contextKept]).toEqual([["context"], true]);
    resetUiLayoutToDefaults();
    expect([bar(getUiLayout()).hidden, bar(getUiLayout()).contextKept]).toEqual([[], null]);
    // a whole layout built without the mark removes it too
    setUiLayout(withBar(zone({ order: ["context", "plus", "model", "usage", "voice"], left: 2 })));
    setUiLayout(withBar(zone()));
    expect([line(bar(getUiLayout())), bar(getUiLayout()).contextKept]).toEqual(["plus | model usage voice", null]);
  });

  it("a reset clears a placed context even from a copy that predates it, and an older save keeps it (#10518 C)", () => {
    const stored = serializeUiLayout(withBar(zone({ order: ["plus", "context", "model", "usage", "voice"], left: 1, contextKept: true })));
    const prePlacement = serializeUiLayout(withBar(zone()));
    for (const reset of [resetZone(withBar(zone()), "composerBar"), resetLayoutDraft(withBar(zone()))]) {
      expect(bar(parseUiLayout(mergeUiLayout(stored, serializeUiLayout(reset)))).order).not.toContain("context");
    }
    // an older app's save, unmarked, still keeps the place
    expect(bar(parseUiLayout(mergeUiLayout(stored, prePlacement))).order).toContain("context");
  });
});

describe("how the two stand", () => {
  const seats = (next: ZoneLayout) => meterSeats([next.order.slice(0, next.left), next.order.slice(next.left)]);
  it("side by side they are one, the model and Research aside; across the field or a button apart they are not", () => {
    expect(seats(seatedZone(zone(), "one")).paired).toBe(true);
    expect(seats(zone({ order: ["plus", "context", "model", "usage", "voice"] })).paired).toBe(true);
    expect(seats(zone({ order: ["plus", "context", "usage", "voice"], left: 2 })).paired).toBe(false);
    expect(seats(zone({ order: ["plus", "context", "voice", "usage"] })).paired).toBe(false);
  });

  it("beside the model, on its side, the context goes where the model is drawn", () => {
    expect(seats(seatedZone(zone(), "two")).byModel).toBe("after");
    expect(seats(zone({ order: ["plus", "usage", "context", "model", "voice"], left: 2 })).byModel).toBe("before");
    expect(seats(zone({ order: ["plus", "usage", "context", "model", "voice"], left: 3 })).byModel).toBeNull();
    // the model hidden, it keeps its seat until it is moved
    expect(seats(zone({ order: ["plus", "usage", "context", "voice"], left: 2, hidden: ["model"] })).byModel).toBe("after");
    expect(seats(zone({ order: ["plus", "usage", "voice", "context"], left: 2, hidden: ["model"] })).byModel).toBeNull();
  });
});

describe("the arrows of the Customize mode", () => {
  it.each(["claude", "grok"] as const)("%s: every press moves the context one place, and across the field", (id) => {
    const { composer } = INTERFACE_LAYOUTS[id];
    const ids = composerBarIds(composer);
    expect(ids).toContain("context");
    let layout = withBar(seatedZone(zone(), composer.meter));
    const seen = [line(bar(layout))];
    for (let press = 0; press < 8; press++) {
      const next = stepComposerItem(layout, "context", -1, ids);
      if (next === layout) break;
      layout = next;
      seen.push(line(bar(layout)));
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(bar(layout).order[0]).toBe("context");
    expect(setComposerSide(layout, "context", "left")).toBe(layout);
  });
});
