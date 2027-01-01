// @vitest-environment happy-dom
// The sender of a waiting email (#9799): chosen in the card's own "From" row,
// apart from the answers, which stay locked only while the server checks.
import { act, createElement as h, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailSenderPath, SENDER_CHANGE_MS, SENDER_RETRY_MS } from "@/lib/email-approval";
import { setLocale, t } from "@/lib/i18n";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { hideInZone } from "@/lib/ui-layout/draft";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import type { Message } from "@/state/store";
import { api } from "@/state/store/api";
import { EmailCard } from "./EmailCard";
import { InlineApproval } from "./InlineApproval";
import { PendingApprovalActions, PendingApprovalBox, PendingApprovalPanel, pendingApprovals } from "./PendingApproval";
import { WaitingOnYou } from "./task/WaitingOnYou";

vi.mock("@/state/store/api", async (original) => ({ ...await original<typeof import("@/state/store/api")>(), api: vi.fn() }));
vi.mock("@/state/store-selector", async (original) => ({
  ...await original<typeof import("@/state/store-selector")>(), useStoreDispatch: () => vi.fn(),
}));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));
vi.mock("./PendingApproval.tsx-parts/AlwaysAllowRules", async (original) => ({
  ...await original<object>(), AlwaysAllowRecipients: () => h("button", {}, "Always allow"),
}));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const team = "team@example.test";
const sales = "sales@example.test";
const bot = { id: "bot", name: "Pepper" };
const draft = { from: team, to: ["ada@example.test"], cc: [], bcc: [], subject: "Agenda", body: "Agenda" };
let thread = 0;
const email = (id: string, from = team, account = "gmail") => pendingApprovals([{
  id: "row", role: "bot", kind: "options", at: 1, from: { botId: "bot", name: "Pepper" },
  card: {
    title: "Approval needed", subtitle: `Send the email "Agenda" to ada@example.test with gmail from ${from}`, tool: "send_email_draft",
    toolInput: JSON.stringify({ from, to: draft.to, cc: [], subject: "Agenda", connector: "gmail" }), options: ["Allow", "Deny"], requestId: id, requestType: "permission",
    emailSendRequest: { id, draftKey: "k", draft: { ...draft, from }, connector: { kind: "bot", id: account, label: account }, by: "me", status: "pending", at: 1 },
  },
} as unknown as Message])[0]!;
type Ask = { action: string; requestId: string; from?: string };
/** What the server answers, by action. */
let answer: (ask: Ask, init: { timeoutMs?: number }) => Promise<unknown>;
const offered = (...addresses: string[]) => Promise.resolve({ addresses });

let root: Root;
let host: HTMLDivElement;
const menus = () => [...host.querySelectorAll<HTMLButtonElement>("[data-email-sender] [data-pill-select]")];
const locked = () => host.querySelectorAll("[data-email-answers][inert]").length;
/** The transcript's card and another copy of it, as the sheet or the float draws one. */
let painted = -1;
function Painted({ id }: { id: string }) {
  useLayoutEffect(() => { painted = menus().length; }, [id]);
  return null;
}
const copies = (id: string, from?: string, account?: string) => act(async () => root.render(["one", "two"].map((key) => h("section", { key },
  h(Painted, { id }),
  h(PendingApprovalPanel, { inline: true, pending: email(id, from, account), threadId: `thread-${thread}`, count: 1, index: 0, bot }),
  h(PendingApprovalActions, { variant: "inline", pending: email(id, from, account), threadId: `thread-${thread}`, bot, onCancelTurn: () => {} })))));
const pick = async (address: string) => {
  await act(async () => menus()[0]!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.includes(address))!.click());
};

beforeEach(() => {
  thread += 1;
  setLocale("en");
  answer = () => offered(team, sales);
  vi.mocked(api).mockReset().mockImplementation(((_path: string, init: { body: string; timeoutMs?: number }) => answer(JSON.parse(init.body), init)) as never);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  resetUiLayoutStoreForTests();
  vi.useRealTimers();
});

describe("the sender of a waiting email", () => {
  it("stands in place of the address in the details, never among the answers", async () => {
    await copies("place");
    expect(menus()).toHaveLength(2);
    for (const menu of menus()) {
      expect(menu.textContent).toContain(team);
      expect(menu.closest("dd")?.previousElementSibling?.textContent).toBe("From");
      expect(menu.closest("[data-approval-actions]")).toBeNull();
    }
    expect([...host.querySelectorAll("[data-approval-actions]")].map((row) => row.querySelectorAll("button").length)).toEqual([3, 3]);
  });

  it.each(["one address", "an unread list", "the menu hidden from Customize"])("leaves the card as any other with %s", async (why) => {
    if (why === "one address") answer = () => offered(team);
    if (why === "an unread list") answer = () => Promise.resolve({ addresses: [], unchecked: true });
    if (why.startsWith("the menu")) setUiLayout(hideInZone(defaultUiLayout(), "emailApproval", "sender"));
    await copies("plain");
    const drawn = host.innerHTML;
    answer = () => new Promise(() => {});
    await act(async () => root.render(null));
    thread += 1;
    await copies("plain");
    expect(drawn).toBe(host.innerHTML);
    expect(drawn).toContain(team);
    expect(drawn).not.toContain("data-email");
  });

  it("locks every copy while the server checks, then shows the new card's menu at once", async () => {
    let done!: (value: unknown) => void;
    answer = (ask) => ask.action === "changeSender" ? new Promise((resolve) => { done = resolve; }) : offered(team, sales);
    await copies("old");
    await pick(sales);
    expect(vi.mocked(api).mock.calls.at(-1)?.[0]).toBe(emailSenderPath(`thread-${thread}`));
    expect(JSON.parse(String(vi.mocked(api).mock.calls.at(-1)?.[1]?.body))).toEqual({ action: "changeSender", requestId: "old", botId: "bot", from: sales });
    expect(locked()).toBe(2);
    expect(host.querySelector<HTMLElement>("[data-email-answers]")!.style.opacity).toBe("0.45");
    await act(async () => done({ requestId: "new" }));
    // the old request takes no answer any more, even before its card is replaced
    expect(locked()).toBe(2);
    answer = () => new Promise(() => {});
    await copies("new", sales);
    expect(locked()).toBe(0);
    expect(menus()[0]!.textContent).toContain(sales);
    // in its first paint already: a card that folds and grows again loses its place
    expect(painted).toBe(2);
  });

  it("never offers one account's addresses on another's card", async () => {
    await copies("gmail");
    answer = () => new Promise(() => {});
    await copies("outlook", team, "outlook");
    expect(painted).toBe(0);
    expect(menus()).toHaveLength(0);
  });

  it("gives up on a change that never answers, says so and unlocks the answers", async () => {
    answer = (ask, init) => ask.action === "changeSender"
      ? new Promise((_, fail) => setTimeout(() => fail(new DOMException("signal timed out", "TimeoutError")), init.timeoutMs ?? 1e9)) : offered(team, sales);
    vi.useFakeTimers();
    await copies("slow");
    await pick(sales);
    await act(async () => vi.advanceTimersByTimeAsync(SENDER_CHANGE_MS - 1));
    expect(locked()).toBe(2);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(locked()).toBe(0);
    expect([...host.querySelectorAll("[data-email-sender] [role=alert]")].map((line) => line.textContent)).toEqual(Array(2).fill(t("error.plain.timeout")));
    expect(menus()[0]!.disabled).toBe(false);
  });

  it("removes a refused address from every copy and keeps the reason in view", async () => {
    answer = (ask) => ask.action === "changeSender" ? Promise.reject(new Error("refused")) : offered(team, sales);
    await copies("refused");
    const change = answer;
    answer = (ask, init) => ask.action === "changeSender" ? change(ask, init) : offered(team);
    await pick(sales);
    expect(locked()).toBe(0);
    expect(menus()).toHaveLength(0);
    expect(host.querySelectorAll("[data-email-sender] [role=alert]")).toHaveLength(2);
  });

  it("brings the menu back by itself once a failed list can be read", async () => {
    vi.useFakeTimers();
    answer = () => Promise.resolve({ addresses: [], unchecked: true });
    await copies("down");
    answer = () => Promise.reject(new Error("offline"));
    await act(async () => vi.advanceTimersByTimeAsync(SENDER_RETRY_MS[0]!));
    expect(menus()).toHaveLength(0);
    answer = () => offered(team, sales);
    await act(async () => vi.advanceTimersByTimeAsync(SENDER_RETRY_MS[1]!));
    expect(menus()).toHaveLength(2);
  });

  it("keeps a withdrawn conversation row findable, for an email with a menu only", async () => {
    interfaceLayoutChoice.set("grok");
    const row = (id: string) => act(async () => root.render(h(InlineApproval, { key: id, pending: email(id), threadId: `thread-${thread}`, bot,
      conversationLine: { card: email(id).message.card!, end: false, status: "Waiting" } })));
    await row("row");
    const outer = () => host.querySelector<HTMLElement>("[data-approval-buttons]")!;
    expect(menus()).toHaveLength(1);
    const withdrawn = outer().inert ? "invisible" : "";
    expect(outer().className).toContain(withdrawn);
    answer = () => offered(team);
    thread += 1;
    await row("alone");
    expect(menus()).toHaveLength(0);
    expect(outer().hasAttribute("class")).toBe(false);
  });

  it("offers nothing for the same address written with a capital", async () => {
    answer = () => offered(team);
    await copies("capital", "Team@example.test");
    expect(menus()).toHaveLength(0);
    answer = () => offered(team, sales);
    thread += 1;
    await copies("capital-two", "Team@example.test");
    expect(menus()[0]!.textContent).toContain(team);
  });

  const other = (id: string) => {
    const pending = email(id);
    return { ...pending, message: { ...pending.message, id: `row-${id}`, card: { ...pending.message.card!, subtitle: `Other ${id}` } } };
  };
  const stepTo = (label: string) => act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());

  it("stays the request on screen in a stepper, picked or not", async () => {
    const box = (id: string, before: string[], after: string[] = []) => act(async () => root.render(h(PendingApprovalBox, {
      approvals: [...before.map(other), email(id), ...after.map(other)], threadId: `thread-${thread}`, botFor: () => undefined, onCancelTurn: () => {},
    })));
    await box("first", ["a"]);
    await stepTo(t("approval.stepper.next"));
    expect(host.textContent).toContain("Agenda");
    expect(host.textContent).toContain(t("approval.position", { index: 2, count: 2 }));
    await box("first-2", ["a"]);
    expect(host.textContent).toContain(t("approval.position", { index: 2, count: 2 }));
    // never picked, and a request that was folded under it stands on its own again
    await act(async () => root.render(null));
    await box("second", [], ["a"]);
    expect(host.textContent).toContain(t("approval.position", { index: 1, count: 2 }));
    await box("second-2", ["b"], ["a"]);
    expect(host.textContent).toContain(t("approval.position", { index: 2, count: 3 }));
  });

  it("stays the request on screen at the head of a task", async () => {
    const head = (id: string) => act(async () => root.render(h(WaitingOnYou, {
      items: [other("a"), email(id)].map((pending) => ({ kind: "approval" as const, pending, threadId: "task", botId: "bot" })),
      threadId: "task", botFor: () => undefined, onCancel: () => {},
    })));
    await head("task");
    await stepTo(t("approval.stepper.next"));
    await head("task-2");
    expect(host.textContent).toContain(t("approval.position", { index: 2, count: 2 }));
  });

  it("names the chosen sender when the original draft is opened again", async () => {
    answer = () => Promise.resolve({ send: { from: sales, status: "pending" } });
    vi.mocked(api).mockImplementation((() => Promise.resolve({ send: { from: sales, status: "pending" } })) as never);
    await act(async () => root.render(h(EmailCard, { threadId: "thread", botId: "bot", draft })));
    expect(host.textContent).toContain(sales);
    expect(host.textContent).not.toContain(team);
    expect(host.querySelector("[data-email-send]")).toBeNull();
  });
});
