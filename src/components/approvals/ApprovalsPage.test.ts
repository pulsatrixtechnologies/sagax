// @vitest-environment happy-dom
// The Approvals screen in a DOM: the list and its filters (combined, kept in
// the address), the keys (J / K, Y / N, X, Escape), a single answer through
// the conversation's own decideRequest, the bulk answer (once, never
// remembered, with what it leaves), the calm empty state, the History, and
// never an id on screen.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InboxApproval, InboxPayload } from "../../../shared/approvals-inbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UUID = "3f2b8c1e-9a4d-4e6b-8f1a-2c3d4e5f6a7b";
const fixture = vi.hoisted(() => ({
  payload: { pending: [], history: [], scopes: { org: false, team: false } } as unknown as InboxPayload,
  calls: [] as Array<{ path: string; body?: unknown }>,
  dispatch: [] as unknown[],
}));

vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));
vi.mock("../DesktopCapabilities", async (importOriginal) => ({ ...(await importOriginal<typeof import("../DesktopCapabilities")>()), WindowDragStrip: () => null }));
vi.mock("@/components/Avatar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Avatar")>()),
  BotAvatar: ({ bot }: { bot: { name: string } }) => createElement("span", { "data-avatar": bot.name }),
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: { ...original.initialState, bots: [{ id: "b1", name: "Nova", color: "green", tasks: [] }, { id: "b2", name: "Pixel", color: "orange", tasks: [] }], groups: [] },
      dispatch: (action: unknown) => { fixture.dispatch.push(action); },
    }),
    api: async (path: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      fixture.calls.push({ path, body });
      if (path === "/api/approvals/ignored") {
        const { threadId, requestId, ignored } = body;
        const key = `${threadId}:${requestId}`;
        const pending = fixture.payload.pending;
        const hidden = fixture.payload.ignored ?? [];
        const entry = (ignored ? pending : hidden).find((row) => row.key === key)!;
        fixture.payload = { ...fixture.payload,
          pending: ignored ? pending.filter((row) => row.key !== key) : [...pending, entry],
          ignored: ignored ? [...hidden, entry] : hidden.filter((row) => row.key !== key),
        };
        return { ok: true };
      }
      if (path.startsWith("/api/approvals/bulk")) {
        const items = (body as { items: Array<{ threadId: string; requestId: string }> }).items;
        const keys = new Set(items.map((item) => `${item.threadId}:${item.requestId}`));
        fixture.payload = { ...fixture.payload, pending: fixture.payload.pending.filter((entry) => !keys.has(entry.key)) };
        return { decision: body.decision, answered: keys.size, results: [...keys].map((key) => ({ key, ok: true })) };
      }
      if (path === "/api/approvals?count=1") return { count: fixture.payload.pending.length };
      if (path.startsWith("/api/approvals")) return fixture.payload;
      throw new Error(`unexpected ${path}`);
    },
  };
});

const { ApprovalsPage } = await import("./ApprovalsPage");
const { SidebarInboxBell } = await import("../SidebarInboxBell");
const { publishInboxNotices } = await import("@/lib/inbox-notices");
const { setLocale } = await import("@/lib/i18n");

function permission(id: string, botId: string, botName: string, ageMin: number, command: string, patch: Partial<InboxApproval> = {}): InboxApproval {
  return {
    key: `t-${id}:req-${id}`, threadId: `t-${id}`, requestId: `req-${id}`, botId, botName, scope: "mine", kind: "permission",
    at: Date.now() - ageMin * 60_000, decidable: true, bulk: true, risk: "execute", destination: "computer", tool: "Bash",
    message: {
      id: `m-${id}`, role: "bot", kind: "options", at: Date.now() - ageMin * 60_000,
      card: { title: "Approval needed", subtitle: command, toolInput: JSON.stringify({ command }), options: ["Allow", "Deny"], requestId: `req-${id}`, tool: "Bash" },
    },
    ...patch,
  };
}

function question(id: string): InboxApproval {
  return {
    key: `t-${id}:req-${id}`, threadId: `t-${id}`, requestId: `req-${id}`, botId: "b2", botName: "Pixel", scope: "mine", kind: "question",
    at: Date.now() - 90 * 60_000, decidable: true, bulk: "question",
    message: {
      id: `m-${id}`, role: "bot", kind: "options", at: Date.now(),
      card: { title: "Question", subtitle: "", options: [], requestId: `req-${id}`, tool: "AskUserQuestion", requestType: "question", questionRequest: { version: 1, questions: [{ question: "Which environment first?", options: [{ label: "Staging" }, { label: "Production" }] }] } },
    },
  };
}

let host: HTMLDivElement;
let root: Root;

async function render() {
  await act(async () => { root.render(createElement(ApprovalsPage)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function key(k: string, target: EventTarget = window) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
}
async function click(element: Element | null | undefined) {
  if (!element) throw new Error("no element");
  await act(async () => { (element as HTMLElement).click(); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const rows = () => [...host.querySelectorAll("[data-approval-row]")];
const selectedRow = () => host.querySelector("[data-approval-row][data-selected]");

beforeEach(() => {
  setLocale("en");
  history.replaceState(null, "", "/#approvals");
  fixture.calls = [];
  fixture.dispatch = [];
  fixture.payload = {
    pending: [
      permission("a", "b1", "Nova", 3, `rm -rf build/${UUID}`),
      question("q"),
      permission("c", "b2", "Pixel", 30 * 60, "kubectl delete pod web-1", { risk: "destructive", needsKey: true, bulk: "needs-key" }),
      permission("d", "b1", "Nova", 10, "git status", { risk: "read" }),
    ],
    history: [],
    scopes: { org: false, team: false },
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("ApprovalsPage", () => {
  it("lists every card oldest first, with bot, type and a colored age, and never an id", async () => {
    await render();
    expect(rows()).toHaveLength(4);
    expect(rows()[0]!.textContent).toContain("Pixel");
    expect(rows()[0]!.querySelector("[data-age]")?.getAttribute("data-age")).toBe("stale");
    expect(host.querySelector("[data-key='t-a:req-a'] [data-age]")?.getAttribute("data-age")).toBe("fresh");
    expect(host.querySelector("[data-key='t-q:req-q'] [data-age]")?.getAttribute("data-age")).toBe("aging");
    expect(host.textContent).not.toContain(UUID);
    expect(host.textContent).not.toContain("req-");
    expect(host.textContent).not.toContain("t-a");
  });

  it("combines filters and keeps them in the address", async () => {
    await render();
    await click(host.querySelector("[data-chip=risky]"));
    // runs a command or deletes: two of the four
    expect(rows()).toHaveLength(2);
    await click(host.querySelector("[data-chip=permission]"));
    expect(rows()).toHaveLength(2);
    expect(location.hash).toBe("#approvals?kind=permission&risky=1");
    await click(host.querySelector("[data-chip=question]"));
    // question AND risky: none
    expect(rows()).toHaveLength(0);
    const filtered = host.querySelector("[data-approvals-empty=filtered]");
    expect(filtered).not.toBeNull();
    // D-20261206-088: a filtered inbox stays one line. The drawing is only for an inbox that is truly empty.
    expect(filtered?.querySelector(".empty-art")).toBeNull();
    expect(filtered?.textContent).toContain("Clear filters");
  });

  it("opens with the filters an address carries", async () => {
    history.replaceState(null, "", "/#approvals?kind=question");
    await render();
    expect(rows()).toHaveLength(1);
    expect(host.querySelector("[data-approval-detail=question]")).not.toBeNull();
  });

  it("moves with J and K, answers with Y through the conversation's own decision, and says what follows", async () => {
    await render();
    expect(selectedRow()?.textContent).toContain("Pixel");
    await key("j");
    expect(selectedRow()?.textContent).toContain("Which environment first?");
    await key("j");
    await key("k");
    await key("j");
    expect(selectedRow()?.textContent).toContain("git status");
    await key("y");
    expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "decideRequest", threadId: "t-d", requestId: "req-d", behavior: "allow" }));
    const decided = fixture.dispatch.find((action) => (action as { type: string }).type === "decideRequest") as Record<string, unknown>;
    expect(decided.always).toBeUndefined();
    expect(decided.rememberCommand).toBeUndefined();
    expect(host.querySelector("[data-outcome=allow]")?.textContent).toContain("Nova picks up where it left off.");
  });

  it("answers N with a decline", async () => {
    await render();
    await key("n");
    expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "decideRequest", requestId: "req-c", behavior: "deny" }));
    expect(host.querySelector("[data-outcome=deny]")).not.toBeNull();
  });

  it("shows Yes and No as large buttons and the question's own choices", async () => {
    await render();
    expect(host.querySelector("[data-approval-actions=inbox] [data-decision=allow]")?.textContent).toContain("Yes");
    expect(host.querySelector("[data-approval-actions=inbox] [data-decision=deny]")?.textContent).toContain("No");
    expect(host.querySelector("[data-destination=computer]")).not.toBeNull();
    await key("j");
    const choices = [...host.querySelectorAll("[data-inbox-question] [data-ask-choice]")].map((node) => node.textContent);
    // #7297: Approvals uses the shared question row, renamed from Other to Something else.
    expect(choices).toEqual(["AStaging", "BProduction", "CSomething else"]);
    // Y on a question does nothing: its letters are its own
    await key("y");
    expect(fixture.dispatch.some((action) => (action as { type: string }).type === "decideRequest")).toBe(false);
  });

  it("answers in the card from Something else when Approvals has no message box", async () => {
    await render();
    await key("j");
    const last = [...host.querySelectorAll("[data-inbox-question] [data-ask-choice]")].at(-1)!;
    await click(last);
    const field = host.querySelector<HTMLTextAreaElement>("[data-inbox-question] textarea[data-question-field]");
    expect(field).not.toBeNull();
    expect(last.getAttribute("aria-label")).toBe("Something else");
    expect(document.activeElement).toBe(field);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Sandbox");
      field!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await key("Enter", field!);
    expect(fixture.dispatch).toContainEqual(expect.objectContaining({
      type: "decideRequest", threadId: "t-q", requestId: "req-q", behavior: "answer", message: expect.stringContaining("Sandbox"),
    }));
  });

  it("answers several at once, once only, and names what it leaves", async () => {
    await render();
    await key("x"); // Pixel's card: needs a key for an Allow
    await key("j");
    await key("j");
    await key("x");
    await key("j");
    await key("x");
    expect(host.querySelector("[data-bulk-bar]")?.textContent).toContain("Selected: 3");
    await key("y");
    const dialog = document.querySelector("[data-bulk-confirm=allow]");
    expect(dialog?.querySelectorAll("[data-bulk-list=answered] li")).toHaveLength(2);
    expect(dialog?.querySelector("[data-bulk-list=skipped]")?.textContent).toContain("needs your security key");
    expect(dialog?.closest("[role=alertdialog]")?.textContent).toContain("Nothing is remembered");
    await click(document.querySelector("[data-confirm-action]") as HTMLButtonElement);
    const bulk = fixture.calls.find((call) => call.path === "/api/approvals/bulk");
    expect(bulk?.body).toEqual({ decision: "allow", items: [{ threadId: "t-d", requestId: "req-d" }, { threadId: "t-a", requestId: "req-a" }] });
    expect(Object.keys(bulk!.body as object).sort()).toEqual(["decision", "items"]);
    expect(document.querySelector("[data-bulk-confirm]")).toBeNull();
  });

  it("clears the ticks with Escape", async () => {
    await render();
    await key("x");
    expect(host.querySelector("[data-bulk-bar]")).not.toBeNull();
    await key("Escape");
    expect(host.querySelector("[data-bulk-bar]")).toBeNull();
  });

  it("says nothing waits, calmly, when nothing does", async () => {
    fixture.payload = { pending: [], history: [], scopes: { org: false, team: false } };
    await render();
    const empty = host.querySelector("[data-approvals-empty=calm]");
    expect(empty?.textContent).toContain("Nothing is waiting.");
    // D-20261206-088: the calm empty is the shared illustration, with one way to the history.
    expect(empty?.querySelector(".empty-art")).not.toBeNull();
    expect(empty?.textContent).toContain("See the history");
    expect(host.querySelector("[data-approval-detail]")).toBeNull();
  });

  it("wears the shared page header: icon, title, count, bordered tabs and the close at the top right (#4605)", async () => {
    await render();
    const header = host.querySelector("[data-page-header]")!;
    expect(header.hasAttribute("data-approvals-header")).toBe(true);
    expect(header.querySelector("[data-page-title] svg")).not.toBeNull();
    expect(header.querySelector("[data-page-count]")).not.toBeNull();
    expect(header.querySelector("[data-page-actions] [data-approvals-close]")).not.toBeNull();
    const group = header.querySelector("[data-approvals-tabs] [role=group]")!;
    expect(group.className).toContain("border-hairline/50");
    expect([...group.querySelectorAll("button")].map((tab) => tab.getAttribute("data-page-tab"))).toEqual(["pending", "history", "journal"]);
  });

  it("shows the organization and team chips only where they mean something", async () => {
    await render();
    expect(host.querySelector("[data-chip=org]")).toBeNull();
    expect(host.querySelector("[data-chip=team]")).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    fixture.payload = { ...fixture.payload, scopes: { org: true, team: true } };
    await render();
    expect(host.querySelector("[data-chip=org]")).not.toBeNull();
    expect(host.querySelector("[data-chip=team]")).not.toBeNull();
  });

  it("reads the History only on its tab, and searches it", async () => {
    fixture.payload = {
      ...fixture.payload,
      history: [
        { at: new Date().toISOString(), decision: "user-approved", who: "Ada", botName: "Nova", tool: "Bash", summary: "pnpm test", threadId: "h1" },
        { at: new Date(Date.now() - 60_000).toISOString(), decision: "user-denied", who: "Bob", botName: "Pixel", tool: "Bash", summary: "rm -rf /", threadId: "h2" },
      ],
    };
    await render();
    // #4438: the screen's first read says the person opened it; none reads the History
    expect(fixture.calls.every((call) => call.path === "/api/approvals" || call.path === "/api/approvals?opened=1")).toBe(true);
    await click([...host.querySelectorAll("[data-approvals-tabs] button")].find((tab) => tab.textContent === "History"));
    expect(fixture.calls.some((call) => call.path === "/api/approvals?history=1")).toBe(true);
    const items = () => [...host.querySelectorAll("[data-approvals-history] li")];
    expect(items()).toHaveLength(2);
    expect(items()[0]!.textContent).toContain("by Ada");
    expect(items()[1]!.getAttribute("data-history-decision")).toBe("user-denied");
    const search = host.querySelector<HTMLInputElement>("[data-approvals-history] input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, "bob");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(items()).toHaveLength(1);
    expect(location.hash).toBe("#approvals?tab=history&q=bob");
  });

  // 2026-11-04: a routine run's card (its hidden task) was only on the phone
  it("names a routine run's card by its bot and its routine, and answers it in the run's thread", async () => {
    fixture.payload = {
      pending: [permission("r", "b1", "Nova", 2, "git fetch", { threadId: "t-run", key: "t-run:req-r", routineName: "Morning sweep", threadTitle: "Morning sweep · Nov 4, 9:00 AM", risk: "read" })],
      history: [],
      scopes: { org: false, team: false },
    };
    await render();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toContain("Nova");
    expect(rows()[0]!.textContent).toContain("Routine: Morning sweep");
    expect(host.querySelector("[data-approval-detail]")?.textContent).toContain("Routine: Morning sweep");
    await key("y");
    expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "decideRequest", threadId: "t-run", requestId: "req-r", behavior: "allow" }));
    setLocale("fr");
    await render();
    expect(rows()[0]?.textContent ?? host.textContent).toContain("Routine : Morning sweep");
  });

  // #2936: unified chat, never a thread: the header opens the bot's chat on the card
  it("opens the bot's chat on the card itself, never a thread", async () => {
    await render();
    const open = host.querySelector("[data-approval-open-chat]");
    expect(open?.textContent).toContain("Open Pixel's chat");
    expect(host.textContent).not.toMatch(/open (the )?(conversation|thread)/i);
    await click(open);
    expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "focusMessage", threadId: "t-c", messageId: "m-c" }));
    setLocale("fr");
    await render();
    expect(host.querySelector("[data-approval-open-chat]")?.textContent).toContain("Ouvrir le chat de Pixel");
  });

  // M-20261119-045: a question's row reads the bot's words, never their Markdown
  it("reads a question's Markdown as words in its row", async () => {
    const asked = question("q");
    const card = (asked.message as { card: { questionRequest: { questions: Array<{ question: string }> } } }).card;
    card.questionRequest.questions[0]!.question = "**Ce qu'elle confirme**\n- L'imprimante : [#300478](sagax://record/cw_psa_service/ticket/300478)";
    fixture.payload = { ...fixture.payload, pending: [asked] };
    await render();
    const row = rows()[0]?.textContent ?? "";
    expect(row).toContain("Ce qu'elle confirme");
    expect(row).toContain("#300478");
    expect(row).not.toContain("**");
    expect(row).not.toContain("sagax://");
  });

  // #2936: a row's preview is prose in the text font; mono only for a real command
  it("draws previews in the text font, a command excerpt in mono", async () => {
    const run = permission("x", "b1", "Nova", 1, "pnpm build");
    (run.message as { card: Record<string, unknown> }).card.commandAllowlist = { command: "pnpm build", cwd: "~/app", providerInstanceId: "claude" };
    fixture.payload = { ...fixture.payload, pending: [question("q"), run] };
    await render();
    const preview = (key: string) => host.querySelector(`[data-key='${key}'] [data-approval-preview]`);
    expect(preview("t-q:req-q")?.getAttribute("data-approval-preview")).toBe("text");
    expect(preview("t-q:req-q")?.className).not.toContain("font-mono");
    expect(preview("t-q:req-q")?.textContent).toBe("Staging · Production");
    expect(preview("t-x:req-x")?.getAttribute("data-approval-preview")).toBe("code");
    expect(preview("t-x:req-x")?.className).toContain("font-mono");
  });
});


it("ignores in the list and restores in the Ignored detail without answering", async () => {
  fixture.payload = { pending: [permission("ignore", "b1", "Nova", 3, "Show a draft")], history: [], scopes: { org: false, team: false } };
  await render();
  expect(host.querySelector('[data-page-tab="pending"]')?.textContent).toContain("1");
  await click(host.querySelector('[data-key] [data-inbox-ignore]'));
  expect(host.querySelector("[data-key]")).toBeNull();
  expect(host.querySelector('[data-page-tab="pending"]')?.textContent).not.toContain("1");
  await click(host.querySelector('[data-chip="ignored"]'));
  expect(host.querySelector('[data-chip="ignored"]')?.getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector("[data-approval-detail] [data-inbox-ignore]")?.textContent).toBe("Restore");
  // M-20261210-019: in the list, an icon button named by its label (no words drawn)
  const listRestore = host.querySelector("[data-key] [data-inbox-ignore]");
  expect(listRestore?.getAttribute("aria-label")).toBe("Restore");
  await click(host.querySelector("[data-approval-detail] [data-inbox-ignore]"));
  expect(host.querySelector("[data-key]")).toBeNull();
  expect(host.querySelector('[data-page-tab="pending"]')?.textContent).toContain("1");
  await click(host.querySelector('[data-chip="all"]'));
  const ignore = host.querySelector<HTMLButtonElement>("[data-key] [data-inbox-ignore]")!;
  // M-20261210-019: Ignore is an icon button of the app's row actions, its label its name and tooltip
  expect(ignore.getAttribute("aria-label")).toBe("Ignore");
  expect(ignore.getAttribute("title")).toBe("Ignore");
  expect(ignore.className).toContain("ui-icon-button");
  expect(ignore.className).not.toContain("ui-button ");
  expect(ignore.querySelector("svg")).not.toBeNull();
  expect(ignore.textContent).toBe("");
  expect(fixture.calls.filter((call) => call.body).map((call) => call.body)).toEqual([
    { threadId: "t-ignore", requestId: "req-ignore", ignored: true },
    { threadId: "t-ignore", requestId: "req-ignore", ignored: false },
  ]);
});

it("answers a named request at the recipient's linked card", async () => {
  const original = permission("linked", "b2", "Pixel", 3, "Show a draft");
  const message = original.message as { card: Record<string, unknown> };
  const entry: InboxApproval = {
    ...original,
    chatTarget: { botId: "b1", threadId: "recipient-thread", cardId: "recipient-message" },
    message: { ...message, card: {
      ...message.card, requestId: "origin:linked",
      approvalOrigin: { threadId: original.threadId, messageId: "source-message", requestId: original.requestId },
    } },
  };
  fixture.payload = { pending: [entry], history: [], scopes: { org: false, team: false } };
  await render();
  await click(host.querySelector("[data-approval-actions=inbox] [data-decision=deny]"));
  expect(fixture.dispatch).toContainEqual(expect.objectContaining({
    type: "decideRequest", threadId: "recipient-thread", requestId: "origin:linked", behavior: "deny",
  }));
});

it("shows one count on the bell and the Waiting tab, notices included, and an ignored item leaves both (M-20261210-019)", async () => {
  fixture.payload = { ...fixture.payload, pending: fixture.payload.pending.slice(0, 2) };
  publishInboxNotices([{ id: "limit:sample", family: "fix", title: "Sample limit", dismiss: () => publishInboxNotices([]) }]);
  await act(async () => {
    root.render(createElement("div", null, createElement(SidebarInboxBell), createElement(ApprovalsPage)));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const badge = () => host.querySelector("[data-inbox-badge]")?.textContent ?? null;
  const header = () => host.querySelector('[data-page-tab="pending"]')?.textContent;
  const countReads = () => fixture.calls.filter(({ path }) => path === "/api/approvals?count=1").length;

  // the bell reads the server's waiting count once, and adds the same notices the tab lists
  expect([badge(), header()]).toEqual(["3", "Waiting (3)"]);
  expect(countReads()).toBe(1);
  expect(host.querySelector("[data-inbox-notices]")?.textContent).toContain("Sample limit");

  await click(host.querySelector("[data-key] [data-inbox-ignore]"));
  expect([badge(), header()]).toEqual(["2", "Waiting (2)"]);

  // a notice closed in the Inbox leaves both
  await click(host.querySelector("[data-inbox-notice-close]"));
  expect([badge(), header()]).toEqual(["1", "Waiting (1)"]);

  await click(host.querySelector("[data-key] [data-inbox-ignore]"));
  // nothing is shown at zero
  expect([badge(), header()]).toEqual([null, "Waiting (0)"]);
});
