// @vitest-environment happy-dom
// A structured question on a task head was drawn as a flat option card, so
// an empty options list showed only "Something else" and hid the questions.
// And every approval group drew its own fold, so the stepper's second head
// opened the first group's copies. The question list uses QuestionCard on
// the visible row and on each folded row. Only the approval the stepper
// shows keeps a fold.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { WaitingItem } from "@/lib/use-waiting-cards";
import { BotEditorStore, type Bot, type Message, type useStore } from "@/state/store";
import { WaitingOnYou } from "./WaitingOnYou";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const dispatch = vi.fn();
const store = { state: {}, dispatch } as unknown as ReturnType<typeof useStore>;
const bot = { id: "scout", name: "Scout" };

let host: HTMLDivElement;
let root: Root;

function mount(items: WaitingItem[]) {
  act(() => {
    root.render(createElement(BotEditorStore, {
      value: store,
      children: createElement(WaitingOnYou, { items, threadId: "th-1", botFor: () => bot as unknown as Bot, onCancel: () => {} }),
    }));
  });
}

const choice = (label: string) => [...host.querySelectorAll<HTMLElement>("[data-ask-choice]")].filter((row) => row.textContent?.includes(label));
const tabs = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].filter((tab) => tab.textContent?.trim() === label);
const toggles = () => [...host.querySelectorAll<HTMLButtonElement>("[data-waiting-group-toggle]")];

function question(id: string, at: number): WaitingItem {
  return {
    kind: "question",
    botId: "scout",
    threadId: "th-1",
    message: {
      id, role: "bot", kind: "options", at, text: "",
      from: { botId: "scout", name: "Scout", color: "green" },
      card: {
        title: "", subtitle: "", options: [], requestId: `req-${id}`, requestType: "question",
        questionRequest: {
          version: 1,
          questions: [
            { question: "Which site?", header: "Site", options: [{ label: "North" }, { label: "South" }] },
            { question: "Which day?", header: "Day", options: [{ label: "Monday" }, { label: "Friday" }] },
          ],
        },
      },
    } as unknown as Message,
  };
}

function approval(id: string, at: number, subtitle: string): Extract<WaitingItem, { kind: "approval" }> {
  const message = {
    id, role: "bot", kind: "options", at, text: "",
    card: { title: "", subtitle, options: ["Allow", "Deny"], requestId: `req-${id}`, tool: "Read", toolInput: "{}" },
  } as unknown as Message;
  return {
    kind: "approval",
    botId: "scout",
    threadId: "th-1",
    pending: { requestId: `req-${id}`, tool: "Read", detail: subtitle, message } as Extract<WaitingItem, { kind: "approval" }>["pending"],
  };
}

beforeEach(() => {
  setLocale("en");
  dispatch.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("WaitingOnYou groups", () => {
  it("never hides another thread's question behind a reused id", () => {
    mount([question("new", 2), question("old", 1), { ...question("old", 3), threadId: "other" }]);
    expect(choice("North")).toHaveLength(2);
    act(() => toggles()[0]!.click());
    expect(choice("North")).toHaveLength(3);
  });

  it("draws a structured question's choices on the visible row and on the folded row", () => {
    // Reason: a question list was drawn with the flat options, which were
    // empty, so both rows offered only "Something else" and lost the site
    // and the day. Each row uses the question card.
    mount([question("q-new", 2), question("q-old", 1)]);
    expect(choice("North")).toHaveLength(1);
    expect(choice("South")).toHaveLength(1);
    expect(tabs("Day")).toHaveLength(1);
    expect(toggles()).toHaveLength(1);
    expect(toggles()[0]?.textContent).toContain("1 similar question");
    act(() => toggles()[0]!.click());
    expect(choice("North")).toHaveLength(2);
    expect(choice("South")).toHaveLength(2);
    expect(tabs("Site")).toHaveLength(2);
    expect(tabs("Day")).toHaveLength(2);
    act(() => { for (const tab of tabs("Day")) tab.click(); });
    expect(choice("Monday")).toHaveLength(2);
    expect(choice("Friday")).toHaveLength(2);
  });

  it("folds only the approval the stepper is showing", () => {
    // Reason: one box steps through every visible approval, then a fold was
    // drawn for every group. The second head's control opened the first
    // group's copies. The fold follows the head on screen.
    mount([
      approval("a-new", 4, "Read Alpha report"),
      approval("a-old", 3, "Read Alpha report"),
      approval("b-new", 2, "Read Beta report"),
      approval("b-old", 1, "Read Beta report"),
    ]);
    expect(toggles()).toHaveLength(1);
    expect(host.textContent).toContain("Read Alpha report");
    expect(host.textContent).not.toContain("Read Beta report");
    act(() => toggles()[0]!.click());
    const folded = host.querySelector("[data-waiting-folded]");
    expect(folded?.textContent).toContain("Read Alpha report");
    expect(folded?.textContent).not.toContain("Read Beta report");
    const next = host.querySelector<HTMLButtonElement>('[data-approval-stepper] button[aria-label="Next request"]');
    expect(next).not.toBeNull();
    act(() => next!.click());
    expect(host.textContent).toContain("Read Beta report");
    expect(host.textContent).not.toContain("Read Alpha report");
    expect(toggles()).toHaveLength(1);
    act(() => toggles()[0]!.click());
    const opened = host.querySelector("[data-waiting-folded]");
    expect(opened?.textContent).toContain("Read Beta report");
    expect(opened?.textContent).not.toContain("Read Alpha report");
  });
});

it("keeps the new sender actionable across clock rollback and a late task list", () => {
  const email = (revision: number) => {
    const item = approval("mail", 1, "Send report");
    const id = `sender-${revision}`;
    const message = item.pending.message;
    return { ...item, pending: { ...item.pending, requestId: id, message: {
      ...message, card: { ...message.card, requestId: id, emailSendRequest: {
        id, at: 10 - revision, senderRevision: revision, draftKey: "draft",
        draft: { to: ["ada@example.org"], cc: [], bcc: [], subject: "Notes", body: "Hello" },
        connector: { kind: "bot", id: "mail", label: "mail" }, by: "me", status: "pending",
      } },
    } as Message } };
  };
  const deny = () => host.querySelector("[data-decision=deny]");
  mount([email(0)]);
  mount([email(1)]);
  expect(deny()).not.toBeNull();
  mount([email(0)]);
  expect(deny()).toBeNull();
  mount([email(1)]);
  expect(deny()).not.toBeNull();
});
