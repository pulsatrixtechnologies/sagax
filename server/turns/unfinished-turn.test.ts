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
  const refusedCall = (name: string): Row => ({ role: "bot", kind: "activity", tool: { name: `Refused ${name}: your rule "no cards".`, ok: false } } as Row);
  const limitRow = (name: string): Row => ({ role: "bot", kind: "activity", tool: {
    name, ok: false, limitResetsAt: Date.now() + 3_600_000,
  } } as Row);
  it("a routine turn whose last tool failed is continued once", () => {
    expect(decideUnfinishedTurn(failedCall, routine)).toBe("tool_failure");
    expect(decideUnfinishedTurn(failedCall, { ...routine, automated: false })).toBe("tool_failure");
    // a call a rule refused before it ran and a notice row are not tool
    // failures, and a not ok turn is never continued on its own rows: no note
    expect(decideUnfinishedTurn([refusedCall("show_widget")], routine)).toBeNull();
    expect(decideUnfinishedTurn([{ role: "bot", kind: "activity", tool: { name: "notice: engine moved", ok: true } } as Row], routine)).toBeNull();
  });

  // #5658: an automated turn's own announcement and its tools ending silent
  // are continued too: the run asked for finished work.
  it("an automated turn is continued on an announcement and on tools ending silent", () => {
    expect(decideUnfinishedTurn(rows, { ...routine, ok: true })).toBe("announced");
    expect(decideUnfinishedTurn([tool("read_file")], { ...routine, ok: true })).toBe("after_tools");
  });

  // A usage limit and a stop are not a tool's failure: the turn waits or the
  // person ended it; nothing continues it.
  it("a usage limit and a person's stop do not continue a turn", () => {
    expect(decideUnfinishedTurn(failedCall, { ...routine, stopped: true })).toBeNull();
    expect(decideUnfinishedTurn(failedCall, { ...person, stopped: true })).toBeNull();
    const notToolFailure = [
      // the limit is the last row of the turn
      decideUnfinishedTurn([...failedCall, limitRow("read_file")], routine),
      decideUnfinishedTurn([...failedCall, limitRow("error: This engine account has reached its usage limit. Wait for it to reset, or switch this bot to another engine.")], routine),
      decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: "read_file", ok: false, output: "usage limit reached" } } as Row], routine),
      // a person's not ok turn: a limit row after the failed tool ends it too
      decideUnfinishedTurn([...failedCall, limitRow("error: This engine account has reached its usage limit.")], { ...person, ok: false }),
      // a call that is still running says nothing about a failure
      decideUnfinishedTurn([tool("read_file"), { role: "bot", kind: "activity", tool: { name: "use_tool" } } as Row], routine),
    ];
    for (const kind of notToolFailure) expect(kind).toBeNull();
  });

  // #5658 review: a not ok automated turn ends on a refused call, a usage
  // limit row, a setup failure row or a "Refused ..." rule row. None of these
  // is a tool's failure, and the turn's rows are no longer read on a not ok
  // turn: the turn is not continued, not even as the rows' "after_tools".
  it("a refused call, a usage limit and a setup failure do not continue a not ok automated turn", () => {
    const refusedOnly = [tool("read_file"), refusedCall("send_message")];
    expect(decideUnfinishedTurn(refusedOnly, routine)).toBeNull();
    expect(decideUnfinishedTurn([refusedCall("send_message")], routine)).toBeNull();
    expect(decideUnfinishedTurn([...failedCall, limitRow("use_tool")], routine)).toBeNull();
    expect(decideUnfinishedTurn([{ role: "bot", kind: "activity", tool: { name: "error: Claude process exited before replying", ok: false, setup: true } } as Row], routine)).toBeNull();
    // the same shapes on a person's not ok turn read null as before
    expect(decideUnfinishedTurn(refusedOnly, { ...routine, automated: false })).toBeNull();
  });

  // #5658 review: tool_failure means the turn failed because a tool failed.
  // The caller's cause (turnFailureCause) says what stopped the turn: a
  // "network lost" error or a sign-in refusal after a failed tool ends the
  // turn for its own reason, and the rows' last failed tool no longer reads
  // the turn as a tool failure. With no cause on hand the rows decide.
  it("the turn's failure cause reads over the rows: a limit or a refusal after a failed tool is not a tool failure", () => {
    expect(decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: "error: network lost", ok: false } } as Row], { ...routine, failureCause: "network lost" })).toBeNull();
    expect(decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: "error: This account is not signed in.", ok: false } } as Row], { ...routine, failureCause: "This account is not signed in." })).toBeNull();
    expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause: "network lost" })).toBeNull();
    // no cause on hand: the rows decide, as before
    expect(decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: "error: network lost", ok: false } } as Row], routine)).toBeNull();
    expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause: "  " })).toBe("tool_failure");
    // the cause is read on a person's turn too
    expect(decideUnfinishedTurn(failedCall, { ...person, ok: false, failureCause: "network lost" })).toBeNull();
  });

  // #5658, second review: the caller's cause (turnFailureCause) is never
  // empty on a failed turn: it is the runtime's error, else the engine's stop
  // token. It is sorted, not refused: a plain stop token or the failed tool's
  // own error lets the rows decide.
  it("a plain stop token or the tool's own error continues the turn a failed tool stopped", () => {
    for (const failureCause of ["exit_before_result", "failed", "error"]) {
      expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause, stopReason: failureCause })).toBe("tool_failure");
      expect(decideUnfinishedTurn(failedCall, { ...person, ok: false, failureCause, stopReason: failureCause })).toBe("tool_failure");
    }
    // the tool's own error, even in a lost network's words, is the tool's
    const fetchFailed = { role: "bot", kind: "activity", tool: { name: "fetch_url", ok: false, output: "fetch failed: ECONNREFUSED" } } as Row;
    expect(decideUnfinishedTurn([tool("read_file"), fetchFailed], { ...routine, failureCause: "Tool fetch_url: fetch failed: ECONNREFUSED", stopReason: "error" })).toBe("tool_failure");
    // a short word of the tool's is not its error: the limit stopped the turn
    const shortWords = { role: "bot", kind: "activity", tool: { name: "use_tool", ok: false, output: "failed" } } as Row;
    expect(decideUnfinishedTurn([tool("read_file"), shortWords], { ...routine, failureCause: "Usage limit reached; the request failed", stopReason: "error" })).toBeNull();
    // the turn's own failed-turn row ("error: …", written for the runtime's
    // error or a silent end) reports the end; the call before it failed
    expect(decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: "error: claude process exited before replying", ok: false } } as Row],
      { ...routine, failureCause: "exit_before_result", stopReason: "exit_before_result" })).toBe("tool_failure");
  });

  it("a usage limit, a sign-in or plan-access refusal, a setup failure or a lost network is not a tool's failure", () => {
    const causes: Array<[string, string]> = [
      ["You've hit your weekly limit · resets Oct 12 at 2:30pm (America/New_York)", "error"],
      ["quota", "quota"],
      ["rate_limit", "rate_limit"],
      ["Not logged in · Please run /login", "error"],
      ["auth_required", "auth_required"],
      ["Your organization has disabled Claude subscription access for Claude Code · Use an Anthropic API key instead", "error"],
      ["setup_required", "setup_required"],
      ["update_required", "update_required"],
      ["read ECONNRESET", "error"],
      ["socket hang up", "error"],
      ["The network connection was lost.", "error"],
    ];
    for (const [failureCause, stopReason] of causes) {
      expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause, stopReason }), failureCause).toBeNull();
      expect(decideUnfinishedTurn(failedCall, { ...person, ok: false, failureCause, stopReason }), failureCause).toBeNull();
    }
    // the same words in the turn's own failed-turn row, with a plain token as the cause
    expect(decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: "error: Not logged in · Please run /login", ok: false } } as Row],
      { ...routine, failureCause: "exit_before_result", stopReason: "exit_before_result" })).toBeNull();
    // a call the turn's end closed did not fail on its own
    const cut = { role: "bot", kind: "activity", tool: { name: "use_tool", ok: false, output: "The engine exited before this call returned a result." } } as Row;
    expect(decideUnfinishedTurn([tool("read_file"), cut], { ...routine, failureCause: "exit_before_result", stopReason: "exit_before_result" })).toBeNull();
    expect(decideUnfinishedTurn([tool("read_file"), cut], routine)).toBeNull();
  });

  // #5658, second review: an automated turn that ended ok on a call refused
  // before it ran, a usage limit or a setup failure did not end on its tools:
  // it is not continued as "after_tools". A call it ran still is.
  it("an automated ok turn that ends on a refused call, a limit or a setup row is not continued", () => {
    const automatedOk: UnfinishedTurnContext = { ...person, automated: true };
    expect(decideUnfinishedTurn([tool("read_file"), refusedCall("send_message")], automatedOk)).toBeNull();
    expect(decideUnfinishedTurn([text("Checking the board."), tool("read_file"), limitRow("use_tool")], automatedOk)).toBeNull();
    expect(decideUnfinishedTurn([tool("read_file"), { role: "bot", kind: "activity", tool: { name: "error: Claude Code is not installed", ok: false, setup: true } } as Row], automatedOk)).toBeNull();
    expect(decideUnfinishedTurn([tool("read_file"), { role: "bot", kind: "activity", tool: { name: "use_tool", ok: false, output: "You've hit your weekly limit" } } as Row], automatedOk)).toBeNull();
    // a call it ran, ok or failed, still ends it silent
    expect(decideUnfinishedTurn([refusedCall("send_message"), tool("read_file")], automatedOk)).toBe("after_tools");
    expect(decideUnfinishedTurn([tool("read_file"), tool("use_tool", false)], automatedOk)).toBe("after_tools");
    // a person's turn reads as before
    expect(decideUnfinishedTurn([tool("read_file"), refusedCall("send_message")], person)).toBe("after_tools");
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
