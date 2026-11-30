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

  it("a Stop, a hand-on, or a harness stop that writes its own row adds nothing", () => {
    expect(silentTurnCause(input({ stopped: true }))).toBeNull();
    expect(silentTurnCause(input({ handedOn: true }))).toBeNull();
    expect(silentTurnCause(input({ harnessCause: "This turn stopped: approval was reset." }))).toBeNull();
  });
});
