import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { mergeUiLayout } from "../shared/ui-layout";

const source = readFileSync("ios/Sources/CompanionCore/Resources/seats.js", "utf8");
const seats = runInNewContext(source + "\nrules") as {
  edit(saved: object, meter: string, id: string, next: object): object;
};
const layout = (composerBar: object) => JSON.stringify({ version: 1, zones: { composerBar } });
const initial = { order: ["plus", "model", "usage", "voice"], hidden: [], left: 1 };

it("keeps a phone context seat when an older client hides voice", () => {
  const phone = seats.edit(initial, "one", "context", {
    ...initial, order: ["plus", "context", "model", "usage", "voice"], left: 2,
  });
  const stored = mergeUiLayout(undefined, layout(phone));
  const older = { ...phone, order: ["plus", "model", "usage"], hidden: ["voice"], left: 1 };
  expect(JSON.parse(mergeUiLayout(stored, layout(older))).zones.composerBar).toMatchObject({
    order: ["plus", "context", "model", "usage"], hidden: ["voice"], left: 2,
  });
});

it("does not restore a desktop context seat after the phone returns the plan", () => {
  const desktop = {
    ...initial, order: ["plus", "model", "context", "voice", "usage"],
    ringPins: { contextByModel: true }, contextKept: true,
  };
  const phone = seats.edit(desktop, "one", "usage", {
    ...desktop, order: ["plus", "model", "context", "usage", "voice"],
  });
  expect(JSON.parse(mergeUiLayout(layout(desktop), layout(phone))).zones.composerBar)
    .toMatchObject({ ...initial, contextKept: null, ringPins: null });
});
