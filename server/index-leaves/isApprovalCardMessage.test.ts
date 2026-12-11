import { describe, expect, it } from "vitest";

import { createIsApprovalCardMessage } from "./isApprovalCardMessage.ts";

const isApproval = createIsApprovalCardMessage(() => ({}));

describe("isApprovalCardMessage", () => {
  it("does not treat a question that still names a tool as an approval", () => {
    // D-20261206-088: the waiting list phones read is built from this
    // check. A question was a permission when its tool was still set.
    const question = {
      kind: "options",
      card: { requestId: "ask-1", tool: "AskUserQuestion", requestType: "question", questionRequest: { version: 1, questions: [] } },
    };
    const typedOnly = { kind: "options", card: { requestId: "ask-2", tool: "AskUserQuestion", requestType: "question" } };
    const permission = { kind: "options", card: { requestId: "perm-1", tool: "Bash", requestType: "permission" } };
    expect(isApproval(question)).toBe(false);
    expect(isApproval(typedOnly)).toBe(false);
    expect(isApproval(permission)).toBe(true);
    // A permission that only carries an allow key stays an approval. The
    // question helper's no-tool fallback must not swallow it.
    expect(isApproval({ kind: "options", card: { requestId: "perm-2", allowKey: "Bash:git" } })).toBe(true);
  });
});
