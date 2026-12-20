// @vitest-environment happy-dom
// Interface layouts, lot D4c (M-20261217-036, #8350): the Tasks view of the
// duet layout. Each section reads the function that already computes it:
// what waits on the person is the Inbox tray's list, what runs is the bots'
// threads at work (the bell's own rule), what comes later is the upcoming
// routines, the suggestion is the bot panel's, the history is the
// conversations whose turn finished. An approval shows once, its thread
// nowhere else; Allow is the Inbox's own answer and Accept the panel's own
// action.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxApproval } from "../../shared/approvals-inbox";
import { inboxTitle } from "@/lib/approvals-inbox";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import * as viewport from "@/lib/sidebar-preferences";
import { setLocale, t } from "@/lib/i18n";
import { BotEditorStore, initialState, type Action, type AppState, type Bot, type Message } from "@/state/store";
import type { Routine } from "@/lib/routines";

const { TasksView } = await import("./TasksView");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.now();
const HOUR = 3_600_000;

const bot = (id: string, name: string, patch: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], ...patch,
} as Bot);

const task = (threadId: string, title: string, patch: Record<string, unknown> = {}) => ({ threadId, title, createdAt: NOW - 3 * HOUR, updatedAt: NOW - HOUR, ...patch });

/** One request of the Inbox, as the server serves it (neutral demo words). */
const entry = (threadId: string, requestId: string, patch: Partial<InboxApproval> = {}): InboxApproval => ({
  key: `${threadId}:${requestId}`, threadId, requestId, botId: "nova", botName: "Nova", scope: "mine", kind: "permission",
  at: NOW - 5 * 60_000, decidable: true, bulk: true, tool: "send_mail",
  message: { id: `m-${requestId}`, role: "bot", kind: "options", at: NOW - 5 * 60_000, card: { title: "Send the report", subtitle: "One email to the team", options: ["Allow", "Deny"], requestId } } as unknown as Message,
  ...patch,
});

const routine = (patch: Partial<Routine>): Routine => ({
  id: "r-brief", botId: "nova", name: "Morning brief", enabled: true, nextRunAt: NOW + 20 * HOUR,
  schedule: { type: "cron", expression: "30 7 * * *" }, ...patch,
} as unknown as Routine);

let root: Root;
let container: HTMLDivElement;
let dispatched: Action[];
let opened: number;
let pending: InboxApproval[];
let calls: Array<{ url: string; init?: RequestInit }>;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

async function settle() {
  for (let round = 0; round < 6; round++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

async function draw(state: Partial<AppState> = {}) {
  const value = {
    state: {
      ...initialState, connected: true, hydrated: true, selectedId: "nova", config: { profile: { name: "Sample Person" } },
      bots: [
        bot("nova", "Nova", { chiefOfStaff: true, tasks: [task("t-nova", "Morning brief", { activity: "waiting-on-you" })] } as Partial<Bot>),
        bot("atlas", "Atlas", { tasks: [task("t-atlas", "This week's tickets", { activity: "working" }), task("t-atlas-2", "Server migration", { activity: "working" })] } as Partial<Bot>),
        bot("lina", "Lina", { tasks: [task("t-lina", "December invoices", { updatedAt: NOW - 2 * HOUR })] } as Partial<Bot>),
      ],
      routines: [routine({}), routine({ id: "r-off", name: "Paused report", enabled: false })],
      ...state,
    } as AppState,
    dispatch: (action: Action) => { dispatched.push(action); },
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
  };
  await act(async () => {
    root.render(createElement(BotEditorStore, { value: value as never, children: createElement(TasksView, { onOpen: () => { opened += 1; } }) }));
  });
  await settle();
}

const section = (id: string) => container.querySelector<HTMLElement>(`[data-tasks-section="${id}"]`);
const rows = (id: string) => [...(section(id)?.querySelectorAll<HTMLElement>("[data-tasks-row]") ?? [])];
const titles = (id: string) => rows(id).map((row) => row.querySelector("[data-tasks-title]")?.textContent);

beforeEach(() => {
  setLocale("en");
  dispatched = [];
  opened = 0;
  calls = [];
  pending = [entry("t-nova", "req-1")];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith("/api/approvals/bulk")) return json({ decision: "allow", answered: 1, results: [{ key: "t-nova:req-1", ok: true }] });
    if (url.startsWith("/api/approvals?waiting=1")) return json({ waiting: [] });
    if (url.startsWith("/api/approvals")) return json({ pending, history: [], scopes: { org: false, team: false } });
    if (/^\/api\/bots\/[^/]+\/overview/.test(url)) return json({ setup: [{ id: "identity", label: "Identity", done: false }] });
    if (url.endsWith("/task-list")) {
      if (init?.method === "POST") return json({ task: { id: "task_sample01", ...JSON.parse(String(init.body)) } });
      return json({ tasks: [] });
    }
    return json({});
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the Tasks view (duet layout)", () => {
  it("titles the view Tasks and reads each section from its source", async () => {
    await draw();
    expect(container.querySelector("h1")?.textContent).toBe(t("botTasks.title"));
    // the Inbox tray's list
    expect(titles("waiting")).toEqual([inboxTitle(pending[0]!)]);
    // the bots' threads at work
    expect(titles("working")).toEqual(["This week's tickets", "Server migration"]);
    expect(rows("working")[0]!.textContent).toContain(t("chat.activity.working"));
    // the routines that will run, a paused one left out
    expect(titles("upcoming")).toEqual(["Morning brief"]);
    // the panel's suggestion for the main bot
    expect(titles("suggested")).toEqual([t("botPanel.suggestions.setup.identity.title")]);
    // the conversations whose turn finished
    expect(titles("history")).toEqual(["December invoices"]);
  });

  it("shows an approval once, and its thread under no other section", async () => {
    pending = [entry("t-nova", "req-1"), entry("t-nova", "req-1"), entry("t-atlas-2", "req-2", { botId: "atlas", botName: "Atlas" })];
    await draw();
    expect(rows("waiting")).toHaveLength(2);
    // Server migration waits on the person: not In progress as well
    expect(titles("working")).toEqual(["This week's tickets"]);
    // the panel's "Answer a waiting request" for Nova's thread is the row above, not a suggestion
    expect(titles("suggested")).toEqual([t("botPanel.suggestions.setup.identity.title")]);
    const everywhere = [...container.querySelectorAll("[data-tasks-row]")].map((row) => row.getAttribute("data-thread")).filter(Boolean);
    expect(everywhere.filter((thread) => thread === "t-atlas-2")).toHaveLength(1);
  });

  it("Allow answers through the Inbox's own answer, only where it may answer in one tap", async () => {
    pending = [entry("t-nova", "req-1"), entry("t-lina", "req-3", { kind: "question", bulk: "question", botId: "lina", botName: "Lina" })];
    await draw();
    const allowRow = rows("waiting").find((row) => row.dataset.thread === "t-nova");
    const questionRow = rows("waiting").find((row) => row.dataset.thread === "t-lina");
    expect(questionRow!.querySelector("[data-tasks-action]")).toBeNull();
    await act(async () => { allowRow!.querySelector<HTMLButtonElement>("[data-tasks-action]")!.click(); });
    await settle();
    const bulk = calls.find((call) => call.url === "/api/approvals/bulk")!;
    expect(bulk.init?.method).toBe("POST");
    expect(JSON.parse(String(bulk.init?.body))).toEqual({ decision: "allow", items: [{ threadId: "t-nova", requestId: "req-1" }] });
  });

  it("accepting a suggestion runs the bot panel's own action", async () => {
    await draw();
    await act(async () => { rows("suggested")[0]!.querySelector<HTMLButtonElement>("[data-tasks-action]")!.click(); });
    expect(dispatched).toContainEqual({ type: "openPersonaEditor", botId: "nova", section: "overview" });
    expect(opened).toBe(1);
  });

  it("a row opens its conversation by the source's own action", async () => {
    await draw();
    await act(async () => { rows("working")[0]!.querySelector<HTMLButtonElement>("[data-tasks-open]")!.click(); });
    expect(dispatched).toContainEqual({ type: "switchTask", botId: "atlas", threadId: "t-atlas" });
    await act(async () => { rows("history")[0]!.querySelector<HTMLButtonElement>("[data-tasks-open]")!.click(); });
    expect(dispatched).toContainEqual({ type: "switchTask", botId: "lina", threadId: "t-lina" });
    expect(opened).toBe(2);
  });
});

describe("phone tasks", () => {
  beforeEach(() => {
    vi.spyOn(viewport, "useSidebarViewport").mockReturnValue("phone");
    pending = [];
  });

  it("keeps deferred work unsent until Start, then sends to the primary conversation", async () => {
    await draw();
    expect(container.textContent).toContain(t("botTasks.empty"));
    await act(async () => container.querySelector<HTMLButtonElement>("[data-task-add]")!.click());
    const input = container.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Review slides");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLButtonElement>("[data-task-save]")!.click());
    expect(calls.some((call) => call.init?.method === "POST")).toBe(false);
    await draw();
    expect(container.textContent).toContain(t("botTasks.later"));
    const row = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Review slides"));
    await act(async () => row!.click());
    await settle();
    expect(calls.filter((call) => call.url.endsWith("/task-list") && call.init?.method === "POST")).toHaveLength(1);
    const send = dispatched.find((action) => action.type === "send");
    expect(send).toMatchObject({ botId: "nova", threadId: "t-nova", text: expect.stringContaining("Review slides") });
    await act(async () => { send!.onSent?.(); });
    expect(opened).toBe(1);
    expect(container.textContent).not.toContain(t("botTasks.later"));
  });

  it("accepts a real follow-up and keeps the suggestion available if sending fails", async () => {
    vi.spyOn(followUpSuggestions, "use").mockReturnValue("on");
    const message = { id: "reply", role: "bot", kind: "text", text: "Ready", at: NOW, followUpSuggestions: ["Draft an agenda"] } as Message;
    await draw({ bots: [bot("nova", "Nova", { messages: [message], activeLeafId: message.id })] });
    const accept = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Draft an agenda"));
    await act(async () => accept!.click());
    await settle();
    const send = dispatched.find((action) => action.type === "send");
    expect(send?.text).toContain("Draft an agenda");
    await act(async () => { send!.onError?.("Rejected"); });
    await settle();
    expect(calls.some((call) => call.init?.method === "DELETE" && call.url.endsWith("/task-list/task_sample01"))).toBe(true);
    expect(container.textContent).toContain("Draft an agenda");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(t("botTasks.startFailed"));
    expect(opened).toBe(0);
  });

  it("routes Reply to the decision without granting approval", async () => {
    pending = [entry("t-nova", "req-phone")];
    await draw();
    const reply = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(t("chat.reply")));
    await act(async () => reply!.click());
    expect(opened).toBe(1);
    expect(calls.some((call) => call.url.includes("/bulk"))).toBe(false);
  });
});
