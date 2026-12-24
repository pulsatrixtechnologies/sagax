// Where the context's ring and the plan's stand (#10385): the layout's own
// seats, the places saved before the two were apart, and what an edit of the
// bar SAVES: nothing about the two while neither was moved or hidden.
import { describe, expect, it } from "vitest";

import { editMessageBar, meterSeats, seated, seatedZone } from "./composer-meter-seats";
import { hideInZone, moveInZone, restoreInZone, setComposerSide } from "./ui-layout/draft";
import { stepComposerItem } from "./ui-layout/bot-panel-order";
import { defaultUiLayout, parseUiLayout } from "./ui-layout/preference";
import { composerBarIds, type UiLayoutV1, type ZoneLayout } from "./ui-layout/types";
import { INTERFACE_LAYOUTS } from "./interface-layout";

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

    it("moving or hiding another button leaves the two unwritten, and the plan on its side of the field", () => {
      let moves = 0;
      let written = 0;
      for (const before of EVERY_SAVED) {
        const layout = withBar(before);
        for (const id of ["plus", "model", "voice"]) {
          const edits = [
            (view: UiLayoutV1) => stepComposerItem(view, id, -1, ids), (view: UiLayoutV1) => stepComposerItem(view, id, 1, ids),
            (view: UiLayoutV1) => hideInZone(view, "composerBar", id), (view: UiLayoutV1) => restoreInZone(view, "composerBar", id),
          ];
          for (const edit of edits) {
            const saved = editMessageBar(layout, meter, id, edit);
            if (saved === layout) continue;
            const after = bar(saved);
            const side = ({ order, left = 0 }: ZoneLayout) => (order.includes("usage") ? order.indexOf("usage") < left : "hidden");
            moves++;
            if ([...after.order, ...after.hidden].includes("context")) {
              // Only a plan the person HAD placed, where the order left would now read as unplaced:
              // written, it stays put here, and a layout with one ring draws what it would have drawn.
              written++;
              expect([meter, side(bar(seated(saved, meter)))]).toEqual(["two", side(bar(seated(layout, meter)))]);
              expect(meterSeats([after.order.slice(0, after.left), after.order.slice(after.left)]).paired).toBe(true);
            }
            expect([line(before), id, side(after)]).toEqual([line(before), id, side(before)]);
            // the buttons nobody touched keep their order
            const rest = (order: readonly string[]) => order.filter((entry) => entry !== id && entry !== "usage" && entry !== "context");
            expect(rest(after.order)).toEqual(rest(before.order));
          }
        }
      }
      expect(moves).toBeGreaterThan(1_000);
      expect(written / moves).toBeLessThan(meter === "two" ? 0.02 : 1e-9);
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
      ["plus | voice model usage", "plus usage | voice model context", "plus | voice model context usage"],
      ["plus model | usage voice", "plus usage model context | voice", "plus model | context usage voice"],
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
