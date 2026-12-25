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
import type { PinnedItem } from "@/lib/pending-question";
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

// #7297: Send now has to identify its own composer, even without a pin.
const take = (text: string) => takeQuestionOtherText(composer, "t1", undefined, text);

function mount(questions: AskQuestion[], requestId = "req-1") {
  const message = {
    id: "m1", role: "bot", kind: "options", at: 1,
    card: { title: "Your bot has a question", subtitle: questions[0]!.question, options: [], requestId, questionRequest: { version: 1, questions } },
  } as unknown as Message;
  const store = { state: {}, dispatch } as unknown as ReturnType<typeof useStore>;
  act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(QuestionCard, { threadId: "t1", bot: { name: "Dev" }, message }) })));
}

const row = (label: string) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")).find((element) => element.textContent?.trim().slice(element.getAttribute("role") === "checkbox" ? 0 : 1) === label)!;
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
  // #10167: an unsent draft is kept per request; each test starts without one
  globalThis.sessionStorage?.clear();
  act(() => root.unmount());
  host.remove();
  composer.parentElement?.remove();
});

describe("Something else without a composer", () => {
  beforeEach(() => { composer.parentElement!.remove(); });

  it("focuses the local field and sends a single answer on Enter", () => {
    mount([plan]);
    act(() => row("Something else").click());
    expect(field()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    expect(row("Something else").getAttribute("aria-label")).toBe("Something else");
    type("Enterprise");
    enter();
    expect(decides()).toMatchObject([{ message: expect.stringContaining("Enterprise") }]);
  });

  it("sends checked choices with the typed answer from the arrow", () => {
    mount([{ ...plan, multiSelect: true }]);
    act(() => row("Pro").click());
    act(() => row("Something else").click());
    expect(field()).not.toBeNull();
    type("Enterprise");
    act(() => arrow().click());
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("Pro");
    expect(decides()[0]!.message).toContain("Enterprise");
  });

  it("opens the field per question and sends the completed set once", () => {
    mount([plan, region]);
    act(() => row("Something else").click());
    expect(field()).not.toBeNull();
    type("Enterprise");
    enter();
    expect(selectedTab()).toBe("Region");
    expect(field()).toBeNull();
    expect(decides()).toHaveLength(0);
    act(() => row("Something else").click());
    type("North");
    enter();
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("Enterprise");
    expect(decides()[0]!.message).toContain("North");
  });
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

  it("keeps focus and Send in the originating split even with identical thread ids", () => {
    const left = document.createElement("div");
    const right = document.createElement("div");
    left.dataset.splitLeaf = "left";
    right.dataset.splitLeaf = "right";
    const other = composer.parentElement!.cloneNode(true) as HTMLElement;
    left.append(other);
    right.append(host, composer.parentElement!);
    document.body.append(left, right);
    try {
      mount([plan, region]);
      act(() => row("Something else").click());
      expect(document.activeElement).toBe(composer);
      expect(takeQuestionOtherText(other.querySelector("textarea"), "t1", undefined, "Wrong")).toBe(false);
      act(() => { expect(take("Enterprise")).toBe(true); });
      expect(selectedTab()).toBe("Region");
      act(() => row("Something else").click());
      expect(takeQuestionOtherText(composer, "another", undefined, "Wrong")).toBe(false);
      expect(take("Stale")).toBe(false);
    } finally {
      left.remove();
      right.remove();
    }
  });

  it("drops a capture on replacement before the previous request settles", () => {
    mount([plan, region]);
    act(() => row("Something else").click());
    mount([plan, region], "req-2");
    expect(take("Not an answer")).toBe(false);
    expect(selectedTab()).toBe("Plan");
  });

  it("rejects a different pinned request in the same thread and accepts a matching earlier topic", () => {
    mount([plan, region]);
    const pin = (requestId: string) => ({
      kind: "question", threadId: "t1", message: { card: { requestId } },
    }) as PinnedItem;
    act(() => row("Something else").click());
    expect(takeQuestionOtherText(composer, "t1", pin("req-2"), "Wrong")).toBe(false);
    expect(take("Stale")).toBe(false);
    act(() => row("Something else").click());
    act(() => { expect(takeQuestionOtherText(composer, "main", pin("req-1"), "Enterprise")).toBe(true); });
    expect(selectedTab()).toBe("Region");
  });

  it("a set: Something else focuses the composer, and the next send answers that question then the last", () => {
    mount([plan, region]);
    expect(host.querySelector("[role=tablist]")).not.toBeNull();
    act(() => row("Something else").click());
    expect(host.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(composer);
    act(() => { expect(take("Enterprise")).toBe(true); });
    expect(decides()).toHaveLength(0);
    expect(selectedTab()).toBe("Region");
    expect(host.textContent).toContain("1 of 2 answered");
    act(() => row("Something else").click());
    act(() => { expect(take("North")).toBe(true); });
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("Enterprise");
    expect(decides()[0]!.message).toContain("North");
  });

  it("a set: a composer answer on the first question moves on, then a pick sends", () => {
    mount([plan, region]);
    act(() => row("Something else").click());
    act(() => { take("Enterprise"); });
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
    expect(take("Enterprise")).toBe(false);
    // the next composer send is not eaten by the settled card
    expect(take("hello there")).toBe(false);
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
    expect(take("hello there")).toBe(false);
  });

  it("a set answered elsewhere first: the composer answer on the last question owed sends at once", () => {
    mount([plan, region]);
    act(() => tab("Region").click());
    act(() => row("West").click());
    expect(selectedTab()).toBe("Plan");
    act(() => row("Something else").click());
    act(() => { take("Enterprise"); });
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
