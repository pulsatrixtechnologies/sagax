import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot, InstanceInfo } from "@/state/store";
import type { ComposerModelMenuControl } from "./ModelPicker";
import { ModelManager } from "./ModelPicker.tsx-parts/ModelManager";
import { SEGMENT_TRACK } from "./SegmentedChoice";

// Opens the real picker and clicks through it without a DOM: useState is
// held here by call order (the picker's own hooks run first, children after),
// effects never run, and handlers are read off the returned element tree.
// The headless renderer check in docs/verification/bot-continuity.md covers
// the same flows in a browser.
const fixture = vi.hoisted(() => {
  vi.stubGlobal("window", {});
  // localStorage: the favorites (src/lib/model-favorites.ts) a case sets
  const storage: Record<string, string> = {};
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage[key] ?? null, setItem: () => {} });
  return {
    storage,
    values: [] as unknown[],
    index: 0,
    own: 0,
    instances: [] as InstanceInfo[],
    dispatch: (() => {}) as (...args: unknown[]) => void,
    refreshInstances: (() => Promise.resolve()) as () => Promise<void>,
    refreshModels: ((_id: string) => Promise.resolve()) as (instanceId: string) => Promise<void>,
    // An organization server (Perspicax): null on a solo server.
    org: null as unknown,
    myEngines: null as unknown,
    bots: [] as unknown[],
    // state.config: an organization server's allowed model providers ride on it
    config: null as unknown,
    showUnready: false,
    autoStatus: null as import("../../shared/auto-model").AutoModelPreview | null,
    api: (async () => ({})) as (path: string, init?: RequestInit) => Promise<unknown>,
  };
});
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/perspicax-org")>()),
  usePerspicaxOrg: () => fixture.org,
  useMyEngines: () => fixture.myEngines,
  reloadMyEngines: () => Promise.resolve(fixture.myEngines),
}));
const modelWindow = vi.hoisted(() => ({ opened: [] as string[] }));
vi.mock("@/lib/model-window", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/model-window")>()),
  openModelWindow: (botId: string) => { modelWindow.opened.push(botId); },
}));
vi.mock("@/lib/auto-model-preview", () => ({ useAutoModelStatus: () => fixture.autoStatus }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = typeof initial === "function" ? initial() : initial;
    return [fixture.values[index], (next: unknown) => {
      fixture.values[index] = typeof next === "function" ? next(fixture.values[index]) : next;
    }];
  },
  useEffect: () => {},
}));
// The key removal's confirmation portals to <body>; drawn in place here.
vi.mock("./ConfirmDialog", async () => {
  const { createElement } = await import("react");
  return {
    ConfirmDialog: (props: { open: boolean; title: string; body: string; confirmLabel: string }) => props.open
      ? createElement("div", { role: "alertdialog", "data-confirm": "" }, props.title, " ", props.body, " ", props.confirmLabel)
      : null,
  };
});
// Menu animation has its own lifecycle checks; this hook fixture does not
// emulate React's render-time state retries.
// The picker's click-outside guard: the test reads the refs it was handed.
const effects = vi.hoisted(() => ({ last: null as null | { menuRef: unknown } }));
vi.mock("./ModelPicker.tsx-parts/useModelPickerEffects", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ModelPicker.tsx-parts/useModelPickerEffects")>();
  return { ...actual, useModelPickerEffects: (args: Parameters<typeof actual.useModelPickerEffects>[0]) => {
    effects.last = args;
    return actual.useModelPickerEffects(args);
  } };
});
vi.mock("./MenuMotion", () => ({ useMenuMotion: (open: boolean) => ({ shown: open, closing: false, className: "" }) }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  api: (path: string, init?: RequestInit) => fixture.api(path, init),
  useStore: () => ({
    state: { instances: fixture.instances, bots: fixture.bots, modelVariantSessions: {}, config: fixture.config },
    dispatch: fixture.dispatch,
    refreshInstances: fixture.refreshInstances,
    refreshModels: fixture.refreshModels,
  }),
}));

// These cases cover the full picker; Simple mode has its own file.
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));

// These cases cover the long list ("All models"); the short menu has its own cases in ModelPanel.test.ts.
vi.mock("./ModelPanel", async (importOriginal) => {
  const real = await importOriginal<typeof import("./ModelPanel")>();
  return { ...real, ModelPanel: function ModelPanel(props: import("./ModelPanel").ModelPanelProps) { return real.ModelPanel({ ...props, view: "all" }); } };
});

const { ModelPicker } = await import("./ModelPicker");
const { ModelPanel } = await import("./ModelPanel");
const indicatorModule = await import("./LimitResetContinue");
type ModelMenuSettingsProps = import("./ModelMenuSettings").ModelMenuSettingsProps;
type MenuRow = import("@/lib/model-menu").ModelMenuRow;
type MenuSection = import("@/lib/model-menu").ModelMenuSection;

afterAll(() => vi.unstubAllGlobals());

type Node = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
function nodes(value: ReactNode): Node[] {
  return Children.toArray(value).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const node = child as Node;
    // #2228: the picker's shell and menu became function components of their
    // own (hook-free); expand them so their output is searched like the rest.
    if (typeof node.type === "function" && ["ModelPickerShell", "ModelPickerMenu", "ModelPanel"].includes(node.type.name)) {
      const expanded = nodes((node.type as (props: unknown) => ReactNode)(node.props));
      // the panel stays in the list itself (its props are what a test reads), with its output after it
      return node.type.name === "ModelPanel" ? [node, ...expanded] : expanded;
    }
    // #2181: the menu footer (Effort, Provider) is passed as `after` and drawn
    // outside the scrolling list.
    return [node, ...nodes(node.props.children), ...nodes(node.props.after as ReactNode), ...nodes(node.props.autoPanel as ReactNode), ...nodes(node.props.trigger as ReactNode)];
  });
}

const official = [{ id: "claude-opus-5-5", label: "Opus 5.5" }, { id: "claude-sonnet-5", label: "Sonnet 5" }];
const localChat = { id: "ollama::demo-chat", label: "demo-chat (Ollama)", custom: true };
const claudeInstall = {
  command: { darwin: "npm install -g @anthropic-ai/claude-code", linux: "npm install -g @anthropic-ai/claude-code", win32: "npm install -g @anthropic-ai/claude-code" },
  signInCommand: "claude",
};
const claude = (snapshot: InstanceInfo["snapshot"], options: InstanceInfo["models"]["options"] = official): InstanceInfo => ({
  instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude", access: "subscription", snapshot,
  models: { default: "claude-opus-5-5", options }, install: claudeInstall,
  authentication: { method: "paste-code", signOut: true },
  capabilities: { withholdsHostTools: true },
});
const signedOut = () => claude({ state: "available", version: "2.1.300", authenticated: false });
const signedIn = () => claude({ state: "available", version: "2.1.300", authenticated: true });
const notFound = () => claude({ state: "unavailable", reason: "`claude` CLI not found" });
const codex: InstanceInfo = {
  instanceId: "codex", driverKind: "codex", displayName: "Codex", access: "subscription",
  snapshot: { state: "available", version: "1.0.0", authenticated: true },
  models: { default: "gpt-5.6", options: [{ id: "gpt-5.6", label: "GPT-5.6" }] },
  capabilities: { withholdsHostTools: true },
};

function bot(instanceId: string, model: string): Bot {
  return {
    id: "atlas", threadId: "thread-atlas", name: "Atlas", title: "", description: "", notifications: true,
    color: "green", unread: false, modelSelection: { instanceId, model }, messages: [],
  };
}

type RenderOptions = { contained?: boolean; threadId?: string; label?: string; inComposer?: boolean; windowOnly?: boolean; onWindowClose?: () => void;
  headless?: boolean; menuControl?: { current: ComposerModelMenuControl | null }; modes?: boolean;
  viewerLocal?: boolean; alsoApplyTo?: readonly string[]; listChip?: boolean };

/** Render the picker once; the picker's own state survives, children start fresh. */
function render(forBot: Bot, options?: RenderOptions) {
  fixture.values.length = Math.min(fixture.values.length, fixture.own);
  let tree: ReactNode = null;
  function Capture() {
    fixture.index = 0;
    tree = ModelPicker({
      bot: forBot,
      threadId: options && "threadId" in options ? options.threadId : forBot.threadId,
      contained: options?.contained,
      label: options?.label,
      inComposer: options?.inComposer,
      windowOnly: options?.windowOnly,
      onWindowClose: options?.onWindowClose,
      headless: options?.headless,
      menuControl: options?.menuControl,
      viewerLocal: options?.viewerLocal,
      alsoApplyTo: options?.alsoApplyTo,
      listChip: options?.listChip,
      // #4900: these tests read the model panel; the mode menu has its own (ModelPicker.modes.test.ts)
      modes: options?.modes ?? false,
    });
    fixture.own = fixture.index;
    return tree;
  }
  const html = renderToStaticMarkup(createElement(Capture));
  return { html, nodes: nodes(tree) };
}

function open(forBot: Bot, options?: RenderOptions) {
  const trigger = render(forBot, options).nodes.find((node) => node.props["data-tour"] === "model")!;
  (trigger.props.onClick as () => void)();
  return render(forBot, options);
}

/** The window's model list is always open: opening the window is enough. */
const openMenu = open;

/** The model lists drawn (the window's, the composer menu's). */
const lists = (rendered: ReturnType<typeof render>) =>
  rendered.nodes.filter((node) => node.type === ModelPanel) as unknown as ReactElement<{ sections: MenuSection[]; onPick: (row: MenuRow) => void }>[];

/** A row of a model list, by model id (or "auto", "follow"), with a way to
 * pick it; undefined (typed as found, like a lookup the test asserts) when
 * no list draws it. */
function row(rendered: ReturnType<typeof render>, id: string): { props: MenuRow & { onPick: () => void } } {
  for (const list of lists(rendered)) {
    for (const section of list.props.sections) {
      const found = section.rows.find((candidate) => (candidate.kind === "model" ? candidate.modelId : candidate.key) === id);
      if (found) return { props: { ...found, onPick: () => list.props.onPick(found) } };
    }
  }
  return undefined as unknown as { props: MenuRow & { onPick: () => void } };
}

/** The composer menu's settings of the model in use. */
function settings(rendered: ReturnType<typeof render>) {
  return rendered.nodes.find((node) => node.type === ModelPanel) as unknown as ReactElement<ModelMenuSettingsProps> | undefined;
}

function listed(rendered: ReturnType<typeof render>) {
  return lists(rendered).flatMap((list) => list.props.sections).filter((section) => section.rows.some((row) => row.kind === "model")).map((section) => section.key);
}

/** The open menu only; the trigger always names the saved model. */
const menu = (html: string) => {
  const at = html.indexOf("data-model-menu");
  return at < 0 ? "" : html.slice(at);
};

beforeEach(() => {
  fixture.values = [];
  fixture.index = 0;
  fixture.own = 0;
  fixture.dispatch = vi.fn();
  fixture.refreshInstances = vi.fn(() => Promise.resolve());
  fixture.refreshModels = vi.fn(() => Promise.resolve());
  fixture.org = null;
  fixture.myEngines = null;
  fixture.bots = [];
  fixture.config = null;
  fixture.showUnready = false;
  fixture.autoStatus = null;
  fixture.api = vi.fn(async () => ({}));
});
afterEach(() => vi.useRealTimers());

describe("the picker opens as a menu (lot 7)", () => {

  it("opens the model menu from the chip, with no modal window", () => {
    fixture.instances = [signedIn()];
    const onClaude = bot("claude", "claude-opus-5-5");
    const opened = open(onClaude);
    expect(opened.html).toContain("data-model-menu");
    expect(opened.html).not.toContain("data-model-picker-content");
    expect(opened.html).not.toContain("data-model-picker-backdrop");
    expect(lists(opened)).toHaveLength(1);
  });
});

describe("the Grok list", () => {
  // The server builds it from the engine's own answer (server/drivers/acp/grok.ts
  // probeGrokModels), and opening the picker in solo re-reads it.
  const grok: InstanceInfo = {
    instanceId: "grok", driverKind: "grokAgent", displayName: "Grok", access: "subscription",
    snapshot: { state: "available", version: "1.0.50", authenticated: true },
    models: { default: "grok-4.7", options: [
      { id: "grok-4.7", label: "Grok 4.7" }, { id: "grok-4.7-build-fast", label: "Grok 4.7 Fast" },
      { id: "demoloop::demo-chat", label: "Demo server: Demo Chat", custom: true, local: true },
    ] },
    capabilities: { withholdsHostTools: true },
  };

  it("shows what the engine offers, nothing it does not, and a local row Grok can run", () => {
    fixture.instances = [grok];
    const opened = openMenu(bot("grok", "grok-4.7"));
    const html = menu(opened.html);
    // Fast twin folds into Grok 4.7 with the Fast switch (menu settings).
    expect(html).toContain(">Grok 4.7<");
    expect(html).toContain("data-model-settings-fast");
    expect(row(opened, "grok-4.7-build-fast")).toBeUndefined();
    expect(html).not.toContain("Grok 4.5");
    expect(html).not.toContain("Grok 4.6");
    // #4329: the menu opens on the providers: the xAI group, and this computer's models
    expect(html).toContain('data-model-provider="xai"');
    expect(html).toContain('data-model-provider="computer"');
    expect(html).not.toContain("data-model-harness");
    expect(row(opened, "demoloop::demo-chat")).toBeDefined();
    expect(html).not.toContain("data-model-unavailable");
  });
});

describe("ModelPicker Auto (docs/plans/2026-10-08-auto-model.md)", () => {
  const onAuto = () => ({ ...bot("claude", "claude-sonnet-5"), modelSelection: { instanceId: "claude", model: "claude-sonnet-5", auto: true as const } });

  it("pins a model again when one is chosen", () => {
    fixture.instances = [signedIn()];
    const opened = openMenu(onAuto());
    row(opened, "claude-opus-5-5")!.props.onPick();
    const call = (fixture.dispatch as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as { selection: Record<string, unknown> };
    expect(call.selection).toEqual({ instanceId: "claude", model: "claude-opus-5-5" });
  });

  it("does not show Auto's separate quick-task model as a rejected speed", () => {
    fixture.instances = [{
      instanceId: "desk", driverKind: "grokAgent", displayName: "Desk", access: "subscription",
      snapshot: { state: "available", version: "1.0.50", authenticated: true },
      models: { default: "nimbus-chat", options: [
        { id: "nimbus-chat", label: "Nimbus Chat" }, { id: "nimbus-chat-fast", label: "Nimbus Fast" },
      ] },
      capabilities: { withholdsHostTools: true },
    }];
    const onAuto = bot("desk", "nimbus-chat");
    onAuto.modelSelection = { instanceId: "desk", model: "nimbus-chat", auto: true, fast: { instanceId: "desk", model: "nimbus-chat-fast" } };
    const html = menu(openMenu(onAuto).html);
    expect(html).not.toContain("data-model-settings-fast");
    expect(html).not.toContain("data-choice-unavailable");
    fixture.values = [];
    fixture.own = 0;
    const windowed = render(onAuto, { windowOnly: true, threadId: undefined });
    expect(windowed.html).not.toContain("data-model-settings-fast");
    expect(windowed.html).not.toContain("data-choice-unavailable");
  });

  it("shows plain Auto before any pick is known", () => {
    fixture.instances = [signedIn()];
    const html = render(onAuto()).html;
    expect(html).toContain(">Auto<");
    expect(html).not.toContain(">Sonnet 5<");
  });

  it("#2902/#0867: the limit indicator follows the engine Auto resolved to, not the saved one", () => {
    const { EngineLimitIndicator } = indicatorModule;
    const limitEngine = (rendered: ReturnType<typeof render>) =>
      (rendered.nodes.find((node) => node.type === EngineLimitIndicator)?.props.engine as string | undefined);
    fixture.instances = [signedIn(), codex];
    // Auto picked a Codex model for this thread: the dot reads Codex's limits.
    fixture.autoStatus = {
      auto: true, chain: [], excluded: [], backups: [],
      pick: { instanceId: "codex", model: "gpt-5.6", engineLabel: "Codex", modelLabel: "GPT-5.6", role: "orchestration", tier: "standard", reason: "default" } as never,
    };
    expect(limitEngine(render(onAuto()))).toBe("codex");
    // Before any pick is known it reads the saved engine.
    fixture.autoStatus = null;
    expect(limitEngine(render(onAuto()))).toBe("claude");
    // Pinned (Auto off): the saved engine, whatever Auto would pick.
    fixture.autoStatus = { auto: false, pick: null, chain: [], excluded: [], backups: [] };
    expect(limitEngine(render(bot("claude", "claude-opus-5-5")))).toBe("claude");
  });

});

describe("one mode (2026-10-09)", () => {
  it("makes a model chosen in a thread the thread's and the bot's in one request", () => {
    fixture.instances = [signedIn()];
    const opened = openMenu(bot("claude", "claude-opus-5-5"));
    row(opened, "claude-sonnet-5")!.props.onPick();
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
      selection: { instanceId: "claude", model: "claude-sonnet-5" },
    });
  });

  it("returns every thread to the bot's model silently", () => {
    fixture.instances = [signedIn()];
    const profile = { ...bot("claude", "claude-opus-5-5"), tasks: [{ threadId: "thread-atlas", title: "t", createdAt: 1, followsBotModel: false, modelSelection: { instanceId: "claude", model: "claude-sonnet-5" } }] };
    fixture.bots = [profile];
    const opened = open({ ...profile, modelSelection: { instanceId: "claude", model: "claude-sonnet-5" } });
    const follow = row(opened, "follow")!;
    expect(follow.props).toMatchObject({ label: "Use Atlas's model", detail: "Opus 5.5", current: false });
    // The thread's own model is the checked row.
    expect(row(opened, "claude-sonnet-5")!.props.current).toBe(true);
    follow.props.onPick();
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
      selection: { instanceId: "claude", model: "claude-opus-5-5" },
    });
  });

  it("checks only the bot's model row while the thread follows it", () => {
    fixture.instances = [signedIn()];
    const profile = { ...bot("claude", "claude-opus-5-5"), tasks: [{ threadId: "thread-atlas", title: "t", createdAt: 1, followsBotModel: true }] };
    fixture.bots = [profile];
    const opened = open(profile);
    expect(row(opened, "follow")!.props.current).toBe(true);
    expect(row(opened, "claude-opus-5-5")!.props.current).toBe(false);
  });
});

describe("the model list in the window", () => {

  it("names the effort a pick keeps beside each model of the same engine", () => {
    fixture.instances = [{ ...signedIn(), capabilities: { withholdsHostTools: true, effortLevels: ["low", "high"] } }, codex];
    const forBot = { ...bot("claude", "claude-sonnet-5"), modelSelection: { instanceId: "claude", model: "claude-sonnet-5", effort: "high" as const } };
    const opened = open(forBot);
    expect(row(opened, "claude-opus-5-5")!.props.detail).toBe("High");
    expect(row(opened, "claude-sonnet-5")!.props.detail).toBe("High");
  });
});

describe("the composer's model menu (2026-10-12)", () => {
  const composer = { inComposer: true };

  it("keeps the + row placement when the composer chip is folded", () => {
    fixture.instances = [codex, signedIn()];
    const forBot = bot("claude", "claude-opus-5-5");
    const menuControl = { current: null as ComposerModelMenuControl | null };
    const options = { inComposer: true, menuControl };
    render(forBot, options);
    const row = { closest: () => null, getBoundingClientRect: () => ({ right: 500, top: 760, bottom: 796 }) } as unknown as HTMLElement;
    const previous = window;
    vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 900 });
    try {
      menuControl.current!.toggle(row, vi.fn());
      const opened = render(forBot, options);
      expect(opened.html).toContain("left:506px");
      expect(opened.html).toContain("bottom:104px");
    } finally {
      vi.stubGlobal("window", previous);
    }
  });

  // Owner, 2026-10-18: no chip; the + menu's Model row opens the same menu
  it("headless: draws no chip, carries the label, opens from the + menu's row and calls back on a pick", () => {
    fixture.instances = [codex, signedIn()];
    const forBot = bot("claude", "claude-opus-5-5");
    const menuControl: { current: ComposerModelMenuControl | null } = { current: null };
    const options = { inComposer: true, headless: true, menuControl };
    const shown = render(forBot, options);
    expect(shown.nodes.some((node) => node.props["data-tour"] === "model")).toBe(false);
    expect(shown.html).toMatch(/<span hidden="" data-composer-model="[^"]+"><\/span>/);
    expect(shown.html).not.toContain("data-model-menu");
    const done = vi.fn();
    menuControl.current!.toggle(null, done);
    const opened = render(forBot, options);
    expect(opened.html).toContain("data-model-menu");
    expect(lists(opened)).toHaveLength(1);
    row(opened, "auto").props.onPick();
    expect(done).toHaveBeenCalledTimes(1);
    expect(render(forBot, options).html).not.toContain("data-model-menu");
  });

  it("opens a menu, not the window, with the search, Auto, the bot's engine first and Providers", () => {
    fixture.instances = [codex, signedIn()];
    const forBot = bot("claude", "claude-opus-5-5");
    const opened = open(forBot, composer);
    expect(opened.html).toContain("data-model-menu");
    expect(opened.html).not.toContain("data-model-picker-content");
    const list = lists(opened)[0]!;
    expect(list.props.sections.map((section) => section.label ?? section.key)).toEqual(["top", "Claude", "OpenAI"]);
    // Auto first (a thread that follows its bot adds the bot's model below it).
    expect(list.props.sections[0]!.rows.map((candidate) => candidate.key)).toEqual(["auto"]);
    // two models: no search field (it shows from nine models in a provider)
    expect(opened.html).not.toContain('placeholder="Search models"');
    // #2963: one footer row opens the models window
    expect(opened.html).toContain("data-model-manage");
    expect(opened.html).toContain(">Manage models<");
    expect(opened.html).not.toContain("data-model-edit");
  });

  // Owner, 2026-10-14: too many models shown. The root lists the providers,
  // each opening its models in a submenu, and the stars.

  describe("model availability", () => {
    const gemini = (authenticated: boolean): InstanceInfo => ({
      instanceId: "gemini", driverKind: "geminiAgent", displayName: "Gemini", access: "api",
      snapshot: { state: "available", authenticated },
      models: { default: "gemini-pro", options: [{ id: "gemini-pro", label: "Gemini Pro" }, { id: "demoloop::demo-chat", label: "Demo server: Demo Chat", custom: true, local: true }] },
    });
    const sectionKeys = (opened: ReturnType<typeof render>) => lists(opened)[0]!.props.sections.map((section) => section.key);
    const rowIds = (opened: ReturnType<typeof render>, key: string) =>
      lists(opened)[0]!.props.sections.find((section) => section.key === key)?.rows.map((candidate) => candidate.modelId);

    it("hides a model its engine cannot run, which the window still shows greyed", () => {
      fixture.instances = [signedIn(), gemini(true)];
      const opened = open(bot("claude", "claude-opus-5-5"), composer);
      expect(rowIds(opened, "google")).toEqual(["gemini-pro"]);
    });

    // New choices omit disconnected providers. The current account still explains its status below.
    it("omits an unused signed-out provider from new choices", () => {
      fixture.instances = [signedIn(), gemini(false)];
      const opened = open(bot("claude", "claude-opus-5-5"), composer);
      expect(sectionKeys(opened)).toEqual(["top", "anthropic"]);
      expect(opened.html).not.toContain("gemini-pro");
    });

    it("keeps the model in use, checked, saying it does not respond", () => {
      fixture.instances = [signedOut(), codex];
      const opened = open(bot("claude", "claude-opus-5-5"), composer);
      const claudeRows = lists(opened)[0]!.props.sections.find((section) => section.key === "anthropic")!.rows;
      expect(claudeRows).toMatchObject([
        { modelId: "claude-opus-5-5", current: true, warning: "Not responding", unavailable: "Signed out" },
        { modelId: "claude-sonnet-5", current: false, unavailable: "Signed out" },
      ]);
      // the root shows it with its warning
      expect(opened.html).toContain("data-model-row-warning");
      expect(opened.html).toContain("Not responding");
      // a working one has no warning
      fixture.values = [];
      const working = lists(open(bot("codex", "gpt-5.6"), composer))[0]!.props.sections.find((section) => section.key === "openai")!.rows;
      expect(working[0]!.warning).toBeUndefined();
    });

    it("keeps the model in use of an engine that is not installed any more", () => {
      fixture.instances = [notFound(), codex];
      const opened = open(bot("claude", "claude-opus-5-5"), composer);
      expect(rowIds(opened, "anthropic")).toEqual(["claude-opus-5-5"]);
      expect(sectionKeys(opened)).toEqual(["top", "anthropic", "openai"]);
    });
  });

  it("applies a pick at once and closes", () => {
    fixture.instances = [codex, signedIn()];
    const forBot = bot("claude", "claude-opus-5-5");
    const opened = open(forBot, composer);
    row(opened, "gpt-5.6")!.props.onPick();
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
      selection: { instanceId: "codex", model: "gpt-5.6" },
    });
    expect(render(forBot, composer).html).not.toContain("data-model-menu");
  });

  // #2963: Manage models opens the models window for this bot.
  it("opens the models window from the menu footer and closes the menu", () => {
    fixture.instances = [signedIn()];
    modelWindow.opened.length = 0;
    const forBot = bot("claude", "claude-opus-5-5");
    const opened = open(forBot, composer);
    const manage = opened.nodes.find((node) => node.props["data-model-manage"] !== undefined)!;
    (manage.props.onClick as () => void)();
    expect(modelWindow.opened).toEqual(["atlas"]);
    expect(render(forBot, composer).html).not.toContain("data-model-menu");
  });

  // Owner, 2026-10-14: no Model › (the provider submenus list the same models)
  // and no Context line.
  it("carries the model's settings below the list, its effort as Effort ›, without Model › or Context, Advanced only", () => {
    fixture.instances = [{ ...signedIn(), capabilities: { withholdsHostTools: true, effortLevels: ["low", "high", "ultracode"] } }];
    const opened = open(bot("claude", "claude-opus-5-5"), composer);
    expect(opened.html).toContain("data-model-settings-effort");
    expect(opened.html).not.toContain("data-model-settings-model");
    expect(opened.html).not.toContain("data-model-settings-context");
    expect(settings(opened)!.props.effort!.levels).toEqual(["low", "high", "ultracode"]);
  });

  // Owner, 2026-10-13: the Effort list offered levels the model does not take.
  const grokEngine = (): InstanceInfo => ({
    instanceId: "grok", driverKind: "grokAgent", displayName: "Grok", access: "subscription",
    snapshot: { state: "available", authenticated: true },
    models: { default: "grok-4.7", options: [
      { id: "grok-4.7", label: "Grok 4.7", contextWindow: 256_000, effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
      { id: "grok-4.7-build-fast", label: "Grok 4.7 Fast", contextWindow: 256_000, effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
      { id: "grok-4.5", label: "Grok 4.5", effortLevels: ["low", "medium", "high"], defaultEffort: "high" },
      { id: "demoloop::demo-chat", label: "Demo server: Demo Chat", custom: true, local: true, effortLevels: [] },
    ] },
    capabilities: { withholdsHostTools: true, effortLevels: ["low", "medium", "high", "xhigh"] },
  });
  const withEffort = (forBot: Bot, effort: Bot["modelSelection"]["effort"]): Bot => ({ ...forBot, modelSelection: { ...forBot.modelSelection, effort } });

  function offerPersistent() {
    const engine = grokEngine();
    fixture.instances = [{
      ...engine,
      capabilities: { ...engine.capabilities, effortLevels: ["high", "persistent"] },
      models: {
        ...engine.models,
        options: engine.models.options.map((option) =>
          option.id === "grok-4.7" ? { ...option, effortLevels: ["high", "persistent"] } : option),
      },
    }];
  }

  it("picks Persistent as the bot default from settings", () => {
    offerPersistent();
    const opened = open(bot("grok", "grok-4.7"), { contained: true, threadId: undefined });
    const effort = settings(opened)!.props.effort!;
    expect(effort.levels).toContain("persistent");
    effort.onPick("persistent");
    expect(fixture.dispatch).toHaveBeenLastCalledWith({
      type: "setModel", botId: "atlas", threadId: undefined,
      selection: { instanceId: "grok", model: "grok-4.7", effort: "persistent" },
    });
  });

  it("restores hidden Persistent when picking a model that offers it", () => {
    offerPersistent();
    const opened = open(withEffort(bot("grok", "grok-4.5"), "persistent"), composer);
    expect(settings(opened)!.props.effort!.value).toBeUndefined();
    row(opened, "grok-4.7")!.props.onPick();
    expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
      selection: { instanceId: "grok", model: "grok-4.7", effort: "persistent" },
    }));
  });

  it("drops stale Persistent from the picker and its chip even without any effort levels", () => {
    fixture.instances = [grokEngine()];
    const opened = open(withEffort(bot("grok", "grok-4.5"), "persistent"), composer);
    expect(opened.html).not.toContain("Persistent");
    expect(settings(opened)!.props.effort!.value).toBeUndefined();
    fixture.values = [];
    const local = open(withEffort(bot("grok", "demoloop::demo-chat"), "persistent"), composer);
    expect(settings(local)!.props.effort).toBeUndefined();
  });

  it("offers each model only the levels it takes, Default naming the model's own", () => {
    fixture.instances = [grokEngine()];
    expect(settings(open(bot("grok", "grok-4.7"), composer))!.props.effort).toMatchObject({ levels: ["low", "medium", "high", "xhigh"], modelDefault: "high" });
    fixture.values = [];
    expect(settings(open(bot("grok", "grok-4.5"), composer))!.props.effort!.levels).toEqual(["low", "medium", "high"]);
    fixture.values = [];
    // a model with no effort control gets no Effort row at all
    const local = open(bot("grok", "demoloop::demo-chat"), composer);
    expect(settings(local)!.props.effort).toBeUndefined();
    expect(local.html).not.toContain("data-model-settings-effort");
  });

  // D-20261222-004: a level the new model does not take is remembered, not
  // dropped: the model's own default runs meanwhile, and a model that takes it
  // again finds the level active.
  it("remembers the effort across a model change even when the new model does not take it", () => {
    fixture.instances = [grokEngine()];
    row(open(withEffort(bot("grok", "grok-4.7"), "xhigh"), composer), "grok-4.5")!.props.onPick();
    expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ selection: { instanceId: "grok", model: "grok-4.5", effort: "xhigh" } }));
    fixture.values = [];
    row(open(withEffort(bot("grok", "grok-4.7"), "medium"), composer), "grok-4.5")!.props.onPick();
    expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ selection: { instanceId: "grok", model: "grok-4.5", effort: "medium" } }));
  });

  it("reads each row with the effort a pick would run, the stored one or the model's default", () => {
    fixture.instances = [grokEngine()];
    const opened = open(withEffort(bot("grok", "grok-4.7"), "xhigh"), composer);
    expect(row(opened, "grok-4.7")!.props.detail).toBe("X-High");
    expect(row(opened, "grok-4.5")!.props.detail).toBe("High");
    expect(row(opened, "grok-4.5")!.props.title).toContain("Grok 4.5");
  });

  it("folds the fast twin into its model's row and switches it with Fast", () => {
    fixture.instances = [grokEngine()];
    const opened = open(bot("grok", "grok-4.7-build-fast"), composer);
    expect(row(opened, "grok-4.7")).toBeUndefined();
    const folded = row(opened, "grok-4.7-build-fast")!.props;
    expect(folded.label).toBe("Grok 4.7");
    expect(folded.detail).toBe("High Fast");
    expect(folded.current).toBe(true);
    const panel = settings(opened)!.props;
    expect(panel.fast!.on).toBe(true);
    panel.fast!.onToggle();
    expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ selection: { instanceId: "grok", model: "grok-4.7" } }));
    // the menu stays open on a switch
    expect(render(bot("grok", "grok-4.7-build-fast"), composer).html).toContain("data-model-menu");
    fixture.values = [];
    expect(settings(open(bot("grok", "grok-4.5"), composer))!.props.fast).toBeUndefined();
  });

  it("sets the effort from Effort › for this thread and the bot", () => {
    fixture.instances = [grokEngine()];
    const forBot = bot("grok", "grok-4.5");
    settings(open(forBot, composer))!.props.effort!.onPick("low");
    expect(fixture.dispatch).toHaveBeenLastCalledWith({
      type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
      selection: { instanceId: "grok", model: "grok-4.5", effort: "low" },
    });
  });

  // #4417: "Context size", the sizes the bot's model runs at, drawn only
  // where it offers more than one; a pick writes the bot's own size.
  describe("Context size", () => {
    const sized = () => claude({ state: "available", version: "2.1.300", authenticated: true }, [
      { id: "claude-opus-5-5", label: "Opus 5.5", contextWindow: 1_000_000, contextWindows: [200_000, 1_000_000] },
      { id: "claude-haiku-4-5", label: "Haiku 4.5" },
    ]);

    it("offers Default (the model's own) and each size beside the effort, and a pick writes the bot's size", () => {
      fixture.instances = [sized()];
      const opened = open(bot("claude", "claude-opus-5-5"), composer);
      const choices = settings(opened)!.props.contextSize!;
      expect(choices.map((choice) => [choice.key, choice.label, choice.current])).toEqual([
        ["default", "Default (1M)", true],
        ["200000", "200K", false],
        ["1000000", "1M", false],
      ]);
      expect(opened.html).toContain('data-context-size="menu"');
      choices[1]!.onPick();
      expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "updateBot", botId: "atlas", patch: { contextWindow: 200_000 } });
    });

    it("is not drawn for a model with one size, nor on Auto", () => {
      fixture.instances = [sized()];
      expect(open(bot("claude", "claude-haiku-4-5"), composer).html).not.toContain("data-context-size");
      const onAuto = { ...bot("claude", "claude-opus-5-5"), modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const } };
      expect(open(onAuto, composer).html).not.toContain("data-context-size");
    });
  });

  // #4329 (lot 3, lot 6 #4384): "Runs with", the engines that can run the
  // bot's model, drawn only when there is a choice; a pick writes the bot's
  // own choice (its harness), which the server resolves into its model.
  describe("Runs with", () => {
    const piEngine = (): InstanceInfo => ({
      instanceId: "pi", driverKind: "piAgent", displayName: "pi", access: "custom",
      snapshot: { state: "available", authenticated: true },
      models: { default: "anthropic/claude-opus-5-5", options: [{ id: "anthropic/claude-opus-5-5", label: "Opus 5.5", provider: "anthropic" }] },
      capabilities: { withholdsHostTools: true },
    });

    it("is not drawn when one engine runs the model", () => {
      fixture.instances = [signedIn(), codex];
      const opened = open(bot("claude", "claude-opus-5-5"), composer);
      expect(settings(opened)!.props.runsWith ?? []).toHaveLength(1);
      expect(opened.html).not.toContain("data-model-settings-runs-with");
    });

    it("offers the vendor's own tool and pi for a model both list, in plain words, and a pick writes the bot's choice", () => {
      fixture.instances = [signedIn(), piEngine()];
      const opened = open(bot("claude", "claude-opus-5-5"), composer);
      // one model, one row: pi's copy rides on Claude's
      expect(lists(opened)[0]!.props.sections.filter((section) => section.rows.some((candidate) => candidate.modelId?.endsWith("claude-opus-5-5"))).map((section) => section.key)).toEqual(["anthropic"]);
      const choices = settings(opened)!.props.runsWith!;
      expect(choices.map((choice) => [choice.key, choice.label, choice.current, choice.recommended])).toEqual([
        ["claudeAgent", "Its own tool", true, true],
        ["piAgent", "pi", false, false],
      ]);
      // the tool's name only in the opened list's grey line
      expect(choices[0]!.hint).toBe("Claude Code, made by the provider");
      expect(opened.html).toContain("data-model-settings-runs-with");
      expect(opened.html).not.toContain(">Claude Code<");
      choices[1]!.onPick();
      expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "updateBot", botId: "atlas", patch: { harness: "piAgent" } });
    });

    it("is not drawn on Auto", () => {
      fixture.instances = [signedIn(), piEngine()];
      const onAuto = { ...bot("claude", "claude-opus-5-5"), modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const } };
      expect(open(onAuto, composer).html).not.toContain("data-model-settings-runs-with");
    });
  });

  it("leaves out an engine to install, and on an organization server one nothing pays for yet unless it is the bot's", () => {
    fixture.org = { org: { name: "Example", identity: { kind: "perspicax", issuer: "https://px.example.test" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
    const grok: InstanceInfo = {
      instanceId: "grok", driverKind: "grokAgent", displayName: "Grok", access: "subscription",
      snapshot: { state: "available", authenticated: true },
      models: { default: "grok-4.7", options: [{ id: "grok-4.7", label: "Grok 4.7" }] },
      capabilities: { withholdsHostTools: true },
    };
    const facts = (instanceId: string, myTurns: string) => ({ instanceId, driver: "x", displayName: instanceId, installed: true,
      subscription: { supported: true, signedIn: false }, myKey: false, orgKey: false, myTurns });
    fixture.myEngines = [facts("claude", "none"), facts("codex", "org-key"), facts("grok", "none")];
    fixture.instances = [signedIn(), codex, grok];
    const opened = open(bot("claude", "claude-opus-5-5"), composer);
    expect(lists(opened)[0]!.props.sections.map((section) => section.key)).toEqual(["top", "anthropic", "openai"]);
  });

  it("D-20261126-018: a provider the organization hid stays in the menu of a bot already on it, as its model in use, and in no other bot's", () => {
    fixture.org = { org: { name: "Example", identity: { kind: "perspicax", issuer: "https://px.example.test" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
    const facts = (instanceId: string) => ({ instanceId, driver: "x", displayName: instanceId, installed: true,
      subscription: { supported: true, signedIn: true }, myKey: false, orgKey: false, myTurns: "subscription" });
    fixture.myEngines = [facts("claude"), facts("codex")];
    fixture.instances = [signedIn(), codex];
    fixture.config = { allowedEngines: null, hiddenEngines: ["claude"] };
    // the bot on the hidden provider: its model is still there, checked
    const onIt = open(bot("claude", "claude-opus-5-5"), composer);
    expect(listed(onIt)).toEqual(expect.arrayContaining(["anthropic", "openai"]));
    expect(row(onIt, "claude-opus-5-5")?.props).toMatchObject({ kind: "model", modelId: "claude-opus-5-5" });
    // another bot cannot choose it while it is hidden
    fixture.values = [];
    fixture.own = 0;
    const other = open(bot("codex", "gpt-5.6"), composer);
    expect(listed(other)).not.toContain("anthropic");
    expect(row(other, "claude-opus-5-5")).toBeUndefined();
    expect(row(other, "gpt-5.6")?.props).toMatchObject({ kind: "model", modelId: "gpt-5.6" });
    // a conversation of a bot on the hidden provider that went to a backup can go back to it
    fixture.values = [];
    fixture.own = 0;
    fixture.bots = [bot("claude", "claude-opus-5-5")];
    const onBackup = open(bot("codex", "gpt-5.6"), composer);
    expect(row(onBackup, "claude-opus-5-5")?.props).toMatchObject({ kind: "model", modelId: "claude-opus-5-5" });
  });
});

describe("the models window (windowOnly, #2963)", () => {
  const manager = (shown: ReturnType<typeof render>) =>
    shown.nodes.find((node) => node.type === ModelManager) as unknown as ReactElement<Parameters<typeof ModelManager>[0]> | undefined;

  it("opens the models window with no chip and tells its host when it closes", () => {
    fixture.instances = [signedIn()];
    const closed = vi.fn();
    const shown = render(bot("claude", "claude-opus-5-5"), { windowOnly: true, onWindowClose: closed, threadId: undefined });
    expect(shown.html).toContain("data-model-manager");
    expect(shown.html).not.toContain("data-model-search-list");
    expect(shown.nodes.some((node) => node.props["data-tour"] === "model")).toBe(false);
    manager(shown)!.props.onClose();
    expect(closed).toHaveBeenCalledOnce();
  });

  it("lists each engine in its column and its models with a star and a switch", () => {
    fixture.instances = [signedIn(), codex];
    const shown = render(bot("claude", "claude-opus-5-5"), { windowOnly: true, threadId: undefined });
    // #4329: the window's column lists the same providers as the menu
    expect(shown.html).toContain('data-model-manager-engine="anthropic"');
    expect(shown.html).toContain('data-model-manager-engine="openai"');
    expect(shown.html).not.toContain(">Codex<");
    const opus = manager(shown)!.props.sections.find((section) => section.key === "anthropic")!.rows.find((candidate) => candidate.modelId === "claude-opus-5-5")!;
    expect(shown.html).toContain(`data-model-favorite="${opus.key}"`);
    expect(shown.html).toContain("data-model-switch=");
    expect(shown.html).toContain(">Models<");
    // the pins are gone: the menu shows the person's favorites instead
    expect(shown.html).not.toContain("data-model-manager-pin");
  });

  it("picks a model and keeps the window open", () => {
    fixture.instances = [signedIn(), codex];
    const closed = vi.fn();
    const forBot = bot("claude", "claude-opus-5-5");
    const shown = render(forBot, { windowOnly: true, onWindowClose: closed, threadId: undefined });
    const instance = fixture.instances.find((candidate) => candidate.instanceId === "codex")!;
    manager(shown)!.props.pick(instance, "gpt-5.6", true);
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "setModel", botId: "atlas", updateBotDefault: true,
      selection: expect.objectContaining({ instanceId: "codex", model: "gpt-5.6" }) }));
    expect(closed).not.toHaveBeenCalled();
  });

  it("hands the window frame to the click-outside guard, so a click in the window keeps it open", () => {
    fixture.instances = [signedIn(), codex];
    const shown = render(bot("claude", "claude-opus-5-5"), { windowOnly: true, threadId: undefined });
    const frameRef = manager(shown)!.props.frameRef;
    expect(frameRef).toBeDefined();
    expect(frameRef).toBe(effects.last!.menuRef);
  });

  // M-20261119-051: the window's Optimize for and its Effort are the one shared
  // segmented control (SegmentedChoice), never an older copy drawn beside it
  it("draws Optimize for and Effort on the same shared segmented control", () => {
    const withEffort = signedIn();
    fixture.instances = [{ ...withEffort, capabilities: { ...withEffort.capabilities, effortLevels: ["low", "medium", "high"] } }];
    const onAuto = { ...bot("claude", "claude-opus-5-5"), modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const } };
    const shown = render(onAuto, { windowOnly: true, threadId: undefined });
    const track = (attribute: string) => new RegExp(`<div ${attribute}="" role="radiogroup"[^>]*class="([^"]*)"`).exec(shown.html)?.[1];
    expect(track("data-model-auto-optimize")).toContain(SEGMENT_TRACK);
    expect(track("data-model-auto-optimize")).toBe(track("data-model-effort-menu"));
    expect([...shown.html.matchAll(/role="radio"[^>]*data-model-auto-optimize-option=/g)]).toHaveLength(3);
  });
});

describe("Connected is said once", () => {

  it("has no status badge in the header on a solo server either", () => {
    fixture.instances = [signedIn()];
    expect(menu(open(bot("claude", "claude-opus-5-5")).html)).not.toContain("data-model-status");
  });
});

describe("the organization's allowed model providers", () => {
  const orgFixture = { org: { name: "Example", identity: { kind: "perspicax", issuer: "https://px.example.test" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
  const mine = (instanceId: string, driver: string, signedIn: boolean) => ({
    instanceId, driver, displayName: instanceId, installed: true,
    subscription: { supported: true, signedIn }, myKey: false, orgKey: true, myTurns: signedIn ? "subscription" : "org-key",
  });
  it("2026-10-17: an empty list allows no provider the organization pays for (Perspicax saves none as [])", () => {
    fixture.instances = [signedIn(), codex];
    fixture.org = orgFixture;
    fixture.myEngines = [mine("claude", "claudeAgent", false), mine("codex", "codex", false)];
    fixture.values = [];
    fixture.config = { allowedEngines: [] };
    const opened = open(bot("claude", "claude-opus-5-5"));
    expect(listed(opened)).toEqual([]);
    expect(row(opened, "claude-opus-5-5")).toBeUndefined();
  });

  // 2026-10-18 (owner): "hidden from the Perspicax menu, still visible in a lot
  // of menus": a provider the admin hid is listed nowhere while the
  // organization's key is what runs it. 2026-10-27 (#1098, #1282): the one
  // the person pays for with their own subscription or key stays theirs.

});

// Lot 4 replaces the provider rail, its connection cards and footer with one
// Providers link. Credential persistence/sign-in flows are covered on that page.
describe("the flat model picker", () => {
  const org = { org: { name: "Example", identity: { kind: "perspicax", issuer: "https://px.example.test" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
  const mine = (instanceId: string, myTurns = "org-key") => ({ instanceId, driver: instanceId, displayName: instanceId, installed: true,
    subscription: { supported: true, signedIn: myTurns === "subscription" }, myKey: myTurns === "key", orgKey: myTurns === "org-key", myTurns });
  const ready = () => { fixture.instances = [signedIn(), codex]; };

  it("shows all ready providers at once, without a rail or nested provider menus", () => {
    ready();
    for (const inComposer of [false, true]) {
      fixture.values = [];
      const opened = open(bot("claude", "claude-opus-5-5"), { inComposer });
      expect(row(opened, "claude-opus-5-5")).toBeDefined();
      expect(row(opened, "gpt-5.6")).toBeDefined();
      for (const list of lists(opened)) {
        expect((list.props as { submenus?: boolean }).submenus).not.toBe(true);
      }
      expect(opened.html).not.toContain("data-model-provider-column");
      expect(opened.html).not.toContain("data-model-all");
    }
  });

  it("opens the models window from its single link and closes the picker", () => {
    ready();
    modelWindow.opened.length = 0;
    const forBot = bot("claude", "claude-opus-5-5");
    const opened = open(forBot);
    const links = opened.nodes.filter((node) => node.props["data-model-manage"] !== undefined);
    expect(links).toHaveLength(1);
    expect(opened.html).not.toContain("data-model-add-api-keys");
    expect(opened.html).not.toContain("data-engine-keys-link");
    (links[0]!.props.onClick as () => void)();
    expect(modelWindow.opened).toEqual(["atlas"]);
    expect(render(forBot).html).not.toContain("data-model-menu");
  });

  it.each([signedOut, notFound])("keeps setup reachable through Providers while offering ready models only (%#)", (unready) => {
    fixture.instances = [unready(), codex];
    const opened = open(bot("claude", "claude-opus-5-5"));
    // Menu keeps the model in use with a warning; the models window (its
    // Connect a provider) is how setup stays reachable.
    expect(row(opened, "claude-opus-5-5")?.props).toMatchObject({ current: true, warning: "Not responding" });
    expect(row(opened, "gpt-5.6")).toBeDefined();
    expect(opened.html).toContain("data-model-manage");
    expect(opened.html).not.toContain("data-claude-sign-in");
    expect(opened.html).not.toContain("data-rail-row-action");
  });

  it("keeps scope silent and closes from Escape on the menu", () => {
    ready();
    const forBot = bot("claude", "claude-opus-5-5");
    const opened = open(forBot);
    expect(opened.html).toContain('role="dialog"');
    expect(opened.html).toContain("data-model-menu");
    expect(opened.html).not.toContain("data-model-scope");
    expect(opened.html).not.toContain("Switch it too");
    const frame = opened.nodes.find((node) => node.props["data-model-menu"] !== undefined)!;
    (frame.props.onKeyDown as (event: unknown) => void)({ key: "Escape", defaultPrevented: false, preventDefault: () => {} });
    expect(render(forBot).html).not.toContain("data-model-menu");
  });

  it("changes the bot and all its threads through the same action, from either list", () => {
    ready();
    for (const inComposer of [false, true]) {
      fixture.values = [];
      row(open(bot("claude", "claude-opus-5-5"), { inComposer }), "gpt-5.6").props.onPick();
      expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true, selection: { instanceId: "codex", model: "gpt-5.6" } });
    }
  });

  it("lists ready models without guessing a payer in the menu", () => {
    ready();fixture.org = org;fixture.myEngines = [mine("claude"), mine("codex", "subscription")];
    const forBot = bot("claude", "claude-opus-5-5");
    const opened = open(forBot);
    expect(row(opened, "claude-opus-5-5")).toBeDefined();
    expect(row(opened, "gpt-5.6")).toBeDefined();
    // Payer copy lives in Settings; the menu stays a choice list.
    expect(opened.html).not.toContain("Who pays is confirmed when the turn starts");
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });

  it("keeps a signed-out engine's working local model and the model in use, without an embedded connection form", () => {
    fixture.instances = [claude({ state: "available", authenticated: false }, [...official, localChat])];
    const opened = open(bot("claude", "claude-opus-5-5"));
    expect(row(opened, localChat.id)).toBeDefined();
    expect(row(opened, "claude-opus-5-5")?.props).toMatchObject({ current: true, warning: "Not responding" });
    expect(opened.html).not.toContain("data-claude-sign-in");
  });

  it("keeps a local model through an engine that can run it, with no unavailable alternative", () => {
    const local = { id: "deskab12cddemo::demo-chat", label: "Local Demo Chat", custom: true, local: true };
    fixture.org = org;fixture.myEngines = [mine("claude"), mine("codex")];
    fixture.instances = [{ ...signedIn(), models: { default: official[0]!.id, options: [...official, local] } },
      { ...codex, models: { ...codex.models, options: [...codex.models.options, local] } }];
    const opened = open(bot("claude", "claude-opus-5-5"));
    expect(row(opened, local.id).props.instanceId).toBe("codex");
    expect(row(opened, local.id).props.unavailable).toBeFalsy();
    row(opened, local.id).props.onPick();
    expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ selection: { instanceId: "codex", model: local.id } }));
  });

  it("allows Claude's desktop model when its server speaks Anthropic and hides an unsupported one", () => {
    fixture.org = org;fixture.myEngines = [mine("claude")];
    const supported = { id: "deskab12cddemo::demo-chat", label: "Local Demo Chat", custom: true, local: true, anthropic: true };
    const unsupported = { id: "deskab12cdoffline::demo-backup-chat", label: "Other local", custom: true, local: true };
    fixture.instances = [claude({ state: "available", authenticated: true }, [...official, supported, unsupported])];
    const opened = open(bot("claude", "claude-opus-5-5"));
    expect(row(opened, supported.id)).toBeDefined();expect(row(opened, unsupported.id)).toBeUndefined();
    expect(opened.html).not.toContain("data-model-unavailable");
  });

  it("offers a compatible server's own manual models in an organization", () => {
    fixture.org = org;
    const endpoint: InstanceInfo = { ...codex, instanceId: "compat-lab", displayName: "My endpoint", driverKind: "openai-compat", access: "api",
      models: { default: "my-model", options: [{ id: "my-model", label: "My model", custom: true }] } };
    fixture.myEngines = [mine("compat-lab", "key")];fixture.instances = [endpoint];
    expect(row(open(bot("compat-lab", "my-model")), "my-model")).toBeDefined();
  });

  it.each([false, true])("holds the organization's disabled providers out for an admin or member (%s)", (admin) => {
    ready();fixture.org = { ...org, viewerRole: admin ? "admin" : "member" };fixture.myEngines = [mine("claude"), mine("codex", "subscription")];
    fixture.config = { allowedEngines: ["claude"] };
    const forBot = bot("claude", "claude-opus-5-5");
    for (const inComposer of [false, true]) {
      fixture.values = [];
      expect(row(open(forBot, { inComposer }), "gpt-5.6")).toBeUndefined();
    }
    fixture.values = [];fixture.config = { allowedEngines: ["claude"], ownAccountsOutsideList: true };
    expect(row(open(forBot), "gpt-5.6")).toBeDefined();
  });

  // the move itself, on opening, is ModelPicker.turnedOff.dom.test.ts
  it("offers no disabled model when the current model and favorite are both disabled", () => {
    ready();fixture.config = { myDisabledModels: ["claude/claude-opus-5-5", "claude/claude-sonnet-5"] };
    fixture.storage["sagax.modelFavorites.v1"] = JSON.stringify([["claude", "claude-sonnet-5"]]);
    try {
      const opened = open(bot("claude", "claude-opus-5-5"));
      expect(row(opened, "claude-opus-5-5")).toBeUndefined();
      expect(row(opened, "gpt-5.6")?.props.current).toBe(false);
      expect(row(opened, "claude-sonnet-5")).toBeUndefined();
    } finally { delete fixture.storage["sagax.modelFavorites.v1"]; }
  });

  it("offers Auto first and uses the same bot-wide choice action", () => {
    ready();
    const opened = open(bot("claude", "claude-sonnet-5"));
    expect(lists(opened)[0]!.props.sections[0]!.rows[0]!.kind).toBe("auto");
    row(opened, "auto").props.onPick();
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
      selection: { instanceId: "claude", model: "claude-sonnet-5", auto: true, autoOptimize: "balance" } });
  });

  it("shows Auto's last real pick on the chip; chain status lives in Settings", () => {
    ready();
    const forBot = { ...bot("claude", "claude-sonnet-5"), modelSelection: { instanceId: "claude", model: "claude-sonnet-5", auto: true as const } };
    fixture.bots = [{ ...forBot, tasks: [{ threadId: forBot.threadId, title: "t", createdAt: 1, autoModel: {
      instanceId: "claude", model: "claude-fable-5-1", engineLabel: "Claude", modelLabel: "Fable 5.1", role: "orchestration", tier: "top", reason: "strongest-own", via: "subscription", at: 1,
    } }] }];
    const opened = open(forBot);
    expect(opened.html).toContain("Auto · Fable 5.1");
    expect(opened.html).not.toContain("data-auto-model-status");
    expect(row(opened, "auto").props.current).toBe(true);
  });

  it("does not guess an owner-paid shared bot payer in the menu", () => {
    ready();
    fixture.org = { org: { name: "Example Org", identity: { kind: "perspicax", issuer: "https://px.example.test" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
    fixture.myEngines = [mine("claude")];
    const opened = open({ ...bot("claude", "claude-opus-5-5"), turnPayer: "owner" });
    expect(opened.html).not.toContain("Who pays is confirmed when the turn starts");
    expect(opened.html).not.toContain("paid by the organization");
    expect(opened.html).not.toContain("paid by me");
    expect(row(opened, "claude-opus-5-5")).toBeDefined();
  });

  it("leaves Auto recovery details to Settings (no backup card in the menu)", () => {
    ready();fixture.autoStatus = { auto: false, pick: null, chain: [], excluded: [], backups: [] };
    const opened = open(bot("claude", "claude-opus-5-5"));
    expect(opened.html).not.toContain("No automatic backup is configured");
    expect(opened.html).toContain("data-model-menu");
  });
});


describe("the fast model's switches", () => {
  it("filters disabled local models out of the Auto menu list (fast select lives in Settings)", () => {
    const options = [
      { id: "ds::off-by-me", label: "Off by me", custom: true, local: true },
      { id: "ds::off-by-org", label: "Off by org", custom: true, local: true },
      { id: "ds::ready", label: "Ready fast", custom: true, local: true },
    ];
    fixture.instances = [claude({ state: "available", authenticated: true }, [...official, ...options])];
    fixture.config = { myDisabledModels: ["claude/ds::off-by-me"], disabledModels: ["claude/ds::off-by-org"] };
    const forBot = { ...bot("claude", "claude-opus-5-5"), modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const } };
    const opened = open(forBot);
    expect(opened.html).not.toContain("data-model-fast");
    expect(row(opened, "ds::ready")).toBeDefined();
    expect(row(opened, "ds::off-by-me")).toBeUndefined();
    expect(row(opened, "ds::off-by-org")).toBeUndefined();
  });
});

describe("the composer's mode menu (#4900, #5088)", () => {
  const composerModes = { inComposer: true, modes: true };
  // the mode rows are the model panel's short view (ModelPanel `modes`); Manual is its list
  const modeMenu = async (rendered: ReturnType<typeof render>) => {
    const panel = lists(rendered)[0] as unknown as ReactElement<import("./ModelPanel").ModelPanelProps> | undefined;
    return panel?.props.modes ? { props: panel.props.modes, panel: panel.props } : undefined;
  };
  const onAuto = (mode?: "fast" | "expert" | "heavy") => ({
    ...bot("claude", "claude-opus-5-5"),
    modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const, ...(mode ? { mode } : {}) },
  });

  it("opens the modes in the model panel; Manual is its list, and nothing of the menu is dropped", async () => {
    fixture.instances = [signedIn(), codex];
    const opened = open(onAuto(), composerModes);
    expect(lists(opened)).toHaveLength(1);
    expect(opened.html).toContain("data-model-menu");
    const menu = (await modeMenu(opened))!;
    expect(menu.props.current).toBe("auto");
    // the stars, the effort and Manage models stay on the same panel
    expect(menu.panel.favorites).toBeDefined();
    expect(menu.panel.manage?.onManage).toBeTypeOf("function");
    expect(menu.panel.sections.some((section) => section.rows.some((candidate) => candidate.modelId === "claude-opus-5-5"))).toBe(true);
  });

  it("the chip names the mode, never a model", () => {
    fixture.instances = [signedIn(), codex];
    expect(render(onAuto("expert"), composerModes).html).toMatch(/<span class="truncate">Expert<\/span>/);
    expect(render(onAuto(), composerModes).html).toMatch(/<span class="truncate">Auto<\/span>/);
    // a pinned model keeps its own name
    expect(render(bot("claude", "claude-opus-5-5"), composerModes).html).toMatch(/<span class="truncate">[^<]*Opus 5\.5[^<]*<\/span>/);
  });

  it("a pick writes the mode for the bot and every thread, like a model pick", async () => {
    fixture.instances = [signedIn(), codex];
    const menu = (await modeMenu(open(onAuto(), composerModes)))!;
    menu.props.onPick("heavy");
    expect(fixture.dispatch).toHaveBeenLastCalledWith({
      type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
      selection: { instanceId: "claude", model: "claude-opus-5-5", auto: true, mode: "heavy" },
    });
  });

  it("picking Auto from a mode clears the mode and picking the mode in use does nothing", async () => {
    fixture.instances = [signedIn(), codex];
    const menu = (await modeMenu(open(onAuto("fast"), composerModes)))!;
    menu.props.onPick("fast");
    expect(fixture.dispatch).not.toHaveBeenCalled();
    menu.props.onPick("auto");
    expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
      selection: { instanceId: "claude", model: "claude-opus-5-5", auto: true, autoOptimize: "balance" },
    }));
  });

  it("a model picked by hand checks Custom, the row that names it; its tooltip says the provider too", async () => {
    fixture.instances = [signedIn(), codex];
    const menu = (await modeMenu(open(bot("claude", "claude-opus-5-5"), composerModes)))!;
    expect(menu.props.current).toBeNull();
    expect(menu.props.pinnedLabel).toBe("Opus 5.5");
    expect(menu.props.pinnedTitle).toMatch(/Claude · Opus 5\.5/);
  });

  it("M-20261126-104: under a mode Custom still names the model picked by hand (the one the selection keeps)", async () => {
    fixture.instances = [signedIn(), codex];
    const menu = (await modeMenu(open(onAuto("expert"), composerModes)))!;
    expect(menu.props.current).toBe("expert");
    expect(menu.props.pinnedLabel).toBe("Opus 5.5");
    expect(menu.props.pinnedTitle).toBeUndefined();
  });

  it("shows icons for explicit modes and Custom, with a text-only Auto chip", () => {
    fixture.instances = [signedIn(), codex];
    const glyph = (html: string) => html.match(/<svg[^>]*class="([^"]*)"[^>]*data-composer-model-glyph|<svg[^>]*data-composer-model-glyph[^>]*class="([^"]*)"/)?.slice(1).find(Boolean) ?? "";
    expect(render(onAuto(), composerModes).html).not.toContain("data-composer-model-glyph");
    expect(glyph(render(onAuto("expert"), composerModes).html)).toContain("lucide-brain");
    expect(glyph(render(bot("claude", "claude-opus-5-5"), composerModes).html)).toContain("lucide-sliders-horizontal");
    expect(render(onAuto(), { inComposer: true, modes: false }).html).not.toContain("data-composer-model-glyph");
    expect(render(onAuto(), { contained: true }).html).not.toContain("data-composer-model-glyph");
  });

  it("M-20261126-104: the chat bar's menu is 280 px wide (about 240 in the mockup, wider so Custom names its model whole); the model menu of the other places keeps its width", () => {
    fixture.instances = [signedIn(), codex];
    expect(menu(open(onAuto(), composerModes).html)).toMatch(/^data-model-menu[^>]*style="[^"]*width:280px/);
    fixture.values = [];
    expect(menu(open(onAuto(), { inComposer: true, modes: false }).html)).toMatch(/^data-model-menu[^>]*style="[^"]*width:360px/);
  });

  // D-20261126-017: what the menu's Effort level SENDS under Auto (the panel's onPick is the picker's setEffort;
  // which click calls it with which level is ModelPanel.cascade.dom.test.ts; what a turn then runs is
  // server/index-leaves/autoPickForTurn.mode.test.ts)
  describe("D-20261126-017: under Auto the Effort level the person clicked is written with the selection", () => {
    const levels = () => ({ ...signedIn(), capabilities: { withholdsHostTools: true, effortLevels: ["low", "medium", "high"] } }) as InstanceInfo;
    const sent = () => (vi.mocked(fixture.dispatch).mock.calls.at(-1)![0] as { selection: Record<string, unknown> }).selection;

    it("nothing clicked: the menu is handed no level and nothing is written", async () => {
      fixture.instances = [levels(), codex];
      const shown = (await modeMenu(open(onAuto(), composerModes)))!;
      expect(shown.props.current).toBe("auto");
      expect(shown.panel.effort!.value).toBeUndefined();
      expect(fixture.dispatch).not.toHaveBeenCalled();
    });

    it.each(["low", "medium", "high"] as const)("a level clicked is sent as itself and Auto stays on: %s", async (level) => {
      fixture.instances = [levels(), codex];
      const shown = (await modeMenu(open(onAuto(), composerModes)))!;
      shown.panel.effort!.onPick(level);
      expect(sent()).toEqual({ instanceId: "claude", model: "claude-opus-5-5", auto: true, effort: level });
      // the stored level is the one the menu checks the next time it opens
      fixture.values = [];
      const again = (await modeMenu(open({ ...onAuto(), modelSelection: { ...onAuto().modelSelection, effort: level } }, composerModes)))!;
      expect(again.panel.effort!.value).toBe(level);
    });

    it("the checked level clicked again: no level is sent any more, Auto decides again", async () => {
      fixture.instances = [levels(), codex];
      const chosen = { ...onAuto(), modelSelection: { ...onAuto().modelSelection, effort: "high" as const } };
      const shown = (await modeMenu(open(chosen, composerModes)))!;
      shown.panel.effort!.onPick(undefined);
      expect(sent().auto).toBe(true);
      expect(sent().effort).toBeUndefined();
    });
  });

  it("M-20261126-104: one Effort everywhere: while the bot works the chat bar opens its mode menu, locked but for the effort, never a window of its own", async () => {
    const levels = { ...signedIn(), capabilities: { withholdsHostTools: true, effortLevels: ["low", "high"] } } as InstanceInfo;
    fixture.instances = [levels, codex];
    const working = { ...bot("claude", "claude-opus-5-5"), busy: true };
    const opened = open(working, composerModes);
    expect(opened.html).not.toContain("data-model-busy");
    const shown = (await modeMenu(opened))!;
    expect(shown.panel.disabled).toBe(true);
    expect(opened.html).toMatch(/<button[^>]*disabled=""[^>]*data-mode-row="fast"/);
    expect(opened.html).not.toMatch(/<button[^>]*disabled=""[^>]*data-mode-row="reasoning"/);
    shown.panel.effort!.onPick("high");
    expect(fixture.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "setModel", selection: expect.objectContaining({ model: "claude-opus-5-5", effort: "high" }) }));
    // the other places keep their short menu, which says Effort too
    fixture.values = [];
    const short = open(working, { inComposer: true, modes: false }).html;
    expect(short).toContain("data-model-busy");
    expect(short).toMatch(/data-model-busy.*<span[^>]*>Effort<\/span>/);
  });

  it("hands the menu what each mode runs for this person, from the server's preview", async () => {
    fixture.instances = [signedIn(), codex];
    const resolution = { mode: "expert" as const, pick: { instanceId: "claude", model: "claude-opus-5-5", engineLabel: "Claude", modelLabel: "Claude Opus 5.5" } };
    fixture.autoStatus = { auto: true, pick: null, chain: [], excluded: [], backups: [], modes: { auto: { mode: "auto", pick: null }, fast: { mode: "fast", pick: null }, expert: resolution, heavy: { mode: "heavy", pick: null } } };
    const menu = (await modeMenu(open(onAuto("expert"), composerModes)))!;
    expect(menu.props.resolutions?.expert.pick?.modelLabel).toBe("Claude Opus 5.5");
  });

  it("keeps the model list wherever the menu is not the chat bar's", () => {
    fixture.instances = [signedIn(), codex];
    expect(lists(open(onAuto(), { inComposer: true, modes: false }))).toHaveLength(1);
    fixture.values = [];
    expect(lists(open(onAuto(), { contained: true }))).toHaveLength(1);
  });

  // The product default is the mode menu on every picker that has a bot.
  // This harness still passes modes: false above so the short list stays covered.
  describe("one mode menu on every bot picker", () => {
    const withModes = { modes: true as const };

    it("a bot card and a models-table chip open the same mode menu as the message bar", async () => {
      const claude = signedIn();
      fixture.instances = [{ ...claude, capabilities: { ...claude.capabilities, effortLevels: ["low", "medium", "high"] } }, codex];
      for (const place of [{ contained: true }, { listChip: true }] as const) {
        fixture.values = [];
        const opened = open(onAuto(), { ...withModes, ...place });
        const shown = (await modeMenu(opened))!;
        expect(shown.props.current).toBe("auto");
        expect(opened.html).toContain('data-mode-row="fast"');
        expect(opened.html).toContain('data-mode-row="expert"');
        expect(opened.html).toContain('data-mode-row="heavy"');
        expect(opened.html).toContain('data-mode-row="all"');
        expect(opened.html).toContain('data-mode-row="reasoning"');
      }
    });

    it("the switches window stays Manage models, not a second mode menu", async () => {
      fixture.instances = [signedIn(), codex];
      const opened = render(onAuto(), { ...withModes, windowOnly: true, threadId: undefined });
      expect(opened.html).toContain("data-model-manager");
      expect(await modeMenu(opened)).toBeUndefined();
    });

    it("a shared bot saves this person's mode and does not write the owner's bot", async () => {
      fixture.instances = [signedIn(), codex];
      const shown = (await modeMenu(open(onAuto(), { ...withModes, contained: true, viewerLocal: true })))!;
      shown.props.onPick("expert");
      expect(fixture.dispatch).not.toHaveBeenCalled();
      expect(fixture.api).toHaveBeenCalledWith(
        "/api/me/bot-overrides/atlas",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ mode: "expert", model: null }) }),
      );
    });

    it("the message bar on a shared bot reads this person's mode and writes it back", async () => {
      // The composer hands the picker the bot with the person's override
      // applied (ComposerShell) and viewerLocal, as the bot's card does.
      fixture.instances = [signedIn(), codex];
      const shownBot = {
        ...onAuto("expert"),
        modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const, mode: "expert" as const },
      };
      // read: the menu and the chip carry the person's mode, not a model
      const opened = open(shownBot, { ...composerModes, viewerLocal: true });
      expect((await modeMenu(opened))!.props.current).toBe("expert");
      expect(opened.html).toMatch(/<span class="truncate">Expert<\/span>/);
      // write: the pick saves this person's choice, never the owner's bot
      const shown = (await modeMenu(opened))!;
      shown.props.onPick("heavy");
      expect(fixture.dispatch).not.toHaveBeenCalled();
      expect(fixture.api).toHaveBeenCalledWith(
        "/api/me/bot-overrides/atlas",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ mode: "heavy", model: null }) }),
      );
    });

    it("a mode chosen for several bots is written on each of them", async () => {
      fixture.instances = [signedIn(), codex];
      fixture.bots = [{ id: "scout", threadId: "thread-scout", busy: false }];
      const shown = (await modeMenu(open(onAuto(), { ...withModes, alsoApplyTo: ["scout"] })))!;
      shown.props.onPick("fast");
      const sent = (fixture.dispatch as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0]);
      expect(sent).toEqual(expect.arrayContaining([
        expect.objectContaining({
          type: "setModel", botId: "atlas", threadId: "thread-atlas", updateBotDefault: true,
          selection: { instanceId: "claude", model: "claude-opus-5-5", auto: true, mode: "fast" },
        }),
        expect.objectContaining({
          type: "setModel", botId: "scout", threadId: "thread-scout", updateBotDefault: true,
          selection: { instanceId: "claude", model: "claude-opus-5-5", auto: true, mode: "fast" },
        }),
      ]));
    });
  });
});
