// @vitest-environment happy-dom
// #8497: a confirm dialog over the chat must not change the approval card
// behind it. While the dialog is open the card keeps its Deny / Always allow
// / Allow once buttons, and a real panel covering the column still withdraws
// the card to the composer's reminder.
import { act, createElement, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockApprovalGeometry } from "@/testing/approval-geometry";
import { approvalSurfaceKey, useApprovalSurface } from "@/lib/approval-visibility";
import { setLocale } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { pendingApprovals, type Pending } from "./PendingApproval";
import { InlineApproval } from "./InlineApproval";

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

/** Stands in for the composer's reminder: the fallback surface of the same id. */
function FallbackSource() {
  const ref = useRef<HTMLDivElement>(null);
  useApprovalSurface(ref, [key], true);
  return createElement("div", { ref, "data-fallback-source": "" });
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

beforeEach(() => {
  setLocale("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  cover = () => null;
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
  it("keeps its three buttons while a confirm dialog covers the chat", async () => {
    const overlay = document.createElement("div");
    overlay.setAttribute("data-modal-overlay", "");
    document.body.append(overlay);
    cover = () => overlay;
    mount(createElement("div", null, createElement(InlineApproval, { pending, threadId: "report-thread", bot }), createElement(FallbackSource, null)));
    await act(async () => {});
    const buttons = container.querySelectorAll("[data-inline-approval] [data-approval-buttons] button");
    expect(Array.from(buttons, (button) => button.textContent)).toEqual(["Deny", "Always allow", "Allow once"]);
    expect(card()?.hasAttribute("inert")).toBe(false);
    expect(container.querySelector("[data-approval-actions]")).toBeTruthy();
    overlay.remove();
  });

  it("still withdraws the card when a real panel covers the column", async () => {
    const sheet = document.createElement("section");
    document.body.append(sheet);
    cover = () => sheet;
    mount(createElement("div", null, createElement(InlineApproval, { pending, threadId: "report-thread", bot }), createElement(FallbackSource, null)));
    await act(async () => {});
    expect(card()?.hasAttribute("inert")).toBe(true);
    sheet.remove();
  });
});