// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";
import { pendingApprovals } from "./PendingApproval";
import { InlineApproval } from "./InlineApproval";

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
const held = (expiresAt: number): Message => ({
  id: "approval", role: "bot", kind: "options", at: 1,
  card: {
    title: "Approval needed", subtitle: "Read a report", tool: "library.read",
    toolInput: '{"reportName":"June report","copies":3}',
    options: ["Allow", "Deny"], requestId: "request", expiresAt,
    ownerRule: { tool: "library.read", scope: { report: "June report" }, description: "Read the June report" },
  },
});

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
function show(message: Message) {
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(InlineApproval, { pending: pendingApprovals([message])[0]!, threadId: "report-thread", bot })));
}

afterEach(() => {
  if (root) flushSync(() => root.unmount());
  host.remove();
  send.mockClear();
});

it("shows the real arguments and sends a durable rule from its own Always allow button", () => {
  const expiry = Date.now() + 60_000;
  show(held(expiry));
  expect(host.textContent).toContain("Ledger Agent");
  expect(host.textContent).toContain("June report");
  expect(host.querySelector("time")?.dateTime).toEqual(new Date(expiry).toISOString());
  const always = host.querySelector<HTMLButtonElement>("[data-always-allow]");
  expect(always?.closest("[data-inline-approval]")).toBeTruthy();
  flushSync(() => always!.click());
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    type: "decideRequest", threadId: "report-thread", requestId: "request", behavior: "allow", rule: "allow",
    settle: expect.objectContaining({ ruleSaved: expect.objectContaining({ behavior: "allow" }) }),
  }));
});

it("shows the expired state without active decision controls", () => {
  show(held(Date.now() - 1000));
  expect(host.textContent).toContain("Expired");
  expect(host.querySelector("[data-approval-actions]")).toBeNull();
});
