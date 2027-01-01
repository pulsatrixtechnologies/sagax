// @vitest-environment happy-dom
// #3214: the card pinned over the composer with what the bot waits on. It
// stays while the transcript scrolls, leaves once the question is answered,
// steps "1 of N" through several, folds to one line that still names what
// waits, and jumps to the original message in the conversation.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPinnedHold, PinnedHoldContext } from "@/lib/pinned-waiting";
import { mockApprovalGeometry } from "@/testing/approval-geometry";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { loadLocale } from "@/lib/i18n";
import { getUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import type { Bot, Message } from "@/state/store";
import type { Pending } from "../PendingApproval";
import { ComposerPendingStrip } from "./ComposerPendingStrip";
import { InlineApproval } from "../InlineApproval";
import { WaitingOnYou } from "../task/WaitingOnYou";
import { PinnedWaitingCard, pinnedItemText, usePinnedWaiting } from "./PinnedWaitingCard";
import type { ServedWaitingItem } from "../../../shared/waiting-items";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { BotEditorStore, initialState } = await import("@/state/store");

const dispatched: unknown[] = [];
const bot = { id: "orla", name: "Orla", color: "violet", threadId: "main", messages: [], tasks: [] } as unknown as Bot;

function ask(id: string, at: number, question: string, options: string[] = ["Yes", "No"], more: Record<string, unknown> = {}): Message {
  return {
    id, role: "bot", kind: "options", at, text: "", from: { botId: "orla", name: "Orla", color: "violet" },
    card: { title: "", subtitle: "", options: [], requestId: `req-${id}`, requestType: "question", questionRequest: { version: 1, questions: [{ question, options: options.map((label) => ({ label })) }] }, ...more },
  } as unknown as Message;
}

function approval(id: string, at: number): Pending {
  const message = { id, role: "bot", kind: "options", at, text: "", card: { requestId: `req-${id}`, tool: "Bash", title: "Run a command", subtitle: "ls ~", toolInput: JSON.stringify({ command: "ls ~" }), options: ["Allow", "Deny"] } } as unknown as Message;
  return { message, requestId: `req-${id}`, tool: "Bash", detail: "ls ~" };
}

/** #3543: the server's item (GET /api/approvals?waiting=1) for a message,
 * with the message as the conversation shows it. */
function served(message: Message, threadId = "main", botId = "orla"): ServedWaitingItem {
  const kind: ServedWaitingItem["kind"] = message.attention || message.inputRequest ? "request"
    : message.card?.proactiveProposal ? "proposal"
    : message.card?.questionRequest ? "question" : "approval";
  const id = kind === "request" ? `attention:${message.id}` : message.card?.proactiveProposal ? `proactive:${message.card.proactiveProposal.id}` : message.card?.requestId ?? message.id;
  return {
    id, kind, botId, botName: botId === "orla" ? "Orla" : botId, threadId, messageId: message.id, at: message.at, ageMs: 0, title: "", text: "", options: [],
    answerWith: "text", freeText: true, skippable: true, message, ...(message.card?.proactiveProposal ? { proactiveId: message.card.proactiveProposal.id } : {}),
  };
}

/** What the server lists for this conversation: the approvals (in the thread
 * each waits in), the questions and questions in words of this topic, and
 * those of earlier topics, oldest first as the server sorts them. */
function waitingList(approvals: Pending[], questions: Message[], requests: Message[] = [], topics: Array<{ threadId: string; messages: Message[] }> = [], botId = "orla"): ServedWaitingItem[] {
  return [
    ...approvals.map((pending) => served(pending.message, pending.threadId ?? "main", botId)),
    ...questions.map((message) => served(message, "main", botId)),
    ...requests.map((message) => served(message, "main", botId)),
    ...topics.flatMap((topic) => topic.messages.map((message) => served(message, topic.threadId, botId))),
  ].sort((a, b) => a.at - b.at);
}

let root: Root | null = null;
let host: HTMLDivElement;
let snapshot: { current?: ReturnType<typeof usePinnedWaiting> } = {};

/** a room: the composer passes no conversation bot, each item names its own */
interface Room { member: Bot }

const viewport = vi.hoisted(() => ({ visible: false, member: false }));
let restoreGeometry: () => void;
vi.mock("@/lib/use-owner-or-admin", async (original) => {
  const { useOwnerOrAdmin } = await original<typeof import("@/lib/use-owner-or-admin")>();
  return { useOwnerOrAdmin: () => {
    const ownerOrAdmin = useOwnerOrAdmin();
    return viewport.member ? false : ownerOrAdmin;
  } };
});

interface InlineFixture { transcript?: Pending; taskHead?: Pending; cover?: boolean; taskComposer?: boolean }

const taskHold = createPinnedHold();

function Harness({ items, approvals, room, inline }: {
  items: ServedWaitingItem[]; approvals: Pending[]; room?: Room; inline?: InlineFixture;
}) {
  const pinned = usePinnedWaiting(items, "main", [], approvals, Boolean(inline));
  snapshot.current = pinned;
  const asker = room?.member ?? bot;
  const cancel = () => dispatched.push({ type: "cancel" });
  const taskThread = inline?.taskHead?.threadId ?? "main";
  const strip = { pinned, threadId: "main", bot: asker, storeBots: [asker], approvalBotFor: () => asker, onCancelTurn: cancel };
  if (inline) return [
    inline.transcript && createElement("div", { key: "transcript", inert: inline.cover, "data-chat-column": "" },
      createElement(InlineApproval, { pending: inline.transcript, threadId: "main", bot: asker })),
    inline.cover && createElement("section", { key: "page", "data-page-panel": "" },
      createElement(ComposerPendingStrip, strip)),
    inline.taskComposer && createElement(PinnedHoldContext, { key: "task", value: taskHold },
      createElement("section", { "data-task-composer": "" }, createElement(ComposerPendingStrip, { ...strip, threadId: "task-thread" }))),
    inline.taskHead && createElement(WaitingOnYou, {
      key: "task-head", items: [{ kind: "approval", botId: asker.id, pending: inline.taskHead, threadId: taskThread }],
      threadId: taskThread, botFor: () => asker, onCancel: cancel,
    }),
    !inline.cover && createElement(ComposerPendingStrip, { key: "strip", ...strip }),
  ];
  return createElement(PinnedWaitingCard, {
    pinned, threadId: "main", bot: room ? undefined : bot, botFor: () => asker, nameFor: () => asker.name, onCancelTurn: cancel,
  });
}

async function renderItems(items: ServedWaitingItem[], approvals: Pending[] = [], room?: Room, inline?: InlineFixture) {
  const value = { state: { ...initialState, bots: room ? [bot, room.member] : [bot], instances: [] }, dispatch: (action: unknown) => dispatched.push(action), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const tree: ReactNode = createElement(BotEditorStore, { value: value as never, children: createElement(Harness, { items, approvals, room, inline }) });
  await act(async () => { root!.render(tree); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await flush();
}

async function render(approvals: Pending[], questions: Message[], requests: Message[] = [], topics: Array<{ threadId: string; messages: Message[] }> = [], room?: Room) {
  await renderItems(waitingList(approvals, questions, requests, topics, room?.member.id), approvals, room);
}

const flush = () => act(async () => { await new Promise((done) => requestAnimationFrame(done)); });
const card = () => host.querySelector<HTMLElement>("[data-pinned-waiting]");

beforeEach(async () => {
  await loadLocale("en");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } })));
  dispatched.length = 0;
  viewport.visible = false;
  restoreGeometry = mockApprovalGeometry({ visible: () => viewport.visible });
  viewport.member = false;
  snapshot = {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  restoreGeometry();
  vi.unstubAllGlobals();
});

describe("the pinned waiting card (#3214)", () => {
  it("presents the requesting app once instead of naming the bot", async () => {
    await render([], [ask("app", 1, "Room", [], { title: "Room finder", personOnly: true,
      questionRequest: { version: 1, questions: [{ question: "Room", kind: "text", options: [] }] } })]);
    expect(card()?.textContent?.match(/Room finder/g)).toHaveLength(1);
    expect(card()?.textContent).not.toContain("Orla");
  });

  it("lets a docked Grok question stretch across the composer (#11220)", async () => {
    const previous = interfaceLayoutChoice.get();
    try {
      interfaceLayoutChoice.set("grok");
      await render([], [ask("q1", 1, "Continue?")]);
      expect(card()?.getAttribute("data-pinned-waiting")).toBe("open");
      expect(card()?.classList.contains("w-fit")).toBe(false);
    } finally {
      act(() => interfaceLayoutChoice.set(previous));
    }
  });

  it("draws the open question, names who waits, and stays while the transcript scrolls", async () => {
    await render([], [ask("q1", 1, "Do I pause the two webhooks?")]);
    expect(card()?.getAttribute("data-pinned-waiting")).toBe("open");
    expect(host.querySelector("[data-pinned-title]")?.textContent).toBe("Orla is waiting for your answer");
    expect(host.querySelector('[data-ask-card="pending"]')).not.toBeNull();
    expect(host.textContent).toContain("Do I pause the two webhooks?");
    // the two options, plus the sheet's own "something else" choice
    expect(host.querySelectorAll("[data-ask-choice]").length).toBeGreaterThanOrEqual(2);
    // one item: no "1 of N" stepper
    expect(host.querySelector("[data-approval-stepper]")).toBeNull();
    // a scroll of the page changes nothing: the card is anchored to the composer
    await act(async () => { window.dispatchEvent(new Event("scroll")); document.body.dispatchEvent(new Event("scroll", { bubbles: true })); });
    expect(card()).not.toBeNull();
  });

  it("leaves once the question is answered, and comes back for the next one", async () => {
    const q1 = ask("q1", 1, "First?");
    await render([], [q1]);
    expect(card()).not.toBeNull();
    const answered = { ...q1, card: { ...q1.card, answered: "answer", answeredText: "Yes" } } as Message;
    // the composer session recomputes the open questions from the store;
    // an answered card is no longer one of them
    await render([], []);
    expect(card()).toBeNull();
    expect(host.querySelector("[data-ask-card]")).toBeNull();
    void answered;
    await render([], [ask("q2", 2, "Second?")]);
    expect(host.textContent).toContain("Second?");
  });

  it("picks an option through the same QuestionCard path as the transcript's card", async () => {
    await render([], [ask("q1", 1, "Pause them?", ["Pause", "Keep"])]);
    const choice = host.querySelector<HTMLButtonElement>("[data-ask-choice]")!;
    await act(async () => { choice.click(); });
    await flush();
    const decided = dispatched.find((action) => (action as { type?: string }).type === "decideRequest") as { requestId: string; behavior: string; message?: string } | undefined;
    expect(decided?.requestId).toBe("req-q1");
    expect(decided?.behavior).toBe("answer");
    expect(decided?.message).toContain("Pause");
  });

  it("steps through two pending items, oldest first, and advances when one drops out", async () => {
    const q1 = ask("q1", 1, "First question?");
    const q2 = ask("q2", 2, "Second question?");
    await render([], [q1, q2]);
    const stepper = host.querySelector("[data-approval-stepper]");
    expect(stepper?.textContent).toContain("1 of 2");
    expect(host.textContent).toContain("First question?");
    expect(host.textContent).not.toContain("Second question?");
    const next = host.querySelector<HTMLButtonElement>('[data-approval-stepper] button[aria-label="Next request"]')!;
    await act(async () => { next.click(); });
    expect(host.querySelector("[data-approval-stepper]")?.textContent).toContain("2 of 2");
    expect(host.textContent).toContain("Second question?");
    // the first one is answered (by someone else, say): the second is now alone, still shown
    await render([], [q2]);
    expect(host.querySelector("[data-approval-stepper]")).toBeNull();
    expect(host.textContent).toContain("Second question?");
    // and the other way round: the one shown drops out, the next moves up
    await render([], [q1, q2]);
    await render([], [q1]);
    expect(host.textContent).toContain("First question?");
  });

  it("holds an approval and a question together, the approval with its own buttons", async () => {
    await render([approval("a1", 1)], [ask("q1", 2, "After that?")]);
    expect(host.querySelector("[data-approval-stepper]")?.textContent).toContain("1 of 2");
    expect(host.querySelector('[data-pinned-body="approval"]')).not.toBeNull();
    expect(host.textContent).toMatch(/Allow/);
    expect(host.textContent).toMatch(/Deny/);
  });

  it("#3414: draws an approval as one compact card, the bot named once and the raw detail folded", async () => {
    // a background turn's card (proactive wake, bot-to-bot conversation):
    // it carries who asked, here the same bot the title names
    const base = approval("a1", 1);
    const pending: Pending = {
      ...base,
      message: { ...base.message, from: { botId: "orla", name: "Orla", color: "violet" }, card: { ...base.message.card!, allowSession: true } } as Message,
      allowSession: true,
      threadId: "work",
      askedBy: "Orla",
    };
    await render([pending], []);
    const shown = card()!;
    // no header bar of its own: the card's title is the ask
    expect(host.querySelector("[data-pinned-title]")).toBeNull();
    expect(shown.textContent?.match(/Orla/g)?.length).toBe(1);
    expect(shown.textContent).toMatch(/Orla wants to/);
    // what runs reads on the card; the raw arguments stay behind the folded Details
    expect(shown.textContent).toContain("ls ~");
    expect(shown.textContent).not.toContain('"command"');
    const details = Array.from(shown.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Details")!;
    expect(details.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { details.click(); });
    expect(shown.textContent).toContain('"command"');
    // the three answers, Always allow included, on the shared ask controls
    const answers = Array.from(shown.querySelectorAll("[data-approval-actions] button")).map((button) => button.textContent);
    expect(answers).toEqual(["Deny", "Always allow", "Allow once"]);
    // the risk mark is a quiet word, never a filled pill
    expect(shown.querySelector("[data-risk]")?.className).not.toMatch(/\bborder\b|bg-/);
  });

  it("#3414: says another bot asked when an unnamed bot opened the conversation, even with the title's bot known", async () => {
    // parallel-approvals: askedBy "" is a conversation an unnamed bot
    // opened. The pinned card always knows its bot, and the line still shows.
    const pending: Pending = { ...approval("a2", 1), threadId: "work", askedBy: "" };
    await render([pending], []);
    expect(card()?.textContent).toContain("Asked by another bot");
  });

  it("#3414: names the member bot over a room's composer when a proposal's title does not", async () => {
    // a skill proposal's title ("Enable this learned skill") never names
    // the bot; in a room the composer has no bot of its own, so the card
    // must still say which member asks
    const quasar = { ...bot, id: "quasar", name: "Quasar" } as Bot;
    const message = {
      id: "s1", role: "bot", kind: "options", at: 1, text: "", from: { botId: "quasar", name: "Quasar", color: "teal" },
      card: {
        title: 'Enable skill "task-abort"?', subtitle: "Stop a task cleanly.", options: ["Enable", "Deny"], requestId: "skill-s1", tool: "stage_skill",
        ownerRule: { tool: "sagax:skill", scope: { action: "create", source: "review" }, description: "Keep the skills this bot learns from its conversations" },
        skillRequest: { version: 1, requestId: "skill-s1", botId: "quasar", threadId: "main", stagedId: "staged-s1", action: "create", name: "task-abort", gist: "Stop a task cleanly.", source: "learn:review", warnings: [], createdAt: 1 },
      },
    } as unknown as Message;
    const pending: Pending = { message, requestId: "skill-s1", tool: "stage_skill", detail: "Stop a task cleanly." };
    await render([pending], [], [], [], { member: quasar });
    const shown = card()!;
    expect(shown.querySelector('[data-pinned-body="approval"]')).not.toBeNull();
    expect(shown.textContent).toContain("Enable this learned skill");
    expect(shown.querySelector("[data-approval-asker]")?.textContent).toBe("Asked by Quasar");
    // the answers, Always allow included, are still all there
    expect(shown.querySelector("[data-always-allow]")).not.toBeNull();
    // a tool approval whose title already names the bot adds no second line
    await render([approval("a3", 2)], [], [], [], { member: quasar });
    expect(card()?.textContent).toMatch(/Quasar wants to/);
    expect(card()?.querySelector("[data-approval-asker]")).toBeNull();
  });

  it("folds to one line that still names who waits and for what, and never hides", async () => {
    await render([], [ask("q1", 1, "Do I pause the two webhooks for the migration tonight, or keep them running until Friday?")]);
    const fold = host.querySelector<HTMLButtonElement>("[data-pinned-fold]")!;
    await act(async () => { fold.click(); });
    expect(card()?.getAttribute("data-pinned-waiting")).toBe("collapsed");
    const line = host.querySelector("[data-pinned-folded-line]")!;
    expect(line.textContent).toContain("Orla is waiting for your answer: Do I pause the two webhooks");
    expect(line.textContent?.endsWith("…")).toBe(true);
    expect(host.querySelector("[data-ask-choice]")).toBeNull();
    await act(async () => { (line as HTMLButtonElement).click(); });
    expect(card()?.getAttribute("data-pinned-waiting")).toBe("open");
  });

  it("jumps to the original message in the conversation", async () => {
    await render([], [ask("q1", 1, "Jump?")]);
    const jump = host.querySelector<HTMLButtonElement>("[data-pinned-jump]")!;
    expect(jump.textContent).toBe("See in the conversation");
    await act(async () => { jump.click(); });
    expect(dispatched).toContainEqual({ type: "focusMessage", threadId: "main", messageId: "q1" });
  });

  it("reads in the conversation's language", async () => {
    await loadLocale("fr");
    await render([], [ask("q1", 1, "On y va ?")]);
    expect(host.querySelector("[data-pinned-title]")?.textContent).toBe("Orla attend ta réponse");
    expect(host.querySelector("[data-pinned-jump]")?.textContent).toBe("Voir dans la conversation");
  });

  it("shortens the folded text and prefers the question's words", () => {
    const short = pinnedItemText({ kind: "question", key: "k", at: 1, item: served(ask("q", 1, "Short?")), message: ask("q", 1, "Short?") });
    expect(short).toBe("Short?");
    const long = pinnedItemText({ kind: "question", key: "k", at: 1, item: served(ask("q", 1, "x".repeat(200))), message: ask("q", 1, "x".repeat(200)) });
    expect(long.length).toBeLessThanOrEqual(72);
    expect(long.endsWith("…")).toBe(true);
    expect(pinnedItemText({ kind: "approval", key: "k", at: 1, item: served(approval("a", 1).message), pending: approval("a", 1) })).toBe("Run a command");
  });
});

// #3438: an input request from handed-over work and a choice question of an
// earlier topic of the one conversation are pinned too, and leave once answered.
describe("the pinned card holds every kind and every topic (#3438)", () => {
  const inputRequest = (id: string, at: number, more: Record<string, unknown> = {}): Message =>
    ({ id, at, role: "bot", kind: "activity", text: "", tool: { name: "Kiro needs your input: Which site first?", ok: true }, from: { botId: "orla", name: "Orla", color: "violet" },
      inputRequest: { botId: "orla", threadId: "work-1", botName: "Orla", title: "Teammate work", question: "Which site first?", ...more } }) as unknown as Message;

  it("pins an input request from handed-over work as the standard card, and sends the answer to the waiting work", async () => {
    await render([], [], ([inputRequest("ir", 5)]));
    expect(card()?.getAttribute("data-pinned-waiting")).toBe("open");
    const body = host.querySelector("[data-pinned-body=request]")!;
    expect(body.textContent).toContain("Which site first?");
    // the standard card (QuestionSheet), never the plain box
    expect(body.querySelector("[data-question-sheet]")).not.toBeNull();
    expect(body.querySelector("textarea")?.closest("[data-question-sheet]")).not.toBeNull();
    const field = body.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(field, "North first");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await flush();
    const calls = (globalThis.fetch as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls;
    const sent = calls.find(([url]) => String(url).includes("/api/bots/orla/messages"));
    expect(sent).toBeDefined();
    expect(JSON.parse(String(sent![1].body))).toMatchObject({ text: "North first", threadId: "work-1" });
    // the server marks it answered: it leaves
    await render([], [], ([inputRequest("ir", 5, { answered: true })]));
    expect(card()).toBeNull();
  });

  it("pins a choice question asked two days ago in an earlier topic, oldest first, and jumps to it there", async () => {
    const old = ask("old-q", 1, "Keep both copies?");
    await render([], [], ([inputRequest("ir", 2 * 86_400_000)]), [{ threadId: "topic-1", messages: [old] }]);
    expect(host.textContent).toContain("1 of 2");
    expect(host.querySelector("[data-pinned-body=question]")?.textContent).toContain("Keep both copies?");
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-pinned-jump]")!.click(); });
    expect(dispatched).toContainEqual({ type: "focusMessage", threadId: "topic-1", messageId: "old-q" });
    // answered there: the topic no longer holds it, the input request moves up
    await render([], [], ([inputRequest("ir", 2 * 86_400_000)]), []);
    expect(host.textContent).not.toContain("1 of 2");
    expect(host.querySelector("[data-pinned-body=request]")).not.toBeNull();
  });

  // the server counts a live approval card of an earlier topic as "Waiting
  // for you": it is pinned with the rest, oldest first, decided in its own
  // topic, and leaves once decided
  it("pins an approval asked in an earlier topic, decides it there, and drops it once decided", async () => {
    const DAY = 86_400_000;
    const old = approval("old-ap", 1 * DAY).message;
    const topic = (card: Record<string, unknown> = {}) => ({ threadId: "topic-1", messages: [{ ...old, card: { ...old.card!, ...card } } as Message] });
    await render([], [ask("now-q", 2 * DAY, "And now?")], [], [topic()]);
    expect(host.querySelector("[data-approval-stepper]")?.textContent).toContain("1 of 2");
    expect(host.querySelector('[data-pinned-body="approval"]')).not.toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-pinned-jump]")!.click(); });
    expect(dispatched).toContainEqual({ type: "focusMessage", threadId: "topic-1", messageId: "old-ap" });
    const allow = [...host.querySelectorAll<HTMLButtonElement>('[data-pinned-body="approval"] button')].find((button) => button.textContent?.trim() === "Allow once" || button.textContent?.trim() === "Allow")!;
    await act(async () => { allow.click(); });
    await flush();
    expect(dispatched).toContainEqual(expect.objectContaining({ type: "decideRequest", threadId: "topic-1", requestId: "req-old-ap", behavior: "allow" }));
    // decided there: the topic no longer holds it, the question moves up
    await render([], [ask("now-q", 2 * DAY, "And now?")], [], [topic({ answered: "allow" })]);
    expect(host.querySelector("[data-approval-stepper]")).toBeNull();
    expect(host.querySelector('[data-pinned-body="question"]')?.textContent).toContain("And now?");
  });

  it("marks a hand-off's card handled against the bot that owns the conversation, not the bot whose work asks", async () => {
    const handoff = { id: "handoff", at: 5, role: "bot", kind: "text", text: "Kiro has a question for you", from: { botId: "kiro", name: "Kiro" },
      attention: { kind: "question", botId: "kiro", botName: "Kiro", threadId: "work-kiro", sourceMessageId: "src", items: [{ text: "Which site first?" }] } } as unknown as Message;
    await render([], [], ([handoff]));
    const field = host.querySelector<HTMLTextAreaElement>("[data-pinned-body=request] textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(field, "North first");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await flush();
    const calls = (globalThis.fetch as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls;
    const sent = calls.find(([url]) => String(url).includes("/api/bots/kiro/messages"));
    expect(JSON.parse(String(sent![1].body))).toMatchObject({ text: "North first", threadId: "work-kiro", sendId: expect.stringMatching(/^card-reply-/) });
    const handled = calls.find(([url]) => String(url).includes("/api/approvals/handled"));
    // #3543: settled as answered, so the work that got the words hears nothing more
    expect(JSON.parse(String(handled![1].body))).toEqual({ botId: "orla", threadId: "main", messageId: "handoff", answered: true, answer: "North first" });
  });
});

// #3471: every kind pinned over the composer has the one quiet skip at the
// end of its top row; a skip is never a deny, and the pinned card moves to
// the next item, never back to the first.
describe("the pinned card skips every kind (#3471)", () => {
  const skipButton = () => host.querySelector<HTMLButtonElement>("[data-pinned-waiting] [data-card-skip]");
  const calls = () => (globalThis.fetch as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls;

  it("skips a question by its request, never a deny", async () => {
    await render([], [ask("q1", 1, "Which one?")]);
    expect(skipButton()?.getAttribute("aria-label")).toBe("Skip this without answering");
    await act(async () => { skipButton()!.click(); });
    expect(dispatched).toContainEqual({ type: "skipCard", threadId: "main", requestId: "req-q1" });
    expect(dispatched.some((action) => (action as { type?: string }).type === "decideRequest")).toBe(false);
  });

  it("skips an approval as a skip, never a deny", async () => {
    await render([approval("a1", 1)], []);
    await act(async () => { skipButton()!.click(); });
    expect(dispatched).toContainEqual({ type: "skipCard", threadId: "main", requestId: "req-a1", tool: true });
  });

  // #5357: a member cannot skip an admin-approval; X only hides the pin.
  // The request keeps waiting for an admin and stays in the conversation.
  it("hides an admin-approval pin without skipping or denying (#5357)", async () => {
    const message = {
      id: "admin-1", role: "bot", kind: "options", at: 1, text: "",
      card: {
        requestId: "admin:src1", tool: "Bash", title: "Approval needed", subtitle: "attach file",
        toolInput: JSON.stringify({ path: "/tmp/a.json" }), options: ["Allow", "Deny"],
        requestType: "permission", adminApproval: true, adminReason: "host-tool",
      },
    } as unknown as Message;
    const pending: Pending = { message, requestId: "admin:src1", tool: "Bash", detail: "attach file" };
    await render([pending], []);
    expect(card()?.getAttribute("data-pinned-waiting")).toBe("open");
    expect(skipButton()?.getAttribute("aria-label")).toBe("Close");
    await act(async () => { skipButton()!.click(); });
    expect(card()).toBeNull();
    expect(dispatched.some((action) => (action as { type?: string }).type === "skipCard")).toBe(false);
    expect(dispatched.some((action) => (action as { type?: string }).type === "decideRequest")).toBe(false);
    expect(calls().some(([url]) => String(url).includes("/respond"))).toBe(false);
    // a later read of the same waiting list keeps it hidden (stillListed)
    await render([pending], []);
    expect(card()).toBeNull();
  });

  it("marks a report request done explicitly without sending an answer or skipping", async () => {
    const report = { id: "digest", at: 5, role: "bot", kind: "text", from: { botId: "orla" },
      attention: { kind: "question", botId: "orla", botName: "Orla", threadId: "work", sourceMessageId: "run:one",
        routineRunId: "one", items: [{ text: "Which folder?" }] } } as unknown as Message;
    await render([], [], [report]);
    expect(calls().some(([url]) => String(url).includes("/api/approvals/handled"))).toBe(false);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-report-done]")!.click(); });
    await flush();
    const done = calls().find(([url]) => String(url).includes("/api/approvals/handled"));
    expect(JSON.parse(String(done![1].body))).toEqual({ botId: "orla", threadId: "main", messageId: "digest" });
  });

  // #9817: with several requests open no card offers "done"; each keeps the
  // skip, so none is left without a way to close it
  it("offers done on neither of two open reports, and on the one left after a skip", async () => {
    const report = (id: string, at: number) => ({ id, at, role: "bot", kind: "text", from: { botId: "orla" },
      attention: { kind: "question", botId: "orla", botName: "Orla", threadId: "work", sourceMessageId: id,
        routineRunId: "one", items: [{ text: "Which folder?" }] } } as unknown as Message);
    await renderItems([served(report("older", 5), "earlier"), served(report("newer", 6), "earlier")]);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-waiting-group-toggle]")!.click(); });
    expect(host.querySelector("[data-report-done]")).toBeNull();
    const folded = host.querySelector("[data-waiting-folded]");
    await act(async () => { folded!.querySelector<HTMLButtonElement>("[data-card-skip]")!.click(); });
    await flush();
    await act(async () => { snapshot.current!.answered("earlier:attention:older"); });
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-report-done]")!.click(); });
    await flush();
    const handled = calls().filter(([url]) => String(url).includes("/api/approvals/handled"))
      .map(([, init]) => JSON.parse(String(init.body)));
    expect(handled).toEqual([
      { botId: "orla", threadId: "earlier", messageId: "older", skip: true },
      { botId: "orla", threadId: "earlier", messageId: "newer" },
    ]);
  });

  it("skips a question in words a routine run left, through the card's skip", async () => {
    const routine = { id: "rq", at: 5, role: "bot", kind: "text", text: "Orla has a question for you", from: { botId: "orla", name: "Orla" },
      attention: { kind: "question", botId: "orla", botName: "Orla", threadId: "run-1", sourceMessageId: "src", routineName: "Morning check", items: [{ text: "Close the ticket?" }] } } as unknown as Message;
    await render([], [], ([routine]));
    expect(skipButton()).not.toBeNull();
    await act(async () => { skipButton()!.click(); });
    await flush();
    const skipped = calls().find(([url]) => String(url).includes("/api/approvals/handled"));
    expect(JSON.parse(String(skipped![1].body))).toEqual({ botId: "orla", threadId: "main", messageId: "rq", skip: true });
    // folded at once in the store: the pinned card moves on
    expect(dispatched).toContainEqual(expect.objectContaining({ type: "messagePatched", threadId: "main", message: expect.objectContaining({ attention: expect.objectContaining({ closed: "skipped" }) }) }));
  });

  it("moves to the next item after a skip, not back to the first", async () => {
    const q1 = ask("q1", 1, "First question?");
    const q2 = ask("q2", 2, "Second question?");
    const q3 = ask("q3", 3, "Third question?");
    await render([], [q1, q2, q3]);
    await act(async () => { snapshot.current!.go(1); });
    expect(host.textContent).toContain("Second question?");
    await act(async () => { skipButton()!.click(); });
    expect(dispatched).toContainEqual({ type: "skipCard", threadId: "main", requestId: "req-q2" });
    // the server closes it: the one after it moves up into its place
    await render([], [q1, q3]);
    expect(host.textContent).toContain("Third question?");
    expect(host.querySelector("[data-approval-stepper]")?.textContent).toContain("2 of 2");
  });
});

// #3543: the pinned row draws the server's own items, even of a kind this
// app version does not know: its text, and its conversation opens.
describe("the pinned card draws the server's items (#3543)", () => {
  it("draws an item of a kind this app does not know with its text, and opens its conversation", async () => {
    const unknown: ServedWaitingItem = {
      ...served(ask("q-later", 1, "unused")), id: "later-kind:1", kind: "checklist" as unknown as ServedWaitingItem["kind"], threadId: "elsewhere", messageId: "m-later",
      title: "Sign the release checklist", text: "Sign the release checklist\n\nThree items left.", message: { id: "m-later", role: "bot", kind: "checklist", at: 1 } as unknown as Message,
    };
    await renderItems([unknown]);
    expect(card()?.getAttribute("data-pinned-waiting")).toBe("open");
    const body = host.querySelector('[data-pinned-body="other"]')!;
    expect(body.textContent).toContain("Orla is waiting for your answer");
    // M-20261119-045: its text whole, drawn as the bot's Markdown (one paragraph each)
    expect([...body.querySelectorAll("[data-pinned-text] p")].map((paragraph) => paragraph.textContent)).toEqual(["Sign the release checklist", "Three items left."]);
    // nothing to skip here: it is answered in its conversation
    expect(host.querySelector("[data-pinned-waiting] [data-card-skip]")).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-pinned-jump]")!.click(); });
    // the conversation is not one this app holds: it falls back to the bot, then lands on the message
    expect(dispatched).toContainEqual({ type: "focusMessage", threadId: "elsewhere", messageId: "m-later" });
    expect(dispatched.some((action) => (action as { type?: string }).type === "notice" || (action as { type?: string }).type === "revealThread")).toBe(true);
  });

  // #4440: a routine run's form stayed pinned eleven hours with its text and
  // no control (choices [], freeText, skippable). What the server allows is
  // always drawn: the field in words and the skip, and answering settles it.
  it("draws a form with no choice as a question in words, answers it and skips it", async () => {
    const form = (id: string): ServedWaitingItem => ({
      id: `form:${id}`, kind: "form", botId: "orla", botName: "Orla", threadId: "main", messageId: id, at: 1, ageMs: 0,
      title: "Tonight's drafts", text: "Tonight's drafts\n\nPost selected or Skip tonight", options: [], answerWith: "text", freeText: true, skippable: true,
      message: { id, role: "bot", kind: "widget", at: 1, text: "Tonight's drafts", widget: { v: 1, root: { type: "Card", id: "n1", children: [] } } } as unknown as Message,
    });
    const fetchMock = vi.mocked(fetch);
    await renderItems([form("m-form")]);
    const body = host.querySelector('[data-pinned-body="other"]')!;
    expect(body.textContent).toContain("Post selected or Skip tonight");
    const field = body.querySelector<HTMLTextAreaElement>("textarea[data-question-field]");
    expect(field).not.toBeNull();
    expect(host.querySelector("[data-pinned-waiting] [data-card-skip]")).not.toBeNull();
    // the person's words go to the bot, then the form is settled answered with them
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setValue.call(field, "Post the first one");
      field!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { body.querySelector<HTMLButtonElement>('button[aria-label="Send answer"]')!.click(); });
    await flush();
    const calls = fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: JSON.parse(String((init as RequestInit | undefined)?.body ?? "null")) }));
    expect(calls).toContainEqual({ url: expect.stringContaining("/api/bots/orla/messages"), body: expect.objectContaining({ text: "Post the first one", threadId: "main" }) });
    expect(calls).toContainEqual({ url: expect.stringContaining("/api/approvals/handled"), body: { botId: "orla", threadId: "main", messageId: "m-form", answered: true, answer: "Post the first one" } });
    expect(body.querySelector("[data-attention-answered]")).not.toBeNull();
    // the skip closes the next one through the same route
    fetchMock.mockClear();
    await renderItems([form("m-form-2")]);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-pinned-waiting] [data-card-skip]")!.click(); });
    await flush();
    expect(fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: JSON.parse(String((init as RequestInit | undefined)?.body ?? "null")) })))
      .toContainEqual({ url: expect.stringContaining("/api/approvals/handled"), body: { botId: "orla", threadId: "main", messageId: "m-form-2", skip: true } });
  });

  it("draws an item of a conversation the app has not loaded with that conversation's card", async () => {
    await renderItems([served(ask("q-far", 1, "Ship it tonight?"), "task-far")]);
    expect(host.querySelector('[data-pinned-body="question"]')?.textContent).toContain("Ship it tonight?");
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-pinned-jump]")!.click(); });
    expect(dispatched).toContainEqual({ type: "focusMessage", threadId: "task-far", messageId: "q-far" });
  });
});

// #4468: an answer of their own on the pinned card. D-20261206-088: Something
// else focuses the composer instead of opening a field on the card.
describe("the pinned card sends an answer of their own (#4468)", () => {
  const other = () => [...host.querySelectorAll<HTMLButtonElement>("[data-pinned-body=question] [data-ask-choice]")].find((row) => row.textContent?.trim().endsWith("Something else"))!;
  const decided = () => dispatched.filter((action) => (action as { type?: string }).type === "decideRequest") as Array<{ message: string }>;

  // D-20261206-088: Something else focuses the composer. The card field is gone.
  it("one question: Something else focuses the composer and opens no field", async () => {
    const wrap = document.createElement("div");
    wrap.setAttribute("data-tour", "composer");
    const composer = document.createElement("textarea");
    wrap.append(composer);
    document.body.append(wrap);
    await render([], [ask("q1", 1, "Which plan?", ["Free", "Pro"])]);
    await act(async () => { other().click(); });
    expect(host.querySelector("[data-pinned-body=question] textarea")).toBeNull();
    expect(document.activeElement).toBe(composer);
    expect(decided()).toHaveLength(0);
    wrap.remove();
  });

  it("a set: the composer answer moves on, and the last answer sends", async () => {
    // #7297: the send belongs to a real composer in the card's pane.
    const { takeQuestionOtherText } = await import("@/lib/question-other-take");
    const wrap = document.createElement("div");
    wrap.dataset.tour = "composer";
    const input = document.createElement("textarea");
    wrap.append(input);
    document.body.append(wrap);
    const questions = [
      { question: "Which plan?", header: "Plan", options: [{ label: "Free" }, { label: "Pro" }] },
      { question: "Which region?", header: "Region", options: [{ label: "East" }, { label: "West" }] },
    ];
    await render([], [ask("q2", 1, "Which plan?", [], { questionRequest: { version: 1, questions } })]);
    await act(async () => { other().click(); });
    expect(host.querySelector("[data-pinned-body=question] textarea")).toBeNull();
    await act(async () => { expect(takeQuestionOtherText(input, "main", undefined, "Enterprise")).toBe(true); });
    expect(decided()).toHaveLength(0);
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Region");
    await act(async () => { other().click(); });
    await act(async () => { expect(takeQuestionOtherText(input, "main", undefined, "North")).toBe(true); });
    expect(decided()).toHaveLength(1);
    expect(decided()[0]!.message).toContain("Enterprise");
    expect(decided()[0]!.message).toContain("North");
    wrap.remove();
  });
});


describe("the composer with inline approvals", () => {
  it.each([
    ["a thread the client does not know", "unlisted-thread", false, false],
    ["a message outside the loaded page", "main", false, false],
    ["a parallel task", "task-thread", true, false],
    ["a routine run", "routine-thread", false, true],
  ])("can answer from the reminder card for %s", async (_name, threadId, parallel, routine) => {
    const base = approval(`missing-${threadId}-${parallel}`, 1);
    const pending = parallel ? { ...base, threadId, parallelTitle: "Check the draft" } : base;
    const item = { ...served(base.message, threadId), ...(routine ? { routineName: "Daily reports" } : {}) };
    await renderItems([item], parallel ? [pending] : [], undefined, { taskHead: parallel ? pending : undefined });
    expect(card()).toBeNull();
    expect(host.querySelector("[data-approval-reminder]")).toBeNull();
    expect(host.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
    const allow = [...host.querySelectorAll<HTMLButtonElement>("[data-approval-fallback] [data-approval-actions] button")]
      .find((button) => button.textContent === "Allow once");
    expect(allow).toBeDefined();
    await act(async () => allow!.click());
    expect(dispatched).toContainEqual(expect.objectContaining({ type: "decideRequest", threadId, requestId: base.requestId, behavior: "allow" }));
    expect(host.querySelector("[data-approval-fallback]")).toBeNull();
  });

  it.each([true, false])("moves the controls to the page dock when the chat is inert (transcript within viewport: %s)", async (visible) => {
    viewport.visible = visible;
    const pending = approval("covered", 1);
    const items = [served(pending.message)];
    await renderItems(items, [], undefined, { transcript: pending });
    const card = host.querySelector<HTMLElement>("[data-chat-column] [data-inline-approval]")!;
    const scroll = vi.spyOn(card, "scrollIntoView");
    await renderItems(items, [], undefined, { transcript: pending, cover: true });
    expect(card.closest("[inert]")).not.toBeNull();
    expect(host.querySelector("[data-approval-reminder]")).toBeNull();
    const actions = host.querySelector("[data-page-panel] [data-approval-fallback] [data-approval-actions]");
    expect(actions).not.toBeNull();
    expect(host.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
    expect(scroll).not.toHaveBeenCalled();
    await renderItems(items, [], undefined, { transcript: pending });
    await flush();
    expect(Boolean(host.querySelector("[data-approval-fallback]"))).toBe(!visible);
    expect(host.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
  });

  it.each([true, false])("keeps one set of decision controls across two composers (transcript present: %s)", async (hasTranscript) => {
    viewport.visible = true;
    const pending = approval(`shared-${hasTranscript}`, 1);
    await renderItems([served(pending.message)], [], undefined, { taskComposer: true, transcript: hasTranscript ? pending : undefined });
    expect(host.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
    const allow = [...host.querySelectorAll<HTMLButtonElement>("[data-approval-actions] button")]
      .find((button) => button.textContent === "Allow once");
    await act(async () => allow!.click());
    expect(host.querySelector("[data-approval-actions]")).toBeNull();
    expect(dispatched.filter((action) => (action as { type?: string }).type === "decideRequest")).toEqual([
      expect.objectContaining({ threadId: "main", requestId: pending.requestId, behavior: "allow" }),
    ]);
  });

  it("offers one-time decisions for a fallback whose bot is absent from the store", async () => {
    const pending = approval("unloaded-bot", 1);
    pending.message.card!.allowKey = "library:read";
    await renderItems([served(pending.message, "other-thread", "unknown-bot")], [], undefined, {});
    const actions = host.querySelector("[data-approval-fallback] [data-approval-actions]");
    expect(actions?.textContent).toContain("Allow once");
    expect(actions?.textContent).toContain("Deny");
    expect(actions?.textContent).not.toContain("Always allow");
  });

  it("can cancel an admin-held turn whose bot is absent from the store", async () => {
    viewport.member = true;
    const pending = approval("admin-held", 1);
    pending.message.card!.adminApproval = true;
    await renderItems([served(pending.message, "other-thread", "unknown-bot")], [], undefined, {});
    const cancel = [...host.querySelectorAll<HTMLButtonElement>("[data-approval-fallback] button")]
      .find((button) => button.textContent === "Cancel turn");
    expect(cancel).toBeDefined();
    await act(async () => cancel!.click());
    expect(dispatched).toContainEqual({ type: "interrupt", threadId: "other-thread", botId: "unknown-bot" });
  });

  it("jumps to a task card rendered in the current view, then hides the reminder when the card is visible", async () => {
    const pending = { ...approval("parallel", 1), threadId: "task-thread" };
    const item = served(pending.message, "task-thread");
    await renderItems([item], [], undefined, { transcript: pending, taskHead: pending });
    const target = host.querySelector<HTMLElement>("[data-chat-column] [data-inline-approval]")!;
    const scroll = vi.spyOn(target.querySelector("[data-approval-buttons]")!, "scrollIntoView");
    expect(host.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-approval-reminder]")!.click());
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
    expect(document.activeElement).toBe(target);
    viewport.visible = true;
    window.dispatchEvent(new Event("scroll"));
    await renderItems([item], [], undefined, { transcript: pending, taskHead: pending });
    await flush();
    expect(host.querySelector("[data-approval-reminder]")).toBeNull();
    expect(host.querySelector("[data-approval-fallback]")).toBeNull();
    expect(host.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
  });
});

describe("alike waiting cards fold and stay open", () => {
  it("folds a strict repeat under the newer one, and answering the visible card leaves the other", async () => {
    // Reason: a rewording is a different question. A strict repeat still
    // folds, and answering the visible card does not answer the folded one.
    // Reason (seventh review of #7536): the repeat was written in capitals
    // with spaces around, and this test told the two cards apart by their
    // letter case. Text is compared as it is written now (an id "Ab" is not
    // "ab"), so the repeat is the same text and the test counts how many
    // times it is shown: once while the group is closed.
    const text = "Approve the time sheet of week 46?";
    const shown = () => (host.textContent ?? "").split(text).length - 1;
    const older = ask("old", 1, text, ["Approve", "Skip"]);
    const newer = ask("new", 2, text, ["Approve", "Skip"]);
    await render([], [older, newer]);
    expect(host.querySelector("[data-approval-stepper]")).toBeNull();
    expect(shown()).toBe(1);
    const toggle = host.querySelector<HTMLButtonElement>("[data-waiting-group-toggle]");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { toggle!.click(); });
    await flush();
    expect(host.querySelector("[data-waiting-folded]")?.textContent).toContain("time sheet of week 46");
    expect(shown()).toBe(2);
    const visible = [...host.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")]
      .find((button) => !button.closest("[data-waiting-folded]") && button.textContent?.includes("Approve"));
    expect(visible).toBeDefined();
    await act(async () => { visible!.click(); });
    await flush();
    const answers = dispatched.filter((action) => (action as { type?: string }).type === "decideRequest");
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ requestId: "req-new", behavior: "answer" });
    expect(host.textContent).toContain("time sheet of week 46");
    expect(host.querySelector("[data-waiting-group-toggle]")).toBeNull();
  });
});

// #9817: the conversation's only open request is marked done from its card.
describe("the only open request is marked done (#9817)", () => {
  const done = () => host.querySelector<HTMLButtonElement>("[data-report-done]");
  const skip = () => host.querySelector<HTMLButtonElement>("[data-pinned-waiting] [data-card-skip]");
  const calls = () => (globalThis.fetch as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls;
  const handoff = (id: string, at: number) => ({ id, at, role: "bot", kind: "text", from: { botId: "orla" },
    attention: { kind: "human", botId: "orla", botName: "Orla", threadId: "work", sourceMessageId: id,
      items: [{ text: `Check report ${id}` }] } } as unknown as Message);
  const parked = (id: string, at: number) => ({ id, at, role: "bot", kind: "activity", from: { botId: "orla", name: "Orla" },
    tool: { name: "needs input", ok: true },
    inputRequest: { botId: "orla", threadId: "work", botName: "Orla", question: "Which site?" } } as unknown as Message);

  it("closes a sole request and removes its wait, the card leaving at once", async () => {
    await render([], [], [handoff("one", 1)]);
    expect(done()?.textContent).toBe("Mark as handled");
    expect(skip()).not.toBeNull();
    await act(async () => { done()!.click(); });
    await flush();
    const sent = calls().filter(([url]) => String(url).includes("/api/approvals/handled"));
    expect(sent.map(([, init]) => JSON.parse(String(init.body)))).toEqual([{ botId: "orla", threadId: "main", messageId: "one" }]);
    expect(card()).toBeNull();
  });

  it("offers it on a parked question drawn from its input request row", async () => {
    await render([], [], [parked("row", 1)]);
    expect(done()).not.toBeNull();
  });

  // the card can be narrow in a wide window (bot panel open): the label goes
  // by the card's own width, and the title keeps a minimum beside the button
  it("keeps the title's room by the card's width, never the window's", async () => {
    await render([], [], [handoff("one", 1)]);
    const row = done()!.closest("[data-pinned-body] > div")!;
    expect(row.className).toContain("@container/pinrow");
    expect(row.querySelector("[data-pinned-title]")!.className).toContain("min-w-[7rem]");
    expect(done()!.querySelector("svg")!.getAttribute("class")).toContain("@[34rem]/pinrow:hidden");
    expect(done()!.querySelector("span")!.className).toContain("@[34rem]/pinrow:inline");
    // the jump's long label gives its room up the same way
    expect(row.querySelector("[data-pinned-jump] span")!.className).toContain("@[34rem]/pinrow:inline");
  });

  it("offers it on the folded card's one line too", async () => {
    await render([], [], [handoff("one", 1)]);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-pinned-fold]")!.click(); });
    expect(done()).not.toBeNull();
  });

  it("is not offered with two open requests, of the same kind or not", async () => {
    await render([], [], [handoff("one", 1), handoff("two", 2)]);
    expect(done()).toBeNull();
    await render([], [ask("q1", 1, "Which one?")], [handoff("one", 2)]);
    await act(async () => { snapshot.current!.go(1); });
    expect(host.textContent).toContain("Check report one");
    expect(done()).toBeNull();
    await render([approval("a1", 2)], [], [handoff("one", 1)]);
    expect(host.textContent).toContain("Check report one");
    expect(done()).toBeNull();
  });

  it("is not offered for a sole question or approval, which need their answer", async () => {
    await render([], [ask("q1", 1, "Which one?")]);
    expect(done()).toBeNull();
    await render([approval("a1", 1)], []);
    expect(done()).toBeNull();
  });

  it("hidden from Customize, it gives the report its skip back", async () => {
    const report = { id: "digest", at: 5, role: "bot", kind: "text", from: { botId: "orla" },
      attention: { kind: "question", botId: "orla", botName: "Orla", threadId: "work", sourceMessageId: "run:one",
        routineRunId: "one", items: [{ text: "Which folder?" }] } } as unknown as Message;
    await render([], [], [report]);
    expect(done()?.closest("[data-ui-movable]")?.getAttribute("data-ui-zone")).toBe("waitingActions");
    expect(skip()).toBeNull();
    const layout = getUiLayout();
    try {
      await act(async () => { setUiLayout({ ...layout, zones: { ...layout.zones, waitingActions: { order: ["done"], hidden: ["done"] } } }); });
      expect(done()).toBeNull();
      expect(skip()).not.toBeNull();
    } finally {
      await act(async () => { setUiLayout(layout); });
    }
  });
});
