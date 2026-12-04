import { describe, expect, it, vi } from "vitest";
import { createLimitFailoverResend } from "./limitFailoverResend.ts";

describe("resending after a sign-in refusal", () => {
  it.each(["before start", "during start"])("accepts a coordinator answer found %s", async (when) => {
    const startTurn = vi.fn().mockRejectedValue(Object.assign(new Error("Already answered"), { code: "answered" }));
    const message = { id: "message", role: "user", kind: "text", text: "Hello" };
    const resend = createLimitFailoverResend(() => ({
      store: { activePath: () => [message], taskByThread: () => ({}) },
      threadBusy: () => false,
      directRequestOwners: new Map(),
      coordinator: {
        requestRoot: () => "root",
        continueRoot: () => when === "before start" ? "answered" : "none",
        node: () => ({ status: "done" }),
      },
      startTurn,
    }), new Map());
    const args = ["bot", "thread", message.id, undefined, undefined] as const;
    const accountRetry = { selection: { instanceId: "personal", model: "opus" }, tried: ["initial"] };

    await expect(resend(...args, { accountRetry })).resolves.toBe(true);
    await expect(resend(...args)).resolves.toBe(false);
  });
});
