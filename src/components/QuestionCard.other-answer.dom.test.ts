// @vitest-environment happy-dom
// #4468: an answer of their own ("Other", or a question with nothing to
// pick) sends from its field: Enter and the arrow both work as soon as the
// field holds text. In a set, the field's Enter and arrow answer that
// question and move on to the next one still owed, the way a pick does; the
// last one sends the set. Never a dead Enter or a greyed arrow that only
// comes back after switching tabs.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, type Message, type useStore } from "@/state/store";
import type { AskQuestion } from "../../shared/ask-question";
import { takeQuestionOtherText } from "@/lib/question-other-take";
import { QuestionCard } from "./QuestionCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plan: AskQuestion = { question: "Which plan?", header: "Plan", options: [{ label: "Free" }, { label: "Pro" }] };
const region: AskQuestion = { question: "Which region?", header: "Region", options: [{ label: "East" }, { label: "West" }] };
const name: AskQuestion = { question: "What should the repository be called?", header: "Name", options: [] };
const owner: AskQuestion = { question: "Who owns it?", header: "Owner", options: [] };

let host: HTMLDivElement;
let root: Root;
let composer: HTMLTextAreaElement;
const dispatch = vi.fn();
const decides = () => dispatch.mock.calls.map((call) => call[0]).filter((action) => action.type === "decideRequest");

function mount(questions: AskQuestion[]) {
  const message = {
    id: "m1", role: "bot", kind: "options", at: 1,
    card: { title: "Your bot has a question", subtitle: questions[0]!.question, options: [], requestId: "req-1", questionRequest: { version: 1, questions } },
  } as unknown as Message;
  const store = { state: {}, dispatch } as unknown as ReturnType<typeof useStore>;
  act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(QuestionCard, { threadId: "t1", bot: { name: "Dev" }, message }) })));
}

const row = (label: string) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")).find((element) => element.textContent?.trim().slice(1) === label)!;
const tab = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((element) => element.textContent?.trim() === label)!;
const field = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
const arrow = () => field().parentElement!.querySelector<HTMLButtonElement>("button")!;
const selectedTab = () => host.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim();

function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function enter() {
  act(() => {
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  const wrap = document.createElement("div");
  wrap.setAttribute("data-tour", "composer");
  composer = document.createElement("textarea");
  wrap.append(composer);
  document.body.appendChild(wrap);
  root = createRoot(host);
  dispatch.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  composer.parentElement?.remove();
});

describe("an answer of their own sends from its field (#4468)", () => {
  // D-20261206-088: Something else puts the caret in the composer. The card
  // does not open a field. A set keeps its tabs; the next composer send fills
  // that question. A question with no options still uses its own field.
  it("one question with options: Something else focuses the composer and opens no field", () => {
    mount([plan]);
    const choice = row("Something else");
    expect(choice.querySelector("span.block")?.className).toContain("text-ink/45");
    act(() => choice.click());
    expect(host.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(composer);
    expect(decides()).toHaveLength(0);
  });

  it("a set: Something else focuses the composer, and the next send answers that question then the last", () => {
    mount([plan, region]);
    expect(host.querySelector("[role=tablist]")).not.toBeNull();
    act(() => row("Something else").click());
    expect(host.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(composer);
    act(() => { expect(takeQuestionOtherText("Enterprise")).toBe(true); });
    expect(decides()).toHaveLength(0);
    expect(selectedTab()).toBe("Region");
    expect(host.textContent).toContain("1 of 2 answered");
    act(() => row("Something else").click());
    act(() => { expect(takeQuestionOtherText("North")).toBe(true); });
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("Enterprise");
    expect(decides()[0]!.message).toContain("North");
  });

  it("a set: a composer answer on the first question moves on, then a pick sends", () => {
    mount([plan, region]);
    act(() => row("Something else").click());
    act(() => { takeQuestionOtherText("Enterprise"); });
    expect(decides()).toHaveLength(0);
    expect(selectedTab()).toBe("Region");
    act(() => row("East").click());
    act(() => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "Submit answers")!.click());
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("Enterprise");
    expect(decides()[0]!.message).toContain("East");
  });

  it("a set: a preset pick replaces the armed send, the next composer words are their own", () => {
    mount([plan, region]);
    act(() => row("Something else").click());
    // back to a preset answer: the card moves on, the armed send goes with it
    act(() => row("Pro").click());
    expect(selectedTab()).toBe("Region");
    expect(takeQuestionOtherText("Enterprise")).toBe(false);
    // the next composer send is not eaten by the settled card
    expect(takeQuestionOtherText("hello there")).toBe(false);
  });

  it("a settled card never eats the composer: the card answered elsewhere disarms it", () => {
    mount([plan, region]);
    act(() => row("Something else").click());
    const message = {
      id: "m1", role: "bot", kind: "options", at: 1,
      card: { title: "", subtitle: "", options: [], requestId: "req-1", answered: "answer", questionRequest: { version: 1, questions: [plan, region] } },
    } as unknown as Message;
    const store = { state: {}, dispatch } as unknown as ReturnType<typeof useStore>;
    act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(QuestionCard, { threadId: "t1", bot: { name: "Dev" }, message }) })));
    expect(host.querySelector("textarea")).toBeNull();
    expect(takeQuestionOtherText("hello there")).toBe(false);
  });

  it("a set answered elsewhere first: the composer answer on the last question owed sends at once", () => {
    mount([plan, region]);
    act(() => tab("Region").click());
    act(() => row("West").click());
    expect(selectedTab()).toBe("Plan");
    act(() => row("Something else").click());
    act(() => { takeQuestionOtherText("Enterprise"); });
    expect(decides()).toHaveLength(1);
  });

  it("a set of questions in words only: Enter answers each in turn and the last sends", () => {
    mount([name, owner]);
    type("omb-preview");
    expect(arrow().disabled).toBe(false);
    enter();
    expect(decides()).toHaveLength(0);
    expect(selectedTab()).toBe("Owner");
    type("Ops");
    enter();
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("omb-preview");
    expect(decides()[0]!.message).toContain("Ops");
  });

  it("a card in words only: Enter sends, the arrow too", () => {
    mount([name]);
    type("omb-preview");
    expect(arrow().disabled).toBe(false);
    act(() => arrow().click());
    expect(decides()).toHaveLength(1);
  });
});
