// @vitest-environment happy-dom
// Answering in one step: a single pick sends itself, and an open question
// is a text field from the start, where Enter sends and Shift+Enter breaks
// the line.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, type Message, type useStore } from "@/state/store";
import type { AskQuestion } from "../../shared/ask-question";
import { answersInOneTap, initialDraft, QuestionCard } from "./QuestionCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plan: AskQuestion = { question: "Which plan should the workspace use?", header: "Choose a plan", options: [{ label: "Free" }, { label: "Pro" }] };
const name: AskQuestion = { question: "What should the repository be called?", options: [] };
const checks: AskQuestion = { question: "Which checks?", multiSelect: true, options: [{ label: "Lint" }, { label: "Unit tests" }] };

let host: HTMLDivElement;
let root: Root;
const dispatch = vi.fn();
// the card also settles itself in the store (cardSettled); these read the
// answer actually sent to the bot
const decides = () => dispatch.mock.calls.map((call) => call[0]).filter((action) => action.type === "decideRequest");
const settles = () => dispatch.mock.calls.map((call) => call[0]).filter((action) => action.type === "cardSettled");

function mount(questions: AskQuestion[]) {
  const message = {
    id: "m1", role: "bot", kind: "options", at: 1,
    card: { title: "Your bot has a question", subtitle: questions[0]!.question, options: [], requestId: "req-1", questionRequest: { version: 1, questions } },
  } as unknown as Message;
  const store = { state: {}, dispatch } as unknown as ReturnType<typeof useStore>;
  act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(QuestionCard, { threadId: "t1", bot: { name: "Dev" }, message }) })));
}

// an option row reads "A" (its key badge) then the label, so match the
// label at the end of the text
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find((element) => {
    const text = element.textContent?.trim() ?? "";
    return text === label || (element.hasAttribute("data-ask-choice") && text.slice(1) === label);
  })!;

function type(field: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(field: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  dispatch.mockReset();
});

afterEach(() => {
  // #10167: an unsent draft is kept per request; each test starts without one
  globalThis.sessionStorage?.clear();
  act(() => root.unmount());
  host.remove();
});

describe("answersInOneTap", () => {
  it("is only one single-select question with options", () => {
    expect(answersInOneTap([plan])).toBe(true);
    expect(answersInOneTap([plan, plan])).toBe(false);
    expect(answersInOneTap([checks])).toBe(false);
    expect(answersInOneTap([name])).toBe(false);
  });

  it("opens the text field from the start only for a question with nothing to pick", () => {
    expect(initialDraft(name).other).toBe(true);
    expect(initialDraft(plan).other).toBe(false);
  });
});

describe("QuestionCard answered in one step", () => {
  it("sends a single pick right away and keeps the card with the pick marked", () => {
    mount([plan]);
    expect(button("Submit answer")).toBeUndefined();
    act(() => button("Pro").click());
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!).toMatchObject({ type: "decideRequest", requestId: "req-1", behavior: "answer" });
    expect(decides()[0]!.message).toContain("A: Pro");
    const settled = host.querySelector('[data-ask-card="settled"]')!;
    expect(settled.querySelector('[aria-checked="true"]')?.textContent).toContain("Pro");
    expect(settled.querySelectorAll(".opacity-45").length).toBe(1);
  });

  it("sends a single pick from its letter key too", () => {
    mount([plan]);
    press(host.querySelector('[role="radio"]')!, { key: "b" });
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("A: Pro");
  });

  // D-20261206-088: Something else focuses the composer. One question is
  // answered from there, not from a field in the card.
  it("focuses the composer from Something else and opens no field", () => {
    const wrap = document.createElement("div");
    wrap.setAttribute("data-tour", "composer");
    const composer = document.createElement("textarea");
    wrap.append(composer);
    document.body.append(wrap);
    mount([plan]);
    expect(host.querySelector("textarea")).toBeNull();
    act(() => button("Something else").click());
    expect(host.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(composer);
    expect(decides()).toHaveLength(0);
    wrap.remove();
  });

  it("does not send a multi-select pick on its own", () => {
    mount([checks]);
    act(() => button("Lint").click());
    expect(decides()).toHaveLength(0);
  });

  it("answers an open question in a text field: Shift+Enter breaks the line, Enter sends", () => {
    mount([name]);
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    const field = host.querySelector("textarea")!;
    expect(field.getAttribute("dir")).toBe("auto");
    type(field, "omb-preview");
    press(field, { key: "Enter", shiftKey: true });
    expect(decides()).toHaveLength(0);
    press(field, { key: "Enter" });
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("A: omb-preview");
  });

  it("sends nothing from an empty open question", () => {
    mount([name]);
    press(host.querySelector("textarea")!, { key: "Enter" });
    expect(decides()).toHaveLength(0);
  });

  it("keeps options-only questions one-tap without a text field", () => {
    mount([{ ...plan, custom: false }]);
    expect(host.querySelector("textarea, input")).toBeNull();
    act(() => button("Pro").click());
    expect(decides()).toHaveLength(1);
    expect(decides()[0]!.message).toContain("A: Pro");
  });

  it("restores the choices after a failed answer so it can be retried", () => {
    mount([plan]);
    act(() => button("Pro").click());
    act(() => decides()[0]!.onError());
    expect(host.querySelector('[data-ask-card="pending"]')).not.toBeNull();
    act(() => button("Free").click());
    expect(decides()).toHaveLength(2);
    expect(decides()[1]!.message).toContain("A: Free");
  });

  it("keeps the server's outcome when the request was settled elsewhere (409)", () => {
    mount([plan]);
    act(() => button("Pro").click());
    expect(settles()).toHaveLength(1);
    act(() => decides()[0]!.onError("Already answered elsewhere", true));
    // no roll back over the real outcome the store just wrote, no failure line
    expect(settles()).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("says why the server refused the answer, in the server's own sentence; a send that did not get there says so", () => {
    const shown: string[] = [];
    const scrolls = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { if (this.getAttribute("role") === "alert") shown.push(this.textContent ?? ""); });
    mount([plan]);
    act(() => button("Pro").click());
    act(() => decides()[0]!.onError("Passe cette carte sans répondre pour écrire ici de nouveau.", undefined, true));
    const line = () => host.querySelector('[role="alert"]')?.textContent;
    expect(line()).toBe("Passe cette carte sans répondre pour écrire ici de nouveau.");
    expect(host.querySelector('[data-ask-card="pending"]'), "the card takes an answer again").not.toBeNull();
    // the next try does not get there at all
    act(() => button("Free").click());
    expect(line(), "nothing is said while it is sent").toBeUndefined();
    act(() => decides()[1]!.onError("Failed to fetch"));
    expect(line()).toBe("Your answer didn't go through. Check your connection and try again.");
    // each is brought into view: the card of a small screen scrolls
    expect(shown).toEqual(["Passe cette carte sans répondre pour écrire ici de nouveau.", "Your answer didn't go through. Check your connection and try again."]);
    scrolls.mockRestore();
  });

  it("rolls the card back after a plain failure", () => {
    mount([plan]);
    act(() => button("Pro").click());
    act(() => decides()[0]!.onError("network"));
    expect(settles()).toHaveLength(2);
    expect(settles()[1]!.patch).toEqual({ answered: undefined, answeredText: undefined });
  });

  it("does not send Enter while an IME composition is active", () => {
    mount([name]);
    const field = host.querySelector("textarea")!;
    type(field, "新项目");
    press(field, { key: "Enter", isComposing: true });
    expect(decides()).toHaveLength(0);
    press(field, { key: "Enter" });
    expect(decides()).toHaveLength(1);
  });
});
