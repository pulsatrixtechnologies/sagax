// @vitest-environment happy-dom
// #4437: in the person's chat every text the bot writes during a turn is its
// own bubble, in order, from its first word, while the turn runs and after;
// only the steps between two texts fold behind a row (#3581). Drawn through
// the real list (groupTranscript and the run branch of MessagesListItem),
// working line and live bubble, with Tool calls on and off.
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLocale, setLocale } from "@/lib/i18n";
import { applySkin, readSkin } from "@/lib/skins";
import { setColorUserBubbles } from "@/lib/user-bubble-preference";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { latestFollowUpReply } from "@/lib/follow-up-composer";
import { appendDraftAttachments, clearReplyDraft, commitDraftText, currentDraftAttachments, currentDraftText, replyDraft, restoreComposerDraft, selectReplyDraft } from "@/lib/drafts";
import { beginLocalSend, resetSendCancel } from "@/lib/send-cancel";
import { StepBoundary } from "./MessageBoundary";
import type { MyEngine } from "@/lib/perspicax-org";
import { createStoreSource, StoreSourceContext } from "@/state/store-selector";
import type { Action, Bot, InstanceInfo, Message } from "@/state/store";
import type { ApprovalModeSelector } from "./ApprovalModeSelector";
import type { ModelPicker } from "./ModelPicker";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  showToolCalls: false,
  engines: null as MyEngine[] | null,
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, config: { viewer: { principalId: "pr_ada", role: "member" }, features: { showToolCalls: fixture.showToolCalls } },
      instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo] },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  useMyEngines: () => fixture.engines,
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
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
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => null }));
vi.mock("./CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CitationUI")>(),
  CitationSelectionToolbar: () => createElement("span"),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span") }));
vi.mock("./ApprovalModeSelector", () => ({ ApprovalModeSelector: (_props: ComponentProps<typeof ApprovalModeSelector>) => createElement("span") }));

const { ChatView } = await import("./ChatView");
const { initialState, reducer, StreamingPreview } = await import("@/state/store");

const bot: Bot = {
  id: "bot", threadId: "selected", name: "Server", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "profile-default" },
  tasks: [{ threadId: "selected", title: "Selected", createdAt: 1, busy: false, activity: "idle",
    modelSelection: { instanceId: "test", model: "thread-model" }, approvalMode: "ask" }],
};

let host: HTMLDivElement;
let root: Root;
const render = (shown: Bot) => flushSync(() => root.render(createElement(ChatView, { bot: shown })));
const runs = () => host.querySelectorAll('[data-testid="activity-run"]');

beforeEach(() => {
  followUpSuggestions.set("on");
  fixture.dispatch.mockClear();
  fixture.showToolCalls = false;
  fixture.engines = null;
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const ask: Message = { id: "ask", role: "user", kind: "text", at: 1_000, text: "Summarize the ticket" };
const note = (id: string, at: number, text: string): Message => ({ id, role: "bot", kind: "text", at, text, turnId: "a" });
const step = (id: string, at: number, name: string): Message => ({ id, role: "bot", kind: "activity", at, turnId: "a", tool: { name, ok: true } });
const NOTES = ["Reading the ticket.", "The notes need another format.", "Writing the summary."];

describe("every text of a turn is its own bubble in the person's chat (#4437)", () => {
  const settled: Message[] = [
    ask,
    note("n0", 2_000, NOTES[0]!),
    step("s0", 3_000, "Read"),
    note("n1", 4_000, NOTES[1]!),
    step("s1", 5_000, "Grep"),
    note("n2", 6_000, NOTES[2]!),
    { id: "answer", role: "bot", kind: "text", at: 7_000, text: "Here is the summary.", turnId: "a", turnTerminal: true },
  ];
  const inBubble = (text: string) => [...host.querySelectorAll("[data-chat-bubble]")].some((el) => el.textContent?.includes(text));
  const order = (texts: readonly string[]) => texts.map((text) => host.textContent!.indexOf(text));

  it("with Tool calls off, draws every text and the answer as bubbles, in order, and no step", () => {
    render({ ...bot, messages: settled });
    for (const text of [...NOTES, "Here is the summary."]) expect(inBubble(text)).toBe(true);
    const at = order([...NOTES, "Here is the summary."]);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(host.querySelectorAll("[data-step-row]")).toHaveLength(0);
  });

  // The latest turn now uses the in-bubble tool card. Keep the narration order assertion.
  it("with Tool calls on, the latest stretches fold into tool cards while narration stays in order", () => {
    fixture.showToolCalls = true;
    render({ ...bot, messages: settled });
    expect(runs()).toHaveLength(2);
    for (const run of runs()) {
      expect(run.querySelector("button")!.textContent).toMatch(/^1 tool used/);
      // Each fold spans two seconds between notes even without provider durations.
      expect(run.querySelector("button [data-step-duration]")?.textContent).toBe("2.0 s");
      expect(run.closest("[data-chat-bubble]")).not.toBeNull();
      for (const text of NOTES) expect(run.textContent).not.toContain(text);
    }
    for (const text of NOTES) expect(inBubble(text)).toBe(true);
  });

  it("pairs latest calls with their adjacent reply and leaves historical turns folded", () => {
    fixture.showToolCalls = true;
    const older = { ...step("old", 2_000, "Read"), turnId: "older" };
    const olderReply = { ...note("old-reply", 2_500, "Previous answer"), turnId: "older", turnTerminal: true };
    const failed = { ...step("fail", 4_000, "Read"), tool: { name: "Read", ok: false, output: "The file was unavailable." } };
    const answer = { ...note("answer", 7_000, "Current answer"), turnTerminal: true };
    render({ ...bot, messages: [ask, older, olderReply, { ...ask, id: "ask-again", at: 3_000 }, failed, step("ok", 5_000, "Read"), answer] });
    expect(runs()).toHaveLength(2);
    expect(runs()[0]!.querySelector("button")!.textContent).toMatch(/^Worked/);
    const card = runs()[1]!;
    expect(card.closest("[data-chat-bubble]")?.textContent).toContain("Current answer");
    expect(card.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
    expect(card.querySelectorAll('[data-testid="tool-activity"]')).toHaveLength(2);
    expect(card.textContent).toContain("The file was unavailable.");
    expect(card.textContent).not.toContain("Retry");

    const task = bot.tasks![0]!;
    render({
      ...bot, busy: true,
      tasks: [{ ...task, busy: true, activity: "working", turnStartedAt: 8_000 }],
      messages: [
        ask, older, olderReply, { ...ask, id: "ask-again", at: 3_000 }, failed, step("ok", 5_000, "Read"), answer,
        { ...ask, id: "next-ask", at: 8_000 },
        { ...step("pending", 9_000, "Grep"), turnId: "next", tool: { name: "Grep" } },
      ],
    });
    expect(runs()).toHaveLength(3);
    expect(runs()[1]!.closest("[data-chat-bubble]")?.textContent).toContain("Current answer");
    expect(runs()[2]!.getAttribute("data-live")).toBe("true");
  });

  it("opens a timed-out receipt without replaying the successful call before it", () => {
    fixture.showToolCalls = true;
    const failed = { ...step("timeout", 3_000, "Read"), tool: { name: "Read", ok: false, output: "Request timed out." } };
    render({ ...bot, messages: [
      ask, step("saved", 2_000, "Write"), failed, { ...note("answer", 6_000, "Could not read the file."), turnTerminal: true },
    ] });
    const rows = runs()[0]!.querySelectorAll('[data-testid="tool-activity"]');
    expect(rows).toHaveLength(2);
    const receipt = rows[1]!;
    expect(receipt.textContent).toContain("Request timed out.");
    fixture.dispatch.mockClear();
    flushSync(() => receipt.querySelector("button")!.click());
    expect(receipt.querySelector("button")!.getAttribute("aria-expanded")).toBe("true");
    // These previews carry no single-call resume action. Chat Retry edits the original request.
    expect(receipt.textContent).not.toContain("Retry");
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });

  // A turn stored without a turn id: its card runs on its own calls only.
  it("keeps an earlier turn's unfinished call still when the next request starts, and runs this turn's call", () => {
    fixture.showToolCalls = true;
    const unfinished = (id: string, at: number): Message => ({ id, role: "bot", kind: "activity", at, tool: { name: "Read" } });
    const task = bot.tasks![0]!;
    const busy = { ...bot, busy: true, tasks: [{ ...task, busy: true, activity: "working" as const, turnStartedAt: 8_000 }] };
    render({ ...busy, messages: [ask, unfinished("stale", 2_000), { ...ask, id: "next-ask", at: 8_000 }] });
    expect(runs()).toHaveLength(1);
    expect(runs()[0]!.hasAttribute("data-tool-card")).toBe(true);
    expect(runs()[0]!.getAttribute("data-live")).toBeNull();
    expect(runs()[0]!.querySelector('[role="timer"]')).toBeNull();

    // The live header starts at the request, while the row starts at the call.
    const clock = vi.spyOn(Date, "now").mockReturnValue(11_000);
    try {
      render({ ...busy, messages: [{ ...ask, at: 8_000 }, unfinished("now", 9_000)] });
    } finally {
      clock.mockRestore();
    }
    expect(runs()).toHaveLength(1);
    expect(runs()[0]!.getAttribute("data-live")).toBe("true");
    expect(runs()[0]!.querySelector('[role="timer"]')).not.toBeNull();
    expect([...runs()[0]!.querySelectorAll('[role="timer"]')].map((timer) => timer.textContent)).toEqual(["3.0 s", "2.0 s"]);
  });

  it("while the turn runs, a sentence it wrote is a bubble, never under Working; only the open stretch says Working", () => {
    fixture.showToolCalls = true;
    const task = bot.tasks![0]!;
    render({
      ...bot,
      busy: true,
      tasks: [{ ...task, busy: true, activity: "working", turnStartedAt: 1_500 }],
      messages: [
        ask,
        note("n0", 2_000, "I am checking these 4 tickets in this morning's pass."),
        step("s0", 3_000, "Read"),
        { id: "steer", role: "user", kind: "text", at: 3_500, text: "Keep it short" },
        note("n1", 4_000, NOTES[1]!),
        { id: "s1", role: "bot", kind: "activity", at: 5_000, turnId: "a", tool: { name: "Grep" } },
      ],
    });
    expect(inBubble("I am checking these 4 tickets in this morning's pass.")).toBe(true);
    expect(inBubble(NOTES[1]!)).toBe(true);
    expect(runs()).toHaveLength(2);
    expect(runs()[0]!.getAttribute("data-live")).toBeNull();
    expect(runs()[1]!.querySelector("[data-step-label]")?.textContent).toBe("Working");
    expect(runs()[1]!.getAttribute("data-live")).toBe("true");
  });
});

describe("follow-up choices beneath a finished reply", () => {
  const early = { ...note("first", 2_000, "First update"), followUpSuggestions: ["Earlier choice"] };
  const answer = {
    ...note("last", 3_000, "The ticket is open."), turnTerminal: true, turnSucceeded: true,
    followUpSuggestions: ["Log the time", "Close the ticket", "Draft a note"],
  };
  const thread = [ask, early, answer];
  const chips = () => host.querySelectorAll<HTMLButtonElement>(".follow-up-choice");

  // Changed on the owner's decision (D-20261208-095 "Envoie tout de suite",
  // said again in M-20261214-012): a chosen suggestion is sent at once. This
  // test used to expect the choice to fill the message box and wait for Send.
  it("uses only the newest completed reply and sends the chosen suggestion at once, leaving the draft alone", () => {
    render({ ...bot, messages: thread });
    expect([...chips()].map((chip) => chip.textContent)).toEqual(answer.followUpSuggestions);
    expect(chips()[0]!.closest("[data-mid]")?.getAttribute("data-mid")).toBe(answer.id);
    const input = host.querySelector<HTMLTextAreaElement>("textarea")!;
    const draft = input.value;
    fixture.dispatch.mockClear();
    chips()[0]!.click();
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    // the fields the message box sends for plain text, its send id included
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "send", botId: bot.id, threadId: bot.threadId, text: "Log the time", sendId: expect.any(String), pressedOn: { threadId: bot.threadId, messageId: "last" } });
    expect(input.value).toBe(draft);
    // one choice, sent once: a second click and the other chips send nothing
    chips()[0]!.click();
    chips()[1]!.click();
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    render({ ...bot, messages: [...thread, { ...ask, id: "next", at: 4_000 }] });
    expect(chips()).toHaveLength(0);
  });

  // Review of the send-at-once change: a click sends the whole text, so the
  // person reads the whole text first. A long choice wraps on several lines;
  // it is never cut with an ellipsis nor pushed into a sideways scroll.
  it("shows every word of a long choice: it wraps, is never cut and never scrolls sideways", () => {
    const long = "Log this morning's 30 minutes on the ticket, then tell the client the printer works and ask them to confirm before it is closed";
    render({ ...bot, messages: [ask, { ...answer, followUpSuggestions: ["Close the ticket", long, `${long} tomorrow`, "A fourth choice"] }] });
    // three choices at most
    expect([...chips()].map((chip) => chip.textContent)).toEqual(["Close the ticket", long, `${long} tomorrow`]);
    for (const chip of chips()) {
      const text = chip.querySelector('[dir="auto"]')!;
      expect(text.classList.contains("truncate")).toBe(false);
      expect(text.className).toContain("[overflow-wrap:anywhere]");
      // the height follows the text: one line draws the pill, more lines grow it
      expect([...chip.classList].filter((name) => /^(max-sm:)?h-/.test(name))).toEqual([]);
      expect(chip.classList.contains("min-h-8")).toBe(true);
      expect(chip.classList.contains("text-start")).toBe(true);
    }
    const group = chips()[0]!.closest('[role="group"]')!;
    expect([...group.classList].filter((name) => /overflow-x|flex-nowrap/.test(name))).toEqual([]);
    // on a narrow screen the choices stack
    expect(group.classList.contains("max-sm:flex-col")).toBe(true);
  });

  // Review of the send-at-once change: where the action goes straight to the
  // reducer (the gallery, with no store wrapper to add a send id), the send
  // carried none, so the person's message never showed and the chips stayed.
  it("carries its own send id, so the person's message shows wherever the action is reduced", () => {
    render({ ...bot, messages: thread });
    fixture.dispatch.mockClear();
    chips()[0]!.click();
    const action = fixture.dispatch.mock.calls[0]![0] as Action;
    const start = { ...initialState, bots: [{ ...bot, messages: thread }], selectedId: bot.id };
    const sent = reducer(start, action).bots[0]!;
    expect(sent.messages).toHaveLength(thread.length + 1);
    expect(sent.messages.at(-1)).toMatchObject({ role: "user", kind: "text", text: "Log the time" });
    expect(latestFollowUpReply(sent.messages, false)).toBeUndefined();
    render(sent);
    expect(chips()).toHaveLength(0);
    expect(host.textContent).toContain("Log the time");
  });

  // D-20261214-002 (#7927): Tab in the empty message box sends the first
  // choice, exactly as a click on it does.
  describe("Tab in the message box", () => {
    const draftId = `bot:${bot.id}:${bot.threadId}`;
    const tab = (init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, ...init });
      flushSync(() => host.querySelector<HTMLTextAreaElement>("textarea")!.dispatchEvent(event));
      return event;
    };
    beforeEach(() => restoreComposerDraft(draftId, { text: "", attachments: [] }));
    afterEach(() => restoreComposerDraft(draftId, { text: "", attachments: [] }));

    // Happy DOM has no layout. Give the existing send test a visible first chip.
    const layout = () => {
      const chip = chips()[0]!;
      const viewport = chip.closest<HTMLElement>("[data-transcript-viewport]")!;
      const dock = host.querySelector<HTMLElement>("[data-composer-dock]")!;
      viewport.getBoundingClientRect = () => new DOMRect(20, 60, 400, 500);
      dock.getBoundingClientRect = () => new DOMRect(20, 460, 400, 100);
      chip.getBoundingClientRect = () => new DOMRect(40, 200, 140, 36);
      document.elementFromPoint = () => chip.firstElementChild;
      return chip;
    };
    const hit = document.elementFromPoint;
    afterEach(() => { document.elementFromPoint = hit; });

    it("leaves Tab alone outside the transcript or under a dock or panel, then sends after scrolling back", () => {
      render({ ...bot, messages: thread });
      fixture.dispatch.mockClear();
      const chip = layout();
      for (const y of [window.innerHeight + 200, 45, 440]) {
        chip.getBoundingClientRect = () => new DOMRect(40, y, 140, 36);
        expect(tab().defaultPrevented).toBe(false);
      }
      layout();
      document.elementFromPoint = (x) => x > 140 ? host : chip;
      expect(tab().defaultPrevented).toBe(false);
      expect(fixture.dispatch).not.toHaveBeenCalled();
      layout();
      expect(tab().defaultPrevented).toBe(true);
      expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    });

    it("sends once across successive replies until a fresh Tab press", () => {
      render({ ...bot, messages: thread });
      layout();
      fixture.dispatch.mockClear();
      expect(tab().defaultPrevented).toBe(true);
      render({ ...bot, messages: thread, tasks: [{ ...bot.tasks![0]!, busy: true, activity: "working" }] });
      expect(chips()).toHaveLength(0);
      render({ ...bot, messages: [...thread, { ...answer, id: "next", followUpSuggestions: ["Another choice"] }] });
      layout();
      expect(tab({ repeat: true }).defaultPrevented).toBe(false);
      expect(fixture.dispatch).toHaveBeenCalledTimes(1);
      expect(tab().defaultPrevented).toBe(true);
      expect(fixture.dispatch).toHaveBeenCalledTimes(2);
      expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Another choice" }));
    });

    it("sends the first choice when the box is empty, as a click on it does", () => {
      render({ ...bot, messages: thread });
      fixture.dispatch.mockClear();
      layout();
      const pressed = tab();
      expect(pressed.defaultPrevented).toBe(true);
      expect(fixture.dispatch).toHaveBeenCalledTimes(1);
      expect(fixture.dispatch).toHaveBeenCalledWith({ type: "send", botId: bot.id, threadId: bot.threadId, text: "Log the time", sendId: expect.any(String), pressedOn: { threadId: bot.threadId, messageId: "last" } });
      // the same chip state as after a click, and the same single send
      expect(chips()[0]!.getAttribute("aria-pressed")).toBe("true");
      expect(chips()[1]!.disabled).toBe(true);
      tab();
      chips()[1]!.click();
      expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    });

    it("does what it did when the box holds text, a file, or a modifier is held", () => {
      render({ ...bot, messages: thread });
      fixture.dispatch.mockClear();
      expect(tab({ shiftKey: true }).defaultPrevented).toBe(false);
      flushSync(() => commitDraftText(draftId, "My own words"));
      expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("My own words");
      expect(tab().defaultPrevented).toBe(false);
      flushSync(() => commitDraftText(draftId, ""));
      flushSync(() => appendDraftAttachments(draftId, [{ kind: "file", id: "upload-1", name: "notes.txt", size: 12, path: "/uploads/notes.txt" }]));
      expect(tab().defaultPrevented).toBe(false);
      expect(fixture.dispatch).not.toHaveBeenCalled();
      expect(chips()[0]!.getAttribute("aria-pressed")).toBe("false");
    });

    it("does what it did when no choice is shown", () => {
      render({ ...bot, messages: [...thread, { ...answer, id: "plain", followUpSuggestions: undefined }] });
      fixture.dispatch.mockClear();
      expect(chips()).toHaveLength(0);
      expect(tab().defaultPrevented).toBe(false);
      expect(fixture.dispatch).not.toHaveBeenCalled();
    });

    it("tells a screen reader about the key on the group of choices", () => {
      render({ ...bot, messages: thread });
      const group = chips()[0]!.closest('[role="group"]')!;
      const hint = document.getElementById(group.getAttribute("aria-describedby")!)!;
      expect(hint.textContent).toBe("Press Tab in the empty message field to send the first one.");
    });
  });

  // Review of the send-at-once change: "Cancel reply" on a message that has
  // not left yet put its text back in the message box, over the draft the
  // person was typing, and cleared its files. A chosen suggestion never left
  // the box: cancelling it only removes it.
  describe("cancelling a message that has not left yet", () => {
    const draftId = `bot:${bot.id}:${bot.threadId}`;
    const file = { kind: "file" as const, id: "upload-1", name: "notes.txt", size: 12, path: "/uploads/notes.txt" };
    const waiting: Message = { id: "optimistic-s1", sendId: "s1", role: "user", kind: "text", at: 4_000, text: "Log the time" };
    const cancel = () => {
      const row = host.querySelector('[data-mid="optimistic-s1"]')!;
      const more = [...row.querySelectorAll<HTMLButtonElement>("button[aria-haspopup]")].at(-1)!;
      flushSync(() => more.click());
      const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((entry) => entry.textContent?.includes("Cancel reply"))!;
      flushSync(() => item.click());
    };
    beforeEach(() => {
      resetSendCancel();
      restoreComposerDraft(draftId, { text: "", attachments: [] });
    });
    afterEach(() => {
      restoreComposerDraft(draftId, { text: "", attachments: [] });
      clearReplyDraft(bot.threadId);
    });

    it("removes a chosen suggestion and leaves the draft, its file and its reply target as they were", () => {
      flushSync(() => commitDraftText(draftId, "A draft I am still writing"));
      appendDraftAttachments(draftId, [file]);
      selectReplyDraft(draftId, bot.threadId, answer.id);
      beginLocalSend("s1");
      render({ ...bot, messages: [...thread, waiting] });
      fixture.dispatch.mockClear();
      cancel();
      expect(fixture.dispatch).toHaveBeenCalledWith({ type: "optimisticMessageRemoved", threadId: bot.threadId, sendId: "s1" });
      expect(currentDraftText(draftId)).toBe("A draft I am still writing");
      expect(currentDraftAttachments(draftId)).toEqual([file]);
      expect(replyDraft(bot.threadId)).toBe(answer.id);
      expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("A draft I am still writing");
    });

    it("still puts a message typed in the message box back there", () => {
      beginLocalSend("s1", true);
      render({ ...bot, messages: [...thread, waiting] });
      fixture.dispatch.mockClear();
      cancel();
      expect(fixture.dispatch).toHaveBeenCalledWith({ type: "optimisticMessageRemoved", threadId: bot.threadId, sendId: "s1" });
      expect(currentDraftText(draftId)).toBe("Log the time");
    });
  });

  it("hides choices while working, with the preference off, and after an answer without choices", () => {
    // ChatView takes a selected topic's live state from its task record.
    render({ ...bot, messages: thread, tasks: [{ ...bot.tasks![0]!, busy: true, activity: "working" }] });
    expect(chips()).toHaveLength(0);
    render({ ...bot, messages: [...thread, { ...answer, id: "plain", followUpSuggestions: undefined }] });
    expect(chips()).toHaveLength(0);
    followUpSuggestions.set("off");
    render({ ...bot, messages: thread });
    expect(chips()).toHaveLength(0);
  });
});

// #4437: each frame of a live turn rendered in order through the real list,
// working line and live bubble: a text is a bubble from its first word,
// short or long, never drawn in the working line, and still a bubble in
// every later frame of the turn and once it ends.
describe("a live turn's texts in the person's chat (#4437)", () => {
  const SHORT = "Yes, I will check the request.";
  const LONG = "Ticket 1042: the printer on the second floor failed three times since Monday, and two of its notes repeat ticket 1040, which is still open.";
  const task = bot.tasks![0]!;
  const liveBot = (messages: Message[]): Bot => ({
    ...bot, busy: true, tasks: [{ ...task, busy: true, activity: "working", turnStartedAt: 1_500 }], messages,
  });
  const endedBot = (messages: Message[]): Bot => ({ ...bot, messages });
  const frame = (shown: Bot, streaming = "") => flushSync(() => root.render(
    createElement(StreamingPreview, { streaming: streaming ? { selected: streaming } : {} }, createElement(ChatView, { bot: shown })),
  ));
  const inBubble = (text: string) => [...host.querySelectorAll("[data-chat-bubble]")].some((el) => el.textContent?.includes(text));
  const inLine = (text: string) => [...host.querySelectorAll("[data-presence-phrase]")].some((el) => el.textContent?.includes(text));
  const running = (id: string, at: number, name: string): Message => ({ id, role: "bot", kind: "activity", at, turnId: "a", tool: { name } });

  it("a short text is a bubble from its first word and stays one when steps and more texts follow", async () => {
    frame(liveBot([ask]), "Yes, I will");
    expect(inBubble("Yes, I will")).toBe(true);
    expect(inLine("Yes, I will")).toBe(false);
    frame(liveBot([ask, note("n0", 2_000, SHORT)]));
    expect(inBubble(SHORT)).toBe(true);
    expect(inLine(SHORT)).toBe(false);
    frame(liveBot([ask, note("n0", 2_000, SHORT), running("s0", 3_000, "Read")]));
    expect(inBubble(SHORT)).toBe(true);
    frame(liveBot([ask, note("n0", 2_000, SHORT), step("s0", 3_000, "Read")]), LONG);
    expect(inBubble(SHORT)).toBe(true);
    // A long burst arrives over several frames. Its bubble starts immediately.
    expect(inBubble("Ticket 1042")).toBe(true);
    await expect.poll(() => inBubble(LONG)).toBe(true);
    expect(inBubble(SHORT)).toBe(true);
    frame(liveBot([ask, note("n0", 2_000, SHORT), step("s0", 3_000, "Read"), note("n1", 4_000, LONG)]));
    expect(inBubble(SHORT)).toBe(true);
    expect(inBubble(LONG)).toBe(true);
  });

  it("the texts stay bubbles once the turn ends, the answer after them", () => {
    frame(endedBot([ask, note("n0", 2_000, SHORT), step("s0", 3_000, "Read"), note("n1", 4_000, "Checking 1040."),
      { ...note("n2", 5_000, "Yes."), turnTerminal: true }]));
    for (const text of [SHORT, "Checking 1040.", "Yes."]) expect(inBubble(text)).toBe(true);
  });
});

it("removes the sign-in card's whole transcript row when the account reconnects", () => {
  const signIn: Message = {
    id: "sign-in", role: "bot", kind: "access", at: 2_000,
    access: { reason: "sign_in", engine: "Claude", instanceId: "claude", botId: bot.id, botName: "Nimbus", ownerPrincipalId: "pr_ada", payerPrincipalId: "pr_ada" },
  };
  const messageRow = '[data-mid="sign-in"]';
  fixture.engines = [{
    instanceId: "claude", driver: "claudeAgent", displayName: "Claude", installed: true,
    subscription: { supported: true, signedIn: false }, myKey: false, orgKey: false, myTurns: "none",
  }];
  const messages = [ask, signIn];
  render({ ...bot, messages });
  expect(host.querySelector(`${messageRow} [data-access-sign-in]`)).not.toBeNull();

  fixture.engines = [{ ...fixture.engines[0]!, subscription: { supported: true, signedIn: true }, myTurns: "subscription" }];
  render({ ...bot, messages });
  expect(host.querySelector(messageRow)).toBeNull();
  expect(host.querySelector('[data-mid="ask"]')?.textContent).toContain(ask.text);
});

describe("memoized transcript rows", () => {
  const row = (id: string) => host.querySelector(`[data-mid="${id}"]`);
  const bubble = () => row(ask.id)?.querySelector("[data-chat-bubble]");
  const answer = note("answer", 2_000, "A short answer.");

  it("keeps an unrelated row out of React work and updates a changed message", () => {
    const store = createStoreSource<typeof initialState, Action>(initialState, fixture.dispatch);
    const draw = (shown: Bot) => flushSync(() => root.render(createElement(
      StoreSourceContext.Provider, { value: store }, createElement(ChatView, { bot: shown }),
    )));
    const renderBoundary = vi.spyOn(StepBoundary.prototype, "render");
    try {
      draw({ ...bot, messages: [ask, answer] });
      const question = bubble();
      expect(question).not.toBeNull();
      renderBoundary.mockClear();

      draw({ ...bot, busy: true, messages: [ask, { ...answer, text: "A corrected answer." }] });

      expect(row(answer.id)?.textContent).toContain("A corrected answer.");
      expect(bubble()).toBe(question);
      const renderedIds = renderBoundary.mock.contexts
        .filter((boundary): boundary is StepBoundary => boundary instanceof StepBoundary)
        .map((boundary) => boundary.props.stepId);
      expect(renderedIds).toContain(answer.id);
      expect(renderedIds).not.toContain(ask.id);
    } finally {
      renderBoundary.mockRestore();
    }
  });

  function toolList() {
    const config = { features: { showToolCalls: true } } as typeof initialState.config;
    const store = createStoreSource<typeof initialState, Action>({ ...initialState, config }, fixture.dispatch);
    return (messages: Message[]) => flushSync(() => root.render(createElement(
      StoreSourceContext.Provider, { value: store }, createElement(ChatView, { bot: { ...bot, messages } }),
    )));
  }

  it("keeps a legacy webhook post separate from the preceding tool card", () => {
    const draw = toolList();
    const call = { ...step("check", 3_000, "Read"), turnId: undefined };
    const reply = { ...note("reply", 5_000, "Done"), turnId: undefined };
    draw([ask, call, reply]);
    expect(row(reply.id)?.contains(runs()[0]!)).toBe(true);
    const post = { ...reply, id: "post", webhookPost: true };
    draw([ask, call, post]);
    expect(row(post.id)?.querySelector('[data-relay-via="webhook"]')).toBeTruthy();
    expect(runs()).toHaveLength(1);
    expect(row(post.id)?.contains(runs()[0]!)).toBe(false);
  });

  it("refreshes the card inside an unchanged reply when its timing or calls change", () => {
    const start = note("start", 1_000, "Checking.");
    const reply = note("reply", 5_000, "Done");
    const call = step("check", 3_000, "Read");
    const duration = () => runs()[0]?.querySelector("button [data-step-duration]")?.textContent;
    const draw = toolList();
    draw([ask, start, call, reply]);
    const boundary = vi.spyOn(StepBoundary.prototype, "render");
    try {
      draw([ask, start, call, reply]);
      expect(boundary).not.toHaveBeenCalled();
    } finally {
      boundary.mockRestore();
    }
    expect(duration()).toBe("4.0 s");
    const later = { ...start, at: 2_000 };
    draw([ask, later, call, reply]);
    expect(duration()).toBe("3.0 s");
    const failed = { ...call, tool: { name: "Read", ok: false, output: "Read failed." } };
    draw([ask, later, failed, reply]);
    expect(runs()[0]?.textContent).toContain("Read failed.");
    draw([ask, later, reply]);
    expect(runs()).toHaveLength(0);
  });

  it("refreshes the same step when only its card mode or clock origin changes", async () => {
    const activity = await import("@/lib/activity-runs");
    const show = toolList();
    const group = vi.spyOn(activity, "groupTranscript");
    const call = { ...step("check", 3_000, "Read"), tool: { name: "Read", ok: true, durationMs: 1_000 } };
    const run = { kind: "run" as const, id: "run:check", messages: [call], elapsedMs: 1_000 };
    // Hold the steps and elapsed time fixed to isolate each memoized field.
    const draw = (fields: { toolCard?: true; cardStartedAt?: number }) => {
      group.mockReturnValue([{ ...run, ...fields }]);
      show([call]);
    };
    try {
      draw({});
      expect(runs()[0]?.hasAttribute("data-tool-card")).toBe(false);
      draw({ toolCard: true });
      expect(runs()[0]?.hasAttribute("data-tool-card")).toBe(true);
      draw({ toolCard: true, cardStartedAt: 1_000 });
      expect(runs()[0]?.querySelector("button [data-step-duration]")?.textContent).toBe("3.0 s");
    } finally {
      group.mockRestore();
    }
  });

  it("updates the same activity row when its turn settles", () => {
    fixture.showToolCalls = true;
    const messages = [ask, step("s0", 3_000, "Read")];
    const task = bot.tasks![0]!;
    render({ ...bot, busy: true, tasks: [{ ...task, busy: true, activity: "working", turnStartedAt: 2_000 }], messages });
    expect(runs()[0]?.getAttribute("data-live")).toBe("true");

    render({ ...bot, messages });
    expect(runs()[0]?.getAttribute("data-live")).toBeNull();
    expect(runs()[0]?.querySelector("[data-step-label]")?.textContent).not.toBe("Working");
  });

  it("updates existing row labels when the language changes", async () => {
    setLocale("en");
    const messages = [{ ...ask, at: Date.now() }];
    try {
      render({ ...bot, messages });
      expect(host.textContent).toContain("Today");

      await loadLocale("fr");
      render({ ...bot, messages });
      expect(host.textContent).toContain("Aujourd");
      expect(host.textContent).not.toContain("Today");
    } finally {
      setLocale("en");
    }
  });

  it("keeps existing bubbles on the theme's tokens across a skin change", () => {
    const saved = readSkin();
    try {
      applySkin("pulsatrix");
      render({ ...bot, messages: [ask, answer] });
      const question = bubble();
      expect(question?.classList.contains("bg-bubble-user")).toBe(true);

      applySkin("pulsatrix-light");
      expect(document.documentElement.dataset.skin).toBe("pulsatrix-light");
      expect(bubble()).toBe(question);
      expect(question?.classList.contains("bg-bubble-user")).toBe(true);
    } finally {
      applySkin(saved);
    }
  });

  it("updates an existing user bubble when the person changes its color setting", () => {
    setColorUserBubbles(false);
    try {
      render({ ...bot, messages: [ask, answer] });
      expect(bubble()?.classList.contains("user-bubble-colored")).toBe(false);

      flushSync(() => { setColorUserBubbles(true); });
      expect(bubble()?.classList.contains("user-bubble-colored")).toBe(true);
    } finally {
      flushSync(() => { setColorUserBubbles(false); });
    }
  });
});

it("loads a video card of the conversation on Play, not when it is drawn", () => {
  const url = "https://media.example.test/clip.mp4";
  const card = { id: "card", role: "bot", kind: "video", at: 2_000, requested: true, video: { kind: "vod", format: "mp4", playbackUrl: url, title: "Clip" } } as Message;
  render({ ...bot, messages: [ask, card] });
  expect(host.querySelector(".vpc-card")).not.toBeNull();
  expect(host.querySelector("video")!.getAttribute("src")).toBeNull();
});
