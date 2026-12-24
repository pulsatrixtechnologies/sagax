// @vitest-environment happy-dom
// #10167: what a question card will send is what it shows. Words of their own
// kept through a reload, a refused send or a send from the composer are on
// screen in their field; a draft goes once the request closes by any path.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, type Message, type useStore } from "@/state/store";
import type { AskQuestion } from "../../shared/ask-question";
import { takeQuestionOtherText } from "@/lib/question-other-take";
import { readQuestionDraft } from "@/lib/question-drafts";
import { QuestionCard } from "./QuestionCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const checks: AskQuestion = { question: "Which checks do I run?", header: "Checks", multiSelect: true, options: [{ label: "Lint" }, { label: "Docs" }] };
const region: AskQuestion = { question: "Which region?", header: "Region", options: [{ label: "East" }, { label: "West" }] };
const WORDS = "the slow ones too";

let host: HTMLDivElement;
let root: Root;
let composer: HTMLTextAreaElement | undefined;
const dispatch = vi.fn();
const decides = () => dispatch.mock.calls.map((call) => call[0]).filter((action) => action.type === "decideRequest");

function mount(questions: AskQuestion[], over: Record<string, unknown> = {}, embedded = false) {
  const message = {
    id: "m1", role: "bot", kind: "options", at: 1,
    card: { title: "Your bot has a question", subtitle: questions[0]!.question, options: [], requestId: "req-1", questionRequest: { version: 1, questions }, ...over },
  } as unknown as Message;
  const store = { state: {}, dispatch } as unknown as ReturnType<typeof useStore>;
  act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(QuestionCard, { threadId: "t1", bot: { name: "Dev" }, message, embedded }) })));
}
/** The page read again: a fresh tree over the same tab storage. */
function reload(questions: AskQuestion[], over: Record<string, unknown> = {}, embedded = false) {
  act(() => root.unmount());
  root = createRoot(host);
  mount(questions, over, embedded);
}

const row = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")).find((element) => element.textContent?.includes(label))!;
const field = () => host.querySelector<HTMLTextAreaElement>("textarea");
const send = () => host.querySelector<HTMLButtonElement>("[data-sheet-send]")!;
function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field(), value);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function addComposer() {
  const wrap = document.createElement("div");
  wrap.setAttribute("data-tour", "composer");
  composer = document.createElement("textarea");
  wrap.append(composer);
  document.body.appendChild(wrap);
}

beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  dispatch.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  composer = undefined;
});

describe("a kept answer of their own", () => {
  it("comes back in its field with the row marked, and that is what Submit sends", () => {
    mount([checks]);
    act(() => row("Lint").click());
    act(() => row("Something else").click());
    type(WORDS);
    reload([checks]);
    expect(field()?.value).toBe(WORDS);
    expect(row("Something else").getAttribute("aria-checked")).toBe("true");
    // a field that came back takes no focus by itself
    expect(document.activeElement).not.toBe(field());
    act(() => send().click());
    expect(decides()[0]!.message).toContain(WORDS);
  });

  it("can still be taken off, and then is not sent", () => {
    mount([checks]);
    act(() => row("Lint").click());
    act(() => row("Something else").click());
    type(WORDS);
    reload([checks]);
    act(() => row("Something else").click());
    expect(field()).toBeNull();
    act(() => send().click());
    expect(decides()[0]!.message).not.toContain(WORDS);
  });

  it("keeps the field open while it is emptied and typed again", () => {
    mount([checks]);
    act(() => row("Something else").click());
    type(WORDS);
    reload([checks]);
    type("");
    expect(field()).not.toBeNull();
  });

  it("shows words sent from the composer to one question of a set, also after a reload", () => {
    addComposer();
    mount([checks, region]);
    act(() => row("Something else").click());
    act(() => { takeQuestionOtherText(composer!, "t1", undefined, WORDS); });
    act(() => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((tab) => tab.textContent?.includes("Checks"))!.click());
    expect(field()?.value).toBe(WORDS);
    reload([checks, region]);
    act(() => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((tab) => tab.textContent?.includes("Checks"))!.click());
    expect(field()?.value).toBe(WORDS);
    expect(row("Something else").getAttribute("aria-checked")).toBe("true");
  });
});

// The pinned card scrolls inside itself: on a short phone the words ride with
// Submit at its lower edge, or Submit would send words that are off screen.
// (The layout itself is measured by scripts/capture/question-draft-states.mjs.)
describe("words on the pinned card", () => {
  const foot = () => host.querySelector<HTMLElement>("[data-question-foot]")!;
  function expectWordsAtTheFoot() {
    expect(field()?.value).toBe(WORDS);
    expect(foot().className).toContain("sticky");
    expect(foot().contains(field())).toBe(true);
    expect(foot().contains(send())).toBe(true);
  }

  it("stay with Submit while typed, after a reload and after a refused send, the field never drawn anew", () => {
    mount([checks], {}, true);
    act(() => row("Lint").click());
    act(() => row("Something else").click());
    const typedIn = field();
    type(WORDS);
    expect(field()).toBe(typedIn);
    expectWordsAtTheFoot();
    reload([checks], {}, true);
    expectWordsAtTheFoot();
    act(() => send().click());
    act(() => { (decides()[0] as { onError: (why: string) => void }).onError("offline"); });
    expectWordsAtTheFoot();
    expect(foot().querySelector('[role="alert"]')).not.toBeNull();
  });

  it("stay with Submit after a send from the composer is refused", () => {
    addComposer();
    mount([checks], {}, true);
    act(() => row("Something else").click());
    act(() => { takeQuestionOtherText(composer!, "t1", undefined, WORDS); });
    act(() => { (decides()[0] as { onError: (why: string) => void }).onError("offline"); });
    expectWordsAtTheFoot();
  });

  it("are pinned on a one-tap card too once it holds some", () => {
    mount([region], {}, true);
    act(() => row("Something else").click());
    expect(foot().className).not.toContain("sticky");
    type(WORDS);
    expect(foot().className).toContain("sticky");
    expect(foot().contains(field())).toBe(true);
  });

  it("leave the card in the conversation as it was: nothing sticks there", () => {
    mount([checks]);
    act(() => row("Something else").click());
    type(WORDS);
    expect(foot().className).toBe("");
  });
});

describe("a draft goes when its request closes", () => {
  const draft = () => readQuestionDraft("t1:req-1");

  it("is forgotten once the answer is sent", () => {
    mount([checks]);
    act(() => row("Lint").click());
    expect(draft()).toBeTruthy();
    act(() => send().click());
    expect(draft()).toBeUndefined();
  });

  it.each([["answered elsewhere", { answered: "answer", answeredText: "Docs" }], ["skipped", { skipped: true, answered: "skipped" }], ["expired", { expired: true }]])("is forgotten when the card reads %s", (_name, over) => {
    mount([checks]);
    act(() => row("Lint").click());
    reload([checks], over);
    expect(draft()).toBeUndefined();
  });
});

describe("a form read again", () => {
  const rooms: AskQuestion[] = [1, 2, 3].map((n) => ({ question: `Room for meeting ${n}?`, header: `Room ${n}`, kind: "choice", options: [{ label: "North" }, { label: "South" }] }));

  it("comes back to the step and the answers it had", () => {
    mount(rooms);
    act(() => row("North").click());
    act(() => row("South").click());
    expect(host.querySelector("[data-wizard-body]")?.getAttribute("data-wizard-step")).toBe("2");
    reload(rooms);
    expect(host.querySelector("[data-wizard-body]")?.getAttribute("data-wizard-step")).toBe("2");
    act(() => Array.from(host.querySelectorAll<HTMLButtonElement>("[data-wizard-chip]"))[1]!.click());
    expect(row("South").getAttribute("aria-checked")).toBe("true");
  });
});
