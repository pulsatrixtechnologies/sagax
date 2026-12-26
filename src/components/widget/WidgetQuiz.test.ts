// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotEditorStore, type Message, type useStore } from "@/state/store";
import type { WidgetRoot } from "../../../shared/widget";
import { WidgetMessage } from "./WidgetMessage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const questions = [{ question: "Largest ocean?", options: ["Atlantic", "Pacific"] }, { question: "Smallest continent?", options: ["Europe", "Australia"] }];
const quiz = (state: Record<string, unknown>): Message => ({
  id: "q1", role: "bot", kind: "text", at: 1, text: "fallback",
  widget: { v: 1, root: { type: "Card", presentation: "quiz", title: "Geography", questions, step: 0, answers: [], ...state } as unknown as WidgetRoot },
});
const fetchMock = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
const dispatch = vi.fn();
const store = { state: { bots: [] }, dispatch, flushBotPatches: vi.fn(async () => null) } as unknown as ReturnType<typeof useStore>;
let host: HTMLDivElement;
let root: Root;
const show = (message: Message) => act(() => root.render(createElement(BotEditorStore, { value: store, children: createElement(WidgetMessage, { botId: "scout", threadId: "t1", message }) })));

beforeEach(() => {
  fetchMock.mockReset(); dispatch.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("shows one question, sends the pick and never a right answer it was not given", async () => {
  show(quiz({}));
  expect(host.querySelector("[data-quiz-question]")?.textContent).toBe("Largest ocean?");
  expect(host.textContent).not.toContain("Smallest continent?");
  expect(host.querySelector("[data-quiz-next]")).toBeNull();
  fetchMock.mockResolvedValue(Response.json({ ok: true, widgetMessage: quiz({ answers: [{ choice: 0, right: 1, correct: false }] }) }));
  await act(async () => { host.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")[0]!.click(); });
  const sent = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
  expect(sent.widgetAction).toMatchObject({ messageId: "q1", ref: "answer", values: { question: "0", choice: "0" } });
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "messagePatched" }));
});

it("shows the correction, the running score and Next after an answer, and no row can be picked again", () => {
  show(quiz({ answers: [{ choice: 0, right: 1, correct: false, explanation: "It covers a third of the globe." }] }));
  expect(host.textContent).toContain("Not quite. The right answer is Pacific.");
  expect(host.textContent).toContain("It covers a third of the globe.");
  expect(host.querySelector("[data-quiz-score]")?.textContent).toBe("Score: 0 of 1");
  expect(host.querySelector("[data-quiz-next]")?.textContent).toBe("Next");
  expect([...host.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")].every((button) => button.disabled)).toBe(true);
});

it("resumes on the question the row says, then ends with the final score and a review", () => {
  show(quiz({ step: 1, answers: [{ choice: 1, right: 1, correct: true }] }));
  expect(host.querySelector("[data-quiz-question]")?.textContent).toBe("Smallest continent?");
  expect(host.textContent).toContain("Question 2 of 2");
  show(quiz({ step: 2, answers: [{ choice: 1, right: 1, correct: true }, { choice: 0, right: 1, correct: false, explanation: "Australia is the smallest." }] }));
  expect(host.querySelector("[data-quiz='done']")?.textContent).toContain("Final score: 1 of 2");
  expect(host.querySelector("[data-quiz-review]")).toBeNull();
  act(() => host.querySelector<HTMLButtonElement>("[data-quiz-review-toggle]")!.click());
  expect(host.querySelector("[data-quiz-review]")?.textContent).toContain("Right answer: Australia");
});

it("marks the wrong pick and the right answer apart, and only the pick as chosen (#10171)", () => {
  show(quiz({ answers: [{ choice: 0, right: 1, correct: false }] }));
  const [wrong, right] = [...host.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")];
  expect(wrong!.className).toContain("bg-danger");
  const key = wrong!.querySelector('[data-sheet-key="on"]')!;
  expect(key.classList.contains("bg-danger")).toBe(true);
  // Use the conversation's real accent selector against the graded key.
  const styles = readFileSync("src/styles.css", "utf8");
  const accent = styles.match(/\[data-chat-accent\] \[data-sheet-key="on"\]\s*\{\s*(?:&([^{}]+)\{)?/)!;
  expect(key.matches('[data-sheet-key="on"]' + (accent[1]?.trim() ?? ""))).toBe(false);
  expect(right!.className).toContain("bg-success");
  expect(wrong!.querySelector(".lucide-x")).not.toBeNull();
  expect(wrong!.querySelector(".lucide-check")).toBeNull();
  expect(right!.querySelector(".lucide-check")).not.toBeNull();
  expect([wrong, right].map((row) => row!.getAttribute("aria-checked"))).toEqual(["true", "false"]);
});
