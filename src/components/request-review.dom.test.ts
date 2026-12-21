// @vitest-environment happy-dom
// [D-20261221-130] a routine that will use its bot's saved logins and keys:
// the closed card offers "View the request", never Confirm; Confirm comes
// once the whole request was on screen, and sends the card's print back.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";
import { buildTray } from "./floating-bots/tray";
import { InlineApproval } from "./InlineApproval";
import { pendingApprovals, PendingApprovalBox } from "./PendingApproval";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), useStore: () => ({ dispatch: send }) }));
vi.mock("@/state/store-selector", async (original) => ({ ...await original<typeof import("@/state/store-selector")>(), useStoreDispatch: () => send }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));

const PRINT = "a1".repeat(32);
const TEXT = "Action: Create routine\nName: Invoices\nSchedule: Trigger: incoming email\nSaved logins and keys: once confirmed.\n\nInstructions:\nFile it.\n\nInstructions:\nA line of the instructions.";
const bot = { id: "bot", name: "Nimbus" } as unknown as Bot;
let drawn = 0;
/** A new message each time: an answered card stays answered on every surface. */
const card = (request: Record<string, unknown> = { reviewFirst: true, shown: PRINT }): Message => ({
  id: `m${++drawn}`, role: "bot", kind: "options", at: 1,
  card: {
    title: "Schedule “Invoices”?", subtitle: TEXT, options: ["Confirm", "Cancel"], requestId: "r1", tool: "schedule_routine",
    ownerRule: { tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" },
    routineRequest: { version: 1, requestId: "r1", botId: "bot", threadId: "t1", createdAt: 1, operation: { action: "create", routine: {} }, ...request },
  },
} as unknown as Message);

/** The text's box: `total` high, `view` of it in view. */
let total = 100;
const view = 100;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  total = 100;
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return view; } });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return total; } });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 } as DOMRect);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  send.mockClear();
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
});

const inline = (message: Message) => createElement(InlineApproval, { pending: pendingApprovals([message])[0]!, threadId: "t1", bot });
const box = (message: Message) => createElement(PendingApprovalBox, { approvals: pendingApprovals([message]), threadId: "t1", botFor: () => bot, onCancelTurn: () => {} });
const show = (element: ReturnType<typeof inline> | ReturnType<typeof box>) => flushSync(() => root.render(element));
const button = (decision: string) => host.querySelector<HTMLButtonElement>(`[data-decision='${decision}']`);
const press = (decision: string) => flushSync(() => button(decision)!.click());

describe.each([["in the chat", inline], ["over the composer", box]])("a card that gives its routine the saved logins, %s", (_where, draw) => {
  it("closed: View the request in Confirm's place, no Always allow, Cancel stays", () => {
    show(draw(card()));
    expect(button("allow")).toBeNull();
    expect(host.querySelector("[data-always-allow]")).toBeNull();
    expect(button("review")?.textContent).toBe("View the request");
    press("deny");
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", behavior: "deny" }));
  });

  it("Confirm comes with the whole request on screen, and sends the card's print back", () => {
    show(draw(card()));
    press("review");
    expect(send).not.toHaveBeenCalled();
    expect(host.querySelector("[data-request-text]")?.textContent).toContain("A line of the instructions.");
    expect(button("allow")?.textContent).toBe("Confirm");
    press("allow");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "decideRequest", behavior: "allow", reviewedSha256: PRINT }));
  });

  it("a long request: Continue until its last line was in view", () => {
    total = 250;
    show(draw(card()));
    press("review");
    expect(button("allow")).toBeNull();
    expect(button("review")?.textContent).toBe("Continue reading");
    const text = host.querySelector<HTMLElement>("[data-request-text]")!;
    press("review");
    expect(text.scrollTop).toBe(60);
    expect(button("allow")).toBeNull();
    text.scrollTop = 150;
    flushSync(() => text.dispatchEvent(new Event("scroll")));
    expect(button("allow")).not.toBeNull();
    // closed again: the request is offered again, never Confirm
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-proposal-details] button")!.click());
    expect(button("allow")).toBeNull();
    expect(button("review")?.textContent).toBe("View the request");
  });

  it("a text whose end is below the window is not read yet, though nothing in it scrolls", () => {
    const below = window.innerHeight + 200;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    rect.mockReturnValue({ top: below - 100, bottom: below, left: 0, right: 100, width: 100, height: 100 } as DOMRect);
    show(draw(card()));
    press("review");
    expect(button("allow")).toBeNull();
    expect(button("review")?.textContent).toBe("Continue reading");
    // the page moved: the end is in the window
    rect.mockReturnValue({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 } as DOMRect);
    flushSync(() => host.querySelector("[data-request-text]")!.dispatchEvent(new Event("scroll")));
    expect(button("allow")).not.toBeNull();
  });

  it("a card drawn again starts closed", () => {
    show(draw(card()));
    press("review");
    expect(button("allow")).not.toBeNull();
    show(createElement("div") as never);
    show(draw(card()));
    expect(button("allow")).toBeNull();
  });

  it("every other routine card keeps Confirm, closed too", () => {
    show(draw(card({ shown: PRINT })));
    expect(button("review")).toBeNull();
    press("allow");
    expect(send.mock.calls[0]![0].reviewedSha256).toBeUndefined();
  });
});

it("each field is its own block and the instructions theirs: a label inside the instructions stays inside", () => {
  show(inline(card()));
  press("review");
  expect([...host.querySelectorAll("[data-request-field]")].map((field) => field.textContent)).toEqual([
    "Action: Create routine", "Name: Invoices", "Schedule: Trigger: incoming email", "Saved logins and keys: once confirmed.",
  ]);
  expect(host.querySelector("[data-request-instructions]")?.textContent).toBe("File it.\n\nInstructions:\nA line of the instructions.");
});

it("the desktop mascot's tray says the card is read in the app", () => {
  const approval = { threadId: "t1", requestId: "r1", tool: "schedule_routine", detail: "x" };
  const build = (review: boolean) => buildTray({ botId: "bot", list: null, approvals: [{ ...approval, ...(review ? { review: true } : {}) }], loading: false, now: 0, title: (tool) => tool });
  expect(build(true).tray.items[0]).toMatchObject({ kind: "approval", review: true });
  expect(build(true).targets.get("a0")).toMatchObject({ review: true });
  expect(build(false).tray.items[0]).not.toHaveProperty("review");
});
