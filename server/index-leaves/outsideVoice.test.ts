import { expect, it } from "vitest";

import { unprovenSourceOf } from "../messages/written-by.ts";
import { createOutsideVoice } from "./outsideVoice.ts";

const PEOPLE = [{ id: "ada", names: ["Ada", undefined] }, { id: "ben", names: ["Ben Roy", "ben"] }];
const outside = createOutsideVoice({ people: () => PEOPLE, numbersOf: (id) => (id === "ben" ? [undefined, "+15145550199", "+15145550142"] : []) });
const verdict = (from: string) => `unproven:${unprovenSourceOf(from, from === "n" ? "call" : "heard")}`;

it("a turn is confined by a voice from outside, or one the server cannot name [D-20261226-008]", () => {
  expect(outside({ from: "m", names: ["Ada", " ben roy "] }), "people of the organization").toBeUndefined();
  expect(outside({ from: "m", names: ["Ada", "Speaker 1"] }), "one voice with no name").toBe(verdict("m"));
  expect(outside({ from: "m", names: ["Ada", ""] }), "an empty name").toBe(verdict("m"));
  expect(outside({ from: "m" }), "a meeting that says nothing of its voices").toBe(verdict("m"));
  expect(outside({ from: "n", numbers: ["+1 (514) 555-0142"] }), "a colleague's own number, whichever bot they gave it for").toBeUndefined();
  expect(outside({ from: "n", numbers: ["+15145550177"] })).toBe(verdict("n"));
  expect(outside({ from: "n", numbers: [""] }), "no number read").toBe(verdict("n"));
});

it("what cannot be read is from outside", () => {
  const broken = createOutsideVoice({ people: () => { throw new Error("no directory"); }, numbersOf: () => [] });
  expect(broken({ from: "m", names: ["Ada"] })).toBe(verdict("m"));
});

it("uses the current directory for names and numbers", () => {
  for (const state of [{ consoleDisabled: { at: 1, by: "admin" } }, { disabledAt: 0 }]) {
    const check = createOutsideVoice({ people: () => [{ ...PEOPLE[0]!, ...state }], numbersOf: () => ["+15145550142"] });
    expect.soft(check({ from: "m", names: ["Ada"] })).toBe(verdict("m"));
    expect.soft(check({ from: "n", numbers: ["+15145550142"] })).toBe(verdict("n"));
  }
});
