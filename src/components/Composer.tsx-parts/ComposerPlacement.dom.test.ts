// Where the message bar draws the context's ring and the plan's (#10385): the
// layout's own seats, the plan's saved place above or under the box
// (D-20261127-001, M-20261127-037), and what the Customize mode moved.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { composerBarLayoutOfZone } from "@/lib/composer-bar-layout";
import { seatedZone } from "@/lib/composer-meter-seats";
import type { ZoneLayout } from "@/lib/ui-layout/types";
import { meterRows } from "./composer-layout";

const zone = (over: Partial<ZoneLayout> = {}): ZoneLayout => ({ order: ["plus", "model", "usage", "voice"], hidden: [], left: 1, usagePlacement: "inBar", ...over });
/** Claude's box has two rings and its model under it; the others one ring. */
const rows = (claude: boolean, saved = zone()) =>
  meterRows(composerBarLayoutOfZone(seatedZone(saved, claude ? "two" : "one")), saved.usagePlacement ?? "inBar", !claude, claude);

describe("the two rings in the composer", () => {
  it("one ring sits in the bar after the model, never under the box by default", () => {
    expect(rows(false)).toEqual({ slots: { left: ["plus"], right: ["model", "context", "usage", "voice"] }, paired: true, byModel: null, contextAlign: "end", planAlign: "end" });
  });

  it("Claude's layout: the plan at the start of the box, the context under it beside the model", () => {
    expect(rows(true)).toEqual({ slots: { left: ["plus", "usage"], right: ["model", "voice"] }, paired: false, byModel: "after", contextAlign: "end", planAlign: "start" });
  });

  it.each(["above", "below"] as const)("saved %s the box: the plan goes there, with the context where one ring stands for both", (usagePlacement) => {
    expect(rows(false, zone({ usagePlacement }))).toMatchObject({ slots: { left: ["plus"], right: ["model", "voice"] }, paired: true, byModel: null });
    expect(rows(true, zone({ usagePlacement }))).toMatchObject({ slots: { left: ["plus"], right: ["model", "voice"] }, byModel: "after", planAlign: "end" });
  });

  it("moved into the box, Claude's context leaves the row under it", () => {
    expect(rows(true, zone({ order: ["plus", "usage", "context", "model", "voice"], left: 3 }))).toMatchObject({ slots: { left: ["plus", "usage", "context"], right: ["model", "voice"] }, byModel: null, contextAlign: "start" });
  });

  it("supports above and below placements beside the show/hide switch", () => {
    const prefs = readFileSync(join(import.meta.dirname, "../../lib/usage-pill-preferences.ts"), "utf8");
    const types = readFileSync(join(import.meta.dirname, "../../lib/ui-layout/types.ts"), "utf8");
    // Placement values live on the unified layout types; the prefs module re-exports them.
    expect(types).toMatch(/\["inBar", "above", "below"\]/);
    expect(prefs).toMatch(/USAGE_PILL_PLACEMENTS/);
    expect(prefs).toMatch(/USAGE_PLACEMENTS|ui-layout\/types/);
    expect(prefs).toMatch(/usagePillPlacement/);
    expect(prefs).toMatch(/usagePillInBar/);
  });
});
