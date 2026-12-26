import { expect, it } from "vitest";

import { unprovenSourceOf } from "../messages/written-by.ts";
import { createOutsideVoice } from "./outsideVoice.ts";

const PEOPLE = [{ id: "ada", names: ["Ada", undefined] }, { id: "ben", names: ["Ben Roy", "ben"] }];
const outside = createOutsideVoice({ people: () => PEOPLE, numberOf: (id, bot) => (id === "ben" && bot === "b" ? "+15145550142" : undefined) });
const verdict = (from: string) => `unproven:${unprovenSourceOf(from, "call")}`;

it("a turn is confined by a voice from outside, or one the server cannot name [D-20261226-008]", () => {
  expect(outside("b", { from: "m", names: ["Ada", " ben roy "] }), "people of the organization").toBeUndefined();
  expect(outside("b", { from: "m", names: ["Ada", "Speaker 1"] }), "one voice with no name").toBe(verdict("m"));
  expect(outside("b", { from: "m", names: ["Ada", ""] }), "an empty name").toBe(verdict("m"));
  expect(outside("b", { from: "m" }), "a meeting that says nothing of its voices").toBe(verdict("m"));
  expect(outside("b", { from: "n", numbers: ["+1 (514) 555-0142"] }), "a colleague's own number").toBeUndefined();
  expect(outside("c", { from: "n", numbers: ["+15145550142"] }), "not theirs for that bot").toBe(verdict("n"));
  expect(outside("b", { from: "n", numbers: ["+15145550177"] })).toBe(verdict("n"));
  expect(outside("b", { from: "n", numbers: [""] }), "no number read").toBe(verdict("n"));
});

it("what cannot be read is from outside", () => {
  const broken = createOutsideVoice({ people: () => { throw new Error("no directory"); }, numberOf: () => undefined });
  expect(broken("b", { from: "m", names: ["Ada"] })).toBe(verdict("m"));
});
