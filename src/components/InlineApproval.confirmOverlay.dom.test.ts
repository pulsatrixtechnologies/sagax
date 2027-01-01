// @vitest-environment happy-dom
// #8497: a confirm dialog over the chat must not change the approval card
// behind it. While the dialog is open the card keeps its Deny / Always allow
// / Allow once buttons, stays painted, and is inert: it must not take an
// answer by click or keyboard. When the dialog closes, the card answers
// again. A real panel covering the column still withdraws the card to the
// composer's reminder, which is mounted here and asserted.
import { act, createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockApprovalGeometry } from "@/testing/approval-geometry";
import { approvalSurfaceKey, reopenApproval, useApprovalLayer } from "@/lib/approval-visibility";
import { setLocale } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";
import { pendingApprovals, type Pending } from "./PendingApproval";
import { InlineApproval } from "./InlineApproval";
import { ConfirmDialog } from "./ConfirmDialog";
import { ApprovalReminder } from "./Composer.tsx-parts/ApprovalReminder";
import type { PinnedWaiting } from "./Composer.tsx-parts/PinnedWaitingCard";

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

/** The composer's reminder, the fallback surface of the same id. */
const pinned = {
  approvalItems: [{ key, at: 1, item: { id: "request", threadId: "report-thread", botId: bot.id }, kind: "approval", pending }],
} as unknown as PinnedWaiting;

function Reminder() {
  return createElement(ApprovalReminder, {
    pinned, threadId: "report-thread", storeBots: [bot] as unknown as Bot[], nameFor: () => bot.name, onCancelTurn: () => {},
  });
}

/** A real covering panel: a registered approval layer, as a settings sheet is. */
function Panel({ show }: { show: boolean }) {
  const register = useApprovalLayer(0);
  return show ? createElement("section", { ref: register, "data-test-panel": "" }) : null;
}

function Harness({ open, panel }: { open: boolean; panel?: boolean }) {
  return createElement("div", null,
    createElement(InlineApproval, { pending, threadId: "report-thread", bot }),
    createElement(Panel, { show: panel ?? false }),
    createElement(Reminder, null),
    createElement(ConfirmDialog, { open, title: "Archive this thread?", confirmLabel: "Archive", onCancel: () => {}, onConfirm: () => {} }),
  );
}

let root: Root;
let container: HTMLDivElement;
let restoreGeometry: (() => void) | undefined;
let cover: () => Element | null = () => null;

function mount(children: ReactNode) {
  act(() => { flushSync(() => root.render(createElement("div", { "data-approval-column": "" }, children))); });
}
function card() {
  return container.querySelector<HTMLElement>("[data-inline-approval] [data-approval-buttons]");
}
function button(label: string) {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-inline-approval] [data-approval-buttons] button"))
    .find((candidate) => candidate.textContent === label);
}

beforeEach(() => {
  reopenApproval(key);
  setLocale("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  cover = () => container.querySelector("[data-test-panel]");
  restoreGeometry = mockApprovalGeometry({ visible: () => true, cover: () => cover() });
});

afterEach(() => {
  act(() => { flushSync(() => root.unmount()); });
  container.remove();
  restoreGeometry?.();
  vi.unstubAllGlobals();
  send.mockClear();
});

describe("an approval card under a confirm dialog", () => {
  it("looks through the sender menu while keeping the approval in the chat", async () => {
    cover = () => container.querySelector('[role="listbox"]');
    mount(createElement("div", null,
      createElement(Harness, { open: false }),
      createElement("div", { "data-email-sender": "request" }, createElement("button", { "aria-controls": "senders" })),
      createElement("ul", { role: "listbox", id: "senders" }),
    ));
    await vi.waitFor(() => {
      expect(card()?.hasAttribute("inert")).toBe(false);
      expect(container.querySelector("[data-approval-fallback]")).toBeNull();
    });
  });

  it("stays painted and inert under a real confirm dialog, and answers again once it closes", async () => {
    mount(createElement(Harness, { open: false }));
    await vi.waitFor(() => {
      expect(card()?.hasAttribute("inert")).toBe(false);
      expect(card()?.classList.contains("invisible")).toBe(false);
      expect(container.querySelector("[data-approval-fallback]")).toBeNull();
    });

    mount(createElement(Harness, { open: true }));
    await vi.waitFor(() => {
      expect(document.querySelector("[data-modal-overlay]")).toBeTruthy();
      expect(Array.from(card()?.querySelectorAll("button") ?? [], (node) => node.textContent)).toEqual(["Deny", "Always allow", "Allow once"]);
      expect(card()?.hasAttribute("inert")).toBe(true);
      expect(card()?.classList.contains("invisible")).toBe(false);
      expect(container.querySelector("[data-approval-actions]")).toBeTruthy();
      expect(container.querySelector("[data-approval-fallback]")).toBeNull();
    });

    const allow = button("Allow once")!;
    act(() => { allow.click(); });
    act(() => { allow.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(send.mock.calls).toHaveLength(0);

    mount(createElement(Harness, { open: false }));
    await vi.waitFor(() => {
      expect(card()?.hasAttribute("inert")).toBe(false);
      expect(card()?.classList.contains("invisible")).toBe(false);
    });
    act(() => { button("Allow once")!.click(); });
    await vi.waitFor(() => {
      expect(send.mock.calls.filter(([action]) => (action as { type: string }).type === "decideRequest")).toHaveLength(1);
    });
  });

  it("withdraws the card to the composer reminder when a real panel covers the column", async () => {
    mount(createElement(Harness, { open: false }));
    await vi.waitFor(() => {
      expect(card()?.hasAttribute("inert")).toBe(false);
      expect(container.querySelector("[data-approval-fallback]")).toBeNull();
    });

    mount(createElement(Harness, { open: false, panel: true }));
    await vi.waitFor(() => {
      expect(card()?.hasAttribute("inert")).toBe(true);
      expect(card()?.closest<HTMLElement>("[data-inline-approval]")?.style.visibility).toBe("hidden");
      expect(card()?.classList.contains("invisible")).toBe(true);
      expect(container.querySelector("[data-approval-fallback] [data-approval-buttons]")).toBeTruthy();
    });
    // the floating card scrolls in a low pane: its answers stay at its foot
    expect(container.querySelector("[data-approval-fallback] [data-approval-buttons]")!.classList.contains("sticky")).toBe(true);
    // its title keeps the width it had: the skip's place stays, out of reach
    const skips = [...container.querySelectorAll<HTMLElement>("[data-card-skip]")];
    expect(skips.map((each) => [Boolean(each.closest("[data-approval-fallback]")), Boolean(each.closest("[inert]"))])).toEqual(expect.arrayContaining([[false, true], [true, false]]));
    expect(skips).toHaveLength(2);
  });
});