// @vitest-environment happy-dom
// Another sender gives a waiting email a new request id on the same message
// (#9799). An answer given around that change goes to the email the person was
// looking at, or nowhere, never to the request that waits beside it.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InboxApproval, InboxPayload } from "../../../shared/approvals-inbox";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const TEAM = "team@example.test";
const SALES = "sales@example.test";
const server = vi.hoisted(() => ({
  pending: [] as unknown[],
  dispatched: [] as Array<{ type: string; requestId?: string; behavior?: string; onError?: () => void }>,
  change: (_id: string, _from: string): Promise<unknown> => Promise.resolve({}),
}));
const answerApi = async (path: string, init?: { body?: string }) => {
  if (path === "/api/approvals?count=1") return { count: server.pending.length };
  if (path.startsWith("/api/approvals")) return { pending: [...server.pending], history: [], ignored: [], scopes: { org: false, team: false } } as unknown as InboxPayload;
  const ask = JSON.parse(init?.body ?? "{}") as { action?: string; requestId: string; from: string };
  return ask.action === "changeSender" ? server.change(ask.requestId, ask.from) : { addresses: [TEAM, SALES] };
};
vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("../lazy-screens", async () => ({ InboxTray: (await import("./InboxTray")).InboxTray }));
vi.mock("@/state/store/api", async (original) => ({ ...await original<object>(), api: (path: string, init?: { body?: string }) => answerApi(path, init) }));
vi.mock("@/state/store", async (original) => {
  const store = await original<typeof import("@/state/store")>();
  return {
    ...store,
    api: (path: string, init?: { body?: string }) => answerApi(path, init),
    useStore: () => ({
      state: { ...store.initialState, bots: [{ id: "b1", name: "Nova", color: "green", tasks: [] }], groups: [] },
      dispatch: (action: { type: string }) => { server.dispatched.push(action); },
    }),
  };
});

const { InboxTrayHost } = await import("./InboxTrayHost");
const { closeInboxTray, openInboxTray } = await import("@/lib/inbox-tray");
const { setLocale } = await import("@/lib/i18n");

const row = (name: string, at: number, requestId: string, card: object): InboxApproval => ({
  key: `t-${name}:${requestId}`, threadId: `t-${name}`, requestId, messageId: `m-${name}`, botId: "b1", botName: "Nova", scope: "mine", kind: "permission",
  at, decidable: true, bulk: true, risk: "read",
  message: { id: `m-${name}`, role: "bot", kind: "options", at, from: { botId: "b1", name: "Nova" }, card: { title: "Approval needed", options: ["Allow", "Deny"], requestId, requestType: "permission", ...card } },
});
const command = (at: number) => row("command", at, "command", { subtitle: "git status", tool: "Bash", toolInput: JSON.stringify({ command: "git status" }) });
const email = (name: string, at: number, requestId = name, from = TEAM) => row(name, at, requestId, {
  subtitle: `Send the email "${name}"`, tool: "send_email_draft", toolInput: JSON.stringify({ from, to: ["ada@example.test"], subject: name }),
  emailSendRequest: { id: requestId, draftKey: name, draft: { from, to: ["ada@example.test"], cc: [], bcc: [], subject: name, body: name }, connector: { kind: "bot", id: "gmail", label: "gmail" }, by: "me", status: "pending", at, ...(requestId === name ? {} : { at: at - 1, senderRevision: 1 }) },
});

let host: HTMLDivElement;
let root: Root;
const pause = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const tray = () => document.querySelector<HTMLElement>("[data-inbox-tray]")!;
const opened = () => tray().querySelector("[data-inbox-open]")?.getAttribute("data-key") ?? null;
const answers = () => server.dispatched.filter(({ type }) => type === "decideRequest" || type === "skipCard").map(({ requestId, behavior }) => [requestId, behavior]);
const key = async (k: string) => {
  const inside = tray().contains(document.activeElement) ? document.activeElement! : tray();
  await act(async () => { inside.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  await pause();
};
/** The list as the next poll reads it. */
const reread = async () => {
  await act(async () => { vi.advanceTimersByTime(6_000); });
  await pause();
};
async function open(pending: InboxApproval[], name: string) {
  server.pending = pending;
  await act(async () => { root.render(h(InboxTrayHost)); });
  await act(async () => { openInboxTray({ key: `t-${name}:${name}` }); });
  await pause(5);
  tray().focus();
  expect(opened()).toBe(`t-${name}:${name}`);
}
async function pick(address: string) {
  await act(async () => tray().querySelector<HTMLButtonElement>("[data-inbox-open] [data-email-sender] button")!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes(address))!.click());
  await pause();
}
const replace = (name: string, from: string) => {
  server.pending = (server.pending as InboxApproval[]).map((entry) => entry.threadId === `t-${name}` ? email(name, entry.at, `${name}-2`, from) : entry);
  return { requestId: `${name}-2` };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  setLocale("en");
  server.dispatched = [];
  server.change = async (id, from) => replace(id, from);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => { closeInboxTray(); root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe("an email whose sender changes in the Inbox tray", () => {
  const cases: Array<[string, () => InboxApproval[]]> = [
    ["a command", () => [command(1), email("alpha", 2)]],
    ["another email", () => [email("beta", 1), email("alpha", 2)]],
  ];
  it.each(cases)("stays the open one after %s, and Y answers it", async (_name, waiting) => {
    await open(waiting(), "alpha");
    await pick(SALES);
    await reread();
    expect(opened()).toBe("t-alpha:alpha-2");
    await key("y");
    expect(answers()).toEqual([["alpha-2", "allow"]]);
  });

  it.each(cases)("leaves one Allow in the tray after %s, its own", async (_name, waiting) => {
    await open(waiting(), "alpha");
    await pick(SALES);
    await reread();
    const allow = tray().querySelectorAll<HTMLButtonElement>("[data-decision=allow]");
    expect(allow).toHaveLength(1);
    await act(async () => allow[0]!.click());
    await pause();
    expect(answers()).toEqual([["alpha-2", "allow"]]);
  });

  it("takes no key while the server checks the address", async () => {
    server.change = () => new Promise(() => {});
    await open([command(1), email("alpha", 2)], "alpha");
    await pick(SALES);
    for (const each of ["y", "n", "s"]) await key(each);
    expect(answers()).toEqual([]);
    expect(opened()).toBe("t-alpha:alpha");
  });

  it("is followed when another window changed it", async () => {
    await open([command(1), email("alpha", 2)], "alpha");
    replace("alpha", SALES);
    await reread();
    expect(opened()).toBe("t-alpha:alpha-2");
  });

  it("comes back open when an answer to its old id was refused", async () => {
    await open([command(1), email("alpha", 2)], "alpha");
    replace("alpha", SALES);
    await key("y");
    expect(answers()).toEqual([["alpha", "allow"]]);
    expect(tray().querySelector("[data-outcome]")).toBeNull();
    await act(async () => server.dispatched.at(-1)!.onError!());
    await pause();
    expect(opened()).toBe("t-alpha:alpha-2");
  });
});
