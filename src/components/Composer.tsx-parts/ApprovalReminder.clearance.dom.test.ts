// @vitest-environment happy-dom
// The floating approval copy is one opaque surface. A message it meets is
// fully behind that surface, or fully clear of it: the chip is the header,
// and the band grows upward by the measured gap. The transcript is not moved.
import { act, createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { approvalSurfaceKey, reopenApproval } from "@/lib/approval-visibility";
import { textCutBySurface, type SurfaceBox } from "@/lib/approval-surface-clearance";
import { setLocale } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";
import { pendingApprovals, type Pending } from "../PendingApproval";
import { InlineApproval } from "../InlineApproval";
import { ApprovalReminder } from "./ApprovalReminder";
import type { PinnedWaiting } from "./PinnedWaitingCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const send = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ dispatch: send }),
}));
vi.mock("@/state/store-selector", async (original) => ({
  ...await original<typeof import("@/state/store-selector")>(),
  useStoreDispatch: () => send,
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

/** Content box the surface measures: a line of a message crosses its top. */
const CONTENT: SurfaceBox = { top: 180, right: 720, bottom: 520, left: 16 };
const ABOVE: SurfaceBox = { top: 100, right: 680, bottom: 140, left: 40 };
const CUT: SurfaceBox = { top: 164, right: 680, bottom: 198, left: 40 };
/** The "jump to latest" pill: a thread button over the transcript, above
 * the card's first row and inside its width. */
const PILL: SurfaceBox = { top: 150, right: 520, bottom: 182, left: 200 };

function box(value: SurfaceBox, height = value.bottom - value.top) {
  return new DOMRect(value.left, value.top, value.right - value.left, height);
}

function Harness() {
  return createElement("div", { "data-approval-column": "" },
    createElement("div", { "data-chat-bubble": "", "data-bubble": "above" }, "The line above stays clear."),
    createElement("div", { "data-chat-bubble": "", "data-bubble": "cut" }, "This line would be sliced by the chip."),
    createElement(InlineApproval, { pending, threadId: "report-thread", bot }),
    createElement(ApprovalReminder, {
      pinned, threadId: "report-thread", storeBots: [bot] as unknown as Bot[], nameFor: () => bot.name, onCancelTurn: () => {},
    }),
  );
}

/** A conversation with no line crossing the card's top, the jump pill
 * floating over the transcript above the card. */
function PillHarness() {
  return createElement("div", { "data-approval-column": "" },
    createElement("div", { "data-chat-bubble": "", "data-bubble": "above" }, "The line above stays clear."),
    createElement(InlineApproval, { pending, threadId: "report-thread", bot }),
    createElement(ApprovalReminder, {
      pinned, threadId: "report-thread", storeBots: [bot] as unknown as Bot[], nameFor: () => bot.name, onCancelTurn: () => {},
    }),
    createElement("button", { type: "button", "data-jump-pill": "center" }, "Jump to latest"),
  );
}

let root: Root;
let container: HTMLDivElement;
let restore: (() => void) | undefined;

function mount(children: ReactNode) {
  act(() => { flushSync(() => root.render(children)); });
}

beforeEach(() => {
  reopenApproval(key);
  setLocale("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches("[data-chat-bubble][data-bubble=above]")) return box(ABOVE);
    if (this.matches("[data-chat-bubble][data-bubble=cut]")) return box(CUT);
    if (this.matches("[data-jump-pill]")) return box(PILL);
    if (this.matches("[data-approval-surface-body]")) return box(CONTENT);
    if (this.matches("[data-approval-fallback]")) return box(CONTENT, 360);
    if (this.closest("[data-inline-approval]") && !this.closest("[data-approval-fallback]")) return new DOMRect(0, -500, 200, 80);
    return original.call(this);
  });
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: (x: number, y: number) => (y < 0 || x < 0 ? [] : []),
  });
  restore = () => {
    Reflect.deleteProperty(document, "elementsFromPoint");
    vi.restoreAllMocks();
  };
});

afterEach(() => {
  act(() => { flushSync(() => root.unmount()); });
  container.remove();
  restore?.();
  vi.unstubAllGlobals();
  send.mockClear();
});

describe("the floating approval surface clears message text", () => {
  it("grows one opaque band over a cut line and keeps Always allow", async () => {
    mount(createElement(Harness));
    await vi.waitFor(() => {
      expect(container.querySelector("[data-approval-clearance]")).not.toBeNull();
    });
    const surface = container.querySelector<HTMLElement>("[data-approval-fallback]")!;
    const reminder = container.querySelector<HTMLElement>("[data-approval-reminder]")!;
    const clearance = container.querySelector<HTMLElement>("[data-approval-clearance]")!;
    const lift = Number.parseFloat(clearance.style.height);
    const painted: SurfaceBox = { ...CONTENT, top: CONTENT.top - lift };
    expect(lift).toBeGreaterThan(0);
    expect(surface.style.marginTop).toBe(`${-lift}px`);
    expect(textCutBySurface(CUT, painted)).toBe(false);
    expect(textCutBySurface(ABOVE, painted)).toBe(false);
    expect(CUT.top).toBeGreaterThanOrEqual(painted.top);
    expect(ABOVE.bottom).toBeLessThanOrEqual(painted.top);
    expect(reminder.closest("[data-approval-fallback]")).toBe(surface);
    expect(container.querySelectorAll("[data-approval-reminder]")).toHaveLength(1);
    expect(reminder.className).toContain("w-full");
    expect(reminder.className).not.toContain("rounded-full");
    expect(surface.className).toContain("w-full");
    expect(surface.className).toContain("approval-float-fill");
    expect(surface.classList.contains("bg-composer")).toBe(false);
    expect(surface.querySelector("[data-always-allow]")).not.toBeNull();
    expect(surface.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
  });

  it("keeps the jump pill a thread button: no band, the card starts at its chip row", async () => {
    mount(createElement(PillHarness));
    await act(async () => {});
    const surface = container.querySelector<HTMLElement>("[data-approval-fallback]")!;
    // Nothing crosses the card's top, so the surface keeps its own box: no
    // clearance band and no negative margin over the transcript.
    expect(surface.querySelector("[data-approval-clearance]")).toBeNull();
    expect(surface.style.marginTop).toBe("");
    // The pill stays outside the card, over the transcript.
    const pill = container.querySelector<HTMLElement>("[data-jump-pill]")!;
    expect(pill.closest("[data-approval-fallback]")).toBeNull();
    // The card's first row is the "review pending" chip, at its top.
    expect(surface.firstElementChild?.querySelector("[data-approval-reminder]")).not.toBeNull();
  });
});
