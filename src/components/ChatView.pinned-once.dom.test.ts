// @vitest-environment happy-dom
// A waiting question has one surface (#3681). A waiting approval
// has one surface in the conversation (D-20261208-096). Exercise the real
// ChatView, including the composer, transcript and receipts.
import { createElement, type ComponentProps } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createAgentCard, type AgentCardStore } from "../../server/widgets/chat-widgets";
import { ASK_CHOICE_TOOL, WATCHER_OPTIONS_CARD_BOT_ID } from "../../shared/options-card";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWidgetInput } from "../../shared/widget";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { mockApprovalGeometry } from "@/testing/approval-geometry";
import { closePagePanel, openPagePanel } from "@/lib/open-page";
import type { AppState, Bot, Group, InstanceInfo, Message } from "@/state/store";
import type { ApprovalModeSelector } from "./ApprovalModeSelector";
import type { ModelPicker } from "./ModelPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(), waiting: [] as unknown[], state: {} as Partial<AppState>,
  canWrite: null as boolean | null, threadMessages: {} as Record<string, Message[]>, side: false,
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo], ...fixture.state },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useCaptionChrome: () => ({}),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => true, useThreadsMode: () => "header" as "one" | "header" | "sidebar",
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./SidebarPopoverMenu", async (importOriginal) => ({
  ...await importOriginal<typeof import("./SidebarPopoverMenu")>(),
  SidebarPopoverMenu: (props: { renderTrigger: (state: { open: boolean }) => unknown }) => props.renderTrigger({ open: false }),
}));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => fixture.canWrite }));
vi.mock("./CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CitationUI")>(),
  CitationSelectionToolbar: () => createElement("span"),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span") }));
vi.mock("./ApprovalModeSelector", () => ({ ApprovalModeSelector: (_props: ComponentProps<typeof ApprovalModeSelector>) => createElement("span") }));

const { ChatView } = await import("./ChatView");
const { SettingsModal } = await import("./SettingsModal");
const { GroupView } = await import("./GroupView");

const QUESTION = "Which webhooks should I pause?";
const bot: Bot = {
  id: "bot", threadId: "main", name: "Atlas", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "profile-default" },
  tasks: [{ threadId: "main", title: "Main", createdAt: 1, busy: false, activity: "idle",
    modelSelection: { instanceId: "test", model: "thread-model" }, approvalMode: "ask" }],
};
const from = { botId: "bot", name: "Atlas", color: "green" as const };
const person: Message = { id: "person", role: "user", kind: "text", at: 1_000, text: "Clean up the integrations" };
const words: Message = { id: "words", role: "bot", kind: "text", at: 2_000, text: "Two things before I start.", from };
const question = (card: Record<string, unknown> = {}): Message => ({
  id: "q1", role: "bot", kind: "options", at: 3_000, text: "", from,
  card: { title: "", subtitle: "", options: [], requestId: "req-q1", requestType: "question",
    questionRequest: { version: 1, questions: [{ question: QUESTION, options: ["Billing", "Alerts", "Tickets", "All of them"].map((label) => ({ label })) }] }, ...card },
} as unknown as Message);
const approval = (card: Record<string, unknown> = {}): Message => ({
  id: "a1", role: "bot", kind: "options", at: 4_000, text: "", from,
  card: { title: "Run a command", subtitle: "ls ~", options: ["Allow", "Deny"], requestId: "req-a1", tool: "Bash", toolInput: JSON.stringify({ command: "ls ~" }), ...card },
} as unknown as Message);
const after: Message = { id: "after", role: "bot", kind: "text", at: 5_000, text: "I will wait for you.", from };

/** The server's own list (GET /api/approvals?waiting=1) for the open asks. */
function served(messages: Message[], threadId = "main") {
  return messages.filter((message) => message.card?.requestId && !message.card.answered && !message.card.expired).map((message) => ({
    id: message.card!.requestId, kind: message.card!.questionRequest ? "question" : "approval", botId: "bot", botName: "Atlas",
    threadId, messageId: message.id, at: message.at, ageMs: 0, title: "", text: "", options: [],
    answerWith: "option", freeText: false, skippable: true, message,
  }));
}

let host: HTMLDivElement;
let root: Root;
let restoreGeometry: () => void;
let visible: boolean;
let width: number;
async function render(messages: Message[], waiting = served(messages), storedMessages = messages) {
  fixture.waiting = waiting;
  const current = { ...bot, threadId: fixture.side ? "side-thread" : bot.threadId, messages };
  fixture.state.bots = [{ ...current, messages: storedMessages }];
  await act(async () => { root.render([
    createElement(ChatView, { key: "chat", bot: current, side: fixture.side ? { header: "Side conversation", label: "Side conversation" } : undefined }),
    fixture.state.appSettingsOpen && createElement(SettingsModal, { key: "settings" }),
  ]); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await frame();
}
const transcript = () => host.querySelector('[role="log"]')!;
const pinned = () => host.querySelector("[data-pinned-waiting]");

beforeEach(() => {
  fixture.dispatch.mockClear();
  fixture.state = {};
  fixture.threadMessages = {};
  fixture.canWrite = null;
  fixture.side = false;
  visible = true;
  width = 1200;
  restoreGeometry = mockApprovalGeometry({ visible: () => visible, width: () => width, cover: () => host.querySelector("[data-test-occluder]"), overlayHeight: () => 120 });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(
    JSON.stringify(String(url).includes("/api/approvals?waiting=1") ? { waiting: fixture.waiting }
      : String(url).includes("/activity/item") ? { item: { children: [], id: "thread:task-thread", kind: "session", title: "Review notes", botId: bot.id, threadId: "task-thread", status: fixture.threadMessages["task-thread"] ? "waiting" : "completed", startedAt: 1, updatedAt: 2 } }
      : String(url).includes("/messages") ? { messages: fixture.threadMessages[String(url).split("/")[3]!] ?? [], hasMore: false }
      : String(url).endsWith("/api/bots/bot/artifacts/artifact-1") ? { artifact: { id: "artifact-1", botId: "bot", title: "Sales board", favorite: false, popped: false, createdAt: 1, updatedAt: 2, rev: 1, refresh: { state: "idle", failures: 0 }, html: "<body><p>Orders: 128</p></body>" } }
      : String(url).endsWith("/api/pages/example-page") ? { page: { id: "example-page", title: "Notes", versions: [], status: "draft" } } : {}),
    { status: 200, headers: { "content-type": "application/json" } },
  )));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); closePagePanel(); });
  localStorage.removeItem("sagax.dockQuestions.v1");
  interfaceLayoutChoice.set("sagax");
  restoreGeometry();
  host.remove();
  vi.unstubAllGlobals();
});

describe.each([undefined, "on", "off"])("waiting questions with docking %s (#11162)", (setting) => {
  const docked = setting === "on";
  beforeEach(() => { if (setting) localStorage.setItem("sagax.dockQuestions.v1", setting); });

  it("keeps both tabs in one card and leaves approvals alone", async () => {
    const multi = question({ questionRequest: { version: 1, questions: [
      { header: "Service", question: QUESTION, options: [{ label: "Alerts" }, { label: "Billing" }] },
      { header: "Time", question: "When?", options: [{ label: "Now" }, { label: "Later" }] },
    ] } });
    await render([person, words, multi, approval(), after]);
    expect(Boolean(pinned())).toBe(docked);
    expect(host.querySelectorAll('[data-ask-card="pending"]')).toHaveLength(1);
    const card = docked ? pinned()! : transcript().querySelector('[data-mid="q1"]')!;
    const tabs = card.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs).toHaveLength(2);
    await act(async () => tabs[1]!.click());
    expect(card.textContent).toContain("When?");
    expect(card.querySelectorAll("[data-ask-choice]").length).toBeGreaterThanOrEqual(2);
    expect(transcript().querySelector("[data-approval-actions]")).not.toBeNull();
  });

  it("answers a parallel question in its own task", async () => {
    const ask = question();
    fixture.threadMessages["task-thread"] = [ask];
    await render([person, words, after], served([ask], "task-thread"));
    expect(Boolean(pinned())).toBe(docked);
    expect(host.querySelectorAll('[data-ask-card="pending"]')).toHaveLength(1);
    const card = docked ? pinned()! : transcript();
    await act(async () => card.querySelector<HTMLButtonElement>("[data-ask-choice]")!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", threadId: "task-thread", requestId: "req-q1" }));
  });

  it("accepts a question arriving over a page and restores the chosen position", async () => {
    await render([person]);
    await act(async () => openPagePanel({ pageId: "example-page", title: "Notes", botId: bot.id, threadId: bot.threadId }));
    await render([person, question()]);
    expect(host.querySelectorAll('[data-ask-card="pending"]')).toHaveLength(1);
    expect(host.querySelector("[data-page-panel] [data-ask-choice]")).not.toBeNull();
    await act(async () => closePagePanel());
    await frame();
    expect(Boolean(pinned())).toBe(docked);
    expect(host.querySelectorAll('[data-ask-card="pending"]')).toHaveLength(1);
  });

  it("folds the answered question in the bubble layout", async () => {
    interfaceLayoutChoice.set("grok");
    await render([person, question({ answered: "answer", answeredText: "Alerts" })]);
    expect(pinned()).toBeNull();
    const settled = transcript().querySelector('[data-ask-card="settled"]')!;
    const { chatBubbleWidthClasses } = await import("@/lib/chat-bubble-width");
    expect(settled.className).toContain(chatBubbleWidthClasses().fit);
    expect(settled.textContent).toContain("Alerts");
    expect(settled.textContent).not.toContain("Billing");
    expect(settled.querySelector("button")).toBeNull();
  });
});

describe("an ask that waits is drawn once (#3681)", () => {
  beforeEach(() => { localStorage.setItem("sagax.dockQuestions.v1", "on"); });
  it("keeps the docked question at composer width and the full approval command (#11220)", async () => {
    const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
    const { chatBubbleWidthClasses } = await import("@/lib/chat-bubble-width");
    interfaceLayoutChoice.set("grok");
    try {
      const command = "echo " + "report ".repeat(36) + "final";
      await render([person, words, question(), approval({ subtitle: command, toolInput: JSON.stringify({ command }) }), after]);
      expect(pinned()?.textContent).toContain(QUESTION);
      // the approval is one line in this layout (#9890): its sheet holds the whole command
      const line = transcript().querySelector<HTMLButtonElement>("[data-inline-approval] [data-approval-detail]")!;
      act(() => line.click());
      expect(document.querySelector("[data-approval-sheet]")?.textContent).toContain(command);
      expect(document.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
      act(() => document.querySelector<HTMLElement>("[data-approval-sheet]")!.click());
      expect(document.querySelector("[data-approval-sheet]")).toBeNull();
      expect(pinned()?.className).not.toContain(chatBubbleWidthClasses().fit);
    } finally {
      act(() => interfaceLayoutChoice.set("sagax"));
    }
  });

  it("keeps the question pinned and the approval actionable only in the conversation", async () => {
    await render([person, words, question(), approval(), after]);
    expect(pinned()).not.toBeNull();
    expect(transcript().querySelector('[data-mid="q1"] [data-waiting-history]')).not.toBeNull();
    expect(transcript().querySelector('[data-ask-card="pending"]')).toBeNull();
    expect(pinned()!.textContent).toContain(QUESTION);
    expect(pinned()!.querySelector("[data-approval-stepper], [data-approval-actions]")).toBeNull();
    expect(transcript().querySelector('[data-mid="a1"] [data-inline-approval="a1"] [data-approval-actions="inline"]')).not.toBeNull();
    expect(host.querySelectorAll("[data-approval-actions]")).toHaveLength(1);
    // the bot's own words before and after stay
    expect(transcript().textContent).toContain("Two things before I start.");
    expect(transcript().textContent).toContain("I will wait for you.");
  });

  it("moves the same waiting surfaces to the dock overlay when a page covers the chat", async () => {
    const messages = [person, words, question(), approval(), after];
    await render(messages);
    expect(pinned()?.closest("[data-composer-waiting-overlay]")).toBe(host.querySelector("[data-composer-waiting-overlay]"));
    decisionsIn('[role="log"]');

    await act(async () => openPagePanel({ pageId: "example-page", title: "Notes", botId: bot.id, threadId: bot.threadId }));
    await frame();
    const overlay = "[data-page-panel] [data-composer-waiting-overlay]";
    expect(host.querySelectorAll("[data-pinned-waiting]")).toHaveLength(1);
    expect(pinned()).toBe(host.querySelector(`${overlay} [data-pinned-waiting]`));
    decisionsIn(overlay);
  });

  // D-20261211-001: a page that refreshes itself opens in the page reader like
  // any page. The spacer its former surface drew (a srcdoc frame could not
  // take the overlay's room itself) left with that surface: the reader keeps
  // the overlay's room through its frame's own scroll inset, as for any page.
  it("moves the waiting surfaces over a self-refreshing page in the page reader, a size container", async () => {
    const messages = [person, words, question(), approval(), after];
    await render(messages);
    await act(async () => openPagePanel({ pageId: "art_salesboard1", title: "Sales board", botId: bot.id, threadId: bot.threadId }));
    await frame();
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await frame();
    const panel = host.querySelector("[data-page-panel]")!;
    expect(host.querySelectorAll("[data-pinned-waiting]")).toHaveLength(1);
    expect(pinned()).toBe(panel.querySelector("[data-composer-waiting-overlay] [data-pinned-waiting]"));
    expect(transcript().querySelector("[data-pinned-waiting]")).toBeNull();
    expect(panel.querySelector<HTMLElement>("[data-page-surface]")!.className).toContain("[container-type:size]");
  });

  it("pages three unanswered chat choices above the composer", async () => {
    const tickets: Message[] = [];
    const store: AgentCardStore = {
      groupByThread: () => undefined,
      messagesFor: () => [],
      patchMessage: () => null,
      appendMessage: (_thread, row) => {
        const ticket = 101 + tickets.length;
        const saved = { ...row, id: `ticket-${ticket}`, at: ticket };
        tickets.push(saved as Message);
        return saved;
      },
    };
    for (const ticket of [101, 102, 103]) {
      const legacy = ticket === 103;
      const result = createAgentCard({ store, threadId: bot.threadId, bot: { id: WATCHER_OPTIONS_CARD_BOT_ID, name: bot.name, color: "green" },
        input: { ...(legacy ? {} : { tool: ASK_CHOICE_TOOL, question: "What should I do?" }), title: `Unscheduled ticket #${ticket}`,
          subtitle: "What should I do?", options: ["I'll handle it", "Remind me tomorrow"] } });
      expect(result.ok).toBe(true);
    }
    await render(tickets);
    expect(transcript().querySelectorAll("[data-waiting-history]")).toHaveLength(3);
    expect(transcript().querySelectorAll('[data-ask-card="pending"]')).toHaveLength(0);
    expect(host.querySelectorAll("[data-pinned-waiting]")).toHaveLength(1);
    expect(pinned()!.textContent).toMatch(/1\s*(of|sur)\s*3/);
    const next = pinned()!.querySelectorAll<HTMLButtonElement>("[data-approval-stepper] button")[1]!;
    await act(async () => next.click());
    expect(pinned()!.textContent).toContain("Unscheduled ticket #102");
    await act(async () => pinned()!.querySelector<HTMLButtonElement>("[data-ask-choice]")!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "answerCard", botId: bot.id, threadId: "main", messageId: "ticket-102" }));
    await act(async () => pinned()!.querySelector<HTMLButtonElement>("[data-card-skip]")!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "dismissCard", botId: bot.id, threadId: "main", messageId: "ticket-102" }));
    await render([tickets[0]!, { ...tickets[1]!, card: { ...tickets[1]!.card!, answered: "I'll handle it" } }, tickets[2]!, person]);
    expect(pinned()!.textContent).toContain("Unscheduled ticket #101");
    expect(pinned()!.querySelector("[data-approval-stepper]")).toBeNull();
  });

  it("bounds a long open ask so the transcript above it stays reachable (M-20261119-007)", async () => {
    // a flat chat choice whose words are long: the pinned card holds them,
    // opened with "Show less", and the dock floats over the transcript, so
    // an unbounded card covers the whole chat and nothing scrolls
    const report = Array.from({ length: 60 }, (_, index) => `Line ${index} of the status report.`).join("\n");
    const flat: Message = {
      id: "flat1", role: "bot", kind: "options", at: 3_000, text: "", from,
      card: { title: "Status report", subtitle: report, options: ["Continue", "Stop here"], requestId: "req-flat1", requestType: "question" },
    } as unknown as Message;
    await render([person, words, flat]);
    const card = pinned()!;
    expect(card.textContent).toContain("Line 59");
    const classes = card.className.split(/\s+/);
    expect(classes.some((name) => name.startsWith("max-h-"))).toBe(true);
    expect(classes).toContain("overflow-y-auto");
    expect(classes).not.toContain("overflow-hidden");
  });

  it("draws a routine's checklist form (checkbox rows, two actions) on the pinned card only", async () => {
    const drafts = ["Reply to @alice", "Reply to @bob", "Post: shipping notes", "Post: weekly recap", "Reply to @carol", "Post: tips"];
    const form: Message = {
      id: "form1", role: "bot", kind: "options", at: 3_000, text: "", from,
      card: { title: "Tonight on @handle", subtitle: "Six drafts are ready.", options: [], requestId: "req-form1", requestType: "question", noHold: true, askKey: "routine:x-drafts",
        questionRequest: { version: 1, questions: [{ question: "Six drafts are ready.", kind: "multi", multiSelect: true, options: drafts.map((label) => ({ label, description: `Draft: ${label}` })), checked: drafts, actions: ["Post selected", "Skip tonight"] }] } },
    } as unknown as Message;
    await render([person, words, form, after]);
    expect(pinned()).not.toBeNull();
    const row = transcript().querySelector('[data-mid="form1"]')!;
    expect(row.querySelector("[data-waiting-history]")).not.toBeNull();
    // never a second interactive copy: no checkbox, no action button, no rows
    expect(row.querySelectorAll('input[type="checkbox"], [role="checkbox"], button')).toHaveLength(0);
    expect(row.textContent).not.toContain("Reply to @alice");
    expect(row.textContent).not.toContain("Skip tonight");
    expect(transcript().querySelector('[data-ask-card="pending"]')).toBeNull();
    expect(pinned()!.textContent).toContain("Skip tonight");
  });

  it("draws a routine run's widget form (title, subtitle, checkboxes, two actions) on the pinned card only, a compact line at the run's row", async () => {
    const drafts = ["Reply to @alice", "Reply to @bob", "Post: shipping notes", "Post: weekly recap", "Reply to @carol", "Post: tips"];
    const tree = parseWidgetInput({
      type: "Card", title: "Tonight on @handle", caption: "Six drafts are ready.",
      children: drafts.map((label, index) => ({ type: "Checkbox", name: `d${index}`, label, defaultChecked: true })),
      confirm: { label: "Post selected", action: { type: "drafts.post" } },
      cancel: { label: "Skip tonight", action: { type: "drafts.skip" } },
    });
    if (!tree.ok) throw new Error(tree.error);
    const widget = { id: "w1", role: "bot", kind: "widget", at: 3_000, text: "Tonight on @handle", from, widget: { v: 1, root: tree.value } } as unknown as Message;
    const run = { id: "run1", role: "bot", kind: "routine.run", at: 3_001, text: "X daily post and reply drafts", from,
      routineRun: { v: 1, runId: "r1", routineId: "rt1", routineName: "X daily post and reply drafts", status: "completed", startedAt: 2_900, summary: "Six drafts are ready.", widgetId: "w1" } } as unknown as Message;
    fixture.waiting = [{ id: "form:w1", kind: "form", botId: "bot", botName: "Atlas", threadId: "main", messageId: "w1", at: 3_000, ageMs: 0, title: "Tonight on @handle", text: "Tonight on @handle",
      options: [], answerWith: "text", freeText: true, skippable: true, message: widget }];
    await act(async () => { root.render(createElement(ChatView, { bot: { ...bot, messages: [person, widget, run, after] } })); });
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    expect(pinned()).not.toBeNull();
    expect(pinned()!.textContent).toContain("Skip tonight");
    const log = transcript();
    // never a second interactive copy in the conversation
    expect(log.querySelectorAll('input[type="checkbox"], [role="checkbox"]')).toHaveLength(0);
    expect(log.textContent).not.toContain("Reply to @alice");
    expect(log.textContent).not.toContain("Skip tonight");
    expect(log.querySelector("[data-routine-run-widget] [data-waiting-history]")).not.toBeNull();
  });

  it("puts the record back at its place once the ask is settled", async () => {
    await render([person, words, question({ answered: "answer", answeredText: "Alerts" }), approval({ answered: "allow" }), after]);
    expect(pinned()).toBeNull();
    expect(transcript().querySelector('[data-mid="q1"]')).not.toBeNull();
    expect(transcript().querySelector('[data-mid="a1"]')).not.toBeNull();
    expect(transcript().querySelector('[data-mid="q1"]')!.textContent).toContain("Alerts");
  });
});


const frame = () => act(async () => { await new Promise((done) => requestAnimationFrame(done)); });

async function scrollFrame() {
  await act(async () => { transcript().dispatchEvent(new Event("scroll")); });
  await frame();
}

function decisionsIn(selector: string) {
  const rows = host.querySelectorAll("[data-approval-actions]");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.closest(selector)).not.toBeNull();
  expect(rows[0]!.closest('[inert], [aria-hidden="true"]')).toBeNull();
  expect(rows[0]!.querySelectorAll("button:not(:disabled)").length).toBeGreaterThanOrEqual(2);
  return rows[0]!;
}

describe("the foremost approval surface", () => {
  it("uses the on-screen card, then restores buttons in the composer when it scrolls away", async () => {
    await render([approval()]);
    decisionsIn('[role="log"]');
    visible = false;
    await scrollFrame();
    decisionsIn("[data-composer-dock] [data-approval-fallback]");
    visible = true;
    await scrollFrame();
    decisionsIn('[role="log"]');
  });

  it.each(["unlisted-thread", "main", "task-thread", "routine-thread"])("answers an unloaded card for %s in its own thread", async (threadId) => {
    const message = { ...approval(), id: `unloaded-${threadId}` };
    await render([person], served([message]).map((item) => ({ ...item, threadId })));
    const button = decisionsIn("[data-approval-fallback]").querySelector<HTMLButtonElement>("button:last-child")!;
    await act(async () => { button.click(); button.click(); });
    expect(fixture.dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "decideRequest"))
      .toEqual([expect.objectContaining({ threadId, requestId: "req-a1", behavior: "allow" })]);
    expect(host.querySelector("[data-approval-actions]")).toBeNull();
  });

  it("uses the real room transcript and falls back to the room composer", async () => {
    fixture.state.bots = [bot];
    const group: Group = {
      id: "room", threadId: "room-thread", name: "Review group", memberIds: [bot.id],
      defaultResponder: { kind: "member", botId: bot.id }, bulletin: "", unread: false,
      createdAt: 1, messages: [approval()],
    };
    await act(async () => root.render(createElement(GroupView, { group })));
    decisionsIn('[data-room-view] [role="log"]');
    visible = false;
    await scrollFrame();
    decisionsIn("[data-room-view] [data-approval-fallback]");
  });

  // #8500: scrolled away, the card's copy in the composer keeps every action
  // the thread card has, even when the store does not carry the asking bot.
  it("keeps Always allow on the fallback card for a bot the store does not carry", async () => {
    const message = {
      ...approval({ allowSession: true }), id: "ghost-approval",
      from: { botId: "ghost", name: "Atlas", color: "green" as const },
    };
    await render([message], served([message]).map((item) => ({ ...item, botId: "ghost" })));
    expect(host.querySelector('[role="log"] [data-approval-actions] [data-always-allow]')).not.toBeNull();
    visible = false;
    await scrollFrame();
    expect(host.querySelector("[data-approval-fallback] [data-approval-actions] [data-always-allow]")).not.toBeNull();
  });

  it.each([1200, 390])("uses the real page dock in stage mode at %s px", async (size) => {
    width = size;
    await render([approval()]);
    await act(async () => openPagePanel({ pageId: "example-page", title: "Notes", botId: bot.id, threadId: bot.threadId }));
    decisionsIn("[data-page-panel] [data-page-stage-chat]");
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-more]")!.click(); });
    const toggle = document.querySelector<HTMLButtonElement>("[data-page-chat-toggle]");
    if (size === 390) expect(toggle).toBeNull();
    else {
      expect(toggle).not.toBeNull();
      await act(async () => toggle!.click());
      expect(host.querySelector("[data-page-beside]")).not.toBeNull();
      decisionsIn('[data-chat-column] [role="log"]');
    }
    await act(async () => closePagePanel());
    decisionsIn('[role="log"]');
  });

  it("moves the main approval into the real task composer and returns it on close", async () => {
    const messages = [approval()];
    await render(messages);
    fixture.state.codingChat = { botId: bot.id, itemId: "thread:task-thread", threadId: "task-thread" };
    await render(messages, [], []);
    expect(host.querySelector('[data-testid="coding-chat"] textarea')).not.toBeNull();
    decisionsIn('[data-testid="coding-chat"] [data-coding-composer]');
    fixture.state.codingChat = null;
    await render(messages);
    decisionsIn('[role="log"]');
  });

  it("moves the main approval into the real routine run window and returns it on close", async () => {
    const messages = [approval()];
    await render(messages);
    fixture.state.routineRunWindow = { runId: "run", routineId: "routine", botId: bot.id };
    fixture.state.routineRuns = [{
      id: "run", routineId: "routine", routineName: "Review notes", target: "bot", botId: bot.id,
      status: "completed", scheduledFor: 1, threadId: "routine-thread", startedAt: 1, runOn: "cloud", manual: false, createdAt: 1,
    }];
    await render(messages);
    decisionsIn('[data-testid="routine-run-window"]');
    fixture.state.routineRunWindow = null;
    await render(messages);
    decisionsIn('[role="log"]');
  });

  it.each(["task-thread", "routine-thread"])("answers the sheet's own pending approval for %s exactly once", async (threadId) => {
    const message = { ...approval(), id: `own-${threadId}` };
    fixture.threadMessages[threadId] = [message];
    const routine = threadId === "routine-thread";
    if (routine) {
      fixture.state.routineRunWindow = { runId: "run", routineId: "routine", botId: bot.id };
      fixture.state.routineRuns = [{
        id: "run", routineId: "routine", routineName: "Review notes", target: "bot", botId: bot.id,
        status: "waiting", scheduledFor: 1, threadId, startedAt: 1, runOn: "cloud", manual: false, createdAt: 1,
      }];
    } else {
      fixture.state.codingChat = { botId: bot.id, itemId: `thread:${threadId}`, threadId };
    }
    await render([person], served([message], threadId));
    const surface = routine ? '[data-testid="routine-run-window"]' : '[data-testid="coding-chat"]';
    const controls = decisionsIn(surface);
    await act(async () => {
      const allow = controls.querySelector<HTMLButtonElement>("button:last-child")!;
      allow.click();
      allow.click();
    });
    expect(fixture.dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "decideRequest"))
      .toEqual([expect.objectContaining({ threadId, requestId: "req-a1", behavior: "allow" })]);
    expect(host.querySelector("[data-approval-actions]")).toBeNull();
  });

  it("keeps the side conversation's decision in its own transcript or composer", async () => {
    fixture.side = true;
    const message = { ...approval(), id: "side-approval" };
    await render([message], served([message], "side-thread"));
    decisionsIn('[data-side-chat] [role="log"]');
    visible = false;
    await scrollFrame();
    decisionsIn("[data-side-chat] [data-approval-fallback]");
  });

  it("keeps one set of loaded approval buttons when the legacy read-only composer is forced", async () => {
    fixture.canWrite = false;
    await render([{ ...approval(), id: "read-only-approval" }]);
    expect(host.querySelector('[data-testid="cloud-guest-composer"]')).not.toBeNull();
    expect(host.querySelector("[data-composer-dock] textarea")).toBeNull();
    decisionsIn('[role="log"]');
  });

  it("withdraws the decisions while real Settings is open and restores them on close", async () => {
    const messages = [approval()];
    await render(messages);
    fixture.state.appSettingsOpen = true;
    fixture.state.appSettingsSection = "general";
    await render(messages);
    expect(host.querySelector('[aria-labelledby="app-settings-title"]')).not.toBeNull();
    expect(host.querySelector("[data-approval-actions]")).toBeNull();
    fixture.state.appSettingsOpen = false;
    await render(messages);
    decisionsIn('[role="log"]');
  });

  it("leaves buttons in the fallback under an aria-hidden ancestor", async () => {
    await render([approval()]);
    const log = transcript();
    log.setAttribute("aria-hidden", "true");
    await frame();
    decisionsIn("[data-approval-fallback]");
    log.removeAttribute("aria-hidden");
    await frame();
    decisionsIn('[role="log"]');
  });

  it("keeps a fallback even when an unregistered layer covers the chat and its composer", async () => {
    await render([approval()]);
    const cover = document.createElement("div");
    cover.dataset.testOccluder = "";
    host.querySelector("[data-chat-column]")!.append(cover);
    await frame();
    decisionsIn("[data-approval-rescue]");
    cover.remove();
    await frame();
    decisionsIn('[role="log"]');
  });
});

// #8533: the strip floats over the end of the transcript. Its room is
// reserved once, by the spacer after the log; a card that waits in the thread
// is never left under it.
describe("the floating strip and the cards that wait in the thread", () => {
  const DOCK_TOP = 644;
  let stripHeight: number;
  const second = (): Message => ({
    id: "a2", role: "bot", kind: "options", at: 4_500, text: "", from,
    card: { title: "Send an email", subtitle: "team@example.com", options: ["Allow", "Deny"], requestId: "req-a2", tool: "mcp__example__send_mail", toolInput: JSON.stringify({ to: "team@example.com" }) },
  } as unknown as Message);
  const inThread = '[data-inline-approval]:not([data-approval-fallback] [data-inline-approval])';
  let resizes: Array<{ callback: () => void; targets: Element[] }>;
  /** Where each card of the thread starts, before any scroll. */
  let tops: Record<string, number>;
  let toast: HTMLElement | null;
  /** The band of the window the notice covers. */
  let toastBand: [number, number];
  /** How tall the log is: 800 px ends with the pane, more runs past its end. */
  let logHeight: number;
  /** The dock has its own box, and with it the ground it draws. */
  let ground: boolean;

  const viewport = () => host.querySelector<HTMLElement>("[data-transcript-viewport]")!;
  const strip = () => host.querySelector<HTMLElement>("[data-composer-waiting-overlay]")!;
  const held = () => host.querySelector<HTMLElement>("[data-approval-fallback]");
  const spacer = () => Array.from(viewport().children).find((child) => child.getAttribute("aria-hidden") !== null && !child.matches('[role="log"]')) as HTMLElement;
  const heldIds = () => Array.from(host.querySelectorAll("[data-approval-fallback] [data-inline-approval]")).map((card) => card.getAttribute("data-inline-approval"));
  const answerable = (id: string) => Boolean(host.querySelector(`[role="log"] [data-inline-approval="${id}"] [data-approval-buttons]:not([inert]) button`));
  /** The strip changed size: the browser tells whoever observes it. */
  const stripResized = async () => {
    await act(async () => { for (const { callback, targets } of resizes) if (targets.includes(strip())) callback(); });
    await frame();
    await frame();
  };

  /** Following the end of the conversation needs the pane's own numbers, and
   * a scroll position clamped as the browser clamps it. */
  const scrollsLikeABrowser = () => {
    const pane = viewport();
    let at = 0;
    const tall = () => Math.max(800, logHeight + (parseFloat(spacer().style.height) || 0));
    Object.defineProperties(pane, {
      clientHeight: { configurable: true, get: () => 800 },
      scrollHeight: { configurable: true, get: tall },
      scrollTop: { configurable: true, get: () => Math.min(at, tall() - 800), set: (next: number) => { at = Math.max(0, Math.min(next, tall() - 800)); } },
    });
  };

  beforeEach(() => {
    resizes = [];
    tops = { a1: 400, a2: 500 };
    toast = null;
    toastBand = [0, DOCK_TOP];
    logHeight = 800;
    ground = false;
    stripHeight = 300;
    vi.stubGlobal("ResizeObserver", class {
      private readonly entry: { callback: () => void; targets: Element[] };
      constructor(callback: () => void) { this.entry = { callback, targets: [] }; resizes.push(this.entry); }
      observe(target: Element) { this.entry.targets.push(target); }
      unobserve() {}
      disconnect() { this.entry.targets.length = 0; }
    });
    // A layout for this block: an 800 px pane, the dock from 644 px down, the
    // strip right above it and 300 px tall while it holds a card, the thread's
    // cards 80 px tall, moved by the pane's scroll.
    const rectOf = function (this: HTMLElement) {
      if (this.matches("[data-approval-column], [data-transcript-viewport]")) return new DOMRect(0, 0, 1200, 800);
      if (this.matches('[role="log"]')) return new DOMRect(0, -viewport().scrollTop, 1200, logHeight);
      if (ground && this.matches("[data-composer-dock]")) return new DOMRect(0, DOCK_TOP, 1200, 800 - DOCK_TOP);
      if (this.matches("[data-composer-waiting-overlay]")) return held() ? new DOMRect(0, DOCK_TOP - stripHeight, 400, stripHeight) : new DOMRect(0, DOCK_TOP, 400, 0);
      const card = this.closest<HTMLElement>(inThread);
      if (!card) return new DOMRect(0, 0, 0, 0);
      const top = tops[card.getAttribute("data-inline-approval")!]! - viewport().scrollTop;
      const index = Array.from(card.querySelectorAll("[data-approval-buttons] button")).indexOf(this);
      return index === -1 ? new DOMRect(0, top, 200, 80) : new DOMRect(index * 20, top + 48, 20, 20);
    };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(rectOf);
    Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: (x: number, y: number) => {
      if (y < 0 || y >= DOCK_TOP) return [];
      const under = Array.from(host.querySelectorAll<HTMLElement>(`${inThread} [data-approval-buttons] button, ${inThread}`))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
        }).sort((a, b) => Number(a.contains(b)) - Number(b.contains(a)));
      const over = [toast && y >= toastBand[0] && y < toastBand[1] ? toast : null, held() && y >= DOCK_TOP - stripHeight ? held() : null].filter((element): element is HTMLElement => element !== null);
      return [...over, ...under];
    } });
  });

  it("reserves the strip's room once with no card, one card and two cards", async () => {
    for (const messages of [[person, words], [person, approval()], [person, approval(), second()]]) {
      await render(messages);
      const log = transcript() as HTMLElement;
      // every card is on screen: nothing floats, nothing is reserved
      expect(held()).toBeNull();
      expect(log.style.paddingBottom).toBe("calc(64px + 0.75rem)");
      expect(spacer().style.height).toBe("0px");
      expect(viewport().scrollTop).toBe(0);
    }
  });

  it("keeps the second card answerable in the thread, above the strip that holds the first", async () => {
    // the first card is above the pane, the second one sits at its end
    tops = { a1: -400, a2: 500 };
    await render([person, approval(), second()]);
    await stripResized();
    await stripResized();
    // the strip holds the card that left the screen, and only that one
    expect(heldIds()).toEqual(["a1"]);
    expect(answerable("a2")).toBe(true);
    // one reserve, as tall as the strip: the log's own pad stays the dock's
    expect((transcript() as HTMLElement).style.paddingBottom).toBe("calc(64px + 0.75rem)");
    expect(spacer().style.height).toBe(`${stripHeight}px`);
    // the pane moved by what kept the card under the strip, inside that room
    const card = host.querySelector<HTMLElement>('[role="log"] [data-inline-approval="a2"]')!;
    expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(DOCK_TOP - stripHeight);
    expect(viewport().scrollTop).toBeGreaterThan(0);
    expect(viewport().scrollTop).toBeLessThanOrEqual(stripHeight);
    // a jump to a card lands clear of the composer and of the strip
    expect(viewport().style.scrollPaddingBottom).toBe(`calc(calc(64px + 0.75rem) + ${stripHeight}px)`);
  });

  it("hands a card back to the thread once the only thing over it is the strip itself", async () => {
    await render([person, approval()]);
    expect(answerable("a1")).toBe(true);
    // something passes over the card's buttons (a notice): the strip takes the card
    toast = document.createElement("div");
    host.append(toast);
    await scrollFrame();
    await stripResized();
    expect(heldIds()).toEqual(["a1"]);
    expect(viewport().scrollTop).toBe(0);
    // the notice leaves: the card is answered in the thread again, where it was
    toast.remove();
    toast = null;
    await scrollFrame();
    await stripResized();
    expect(heldIds()).toEqual([]);
    expect(answerable("a1")).toBe(true);
    expect(spacer().style.height).toBe("0px");
    expect(viewport().scrollTop).toBe(0);
  });

  it("keeps the card in the thread while the phone's list of conversations passes over it (#10796)", async () => {
    await render([person, approval()]);
    for (const name of ["data-sidebar-layout", "data-drawer-scrim"]) {
      toast = document.createElement("div");
      toast.setAttribute(name, "drawer");
      host.append(toast);
      await scrollFrame();
      await stripResized();
      expect(heldIds(), name).toEqual([]);
      expect(answerable("a1"), name).toBe(true);
      toast.remove();
    }
    toast = null;
  });

  it("hands a card back when the pane was carried into the strip's room while it held it (#10796)", async () => {
    await render([person, approval()]);
    scrollsLikeABrowser();
    toast = document.createElement("div");
    host.append(toast);
    await scrollFrame();
    await stripResized();
    expect(heldIds()).toEqual(["a1"]);
    // a row settles while the reader follows the end: the card goes above the window
    tops = { a1: 200, a2: 500 };
    viewport().scrollTop = 10_000;
    expect(viewport().scrollTop).toBe(stripHeight);
    toast.remove();
    toast = null;
    await scrollFrame();
    await stripResized();
    expect(heldIds()).toEqual([]);
    expect(answerable("a1")).toBe(true);
    expect(spacer().style.height).toBe("0px");
    expect(viewport().scrollTop).toBe(0);
  });

  it("keeps a tall reminder when removing it would drop the answers behind the dock", async () => {
    ground = true;
    tops = { a1: DOCK_TOP - 60 };
    await render([person, approval()]);
    scrollsLikeABrowser();
    await scrollFrame();
    expect(heldIds()).toEqual(["a1"]);
    // At the end of the extra space the buttons are above the pane.
    // Without that space their centres would clear the dock by just 2 px.
    stripHeight = DOCK_TOP - 4;
    await stripResized();
    viewport().scrollTop = 10_000;
    expect(viewport().scrollTop).toBe(DOCK_TOP - 4);
    const first = host.querySelector<HTMLElement>(`${inThread} [data-approval-buttons] button`)!;
    expect(first.getBoundingClientRect().top).toBe(-8);
    const reminder = held()!;
    await scrollFrame();
    expect(reminder.isConnected).toBe(true);
    expect(heldIds()).toEqual(["a1"]);
    expect(answerable("a1")).toBe(false);
  });

  it("leaves a reader who scrolled away where they are", async () => {
    // the log runs 400 px past the pane: its end is not on screen
    logHeight = 1_200;
    tops = { a1: -400, a2: 500 };
    await render([person, approval(), second()]);
    await stripResized();
    await stripResized();
    // the card under the strip is answered from the strip, as before; the pane stays put
    expect(heldIds()).toEqual(["a1", "a2"]);
    expect(viewport().scrollTop).toBe(0);
  });

  // The dock draws the chat's own ground behind the message box, and that
  // ground takes no pointer: a hit test alone reads through it (#10936).
  it("gives a card to the strip when its answers go under the ground of the message box", async () => {
    ground = true;
    logHeight = 1_200;
    tops = { a1: 900 };
    const hits = document.elementsFromPoint;
    // the answers are found under the ground, beside and below the message box
    Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: (x: number, y: number) =>
      y < DOCK_TOP ? hits.call(document, x, y) : Array.from(host.querySelectorAll<HTMLElement>(`${inThread} [data-approval-buttons] button`)).filter((button) => {
        const rect = button.getBoundingClientRect();
        return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
      }) });
    await render([person, approval()]);
    scrollsLikeABrowser();
    // at the end of the conversation, the card is answered in the thread
    viewport().scrollTop = 400;
    await scrollFrame();
    await stripResized();
    expect(heldIds()).toEqual([]);
    // the answers end right on the edge of the ground: they are whole
    viewport().scrollTop = 900 + 68 - DOCK_TOP;
    await scrollFrame();
    await stripResized();
    expect(heldIds()).toEqual([]);
    expect(answerable("a1")).toBe(true);
    // half of them is under it, then all of them
    for (const under of [10, 100]) {
      viewport().scrollTop = 900 + 68 - DOCK_TOP - under;
      await scrollFrame();
      await stripResized();
      expect(heldIds()).toEqual(["a1"]);
      expect(answerable("a1")).toBe(false);
    }
  });

  it("gives the last card to the strip when the reader scrolls up by less than the strip's height", async () => {
    // the first card is above the pane, the second one sits at its end
    tops = { a1: -400, a2: 500 };
    await render([person, approval(), second()]);
    await stripResized();
    await stripResized();
    const moved = viewport().scrollTop;
    expect(heldIds()).toEqual(["a1"]);
    expect(answerable("a2")).toBe(true);
    // the reader leaves the rest, by less than the strip is tall. The last
    // card slides under the strip. That position is inside the spacer's room,
    // and it is not a rest: the strip takes the card, and the pane stays put.
    viewport().scrollTop = moved - 100;
    await scrollFrame();
    await stripResized();
    expect(viewport().scrollTop).toBe(moved - 100);
    expect(heldIds()).toEqual(["a1", "a2"]);
    expect(answerable("a2")).toBe(false);
  });

  // #8393: a rest the reader scrolls back to moves nothing, so a card under
  // the strip there has to be answered from the strip. Never nowhere.
  it.each([
    ["the end of the log is flush with the pane again", 1_200, 900, [398, 400, 402]],
    ["the pane is back at its top", 700, 450, [0, 3]],
  ])("gives the last card to the strip where %s", async (_name, height, top, stops) => {
    logHeight = height;
    tops = { a1: -400, a2: top };
    await render([person]);
    scrollsLikeABrowser();
    viewport().scrollTop = Math.max(0, height - 800);
    await render([person, approval(), second()]);
    await stripResized();
    await stripResized();
    const end = viewport().scrollTop;
    expect(heldIds()).toEqual(["a1"]);
    expect(answerable("a2")).toBe(true);
    for (const stop of stops) {
      viewport().scrollTop = stop;
      await scrollFrame();
      await stripResized();
      await scrollFrame();
      expect(heldIds()).toEqual(["a1", "a2"]);
      expect(answerable("a2")).toBe(false);
      // the strip took the card: the reader stays where they scrolled
      expect(viewport().scrollTop).toBe(stop);
      // back at the end, the card is clear of the strip: the thread has it again
      viewport().scrollTop = end;
      await scrollFrame();
      await stripResized();
      expect(heldIds()).toEqual(["a1"]);
      expect(answerable("a2")).toBe(true);
    }
  });

  it("keeps the strip steady while a notice stays over a card of a reader at the end", async () => {
    logHeight = 1_200;
    tops = { a1: 700, a2: 900 };
    await render([person]);
    scrollsLikeABrowser();
    viewport().scrollTop = 400;
    await render([person, approval(), second()]);
    expect(answerable("a1") && answerable("a2")).toBe(true);
    toast = document.createElement("div");
    host.append(toast);
    // the notice stays where it is on screen: over the first card's buttons
    toastBand = [340, 380];
    await scrollFrame();
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      await stripResized();
      await scrollFrame();
      seen.push(`${heldIds().join()}@${viewport().scrollTop}`);
    }
    // the strip holds the covered card, the other stays in the thread, once and for all
    expect(new Set(seen).size).toBe(1);
    expect(heldIds()).toEqual(["a1"]);
    expect(answerable("a2")).toBe(true);
    toast.remove();
    toast = null;
    await scrollFrame();
    await stripResized();
    expect(heldIds()).toEqual([]);
    expect(answerable("a1") && answerable("a2")).toBe(true);
    expect(viewport().scrollTop).toBe(400);
  });
});
