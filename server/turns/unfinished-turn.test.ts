// 2026-11-02: a person's turn that ends on "I'll do X" with no tool call
// after it, or on tool calls with nothing said, is continued once.
import { describe, expect, it } from "vitest";

import { createUnfinishedTurnGuard, decideUnfinishedTurn, endsWithAnnouncement, unfinishedTurnKind, unfinishedTurnPrompt, type UnfinishedTurnContext } from "./unfinished-turn.ts";

type Row = Parameters<typeof unfinishedTurnKind>[0][number];
const text = (value: string): Row => ({ role: "bot", kind: "text", text: value });
const tool = (name: string, ok = true): Row => ({ role: "bot", kind: "activity", tool: { name, ok } } as Row);
const person: UnfinishedTurnContext = { ok: true, stopped: false, automated: false, voiceCall: false, relaunches: false, wasContinuation: false };

describe("unfinishedTurnKind", () => {
  it("the 2026-11-01 press: an announcement, tools, then nothing", () => {
    expect(unfinishedTurnKind([
      text("You pressed Open the routine board. I'll find the draft from earlier tonight and open that page."),
      tool("session_search"), tool("workspace_read"), tool("sagax_help"), tool("use_tool", false), tool("session_read"),
    ])).toBe("after_tools");
  });

  it("an announcement with no tool call after it", () => {
    expect(unfinishedTurnKind([text("Je vais regarder le brouillon et ouvrir la page.")])).toBe("announced");
    expect(unfinishedTurnKind([tool("session_search"), text("Got it. Let me check the run log.")])).toBe("announced");
  });

  it("never fires on a question to the person, an answer, a card, or after a closing message", () => {
    expect(unfinishedTurnKind([text("I'll open it. Do you want the draft or the published one?")])).toBeNull();
    expect(unfinishedTurnKind([text("Done: 18 of 30 routines are on. Let me know if you want changes.")])).toBeNull();
    expect(unfinishedTurnKind([text("I'll be here if you need anything.")])).toBeNull();
    expect(unfinishedTurnKind([text("Je vais rester disponible.")])).toBeNull();
    expect(unfinishedTurnKind([text("I'll check."), tool("session_search"), text("The draft is in Routines, under Fleet.")])).toBeNull();
    expect(unfinishedTurnKind([text("Which one should I open?"), tool("session_search")])).toBeNull();
    expect(unfinishedTurnKind([text("I'll show you the options."), tool("show_widget"), { role: "bot", kind: "widget", text: "pick" } as Row])).toBeNull();
    expect(unfinishedTurnKind([text("Here is the summary.")])).toBeNull();
    expect(unfinishedTurnKind([])).toBeNull();
  });

  it("continues a settled turn after failures, including failures separated by a success", () => {
    expect(unfinishedTurnKind([text("Let me run it."), tool("search_tool", false), tool("list_routines"), tool("read_file", false), tool("use_tool", false)])).toBe("after_tools");
  });
});

describe("decideUnfinishedTurn", () => {
  const rows = [text("I'll open the routine board.")];
  it("continues a person's finished turn, and nothing else", () => {
    expect(decideUnfinishedTurn(rows, person)).toBe("announced");
    for (const patch of [{ stopped: true }, { voiceCall: true }, { relaunches: true }, { wasContinuation: true }]) {
      expect(decideUnfinishedTurn(rows, { ...person, ...patch })).toBeNull();
    }
    // 2026-12-14 (#5658): a not ok turn with no failed tool and no
    // announcement of its own ends as before; an automated one is continued
    // on its announcement ("an automated turn is continued too", below).
    expect(decideUnfinishedTurn(rows, { ...person, ok: false })).toBeNull();
  });

  // #5658: a routine run whose last tool failed is continued once, like any
  // other turn a tool stopped.
  const failedCall = [tool("read_file"), tool("use_tool", false)];
  const routine: UnfinishedTurnContext = { ...person, ok: false, automated: true };
  it("a routine turn whose last tool failed is continued once", () => {
    expect(decideUnfinishedTurn(failedCall, routine)).toBe("tool_failure");
    expect(decideUnfinishedTurn(failedCall, { ...routine, automated: false })).toBe("tool_failure");
    // a call a rule refused before it ran and a notice row are not tool
    // failures: the turn is not continued as a tool failure (a row of tools
    // ending silent still reads as an unfinished turn, "after_tools")
    expect(decideUnfinishedTurn([{ role: "bot", kind: "activity", tool: { name: "Refused show_widget: your rule \"no cards\".", ok: false } } as Row], routine)).not.toBe("tool_failure");
    expect(decideUnfinishedTurn([{ role: "bot", kind: "activity", tool: { name: "notice: engine moved", ok: true } } as Row], routine)).not.toBe("tool_failure");
  });

  // #5658: an automated turn's own announcement and its tools ending silent
  // are continued too: the run asked for finished work.
  it("an automated turn is continued on an announcement and on tools ending silent", () => {
    expect(decideUnfinishedTurn(rows, { ...routine, ok: true })).toBe("announced");
    expect(decideUnfinishedTurn([tool("read_file")], { ...routine, ok: true })).toBe("after_tools");
  });

  // A usage limit and a stop are not a tool's failure: the turn waits or the
  // person ended it; no "tool_failure" note.
  it("a usage limit and a person's stop do not continue a turn", () => {
    expect(decideUnfinishedTurn(failedCall, { ...routine, stopped: true })).toBeNull();
    expect(decideUnfinishedTurn(failedCall, { ...person, stopped: true })).toBeNull();
    const limit = (name: string): Row => ({ role: "bot", kind: "activity", tool: {
      name, ok: false, limitResetsAt: Date.now() + 3_600_000,
    } } as Row);
    const notToolFailure = [
      // the limit is the last row of the turn
      decideUnfinishedTurn([...failedCall, limit("read_file")], routine),
      decideUnfinishedTurn([...failedCall, limit("error: This engine account has reached its usage limit. Wait for it to reset, or switch this bot to another engine.")], routine),
      decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: "read_file", ok: false, output: "usage limit reached" } } as Row], routine),
      // a failed tool of an ok turn: its own reading decides, as before
      decideUnfinishedTurn([...failedCall, limit("error: This engine account has reached its usage limit.")], { ...person, ok: false }),
      // a call that is still running says nothing about a failure
      decideUnfinishedTurn([tool("read_file"), { role: "bot", kind: "activity", tool: { name: "use_tool" } } as Row], routine),
    ];
    for (const kind of notToolFailure) expect(kind).not.toBe("tool_failure");
  });

  it("once per person's message: the continued turn is never continued again", () => {
    const guard = createUnfinishedTurnGuard();
    expect(guard.continued("t1", "u1")).toBe(false);
    guard.mark("t1", "u1");
    expect(guard.continued("t1", "u1")).toBe(true);
    expect(decideUnfinishedTurn(rows, { ...person, wasContinuation: guard.continued("t1", "u1") })).toBeNull();
    expect(decideUnfinishedTurn(failedCall, { ...routine, ok: false, wasContinuation: guard.continued("t1", "u1") })).toBeNull();
    // the person writes again: a new message may be continued once more
    expect(guard.continued("t1", "u2")).toBe(false);
  });

  it("the note asks to act now or say plainly it cannot, without announcing again", () => {
    expect(unfinishedTurnPrompt("announced")).toMatch(/verify any change.*exact tool name and schema.*Do not announce it again/s);
    expect(unfinishedTurnPrompt("after_tools")).toContain("without a word to the person");
    // #5658: a turn a tool failure stopped is told the tool failed, not that
    // it went silent
    expect(unfinishedTurnPrompt("tool_failure")).toContain("A tool failed");
    expect(unfinishedTurnPrompt("tool_failure")).toMatch(/verify any change.*exact tool name and schema.*Do not announce it again/s);
  });
});

describe("endsWithAnnouncement", () => {
  it("reads the last sentence only", () => {
    expect(endsWithAnnouncement("Here is the list.\n\n**I'll open the board now.**")).toBe(true);
    expect(endsWithAnnouncement("I'll open the board. Done, it is open.")).toBe(false);
    expect(endsWithAnnouncement("Laisse-moi vérifier.")).toBe(true);
  });
});
