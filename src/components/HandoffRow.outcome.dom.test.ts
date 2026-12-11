// @vitest-environment happy-dom
// [M-20261210-002] [D-20261210-007] The "Asked by <bot>" row of work that
// did not complete says, in the app's language and from the record its
// result row carries, how it ended. Work that expired on a question the
// person never answered quotes that question (read from the work thread,
// the route the row's name already opens) and offers one action, Answer
// now: the person's own message into that work thread, with one sentence
// saying the bot that asked will not get it by itself. A row stored before
// the record existed keeps its words. Neutral names only (term-guard).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const QUESTION = "Should I count the back room too?";
const REQUEST = "Wren, can you restart the count thread so the totals land there?";

vi.mock("@/lib/use-side-transcript", () => ({
  useSideTranscript: (threadId: string) => threadId === "locked"
    ? { messages: [], failed: true }
    : {
      messages: [
        { id: `${threadId}-ask`, role: "user", kind: "text", at: 1, text: "Count the stock" },
        { id: "q1", role: "bot", kind: "text", at: 2, text: `I counted the shelves.\n\nNEEDS INPUT: ${threadId === "asked-wren" ? REQUEST : QUESTION}` },
      ],
      failed: false,
    },
}));

import type { Bot, Message } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { collapseIncomingLines, incomingEntry, type IncomingEntry } from "@/lib/incoming-line";
import type { HandoffOutcome } from "../../shared/handoff-outcome";
import { IncomingLine } from "./HandoffRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bots = [{ id: "nimbus", name: "Nimbus", color: "green" }, { id: "wren", name: "Wren", color: "blue" }] as unknown as Bot[];
const self = { id: "nimbus", name: "Nimbus", color: "green" };
const FOUR_HOURS = 4 * 60 * 60_000;

/** The two rows the server stores in the teammate's conversation. */
function rows(outcome: Partial<HandoffOutcome> | undefined, options: { id?: string; threadId?: string; name?: string; ok?: boolean } = {}): Message[] {
  const id = options.id ?? "ask-1";
  const threadId = options.threadId ?? "work-1";
  const ref = { botId: "nimbus", threadId, title: "Count the stock" };
  return [
    { id: `${id}-receipt`, role: "bot", kind: "activity", at: 1_000, from: { botId: "wren", name: "Wren", color: "blue" },
      tool: { name: "Asked by Wren", ok: true, input: "Count the stock", handoffId: id }, threadRef: ref },
    { id: `${id}-result`, role: "bot", kind: "activity", at: 2_000, roomRequest: { id, phase: "result" }, from: { botId: "nimbus", name: "Nimbus", color: "green" },
      tool: { name: options.name ?? "Nimbus — expired: the person did not answer within 240m", ok: options.ok ?? false,
        ...(outcome ? { outcome: { threadId, askedBy: { botId: "wren", name: "Wren" }, ...outcome } } : {}) }, threadRef: ref },
  ] as unknown as Message[];
}

function entryOf(stored: Message[]): IncomingEntry {
  return incomingEntry(stored[0]!, "nimbus", stored)!;
}

let host: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; body: Record<string, unknown> }>;
beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function mount(stored: Message[]) {
  act(() => root.render(createElement(IncomingLine, { line: { verb: "askedBy", entries: [entryOf(stored)] }, self, bots })));
}
async function settle(ready: () => boolean = () => true) {
  for (let i = 0; i < 50 && !ready(); i++) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const line = () => host.querySelector('[data-testid="incoming-line"]')!;
const tail = () => host.querySelector("[data-line-tail]");
const note = () => host.querySelector("[data-handoff-outcome-note]");
const answerNow = () => host.querySelector<HTMLButtonElement>("[data-handoff-answer-now]");

describe("a request that expired for lack of an answer", () => {
  const expired = () => rows({ status: "expired", reason: "no_answer", waitMs: FOUR_HOURS, questionMessageId: "q1" });

  it("says who asked, that it expired with the wait read from the data, the question that waited, and one action", () => {
    mount(expired());
    expect(line().textContent).toContain("Asked by");
    expect(host.querySelector('[data-testid="incoming-line-recipient"]')?.textContent).toBe("Wren");
    expect(tail()?.textContent).toBe("expired: no answer from you in 4 h");
    expect(line().getAttribute("data-handoff-outcome")).toBe("expired");
    expect(line().getAttribute("data-handoff-reason")).toBe("no_answer");
    // calm: a lapse is not drawn in the danger tone, and the raw stored sentence is never shown
    expect(tail()?.className).not.toContain("text-danger");
    expect(host.textContent).not.toContain("the person did not answer");
    expect(host.textContent).not.toContain("240m");
    expect(note()?.getAttribute("data-handoff-outcome-note")).toBe("question");
    expect(host.querySelector("[data-handoff-question]")?.textContent).toBe(`Nimbus was waiting for your answer: ${QUESTION}`);
    const action = answerNow()!;
    expect(action.textContent).toBe("Answer now");
    expect(action.getAttribute("aria-label")).toBe("Answer Nimbus's question now");
    expect(host.querySelectorAll("button[data-handoff-answer-now]")).toHaveLength(1);
  });

  it("reads the wait from the data, never from the text", () => {
    mount(rows({ status: "expired", reason: "no_answer", waitMs: 90 * 60_000, questionMessageId: "q1" }));
    expect(tail()?.textContent).toBe("expired: no answer from you in 1 h 30 m");
  });

  it("opens the work on its question, and the answer goes to that work as the person's own message", async () => {
    mount(expired());
    act(() => answerNow()!.click());
    await settle(() => document.querySelector("[data-handoff-late-answer]") !== null);
    const sheet = document.querySelector('[data-testid="bot-exchange-sheet"]')!;
    expect(sheet).not.toBeNull();
    // the work's own exchange, and the question pinned as the standard answerable card
    expect(sheet.textContent).toContain("Count the stock");
    const late = document.querySelector("[data-handoff-late-answer]")!;
    expect(late.querySelector("[data-question-sheet]")).not.toBeNull();
    expect(late.textContent).toContain(QUESTION);
    expect(late.querySelector("[data-attention-provenance]")?.textContent).toContain("From work Wren handed over");
    // one plain sentence: the bot that asked does not get this answer by itself
    expect(late.querySelector("[data-handoff-late-note]")?.textContent)
      .toBe("Wren was told this work expired and will not get your answer by itself. Your answer goes to Nimbus only.");
    const field = late.querySelector("textarea")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(field, "Yes, the back room too");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(() => calls.length > 0);
    // an ordinary message to the teammate, in its work thread: nothing else is sent
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/bots/nimbus/messages");
    expect(calls[0]!.body).toMatchObject({ text: "Yes, the back room too", threadId: "work-1" });
    expect(late.querySelector("[data-attention-answered]")?.textContent).toContain("Yes, the back room too");
  });

  it("opening the name still opens the exchange without the answer card", async () => {
    mount(expired());
    act(() => (host.querySelector('[data-testid="incoming-line-recipient"]') as HTMLButtonElement).click());
    await settle(() => document.querySelector('[data-testid="bot-exchange-sheet"]') !== null);
    expect(document.querySelector('[data-testid="bot-exchange-sheet"]')).not.toBeNull();
    expect(document.querySelector("[data-handoff-late-answer]")).toBeNull();
  });

  it("shows neither the question nor the action to someone who cannot read the work", () => {
    mount(rows({ status: "expired", reason: "no_answer", waitMs: FOUR_HOURS, questionMessageId: "q1" }, { threadId: "locked" }));
    expect(tail()?.textContent).toBe("expired: no answer from you in 4 h");
    expect(note()).toBeNull();
    expect(answerNow()).toBeNull();
  });

  it("M-20261211-008: a question that named the bot that asked was that bot's request: the expiry is said, never as the person's question", () => {
    mount(rows({ status: "expired", reason: "no_answer", waitMs: FOUR_HOURS, questionMessageId: "q1" }, { threadId: "asked-wren" }));
    expect(tail()?.textContent).toBe("expired: no answer from you in 4 h");
    expect(note()).toBeNull();
    expect(host.textContent).not.toContain(REQUEST);
    expect(answerNow()).toBeNull();
  });

  it("says it in French, informally", () => {
    setLocale("fr");
    mount(expired());
    expect(line().textContent).toContain("Demandé par");
    expect(tail()?.textContent).toBe("a expiré : tu n'as pas répondu en 4 h");
    expect(host.querySelector("[data-handoff-question]")?.textContent).toBe(`Nimbus attendait ta réponse : ${QUESTION}`);
    expect(answerNow()?.textContent).toBe("Répondre maintenant");
    expect(answerNow()?.getAttribute("aria-label")).toBe("Répondre maintenant à la question de Nimbus");
  });
});

describe("the other ways work ends without completing", () => {
  const cases: Array<[string, Partial<HandoffOutcome>, string, boolean]> = [
    ["failed, the bot stopped responding", { status: "failed", reason: "stalled" }, "did not finish: the bot stopped responding", true],
    ["failed on a model error", { status: "failed", reason: "provider_error" }, "did not finish: the model returned an error", true],
    ["failed with no reason given", { status: "failed" }, "did not finish", true],
    ["refused", { status: "failed", reason: "refused" }, "was refused: the request could not go through", true],
    ["cancelled", { status: "cancelled", reason: "stopped" }, "was stopped before it finished", false],
    ["expired, its question gone", { status: "expired", reason: "question_gone", questionMessageId: "q1" }, "expired: its question could no longer be answered", false],
    ["expired before it started", { status: "expired", reason: "never_started" }, "expired: it never started", false],
    ["expired with no reason given", { status: "expired" }, "expired", false],
  ];
  for (const [name, outcome, words, danger] of cases) {
    it(`${name}: one calm line with its own reason, no action`, () => {
      mount(rows(outcome, { name: "Nimbus — failed: raw stored words" }));
      expect(tail()?.textContent).toBe(words);
      expect(Boolean(tail()?.className.includes("text-danger"))).toBe(danger);
      expect(line().getAttribute("data-handoff-outcome")).toBe(outcome.status);
      expect(host.textContent).not.toContain("raw stored words");
      expect(note()).toBeNull();
      expect(answerNow()).toBeNull();
    });
  }

  it("leaves a completed request as it was: the names alone", () => {
    mount(rows({ status: "completed" }, { name: "Nimbus replied", ok: true }));
    expect(tail()).toBeNull();
    expect(line().getAttribute("data-handoff-outcome")).toBeNull();
    expect(note()).toBeNull();
  });

  it("still waiting on the teammate: the names alone", () => {
    const stored = rows(undefined).slice(0, 1);
    mount(stored);
    expect(tail()).toBeNull();
    expect(note()).toBeNull();
  });
});

describe("a row stored before the outcome was data", () => {
  it("keeps the line it had and shows its stored words as they are, with no action", () => {
    mount(rows(undefined, { name: "Nimbus — expired: the person did not answer within 4 h" }));
    expect(tail()?.textContent).toBe("stopped before an answer");
    expect(note()?.getAttribute("data-handoff-outcome-note")).toBe("stored");
    expect(note()?.textContent).toBe("Nimbus — expired: the person did not answer within 4 h");
    expect(answerNow()).toBeNull();
    expect(line().getAttribute("data-handoff-outcome")).toBeNull();
  });
});

describe("a run of requests", () => {
  it("keeps a request that says how it ended on a line of its own: a count never hides it", () => {
    const first = rows({ status: "completed" }, { id: "ask-1", name: "Nimbus replied", ok: true });
    const second = rows({ status: "expired", reason: "no_answer", waitMs: FOUR_HOURS, questionMessageId: "q1" }, { id: "ask-2", threadId: "work-2" });
    const third = rows({ status: "completed" }, { id: "ask-3", threadId: "work-3", name: "Nimbus replied", ok: true });
    const stored = [first[0]!, second[0]!, third[0]!, first[1]!, second[1]!, third[1]!];
    const items = stored.map((message) => ({ kind: "message" as const, message }));
    const folded = collapseIncomingLines(items, { selfBotId: "nimbus", lookup: stored, silent: () => false });
    const lines = folded.filter((item) => item.kind === "incomingLine") as Array<{ entries: IncomingEntry[] }>;
    expect(lines.map((item) => item.entries.length)).toEqual([1, 1, 1]);
    expect(lines[1]!.entries[0]!.outcome?.status).toBe("expired");
    // two completed requests in a row still fold into one line with its count
    const calm = [first[0]!, third[0]!, first[1]!, third[1]!];
    const again = collapseIncomingLines(calm.map((message) => ({ kind: "message" as const, message })), { selfBotId: "nimbus", lookup: calm, silent: () => false });
    expect((again.filter((item) => item.kind === "incomingLine") as Array<{ entries: IncomingEntry[] }>).map((item) => item.entries.length)).toEqual([2]);
  });
});
