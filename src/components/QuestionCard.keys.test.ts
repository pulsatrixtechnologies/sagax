// @vitest-environment happy-dom
// Letter keys pick options and typing your own answer replaces a single
// pick.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, type Message, type useStore } from "@/state/store";
import type { AskQuestion } from "../../shared/ask-question";
import { QuestionCard } from "./QuestionCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const dispatch = vi.fn();

function mount(questions: AskQuestion[]) {
  const message = {
    id: "m1", role: "bot", kind: "options", at: 1,
    card: { title: "Your bot has a question", subtitle: questions[0]!.question, options: [], requestId: "req-1", questionRequest: { version: 1, questions } },
  } as unknown as Message;
  const store = { state: {}, dispatch } as unknown as ReturnType<typeof useStore>;
  act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(QuestionCard, { threadId: "t1", bot: { name: "Dev" }, message }) })));
}

const radios = () => Array.from(host.querySelectorAll<HTMLElement>('[role="radio"], [role="checkbox"]'));
const checked = () => radios().map((element) => element.getAttribute("aria-checked"));
const press = (target: Element, key: string, extra: KeyboardEventInit = {}) =>
  act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...extra })));

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  dispatch.mockReset();
});

afterEach(() => {
  // #10167: an unsent draft is kept per request; each test starts without one
  globalThis.sessionStorage?.clear();
  act(() => root.unmount());
  host.remove();
});

const plan: AskQuestion = { question: "Which plan?", options: [{ label: "Free" }, { label: "Pro" }, { label: "Team" }] };

describe("QuestionCard keys", () => {
  it("picks the option a letter names", () => {
    // two questions, so a pick waits for submit instead of sending
    mount([plan, { ...plan, question: "Which region?" }]);
    press(radios()[0]!, "b");
    // the pick lands, and the card moves on to the question still owed
    expect(host.textContent).toContain("1 of 2 answered");
    expect(host.textContent).toContain("Which region?");
    press(radios()[0]!, "C");
    // the fourth row is "Other"
    expect(checked()).toEqual(["false", "false", "true", "false"]);
    expect(host.textContent).toContain("2 of 2 answered");
  });

  // D-20261206-088: D is Something else. It focuses the composer instead of
  // opening a field, and a letter typed there does not pick a row.
  it("leaves letters alone while typing, or with a modifier held", () => {
    const wrap = document.createElement("div");
    wrap.setAttribute("data-tour", "composer");
    const composer = document.createElement("textarea");
    wrap.append(composer);
    document.body.append(wrap);
    mount([plan, { ...plan, question: "Which region?" }]);
    // #7297: only the fixture with a composer can promise a message box.
    expect(host.querySelector('[data-ask-choice][aria-keyshortcuts="D"]')?.getAttribute("aria-label")).toContain("message box");
    press(radios()[3]!, "d");
    expect(host.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(composer);
    press(composer, "a");
    press(radios()[0]!, "a", { metaKey: true });
    expect(checked()).toEqual(["false", "false", "false", "true"]);
    wrap.remove();
  });

  it("toggles checkmarks on a multi-select", () => {
    mount([{ ...plan, multiSelect: true }]);
    press(radios()[0]!, "a");
    press(radios()[0]!, "c");
    expect(checked()).toEqual(["true", "false", "true", "false"]);
    // a box, not a letter, on a choose-several question
    expect(host.querySelectorAll('[aria-checked="true"] svg').length).toBe(2);
  });

  it("ignores letters pressed on another control, such as a tab", () => {
    mount([plan, { ...plan, question: "Which region?" }]);
    const tab = host.querySelector('[role="tab"]')!;
    press(tab, "b");
    expect(checked()).toEqual(["false", "false", "false", "false"]);
    expect(host.textContent).toContain("0 of 2 answered");
  });

  // #3471: the one quiet X is a skip (the server closes it as skipped).
  it("offers one X on a waiting question, and it skips", () => {
    mount([plan]);
    const skips = host.querySelectorAll("button[data-card-skip]");
    expect(skips).toHaveLength(1);
    expect(skips[0]!.hasAttribute("aria-label")).toBe(true);
    expect(radios()[3]!.getAttribute("aria-label")).toBe("Something else");
  });
});
