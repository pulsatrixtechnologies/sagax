import { describe, expect, it } from "vitest";
import { barWidth, flightTo, guideLines, pointState, roleKey, tagPlace } from "./pointOverlay";
import type { QuickView } from "./protocol";

const frame = { x: 40, y: 120, width: 300, height: 40 };
const call = (phase: string) => ({ voice: { call: { phase } } }) as unknown as Pick<QuickView, "voice">;

describe("the point layer's six states", () => {
  it("rests, follows the pointer, and counts what was picked", () => {
    expect(pointState({ picking: {} })).toBe("rest");
    expect(pointState({ picking: { frame: null } })).toBe("rest");
    expect(pointState({ picking: { frame } })).toBe("hover");
    expect(pointState({ picking: { frame, picked: [frame] } })).toBe("picked");
    expect(pointState({ picking: { frame: null, picked: [frame] } })).toBe("picked");
    expect(pointState({ picking: { picked: [frame, { ...frame, y: 200 }] } })).toBe("several");
  });

  it("a live call listens over the picks, and a call that thinks or a busy answer is sending", () => {
    expect(pointState({ picking: { picked: [frame, frame] }, ...call("listening") })).toBe("listening");
    expect(pointState({ picking: { frame }, ...call("hearing") })).toBe("listening");
    expect(pointState({ picking: { picked: [frame] }, ...call("thinking") })).toBe("sending");
    expect(pointState({ picking: {}, answer: { lines: [], busy: true, waiting: false, error: false } })).toBe("sending");
    expect(pointState({ picking: {}, answer: { lines: [], busy: false, waiting: false, error: false } })).toBe("rest");
  });

  it("the mic dictating listens over the picks too, and the layer stays", () => {
    const dictation = (phase: string) => ({ voice: { engine: null, offer: false, dictation: { phase, seconds: 0, levels: [] } } as unknown as QuickView["voice"] });
    expect(pointState({ picking: { picked: [frame] }, ...dictation("recording") })).toBe("listening");
    expect(pointState({ picking: { picked: [frame] }, ...dictation("processing") })).toBe("listening");
    expect(pointState({ picking: { picked: [frame] }, ...dictation("idle") })).toBe("picked");
  });
});

describe("the guide line", () => {
  it("says what a click does first, then how to pick more and how to leave", () => {
    expect(guideLines("rest")).toEqual(["quickBar.pick.hover", "quickBar.pick.more", "quickBar.pick.close"]);
    expect(guideLines("hover")).toEqual(["quickBar.pick.hover", "quickBar.pick.more", "quickBar.pick.close"]);
  });

  it("once something is picked, leads with holding the key for more", () => {
    expect(guideLines("picked")).toEqual(["quickBar.pick.more", "quickBar.pick.close"]);
    expect(guideLines("several")).toEqual(["quickBar.pick.more", "quickBar.pick.close"]);
  });

  it("says Tab turns to another bot when there is another one", () => {
    expect(guideLines("rest", true)).toEqual(["quickBar.pick.hover", "quickBar.pick.more", "quickBar.pick.switch", "quickBar.pick.close"]);
    expect(guideLines("several", true)).toEqual(["quickBar.pick.more", "quickBar.pick.switch", "quickBar.pick.close"]);
  });

  it("has nothing to turn through while listening or sending", () => {
    expect(guideLines("listening")).toEqual([]);
    expect(guideLines("sending")).toEqual([]);
  });
});

describe("the tag above the outline", () => {
  it("sits 9 px above the frame, 36 px high, from its left edge", () => {
    expect(tagPlace(frame)).toEqual({ left: 40, top: 120 - 9 - 36, inside: false });
  });

  it("goes inside the frame's top left when there are fewer than 45 px above it", () => {
    expect(tagPlace({ ...frame, y: 44 })).toEqual({ left: 46, top: 50, inside: true });
    expect(tagPlace({ ...frame, y: 45 })).toEqual({ left: 40, top: 0, inside: false });
  });
});

describe("what the tag calls the element", () => {
  it("names the common kinds and falls back to item", () => {
    expect(roleKey("AXButton")).toBe("quickBar.pick.role.button");
    expect(roleKey("AXLink")).toBe("quickBar.pick.role.link");
    expect(roleKey("AXStaticText")).toBe("quickBar.pick.role.text");
    expect(roleKey("AXTextArea")).toBe("quickBar.pick.role.field");
    expect(roleKey("AXTextField")).toBe("quickBar.pick.role.field");
    expect(roleKey("AXImage")).toBe("quickBar.pick.role.image");
    expect(roleKey("AXRow")).toBe("quickBar.pick.role.row");
    expect(roleKey("AXCell")).toBe("quickBar.pick.role.row");
    expect(roleKey("AXTable")).toBe("quickBar.pick.role.table");
    expect(roleKey("AXOutline")).toBe("quickBar.pick.role.table");
    expect(roleKey("AXList")).toBe("quickBar.pick.role.list");
    expect(roleKey("AXWebArea")).toBe("quickBar.pick.role.page");
    expect(roleKey("AXGroup")).toBe("quickBar.pick.role.item");
    expect(roleKey(undefined)).toBe("quickBar.pick.role.item");
  });
});

it("sizes the bar at 280 px, then in 24 px steps, up to 440", () => {
  expect([0, 200, 280].map(barWidth)).toEqual([280, 280, 280]);
  expect([281, 304, 305, 330].map(barWidth)).toEqual([304, 304, 328, 352]);
  expect([430, 441, 900].map(barWidth)).toEqual([440, 440, 440]);
  expect(barWidth(Number.NaN)).toBe(280);
});

it("flies a picked outline onto the bar by its line, ending as a 60 x 14 stroke", () => {
  const bar = { left: 229, top: 284, width: 315, height: 54 };
  expect(flightTo({ x: 176, y: 62, width: 352, height: 62 }, bar)).toEqual({ x: 28, y: 180, sx: 60 / 352, sy: 14 / 62 });
});
