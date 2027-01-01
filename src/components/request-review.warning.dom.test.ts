// @vitest-environment happy-dom
// A card whose yes covers its words (shared/wire.ts `wholeText`) keeps every answer, and says before "Always allow" is
// pressed that no rule will be kept while some of its words were never on screen (KeepsNoRule). What counts as shown is
// in request-review.dom.test.ts, what wakes the count in request-review.wake.dom.test.ts.
import { createElement, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import type { Bot, Message } from "@/state/store";
import { useWordsLeft, watchWholeText, wholeTextShown } from "@/lib/request-review";
import { ApprovalCard } from "./ApprovalCard";
import { InlineApproval } from "./InlineApproval";
import { pendingApprovals, PendingApprovalActions, PendingApprovalBox, PendingApprovalPanel } from "./PendingApproval";
import { WidgetMessage } from "./widget/WidgetMessage";

const send = vi.hoisted(() => vi.fn());
const org = vi.hoisted(() => ({ alwaysAllow: true }));
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), useStore: () => ({ dispatch: send }) }));
vi.mock("@/state/store-selector", async (original) => ({ ...await original<typeof import("@/state/store-selector")>(), useStoreDispatch: () => send, useStoreFields: () => ({ routines: [], bots: [] }) }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: org.alwaysAllow, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));

vi.setConfig({ testTimeout: 30_000 });

const EN = "“Always allow” will keep no rule: part of this request is still out of view.";
const FR = "«\u00a0Toujours permettre\u00a0» ne gardera aucune règle\u00a0: une partie de la demande est encore hors de vue.";
const TEXT = "Nimbus · Every day at 9:00 AM · Read the reports and say what changed. The end of it.";
const bot = { id: "bot", name: "Nimbus" } as unknown as Bot;
const RULE = { tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" };
let drawn = 0;
const act = (card: Record<string, unknown> = {}): Message => ({
  id: `k${++drawn}`, role: "bot", kind: "options", at: 1,
  card: {
    title: "Approval needed", subtitle: TEXT, wholeText: TEXT.length, options: ["Allow", "Deny"], requestId: "r1", tool: "agents__sagax_act",
    toolInput: JSON.stringify({ prompt: TEXT, target: { routine: "Reports", does: "create" } }), botActRequest: { id: "r1" }, ownerRule: RULE, ...card,
  },
} as unknown as Message);

const squash = (text: string | null) => (text ?? "").replace(/\s+/g, "");
let host: HTMLDivElement;
let root: Root;
let over: ((y: number) => Element | null) | undefined;
/** What stands over the page, no part of the conversation. */
const sheet = document.createElement("dialog");
/** How far the words are scrolled in their box, which shows five lines of twenty. */
let scrolled = 0;
const written = () => [...host.querySelectorAll<HTMLElement>("[role=region] *")].filter((each) => squash(each.textContent).includes(squash(TEXT))).at(-1) ?? null;
/** Lays the words out in `count` lines. */
const lines = (count: number) => vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
  const at = (line: number) => line * 20 - scrolled;
  if (this.startContainer === this.endContainer && this.endOffset - this.startOffset === 1) return [new DOMRect(0, at(count - 1), 8, 18)] as unknown as DOMRectList;
  return Array.from({ length: count }, (_, line) => new DOMRect(0, at(line), 80, 18)) as unknown as DOMRectList;
});
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** The page went still, and a line that folds away is gone: counted in frames too, for a loaded machine. */
const settled = async () => { await wait(600); for (let left = 12; left; left -= 1) await new Promise((done) => requestAnimationFrame(done)); };
beforeEach(() => {
  setLocale("en");
  org.alwaysAllow = true;
  scrolled = 0;
  over = () => written();
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (_x: number, y: number) => over?.(y) ?? null });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 100; } });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return 100; } });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-approval-buttons") ? new DOMRect(0, 100, 100, 50) : new DOMRect(0, 0, 100, 100);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  send.mockClear();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "elementFromPoint");
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
});

const pendingOf = (message: Message) => pendingApprovals([message])[0]!;
const inline = (message: Message) => createElement(InlineApproval, { pending: pendingOf(message), threadId: "t1", bot });
const box = (message: Message) => createElement(PendingApprovalBox, { approvals: pendingApprovals([message]), threadId: "t1", botFor: () => bot, onCancelTurn: () => {} });
const beside = (message: Message) => createElement("div", null,
  createElement(PendingApprovalPanel, { pending: pendingOf(message), count: 1, index: 0, bot }),
  createElement(PendingApprovalActions, { pending: pendingOf(message), threadId: "t1", bot, onCancelTurn: () => {} }));
const asLine = (message: Message) => createElement(InlineApproval, { pending: pendingOf(message), threadId: "t1", bot, line: { onJump: () => {} }, fold: { open: false, onToggle: () => {} } });
const show = (element: ReactElement<never> | ReactElement | null) => flushSync(() => root.render(element));
const warning = () => host.querySelector("[data-keeps-no-rule]")?.textContent ?? null;
const names = () => [...host.querySelectorAll<HTMLButtonElement>("[data-approval-actions] button")].map((each) => `${each.textContent}${each.disabled ? " (off)" : ""}`);
/** Every text of the warning since the card was drawn, so one that shows and leaves is seen too. */
const watchWarning = () => {
  const seen: string[] = [];
  const observer = new MutationObserver(() => { const text = warning(); if (text) seen.push(text); });
  observer.observe(host, { childList: true, subtree: true, characterData: true });
  return seen;
};
const read = async (to: number) => {
  scrolled = to;
  document.dispatchEvent(new Event("scroll"));
  // a line counts in two frames on end, however slow the machine
  for (let left = 6; left; left -= 1) await new Promise((done) => requestAnimationFrame(done));
};

describe.each([["in the chat", inline], ["over the composer", box], ["beside its answers in a host's own box", beside], ["on one line", asLine]] as const)("a request longer than what is in view, %s", (_where, draw) => {
  it("says that Always allow will keep no rule, beside the answers and before them, and takes none away", async () => {
    lines(20);
    const message = act();
    show(draw(message));
    const before = names();
    await settled();
    expect(warning()).toBe(EN);
    expect(names(), "the same answers, by the same names").toEqual(before);
    expect(before).toEqual(expect.arrayContaining(["Deny", "Always allow", "Allow once"]));
    const line = host.querySelector("[data-keeps-no-rule]")!;
    expect(line.closest("[role=status]"), "told by a screen reader as it comes").not.toBeNull();
    expect(line.closest("[data-approval-actions]")).not.toBeNull();
    expect(line.compareDocumentPosition(host.querySelector("[data-always-allow]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("no longer says it once every line was on screen, and the rule is then kept", async () => {
    lines(20);
    const message = act();
    show(draw(message));
    await settled();
    for (const to of [100, 200]) await read(to);
    expect(warning(), "five lines are left").toBe(EN);
    await read(300);
    expect(wholeTextShown(message)).toBe(true);
    await settled();
    expect(warning(), "folded away").toBeNull();
    host.querySelector<HTMLButtonElement>("[data-always-allow]")!.click();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rule: "allow", settle: expect.objectContaining({ ruleKept: true, ruleSaved: expect.anything() }) }));
  });

  it("a request whole in view never says it, not even for a moment", async () => {
    lines(4);
    const seen = watchWarning();
    show(draw(act()));
    await settled();
    expect(seen).toEqual([]);
  });
});

it("reads in French", async () => {
  setLocale("fr");
  lines(20);
  show(inline(act()));
  await settled();
  expect(warning()).toBe(FR);
});

it("a short request that comes while something lies over the page says nothing, under it nor once it is gone", async () => {
  lines(4);
  over = () => sheet;
  const seen = watchWarning();
  const message = act();
  show(inline(message));
  await settled();
  over = () => written();
  host.querySelector("[data-always-allow]")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  await settled();
  expect(wholeTextShown(message)).toBe(true);
  expect(seen).toEqual([]);
});

it("a short request that stays covered says it once the person reaches for its answers", async () => {
  lines(4);
  over = () => sheet;
  show(inline(act()));
  await settled();
  expect(warning()).toBeNull();
  host.querySelector("[data-always-allow]")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  await settled();
  expect(warning()).toBe(EN);
});

it("a card that settles in place, line after line, says nothing on its way", async () => {
  lines(5);
  scrolled = -80;
  const seen = watchWarning();
  show(inline(act()));
  // longer on its way than the page takes to be still
  for (let to = -76; to <= 0; to += 4) { await new Promise((done) => requestAnimationFrame(done)); scrolled = to; document.dispatchEvent(new Event("scroll")); }
  await settled();
  expect(seen).toEqual([]);
});

it("a card that does not write all the words its yes covers says it: they are out of view", async () => {
  lines(4);
  show(inline(act({ subtitle: `${TEXT} And one more thing, which the card leaves out.`, plain: { title: "Create a routine", line: TEXT } })));
  await settled();
  const text = host.querySelector("[role=region]")!.textContent!;
  if (!text.includes("which the card leaves out")) expect(warning()).toBe(EN);
  // the watch itself, on a box that writes other words
  const other = document.createElement("div");
  other.textContent = "Something else.";
  host.append(other);
  const stop = watchWholeText("left-out", other, TEXT);
  function Probe() { return createElement("i", { "data-left": String(useWordsLeft("left-out")) }); }
  show(createElement(Probe));
  await settled();
  expect(host.querySelector("[data-left]")!.getAttribute("data-left")).toBe("true");
  flushSync(stop);
  expect(host.querySelector("[data-left]")!.getAttribute("data-left"), "forgotten with the card").toBe("false");
});

describe("words that went out of the window, with the answers still in it", () => {
  /** The words stand at `words`, the row of the answers at `answers`. */
  const place = (words: number, answers: number) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.closest("[data-approval-actions], [data-approval-buttons]") ? new DOMRect(0, answers, 100, 50) : new DOMRect(0, words, 100, 100);
  });
  it.each([["in the chat", inline], ["beside its answers in a host's own box", beside]] as const)("a long card scrolled past before it was read says it, %s", async (_where, draw) => {
    lines(20);
    place(-900, 100);
    const message = act();
    show(draw(message));
    await settled();
    expect(warning()).toBe(EN);
    host.querySelector<HTMLButtonElement>("[data-always-allow]")!.click();
    expect(send.mock.calls[0]![0].settle).toMatchObject({ ruleKept: false });
  });
  it("words still below the window say it as well", async () => {
    lines(20);
    place(window.innerHeight + 10, 100);
    show(beside(act()));
    await settled();
    expect(warning()).toBe(EN);
  });
  it("a card whose answers are out of the window too, or hidden, says nothing yet", async () => {
    lines(20);
    place(-900, -200);
    const seen = watchWarning();
    show(inline(act()));
    await settled();
    place(-900, 100);
    host.querySelector<HTMLElement>("[data-approval-buttons]")!.style.visibility = "hidden";
    document.dispatchEvent(new Event("scroll"));
    await settled();
    expect(seen).toEqual([]);
  });
});

describe("says nothing where Always allow keeps its promise, or is not offered", () => {
  it.each([
    ["a card whose yes covers no words", { wholeText: undefined }],
    ["a card that offers no rule", { ownerRule: undefined }],
  ])("%s", async (_which, card) => {
    lines(20);
    show(inline(act(card)));
    await settled();
    expect(warning()).toBeNull();
  });
  it("an organization that asks every time", async () => {
    org.alwaysAllow = false;
    lines(20);
    show(inline(act()));
    await settled();
    expect(warning()).toBeNull();
  });
});

it("both rules of an email's request are warned about, beside what the wider one covers", async () => {
  lines(20);
  show(inline(act({ ownerRuleTool: { ...RULE, from: "unproven" } })));
  await settled();
  expect(warning()).toBe(EN);
  expect(host.querySelector("[data-mail-tool-covers]")).not.toBeNull();
  host.querySelector<HTMLButtonElement>("[data-always-allow-tool]")!.click();
  expect(send.mock.calls[0]![0].settle).toMatchObject({ ruleKept: false });
});

describe("the receipt", () => {
  const receipt = (card: Record<string, unknown>) => {
    show(createElement(ApprovalCard, { bot, message: act({ answered: "allow", ...card }), threadId: "t1" }));
    const row = host.querySelector<HTMLButtonElement>("button")!;
    const closed = row.textContent;
    flushSync(() => row.click());
    return { closed, open: host.textContent };
  };
  it("after Always allow on a request not seen whole, says that no rule was kept, and why", async () => {
    lines(20);
    show(inline(act()));
    await settled();
    host.querySelector<HTMLButtonElement>("[data-always-allow]")!.click();
    const settle = send.mock.calls[0]![0].settle;
    expect(settle).toMatchObject({ answered: "allow", ruleKept: false });
    expect(settle).not.toHaveProperty("ruleSaved");
    const { closed, open } = receipt(settle);
    expect(closed).toContain("Allowed once");
    expect(closed).toContain("no rule kept");
    expect(open).toContain("No rule was kept: part of the request had not been on screen.");
  });
  it("after Always allow on a request seen whole, says that a rule was kept", () => {
    const { closed, open } = receipt({ ruleKept: true, ruleSaved: { id: "rule-1", behavior: "allow", description: "Create routines" } });
    expect(closed).toContain("rule kept");
    expect(closed).not.toContain("no rule");
    expect(open).toContain("Create routines");
  });
  it("after Allow once, or for a call a rule let through, says nothing of a rule on its line", () => {
    expect(receipt({}).closed).not.toContain("rule kept");
    expect(receipt({ ruleSaved: { id: "rule-1", behavior: "allow", description: "Create routines" } }).closed).not.toContain("rule kept");
  });
  it("the row of the grok layout says it as well, closed", () => {
    interfaceLayoutChoice.set("grok");
    try {
      expect(receipt({ ruleKept: false }).closed).toContain("Allowed once · no rule kept");
      expect(receipt({}).closed).not.toContain("rule kept");
    } finally {
      interfaceLayoutChoice.set("sagax");
    }
  });
  it("a routine's own receipt says it as well", () => {
    const { closed } = receipt({ botActRequest: undefined, tool: "schedule_routine", ruleKept: false,
      routineRequest: { version: 1, requestId: "r1", botId: "bot", threadId: "t1", createdAt: 1, operation: { action: "create", routine: {} } } });
    expect(closed).toContain("no rule kept");
  });
  // a confirmed routine is drawn as its schedule: by the approval card in a room, by the widget row in a bot's chat
  describe.each([
    ["the approval card", (message: Message) => createElement(ApprovalCard, { bot, message, threadId: "t1" })],
    ["the conversation's widget row", (message: Message) => createElement(WidgetMessage, { botId: "bot", threadId: "t1", message })],
  ] as const)("under a routine's schedule, drawn by %s", (_by, draw) => {
    const settledRoutine = (card: Record<string, unknown>) => {
      show(draw({ ...act({ answered: "allow", botActRequest: undefined, tool: "schedule_routine",
        routineRequest: { version: 1, requestId: "r1", botId: "bot", threadId: "t1", createdAt: 1, operation: { action: "create", routine: {} } }, ...card }),
      text: "Reports", widget: { v: 1, root: { type: "Card", id: "n0" }, routineScheduleId: "routine-1" } } as unknown as Message));
      return host.querySelector<HTMLElement>("[data-testid=routine-rule-receipt]");
    };
    it("says that no rule was kept, and why", () => {
      const row = settledRoutine({ ruleKept: false })!;
      expect(row.textContent).toContain("Routine scheduled · no rule kept");
      flushSync(() => row.querySelector("button")!.click());
      expect(row.textContent).toContain("No rule was kept: part of the request had not been on screen.");
    });
    it("says that a rule was kept, and which", () => {
      const row = settledRoutine({ ruleKept: true, ruleSaved: { id: "rule-1", behavior: "allow", description: "Create routines" } })!;
      expect(row.textContent).toContain("Routine scheduled · rule kept");
      flushSync(() => row.querySelector("button")!.click());
      expect(row.textContent).toContain("Create routines");
    });
    it("says nothing after Confirm, nor for one a rule let through", () => {
      expect(settledRoutine({})).toBeNull();
      expect(settledRoutine({ ruleSaved: { id: "rule-1", behavior: "allow", description: "Create routines" } })).toBeNull();
    });
  });
});
