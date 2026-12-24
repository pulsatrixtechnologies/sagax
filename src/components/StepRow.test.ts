// @vitest-environment happy-dom
// The step rows of the thread: one look for a tool call, a folded run of
// them, the turn digest and the narration fold. Clicks are real here (the
// row has to open and close), so this mounts instead of rendering markup.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";
import { LiveToolsContext } from "@/hooks/use-live-tool-ids";
import { ActivityRun } from "./ActivityRun";
import { DigestChip } from "./DigestChip";
import { StepRow } from "./StepRow";
import { ToolActivity } from "./ToolActivity";

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  flushSync(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(element: React.ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root!.render(element));
  return host;
}

function click(element: Element | null | undefined) {
  if (!element) throw new Error("nothing to click");
  flushSync(() => (element as HTMLElement).click());
}

const step = (id: string, name: string, durationMs?: number, input?: string): Message => ({
  id, role: "bot", kind: "activity", at: 1, tool: { name, ok: true, durationMs, input },
});

describe("a tool step row", () => {
  it("opens under the row and closes again", () => {
    const node = mount(createElement(ToolActivity, { tool: { name: "WebSearch", ok: true, input: JSON.stringify({ query: "sagax" }), output: "3 results", durationMs: 1_500 } }));
    const row = node.querySelector("button")!;
    expect(row.textContent).toContain("Searched the web");
    expect(row.textContent).toContain("2 s");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(node.querySelector("[data-step-detail]")).toBeNull();
    click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const detail = node.querySelector("[data-step-detail]")!;
    // 997beba53: readable tool names in details; technical ids stay in JSON.
    expect(detail.querySelector('[data-testid="tool-step-name"]')?.textContent).toBe("Search the web");
    expect(detail.textContent).not.toContain("WebSearch");
    expect(detail.textContent).toContain("sagax");
    expect(detail.textContent).toContain("3 results");
    // the JSON stays folded until asked for
    expect(node.querySelector('[data-testid="tool-step-json"]')).toBeNull();
    click(node.querySelector('[data-testid="tool-step-json-toggle"]'));
    expect(node.querySelector('[data-testid="tool-step-json"]')?.textContent).toContain("\"tool\": \"WebSearch\"");
    click(row);
    expect(node.querySelector("[data-step-detail]")).toBeNull();
  });

  it("shows a short runCommand target without UUID or server path; full command in tooltip and detail", () => {
    const bot = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
    const full = `ls /data/.sagax/bots/${bot}/sagax-plugins`;
    const node = mount(createElement(ToolActivity, { tool: { name: "Bash", ok: true, input: JSON.stringify({ command: full }), durationMs: 400 } }));
    const target = node.querySelector("[data-step-target]")!;
    expect(target.textContent).toBe("ls sagax-plugins");
    expect(target.textContent).not.toContain(bot);
    expect(target.textContent).not.toContain("/data/");
    expect(target.getAttribute("title")).toBe(full);
    click(node.querySelector("button"));
    expect(node.querySelector("[data-step-detail]")?.textContent).toContain(full);
  });
});

describe("a group of steps", () => {
  const steps = [step("a", "Read", 1_000), step("b", "Bash", 2_000), step("c", "mcp__x__acme_desk__find_tickets", 3_000)];
  const renderStep = (message: Message) => createElement(ToolActivity, { tool: message.tool! });
  const renderMessage = (message: Message) => createElement("p", null, message.text);

  it("reads as one line with the time only, then lists each step as its own row", () => {
    const node = mount(createElement(ActivityRun, { messages: steps, elapsedMs: 6_000, renderStep }));
    const row = node.querySelector("button")!;
    // folded: the duration alone, like "Thought 2s"; the count is spoken only
    expect(row.textContent).toBe("Worked 6 s");
    expect(row.getAttribute("aria-label")).toBe("Worked 6 s, 3 tools, press to see the detail");
    expect(row.querySelector("svg")?.getAttribute("data-quiet")).toBe("true");
    expect(node.querySelectorAll("[data-step-row]")).toHaveLength(1);
    click(row);
    const rows = node.querySelectorAll("[data-step-detail] [data-step-row]");
    expect(rows).toHaveLength(3);
    expect([...rows].map((entry) => entry.querySelector("[data-step-label]")?.textContent)).toEqual([
      "Read a file",
      "Ran a command",
      "Viewed tickets in Acme Desk",
    ]);
  });

  it("opens by itself for a search hit inside it", () => {
    const node = mount(createElement(ActivityRun, { messages: steps, focusedId: "b", renderStep }));
    expect(node.querySelectorAll("[data-step-detail] [data-step-row]")).toHaveLength(3);
  });

  it("keeps failures out of the folded line, shows them once open, and merges the same step repeated", () => {
    const tickets = JSON.stringify({ server: "pulsatrix-psa", tool: "acme_desk__query", args: { resource: "service.tickets" } });
    const failed = (id: string): Message => ({ id, role: "bot", kind: "activity", at: 1, tool: { name: "mcp", ok: false, input: tickets } });
    const done = (id: string): Message => ({ id, role: "bot", kind: "activity", at: 1, tool: { name: "mcp", ok: true, input: tickets } });
    const node = mount(createElement(ActivityRun, { messages: [done("1"), failed("2"), failed("3"), failed("4"), done("5")], renderStep }));
    const row = node.querySelector("button")!;
    expect(row.textContent).toBe("Worked");
    expect(row.textContent).not.toContain("failed");
    expect(row.getAttribute("aria-label")).toBe("Worked, 5 tools, 3 failed, press to see the detail");
    // no red on the folded line
    expect(row.querySelector(".text-danger, [class*='text-danger']")).toBeNull();
    click(row);
    expect(row.querySelector("svg")?.getAttribute("data-quiet")).toBeNull();
    const labels = [...node.querySelectorAll("[data-step-detail] > div > [data-step-row] > button [data-step-label], [data-step-detail] > div > .contents > [data-step-row] > button [data-step-label]")]
      .map((label) => label.textContent);
    expect(labels).toEqual([
      "Viewed tickets in Acme Desk",
      "Could not use Acme Desk ×3",
      "Viewed tickets in Acme Desk",
    ]);
    // the merged row opens to each call, each with its own detail
    click(node.querySelector('[data-testid="activity-run-repeat"] button'));
    expect(node.querySelectorAll('[data-testid="activity-run-repeat"] [data-testid="tool-activity"]')).toHaveLength(3);
  });

  it("#3581: says Working while the bot works, in place, without piling rows or naming the step", () => {
    const live: Message = { id: "z", role: "bot", kind: "activity", at: 2, tool: { name: "WebSearch", input: JSON.stringify({ query: "sagax" }) } };
    const node = mount(createElement(ActivityRun, { messages: [...steps, live], renderStep }));
    expect(node.querySelectorAll("[data-step-row]")).toHaveLength(1);
    const label = node.querySelector("[data-step-label]")!;
    expect(label.textContent).toBe("Working");
    expect(label.className).toContain("thinking-shimmer");
    expect(node.querySelector("[data-step-target]")).toBeNull();
    expect(node.querySelector("button")?.textContent).not.toContain("tools");
    expect(node.querySelector("button")?.getAttribute("aria-label")).not.toContain("Searching");
    expect(node.querySelector('[data-testid="activity-run"]')?.getAttribute("data-live")).toBe("true");
  });

  it("#3581: says Working for a running turn that is only writing notes", () => {
    const note: Message = { id: "w", role: "bot", kind: "text", at: 1, text: "Reading your inbox.", turnId: "t" };
    const node = mount(createElement(ActivityRun, { messages: [note], live: true, renderStep, renderMessage }));
    expect(node.querySelector("[data-step-label]")?.textContent).toBe("Working");
    expect(node.querySelector('[data-testid="activity-run"]')?.getAttribute("data-live")).toBe("true");
    expect(node.textContent).not.toContain("Reading your inbox.");
  });

  it("reads a short turn's narration and tools as one line: Worked 15 s", () => {
    const narration: Message = { id: "n0", role: "bot", kind: "text", at: 1, text: "Let me check.", turnId: "t" };
    const node = mount(createElement(ActivityRun, { messages: [narration, steps[0]!, steps[1]!], elapsedMs: 15_000, renderStep, renderMessage }));
    expect(node.querySelectorAll("[data-step-row]")).toHaveLength(1);
    expect(node.querySelector("button")?.textContent).toBe("Worked 15 s");
    click(node.querySelector("button"));
    expect(node.textContent).toContain("Let me check.");
    expect(node.querySelectorAll("[data-step-detail] [data-step-row]")).toHaveLength(2);
  });

  it("folds a turn's narration among its steps", () => {
    const narration: Message = { id: "n", role: "bot", kind: "text", at: 1, text: "first narration", turnId: "t" };
    const node = mount(createElement(ActivityRun, { messages: [narration], elapsedMs: 12_000, renderStep, renderMessage }));
    expect(node.textContent).toContain("Worked 12 s");
    expect(node.textContent).not.toContain("first narration");
    click(node.querySelector("button"));
    expect(node.textContent).toContain("first narration");
  });

  it("#3581: a search hit on a note opens the turn's row", () => {
    const notes = [
      { id: "h-1", role: "bot", kind: "text", at: 1, text: "first note", turnId: "t" },
      steps[0]!,
      { id: "h-2", role: "bot", kind: "text", at: 2, text: "the note searched for", turnId: "t" },
    ] as Message[];
    const node = mount(createElement(ActivityRun, { messages: notes, elapsedMs: 9_000, focusedId: "h-2", renderStep, renderMessage }));
    expect(node.querySelector("[data-step-detail]")?.textContent).toContain("the note searched for");
  });

  it("keeps the Worked line when tool calls show", () => {
    const narration: Message = { id: "n2", role: "bot", kind: "text", at: 1, text: "plain narration", turnId: "t" };
    const node = mount(createElement(ActivityRun, { messages: [narration], elapsedMs: 401_000, renderStep, renderMessage }));
    expect(node.textContent).toContain("Worked 6 m 41 s");
  });
});

describe("latest-turn tool cards", () => {
  it("counts from the transcript timestamp and stops at the provider's final duration", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const pending = { ...step("clock", "Read"), at: 7_000, tool: { name: "Read" } };
    const frame = (live: boolean) => createElement(ToolActivity, {
      tool: live ? pending.tool : { ...pending.tool, ok: true, durationMs: 2_240 },
      cardAt: pending.at,
      live,
    });
    const node = mount(frame(true));
    const duration = () => node.querySelector("[data-step-duration]")?.textContent;
    expect(duration()).toBe("3.0 s");
    const trigger = node.querySelector("button");
    expect(trigger?.getAttribute("aria-label")).toContain("Running");
    const timer = node.querySelector('[role="timer"]');
    expect(timer?.id).toBe(trigger?.getAttribute("aria-describedby"));
    flushSync(() => vi.advanceTimersByTime(500));
    expect(duration()).toBe("3.5 s");
    flushSync(() => root!.render(frame(false)));
    expect(duration()).toBe("2.2 s");
    expect(node.querySelector("button")?.getAttribute("aria-label")).toContain("Completed");
    flushSync(() => vi.advanceTimersByTime(1_000));
    expect(duration()).toBe("2.2 s");
  });

  it("copies only the stored arguments or result through the existing clipboard path", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
    try {
      const node = mount(createElement(ToolActivity, {
        tool: { name: "Read", ok: true, input: '{"file_path":"notes.txt","value":"[REDACTED]"}', output: '{"count":2}' },
        cardAt: 1_000,
      }));
      click(node.querySelector("button"));
      click(node.querySelector('button[aria-label="Copy · Arguments"]'));
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(JSON.stringify({ file_path: "notes.txt", value: "[REDACTED]" }, null, 2)));
      click(node.querySelector('button[aria-label="Copy · Result"]'));
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(JSON.stringify({ count: 2 }, null, 2)));
    } finally {
      vi.restoreAllMocks();
    }
  });

  // AGENTS.md, Words and language: an id nobody can read is never on screen;
  // it stays in a Copy action.
  it("shows an unreadable id as an ellipsis in Arguments and copies the stored value", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
    try {
      const id = "5752d21c-e77c-4a83-84f0-66048216a5df";
      const input = { bot: id, nested: { ids: [id] }, note: "kept" };
      const node = mount(createElement(ToolActivity, { tool: { name: "Read", ok: true, input: JSON.stringify(input), output: "done" }, cardAt: 1_000 }));
      click(node.querySelector("button"));
      const shown = node.querySelector('[role="group"][aria-label="Arguments"] pre')!.textContent!;
      expect(shown).not.toContain(id);
      expect(shown).toContain('"bot": "…"');
      expect(shown).toContain("kept");
      click(node.querySelector('button[aria-label="Copy · Arguments"]'));
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(JSON.stringify(input, null, 2)));
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("counts parallel calls once in the header and keeps both individual timers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(6_000);
    const frame = (live: boolean) => createElement(ActivityRun, {
      toolCard: true, live,
      messages: ["one", "two"].map((id) => ({
        ...step(id, "Read"), at: 1_000, tool: live ? { name: "Read" } : { name: "Read", ok: true, durationMs: 5_000 },
      })),
      renderStep: (row) => createElement(ToolActivity, { tool: row.tool!, cardAt: row.at, live }),
    });
    const node = mount(frame(true));
    const group = node.querySelector("button")!;
    expect(group.querySelector('[role="timer"]')?.textContent).toBe("5.0 s");
    flushSync(() => root!.render(frame(false)));
    expect(group.querySelector("[data-step-duration]")?.textContent).toBe("5.0 s");
    click(group);
    const times = node.querySelectorAll('[data-testid="tool-activity"] [data-step-duration]');
    expect([...times].map((time) => time.textContent)).toEqual(["5.0 s", "5.0 s"]);
  });

  it("folds a completed group and reopens each repeated call without merging", () => {
    const messages = [step("one", "Read", 1_000), step("two", "Read", 2_000)];
    const node = mount(createElement(ActivityRun, {
      messages,
      toolCard: true,
      renderStep: (message) => createElement(ToolActivity, { tool: message.tool!, cardAt: message.at }),
    }));
    const group = node.querySelector("button")!;
    expect(group.textContent).toContain("2 tools used");
    expect(group.getAttribute("aria-expanded")).toBe("false");
    click(group);
    expect(node.querySelectorAll('[data-testid="tool-activity"]')).toHaveLength(2);
    expect(node.querySelector('[data-testid="activity-run-repeat"]')).toBeNull();
  });

  it("folds after the live call succeeds and restores focus to the group", () => {
    const message = { ...step("only", "Read", 1_000), at: Date.now() };
    const frame = (live: boolean) => createElement(LiveToolsContext.Provider, { value: new Set(live ? ["only"] : []) },
      createElement(ActivityRun, {
        messages: [live ? { ...message, tool: { name: "Read" } } : message],
        toolCard: true,
        live,
        renderStep: (row) => createElement(ToolActivity, { tool: row.tool!, cardAt: row.at, live }),
      }),
    );
    const node = mount(frame(true));
    const group = node.querySelector("button")!;
    const call = node.querySelector<HTMLButtonElement>('[data-testid="tool-activity"] button')!;
    call.focus();
    expect(group.getAttribute("aria-expanded")).toBe("true");
    flushSync(() => root!.render(frame(false)));
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(group);
    expect(node.querySelector("[inert]")).not.toBeNull();
  });
});

describe("the turn digest", () => {
  it("says what the turn did in words, with the detail one click away", () => {
    const message: Message = {
      id: "d", role: "bot", kind: "digest", at: 1, text: "Observed work",
      digest: {
        turnId: "t", botId: "b", threadId: "th", at: 1, durationMs: 12_000,
        tools: [{ name: "Bash", count: 1, failed: 0 }], toolCalls: 1,
        memory: [], reply: "", hookCoverage: "preview",
      },
    };
    const node = mount(createElement(DigestChip, { message }));
    const row = node.querySelector("button")!;
    expect(row.textContent).toContain("Used 1 tool");
    expect(row.textContent).not.toContain("Did 1 tool calls");
    click(row);
    expect(node.querySelector('[data-testid="digest-detail"]')?.textContent).toContain("Ran a command");
  });
});

describe("a narrow row", () => {
  it("keeps the label whole and moves the target with its duration as one piece", () => {
    const node = mount(createElement(StepRow, { label: "Searched the web", target: "AcmeGuard agent 24.2 release notes", duration: "3 s" }));
    const details = node.querySelector("[data-step-details]")!;
    expect(details).not.toBeNull();
    expect(details.querySelector("[data-step-target]")?.textContent).toContain("AcmeGuard");
    expect(details.querySelector("[data-step-duration]")?.textContent).toBe("3 s");
    expect(details.contains(node.querySelector("[data-step-label]")!)).toBe(false);
  });
});
