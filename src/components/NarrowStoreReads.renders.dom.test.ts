// @vitest-environment happy-dom
// Panels and settings rows that read a slice of the store are not drawn again by a frame about something else.
// They used to take the whole state (`useStore()`), so every dispatch rendered them: an unread mark, another bot's
// message, a sidebar row. Counted on the real reducer, by the calls each component's own render makes to `t` (a
// Profiler does not report a render that changed nothing on screen).
import { act, createElement, useReducer, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DataSheet } from "../../shared/data-surface";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const measured = vi.hoisted(() => ({
  counts: {} as Record<string, number>,
  record() {
    const caller = new Error().stack?.match(/at (?:Module\.|Object\.)?(BotDataPanel|ConversationTurnLimit|OpenAiCompatServers|ClaudeConfigRow)\s*\(/)?.[1];
    if (caller) this.counts[caller] = (this.counts[caller] ?? 0) + 1;
  },
}));
vi.mock("@/lib/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/i18n")>();
  return { ...actual, t: ((...args: Parameters<typeof actual.t>) => { measured.record(); return actual.t(...args); }) as typeof actual.t };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async () => ({})),
}));
vi.mock("./ChatMarkdown", () => ({ ChatMarkdown: ({ text }: { text: string }) => createElement("div", null, text) }));

const { BotEditorStore, initialState } = await import("@/state/store");
const { reducer } = await import("@/state/store/reducer");
const { useDataCard } = await import("./data/InlineDataChart");
const { DataPanel } = await import("./data/DataPanel");
const { ConversationTurnLimit } = await import("./ConversationTurnLimit");
const { OpenAiCompatServers } = await import("./settings/OpenAiCompatServers");
const { ClaudeCodeRows } = await import("./ClaudeCodeSwitches");
type AppState = import("@/state/store").AppState;
type Action = import("@/state/store/model").Action;
type Bot = import("@/state/store").Bot;
type Group = import("@/state/store").Group;

const now = "2026-11-02T09:00:00.000Z";
const bot = { id: "heron", threadId: "heron-thread", name: "Heron", title: "", description: "", color: "blue", notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "fixture", model: "fixture" } } as unknown as Bot;
const sheet: DataSheet = {
  version: 1, botId: bot.id, updatedAt: now, sources: [],
  cards: [{ id: "tally", kind: "table", title: "Tally", status: "ready", by: "bot", createdAt: now, updatedAt: now, sql: "select 1", result: "q_tally", columns: [{ name: "n", type: "BIGINT" }], rowCount: 1 }],
};
const room: Group = { id: "room", threadId: "room-thread", name: "Planning", memberIds: [], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 1, messages: [], tasks: [{ threadId: "room-thread", title: "Planning", createdAt: 1 }] } as unknown as Group;
const start = { ...initialState, bots: [bot], groups: [room], connected: true, dataSheets: { [bot.id]: sheet } } as AppState;

let send: (action: Action) => void = () => {};
// Keep command identities stable so only state selections can trigger these renders.
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
function Host({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, start);
  send = dispatch;
  return createElement(BotEditorStore, { value: { state, dispatch, ...commands }, children });
}

const renders = measured.counts;
function CardProbe() {
  const card = useDataCard(bot.id, "tally");
  renders.CardProbe = (renders.CardProbe ?? 0) + 1;
  return createElement("span", { "data-card": card?.id ?? "" });
}

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  for (const id of Object.keys(renders)) delete renders[id];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("store slices", () => {
  it("draws no data panel, inline result or settings row again for a frame about something else", async () => {
    await act(async () => {
      root.render(createElement(Host, null,
        createElement(CardProbe),
        createElement(DataPanel, { bot }),
        createElement(ConversationTurnLimit, { group: room }),
        createElement(ClaudeCodeRows),
      ));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector("[data-card]")?.getAttribute("data-card")).toBe("tally");
    const mounted = { ...renders };
    expect(Object.keys(mounted).sort()).toEqual(["BotDataPanel", "CardProbe", "ClaudeConfigRow", "ConversationTurnLimit"]);

    for (let step = 1; step <= 4; step += 1) act(() => send({ type: "sidebarHidden", keys: new Set([`row-${step}`]) }));
    expect(renders).toEqual(mounted);

    // Another bot replaces the sheet map without changing the visible sheet.
    act(() => send({ type: "dataSheet", sheet: { ...sheet, botId: "wren" } }));
    expect.soft(renders.CardProbe).toBe(mounted.CardProbe);
    expect.soft(renders.BotDataPanel).toBe(mounted.BotDataPanel);

    // Its own slice still draws it: a new result on the bot's sheet reaches the inline result and the panel.
    act(() => send({ type: "dataSheet", sheet: { ...sheet, cards: [{ ...sheet.cards[0]!, title: "Tally, again" }] } }));
    expect(renders.CardProbe).toBeGreaterThan(mounted.CardProbe!);
    expect(renders.BotDataPanel).toBeGreaterThan(mounted.BotDataPanel!);
    expect(renders.ConversationTurnLimit).toBe(mounted.ConversationTurnLimit);
    expect(renders.ClaudeConfigRow).toBe(mounted.ClaudeConfigRow);
  });

  it("only redraws the turn limit and server list when their own settings change", () => {
    act(() => root.render(createElement(Host, null,
      createElement(ConversationTurnLimit, { group: room }),
      createElement(OpenAiCompatServers),
    )));
    const config = { rooms: { turnTimeoutMinutes: 30 }, openaiCompatServers: [] } as unknown as NonNullable<AppState["config"]>;
    act(() => send({ type: "configStatus", config }));
    const mounted = { ...renders };
    expect(mounted.ConversationTurnLimit).toBeGreaterThan(0);
    expect(mounted.OpenAiCompatServers).toBeGreaterThan(0);

    act(() => send({ type: "configStatus", config: { ...config, rooms: { ...config.rooms } } }));
    expect.soft(renders.ConversationTurnLimit).toBe(mounted.ConversationTurnLimit);
    expect.soft(renders.OpenAiCompatServers).toBe(mounted.OpenAiCompatServers);

    act(() => send({ type: "configStatus", config: { ...config,
      rooms: { ...config.rooms, turnTimeoutMinutes: 60 }, openaiCompatServers: [],
    } }));
    expect(renders.ConversationTurnLimit).toBeGreaterThan(mounted.ConversationTurnLimit!);
    expect(renders.OpenAiCompatServers).toBeGreaterThan(mounted.OpenAiCompatServers!);
  });

  it("keeps the whole-state hook out of the files that were narrowed", () => {
    const narrowed = ["BrowserProfilesManager.tsx", "ClaudeCodeSwitches.tsx", "CommandAllowlistDialog.tsx", "ConversationTurnLimit.tsx", "RoutineCalendarPage.tsx",
      "bot-settings/ModelSection.tsx", "settings/ProviderPage.tsx", "settings/ProvidersSettings.tsx",
      "UsageSection.tsx", "settings/OpenAiCompatServers.tsx", "data/DataPanel.tsx", "data/InlineDataChart.tsx"];
    for (const file of narrowed) {
      const source = readFileSync(join(process.cwd(), "src/components", file), "utf8");
      expect(/\buseStore\(\)/.test(source), file).toBe(false);
    }
  });
});
