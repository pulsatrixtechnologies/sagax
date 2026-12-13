// Unit tests for the mascot body catalog in shared/mascot-bodies.ts: botMascotBody
// is the runtime-safe read of a body id a person saved or streamed, so it answers
// with one of the ids the picker offers and falls back to the shipped body for
// anything else. Unit tests only, no properties: the shapes it reads are fixed.

import { describe, expect, it } from "vitest";

import { botMascotBody, DEFAULT_MASCOT_BODY, MASCOT_BODY_IDS, MASCOT_BODIES } from "./mascot-bodies.ts";

describe("botMascotBody reads back a stored id", () => {
  it("returns every id of the list unchanged", () => {
    for (const id of MASCOT_BODY_IDS) {
      expect(botMascotBody(id)).toBe(id);
    }
  });

  it("falls back to the default for anything unrecognised", () => {
    const notAnId: unknown[] = ["nope", undefined, null, 0, 42, 3.5, {}, { id: "cursor" }, [], true, false, Symbol("star"), () => "cursor"];
    for (const value of notAnId) {
      expect(botMascotBody(value), `botMascotBody(${String(value)})`).toBe(DEFAULT_MASCOT_BODY);
    }
  });

  it("takes the ids as written: no trimming, no case folding", () => {
    // "blob" is a catalog id and is not the default. Trimmed or folded,
    // both inputs would read as "blob". They must stay the default, or
    // this case would pass for the same reason a padded "cursor" does.
    expect(DEFAULT_MASCOT_BODY).not.toBe("blob");
    expect(botMascotBody(" blob ")).toBe(DEFAULT_MASCOT_BODY);
    expect(botMascotBody("BLOB")).toBe(DEFAULT_MASCOT_BODY);
  });
});

describe("the default and the catalog", () => {
  it("defaults to an id the picker offers", () => {
    expect(MASCOT_BODY_IDS).toContain(DEFAULT_MASCOT_BODY);
  });

  it("holds one body per listed id, and no body outside the list", () => {
    const keys = Object.keys(MASCOT_BODIES);
    expect(keys.length).toBe(MASCOT_BODY_IDS.length);
    for (const id of MASCOT_BODY_IDS) {
      expect(keys).toContain(id);
      expect(MASCOT_BODIES[id]!.id).toBe(id);
    }
  });

  it("anchors every body at a positive scale", () => {
    for (const id of MASCOT_BODY_IDS) {
      const { anchor } = MASCOT_BODIES[id]!;
      expect(anchor, `anchor of ${id}`).toBeDefined();
      expect(typeof anchor.scale).toBe("number");
      expect(anchor.scale, `scale of ${id}`).toBeGreaterThan(0);
    }
  });
});
