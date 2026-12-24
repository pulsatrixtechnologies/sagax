// @vitest-environment happy-dom
// The grok layout (#9889): the approval floating over the composer is one compact
// line with its answers; it opens into the whole card, its words bring the
// transcript's card back, and Customize moves or hides it (M-20261220-058).
// The other layouts keep the whole card.
import { act, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { approvalSurfaceKey, reopenApproval } from "@/lib/approval-visibility";
import { approvalLine } from "@/lib/approval-appearance";
import { positions } from "@/lib/compact-positions";
import { setLocale, t } from "@/lib/i18n";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import type { Bot, Message } from "@/state/store";
import { pendingApprovals, type Pending } from "../PendingApproval";
import { InlineApproval } from "../InlineApproval";
import { ApprovalReminder } from "./ApprovalReminder";
import type { PinnedWaiting } from "./PinnedWaitingCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const send = vi.hoisted(() => vi.fn());
vi.mock("@/state/store-selector", async (original) => ({
  ...await original<typeof import("@/state/store-selector")>(),
  useStoreDispatch: () => send,
}));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ dispatch: send }),
}));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({
  useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }),
  noteOrgAlwaysAllowOff: () => {},
}));

const bot = { id: "example-bot", name: "Ledger Agent" };
const message = {
  id: "approval", role: "bot", kind: "options", at: 1,
  card: {
    title: "Approval needed", subtitle: "Write a time entry", tool: "write",
    toolInput: '{"resource":"time/entries"}', options: ["Allow", "Deny"], requestId: "request",
    ownerRule: { tool: "write", scope: { resource: "time/entries" }, description: "Write the time entries" },
  },
} as unknown as Message;
const pending: Pending = pendingApprovals([message])[0]!;
const key = approvalSurfaceKey(message, "report-thread");
const pinned = {
  approvalItems: [{ key, at: 1, item: { id: "request", threadId: "report-thread", botId: bot.id }, kind: "approval", pending }],
} as unknown as PinnedWaiting;

function Harness() {
  return createElement("div", { "data-approval-column": "" },
    createElement(InlineApproval, { pending, threadId: "report-thread", bot }),
    createElement(ApprovalReminder, {
      pinned, threadId: "report-thread", storeBots: [bot] as unknown as Bot[], nameFor: () => bot.name, onCancelTurn: () => {},
    }),
  );
}

let root: Root;
let container: HTMLDivElement;
const floating = () => container.querySelector<HTMLElement>("[data-approval-fallback]");
const inThread = () => container.querySelector<HTMLElement>("[data-inline-approval]:not([data-approval-fallback] *)");
async function mount() {
  act(() => { flushSync(() => root.render(createElement(Harness))); });
  await act(async () => {});
}
const click = (node: Element | null | undefined) => act(async () => { (node as HTMLElement).click(); });

beforeEach(() => {
  reopenApproval(key);
  setLocale("en");
  interfaceLayoutChoice.set("grok");
  approvalLine.set("on");
  positions.approvalLine.set("start");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const original = HTMLElement.prototype.getBoundingClientRect;
  // the transcript's own card is scrolled out of view: the copy floats
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.closest("[data-inline-approval]") && !this.closest("[data-approval-fallback]")) return new DOMRect(0, -500, 200, 80);
    if (this.closest("[data-approval-fallback]") || this.matches("[data-approval-fallback]")) return new DOMRect(16, 180, 560, 90);
    return original.call(this);
  });
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [] });
});

afterEach(() => {
  act(() => { flushSync(() => root.unmount()); });
  container.remove();
  interfaceLayoutChoice.set("sagax");
  localStorage.clear();
  Reflect.deleteProperty(document, "elementsFromPoint");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  send.mockClear();
});

describe("the floating approval in the grok layout", () => {
  it("is one line that says what runs and carries the answers", async () => {
    await mount();
    const line = floating()!;
    expect(line.hasAttribute("data-approval-line")).toBe(true);
    expect(line.querySelector("[data-approval-line-head]")?.textContent).toContain("time/entries");
    expect(line.querySelector("[data-decision=allow]")).not.toBeNull();
    expect(line.querySelector("[data-decision=deny]")).not.toBeNull();
    expect(line.textContent).toContain(t("approval.action.alwaysAllow"));
    // no card body, and no band under it
    expect(line.querySelector("[data-approval-title]")?.closest("[data-approval-line-head]")).not.toBeNull();
    expect(line.style.paddingBottom).toBe("");
  });

  it("opens into the whole card and folds back", async () => {
    await mount();
    await click(floating()!.querySelector("[data-approval-line-fold]"));
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-approval-line-head]")).toBeNull();
    const fold = floating()!.querySelector<HTMLElement>("[data-approval-line-fold]")!;
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    await click(fold);
    expect(floating()!.hasAttribute("data-approval-line")).toBe(true);
  });

  it("brings the card of the conversation back from its words", async () => {
    await mount();
    const scroll = vi.fn();
    for (const node of inThread()!.querySelectorAll<HTMLElement>("*")) node.scrollIntoView = scroll;
    inThread()!.scrollIntoView = scroll;
    await click(floating()!.querySelector("[data-approval-reminder]"));
    expect(scroll).toHaveBeenCalled();
  });

  it("is placed or hidden by Customize", async () => {
    positions.approvalLine.set("end");
    await mount();
    expect(floating()!.className).toContain("ms-auto");
    await act(async () => { approvalLine.set("off"); });
    expect(floating()).toBeNull();
    // the conversation keeps its own card, with its answers
    expect(inThread()!.querySelector("[data-decision=allow]")).not.toBeNull();
  });

  it("keeps the whole card in the other layouts", async () => {
    interfaceLayoutChoice.set("sagax");
    await mount();
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-approval-line-fold]")).toBeNull();
  });
});
