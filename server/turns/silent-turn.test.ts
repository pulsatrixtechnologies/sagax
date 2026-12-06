import { describe, expect, it } from "vitest";
import { STOPPED_TURN_NAME } from "../../shared/client-cancel.ts";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import { NO_REASON_CAUSE, NOTHING_ANSWERED_CAUSE, silentTurnCause, type SilentTurnInput } from "./silent-turn.ts";

const person = { role: "user", kind: "text", text: "run the status" } as const;
const digest = { role: "bot", kind: "digest", text: "" } as const;

function input(over: Partial<SilentTurnInput>): SilentTurnInput {
  return { ok: false, stopped: false, rows: [person, digest], handedOn: false, ...over };
}

// M-20261129-059: a turn never ends with an empty answer and no reason
describe("silentTurnCause", () => {
  it("a failed turn with nothing in its conversation gets its cause in plain words", () => {
    expect(silentTurnCause(input({ failureCause: "Failed to authenticate: OAuth session expired" }))).toBe("Failed to authenticate: OAuth session expired");
    // a bare stop token is said, an engine exit is the line the app already words
    expect(silentTurnCause(input({ failureCause: "auth_required" }))).toContain("\"auth_required\"");
    expect(silentTurnCause(input({ failureCause: "exit_before_result", engine: "claude" }))).toBe("claude process exited before replying");
    expect(silentTurnCause(input({}))).toBe(NO_REASON_CAUSE);
  });

  it("an ok turn that left no row at all says its engine answered nothing", () => {
    expect(silentTurnCause(input({ ok: true }))).toBe(NOTHING_ANSWERED_CAUSE);
    // a tool row is work: the empty-after-work paths answer it (#5360)
    expect(silentTurnCause(input({ ok: true, rows: [person, { role: "bot", kind: "activity", tool: { name: "read_file", ok: true } }] }))).toBeNull();
  });

  it("nothing is added when the conversation already says what happened", () => {
    const after = (row: SilentTurnInput["rows"][number]) => input({ rows: [person, row, digest] });
    expect(silentTurnCause(after({ role: "bot", kind: "text", text: "Done." }))).toBeNull();
    expect(silentTurnCause(after({ role: "bot", kind: "activity", tool: { ...failedTurnTool("provider refused"), ok: false } }))).toBeNull();
    expect(silentTurnCause(after({ role: "bot", kind: "activity", tool: { name: STOPPED_TURN_NAME, ok: true } }))).toBeNull();
    expect(silentTurnCause(after({ role: "bot", kind: "options", text: "" }))).toBeNull();
    // an earlier turn's words are not this turn's
    expect(silentTurnCause(input({ rows: [{ role: "bot", kind: "text", text: "Earlier." }, person, digest] }))).toBe(NO_REASON_CAUSE);
  });

  it("a bot that answered with a reaction on the person's message is not silent", () => {
    // react_to_message leaves no row of its own: the chip on the person's
    // message is the answer (docs/messages-reactions.md).
    type Row = SilentTurnInput["rows"][number];
    const asked = (emoji: string, who: string, at = 1200): Row => ({
      id: "m-asked", role: "user", kind: "text", text: "Merci !",
      reactions: [{ emoji, actors: [{ id: who, kind: "bot", name: "Pesto" }], at }],
    }) as unknown as Row;
    const turn = { turnStartedAt: 1000 };
    expect(silentTurnCause(input({ ok: true, botId: "pesto", rows: [asked("👍", "bot:pesto"), digest], ...turn }))).toBeNull();
    // another bot's reaction, or no bot of its own, is not this turn's answer
    expect(silentTurnCause(input({ ok: true, botId: "wren", rows: [asked("👍", "bot:pesto"), digest], ...turn }))).toBe(NOTHING_ANSWERED_CAUSE);
    expect(silentTurnCause(input({ ok: true, rows: [asked("👍", "bot:pesto"), digest], ...turn }))).toBe(NOTHING_ANSWERED_CAUSE);
    // a person's own reaction is not the bot answering
    expect(silentTurnCause(input({ ok: true, botId: "pesto", rows: [asked("👍", "pr_alice"), digest], ...turn }))).toBe(NOTHING_ANSWERED_CAUSE);
    // a failed turn still says its cause, reaction or not
    expect(silentTurnCause(input({ botId: "pesto", rows: [asked("👍", "bot:pesto"), digest], failureCause: "the engine went away", ...turn }))).toBe("the engine went away");
    // a chip that landed before this turn began is not this turn's answer: a
    // resend reuses the person's message, and the empty retry reads as answered
    // (an earlier turn's 👍 would leave the person with nothing to read)
    expect(silentTurnCause(input({ ok: true, botId: "pesto", rows: [asked("👍", "bot:pesto", 400), digest], ...turn }))).toBe(NOTHING_ANSWERED_CAUSE);
    // the tool's own stamp settles the case where the emoji landed earlier for
    // someone else and this bot only joined that chip during this turn
    expect(silentTurnCause(input({
      ok: true, botId: "pesto", rows: [asked("👍", "bot:pesto", 400), digest], ...turn,
      placedReaction: { messageId: "m-asked", emoji: "👍", at: 1400 },
    }))).toBeNull();
    // on another message, it says nothing about this turn
    expect(silentTurnCause(input({
      ok: true, botId: "pesto", rows: [asked("👍", "bot:pesto", 400), digest], ...turn,
      placedReaction: { messageId: "m-older", emoji: "👍", at: 1400 },
    }))).toBe(NOTHING_ANSWERED_CAUSE);
    // and without this turn's start its age cannot be read: no credit
    expect(silentTurnCause(input({ ok: true, botId: "pesto", rows: [asked("👍", "bot:pesto"), digest] }))).toBe(NOTHING_ANSWERED_CAUSE);
  });

  it("a refused sign-in is said in the conversation, unless the reconnect line is already there", () => {
    // The message bar no longer carries this refusal (#6406). With no row, the
    // conversation says the cause, including while another account could still
    // have taken the turn and no reconnect line has been written yet.
    expect(silentTurnCause(input({ failureCause: "The sign-in was refused." })))
      .toBe("The sign-in was refused.");
    // The chat's reconnect line is the one statement: no second failed-turn row.
    const reconnect = {
      role: "bot" as const, kind: "activity" as const,
      tool: { name: "Reconnect your account to continue.", ok: false, limitFailover: { kind: "exhausted" as const, tried: [], cause: "signed_out" as const } },
    };
    expect(silentTurnCause(input({
      rows: [person, reconnect],
      failureCause: "The sign-in was refused.",
    }))).toBeNull();
    // A composer line that still reports some other end (not a sign-in) counts.
    expect(silentTurnCause(input({ composerSays: true, failureCause: "The engine was not ready." }))).toBeNull();
    expect(silentTurnCause(input({ ok: true, composerSays: true }))).toBe(NOTHING_ANSWERED_CAUSE);
  });

  it("a Stop, a hand-on, or a harness stop that writes its own row adds nothing", () => {
    expect(silentTurnCause(input({ stopped: true }))).toBeNull();
    expect(silentTurnCause(input({ handedOn: true }))).toBeNull();
    expect(silentTurnCause(input({ harnessCause: "This turn stopped: approval was reset." }))).toBeNull();
  });
});
