// 2026-11-09: what a bot that reads "Waiting for you" waits on, named, and
// where its card is drawn (server/approvals/waiting-on.ts).
import { describe, expect, it } from "vitest";

import { liveCardKind } from "../../shared/live-approval.ts";
import type { OptionCardData, WireMessage } from "../../shared/wire.ts";
import { WAITING_ON_TEXT_MAX, teammateWaits, waitingOnCard, waitingOnText } from "./waiting-on.ts";

const card = (over: Partial<OptionCardData> = {}): OptionCardData => ({ title: "Which repo should I file it in?", subtitle: "", options: ["sagax", "perspicax"], requestId: "q1", ...over });
const row = (id: string, c?: OptionCardData): WireMessage => ({ id, role: "bot", kind: c ? "options" : "text", text: c ? undefined : "hi", ...(c ? { card: c } : {}) } as WireMessage);

describe("waitingOnText", () => {
  it("reads a question by its own words", () => {
    expect(waitingOnText(card())).toBe("Which repo should I file it in?");
  });

  it("reads a raised question card by its question, not its generic title (QA 0.8.77)", () => {
    expect(waitingOnText(card({ title: "Your bot has a question", subtitle: "Which repo should I file it in?" }))).toBe("Which repo should I file it in?");
    expect(waitingOnText(card({
      title: "Ton bot a une question", subtitle: "Quel dépôt?",
      questionRequest: { version: 1, questions: [{ question: "Dans quel dépôt dois-je le classer?", header: "", options: [], multiSelect: false }] },
    } as Partial<OptionCardData>))).toBe("Dans quel dépôt dois-je le classer?");
  });

  it("reads an approval by its plain sentence, else its summary", () => {
    expect(waitingOnText(card({ title: "Approval needed", subtitle: "rm -rf build", tool: "Bash", plain: { title: "Allow Ember to run a command?", line: "" } }))).toBe("Allow Ember to run a command?");
    expect(waitingOnText(card({ title: "Approval needed", subtitle: "rm -rf build", tool: "Bash" }))).toBe("rm -rf build");
  });

  it("keeps one short line", () => {
    const text = waitingOnText(card({ title: `Log  the\ntime ${"x".repeat(300)}` }));
    expect(text.startsWith("Log the time x")).toBe(true);
    expect(text.length).toBe(WAITING_ON_TEXT_MAX);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("waitingOnCard", () => {
  const threads: Record<string, WireMessage[]> = {
    main: [row("m1"), row("m2", card({ requestId: "old", answered: "sagax" }))],
    older: [row("o1", card({ title: "Log 2 h on ticket 42?" })), row("o2")],
    mirrored: [row("s1", card({ approvalDestination: { threadId: "main", messageId: "m9" } }))],
    expired: [row("e1", card({ expired: true }))],
  };
  const messagesFor = (id: string) => threads[id] ?? [];

  it("finds the open card in an older thread when the selected one has none", () => {
    expect(waitingOnCard(["main", "older"], messagesFor, liveCardKind)).toEqual({ threadId: "older", messageId: "o1", text: "Log 2 h on ticket 42?" });
  });

  it("points at the copy the chat draws when the card was mirrored", () => {
    expect(waitingOnCard(["mirrored"], messagesFor, liveCardKind)).toMatchObject({ threadId: "main", messageId: "m9" });
  });

  it("waits on nothing once every card is answered or expired", () => {
    expect(waitingOnCard(["main", "expired", "main"], messagesFor, liveCardKind)).toBeUndefined();
  });
});

describe("teammateWaits", () => {
  const names: Record<string, string> = { a: "Marc", b: "Ember" };

  it("names each awaited teammate once, with the work it owes and where it runs", () => {
    expect(teammateWaits([
      { botId: "a", text: "Rewrite the pricing page", threadId: "t-1" },
      { botId: "gone", text: "Check the logs", threadId: "t-2" },
      { botId: "b", text: "Review the changelog", threadId: "t-3" },
      { botId: "a", text: "Also test it", threadId: "t-4" },
    ], (id) => names[id])).toEqual([
      { botId: "a", name: "Marc", work: "Rewrite the pricing page", threadId: "t-1" },
      { botId: "b", name: "Ember", work: "Review the changelog", threadId: "t-3" },
    ]);
  });

  it("reads the brief as one quiet line: its first line, no markdown marks", () => {
    const [wait] = teammateWaits([{ botId: "a", text: "# Fix the login\n\n**Steps**: clear the session cache, then retry.", threadId: "t-1" }], (id) => names[id]);
    expect(wait?.work).toBe("Fix the login");
  });

  it("cuts a long brief to one short line", () => {
    const [wait] = teammateWaits([{ botId: "a", text: `${"Review "}the whole release notes for every page of the public site and flag anything stale`, threadId: "t-1" }], (id) => names[id]);
    expect(wait?.work?.length).toBe(80);
    expect(wait?.work?.endsWith("…")).toBe(true);
  });

  it("still names a teammate whose hand-off carries no brief", () => {
    expect(teammateWaits([{ botId: "a" }], (id) => names[id])).toEqual([{ botId: "a", name: "Marc" }]);
  });

  it("waits on nobody when every hand-off is the bot's own", () => {
    expect(teammateWaits([], (id) => names[id])).toEqual([]);
  });
});
