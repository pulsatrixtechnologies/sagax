// Unit tests for the two readers in restart-line-words.ts: which rows a
// restart leaves in a conversation mean "this turn was cut and waits for its
// resume" (restartPendingRow) and "this failed turn's cause is a restart that
// did not resume it" (restartCauseNotResumed). The phrases come from
// shared/restart-words.ts so a reworded line updates these tests with it.
import { describe, expect, it } from "vitest";

import {
  CUT_TWICE,
  INTERRUPTED_OUTWARD,
  OUTWARD_UNVERIFIED,
  RESTART_TURN_NOTE,
  RESUMING_STEP,
  TURN_NOT_RESUMED,
} from "../../shared/restart-words.ts";
import { restartCauseNotResumed, restartPendingRow } from "./restart-line-words.ts";

describe("restartPendingRow", () => {
  it("is true for the resuming step on a successful row", () => {
    expect(restartPendingRow(RESUMING_STEP, true)).toBe(true);
  });

  it("is false when ok is false, even on the resuming step", () => {
    expect(restartPendingRow(RESUMING_STEP, false)).toBe(false);
  });

  it("is true for the restart turn note, with spaces around it", () => {
    expect(restartPendingRow(`  ${RESTART_TURN_NOTE}  `, true)).toBe(true);
    expect(restartPendingRow(RESTART_TURN_NOTE, true)).toBe(true);
  });

  it("is false for any other text", () => {
    expect(restartPendingRow("doing something else", true)).toBe(false);
    expect(restartPendingRow("", true)).toBe(false);
    expect(restartPendingRow(RESUMING_STEP, true)).not.toBe(restartPendingRow(RESUMING_STEP, false));
  });
});

describe("restartCauseNotResumed", () => {
  it("is true for a turn cut twice", () => {
    expect(restartCauseNotResumed(CUT_TWICE)).toBe(true);
  });

  it("is true for a turn that was not resumed", () => {
    expect(restartCauseNotResumed(TURN_NOT_RESUMED)).toBe(true);
  });

  it("is true for any text starting with the outward interrupt words", () => {
    expect(restartCauseNotResumed(`${INTERRUPTED_OUTWARD} it already sent an email (GMAIL_SEND_EMAIL)`)).toBe(true);
    expect(restartCauseNotResumed(INTERRUPTED_OUTWARD)).toBe(true);
  });

  // #10724: a node a restart stopped because its outward record could not be
  // read ends unverified; the reader must know that sentence too.
  it("is true for a turn a restart stopped unverified", () => {
    expect(restartCauseNotResumed(OUTWARD_UNVERIFIED)).toBe(true);
    expect(restartCauseNotResumed(`  ${OUTWARD_UNVERIFIED}  `)).toBe(true);
  });

  it("is false for plain failures and the empty string", () => {
    expect(restartCauseNotResumed("boom")).toBe(false);
    expect(restartCauseNotResumed("")).toBe(false);
    expect(restartCauseNotResumed("  ")).toBe(false);
  });
});