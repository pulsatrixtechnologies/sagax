// @vitest-environment happy-dom
// The real picker over a model that is turned off (issue 9722): a live store
// stand-in, so what the picker writes is what it draws next.
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot, InstanceInfo, ModelSelection } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  actions: [] as Array<Record<string, unknown>>,
  apply: (_action: Record<string, unknown>) => {},
  saved: [] as Array<[string, unknown]>,
}));
vi.mock("@/state/store-selector", async (original) => {
  const dispatch = (action: Record<string, unknown>) => { fixture.actions.push(action); fixture.apply(action); };
  const commands = { refreshInstances: () => Promise.resolve(), refreshModels: () => Promise.resolve() };
  return {
    ...(await original<typeof import("@/state/store-selector")>()),
    useStoreDispatch: () => dispatch,
    useStoreCommands: () => commands,
    useStoreGetter: () => () => fixture.state,
    useStoreSelector: (select: (state: unknown) => unknown) => select(fixture.state),
  };
});
vi.mock("@/state/store", async (original) => ({
  ...(await original<typeof import("@/state/store")>()),
  api: () => Promise.resolve({}),
  useStore: () => ({ state: fixture.state, dispatch: () => {}, refreshInstances: () => Promise.resolve(), refreshModels: () => Promise.resolve() }),
}));
vi.mock("@/lib/viewer-bot-overrides", async (original) => ({
  ...(await original<typeof import("@/lib/viewer-bot-overrides")>()),
  saveViewerBotOverride: (id: string, patch: unknown) => { fixture.saved.push([id, patch]); return Promise.resolve(true); },
}));
vi.mock("@/lib/perspicax-org", async (original) => ({
  ...(await original<typeof import("@/lib/perspicax-org")>()),
  usePerspicaxOrg: () => null,
  useMyEngines: () => null,
}));
vi.mock("@/lib/auto-model-preview", () => ({ useAutoModelStatus: () => null }));
vi.mock("./MenuMotion", () => ({ useMenuMotion: (open: boolean) => ({ shown: open, closing: false, className: "", exitProps: {} }) }));

const { ModelPicker } = await import("./ModelPicker");

const engine = (instanceId: string, driverKind: string, models: Array<[string, string]>): InstanceInfo => ({
  instanceId, driverKind, displayName: instanceId, access: "subscription", enabled: true,
  snapshot: { state: "available", version: "1.0.0", authenticated: true },
  models: { default: models[0]![0], options: models.map(([id, label]) => ({ id, label })) },
  capabilities: { withholdsHostTools: true },
} as unknown as InstanceInfo);
const claude = engine("claude", "claudeAgent", [["claude-sonnet-5", "Claude Sonnet 5"], ["claude-fable-5-2", "Claude Fable 5.2"]]);
const codex = engine("codex", "codex", [["gpt-5.6", "GPT-5.6"]]);
const local = engine("local", "openaiCompat", [["words-model", "Words"], ["sight-model", "Sight"]]);
const sonnet: ModelSelection = { instanceId: "claude", model: "claude-sonnet-5" };
const everything = ["claude/claude-sonnet-5", "claude/claude-fable-5-2", "codex/gpt-5.6"];

function makeBot(selection: ModelSelection, task?: { modelSelection: ModelSelection; followsBotModel: boolean }): Bot {
  return {
    id: "atlas", threadId: "thread-atlas", name: "Atlas", title: "", description: "", notifications: true,
    color: "green", unread: false, modelSelection: selection, messages: [],
    tasks: [{ threadId: "thread-atlas", title: "Chat", createdAt: 0, modelSelection: selection, followsBotModel: true, ...task }],
  } as unknown as Bot;
}

let host: HTMLDivElement;
let root: Root;
/** The bot the picker is handed: the thread's model, as the composer does. */
function threadBot(bot: Bot): Bot {
  return { ...bot, modelSelection: bot.tasks![0]!.modelSelection ?? bot.modelSelection };
}

type Options = { threadId?: string; viewerLocal?: boolean; choose?: boolean; inComposer?: boolean; pickedOnly?: boolean };
function mount(bot: Bot, off: string[], options: Options = { threadId: "thread-atlas" }) {
  const picks: unknown[] = [];
  function Harness() {
    const [own, setOwn] = useState(bot);
    const [value, setValue] = useState<{ instanceId?: string; model: string }>(bot.modelSelection);
    fixture.state = { instances: bot.modelSelection.instanceId === "local" ? [claude, local] : [claude, codex], bots: [own], config: { myDisabledModels: off }, modelFallbacks: {}, modelVariantSessions: {} };
    fixture.apply = (action) => {
      if (action.type !== "setModel") return;
      const selection = action.selection as ModelSelection;
      setOwn((current) => ({
        ...current,
        ...(action.updateBotDefault ? { modelSelection: selection } : {}),
        tasks: current.tasks!.map((task) => ({ ...task, modelSelection: selection, followsBotModel: Boolean(action.updateBotDefault) || selection === current.modelSelection })),
      }));
    };
    if (options.choose) {
      const choose = { value, label: value.model, onPick: (pick: { instanceId?: string; model: string }) => { picks.push(pick); setValue(pick); } };
      // a saved setting (the photo model) whose own filter leaves the saved row out
      return createElement(ModelPicker, { choose: options.pickedOnly
        ? { ...choose, pickedOnly: true, model: (option: object) => (option as { id?: string }).id !== "claude-sonnet-5" && (option as { id?: string }).id !== "words-model" }
        : choose });
    }
    return createElement(ModelPicker, { bot: threadBot(own), threadId: options.threadId, inComposer: options.inComposer ?? true, viewerLocal: options.viewerLocal });
  }
  act(() => root.render(createElement(Harness)));
  return { picks };
}

const trigger = () => host.querySelector<HTMLButtonElement>('[data-tour="model"]') ?? host.querySelector<HTMLButtonElement>("button")!;
const open = () => { act(() => { trigger().click(); }); };
const custom = () => document.querySelector<HTMLElement>('[data-mode-row="all"]')!;
const notice = () => document.querySelector("[data-model-moved]")?.textContent;
const setModels = () => fixture.actions.filter((action) => action.type === "setModel");

beforeEach(() => {
  fixture.actions = [];
  fixture.saved = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

it("returns to the model button when a resize closes a focused menu", () => {
  mount(makeBot(sonnet), []);
  open();
  const fast = document.querySelector<HTMLButtonElement>('[data-mode-row="fast"]')!;
  act(() => { fast.focus(); window.dispatchEvent(new Event("resize")); });
  expect(document.querySelector("[data-model-menu]")).toBeNull();
  expect(document.activeElement === trigger()).toBe(true);
});

it("returns keyboard focus to the model button after choosing a mode", () => {
  mount(makeBot(sonnet), []);
  open();
  const fast = document.querySelector<HTMLButtonElement>('[data-mode-row="fast"]')!;
  act(() => { fast.focus(); fast.click(); });
  expect(setModels()).toHaveLength(1);
  expect(document.querySelector("[data-model-menu]")).toBeNull();
  expect(document.activeElement === trigger()).toBe(true);
});

describe("a picker over a turned-off model", () => {
  it("moves a following conversation's bot to Auto, same engine first, and says so", () => {
    mount(makeBot(sonnet), ["claude/claude-sonnet-5"]);
    open();
    expect(setModels()).toEqual([{
      type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
      selection: { instanceId: "claude", model: "claude-fable-5-2", auto: true },
    }]);
    expect(notice()).toBe("Claude Sonnet 5 is turned off. This bot now uses Auto.");
    expect(document.querySelector('[data-mode-row="auto"]')!.getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector("[data-model-menu]")!.textContent).not.toContain("Sonnet 5 ·");
    expect(custom().getAttribute("aria-label")).not.toContain("Sonnet");
  });

  it("moves a picker with no thread the same way", () => {
    mount(makeBot(sonnet), ["claude/claude-sonnet-5", "claude/claude-fable-5-2"], {});
    open();
    expect(setModels()[0]!.selection).toEqual({ instanceId: "codex", model: "gpt-5.6", auto: true });
  });

  it("returns a conversation with its own turned-off model to the bot's model", () => {
    const fable = { instanceId: "claude", model: "claude-fable-5-2" };
    mount(makeBot(fable, { modelSelection: sonnet, followsBotModel: false }), ["claude/claude-sonnet-5"]);
    open();
    expect(setModels()).toEqual([{ type: "setModel", botId: "atlas", threadId: "thread-atlas", selection: fable }]);
    expect(notice()).toBe("Claude Sonnet 5 is turned off. This conversation now uses the bot's model.");
  });

  it("checks nothing and names no model when every model is off", () => {
    mount(makeBot(sonnet), everything);
    open();
    expect(setModels()).toEqual([]);
    expect(custom().getAttribute("aria-checked")).toBe("false");
    expect(custom().textContent).not.toContain("Sonnet");
    expect(custom().getAttribute("title") ?? "").not.toContain("Sonnet");
    expect(document.querySelectorAll('[data-mode-row][aria-checked="true"]')).toHaveLength(0);
    // the menu still has a row for the keyboard
    expect(document.activeElement?.getAttribute("data-mode-row")).toBe("auto");
    expect(document.querySelector('[data-mode-row="auto"]')!.getAttribute("tabindex")).toBe("0");
  });

  it("names no turned-off model on Custom while the server keeps the bot on Auto with it", () => {
    mount(makeBot({ ...sonnet, auto: true }), everything);
    open();
    expect(custom().textContent).not.toContain("Sonnet");
  });

  it("keeps a viewer's repair to the viewer, on Auto", () => {
    mount(makeBot(sonnet), ["claude/claude-sonnet-5"], { threadId: "thread-atlas", viewerLocal: true });
    open();
    expect(setModels()).toEqual([]);
    expect(fixture.saved).toEqual([["atlas", { mode: "auto", model: null }]]);
    expect(notice()).toBe("Claude Sonnet 5 is turned off. You're now on Auto.");
  });

  it("hands a pick-only picker the next model and says which", () => {
    const { picks } = mount(makeBot(sonnet), ["claude/claude-sonnet-5"], { choose: true });
    open();
    expect(picks).toEqual([{ instanceId: "claude", model: "claude-fable-5-2" }]);
    expect(notice()).toBe("Claude Sonnet 5 is turned off. Now on Claude Fable 5.2.");
  });

  it.each([["turned off", ["claude/claude-sonnet-5"]], ["left out by the picker", []]])(
    "never changes a saved choice by opening, when its model is %s",
    (_why, off) => {
      const { picks } = mount(makeBot(sonnet), off, { choose: true, pickedOnly: true });
      open();
      expect(picks).toEqual([]);
      expect(setModels()).toEqual([]);
      expect(notice()).toBeUndefined();
    },
  );

  it("opens All models on the saved model's engine when that model is no longer offered", async () => {
    mount(makeBot({ instanceId: "local", model: "words-model" }), [], { choose: true, pickedOnly: true });
    open();
    act(() => { document.querySelector<HTMLElement>("[data-model-panel-all]")!.click(); });
    const segments = [...document.querySelectorAll("[data-model-panel-segment]")];
    expect(segments).toHaveLength(2);
    expect(document.querySelector('[data-model-panel-segment][aria-checked="true"]')).toBe(segments[1]);
    expect(document.querySelector("[data-model-menu]")!.textContent).toContain("Sight");
  });

  it("opens under a chip near the top of the window, so the line does not push Custom out", () => {
    mount(makeBot(sonnet), ["claude/claude-sonnet-5"], { threadId: "thread-atlas", inComposer: false });
    trigger().getBoundingClientRect = () => ({ top: 227, bottom: 255, left: 800, right: 1040 } as DOMRect);
    open();
    const menu = document.querySelector<HTMLElement>("[data-model-menu]")!;
    expect(menu.style.top).toBe("261px");
    expect(menu.style.bottom).toBe("");
  });
});
