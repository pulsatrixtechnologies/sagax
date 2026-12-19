// The offline proposal against invented snapshots (#6581, lot 4): the
// three-way merge from the starting snapshot, the named conflict for a note
// changed on both sides, the conversation whole as a marked segment, and
// nothing applied while the proposal waits.
import { describe, expect, it } from "vitest";

import { buildOfflineProposal, mergeOfflineNotes, type OfflineNote, type OfflineNoteSnapshot } from "./offline-proposal";

function note(key: string, name: string, text: string): OfflineNote {
  return { key, name, text };
}

const start: OfflineNoteSnapshot = {
  "note-1": note("note-1", "Shift roster", "Monday: dock, warehouse."),
  "note-2": note("note-2", "Parts count", "Crates: 7."),
  "note-3": note("note-3", "Ladder", "Ladder in bay two."),
};

describe("the offline proposal (#6581)", () => {
  it("lists a note changed on both sides as a named conflict and applies nothing before acceptance", () => {
    const local: OfflineNoteSnapshot = {
      ...start,
      "note-1": note("note-1", "Shift roster", "Monday: dock, office. (offline edit)"),
    };
    delete local["note-3"]; // removed offline
    const server: OfflineNoteSnapshot = {
      ...start,
      "note-1": note("note-1", "Shift roster", "Monday: dock only. (server edit)"),
      "note-2": note("note-2", "Parts count", "Crates: 9."),
    };
    const proposal = buildOfflineProposal({ botId: "bot-1", base: start, localNotes: local, serverNotes: server });

    // The note both sides changed is a named conflict, not applied.
    expect(proposal.conflicts).toHaveLength(1);
    expect(proposal.conflicts[0]).toMatchObject({ key: "note-1", name: "Shift roster", resolved: null, conflict: true });
    expect(proposal.report.some((line) => line.includes("Shift roster") && line.includes("conflict"))).toBe(true);

    // One-sided changes apply cleanly, removals included.
    expect(proposal.notes.map((entry) => [entry.key, entry.removed])).toEqual([["note-2", false], ["note-3", true]]);
    expect(proposal.notes.find((entry) => entry.key === "note-2")?.resolved?.text).toBe("Crates: 9.");

    // Nothing is applied: the snapshots are untouched, and the proposal holds
    // no writes anywhere a caller could take without an acceptance step.
    expect(local["note-1"].text).toBe("Monday: dock, office. (offline edit)");
    expect(server["note-1"].text).toBe("Monday: dock only. (server edit)");
    expect(start["note-1"].text).toBe("Monday: dock, warehouse.");
  });

  it("returns the offline conversation whole as its own marked segment", () => {
    const proposal = buildOfflineProposal({
      botId: "bot-1",
      conversation: { botId: "bot-1", messages: [
        { sender: "person", text: "The server is down." },
        { sender: "bot", text: "Noted, we will pick this up when it answers." },
      ] },
      base: start,
      localNotes: start,
      serverNotes: start,
    });
    expect(proposal.conversation).toEqual({ marked: true, messages: [
      { sender: "person", text: "The server is down." },
      { sender: "bot", text: "Noted, we will pick this up when it answers." },
    ] });
    expect(proposal.conflicts).toEqual([]);
    expect(proposal.report.some((line) => line.includes("marked segment"))).toBe(true);
  });

  it("resolves a note both sides changed the same way, and a removal against an edit stays a conflict", () => {
    const base: OfflineNoteSnapshot = { "note-1": note("note-1", "Shift roster", "Monday: dock.") };
    const same = mergeOfflineNotes(base, { "note-1": note("note-1", "Shift roster", "Monday: dock and pier.") }, { "note-1": note("note-1", "Shift roster", "Monday: dock and pier.") });
    expect(same).toHaveLength(1);
    expect(same[0]).toMatchObject({ conflict: false, removed: false, resolved: { text: "Monday: dock and pier." } });

    const removal = mergeOfflineNotes(base, {}, { "note-1": note("note-1", "Shift roster", "Monday: dock and pier.") });
    expect(removal[0]).toMatchObject({ conflict: true, resolved: null });
  });
});