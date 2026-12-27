// 2026-11-02: a person's turn that ends on "I'll do X" with no tool call
// after it, or on tool calls with nothing said, is continued once.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { settledChipLabel } from "../waits/waiting-chip.ts";
import { settledWaitingChip } from "../waits/waiting-on-person.ts";
import { ASK_BOT_UNREACHED_PREFIX, CONNECTOR_CALL_EXPIRED, DENIED_BY_THE_USER, myChromeNotApproved, PEER_REFUSAL, peerRefusalError, sandboxRefusal, type PeerRefusalOutcome } from "../../shared/refused-call-notes.ts";
import { gateDeclinedText } from "../approvals/mcp-gate-approval.ts";
import { createUnfinishedTurnGuard, decideUnfinishedTurn, endsWithAnnouncement, endsWithGiveUp, unfinishedTurnKind, unfinishedTurnPrompt, type UnfinishedTurnContext } from "./unfinished-turn.ts";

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

  // #8629: a textual give-up no longer ends the turn. The judge is code on
  // the turn's rows, run on every settled turn, not a prompt.
  it("a textual give-up in the last sentence reads as give_up", () => {
    expect(unfinishedTurnKind([text("I can't open that page from here.")])).toBe("give_up");
    expect(unfinishedTurnKind([text("Sorry, I'm unable to finish this right now.")])).toBe("give_up");
    expect(unfinishedTurnKind([text("The log format is too odd. I give up.")])).toBe("give_up");
    expect(unfinishedTurnKind([tool("read_file"), text("Je n'arrive pas à ouvrir la page.")])).toBe("give_up");
    expect(unfinishedTurnKind([text("Malheureusement, je ne peux pas faire ça.")])).toBe("give_up");
    // a question to the person is not a give-up
    expect(unfinishedTurnKind([text("I can't reach it. Should I try another way?")])).toBeNull();
    // an answer that is not the last sentence, and a plain answer
    expect(unfinishedTurnKind([text("I'll check. Done, the page is open.")])).toBeNull();
    expect(unfinishedTurnKind([text("The board is open; you can find it in the sidebar.")])).toBeNull();
  });

  it("reads a give-up with a typographic apostrophe, an accented apology or \"I am\"", () => {
    for (const said of ["I can’t open that page from here.", "I am unable to finish this.", "Désolé, je ne peux pas faire ça.", "Je suis désolée, je n’y arrive pas."]) {
      expect(unfinishedTurnKind([text(said)]), said).toBe("give_up");
    }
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
  it("a computer call the control client did not perform is never a tool failure", () => {
    // a hold, a handback or a waited-out window (server/control-client.ts):
    // the call never ran, so a turn that ended around it is not continued
    const handedBack = { role: "bot", kind: "activity", tool: { name: "computer_screenshot", ok: false,
      output: "The person has handed this computer back. This call was NOT performed — the screen may have changed while they had it. Take a fresh screenshot, then continue the task." } } as Row;
    expect(decideUnfinishedTurn([tool("read_file"), handedBack], { ...routine, failureCause: "tool_error", stopReason: "tool_error" })).toBeNull();
    expect(decideUnfinishedTurn([handedBack], { ...routine, automated: false, failureCause: "tool_error", stopReason: "tool_error" })).toBeNull();
  });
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

  // #5658, third review: the person denied the send card (the connector
  // matrix's chat rows, connector-matrix.e2e.test.ts): the chat engine ends
  // the turn not ok ("tool_error") on the refused call, whose output is the
  // note Sagax gave it ("The call to Fixture Mail (send_message) was
  // declined, so it was not run."). A refusal never ran: it is never
  // continued as a tool failure, which raised the same card again.
  it("a call the person denied, dismissed or left to expire is a refusal, never a tool failure", () => {
    const refused = (output: string): Row => ({ role: "bot", kind: "activity", tool: { name: "call_tool", ok: false, output } } as Row);
    const automatedOk: UnfinishedTurnContext = { ...person, automated: true };
    for (const output of [
      "The call to Fixture Mail (send_message) was declined, so it was not run.",
      "Permission denied or expired; the tool was not executed.",
      "Denied by the user.", "Denied by the user, on a call.", "Denied from Sagax",
      "Nobody answered this approval before the turn ended, so it was declined.",
      "Nobody answered this approval in time, so it was declined.",
      "Refused: the approval was declined",
    ]) {
      const rows = [tool("read_file"), refused(output)];
      expect(decideUnfinishedTurn(rows, { ...person, ok: false, failureCause: "tool_error", stopReason: "tool_error" }), output).toBeNull();
      expect(decideUnfinishedTurn(rows, { ...routine, failureCause: "tool_error", stopReason: "tool_error" }), output).toBeNull();
      expect(decideUnfinishedTurn(rows, automatedOk), output).toBeNull();
      // the turn's own failed-turn row after the refused call reports the end
      expect(decideUnfinishedTurn([...rows, { role: "bot", kind: "activity", tool: { name: "error: tool_error", ok: false } } as Row], { ...routine, failureCause: "tool_error", stopReason: "tool_error" }), output).toBeNull();
    }
    // a teammate's card settled without a yes: the "request was denied" row
    // (waits/waiting-on-person.ts) and every other line that says the asked-about step did not run
    const settled = (["approval", "answer"] as const).flatMap((kind) => (["allow", "deny", "answer"] as const).flatMap((behavior) =>
      (["user", "auto", "timeout", "system", "unavailable", "peer"] as const).map((source) => settledWaitingChip("Mira", kind, behavior, source))));
    const withoutYes = settled.filter((chip) => !chip.ok);
    expect(withoutYes.map((chip) => chip.name)).toContain("@Mira's request was denied");
    for (const chip of withoutYes) {
      const rows = [tool("read_file"), { role: "bot", kind: "activity", tool: chip } as Row];
      expect(decideUnfinishedTurn(rows, { ...routine, failureCause: "exit_before_result", stopReason: "exit_before_result" }), chip.name).toBeNull();
      expect(decideUnfinishedTurn(rows, { ...person, ok: false }), chip.name).toBeNull();
      expect(decideUnfinishedTurn(rows, automatedOk), chip.name).toBeNull();
    }
    // the live chip's declined and expired lines (waits/waiting-chip.ts) end an automated turn the same way
    for (const label of [settledChipLabel("Mira", "approval", { behavior: "deny", source: "user" }), settledChipLabel("Mira", "approval", { behavior: "deny", source: "auto" }), settledChipLabel("Mira", "approval", { source: "timeout" })]) {
      expect(decideUnfinishedTurn([tool("read_file"), { role: "bot", kind: "activity", tool: { name: label, ok: true } } as Row], automatedOk), label).toBeNull();
    }
    // a teammate that got the person's yes, and a call that ran and failed
    // in a tool's own "permission denied", still read as before
    expect(decideUnfinishedTurn([tool("read_file"), { role: "bot", kind: "activity", tool: { name: settledChipLabel("Mira", "approval", { behavior: "allow", source: "user" }), ok: true } } as Row], automatedOk)).toBe("after_tools");
    expect(decideUnfinishedTurn([tool("read_file"), refused("EACCES: permission denied, open '/srv/report.csv'")], { ...routine, failureCause: "tool_error", stopReason: "tool_error" })).toBe("tool_failure");
    // a call that ran and failed after the refused one is the tool's failure
    expect(decideUnfinishedTurn([refused("Denied by the user."), tool("use_tool", false)], { ...routine, failureCause: "tool_error", stopReason: "tool_error" })).toBe("tool_failure");
  });

  // #5658, fourth review: a teammate-contact card the person refused, or that
  // expired or was cancelled, and the sandbox bridge's "Refused: " before the
  // person's own deny message. Each sentence comes from the constant its
  // producer writes it with (shared/refused-call-notes.ts), as plain text and
  // as the route's JSON body, and never continues the turn.
  const peerApproval = (outcome: PeerRefusalOutcome) => ({ botId: "bot-mira", error: PEER_REFUSAL[outcome], approvalOutcome: outcome, approvalSource: outcome === "deny" ? "user" : "system" });
  it.each([
    // ask_bot and delegate_bot (routes/internal-bot-chat-handlers.ts, index-leaves/delegateOnRuntime.ts): 403 and its error
    ...(["deny", "expired", "cancelled"] as const).map((outcome) => [peerRefusalError([outcome]), { error: peerRefusalError([outcome]), approvals: [peerApproval(outcome)] }] as const),
    // two teammates on one call, one refused and one expired: the outcomes joined
    [peerRefusalError(["deny", "expired"]), { error: peerRefusalError(["deny", "expired"]), approvals: [peerApproval("deny"), peerApproval("expired")] }] as const,
    // message_person and post_to_room (routes/internal-message-person.ts, internal-rooms-post.ts): 200 and the bare outcome
    ...(["deny", "expired", "cancelled"] as const).map((outcome) => [PEER_REFUSAL[outcome], { error: PEER_REFUSAL[outcome], approvalOutcome: outcome, approvalSource: outcome === "deny" ? "user" : "system" }] as const),
    // the sandbox bridge (perspicax/sandbox-bridge.ts): the person's deny message after "Refused: "
    [sandboxRefusal(DENIED_BY_THE_USER), { jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: sandboxRefusal(DENIED_BY_THE_USER) }], isError: true } }] as const,
  ])("a refused call that answers %j never ran and is never continued", (sentence, body) => {
    const automatedOk: UnfinishedTurnContext = { ...person, automated: true };
    for (const output of [sentence, JSON.stringify(body)]) {
      const rows = [tool("read_file"), { role: "bot", kind: "activity", tool: { name: "ask_bot", ok: false, output } } as Row];
      expect(decideUnfinishedTurn(rows, { ...person, ok: false, failureCause: "tool_error", stopReason: "tool_error" }), output).toBeNull();
      expect(decideUnfinishedTurn(rows, { ...routine, failureCause: "tool_error", stopReason: "tool_error" }), output).toBeNull();
      expect(decideUnfinishedTurn(rows, automatedOk), output).toBeNull();
    }
  });

  // #5658, sixth review: the call a person's card held and the person did not
  // answer yes is read from the turn's rows, the settled card beside the call
  // (cardRefusedCalls), whatever words the engine got. A typed deny message
  // has no fixed words: only its card says it was a no.
  const card = (tool: string, settled: { answered?: string; expired?: boolean; dismissed?: boolean }, mcpTool?: string): Row =>
    ({ role: "bot", kind: "options", card: { title: "Approval needed", subtitle: "Update the deal", options: [], requestId: "req-1", requestType: "permission", tool, ...(mcpTool ? { mcpTool } : {}), ...settled } } as Row);
  const heldCall = (name: string, output: string): Row => ({ role: "bot", kind: "activity", tool: { name, ok: false, output } } as Row);
  const notOk = { ...person, ok: false, failureCause: "tool_error", stopReason: "tool_error" };
  it("a typed deny message: the call whose card the person did not answer yes is read from the card, not from its words", () => {
    const typed = "Refused: not now please";
    const automatedOk: UnfinishedTurnContext = { ...person, automated: true };
    for (const settled of [{ answered: "deny" }, { expired: true }, { answered: "deny", dismissed: true }]) {
      // the card after the call (a chat engine, the MCP gate) or before it (Claude's ask)
      for (const rows of [
        [tool("read_file"), heldCall("mcp__crm__update_deal", typed), card("mcp__crm__update_deal", settled)],
        [tool("read_file"), card("other", settled, "crm__update_deal"), heldCall("crm__update_deal", typed)],
      ]) {
        expect(decideUnfinishedTurn(rows, notOk), JSON.stringify(settled)).toBeNull();
        expect(decideUnfinishedTurn(rows, { ...routine, failureCause: "tool_error", stopReason: "tool_error" })).toBeNull();
        expect(decideUnfinishedTurn(rows, automatedOk)).toBeNull();
      }
    }
  });

  it("a held connector call's card marks the call_connector row whose arguments name its tool", () => {
    const connectorCall: Row = { role: "bot", kind: "activity", tool: { name: "mcp__agents__call_connector", ok: false, output: "not now please",
      input: JSON.stringify({ connector: "Fixture Mail", tool: "send_message", arguments: { to: "a@example.com" } }) } } as Row;
    expect(decideUnfinishedTurn([tool("read_file"), connectorCall, card("other", { answered: "deny" }, "fixture_mail__send_message")], notOk)).toBeNull();
    expect(decideUnfinishedTurn([tool("read_file"), connectorCall, card("other", { answered: "deny" }, "fixture_mail__list_messages")], notOk)).toBe("tool_failure");
  });

  it("My Chrome's card marks the browser call it held", () => {
    expect(decideUnfinishedTurn([tool("read_file"), heldCall("mcp__browser__browser_click", "not now please"), card("my_chrome:browser_click", { answered: "deny" })], notOk)).toBeNull();
  });

  it("the same words with no card, with the card allowed, or with a card for another tool: the call ran and failed", () => {
    const typed = "Refused: not now please";
    expect(decideUnfinishedTurn([tool("read_file"), heldCall("mcp__crm__update_deal", typed)], notOk)).toBe("tool_failure");
    expect(decideUnfinishedTurn([tool("read_file"), heldCall("mcp__crm__update_deal", typed), card("mcp__crm__update_deal", { answered: "allow" })], notOk)).toBe("tool_failure");
    // a card for another tool does not mark this call
    expect(decideUnfinishedTurn([tool("read_file"), card("mcp__mail__send", { answered: "deny" }), heldCall("mcp__crm__update_deal", typed)], notOk)).toBe("tool_failure");
    // the same tool run again after the refusal, and failing: that call is the engine's
    expect(decideUnfinishedTurn([heldCall("mcp__crm__update_deal", typed), card("mcp__crm__update_deal", { answered: "deny" }), tool("read_file"), tool("read_file"),
      heldCall("mcp__crm__update_deal", "HTTP 422: the deal stage is closed")], notOk)).toBe("tool_failure");
    // an ok turn's tools ending silent after an allowed card are still continued
    expect(decideUnfinishedTurn([text("Done."), tool("read_file"), card("mcp__crm__update_deal", { answered: "allow" }), { role: "bot", kind: "activity", tool: { name: "mcp__crm__update_deal", ok: true } } as Row], person)).toBe("after_tools");
  });

  // #5658, seventh review: two calls of one tool written before their cards
  // (a batch shown before the asks): each card holds its own call, first
  // with first, so the person's no on the first never marks the second.
  it("two calls of one tool before their cards: the k-th card holds the k-th call", () => {
    const routineNotOk = { ...routine, failureCause: "tool_error", stopReason: "tool_error" };
    const automatedOk: UnfinishedTurnContext = { ...person, automated: true };
    const refusedFirst = heldCall("mcp__crm__update_deal", "not now please");
    const ranAndFailed = heldCall("mcp__crm__update_deal", "HTTP 422: the deal stage is closed");
    for (const rows of [
      [refusedFirst, ranAndFailed, card("mcp__crm__update_deal", { answered: "deny" }), card("mcp__crm__update_deal", { answered: "allow" })],
      // row, card, row, card (the chat engine's order)
      [refusedFirst, card("mcp__crm__update_deal", { answered: "deny" }), ranAndFailed, card("mcp__crm__update_deal", { answered: "allow" })],
      // card, row, card, row (Claude's ask before its row)
      [card("other", { answered: "deny" }, "crm__update_deal"), refusedFirst, card("other", { answered: "allow" }, "crm__update_deal"), ranAndFailed],
    ]) {
      expect(decideUnfinishedTurn(rows, notOk)).toBe("tool_failure");
      expect(decideUnfinishedTurn(rows, routineNotOk)).toBe("tool_failure");
      expect(decideUnfinishedTurn(rows, automatedOk)).toBe("after_tools");
    }
    // the second card refused: the last call is the refused one
    const allowedThenRefused = [ranAndFailed, refusedFirst, card("mcp__crm__update_deal", { answered: "allow" }), card("mcp__crm__update_deal", { answered: "deny" })];
    expect(decideUnfinishedTurn(allowedThenRefused, notOk)).toBeNull();
    expect(decideUnfinishedTurn(allowedThenRefused, routineNotOk)).toBeNull();
    expect(decideUnfinishedTurn(allowedThenRefused, automatedOk)).toBeNull();
    // a call of the same tool that ran without a card before the refused one
    expect(decideUnfinishedTurn([{ role: "bot", kind: "activity", tool: { name: "Bash", ok: true } } as Row, heldCall("Bash", "not now please"), card("Bash", { answered: "deny" })], notOk)).toBeNull();
  });

  // #5658, seventh review: the sandbox bridge's sentence after the script's
  // other output, on its own line (perspicax/sandbox-bridge.ts, run by the
  // script runner).
  it("the bridge's \"Refused: \" sentence on its own line after the script's other output", () => {
    for (const sentence of [sandboxRefusal(undefined), sandboxRefusal(DENIED_BY_THE_USER)]) {
      const rows = [tool("read_file"), heldCall("run_command", `Loading the deal...\n${sentence}\n`)];
      expect(decideUnfinishedTurn(rows, notOk), sentence).toBeNull();
      expect(decideUnfinishedTurn(rows, { ...routine, failureCause: "tool_error", stopReason: "tool_error" }), sentence).toBeNull();
      expect(decideUnfinishedTurn(rows, { ...person, automated: true }), sentence).toBeNull();
    }
    // the words inside another line, or a typed deny with no card, stay the script's failure
    expect(decideUnfinishedTurn([tool("read_file"), heldCall("run_command", `error: ${sandboxRefusal(undefined)}`)], notOk)).toBe("tool_failure");
    expect(decideUnfinishedTurn([tool("read_file"), heldCall("run_command", "Loading the deal...\nRefused: not now please")], notOk)).toBe("tool_failure");
  });

  // The guard's written comment that pairInOrder is the documented fallback
  // for the producers that cannot carry an id (the MCP gate, Claude's
  // elicitation, held connector calls, the sandbox bridge; unfinished-turn.ts
  // names them) is read from the source, so the comment cannot go stale in
  // silence: it must name each of them and say the pairing stays by position
  // for them.
  const source = readFileSync(new URL("./unfinished-turn.ts", import.meta.url), "utf8");
  const fallbackNote = (name: string): string => {
    const match = source.match(/\/\*\*[\s\S]*?\*\/\nfunction pairInOrder/);
    expect(match?.[0], name).toMatch(new RegExp(`\\b${name}\\b`));
    return match?.[0] ?? "";
  };

  // D-20261215-013: every card carries the identifier of its question. A
  // permission card holds one call row and names it (heldItemId, the row's
  // tool.itemId): the card is paired with that row exactly, whatever the
  // order; a row a card claims by id, matched or not, never re-enters the
  // fallback's pool; a card whose id matches no row of the turn (a teammate's
  // copy, another turn's card) pairs with nothing and never falls back to
  // position. Cards with no id (older stored cards, producers that cannot
  // carry one) keep pairInOrder on the rows that remain.
  const idCard = (tool: string, settled: { answered?: string; expired?: boolean; dismissed?: boolean }, itemId: string, mcpTool?: string): Row =>
    ({ role: "bot", kind: "options", card: { title: "Approval needed", subtitle: "Update the deal", options: [], requestId: `req-${itemId}`, requestType: "permission", tool, ...(mcpTool ? { mcpTool } : {}), heldItemId: itemId, ...settled } } as Row);
  const idCall = (name: string, ok: boolean, itemId: string, output?: string): Row =>
    ({ role: "bot", kind: "activity", tool: { name, ok, itemId, ...(output ? { output } : {}) } } as Row);
  it("heldItemId pairs the card with exactly its call, whatever the order", () => {
    const read = tool("read_file");
    const failed = idCall("mcp__crm__update_deal", false, "L2", "HTTP 422: the deal stage is closed");
    // the card names L2, the failed one: its no reads on that call, so the
    // turn is never continued whatever the order of the rows
    expect(decideUnfinishedTurn([read, idCard("mcp__crm__update_deal", { answered: "deny" }, "L2"), failed], notOk)).toBeNull();
    expect(decideUnfinishedTurn([read, failed, idCard("mcp__crm__update_deal", { answered: "deny" }, "L2")], notOk)).toBeNull();
    // a card allowed on the call leaves the call the engine's: a real failure
    expect(decideUnfinishedTurn([read, idCard("mcp__crm__update_deal", { answered: "allow" }, "L2"), failed], notOk)).toBe("tool_failure");
  });

  it("a batch written before its cards: the no is read on the card's own id", () => {
    const rows = [idCall("mcp__crm__update_deal", true, "L1"), idCall("mcp__crm__update_deal", false, "L2", "HTTP 422: the deal stage is closed"),
      idCard("mcp__crm__update_deal", { answered: "deny" }, "L2"), idCard("mcp__crm__update_deal", { answered: "allow" }, "L1")];
    // the "no" is on L2, the failed call: the turn is never continued
    expect(decideUnfinishedTurn(rows, notOk)).toBeNull();
    // the control: with no ids the fallback pairs in order, so the "no" lands
    // on L1 (the ok call): the failed L2 row reads as the engine's
    const withoutIds = rows.map((row) => row.card ? { ...row, card: { ...row.card, heldItemId: undefined } } as Row : row);
    expect(decideUnfinishedTurn(withoutIds, notOk)).toBe("tool_failure");
  });

  it("a row an id card holds leaves the pool: an id-less card never takes it", () => {
    // the bridge's allowed card holds no row (its id matches none); the
    // refused card holds L2 by id, so the turn is never continued
    const rows = [idCall("run_command", true, "L1"), idCard("my_chrome:browser_click", { answered: "allow" }, "bridge-card", "browser_click"),
      idCall("run_command", false, "L2", "HTTP 422: the command failed"), idCard("run_command", { answered: "deny" }, "L2")];
    expect(decideUnfinishedTurn(rows, notOk)).toBeNull();
  });

  it("a card whose heldItemId matches no row pairs with nothing and never falls back to position", () => {
    // a card carrying an id that matches no row of the turn pairs with nothing
    // and never falls back to position: a teammate's copy, another turn's
    // card. Its name is not the failed call's, so the fallback's pairing
    // would not take it either; the real failure stands and the turn is
    // continued.
    const read = tool("read_file");
    const failed = idCall("mcp__crm__update_deal", false, "L2", "HTTP 422: the deal stage is closed");
    expect(decideUnfinishedTurn([read, idCard("other", { answered: "deny" }, "other-turn-row", "browser_click"), failed], notOk)).toBe("tool_failure");
    // the control: the same shape with no id names a tool of the turn (the
    // failed call's), pairs with it by position and its no marks it
    expect(decideUnfinishedTurn([read, card("mcp__crm__update_deal", { answered: "deny" }), failed], notOk)).toBeNull();
  });

  // #8010 review (D-20261215-013): a card that carries an id never goes
  // through the position pairing, so it never takes a row that another card,
  // or no card, holds: the fallback's groups take only the cards without an
  // id. A denied card marks only the call its own id (or no id) holds.
  const routineNotOk: UnfinishedTurnContext = { ...routine, failureCause: "tool_error", stopReason: "tool_error" };
  const automatedOk: UnfinishedTurnContext = { ...person, automated: true };
  const deal = "mcp__crm__update_deal";
  const typed = heldCall(deal, "Refused: not now please");
  it("an allowed id card whose id matches no row never takes the denied card's row by position", () => {
    // (a) an id-less denied card and an allowed id card whose id matches no
    // row, on one tool: the id card never takes the denied card's row, so the
    // id-less card's no marks the typed-deny row and the turn is never
    // continued
    const a = [tool("read_file"), card(deal, { answered: "deny" }), idCard(deal, { answered: "allow" }, "another-turn-row"), typed];
    expect(decideUnfinishedTurn(a, notOk), "a").toBeNull();
    expect(decideUnfinishedTurn(a, routineNotOk), "a").toBeNull();
    expect(decideUnfinishedTurn(a, automatedOk), "a").toBeNull();
  });

  it("an allowed id card holding a call by id never takes a second row by position", () => {
    // (b) an allowed id card holding R2 by id, an id-less denied card and a
    // typed-deny row of the same tool: the id card never takes the second row
    const b = [idCall(deal, true, "R2"), card(deal, { answered: "deny" }), idCard(deal, { answered: "allow" }, "R2"), typed];
    expect(decideUnfinishedTurn(b, notOk), "b").toBeNull();
    expect(decideUnfinishedTurn(b, routineNotOk), "b").toBeNull();
    expect(decideUnfinishedTurn(b, automatedOk), "b").toBeNull();
  });

  it("a denied id card marks only its own row: a cardless failed call of the same tool is the engine's", () => {
    // (c) a typed-deny row t1 whose denied card holds it by id, and a call of
    // the same tool that ran without a card and failed (t2): the card's no
    // stays on t1, and t2's failure is the engine's, whatever the order of
    // the card and t1
    const t1 = idCall("Bash", false, "t1", "Refused: not now please");
    const deniedT1 = idCard("Bash", { answered: "deny" }, "t1");
    const t2 = { role: "bot", kind: "activity", tool: { name: "Bash", ok: false, output: "Bash failed: exit code 1" } } as Row;
    for (const rows of [[t1, deniedT1, t2], [deniedT1, t1, t2]]) {
      expect(decideUnfinishedTurn(rows, notOk), "c").toBe("tool_failure");
      expect(decideUnfinishedTurn(rows, routineNotOk), "c").toBe("tool_failure");
      expect(decideUnfinishedTurn(rows, automatedOk), "c").toBe("after_tools");
    }
  });

  it("a denied card whose id matches no row marks nothing beside a real failure", () => {
    // (d) a denied card whose id matches no row, with the same tool as a real
    // failure: the card marks nothing and the failure is the engine's
    const d = [idCard("Bash", { answered: "deny" }, "another-turn-row"), tool("read_file"), { role: "bot", kind: "activity", tool: { name: "Bash", ok: false, output: "Bash failed: exit code 1" } } as Row];
    expect(decideUnfinishedTurn(d, notOk), "d").toBe("tool_failure");
    expect(decideUnfinishedTurn(d, routineNotOk), "d").toBe("tool_failure");
    expect(decideUnfinishedTurn(d, automatedOk), "d").toBe("after_tools");
  });

  // D-20261215-013: pairing by position is the documented fallback, kept only
  // for the producers that cannot carry the id (the MCP gate, Claude's
  // elicitation, held connector calls, the sandbox bridge: their event leaves
  // the server, far from the engine's call row). The guard's comment names
  // them; the fallback still pairs each of their cards in order.
  it("the guard documents pairing by position as the fallback for the producers without an id", () => {
    for (const name of ["MCP gate", "elicitation", "held connector", "bridge"]) expect(fallbackNote(name), name);
    expect(fallbackNote("fallback")).toMatch(/position/i);
    // the fallback still pairs a producer's card with the call row it holds
    for (const name of ["agents__ask_bot", "my_chrome:browser_click", "call_connector", "run_command"]) {
      expect(decideUnfinishedTurn([tool("read_file"), heldCall(name, "The call was declined, so it was not run."), card(name, { answered: "deny" })], notOk), name).toBeNull();
    }
  });

  // #5658, sixth review: producers whose card is not among the turn's rows, or
  // carries no link, read by their words, each written from the producer's own
  // constant or function.
  it.each([
    // ask_bot (drivers/agents-tools/core.ts): the route's bare outcome wrapped, with the receipt line after it
    ...(["deny", "expired", "cancelled"] as const).map((outcome) => [`ask_bot ${outcome}`, "agents__ask_bot",
      `${ASK_BOT_UNREACHED_PREFIX}${PEER_REFUSAL[outcome]}\n\nNova: not delivered (peer review ${PEER_REFUSAL[outcome]}: the message was not sent).`] as const),
    ["ask_bot deny, no receipt", "agents__ask_bot", `${ASK_BOT_UNREACHED_PREFIX}${PEER_REFUSAL.deny}`] as const,
    // a held connector call's card left to expire (server/index.ts, passed unchanged by call_connector)
    ["connector card expired", "call_connector", CONNECTOR_CALL_EXPIRED] as const,
    // the MCP gate's card denied with no message, or expired on the gate's own timer (mcp-gate.ts)
    ["MCP gate", "agents__ask_bot", gateDeclinedText("agents", "ask_bot")] as const,
    // My Chrome's action the person did not approve (browser/my-chrome/pilot.ts)
    ...["a payment or purchase", "a send or submit", "a delete"].map((kind) => [`My Chrome ${kind}`, "my_chrome", myChromeNotApproved(kind)] as const),
  ])("%s: the call never ran and is never continued", (_path, name, output) => {
    const rows = [tool("read_file"), heldCall(name, output)];
    expect(decideUnfinishedTurn(rows, notOk), output).toBeNull();
    expect(decideUnfinishedTurn(rows, { ...routine, failureCause: "tool_error", stopReason: "tool_error" }), output).toBeNull();
    expect(decideUnfinishedTurn(rows, { ...person, automated: true }), output).toBeNull();
  });

  // #5658, third review: a lost network in the words the engines really write
  it("a lost network in the provider SDK's, the resolver's or Codex's words is not a tool's failure", () => {
    for (const failureCause of [
      "API Error: Connection error.",
      "API Error: Request timed out.",
      "getaddrinfo ENOTFOUND api.example.test",
      "connect EHOSTUNREACH 192.0.2.10:443",
      "connect ENETUNREACH 192.0.2.10:443 - Local (0.0.0.0:0)",
      "stream disconnected before completion: error sending request for url (https://api.example.test/v1/responses)",
    ]) {
      expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause, stopReason: "error" }), failureCause).toBeNull();
      expect(decideUnfinishedTurn(failedCall, { ...person, ok: false, failureCause, stopReason: "error" }), failureCause).toBeNull();
      // in the turn's own failed-turn row, with a plain token as the cause
      expect(decideUnfinishedTurn([...failedCall, { role: "bot", kind: "activity", tool: { name: `error: ${failureCause}`, ok: false } } as Row],
        { ...routine, failureCause: "exit_before_result", stopReason: "exit_before_result" }), failureCause).toBeNull();
    }
    // the tool's own words stay the tool's error
    const unresolved = { role: "bot", kind: "activity", tool: { name: "fetch_url", ok: false, output: "getaddrinfo ENOTFOUND intranet.example.test" } } as Row;
    expect(decideUnfinishedTurn([tool("read_file"), unresolved], { ...routine, failureCause: "Tool fetch_url: getaddrinfo ENOTFOUND intranet.example.test", stopReason: "error" })).toBe("tool_failure");
  });

  // #5658, third review: a provider overloaded or failing on its side
  // stopped the turn, not the tool before it. A cause none of the sorted
  // words name still lets the rows decide.
  it("a provider overload or a provider server error is not a tool's failure; an unnamed cause lets the rows decide", () => {
    for (const failureCause of [
      "API Error: 529 {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}",
      "Overloaded",
      "API Error: 500 {\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"Internal server error\"}}",
      "HTTP 500 Internal Server Error",
      "503 Service Unavailable",
      "502 Bad Gateway",
    ]) {
      expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause, stopReason: "error" }), failureCause).toBeNull();
      expect(decideUnfinishedTurn(failedCall, { ...person, ok: false, failureCause, stopReason: "error" }), failureCause).toBeNull();
    }
    // the tool's own server error stays the tool's
    const ticketApi = { role: "bot", kind: "activity", tool: { name: "update_ticket", ok: false, output: "HTTP 500 Internal Server Error from the ticket API" } } as Row;
    expect(decideUnfinishedTurn([tool("read_file"), ticketApi], { ...routine, failureCause: "HTTP 500 Internal Server Error from the ticket API", stopReason: "error" })).toBe("tool_failure");
    // a cause none of the sorted words name: the rows decide
    expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause: "The model returned an invalid tool call", stopReason: "error" })).toBe("tool_failure");
    expect(decideUnfinishedTurn(failedCall, { ...routine, failureCause: "tool_error", stopReason: "tool_error" })).toBe("tool_failure");
  });

  // #8629: a turn that ends on a textual give-up is continued once, for the
  // person and for an automated run, under the same bounds as an
  // announcement.
  it("a person's turn that ends on a give-up is continued once", () => {
    const givenUp = [tool("read_file"), text("I can't do that.")];
    expect(decideUnfinishedTurn(givenUp, person)).toBe("give_up");
    expect(decideUnfinishedTurn(givenUp, { ...person, automated: true })).toBe("give_up");
    for (const patch of [{ stopped: true }, { voiceCall: true }, { relaunches: true }, { wasContinuation: true }]) {
      expect(decideUnfinishedTurn(givenUp, { ...person, ...patch }), JSON.stringify(patch)).toBeNull();
    }
  });

  it("a give-up after a call the person refused, or one that never ran, is left alone", () => {
    const denied = { role: "bot", kind: "options", card: { requestType: "permission", requestId: "r1", tool: "Bash", answered: "deny" } } as Row;
    const said = text("I can't run that because you denied it.");
    const turns: Row[][] = [
      [tool("Bash", false), denied, said],
      [tool("Bash", false), denied, tool("read_file"), said],
      [{ role: "bot", kind: "activity", tool: { name: "agents__ask_bot", ok: false, output: DENIED_BY_THE_USER } } as Row, tool("read_file"), said],
      [tool("read_file"), tool("refused: Bash", false), said],
    ];
    for (const turn of turns) {
      expect(decideUnfinishedTurn(turn, person), JSON.stringify(turn)).toBeNull();
      expect(decideUnfinishedTurn(turn, { ...person, automated: true }), JSON.stringify(turn)).toBeNull();
    }
    // a call that ran and failed is still the engine's to work around
    expect(decideUnfinishedTurn([tool("read_file", false), text("I can't read it.")], person)).toBe("give_up");
  });

  it("a call a rule allowed ran: its failure is still continued, a rule's refusal is not", () => {
    const ruled = (outcome: "approved" | "denied") => ({ role: "bot", kind: "activity", tool: { name: "read_file", ok: false, ruleNotice: { id: "r1", when: "reading a file", behavior: outcome === "denied" ? "deny" : "allow", botId: null, outcome } } } as Row);
    const said = text("I can't read it.");
    expect(decideUnfinishedTurn([ruled("approved"), said], person)).toBe("give_up");
    expect(decideUnfinishedTurn([ruled("approved")], { ...person, automated: true })).toBe("after_tools");
    expect(decideUnfinishedTurn([ruled("approved")], { ...person, ok: false })).toBe("tool_failure");
    expect(decideUnfinishedTurn([ruled("denied"), said], person)).toBeNull();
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
    // #8629: a give-up is told it gave up, and told to try another way
    expect(unfinishedTurnPrompt("give_up")).toContain("gave up");
    expect(unfinishedTurnPrompt("give_up")).toMatch(/verify any change.*exact tool name and schema.*Do not give up again/s);
  });
});

describe("endsWithAnnouncement", () => {
  it("reads the last sentence only", () => {
    expect(endsWithAnnouncement("Here is the list.\n\n**I'll open the board now.**")).toBe(true);
    expect(endsWithAnnouncement("I'll open the board. Done, it is open.")).toBe(false);
    expect(endsWithAnnouncement("Laisse-moi vérifier.")).toBe(true);
  });

  it("endsWithGiveUp reads the last sentence only, questions excluded", () => {
    expect(endsWithGiveUp("The page will not load. I can't open it from here.")).toBe(true);
    expect(endsWithGiveUp("I can't open it from here. The page is open now.")).toBe(false);
    expect(endsWithGiveUp("Je ne peux pas faire ça.")).toBe(true);
    expect(endsWithGiveUp("Should I try another way instead?")).toBe(false);
  });
});

describe("announcements across local engines", () => {
  const local = { ...person, localModel: true };
  it.each(["Opening hours are 9 to 5.", "Checking the logs showed no errors.", "Loading failed."])(
    "leaves a complete local answer alone: %s", line => {
      expect(decideUnfinishedTurn([text(line)], local)).toBeNull();
    },
  );
  it("re-asks for the same short action as the chat driver", () => {
    expect(decideUnfinishedTurn([text("Checking why it failed.")], local)).toBe("announced");
    expect(decideUnfinishedTurn([text("Checking failed tests now.")], local)).toBe("announced");
    const rows = [text("Opening the report now.")];
    expect(decideUnfinishedTurn(rows, local)).toBe("announced");
    expect(decideUnfinishedTurn(rows, { ...local, actionNudged: true })).toBeNull();
    expect(decideUnfinishedTurn(rows, person)).toBeNull();
    expect(decideUnfinishedTurn(rows, { ...local, wasContinuation: true })).toBeNull();
    expect(decideUnfinishedTurn([...rows, tool("read")], local)).toBe("after_tools");
    for (const line of ["Let me know.", "Opening the report now?", "I'll be here."]) {
      expect(decideUnfinishedTurn([text(line)], local)).toBeNull();
    }
  });
});
