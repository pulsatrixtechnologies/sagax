import { describe, expect, it } from "vitest";
import { roomSlashSkills } from "./use-slash-skills";

const fieldNote = { name: "field-note", description: "A shared note" };
const shoreLog = { name: "shore-log", description: "A shore log" };
const pebble = { name: "pebble", description: "Only one bot" };

describe("shared room skills", () => {
  it("offers the skills every bot shares, including in a read-only room", () => {
    // Reading the menu depends only on membership, regardless of write access.
    expect(roomSlashSkills([[fieldNote, pebble], [fieldNote, shoreLog]])).toEqual([fieldNote]);
    expect(roomSlashSkills([[fieldNote, shoreLog]])).toEqual([fieldNote, shoreLog]);
    expect(roomSlashSkills([[fieldNote], []])).toEqual([]);
    expect(roomSlashSkills([[fieldNote], null])).toEqual([]);
    expect(roomSlashSkills([[fieldNote, fieldNote], [shoreLog]])).toEqual([]);
  });
});
