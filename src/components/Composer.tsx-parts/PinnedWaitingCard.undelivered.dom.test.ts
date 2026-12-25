// @vitest-environment happy-dom
// #10167: a multiple choice sent while offline. The pinned card drops the item
// while the answer is on its way and draws it again when the send fails: the
// card that comes back keeps every checked choice and says it did not go.
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import type { Bot, Message } from "@/state/store";
import type { ServedWaitingItem } from "../../../shared/waiting-items";
import { PinnedWaitingCard, usePinnedWaiting } from "./PinnedWaitingCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { BotEditorStore, initialState } = await import("@/state/store");

const bot = { id: "orla", name: "Orla", color: "violet", threadId: "main", messages: [], tasks: [] } as unknown as Bot;
const question = {
  id: "m-q", role: "bot", kind: "options", at: 1, text: "", from: { botId: "orla", name: "Orla", color: "violet" },
  card: {
    title: "", subtitle: "", options: [], requestId: "req-q", requestType: "question",
    questionRequest: { version: 1, questions: [{ question: "Which checks do I run?", multiSelect: true, options: [{ label: "Lint" }, { label: "Unit tests" }, { label: "Docs" }] }] },
  },
} as unknown as Message;
const item: ServedWaitingItem = { id: "req-q", kind: "question", botId: "orla", botName: "Orla", threadId: "main", messageId: "m-q", at: 1, ageMs: 0, title: "", text: "", options: [], answerWith: "text", freeText: true, skippable: true, message: question };

let host: HTMLDivElement;
let root: Root;
let fail: (() => void) | undefined;

/** The part of the store the pinned card reads: a settled card patches its
 * message, a send keeps its error callback for the test to fire. */
function App() {
  const [message, setMessage] = useState(question);
  const value = {
    state: { ...initialState, bots: [bot], instances: [] },
    dispatch: (action: { type?: string; patch?: object; onError?: (why: string) => void }) => {
      if (action.type === "cardSettled") setMessage((current) => ({ ...current, card: { ...current.card!, ...action.patch } } as Message));
      if (action.type === "decideRequest") fail = () => action.onError!("offline");
    },
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
  };
  return createElement(BotEditorStore, { value: value as never, children: createElement(Pinned, { message }) });
}

function Pinned({ message }: { message: Message }) {
  const pinned = usePinnedWaiting([item], "main", [message], []);
  return createElement(PinnedWaitingCard, { pinned, threadId: "main", bot, botFor: () => bot, nameFor: () => "Orla", onCancelTurn: () => {} });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
// a refused answer is kept in the tab for the card that returns: not for the next test
afterEach(() => { act(() => root.unmount()); host.remove(); fail = undefined; sessionStorage.clear(); });

const boxes = () => [...host.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];

it("keeps the checked choices and says so when the answer does not go through", async () => {
  await act(async () => { root.render(createElement(App)); });
  await act(async () => { boxes()[0]!.click(); });
  await act(async () => { boxes()[2]!.click(); });
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-sheet-send]")!.click(); });
  expect(boxes()).toHaveLength(0); // off the pinned card while it is on its way
  await act(async () => { fail!(); });
  expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "false", "true", "false"]);
  expect(host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
});

// #10629: on a 320 by 568 screen the rows scroll under the foot that holds the
// words, the failure and the send, so the foot itself says what is checked
it("says beside the send how many choices are checked, and nothing with none", async () => {
  await act(async () => { root.render(createElement(App)); });
  const note = () => host.querySelector("[data-question-foot] [data-sheet-send-note]")?.textContent;
  expect(note()).toBeUndefined();
  await act(async () => { boxes()[0]!.click(); });
  await act(async () => { boxes()[2]!.click(); });
  expect(note()).toBe("2 of 4 selected");
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-sheet-send]")!.click(); });
  await act(async () => { fail!(); });
  expect(note()).toBe("2 of 4 selected");
  await act(async () => { boxes()[0]!.click(); });
  await act(async () => { boxes()[2]!.click(); });
  expect(note()).toBeUndefined();
});
