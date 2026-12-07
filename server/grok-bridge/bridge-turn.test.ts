import { describe, expect, it } from "vitest";

import type { Message } from "../store.ts";
import { bridgeTurnOptions } from "./bridge-turn.ts";

describe("a linked Grok's turn (M-20261129-037, #6559)", () => {
  it("is the person's own turn: never unattended, so it keeps the computer choice and the person's own approvals", () => {
    const message = { id: "m1", role: "user", kind: "text", text: "[Bridge message from linked Grok] ...", at: 1, aiClient: true } as unknown as Message;
    const options = bridgeTurnOptions("t1", message, "  PR_ADA  ");
    expect(options).toEqual({ threadId: "t1", userMessage: message, speaker: { origin: "person", principalId: "pr_ada" } });
    expect("unattended" in options).toBe(false);
  });
});
