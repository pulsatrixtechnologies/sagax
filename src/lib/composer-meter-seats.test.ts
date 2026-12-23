// Where the context's ring and the plan's stand (#10385): the layout's own
// seats, the places saved before the two were apart, and the round trip that
// writes nothing while neither was moved.
import { describe, expect, it } from "vitest";

import { meterSeats, seatedZone, unseatedZone } from "./composer-meter-seats";
import { hideInZone, moveInZone, setComposerSide } from "./ui-layout/draft";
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

describe("a save", () => {
  const saved = [
    zone(), zone({ order: ["plus", "research", "model", "usage", "voice"], left: 2 }), zone({ order: ["usage", "plus", "model", "voice"], left: 2 }),
    zone({ order: ["plus", "model", "voice", "usage"] }), zone({ usagePlacement: "above" }), zone({ order: ["plus", "model", "voice"], hidden: ["usage"] }),
    zone({ order: ["plus", "usage", "voice"], hidden: ["model"] }), zone({ order: ["voice", "model", "usage", "plus"], left: 0 }), zone({ order: ["model", "plus", "usage", "voice"], left: 3 }),
  ];
  it.each(["one", "two"] as const)("writes back what was there while neither was moved or hidden (%s)", (meter) => {
    for (const before of saved) {
      const after = unseatedZone(seatedZone(before, meter), meter);
      expect([line(seatedZone(after, meter)), [...after.hidden]]).toEqual([line(seatedZone(before, meter)), before.hidden]);
      expect(after.order).not.toContain("context");
    }
  });

  it("Claude's untouched bar leaves the shared order as it was, so the other layouts keep theirs", () => {
    expect(unseatedZone(seatedZone(zone(), "two"), "two")).toEqual(zone());
  });

  it("keeps each one's own place and its own hiding once the person chose", () => {
    const seated = withBar(seatedZone(zone(), "one"));
    const hidden = unseatedZone(bar(hideInZone(seated, "composerBar", "context")), "one");
    expect([line(hidden), hidden.hidden]).toEqual(["plus | model usage voice", ["context"]]);
    const planHidden = unseatedZone(bar(hideInZone(seated, "composerBar", "usage")), "one");
    expect([line(planHidden), planHidden.hidden]).toEqual(["plus | model context voice", ["usage"]]);
    const moved = unseatedZone(bar(moveInZone(seated, "composerBar", "context", 0)), "one");
    expect(line(moved)).toBe("context plus | model usage voice");
    // read back from storage, they are where they were left
    const read = parseUiLayout(JSON.stringify(withBar(moved)));
    expect(line(seatedZone(bar(read), "one"))).toBe("context plus | model usage voice");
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
