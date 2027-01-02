// @vitest-environment happy-dom
// #4489 and #4519: a choice on the bot's own card resumes its turn, so the
// working line comes on at the click. A routine fix card's choice (Open the
// routine, Run a check, Pause) is the server's own card: it starts no turn,
// so the bot must never be left "working".
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, type Message, type useStore } from "@/state/store";
import { initialState, type Action, type AppState, type Bot } from "@/state/store/model";
import { reducer } from "@/state/store/reducer";
import { servedWaitingItems, waitingEntriesFrom } from "../../shared/waiting-items";
import type { AskQuestion } from "../../shared/ask-question";
import { QuestionCard } from "./QuestionCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPEN = "Open the routine";
const fix: AskQuestion = { question: "Mail triage needs a fix", options: [{ label: OPEN }, { label: "Pause" }] };
const plan: AskQuestion = { question: "Which plan?", options: [{ label: "Free" }, { label: "Pro" }] };

let host: HTMLDivElement;
let root: Root;
let state: AppState;
const dispatch = vi.fn((action: Action) => { state = reducer(state, action); });

function card(question: AskQuestion, askKey?: string): Message {
  return {
    id: "m1", role: "bot", kind: "options", at: 1,
    card: { title: "", subtitle: question.question, options: [], requestId: "req-1", ...(askKey ? { askKey } : {}), questionRequest: { version: 1, questions: [question] } },
  } as unknown as Message;
}

function mount(message: Message) {
  const bot = {
    id: "a", threadId: "t1", mainThreadId: "t1", name: "Dev", title: "", description: "", color: "green",
    notifications: true, unread: false, busy: false, activity: "idle", hasMore: false,
    messages: [message], modelSelection: { instanceId: "x", model: "m" },
  } as unknown as Bot;
  state = { ...initialState, hydrated: true, bots: [bot], selectedId: "a", activeView: "chat" } as AppState;
  const store = { state, dispatch } as unknown as ReturnType<typeof useStore>;
  act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(QuestionCard, { threadId: "t1", bot: { name: "Dev" }, message }) })));
}

const pick = (label: string) => Array.from(host.querySelectorAll("button")).find((element) => {
  const text = element.textContent?.trim() ?? "";
  return text === label || (element.hasAttribute("data-ask-choice") && text.slice(1) === label);
})!;
const activity = () => state.bots[0]!.activity;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  dispatch.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a choice and the working line", () => {
  it("leaves the bot not working after a routine fix card's choice", () => {
    mount(card(fix, "routine-problem:rt-7"));
    act(() => pick(OPEN).click());
    const decide = dispatch.mock.calls.map((call) => call[0]).find((action) => action.type === "decideRequest");
    expect(decide).toBeDefined();
    expect(decide).not.toHaveProperty("resumes");
    expect(activity()).not.toBe("working");
    expect(state.bots[0]!.messages[0]!.card?.answered).toBe("answer");
  });

  it("shows the bot working at the click on its own card's choice", () => {
    mount(card(plan));
    act(() => pick("Pro").click());
    expect(dispatch.mock.calls.map((call) => call[0]).find((action) => action.type === "decideRequest")).toMatchObject({ resumes: true });
    expect(activity()).toBe("working");
  });

  it("leaves the bot not working when a fix card's choice is answered from the chat card", () => {
    mount(card(fix, "routine-problem:rt-7"));
    state = reducer(state, { type: "answerCard", botId: "a", messageId: "m1", answer: OPEN, threadId: "t1" } as Action);
    expect(activity()).not.toBe("working");
  });

  it("puts the turn back to waiting when the answer never reached the server", () => {
    mount(card(plan));
    state = reducer(state, { type: "decideRequest", threadId: "t1", requestId: "req-1", behavior: "allow", settle: { answered: "allow" }, resumes: true } as Action);
    expect(activity()).toBe("working");
    state = reducer(state, { type: "decideFailed", threadId: "t1", requestId: "req-1", settle: { answered: undefined }, resumes: true } as Action);
    expect(activity()).toBe("waiting-on-you");
    expect(state.bots[0]!.messages[0]!.card?.answered).toBeUndefined();
    state = reducer(state, { type: "dismissCard", botId: "a", messageId: "m1" } as Action);
    expect(activity()).not.toBe("waiting-on-you");
  });

  it("shows the inline choices again when the store rolls back a refused X", () => {
    const message = card(plan);
    mount(message);
    act(() => host.querySelector<HTMLButtonElement>("[data-card-skip]")!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "skipCard", threadId: "t1", requestId: "req-1" });
    mount({ ...message, card: { ...message.card!, answered: "skipped", skipped: true } });
    expect(host.querySelector("[data-card-skip]")).toBeNull();
    mount(message);
    expect(host.querySelector("[data-card-skip]")).not.toBeNull();
    expect(pick("Pro")).toBeDefined();
  });

  it.each(["skip", "typed", "deny"])("restores a refused %s without a resume flag", (kind) => {
    mount(card(plan));
    const waitingOn = { threadId: "t1", messageId: "m1", text: "Which plan?" };
    Object.assign(state.bots[0]!, { activity: "waiting-on-you", busy: true, waitingOn });
    const target = { threadId: "t1", requestId: "req-1" };
    state = reducer(state, { type: "cardSettled", ...target, patch: kind === "skip"
      ? { answered: "skipped", skipped: true } : kind === "typed" ? { answered: "answer", answeredText: "Pro" } : { answered: "deny" } });
    state = reducer(state, kind === "deny"
      ? { type: "decideFailed", ...target, settle: { answered: undefined } }
      : { type: "cardSettled", ...target, patch: { answered: undefined, skipped: undefined, answeredText: undefined } });
    expect(state.bots[0]).toMatchObject({ activity: "waiting-on-you", busy: true, waitingOn });
  });

  it.each(["working", "waiting-on-you"] as const)("keeps another thread %s when the last local card closes", (other) => {
    mount(card(plan));
    Object.assign(state.bots[0]!, { busy: true, activity: "waiting-on-you", tasks: [
      { threadId: "t1", busy: true, activity: "waiting-on-you" }, { threadId: "t2", busy: true, activity: other },
    ] });
    state = reducer(state, { type: "dismissCard", botId: "a", messageId: "m1" });
    expect(state.bots[0]).toMatchObject({ activity: other, busy: true });
    expect(state.bots[0]!.tasks![0]).toMatchObject({ activity: "idle", busy: false });
  });

  it("does not resume past a second open question", () => {
    mount(card(plan));
    const bot = state.bots[0]!;
    bot.messages.push({ ...card(plan), id: "m2", card: { ...bot.messages[0]!.card!, requestId: "req-2" } });
    state = reducer(state, { type: "decideFailed", threadId: "t1", requestId: "req-1", resumes: true });
    state = reducer(state, { type: "decideRequest", threadId: "t1", requestId: "req-1", behavior: "answer", settle: { answered: "answer" }, resumes: true });
    expect(activity()).toBe("waiting-on-you");
  });

  it("keeps waiting until the last question closes", () => {
    mount(card(plan));
    const bot = state.bots[0]!;
    bot.messages.push({ ...card(plan), id: "m2", card: { ...bot.messages[0]!.card!, requestId: "req-2" } });
    state = reducer(state, { type: "decideFailed", threadId: "t1", requestId: "req-1", resumes: true });
    state = reducer(state, { type: "cardSettled", threadId: "t1", requestId: "req-1", patch: { dismissed: true } });
    expect(activity()).toBe("waiting-on-you");
    state = reducer(state, { type: "cardSettled", threadId: "t1", requestId: "req-2", patch: { answered: "Pro" } });
    expect(activity()).not.toBe("waiting-on-you");
  });
});

it("restores a non-busy wait when a skip is refused after restart", () => {
  mount(card(plan));
  Object.assign(state.bots[0]!, { activity: "waiting-on-you", busy: false });
  const target = { type: "cardSettled", threadId: "t1", requestId: "req-1" } as const;
  state = reducer(state, { ...target, patch: { answered: "skipped", skipped: true } });
  state = reducer(state, { ...target, patch: { answered: undefined, skipped: undefined } });
  expect(state.bots[0]).toMatchObject({ activity: "waiting-on-you", busy: false });
});

it.each([{ answered: "skipped", skipped: true }, { answered: "answer", answeredText: "Pro" }])("continues a live question immediately on $answered", patch => {
  mount(card(plan));
  Object.assign(state.bots[0]!, { activity: "waiting-on-you", busy: true });
  state = reducer(state, { type: "cardSettled", threadId: "t1", requestId: "req-1", patch });
  expect(activity()).toBe("working");
});

it.each([true, false])("skips the newest question with an older open request outside the page: %s", older => {
  mount(card(plan));
  Object.assign(state.bots[0]!, { activity: "waiting-on-you", busy: true, hasMore: true,
    waitingOn: { threadId: "t1", messageId: "m1", text: plan.question } });
  const items = servedWaitingItems(waitingEntriesFrom((older ? [0, 1] : [1]).map(at => {
    const requestId = `req-${at}`;
    const messageId = `m${at}`;
    const question = card(at ? plan : { ...plan, question: "Which site?" });
    return {
      key: `t1:${requestId}`, threadId: "t1", requestId, messageId, botId: "a", botName: "Dev",
      at, scope: "mine", kind: "question", decidable: true, bulk: "question",
      message: { ...question, id: messageId, at, card: { ...question.card, requestId } },
    };
  }), 2));
  state = reducer(state, { type: "waitingRequests", botId: "a", items });
  state = reducer(state, { type: "cardSettled", threadId: "t1", requestId: "req-1", patch: { answered: "skipped", skipped: true } });
  expect(activity()).toBe(older ? "waiting-on-you" : "working");
  if (older) expect(state.bots[0]!.waitingOn).toEqual({ threadId: "t1", messageId: "m0", text: "Which site?" });
});

it("restores a resting bot when Deny is refused after restart", () => {
  mount(card(plan));
  Object.assign(state.bots[0]!, { activity: "waiting-on-you", busy: false });
  const target = { threadId: "t1", requestId: "req-1", resumes: true };
  state = reducer(state, { type: "decideRequest", ...target, behavior: "deny", settle: { answered: "deny" } });
  state = reducer(state, { type: "decideFailed", ...target, settle: { answered: undefined } });
  expect(state.bots[0]).toMatchObject({ activity: "waiting-on-you", busy: false });
});

it("restores an idle tool approval after a refused Deny", () => {
  mount(card(plan));
  const message = state.bots[0]!.messages[0]!;
  message.card = { ...message.card!, questionRequest: undefined, tool: "Read" };
  const target = { threadId: "t1", requestId: "req-1", resumes: true };
  state = reducer(state, { type: "decideRequest", ...target, behavior: "deny", settle: { answered: "deny" } });
  state = reducer(state, { type: "decideFailed", ...target, settle: { answered: undefined } });
  expect(state.bots[0]).toMatchObject({ activity: "idle", busy: false });
});
