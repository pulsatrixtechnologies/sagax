// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TransientNotice } from "./TransientNotice";
import { autoPausedRoutineToResume, pickTransientNotice, readShownNotices } from "@/lib/transient-notice";
import { setLocale } from "@/lib/i18n";
import { TRANSIENT_NOTICE_RULES } from "../../shared/transient-notices";
import type { Message } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const failure = (index: number): Message => ({ id: `failure-${index}`, at: Date.now(), role: "bot", kind: "routine.run", text: "", routineRun: { runId: `run-${index}`, routineId: `routine-${index}`, routineName: `Report ${index}`, status: "failed" } } as Message);
const renderNotice = (message: Message, close: () => void) => createElement("button", { onClick: close, "data-run": message.id }, message.routineRun?.routineName ?? "Access");
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});
const draw = (messages: Message[], settled?: (message: Message) => boolean) => act(() => root.render(createElement(TransientNotice, { messages, render: renderNotice, settled })));

const expand = () => act(() => {
  const details = host.querySelector("details")!;
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
});

it("groups failures arriving in separate frames, with each run still reachable", () => {
  const messages: Message[] = [];
  for (let index = 0; index < 30; index++) {
    messages.push(failure(index));
    draw([...messages]);
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
  }
  expect(host.querySelector("summary")?.textContent).toBe("Failed routine runs (30)");
  expect(host.querySelectorAll("[data-run]")).toHaveLength(0);
  expand();
  expect(host.querySelectorAll("[data-run]")).toHaveLength(30);
  expect(readShownNotices().size).toBe(30);
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_RULES.visibleMs * 31));
  draw([...messages]);
  expect(host.textContent).toBe("");
});

it("stays up while a menu inside it is open, then leaves once that menu closes", () => {
  draw([failure(1)]);
  const banner = host.querySelector("[data-transient-notice]")!;
  const menu = document.createElement("button");
  menu.setAttribute("aria-expanded", "true");
  banner.append(menu);
  act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_RULES.visibleMs));
  expect(host.querySelector("[data-transient-notice]")).not.toBeNull();
  menu.setAttribute("aria-expanded", "false");
  act(() => vi.advanceTimersByTime(200));
  expect(host.querySelector("[data-transient-notice]")).toBeNull();
});

it("stays up while focus is inside it, then leaves once focus moves on", () => {
  draw([failure(1)]);
  const close = host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!;
  close.focus();
  act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_RULES.visibleMs));
  expect(host.querySelector("[data-transient-notice]")).not.toBeNull();
  close.blur();
  act(() => vi.advanceTimersByTime(200));
  expect(host.querySelector("[data-transient-notice]")).toBeNull();
});

it("does not extend the deadline when focus leaves before it", () => {
  draw([failure(1)]);
  const close = host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!;
  close.focus();
  act(() => vi.advanceTimersByTime(1_000));
  close.blur();
  act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_RULES.visibleMs - 1_000));
  expect(host.querySelector("[data-transient-notice]")).toBeNull();
});

it("expires the whole burst once, without extending the first banner's timer", () => {
  const first = failure(1);
  draw([first]);
  act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_RULES.visibleMs - 100));
  draw([first, failure(2)]);
  act(() => vi.advanceTimersByTime(100));
  expect(host.textContent).toBe("");
  act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_RULES.visibleMs));
  expect(host.textContent).toBe("");
});

it("keeps single notices, per-run actions and auto-pause settlement", () => {
  const first = failure(1);
  const second = failure(2);
  draw([first]);
  expect(host.querySelector("summary")).toBeNull();
  draw([first, second]);
  expand();
  act(() => host.querySelector<HTMLButtonElement>('[data-run="failure-1"]')!.click());
  expect(host.querySelector('[data-run="failure-1"]')).toBeNull();
  expect(host.querySelector('[data-run="failure-2"]')).not.toBeNull();
  draw([first, second], () => true);
  expect(host.textContent).toBe("");
});

it("keeps access cards separate, then groups the queued failures", () => {
  const access = { id: "access", at: Date.now(), role: "bot", kind: "access", text: "", access: { routine: true, reason: "no_access", botId: "osprey" } } as Message;
  draw([access]);
  draw([access, failure(1), failure(2)]);
  expect(host.querySelector("summary")).toBeNull();
  expect(host.textContent).toContain("Access");
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  expect(host.querySelector("summary")?.textContent).toBe("Failed routine runs (2)");
});

it("does not revive a burst on remount or include stale failures", () => {
  const messages = [{ ...failure(3), at: Date.now() - TRANSIENT_NOTICE_RULES.freshMs - 1 }, failure(1), failure(2)];
  draw(messages);
  expand();
  expect(host.querySelectorAll("[data-run]")).toHaveLength(2);
  act(() => root.unmount());
  root = createRoot(host);
  draw(messages);
  expect(host.textContent).toBe("");
});

it("renders the reviewed French summary", () => {
  setLocale("fr");
  draw([failure(1), failure(2)]);
  expect(host.querySelector("summary")?.textContent).toBe("Exécutions de routine en échec (2)");
});

// #4058: a streak's summary is a row, never the passing banner, and its row
// offers Resume through the banner's own reading.
it("never picks a streak's summary as the banner, and its row resumes the paused routine", () => {
  const now = Date.now();
  const summary = {
    id: "streak", role: "bot", kind: "routine.run", at: now - 1000, text: "Morning digest failed",
    routineRun: { runId: "r9", routineId: "rt1", routineName: "Morning digest", status: "failed", autoPausedAfter: 3,
      repeat: { firstRunId: "r6", count: 3, since: now - 5000, lastAt: now - 1000, streak: true } },
  } as unknown as Message;
  expect(pickTransientNotice([summary], now, new Set())).toBeNull();
  expect(autoPausedRoutineToResume(summary, [{ id: "rt1", enabled: false }])?.id).toBe("rt1");
  expect(autoPausedRoutineToResume(summary, [{ id: "rt1", enabled: true }])).toBeUndefined();
  expect(autoPausedRoutineToResume(summary, [{ id: "rt1", enabled: false, canEdit: false }])).toBeUndefined();
});
