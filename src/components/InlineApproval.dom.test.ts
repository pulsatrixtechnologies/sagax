// @vitest-environment happy-dom
import { act, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";
import { pendingApprovals, PendingApprovalBox } from "./PendingApproval";
import { InlineApproval } from "./InlineApproval";
import { approvalSurfaceKey, settleApproval } from "@/lib/approval-visibility";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";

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
  vi.unstubAllGlobals();
  interfaceLayoutChoice.set("sagax");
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

it("focuses the team setup dismissal when its inline actions become live", () => {
  const message = held(Date.now() + 60_000);
  show({ ...message, id: "team-setup", card: {
    ...message.card!, options: ["Apply", "Cancel"], teamSetupRequest: {
      version: 1, requestId: "request", botId: bot.id, threadId: "report-thread",
      reason: "Set up a review team", createdAt: 1, requesterRevision: "1",
      operations: [], newTeams: ["Review"],
    },
  } });
  const dismiss = host.querySelector("[data-approval-actions] button");
  expect(dismiss?.textContent).toBe("Cancel");
  expect(document.activeElement).toBe(dismiss);
});

it("shows the expired state without active decision controls", () => {
  show(held(Date.now() - 1000));
  expect(host.textContent).toContain("Expired");
  expect(host.querySelector("[data-approval-actions]")).toBeNull();
});

it("holds a custom rule decision while the durable write is in flight", async () => {
  const base = held(Date.now() + 60_000);
  const message = { ...base, id: "custom-approval", card: {
    ...base.card!, ownerRule: undefined,
    customRuleCandidate: { when: "Read monthly library reports", risks: [] },
  } };
  let saved!: (response: Response) => void;
  const save = vi.fn((_path: string, _options?: RequestInit) => new Promise<Response>((resolve) => { saved = resolve; }));
  vi.stubGlobal("fetch", save);
  show(message);
  const always = host.querySelector<HTMLButtonElement>("[data-always-allow]")!;
  const once = host.querySelector<HTMLButtonElement>("[data-approval-actions] button:last-child")!;
  flushSync(() => { always.click(); once.click(); });
  expect(save).toHaveBeenCalledOnce();
  expect(JSON.parse(String(save.mock.calls[0]?.[1]?.body ?? "{}"))).toMatchObject({ behavior: "allow", when: "Read monthly library reports" });
  expect(send).not.toHaveBeenCalled();
  await act(async () => saved(new Response("{}", { headers: { "content-type": "application/json" } })));
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "decideRequest", behavior: "allow" }));
  expect(host.querySelector("[data-approval-actions]")).toBeNull();
});

it("keeps both inline decisions active when two threads reuse the request id", () => {
  document.body.append(host);
  root = createRoot(host);
  const pending = pendingApprovals([held(Date.now() + 60_000)])[0]!;
  flushSync(() => root.render(createElement("div", {}, ...["one", "two"].map((threadId) =>
    createElement(InlineApproval, { key: threadId, pending, threadId, bot })))));
  const choices = host.querySelectorAll<HTMLButtonElement>("[data-approval-actions] button:last-child");
  expect(choices).toHaveLength(2);
  for (const button of choices) flushSync(() => button.click());
  expect(send.mock.calls.map(([action]) => action.threadId)).toEqual(["one", "two"]);
});

it("shares a decision with a task or routine head before the composer loads it", () => {
  const pending = pendingApprovals([{ ...held(Date.now() + 60_000), id: "head-approval" }])[0]!;
  const threadId = "report-thread";
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(PendingApprovalBox, { approvals: [pending], threadId, botFor: () => undefined, onCancelTurn: () => {} })));
  const once = host.querySelector<HTMLButtonElement>("[data-approval-actions] button:last-child")!;
  flushSync(() => { once.click(); once.click(); });
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "decideRequest", behavior: "allow" }));
  flushSync(() => root.render(createElement(InlineApproval, { pending, threadId, bot })));
  expect(host.querySelector("[data-approval-actions]")).toBeNull();
});

it("gives an email its answers back once a change of sender gave it a new request, and only then", () => {
  const email = (requestId: string, origin?: string): Message => ({
    id: origin ? "relayed-email" : "email", role: "bot", kind: "options", at: 1,
    card: {
      title: "Send an email", subtitle: "", tool: "mail.send", options: ["Allow", "Deny"], requestId,
      emailSendRequest: { id: requestId, draftKey: "draft", draft: { from: "ada@example.org", to: ["cleo@example.org"], cc: [], bcc: [], subject: "Notes", body: "Hello" }, connector: { kind: "bot", id: "mail", label: "mail" } },
      ...(origin ? { approvalOrigin: { threadId: "worker-thread", requestId: origin, messageId: "origin" } } : {}),
    },
  } as unknown as Message);
  const draw = (message: Message) => flushSync(() => root.render(createElement(InlineApproval, { pending: pendingApprovals([message])[0]!, threadId: "report-thread", bot })));
  const answers = () => host.querySelector("[data-approval-actions]") !== null;
  const answer = (message: Message) => flushSync(() => settleApproval(approvalSurfaceKey(message, "report-thread")));
  show(email("first"));
  answer(email("first"));
  expect(answers()).toBe(false);
  draw(email("second"));
  expect(answers()).toBe(true);
  // answered on the new request: a list that still holds the old one changes nothing
  answer(email("second"));
  draw(email("first"));
  expect(answers()).toBe(false);
  draw(email("second"));
  expect(answers()).toBe(false);
  // The page stays open across a server downgrade. The older writer
  // changes the sender without recording a revision.
  const newer = email("revision");
  Object.assign(newer, { at: 12 });
  Object.assign(newer.card!.emailSendRequest!, { senderRevision: 1, at: 10 });
  draw(newer);
  answer(newer);
  // An unseen original created before the message arrived cannot be
  // a sender change, even when the clock went back at revision one.
  const original = email("original");
  Object.assign(original, { at: 12 });
  Object.assign(original.card!.emailSendRequest!, { at: 12 });
  draw(original);
  expect(answers()).toBe(false);
  const legacy = email("legacy");
  Object.assign(legacy, { at: 12 });
  Object.assign(legacy.card!.emailSendRequest!, { at: 13 });
  draw(legacy);
  expect(answers()).toBe(true);
  draw(newer);
  expect(answers()).toBe(false);
  // one relayed request is drawn under two ids: the second is not a new one
  draw(email("relay-1", "origin-request"));
  answer(email("relay-1", "origin-request"));
  draw(email("relay-2", "origin-request"));
  expect(answers()).toBe(false);
});

it("reviews both actions and their sources and warnings before confirming the batch", () => {
  const batch = (["create", "update"] as const).map((action, i) => ({
    action, stagedId: String(i), name: "skill" + i, gist: "Notes", source: "folder" + i,
    warnings: ["warning" + i], outcome: "waiting" as const,
  }));
  show({ id: "batch-review", role: "bot", kind: "options", at: 1, card: {
    requestId: "batch-review", tool: "stage_skill", title: "Review", subtitle: "Notes", options: ["Allow", "Deny"],
    skillRequest: { ...batch[0]!, version: 1, requestId: "batch-review", botId: bot.id, threadId: "report-thread",
      createdAt: 1, batch, preview: "Notes", sha256: "a".repeat(64) },
  } });
  for (const [i, action] of ["Enable", "Update"].entries()) {
    const row = host.querySelector(`[data-skill-batch-item="skill${i}"]`);
    for (const part of [action, "folder" + i, "warning" + i, "Waiting"]) expect(row?.textContent).toContain(part);
  }
  expect(host.querySelector("[data-approval-actions]")?.textContent).toContain("Confirm");
});

const COMMAND = "git push origin fix/signup && gh pr create --fill";
const runs = (command: string, expiresAt: number): Message => ({
  id: "command", role: "bot", kind: "options", at: 1,
  card: {
    title: "", subtitle: command, tool: "Bash", toolInput: JSON.stringify({ command }),
    options: ["Allow", "Deny"], requestId: "request-command", expiresAt,
  },
});
const written = (text: string) => (host.textContent ?? "").split(text).length - 1;
const timeText = () => host.querySelector("time")?.textContent;

describe.each(INTERFACE_LAYOUT_IDS)("in the %s layout", (layout) => {
  beforeEach(() => interfaceLayoutChoice.set(layout));

  it.each([COMMAND, `echo ${"a".repeat(200)}`, "printf one\nprintf  two"])("writes the command once, whole (%#)", (command) => {
    show(runs(command, Date.now() + 7 * 86_400_000));
    expect(written(command)).toBe(1);
    expect(written(command.slice(0, 12))).toBe(1);
    expect(timeText()).toBe("Expires in 7 days");
    // the whole request stays one tap away
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-technical-details] button")!.click());
    expect(host.querySelector("pre")?.textContent).toContain(JSON.stringify(command));
  });

  it("counts seconds under an hour", () => {
    show(runs(COMMAND, Date.now() + 20 * 60_000));
    expect(timeText()).toBe("Expires in 20:00");
  });
});

const LONG = `echo ${"a".repeat(200)}`;
const summaryText = () => host.querySelector("[data-approval-summary]")?.textContent ?? "";

it("writes the command of a card without arguments once", () => {
  const message = runs(LONG, Date.now() + 60_000);
  show({ ...message, card: { ...message.card!, toolInput: undefined } });
  expect(written(LONG)).toBe(1);
  expect(written(LONG.slice(0, 12))).toBe(1);
});

it("keeps the pinned card's line until Details write the command", () => {
  const message = runs(LONG, Date.now() + 60_000);
  const pending = pendingApprovals([{ ...message, card: { ...message.card!, toolInput: undefined } }])[0]!;
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(PendingApprovalBox, { approvals: [pending], threadId: "report-thread", botFor: () => undefined, onCancelTurn: () => {} })));
  expect(summaryText()).toContain(LONG.slice(0, 12));
  flushSync(() => host.querySelector<HTMLButtonElement>("[data-approval-preview] button")!.click());
  expect(summaryText()).not.toContain(LONG.slice(0, 12));
  expect(written(LONG)).toBeGreaterThan(0);
});

it.each([
  ["mcp__claude_ai_Microsoft_365__outlook_send_mail", { to: ["a@example.com"], subject: "June report" }, "June report"],
  ["mcp__claude_ai_Microsoft_365__sharepoint_upload_file", { name: "report.txt", content: "June" }, "report.txt"],
])("keeps a line that says something else (%s)", (tool, args, said) => {
  const message = runs(COMMAND, Date.now() + 60_000);
  show({ ...message, card: { ...message.card!, tool, subtitle: JSON.stringify(args), toolInput: JSON.stringify(args) } });
  expect(summaryText()).toContain(said);
});

it("keeps a line that is only the start of the command, not marked as cut", () => {
  const message = runs(COMMAND, Date.now() + 60_000);
  show({ ...message, card: { ...message.card!, subtitle: "git push origin" } });
  expect(summaryText()).toContain("git push origin");
  expect(written(COMMAND)).toBe(1);
});

it("keeps a line cut with an ellipsis that is not the start of the command", () => {
  const message = runs(COMMAND, Date.now() + 60_000);
  show({ ...message, card: { ...message.card!, subtitle: "Publish the signup fix\u2026" } });
  expect(summaryText()).toContain("Publish the signup fix");
});

it("drops a line that differs from the command only by its line breaks and spaces", () => {
  const message = runs("printf one\nprintf  two", Date.now() + 60_000);
  show({ ...message, card: { ...message.card!, subtitle: "printf one printf two" } });
  expect(summaryText()).not.toContain("printf");
});

it.each(INTERFACE_LAYOUT_IDS)("lists every sleep return path before the answer in %s", layout => {
  interfaceLayoutChoice.set(layout);
  const message = held(Date.now() + 60000);
  const returnPaths = Array.from({ length: 20 }, (_, i) => `/work/reports/report-${i}.txt`);
  Object.assign(message.card!, { tool: "mcp__sagax-desktop__write_file", subtitle: "Return 20 files", toolInput: JSON.stringify({ returnPaths }) });
  show(message);
  expect([...host.querySelectorAll("[data-return-paths] li")].map(row => row.textContent)).toEqual(returnPaths);
});

it.each(INTERFACE_LAYOUT_IDS)("leaves scrolling to the dock for grouped returns in %s", layout => {
  interfaceLayoutChoice.set(layout);
  const message = held(Date.now() + 60000);
  const returnPaths = Array.from({ length: 20 }, (_, i) => `/work/reports/report-${i}.txt`);
  Object.assign(message.card!, { tool: "mcp__sagax-desktop__write_file", subtitle: "Return 20 files", toolInput: JSON.stringify({ returnPaths }) });
  const pending = pendingApprovals([message])[0]!;
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(InlineApproval, { pending, threadId: "report-thread", bot, fallback: { cancel: () => {}, source: host } })));
  const list = host.querySelector("[data-return-paths]")!;
  expect(list.lastElementChild?.textContent).toBe(returnPaths[19]);
  expect(list.className).not.toMatch(/overflow-y-auto|max-h-|overscroll-contain/);
});

it.each([
  { seen: true, rollback: false }, { seen: false, rollback: false },
  { seen: true, rollback: true }, { seen: false, rollback: true },
])("only accepts the newest sender when the old request arrives late (seen before: $seen, clock rollback: $rollback)", ({ seen, rollback }) => {
  const email = (at: number): Message => ({
    id: `late-${seen}-${rollback}`, role: "bot", kind: "options", at: 1,
    card: {
      title: "Send", subtitle: "", tool: "mail.send", options: ["Allow", "Deny"], requestId: String(at),
      emailSendRequest: { ...(rollback ? { at: 3 - at, senderRevision: at } : { at }), id: String(at), draftKey: "draft", draft: { to: ["ada@example.org"], cc: [], bcc: [], subject: "Notes", body: "Hello" }, connector: { kind: "bot", id: "mail", label: "mail" } },
    },
  } as unknown as Message);
  const draw = (at: number) => flushSync(() => root.render(createElement(InlineApproval, { pending: pendingApprovals([email(at)])[0]!, threadId: "report-thread", bot })));
  show(email(seen ? 1 : 2));
  if (seen) draw(2);
  else flushSync(() => settleApproval(approvalSurfaceKey(email(2), "report-thread")));
  draw(1);
  const deny = host.querySelector<HTMLButtonElement>("[data-approval-actions] button");
  if (deny) flushSync(() => deny.click());
  draw(2);
  expect(Boolean(host.querySelector("[data-approval-actions]"))).toBe(seen);
  expect(deny).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
