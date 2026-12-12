import { describe, expect, it } from "vitest";
import { legacyWaitStillHeld, pendingSignInWait } from "./legacy-wait.ts";

describe("legacy wait after a thread settles (#5011)", () => {
  it("does not keep the bot waiting once the work thread has closed", () => {
    expect(legacyWaitStillHeld([
      { threadId: "chat", activity: "idle" },
      { threadId: "work", activity: "waiting-on-you", closedBy: { botId: "ada" } },
    ], "work")).toBe(false);
  });

  it("keeps the wait while another open thread still needs the person", () => {
    expect(legacyWaitStillHeld([
      { threadId: "chat", activity: "waiting-on-you" },
      { threadId: "work", activity: "idle" },
    ], "work")).toBe(true);
  });
});

it("preserves only the active sign-in wait across card cleanup", () => {
  const request = { role: "user", requestPending: true, requestSignInFailure: "Reconnect" };
  expect(pendingSignInWait([request, { role: "bot" }])).toBe(true);
  expect(pendingSignInWait([{ ...request, requestCancelled: true }])).toBe(false);
  expect(pendingSignInWait([{ ...request, requestSignInFailure: undefined }])).toBe(false);
  expect(pendingSignInWait([request, { role: "user" }])).toBe(false);
});
