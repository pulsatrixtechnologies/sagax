import { describe, expect, it } from "vitest";

import type { Message } from "@/state/store";
import { pendingApprovals } from "./pending-approvals";

function options(id: string, card: NonNullable<Message["card"]>): Message {
  return { id, role: "bot", kind: "options", at: 1, card };
}

describe("pendingApprovals", () => {
  it("leaves a question card out of the pending approvals", () => {
    // D-20261206-088: a question that still carries its question tool was
    // counted here, so a pending-approval card floated over it.
    const asked = options("q", {
      title: "Question",
      subtitle: "",
      options: ["Sunday night", "Monday morning"],
      requestId: "ask-1",
      tool: "AskUserQuestion",
      requestType: "question",
      questionRequest: {
        version: 1,
        questions: [{ question: "When should the backup run?", options: [{ label: "Sunday night" }, { label: "Monday morning" }] }],
      },
    });
    const typedOnly = options("q2", {
      title: "Question",
      subtitle: "Which file?",
      options: [],
      requestId: "ask-2",
      tool: "AskUserQuestion",
      requestType: "question",
    });
    const permission = options("p", {
      title: "Run a command?",
      subtitle: "git status",
      options: ["Deny", "Allow once"],
      requestId: "perm-1",
      tool: "Bash",
      requestType: "permission",
    });
    expect(pendingApprovals([asked, typedOnly, permission]).map((pending) => pending.requestId)).toEqual(["perm-1"]);
  });
});
