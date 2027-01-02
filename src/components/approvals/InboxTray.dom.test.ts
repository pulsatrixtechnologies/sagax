// @vitest-environment happy-dom
// The Inbox tray in a DOM [D-20261212-052]: it opens above the bell on the
// tab, the filters and the request an entry asks for; its head (text tabs
// with the count, Filters, More options, Close); its stack (the first request
// open as the conversation's own card, the others as rows, the notices as
// rows); every gesture of the Inbox screen it replaces (a single answer
// through the conversation's own decideRequest, a question's choices and its
// answer in words, Skip, Ignore and Restore, the bot's chat, the bulk answer,
// the filters, the History); the calm empty state; never an id on screen.
// These are the Approvals screen's tests, moved here with their reasons
// [D-20261206-089]. The keyboard and the focus are InboxTray.keys.dom.test.ts.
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
vi.mock("@/components/Avatar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Avatar")>()),
  BotAvatar: ({ bot }: { bot: { name: string } }) => createElement("span", { "data-avatar": bot.name }),
}));
// the tray's chunk, fetched on request in the app, is here at once
vi.mock("../lazy-screens", async () => ({ InboxTray: (await import("./InboxTray")).InboxTray }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: { ...original.initialState, bots: [{ id: "b1", name: "Nova", color: "green", tasks: [] }, { id: "b2", name: "Pixel", color: "orange", tasks: [] }], groups: [{ id: "room", threadId: "thread" }] },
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
      if (path.startsWith("/api/approvals")) return { ...fixture.payload, ignored: fixture.payload.ignored ?? [] };
      throw new Error(`unexpected ${path}`);
    },
  };
});

const { InboxTrayHost } = await import("./InboxTrayHost");
const { SidebarInboxBell } = await import("../SidebarInboxBell");
const { publishInboxNotices } = await import("@/lib/inbox-notices");
const { closeInboxTray, inboxTrayOpen, openInboxTray } = await import("@/lib/inbox-tray");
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

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
/** The shell's two pieces: the bell in its foot row, and the tray's host. */
async function mount() {
  await act(async () => {
    root.render(createElement("div", null,
      createElement("div", { "data-sidebar-account-row": "" }, createElement(SidebarInboxBell)),
      createElement(InboxTrayHost)));
  });
  await settle();
}
async function open(request: Parameters<typeof openInboxTray>[0] = {}) {
  await mount();
  await act(async () => { openInboxTray(request); });
  await settle();
}
async function click(element: Element | null | undefined) {
  if (!element) throw new Error("no element");
  await act(async () => { (element as HTMLElement).click(); });
  await settle();
}
async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const tray = () => document.querySelector<HTMLElement>("[data-inbox-tray]");
const q = <T extends Element = HTMLElement>(selector: string) => tray()?.querySelector<T>(selector) ?? null;
const all = (selector: string) => [...(tray()?.querySelectorAll<HTMLElement>(selector) ?? [])];
const rows = () => all("[data-approval-row]");
const opened = () => q("[data-inbox-open]");
const menu = () => document.querySelector<HTMLElement>("[data-anchored-menu]:not(:has([inert]))");
const tabCount = () => q('[data-page-tab="pending"]')?.textContent;
const badge = () => host.querySelector("[data-inbox-badge]")?.textContent ?? null;
const decided = () => fixture.dispatch.filter((action) => (action as { type: string }).type === "decideRequest") as Array<Record<string, unknown>>;
async function filter(chip: string) {
  if (!menu()) await click(q("[data-inbox-filters]"));
  await click(menu()!.querySelector(`[data-chip=${chip}]`));
}

beforeEach(() => {
  setLocale("en");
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
  act(() => { closeInboxTray(); root.unmount(); });
  host.remove();
  publishInboxNotices([]);
});

describe("the Inbox tray", () => {
  it("stacks every request oldest first, the first open and the others as rows, with bot and a colored age, and never an id", async () => {
    await open();
    // the request that has held a bot the longest is the one that is open
    expect(opened()?.getAttribute("data-key")).toBe("t-c:req-c");
    expect(opened()?.textContent).toContain("Pixel");
    expect(rows().map((row) => row.closest("[data-key]")?.getAttribute("data-key"))).toEqual(["t-q:req-q", "t-d:req-d", "t-a:req-a"]);
    expect(q("[data-key='t-a:req-a'] [data-age]")?.getAttribute("data-age")).toBe("fresh");
    expect(q("[data-key='t-q:req-q'] [data-age]")?.getAttribute("data-age")).toBe("aging");
    expect(rows()[0]!.textContent).toContain("Which environment first?");
    expect(tray()!.textContent).not.toContain(UUID);
    expect(tray()!.textContent).not.toContain("req-");
    expect(tray()!.textContent).not.toContain("t-a");
  });

  it("is the app's menu surface over its anchor, the bell's foot row, and names itself", async () => {
    await open();
    expect(tray()!.className).toContain("menu-surface");
    expect(tray()!.className).toContain("popover-surface");
    expect(tray()!.hasAttribute("data-anchored-popover")).toBe(true);
    expect(tray()!.getAttribute("role")).toBe("region");
    expect(tray()!.getAttribute("aria-label")).toBe("Inbox");
    // drawn outside the sidebar, so nothing clips it
    expect(host.contains(tray())).toBe(false);
  });

  it("keeps a resized tray ten window pixels above the bell at Extra large", async () => {
    const callbacks: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(private callback: () => void) {}
      observe(node: HTMLElement) {
        if (node.hasAttribute("data-inbox-tray")) callbacks.push(this.callback);
      }
      disconnect() {}
      unobserve() {}
    });
    try {
      await open();
      expect(callbacks).toHaveLength(1);
      const panel = tray()!;
      panel.dataset.side = "top";
      host.querySelector<HTMLElement>("[data-sidebar-account-row]")!.getBoundingClientRect = () => new DOMRect(10, 610, 40, 30);
      Object.defineProperties(panel, { currentCSSZoom: { value: 1.25 }, offsetHeight: { value: 200 } });
      callbacks.forEach(callback => callback());
      expect(panel.style.top).toBe("280px");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("wears its head: three text tabs with the waiting count, Filters, More options and Close", async () => {
    await open();
    const head = q("[data-inbox-tray-head]")!;
    const tabs = [...head.querySelectorAll('[role="tablist"] [role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute("data-page-tab"))).toEqual(["pending", "history", "journal"]);
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Waiting4", "History", "Journal"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(head.querySelector("[data-pill-tab-count]")?.textContent).toBe("4");
    expect(head.querySelector("[data-inbox-filters]")?.getAttribute("aria-label")).toBe("Filters");
    expect(head.querySelector("[data-inbox-options]")?.getAttribute("aria-label")).toBe("More options");
    expect(head.querySelector("[data-approvals-close]")?.getAttribute("aria-label")).toBe("Close");
    // a screen's title and the sentence under it are gone: the tabs name the tray
    expect(tray()!.querySelector("h1, [data-page-header]")).toBeNull();
    await click(head.querySelector("[data-approvals-close]"));
    expect(inboxTrayOpen()).toBeNull();
  });

  it("opens a row in the stack, one request at a time", async () => {
    await open();
    await click(q("[data-key='t-d:req-d'] [data-approval-row]"));
    expect(opened()?.getAttribute("data-key")).toBe("t-d:req-d");
    expect(all("[data-inbox-open]")).toHaveLength(1);
    expect(rows()).toHaveLength(3);
  });

  it("opens on the tab, the filters and the request its entry asks for, and follows a second entry", async () => {
    await open({ filters: { kind: "question" } });
    expect(rows()).toHaveLength(0);
    expect(opened()?.getAttribute("data-inbox-open")).toBe("question");
    await act(async () => { openInboxTray({ key: "t-d:req-d" }); });
    await settle();
    expect(opened()?.getAttribute("data-key")).toBe("t-d:req-d");
    await act(async () => { openInboxTray({ filters: { tab: "history" } }); });
    await settle();
    expect(tray()!.getAttribute("data-inbox-tray")).toBe("history");
    expect(q("[data-approvals-history]")).not.toBeNull();
  });

  it("combines filters from the Filters menu, and says so on its button", async () => {
    await open();
    expect(q("[data-inbox-filtered]")).toBeNull();
    await filter("risky");
    // runs a command or deletes: two of the four
    expect(all("[data-key]")).toHaveLength(2);
    await filter("permission");
    expect(all("[data-key]")).toHaveLength(2);
    expect(q("[data-inbox-filtered]")).not.toBeNull();
    expect(menu()!.querySelector("[data-chip=risky]")?.getAttribute("aria-checked")).toBe("true");
    await filter("question");
    // question AND risky: none
    expect(all("[data-key]")).toHaveLength(0);
    const filtered = q("[data-approvals-empty=filtered]");
    expect(filtered).not.toBeNull();
    // D-20261206-088: a filtered inbox stays one line. The drawing is only for an inbox that is truly empty.
    expect(filtered?.querySelector(".empty-art")).toBeNull();
    expect(filtered?.textContent).toContain("Clear filters");
    await click(filtered!.querySelector("button"));
    expect(all("[data-key]")).toHaveLength(4);
  });

  it("answers a permission through the conversation's own decision, once, and folds it to what follows", async () => {
    await open({ key: "t-d:req-d" });
    const allow = opened()!.querySelector<HTMLButtonElement>("[data-decision=allow]")!;
    expect(allow.textContent).toBe("Allow once");
    expect(opened()!.querySelector("[data-decision=deny]")?.textContent).toBe("Deny");
    await click(allow);
    expect(decided()).toEqual([expect.objectContaining({ threadId: "t-d", requestId: "req-d", behavior: "allow" })]);
    expect(decided()[0]!.always).toBeUndefined();
    expect(decided()[0]!.rememberCommand).toBeUndefined();
    // the answered request stays in its place, folded, and the one after it opens
    const outcome = q("[data-outcome=allow]")!;
    expect(outcome.getAttribute("data-key")).toBe("t-d:req-d");
    expect(outcome.textContent).toContain("Approved");
    expect(outcome.textContent).toContain("Nova picks up where it left off.");
    expect(opened()?.getAttribute("data-key")).toBe("t-a:req-a");
    // the bell's count goes down with the tab's, in the same frame: one number, said once
    expect([badge(), tabCount()]).toEqual(["3", "Waiting3"]);
  });

  // D-20261226-002: the line left after "Always allow" on a card whose yes covers its words says what became of the rule
  it.each([
    ["a routine", { tool: "schedule_routine", routineRequest: { version: 1, requestId: "req-w", botId: "b1", threadId: "t-w", createdAt: 1, operation: { action: "create", routine: {} } } }],
    ["what a bot would do", { tool: "agents__sagax_act", botActRequest: { id: "req-w" } }],
  ])("the answered line says that no rule was kept, and why: %s", async (_which, card) => {
    const words = "Read the reports and say what changed.";
    const base = permission("w", "b1", "Nova", 1, words);
    const message = { ...base.message!, card: { ...(base.message as { card: object }).card, wholeText: words.length, ownerRule: { tool: "sagax:routine", scope: {}, description: "Create routines" }, ...card } };
    fixture.payload = { pending: [{ ...base, message } as InboxApproval], history: [], scopes: { org: false, team: false } } as unknown as InboxPayload;
    await open();
    await click(q("[data-always-allow]"));
    // no layout here, so no line was ever in sight; a request read whole is in scripts/testing/approval-shown-ui.e2e.test.ts
    expect(decided().at(-1)!.settle).toMatchObject({ ruleKept: false });
    const outcome = q("[data-outcome=allow]")!;
    expect(outcome.textContent).toContain("Approved · no rule kept");
    expect(outcome.textContent).toContain("No rule was kept: part of the request had not been on screen.");
  });

  it("the answered line says nothing of a rule after Allow once", async () => {
    const words = "Read the reports and say what changed.";
    const base = permission("w", "b1", "Nova", 1, words);
    const message = { ...base.message!, card: { ...(base.message as { card: object }).card, wholeText: words.length } };
    fixture.payload = { pending: [{ ...base, message } as InboxApproval], history: [], scopes: { org: false, team: false } } as unknown as InboxPayload;
    await open();
    await click(q("[data-decision=allow]"));
    expect(q("[data-outcome=allow]")!.textContent).not.toContain("rule kept");
  });

  it("answers Deny with a decline, and says the bot goes on without that step", async () => {
    await open();
    await click(opened()!.querySelector("[data-decision=deny]"));
    expect(decided()).toEqual([expect.objectContaining({ requestId: "req-c", behavior: "deny" })]);
    expect(q("[data-outcome=deny]")?.textContent).toContain("Pixel skips this step and carries on without it.");
  });

  it("draws the conversation's own cards: the approval's answers and where it runs, the question's own choices", async () => {
    await open({ key: "t-a:req-a" });
    expect(opened()!.querySelector("[data-approval-actions=inline]")).not.toBeNull();
    expect(opened()!.querySelector("[data-destination=computer]")).not.toBeNull();
    // the row above the card names the bot once: the card does not say it again
    expect(opened()!.textContent!.match(/Nova/g)).toHaveLength(1);
    await click(q("[data-key='t-q:req-q'] [data-approval-row]"));
    const choices = all("[data-inbox-question] [data-ask-choice]").map((node) => node.textContent);
    // #7297: the shared question row, renamed from Other to Something else.
    expect(choices).toEqual(["AStaging", "BProduction", "CSomething else"]);
    expect(q("[data-inbox-question] [data-question-sheet]")?.className).not.toContain("bg-card");
  });

  it("answers a question by a choice, and folds it with the answer in words", async () => {
    await open({ key: "t-q:req-q" });
    await click(all("[data-inbox-question] [data-ask-choice]")[1]);
    expect(decided()).toEqual([expect.objectContaining({ threadId: "t-q", requestId: "req-q", behavior: "answer", message: expect.stringContaining("Production") })]);
    const outcome = q("[data-outcome=answer]")!;
    expect(outcome.textContent).toContain("Which environment first?");
    expect(outcome.textContent).toContain("Answer sent: Production");
  });

  // The conversation is behind the tray, with its message box: an answer in
  // words is typed in the card, never sent to whatever chat is open.
  it("answers in the card from Something else, even with a message box on the page", async () => {
    const composer = document.createElement("div");
    composer.setAttribute("data-tour", "composer");
    composer.append(document.createElement("textarea"));
    document.body.append(composer);
    try {
      await open({ key: "t-q:req-q" });
      const last = all("[data-inbox-question] [data-ask-choice]").at(-1)!;
      expect(last.getAttribute("aria-label")).toBe("Something else");
      await click(last);
      const field = q<HTMLTextAreaElement>("[data-inbox-question] textarea[data-question-field]");
      expect(field).not.toBeNull();
      expect(document.activeElement).toBe(field);
      await type(field!, "Sandbox");
      await act(async () => { field!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });
      expect(decided()).toEqual([expect.objectContaining({ threadId: "t-q", requestId: "req-q", behavior: "answer", message: expect.stringContaining("Sandbox") })]);
      // the keyboard stays in the tray for the next request, not in the chat behind it
      expect(document.activeElement).not.toBe(composer.querySelector("textarea"));
      expect(tray()!.contains(document.activeElement)).toBe(true);
    } finally {
      composer.remove();
    }
  });

  it("skips a request without answering it, from the X of its card (#3471)", async () => {
    await open({ key: "t-q:req-q" });
    const skip = opened()!.querySelector("[data-inbox-skip]")!;
    expect(skip.getAttribute("aria-label")).toBe("Skip this without answering");
    await click(skip);
    expect(fixture.dispatch).toContainEqual({ type: "skipCard", threadId: "t-q", requestId: "req-q" });
    expect(decided()).toEqual([]);
    expect(q("[data-outcome=skip]")?.textContent).toContain("Skipped, no answer");
    // the request after it opened: a permission is skipped the same way, as a tool's card
    expect(opened()?.getAttribute("data-key")).toBe("t-d:req-d");
    await click(opened()!.querySelector("[data-inbox-skip]"));
    expect(fixture.dispatch).toContainEqual({ type: "skipCard", threadId: "t-d", requestId: "req-d", tool: true });
  });

  it("answers several at once, once only, and names what it leaves", async () => {
    await open();
    await click(q("[data-inbox-options]"));
    expect(menu()!.querySelector("[data-inbox-select]")?.textContent).toBe("Select several");
    await click(menu()!.querySelector("[data-inbox-select]"));
    // a question is answered alone: only what a bulk answer may cover is ticked
    expect(all("[data-inbox-tick]")).toHaveLength(3);
    expect(q("[data-bulk-bar]")?.textContent).toContain("Select all (3)");
    for (const tick of all("[data-inbox-tick]")) await click(tick);
    expect(q("[data-bulk-bar]")?.textContent).toContain("Selected: 3");
    await click(q("[data-bulk=allow]"));
    const dialog = document.querySelector("[data-bulk-confirm=allow]");
    expect(dialog?.querySelectorAll("[data-bulk-list=answered] li")).toHaveLength(2);
    expect(dialog?.querySelector("[data-bulk-list=skipped]")?.textContent).toContain("needs your security key");
    expect(dialog?.closest("[role=alertdialog]")?.textContent).toContain("Nothing is remembered");
    await click(document.querySelector("[data-confirm-action]") as HTMLButtonElement);
    const bulk = fixture.calls.find((call) => call.path === "/api/approvals/bulk");
    expect(bulk?.body).toEqual({ decision: "allow", items: [{ threadId: "t-d", requestId: "req-d" }, { threadId: "t-a", requestId: "req-a" }] });
    expect(Object.keys(bulk!.body as object).sort()).toEqual(["decision", "items"]);
    expect(document.querySelector("[data-bulk-confirm]")).toBeNull();
    // the confirmation is not a press outside the tray: it stayed open
    expect(tray()).not.toBeNull();
    expect(q("[data-bulk-bar]")).toBeNull();
  });

  it("says nothing waits, calmly, when nothing does, with the way to the history", async () => {
    fixture.payload = { pending: [], history: [], scopes: { org: false, team: false } };
    await open();
    const empty = q("[data-approvals-empty=calm]");
    expect(empty?.textContent).toContain("Nothing is waiting.");
    expect(empty?.textContent).toContain("All caught up");
    expect(empty?.getAttribute("title")).toBe("See the history");
    expect(opened()).toBeNull();
    expect(tabCount()).toBe("Waiting");
    await click(empty);
    expect(tray()!.getAttribute("data-inbox-tray")).toBe("history");
  });

  it("offers the organization and team filters only where they mean something", async () => {
    await open();
    await click(q("[data-inbox-filters]"));
    expect(menu()!.querySelector("[data-chip=org]")).toBeNull();
    expect(menu()!.querySelector("[data-chip=team]")).toBeNull();
    await act(async () => { closeInboxTray(); });
    fixture.payload = { ...fixture.payload, scopes: { org: true, team: true } };
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await open();
    await click(q("[data-inbox-filters]"));
    expect(menu()!.querySelector("[data-chip=org]")).not.toBeNull();
    // a team membership with no team row does not show the Team chip
    expect(menu()!.querySelector("[data-chip=team]")).toBeNull();
    await act(async () => { closeInboxTray(); });
    fixture.payload = {
      ...fixture.payload,
      pending: [...fixture.payload.pending, permission("team", "b3", "Quasar", 4, "review the draft", { scope: "team" })],
    };
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await open();
    await click(q("[data-inbox-filters]"));
    expect(menu()!.querySelector("[data-chip=team]")).not.toBeNull();
  });

  it("reads the History only on its tab, by day, and searches it", async () => {
    fixture.payload = {
      ...fixture.payload,
      history: [
        { at: new Date().toISOString(), decision: "user-approved", who: "Ada", botName: "Nova", tool: "Bash", summary: "pnpm test", threadId: "h1" },
        { at: new Date(Date.now() - 60_000).toISOString(), decision: "user-denied", who: "Bob", botName: "Pixel", tool: "Bash", summary: "rm -rf /", threadId: "h2" },
      ],
    };
    await open();
    // #4438: the tray's first read says the person opened it; none reads the History
    expect(fixture.calls.every((call) => !call.path.includes("history=1"))).toBe(true);
    expect(fixture.calls.some((call) => call.path.includes("opened=1"))).toBe(true);
    await click(q('[data-page-tab="history"]'));
    expect(fixture.calls.some((call) => call.path.includes("history=1"))).toBe(true);
    // the History has words to search and nothing to filter
    expect(q("[data-inbox-filters]")).toBeNull();
    const items = () => all("[data-approvals-history] li");
    expect(items()).toHaveLength(2);
    expect(items()[0]!.textContent).toContain("by Ada");
    expect(items()[1]!.getAttribute("data-history-decision")).toBe("user-denied");
    await type(q<HTMLInputElement>("[data-approvals-history] input")!, "bob");
    expect(items()).toHaveLength(1);
  });

  // 2026-11-04: a routine run's card (its hidden task) was only on the phone
  it("names a routine run's card by its bot and its routine, and answers it in the run's thread", async () => {
    fixture.payload = {
      pending: [permission("r", "b1", "Nova", 2, "git fetch", { threadId: "t-run", key: "t-run:req-r", routineName: "Morning sweep", threadTitle: "Morning sweep · Nov 4, 9:00 AM", risk: "read" })],
      history: [],
      scopes: { org: false, team: false },
    };
    await open();
    expect(opened()!.textContent).toContain("Nova");
    expect(opened()!.textContent).toContain("Routine: Morning sweep");
    await click(opened()!.querySelector("[data-decision=allow]"));
    expect(decided()).toEqual([expect.objectContaining({ threadId: "t-run", requestId: "req-r", behavior: "allow" })]);
  });

  // #2936: unified chat, never a thread: the card's arrow opens the bot's chat on the card
  it("opens the bot's chat on the card itself, never a thread, and gets out of its way", async () => {
    await open();
    const arrow = opened()!.querySelector("[data-approval-open-chat]")!;
    expect(arrow.getAttribute("aria-label")).toBe("See in the conversation");
    expect(tray()!.textContent).not.toMatch(/open (the )?(conversation|thread)/i);
    await click(arrow);
    expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "focusMessage", threadId: "t-c", messageId: "m-c" }));
    expect(inboxTrayOpen()).toBeNull();
  });

  // M-20261119-045: a question's row reads the bot's words, never their Markdown
  it("reads a question's Markdown as words in its row", async () => {
    const asked = question("q");
    const card = (asked.message as { card: { questionRequest: { questions: Array<{ question: string }> } } }).card;
    card.questionRequest.questions[0]!.question = "**Ce qu'elle confirme**\n- L'imprimante : [#300478](sagax://record/cw_psa_service/ticket/300478)";
    fixture.payload = { ...fixture.payload, pending: [permission("old", "b1", "Nova", 3000, "git status"), asked] };
    await open();
    const row = rows()[0]?.textContent ?? "";
    expect(row).toContain("Ce qu'elle confirme");
    expect(row).toContain("#300478");
    expect(row).not.toContain("**");
    expect(row).not.toContain("sagax://");
  });

  // #2936: what a card would do is prose in the text font; mono only for a real command
  it("says what was allowed in the text font, a command excerpt in mono", async () => {
    const run = permission("x", "b1", "Nova", 100, "pnpm build");
    (run.message as { card: Record<string, unknown> }).card.commandAllowlist = { command: "pnpm build", cwd: "~/app", providerInstanceId: "claude" };
    const note = permission("y", "b1", "Nova", 50, "Review the notes.");
    fixture.payload = { ...fixture.payload, pending: [run, note] };
    await open();
    await click(opened()!.querySelector("[data-decision=allow]"));
    await click(opened()!.querySelector("[data-decision=allow]"));
    const detail = (key: string) => q(`[data-outcome][data-key='${key}'] span span`);
    expect(detail("t-x:req-x")?.textContent).toBe("pnpm build");
    expect(detail("t-x:req-x")?.className).toContain("font-mono");
    expect(detail("t-y:req-y")?.textContent).toBe("Review the notes.");
    expect(detail("t-y:req-y")?.className ?? "").not.toContain("font-mono");
  });
});

it("ignores from the open card and restores from the Ignored view without answering", async () => {
  fixture.payload = { pending: [permission("ignore", "b1", "Nova", 3, "Show a draft")], history: [], scopes: { org: false, team: false } };
  await open();
  expect(tabCount()).toBe("Waiting1");
  const ignore = opened()!.querySelector<HTMLButtonElement>("[data-inbox-ignore]")!;
  // M-20261210-019: Ignore is an icon button of the app's row actions, its label its name and tooltip
  expect(ignore.className).toContain("ui-icon-button");
  expect(ignore.className).not.toContain("ui-button ");
  expect(ignore.getAttribute("aria-label")).toBe("Ignore");
  expect(ignore.getAttribute("title")).toBe("Ignore");
  expect(ignore.querySelector("svg")).not.toBeNull();
  expect(ignore.textContent).toBe("");
  await click(ignore);
  expect(q("[data-key]")).toBeNull();
  expect(tabCount()).toBe("Waiting");
  await filter("ignored");
  expect(menu()!.querySelector("[data-chip=ignored]")?.getAttribute("aria-checked")).toBe("true");
  const restore = q("[data-inbox-ignored] [data-key] [data-inbox-ignore]")!;
  expect(restore.textContent).toBe("Restore");
  // nothing is answered from the Ignored view
  expect(q("[data-inbox-ignored] [data-decision]")).toBeNull();
  await click(restore);
  expect(q("[data-inbox-ignored]")).toBeNull();
  expect(tabCount()).toBe("Waiting1");
  await filter("all");
  expect(opened()?.getAttribute("data-key")).toBe("t-ignore:req-ignore");
  expect(fixture.calls.filter((call) => call.body).map((call) => call.body)).toEqual([
    { threadId: "t-ignore", requestId: "req-ignore", ignored: true },
    { threadId: "t-ignore", requestId: "req-ignore", ignored: false },
  ]);
  expect(decided()).toEqual([]);
});

it("restores everything that was ignored from More options", async () => {
  const [first, second] = [permission("i1", "b1", "Nova", 3, "one"), permission("i2", "b1", "Nova", 4, "two")];
  fixture.payload = { pending: [], ignored: [first!, second!], history: [], scopes: { org: false, team: false } };
  await open();
  await click(q("[data-inbox-options]"));
  expect(menu()!.querySelector("[data-inbox-restore-all]")?.textContent).toBe("Restore the ignored (2)");
  await click(menu()!.querySelector("[data-inbox-restore-all]"));
  expect(fixture.calls.filter((call) => call.path === "/api/approvals/ignored").map((call) => (call.body as { ignored: boolean }).ignored)).toEqual([false, false]);
  expect(all("[data-key]")).toHaveLength(2);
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
  await open();
  await click(opened()!.querySelector("[data-decision=deny]"));
  expect(decided()).toEqual([expect.objectContaining({ threadId: "recipient-thread", requestId: "origin:linked", behavior: "deny" })]);
});

it("draws a notice as a row of the stack; open, it carries its words, its action and its close", async () => {
  fixture.payload = { ...fixture.payload, pending: fixture.payload.pending.slice(0, 1) };
  const run = vi.fn();
  publishInboxNotices([{ id: "lost", family: "fix", title: "Scout lost its access", body: "Sign in again.", action: { label: "Reconnect", run }, dismiss: () => publishInboxNotices([]) }]);
  await open();
  const row = q("[data-inbox-notice-row]")!;
  expect(row.textContent).toContain("Scout lost its access");
  // its family is the row's mark, where a request has its age
  expect(row.textContent).toContain("To fix");
  expect(row.querySelector("[data-inbox-notice-action]")).toBeNull();
  await click(row);
  const card = q('[data-inbox-open="notice"]')!;
  expect(card.textContent).toContain("Sign in again.");
  // one thing is open at a time: the request folded back to its row
  expect(all("[data-inbox-open]")).toHaveLength(1);
  await click(card.querySelector("[data-inbox-notice-action]"));
  expect(run).toHaveBeenCalledTimes(1);
  await click(card.querySelector("[data-inbox-notice-close]"));
  expect(q("[data-inbox-notice]")).toBeNull();
});

it("shows one count on the bell and the Waiting tab, notices included, and an ignored item leaves both (M-20261210-019)", async () => {
  fixture.payload = { ...fixture.payload, pending: fixture.payload.pending.slice(0, 2) };
  publishInboxNotices([{ id: "limit:sample", family: "fix", title: "Sample limit", dismiss: () => publishInboxNotices([]) }]);
  await open();
  const countReads = () => fixture.calls.filter(({ path }) => path === "/api/approvals?count=1").length;

  // the bell reads the server's waiting count once, and adds the same notices the tab lists
  expect([badge(), tabCount()]).toEqual(["3", "Waiting3"]);
  expect(countReads()).toBe(1);
  expect(q("[data-inbox-notice]")?.textContent).toContain("Sample limit");

  await click(opened()!.querySelector("[data-inbox-ignore]"));
  expect([badge(), tabCount()]).toEqual(["2", "Waiting2"]);

  // a notice closed in the Inbox leaves both
  await click(q("[data-inbox-notice-row]"));
  await click(q("[data-inbox-notice-close]"));
  expect([badge(), tabCount()]).toEqual(["1", "Waiting1"]);

  await click(opened()!.querySelector("[data-inbox-ignore]"));
  // nothing is shown at zero
  expect([badge(), tabCount()]).toEqual([null, "Waiting"]);
});

// D-20261212-104: requests that ask the same thing sit under the newest one; each keeps its own answer
it("lists a request raised twice as one row with a line that opens the older one, and answers only the card pressed", async () => {
  const push = (id: string, ageMin: number, command: string) => permission(id, "b1", "Nova", ageMin, command, { threadId: "t-g", key: `t-g:req-${id}` });
  fixture.payload = { ...fixture.payload, pending: [push("old", 30, "git push origin main"), push("near", 20, "git push origin next"), push("new", 10, "git push origin main")] };
  await open();
  const listed = () => all("[data-key]").map((node) => node.dataset.key);
  // every open request is counted; the older twin is behind the line, the near copy has its own place
  expect(tabCount()).toContain("3");
  expect(listed()).toEqual(["t-g:req-near", "t-g:req-new"]);
  expect(all("[data-waiting-group-toggle]").map((node) => [node.textContent, node.getAttribute("aria-expanded")])).toEqual([["1 similar question", "false"]]);
  await click(q("[data-waiting-group-toggle]"));
  expect(listed()).toEqual(["t-g:req-near", "t-g:req-new", "t-g:req-old"]);
  expect(q("[data-waiting-folded] [data-key]")?.dataset.key).toBe("t-g:req-old");
  // the older request opens as its own card, with its own answer
  await click(q("[data-waiting-folded] [data-approval-row]"));
  expect(opened()?.dataset.key).toBe("t-g:req-old");
  // answering the newest answers that one request only
  await click(q("[data-key='t-g:req-new'] [data-approval-row]"));
  await click(opened()!.querySelector("[data-decision=allow]"));
  expect(decided().map((action) => action.requestId)).toEqual(["req-new"]);
  expect(rows().map((row) => row.closest<HTMLElement>("[data-key]")?.dataset.key).concat(opened()?.dataset.key)).toContain("t-g:req-old");
  expect(all("[data-waiting-group-toggle]")).toHaveLength(0);
});

// Ignoring removes that request only. An Organization or Team filter that was on stays on,
// and its control stays in the menu even when the last matching request was the reason the control was shown.
it("removes an ignored request and keeps the organization and team filters applied", async () => {
  const org = permission("org", "b1", "Nova", 20, "deploy the site", { scope: "org" });
  const team = permission("team", "b2", "Pixel", 10, "publish the notes", { scope: "team" });
  const mine = permission("mine", "b1", "Nova", 5, "git status");
  fixture.payload = { pending: [org, team, mine], history: [], scopes: { org: true, team: false } };
  await open();
  await filter("org");
  expect(menu()!.querySelector("[data-chip=org]")?.getAttribute("aria-checked")).toBe("true");
  expect(menu()!.querySelector("[data-chip=team]")).not.toBeNull();
  expect(opened()?.dataset.key).toBe("t-org:req-org");
  await click(opened()!.querySelector("[data-inbox-ignore]"));
  expect(q("[data-key='t-org:req-org']")).toBeNull();
  expect(q("[data-key='t-mine:req-mine']")).toBeNull();
  expect(q("[data-inbox-filtered]")).not.toBeNull();
  if (!menu()) await click(q("[data-inbox-filters]"));
  expect(menu()!.querySelector("[data-chip=org]")?.getAttribute("aria-checked")).toBe("true");
  expect(menu()!.querySelector("[data-chip=team]")).not.toBeNull();
  await filter("team");
  expect(opened()?.dataset.key).toBe("t-team:req-team");
  await click(opened()!.querySelector("[data-inbox-ignore]"));
  expect(q("[data-key='t-team:req-team']")).toBeNull();
  expect(q("[data-key='t-mine:req-mine']")).toBeNull();
  expect(q("[data-inbox-filtered]")).not.toBeNull();
  if (!menu()) await click(q("[data-inbox-filters]"));
  expect(menu()!.querySelector("[data-chip=team]")?.getAttribute("aria-checked")).toBe("true");
  expect(menu()!.querySelector("[data-chip=org]")).not.toBeNull();
  expect(decided()).toEqual([]);
  expect(fixture.calls.filter((call) => call.path === "/api/approvals/ignored").map((call) => call.body)).toEqual([
    { threadId: "t-org", requestId: "req-org", ignored: true },
    { threadId: "t-team", requestId: "req-team", ignored: true },
  ]);
});

// #9864: the button names the bot; a long name is cut inside the card, never past it
it("keeps the chat button of a handed-work card inside the card, whatever the bot's name", async () => {
  const botName = "Quarterly Compliance Reporting Assistant";
  fixture.payload = { ...fixture.payload, pending: [{
    key: "t-h:handoff:m-h", threadId: "t-h", requestId: "handoff:m-h", messageId: "m-h", botId: "b1", botName,
    scope: "mine", kind: "handoff", at: Date.now(), decidable: true, bulk: "special",
    message: { id: "m-h", role: "bot", kind: "signin", at: Date.now(), signIn: { url: "https://example.com/", site: "example.com", place: "browser" } },
  }] };
  await open();
  const button = q("[data-inbox-in-thread] button")!;
  expect(button.className.split(" ")).toContain("max-w-full");
  const label = button.querySelector("span")!;
  expect(label.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
  expect(label.textContent).toBe(`Open ${botName}'s chat`);
});

it("shows the site without repeating the bot in a folded sign-in row", async () => {
  const botName = "Quarterly Compliance Reporting Assistant";
  fixture.payload = { ...fixture.payload, pending: [permission("old", "b2", "Nova", 3000, "git status"), {
    key: "t-h:handoff:m-h", threadId: "t-h", requestId: "handoff:m-h", messageId: "m-h", botId: "b1", botName,
    scope: "mine", kind: "handoff", at: Date.now(), decidable: true, bulk: "special",
    message: { id: "m-h", role: "bot", kind: "signin", at: Date.now(), signIn: { url: "https://example.com/", site: "example.com", place: "browser" } },
  }] };
  await open();

  const row = q('[data-approval-row="handoff"]')!;
  expect(row.textContent).toContain("Sign in to example.com");
  expect(row.textContent!.split(botName)).toHaveLength(2);
  await click(row.querySelector("button"));
  expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "focusMessage", threadId: "t-h", messageId: "m-h" }));
});

it("opens the first approval once above room messages and handed work, then goes to the message", async () => {
  const ask = question("q");
  const work: InboxApproval = { ...ask, key: "t-h:handoff:m-h", threadId: "t-h", requestId: "handoff:m-h",
    kind: "handoff", messageId: "m-h", at: 1, bulk: "special", message: { id: "m-h", kind: "signin", signIn: { site: "example.com" } } };
  fixture.payload = { ...fixture.payload, pending: [work, ask, ask],
    messages: [{ groupId: "room", threadId: "thread", messageId: "line", name: "Ada", text: "Which room?", at: Date.now() }] };
  await open();
  expect(opened()?.getAttribute("data-key")).toBe(ask.key);
  expect(all("[data-key='t-q:req-q']")).toHaveLength(1);
  expect(tabCount()).toBe("Waiting3");
  expect(all("[data-inbox-item]").map(row => row.dataset.inboxItem)).toEqual(["message", "handoff"]);
  expect(tray()?.textContent).toContain("Message and handed-over work");
  await click(q("[data-inbox-item=message]"));
  expect(fixture.dispatch).toContainEqual({ type: "select", id: "room" });
  expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "focusMessage", messageId: "line" }));
});

it("retries the failed file from its own message and keeps the text readable", async () => {
  const fetchFile = vi.fn(async () => new Response("{}", { status: 503 }));
  vi.stubGlobal("fetch", fetchFile);
  try {
    const text = "A long message ".repeat(14).trim();
    fixture.payload = { ...fixture.payload, pending: [], messages: [
      { groupId: "room", threadId: "thread", messageId: "text", name: "Ada", text, at: Date.now() },
      { groupId: "room", threadId: "thread", messageId: "plan", name: "Ada", text: "", at: Date.now(), file: { path: "plan.pdf", name: "Plan.pdf" } },
    ] };
    await open();
    expect(q("[data-inbox-item=message]")?.textContent).toContain(text);
    expect(q("[data-inbox-item=message]")?.textContent).toContain("Reply");
    const file = q("[data-inbox-item=handoff]");
    await click(file);
    expect(file?.textContent).toContain("Retry");
    const first = fetchFile.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    await click(file);
    expect(fetchFile.mock.calls.length).toBeGreaterThan(first);
    expect(q("[data-approvals-empty]")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("follows the saved inbox order and drops hidden approvals from the keyboard targets", async () => {
  const { getUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
  const layout = getUiLayout();
  try {
    fixture.payload.messages = [{ groupId: "room", threadId: "thread", messageId: "line", name: "Ada", text: "North", at: Date.now() }];
    await open();
    await act(async () => setUiLayout({ ...layout, zones: { ...layout.zones, inbox: { order: ["messages", "requests"], hidden: [] } } }));
    expect(tray()!.textContent!.indexOf("North")).toBeLessThan(tray()!.textContent!.indexOf("Your approval"));
    await act(async () => setUiLayout({ ...layout, zones: { ...layout.zones, inbox: { order: ["messages"], hidden: ["requests"] } } }));
    expect(opened()).toBeNull();
    expect(q("[data-inbox-item=message]")).not.toBeNull();
  } finally {
    await act(async () => setUiLayout(layout));
  }
});

it("keeps the conversation reachable when a team message also carries a file", async () => {
  fixture.payload = { ...fixture.payload, pending: [], messages: [
    { groupId: "room", threadId: "thread", messageId: "line", name: "Ada", text: "Can you check the plan?", at: Date.now(), file: { path: "plan.pdf", name: "Plan.pdf" } },
  ] };
  await open();
  expect(tabCount()).toBe("Waiting1");
  expect(tray()?.textContent).toContain("Can you check the plan?");
  expect(tray()?.textContent).toContain("Plan.pdf");
  await click(q("[data-inbox-item=message]"));
  expect(fixture.dispatch).toContainEqual(expect.objectContaining({ type: "focusMessage", messageId: "line" }));
});
