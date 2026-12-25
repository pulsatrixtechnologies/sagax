// @vitest-environment happy-dom
// D-20261209-004: the live bubble gains the phases a bot declared for a piece
// of writing, and nothing else. An ordinary reply keeps today's bubble; the
// phases show only what is known (the bot's states, a duration seen from start
// to end, the words received), never a bar or a percentage; they go with the
// turn, leaving the plain answer.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clearWritingLive, resetWritingLive, setWritingLive } from "@/lib/writing-live";
import { BotEditorStore, StreamingPreview, type useStore } from "@/state/store";
import { initialState, type Bot, type Group } from "@/state/store/model";
import { LiveReply } from "./LiveReply";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const THREAD = "th_writing";
const TEXT = "Dear team, this is the first paragraph of the update.\n\nAnd a second one follows.";
let host: HTMLDivElement;
let root: Root;

function draw(streaming: Record<string, string> = { [THREAD]: TEXT }) {
  act(() => root.render(createElement(StreamingPreview, { streaming }, createElement(LiveReply, { threadId: THREAD, botId: "b1" }))));
}

beforeEach(() => {
  resetWritingLive();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetWritingLive();
});

describe("LiveReply with declared writing phases", () => {
  it("adds nothing to an ordinary reply", () => {
    draw();
    expect(host.querySelector("[data-live-reply]")).toBeTruthy();
    expect(host.querySelector("[data-live-writing]")).toBeNull();
    // and before its first word an ordinary reply draws nothing at all, as it always did
    draw({});
    expect(host.innerHTML).toBe("");
    draw({ [THREAD]: "   " });
    expect(host.innerHTML).toBe("");
  });

  it("draws the phases as soon as they are declared, before the first word", () => {
    draw({});
    act(() => setWritingLive(THREAD, [{ label: "Outline", state: "active" }, { label: "Draft", state: "waiting" }]));
    const card = host.querySelector("[data-live-reply] [data-chat-bubble] [data-live-writing]")!;
    expect(card).toBeTruthy();
    expect([...card.querySelectorAll("li")].map((li) => li.getAttribute("data-phase-state"))).toEqual(["active", "waiting"]);
    // no word yet: no count, no empty text under the phases, no rule setting them apart from nothing
    expect(card.querySelector("[data-writing-words]")).toBeNull();
    expect(host.querySelector("[data-chat-bubble]")!.children).toHaveLength(1);
    expect(card.className).not.toContain("border-b");
    // the first words arrive under the same phases, in the same bubble
    draw();
    expect(host.querySelectorAll("[data-live-reply]")).toHaveLength(1);
    expect(host.querySelector("[data-live-writing]")!.className).toContain("border-b");
    expect(host.querySelector("[data-chat-bubble]")!.textContent).toContain("first paragraph");
    // a turn that ends before any word takes the phases away with it
    draw({});
    act(() => clearWritingLive(THREAD));
    expect(host.innerHTML).toBe("");
  });

  it("shows the declared phases, the measured duration and the words received", () => {
    draw();
    act(() => setWritingLive(THREAD, [
      { label: "Outline", state: "done", durationMs: 12_000 },
      { label: "Draft", state: "active" },
      { label: "Polish", state: "waiting" },
    ]));
    const card = host.querySelector("[data-live-writing]")!;
    expect(card).toBeTruthy();
    expect([...card.querySelectorAll("li")].map((li) => li.getAttribute("data-phase-state"))).toEqual(["done", "active", "waiting"]);
    expect(card.querySelectorAll("li")[0]!.textContent).toContain("12 s");
    // the figures that are not measured are not drawn
    expect(card.querySelectorAll("li")[2]!.textContent).not.toMatch(/\d/);
    expect(card.querySelector("[role='progressbar'], progress")).toBeNull();
    expect(card.textContent).not.toContain("%");
    // 15 words in the text received so far
    expect(card.querySelector("[data-writing-words]")!.textContent).toBe("Words written: 15");
    // the words still sit under the phases, in the same bubble
    expect(host.querySelector("[data-chat-bubble]")!.textContent).toContain("first paragraph");
    expect(host.querySelectorAll("[data-live-reply]").length).toBe(1);
  });

  it("does not show a duration for a phase that was not seen from start to end", () => {
    draw();
    act(() => setWritingLive(THREAD, [{ label: "Draft", state: "done" }, { label: "Polish", state: "active" }]));
    expect(host.querySelectorAll("[data-live-writing] li")[0]!.textContent).not.toMatch(/\d/);
  });

  it("leaves the plain bubble when the turn ends", () => {
    draw();
    act(() => setWritingLive(THREAD, [{ label: "Draft", state: "active" }, { label: "Polish", state: "waiting" }]));
    expect(host.querySelector("[data-live-writing]")).toBeTruthy();
    act(() => clearWritingLive(THREAD));
    expect(host.querySelector("[data-live-writing]")).toBeNull();
    expect(host.querySelector("[data-chat-bubble]")!.textContent).toContain("first paragraph");
  });

  it("does not draw another conversation's phases", () => {
    draw();
    act(() => setWritingLive("th_other", [{ label: "Draft", state: "active" }, { label: "Polish", state: "waiting" }]));
    expect(host.querySelector("[data-live-writing]")).toBeNull();
  });

  it("clears an empty phase bubble when the thread stops being busy", () => {
    const phases = [{ label: "Draft", state: "active" as const }, { label: "Polish", state: "waiting" as const }];
    const mount = (busy: boolean) => {
      const bot = {
        id: "b1", threadId: THREAD, name: "Dev", color: "green", notifications: true, unread: false,
        busy, activity: busy ? "working" : "idle", hasMore: false, messages: [],
        modelSelection: { instanceId: "x", model: "m" },
        tasks: [{ threadId: THREAD, title: "Chat", createdAt: 1, busy, activity: busy ? "working" : "idle" }],
      } as unknown as Bot;
      const value = {
        state: { ...initialState, hydrated: true, bots: [bot], selectedId: "b1", activeView: "chat" },
        dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
      } as unknown as ReturnType<typeof useStore>;
      act(() => root.render(createElement(BotEditorStore, {
        value,
        children: createElement(StreamingPreview, { streaming: {} }, createElement(LiveReply, { threadId: THREAD, botId: "b1" })),
      })));
    };
    mount(true);
    act(() => setWritingLive(THREAD, phases));
    expect(host.querySelector("[data-live-writing]")).toBeTruthy();
    expect(host.querySelector("[data-writing-words]")).toBeNull();
    // the turn's end never arrived: the thread going idle takes the bubble and its clock away
    mount(false);
    expect(host.querySelector("[data-live-reply]")).toBeNull();
    mount(true);
    expect(host.querySelector("[data-live-reply]")).toBeNull();
    // a room's thread does the same, and another conversation's phases stay
    act(() => setWritingLive("th_other", phases));
    const room = (working: boolean) => {
      const value = {
        state: {
          ...initialState, hydrated: true, bots: [], activeView: "group", selectedId: "g1",
          groups: [{
            id: "g1", threadId: THREAD, working, busyBotId: working ? "b1" : undefined,
            tasks: [{ threadId: THREAD, title: "Chat", working, busyBotId: working ? "b1" : undefined }],
          } as unknown as Group],
        },
        dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
      } as unknown as ReturnType<typeof useStore>;
      act(() => root.render(createElement(BotEditorStore, {
        value,
        children: createElement(StreamingPreview, { streaming: {} }, createElement(LiveReply, { threadId: THREAD, botId: "b1" })),
      })));
    };
    act(() => setWritingLive(THREAD, phases));
    room(true);
    expect(host.querySelector("[data-live-writing]")).toBeTruthy();
    room(false);
    expect(host.querySelector("[data-live-reply]")).toBeNull();
    const other = {
      state: {
        ...initialState, hydrated: true, bots: [], activeView: "group", selectedId: "g1",
        groups: [{ id: "g1", threadId: "th_other", working: true, busyBotId: "b1", tasks: [{ threadId: "th_other", title: "Other", working: true, busyBotId: "b1" }] } as unknown as Group],
      },
      dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
    } as unknown as ReturnType<typeof useStore>;
    act(() => root.render(createElement(BotEditorStore, {
      value: other,
      children: createElement(StreamingPreview, { streaming: {} }, createElement(LiveReply, { threadId: "th_other", botId: "b1" })),
    })));
    expect(host.querySelector("[data-live-writing]")).toBeTruthy();
  });
});
