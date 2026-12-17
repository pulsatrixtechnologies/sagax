// @vitest-environment happy-dom
// M-20261216-012, lot L2b: with "Show follow-up suggestions in the message
// box" off, nothing changes: the chips stay under the reply and no suggestion
// appears in the box. With it on, the chips leave the conversation and the
// empty box shows the newest finished reply's first suggestion in grey, with
// the 1/N counter and the arrows; Tab or a click puts it in the box for
// editing, never sends it (D-20261216-035, D-20261216-036).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commitDraftText, currentDraftText } from "@/lib/drafts";
import { PERSONALIZE_PREFERENCES } from "@/lib/personalize-preferences";
import { FollowUpComposer } from "@/lib/follow-up-composer";
import type { Message } from "@/state/store";
import { ComposerSuggestion, type ComposerSuggestionController } from "./ComposerSuggestion";
import { WidgetSuggestions } from "../widget/WidgetSuggestions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const switchChoice = PERSONALIZE_PREFERENCES.find((entry) => entry.id === "composerSuggestions")!.choice;

const choices = ["Log the 30 minutes on the ticket", "Close the ticket", "Tell the client it's fixed"];
const ask: Message = { id: "ask", role: "user", kind: "text", at: 1, parentId: null, text: "How is it going?" };
const reply = (id: string): Message => ({
  id, role: "bot", kind: "text", at: 2, parentId: "ask", turnId: `turn-${id}`, turnTerminal: true,
  turnSucceeded: true, followUpSuggestions: choices, text: "All set.",
});

const DRAFT = "bot:scout:t1";
let host: HTMLDivElement;
let root: Root;
let field: HTMLTextAreaElement;
let controller: { current: ComposerSuggestionController | null };

beforeEach(() => {
  localStorage.clear();
  switchChoice.set("off");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  field = document.createElement("textarea");
  host.append(field);
  controller = { current: null };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  commitDraftText(DRAFT, "");
});

const overlay = () => host.querySelector("[data-composer-suggestion]");
const shownText = () => host.querySelector<HTMLElement>("[data-suggestion-text]")?.textContent ?? null;
const counter = () => host.querySelector("[data-suggestion-count]")?.textContent ?? null;
const arrow = (name: "previous" | "next") => host.querySelector<HTMLButtonElement>(`[data-suggestion-${name}]`);
const press = (element: HTMLElement) => act(() => { element.click(); });
const typeText = (text: string) => act(() => { commitDraftText(DRAFT, text); });

function mount(messages: readonly Message[], unavailable = false) {
  act(() => root.render(createElement(ComposerSuggestion, {
    draftId: DRAFT, messages, unavailable, inputRef: { current: field }, controllerRef: controller,
  })));
}

function mountChips(message: Message) {
  const send = vi.fn();
  act(() => root.render(createElement(FollowUpComposer.Provider,
    { value: { replyId: message.id, conversation: DRAFT, send } },
    createElement(WidgetSuggestions, { reply: message }),
  )));
  return send;
}

it("off: the chips stay under the reply and the box shows no suggestion", () => {
  switchChoice.set("off");
  const message = reply("r1");
  mountChips(message);
  expect(host.querySelector(".follow-up-choices")).toBeTruthy();
  mount([ask, message]);
  expect(overlay()).toBeNull();
  expect(controller.current).toBeNull();
});

it("on: the chips leave the conversation", () => {
  switchChoice.set("on");
  mountChips(reply("r1"));
  expect(host.querySelector(".follow-up-choices")).toBeNull();
});

it("on: the empty box shows the first suggestion with its counter", () => {
  switchChoice.set("on");
  mount([ask, reply("r1")]);
  expect(shownText()).toBe(choices[0]);
  expect(counter()).toBe(`1/${choices.length}`);
  expect(overlay()?.querySelector("[aria-describedby]")?.textContent ?? "").toContain(choices[0] ?? "");
});

it("the arrows step through the choices and stop at the ends", () => {
  switchChoice.set("on");
  mount([ask, reply("r1")]);
  press(arrow("next")!);
  expect(shownText()).toBe(choices[1]);
  expect(counter()).toBe("2/3");
  press(arrow("next")!);
  expect(shownText()).toBe(choices[2]);
  press(arrow("next")!);
  expect(counter()).toBe("3/3");
  press(arrow("previous")!);
  expect(shownText()).toBe(choices[1]);
});

it("a click puts the suggestion in the box for editing, without sending", () => {
  switchChoice.set("on");
  mount([ask, reply("r1")]);
  // in the app the field shows the draft through its subscription during the
  // fill; here the value stands in for that sync so the caret has words to
  // sit at the end of
  field.value = choices[0]!;
  press(host.querySelector<HTMLButtonElement>("[data-suggestion-text]")!);
  expect(currentDraftText(DRAFT)).toBe(choices[0]);
  expect(field.selectionEnd).toBe(choices[0]!.length);
  expect(overlay()).toBeNull();
  expect(host.querySelector("[role=status]")?.textContent ?? "").toContain(choices[0] ?? "");
});

it("Tab through the controller fills the box and never sends", () => {
  switchChoice.set("on");
  mount([ask, reply("r1")]);
  expect(controller.current?.fill()).toBe(true);
  expect(currentDraftText(DRAFT)).toBe(choices[0]);
  // the box now holds words, so the suggestion hides; emptying brings it back
  typeText("");
  press(arrow("next")!);
  expect(controller.current?.fill()).toBe(true);
  expect(currentDraftText(DRAFT)).toBe(choices[1]);
});

it("a typed letter hides it and emptying the box brings it back", () => {
  switchChoice.set("on");
  mount([ask, reply("r1")]);
  typeText("L");
  expect(overlay()).toBeNull();
  typeText("");
  expect(shownText()).toBe(choices[0]);
});

it("nothing while suggestions cannot apply, like an approval", () => {
  switchChoice.set("on");
  mount([ask, reply("r1")], true);
  expect(overlay()).toBeNull();
});

it("nothing once the person sent their own message", () => {
  switchChoice.set("on");
  mount([ask, reply("r1"), { ...ask, id: "ask2", at: 3, text: "Mine." }]);
  expect(overlay()).toBeNull();
});

it("Escape hides it for that reply and a newer reply shows again", () => {
  switchChoice.set("on");
  mount([ask, reply("r1")]);
  act(() => { expect(controller.current?.dismiss()).toBe(true); });
  expect(overlay()).toBeNull();
  expect(controller.current).toBeNull();
  mount([ask, reply("r1"), { ...ask, id: "ask2", at: 3, text: "Again." }, reply("r2")]);
  expect(shownText()).toBe(choices[0]);
});