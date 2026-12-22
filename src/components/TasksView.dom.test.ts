// @vitest-environment happy-dom
// The tasks shared with the main bot, what waits on the person first. No screen
// draws this view since the phone layout left the web (M-20261221-168); its
// code stays, held by these tests.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxApproval } from "../../shared/approvals-inbox";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { setLocale, t } from "@/lib/i18n";
import { BotEditorStore, initialState, type Action, type AppState, type Bot, type Message } from "@/state/store";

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

beforeEach(() => {
  setLocale("en");
  dispatched = [];
  opened = 0;
  calls = [];
  pending = [entry("t-nova", "req-1")];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith("/api/approvals?waiting=1")) return json({ waiting: [] });
    if (url.startsWith("/api/approvals")) return json({ pending, history: [], scopes: { org: false, team: false } });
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

describe("phone tasks", () => {
  beforeEach(() => {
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
    // one request listed twice shows once
    pending = [entry("t-nova", "req-phone"), entry("t-nova", "req-phone")];
    await draw();
    const replies = [...container.querySelectorAll("button")].filter((button) => button.textContent?.includes(t("chat.reply")));
    expect(replies).toHaveLength(1);
    await act(async () => replies[0]!.click());
    expect(opened).toBe(1);
    expect(calls.some((call) => call.url.includes("/bulk"))).toBe(false);
  });
});
