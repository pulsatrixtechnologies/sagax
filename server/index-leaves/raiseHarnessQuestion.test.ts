// #6376: a publish target card (choose_page_target) is raised as a real
// question card, with its rows (questionRequest) carried by the request, so
// request-opened-present.ts stores a card whose rows have a submit control.
// The passive row createAgentCard drew beside a raised card ended after its
// checkbox and stayed pending: the choice could never be sent.
import { describe, expect, it, vi } from "vitest";

import { createRaiseHarnessQuestion } from "./raiseHarnessQuestion.ts";

const PAGE_TARGET_CHOICES = {
  title: "Where should I publish this?",
  question: "Pick the surface for this page or artifact.",
  options: ["Sagax artifact", "Claude artifact"],
  questionOptions: [
    { label: "Sagax artifact", description: "Kept in Sagax.", id: "sagax_artifact", icon: "box" },
    { label: "Claude artifact", description: "Official claude.ai.", id: "claude_artifact", icon: "sparkles" },
  ],
  pageTargetChoice: {
    version: 1,
    targets: [
      { id: "sagax_artifact", tool: "save_artifact", name: "Sagax artifact" },
      { id: "claude_artifact", tool: "claude_artifact", name: "Claude artifact" },
    ],
  },
};

function host() {
  const publish = vi.fn();
  const askMessageByRequest = new Map<string, string>();
  const raise = createRaiseHarnessQuestion(() => ({
    newId: () => "id1",
    store: { botByThread: () => ({ id: "bot-1", name: "Scout" }), groupByThread: () => undefined },
    bus: { publish: (event: Record<string, unknown>) => { publish(event); askMessageByRequest.set(`${event.threadId}:${event.requestId}`, "row-1"); } },
    askMessageByRequest,
  }));
  return { raise, publish };
}

describe("a publish target card is raised with its rows (#6376)", () => {
  it("raises it as choose_page_target with one options-only question carrying the target ids", () => {
    const { raise, publish } = host();
    const raised = raise("thread-1", { ...PAGE_TARGET_CHOICES });
    expect(raised?.messageId).toBe("row-1");
    const event = publish.mock.calls[0]![0] as Record<string, any>;
    expect(event).toMatchObject({ tool: "choose_page_target", type: "request.opened", requestType: "question", harnessAsk: true });
    expect(event.questions).toEqual([{
      header: PAGE_TARGET_CHOICES.title,
      question: PAGE_TARGET_CHOICES.question,
      options: PAGE_TARGET_CHOICES.questionOptions,
      custom: false,
    }]);
    expect(event.pageTargetChoice?.targets.map((row: { id: string }) => row.id)).toEqual(["sagax_artifact", "claude_artifact"]);
  });

  it("leaves a plain ask_choice unchanged", () => {
    const { raise, publish } = host();
    raise("thread-1", { title: "Your bot has a question", question: "Relance ou j'attends ?", options: ["Relancer", "Attendre"] });
    const event = publish.mock.calls[0]![0] as Record<string, any>;
    expect(event).toMatchObject({ tool: "ask_choice", questions: [{ question: "Relance ou j'attends ?", options: [{ label: "Relancer" }, { label: "Attendre" }] }] });
    expect(event.questions[0]).not.toHaveProperty("custom");
  });
});