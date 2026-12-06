import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Bot, InstanceInfo } from "@/state/store";

const fixture = vi.hoisted(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  return { instances: [] as InstanceInfo[], bots: [] as Bot[], dispatch: vi.fn() as (...args: unknown[]) => void };
});
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: () => {} }));
vi.mock("./MenuMotion", () => ({ useMenuMotion: () => ({ shown: true, closing: false, className: "", exitProps: {} }) }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  useStore: () => ({
    state: { instances: fixture.instances, modelVariantSessions: {}, bots: fixture.bots },
    dispatch: fixture.dispatch,
    refreshInstances: vi.fn(),
    refreshModels: vi.fn(),
  }),
}));

// These cases cover the long list ("All models"); the short menu has its own cases in ModelPanel.test.ts.
vi.mock("./ModelPanel", async (importOriginal) => {
  const real = await importOriginal<typeof import("./ModelPanel")>();
  return { ...real, ModelPanel: function ModelPanel(props: import("./ModelPanel").ModelPanelProps) { return real.ModelPanel({ ...props, view: "all" }); } };
});

const { ModelPicker } = await import("./ModelPicker");
afterAll(() => vi.unstubAllGlobals());

const claude = (authenticated: boolean): InstanceInfo => ({
  instanceId: "claude",
  driverKind: "claudeAgent",
  displayName: "Claude",
  access: "subscription",
  snapshot: { state: "available", version: "2.1.300", authenticated },
  models: {
    default: "claude-opus",
    options: [
      { id: "claude-opus", label: "Opus" },
      { id: "claude-sonnet", label: "Sonnet" },
      { id: "claude-haiku", label: "Haiku" },
      { id: "claude-extra-1", label: "Extra one" },
      { id: "claude-extra-2", label: "Extra two" },
      { id: "claude-extra-3", label: "Extra three" },
      { id: "ollama::qwen", label: "qwen", custom: true },
    ],
  },
  install: {
    command: { darwin: "npm i", linux: "npm i", win32: "npm i" },
    signInCommand: "claude",
  },
  authentication: { method: "paste-code", signOut: true },
  capabilities: { effortLevels: ["low", "high"], withholdsHostTools: true },
});

function bot(): Bot {
  return {
    id: "atlas", threadId: "thread-atlas", name: "Atlas", title: "", description: "",
    notifications: true, color: "green", unread: false,
    modelSelection: { instanceId: "claude", model: "claude-opus", effort: "high" },
    messages: [],
  };
}

const html = (forBot: Bot = bot()) => renderToStaticMarkup(createElement(ModelPicker, { bot: forBot }));
/** The bot on one of this computer's models: the panel opens on that provider. */
const onModel = (model: string): Bot => ({ ...bot(), modelSelection: { instanceId: "claude", model } });

describe("model picker in Simple mode", () => {
  it("opens as the reference's panel: the providers as segments, the current provider's models (#3116, #4329)", () => {
    fixture.instances = [claude(true)];
    const markup = html();
    expect(markup).toContain("data-model-panel");
    expect(markup).toContain('role="radiogroup"');
    // every provider is a segment; the current one shows its name
    expect(markup).toContain('data-model-provider="anthropic"');
    expect(markup).toContain(">Claude<");
    // the models of the provider in use, flat, in one list (no submenu, no step)
    expect(markup).toContain('data-model-panel-row="claude\u0000claude-opus"');
    // six models: the first three, the rest under "Show 3 more" (the model in use is never folded away)
    expect(markup).not.toContain("Extra three");
    expect(markup).toContain('data-model-panel-fold="more"');
    expect(markup).toContain("Show 3 more");
    // never the tool's name, never a harness step
    expect(markup).not.toContain("Claude Code");
    expect(markup).not.toContain("data-model-harness");
    expect(markup).not.toContain("data-model-step");
    // the custom ollama model sits under This computer, one segment away
    expect(markup).toContain('data-model-provider="computer"');
    expect(markup).not.toContain(">qwen<");
    // six models: no search field yet
    expect(markup).not.toContain('placeholder="Search models"');
  });

  it("keeps the model list and hides effort, catalog chrome and settings links", () => {
    fixture.instances = [claude(true)];
    const markup = html();
    expect(markup).toContain("Opus");
    expect(markup).not.toContain("data-model-show-more");
    expect(markup).toContain('data-model-panel-fold="more"');
    expect(markup).not.toContain("Suggested");
    expect(markup).not.toContain("data-model-effort");
    expect(markup).not.toContain("data-model-add-api-keys");
    expect(markup).not.toContain("data-model-engines-link");
    expect(markup).not.toContain("data-model-local-entry");
    expect(markup).not.toContain("Show all");
  });

  it("puts a search field over a provider with more than eight models", () => {
    const instance = claude(true);
    for (let index = 0; index < 5; index += 1) instance.models.options.push({ id: `claude-more-${index}`, label: `More ${index}` });
    fixture.instances = [instance];
    expect(html()).toContain('placeholder="Search models"');
  });

  it("labels the composer chip with the effort, as in Advanced", () => {
    fixture.instances = [claude(true)];
    const markup = renderToStaticMarkup(createElement(ModelPicker, { bot: bot(), inComposer: true }));
    // M-20261204-023: the chip names the model and its effort only; #4329:
    // its tooltip names the provider, never the tool
    expect(markup).toMatch(/<span class="truncate">Opus High<\/span>/);
    expect(markup).toMatch(/data-tour="model"[^>]*title="Claude · Opus High/);
  });

  it("M-20261204-023: the chip names the model only; the account it runs on is in its tooltip", () => {
    const account = (instanceId: string, email: string): InstanceInfo => ({
      ...claude(true), instanceId, displayName: email,
      snapshot: { state: "available", version: "2.1.300", authenticated: true, account: { email } },
    } as InstanceInfo);
    fixture.instances = [account("claude-personal", "ada@example.test"), account("claude-team", "ada.team@example.test")];
    const onTeam: Bot = { ...bot(), modelSelection: { instanceId: "claude-team", model: "claude-opus", effort: "high" } };
    const markup = renderToStaticMarkup(createElement(ModelPicker, { bot: onTeam, inComposer: true }));
    const chip = /<button data-tour="model"[^>]*>/.exec(markup)?.[0] ?? "";
    expect(markup).toMatch(/<span class="truncate">Opus High<\/span>/);
    expect(chip).toContain('title="Claude · Opus High · ada.team@example.test');
    expect(markup).not.toMatch(/<span class="truncate">[^<]*example\.test/);
  });

  it("lists local models under This computer in Simple too", () => {
    const instance = claude(true);
    instance.models.options.push({ id: "dwarfstar::qwen3.8-flash-next-chat", label: "DwarfStar: Qwen3.8 Flash Next", custom: true, local: true, anthropic: true });
    fixture.instances = [instance];
    expect(html()).toContain('data-model-provider="computer"');
    const markup = html(onModel("dwarfstar::qwen3.8-flash-next-chat"));
    expect(markup).toContain('data-model-panel-segment="computer"');
    expect(markup).toContain("DwarfStar: Qwen3.8 Flash Next");
    expect(markup).not.toContain("data-model-local-entry");
  });

  it("shows a local model by its name alone, with the server only when a name is duplicated (2026-10-26)", () => {
    const instance = claude(true);
    // Keep the Local group at 4 models so the preview (#2181) still shows the
    // duplicate-name and shared-by cases without needing Show more.
    instance.models.options = instance.models.options.filter((option) => option.id !== "ollama::qwen");
    instance.models.options.push(
      { id: "desk8000abc::Ornith-1.5-122B-oQ4e-mtp", label: "Ornith-1.5-122B-oQ4e-mtp", custom: true, local: true, anthropic: true },
      { id: "desk8000abc::Twin-Model", label: "Twin-Model", server: "oMLX", custom: true, local: true, anthropic: true },
      { id: "desk8000cd::Shared-Model-With-A-Long-Name", label: "Shared-Model-With-A-Long-Name", sharedBy: "Camille Tremblay", custom: true, local: true, anthropic: true },
      { id: "desk8002abc::Twin-Model", label: "Twin-Model", server: ":8002", custom: true, local: true, anthropic: true },
    );
    fixture.instances = [instance];
    // the list shows its first three rows and the model in use; each case puts the row it reads in use
    const markup = html(onModel("desk8000abc::Ornith-1.5-122B-oQ4e-mtp"));
    expect(markup).toContain("Ornith-1.5-122B-oQ4e-mtp");
    expect(markup).not.toContain(":8000:");
    expect(markup).toContain("oMLX");
    // who shares it: its own label beside the whole name, not appended to it
    const shared = html(onModel("desk8000cd::Shared-Model-With-A-Long-Name"));
    expect(shared).toMatch(/Shared-Model-With-A-Long-Name<\/span><\/span><span data-model-panel-description[^>]*>Shared by Camille Tremblay</s);
    expect(shared).not.toContain("Shared-Model-With-A-Long-Name (Shared by");
    expect(html(onModel("desk8002abc::Twin-Model"))).toContain(":8002");
    // the full technical id stays in the tooltip
    expect(markup).toContain("desk8000abc::Ornith-1.5-122B-oQ4e-mtp");
  });

  it("links to the models window, which connects a provider (#2963)", () => {
    fixture.instances = [claude(false)];
    const markup = html();
    expect(markup).toContain("data-model-manage");
    expect(markup).toContain("Manage models");
    expect(markup).not.toContain("data-claude-sign-in");
    expect(markup).not.toContain("data-model-add-api-keys");
    expect(markup).not.toContain("data-model-engines-link");
  });
});

describe("a thread's picker and its bot's model", () => {
  const opus = { instanceId: "claude", model: "claude-opus" };
  const haiku = { instanceId: "claude", model: "claude-haiku" };
  /** The bot as the store holds it (its model is Opus), and the thread's view of it. */
  function scout(threadModel: typeof opus | null): Bot {
    const profile: Bot = { ...bot(), modelSelection: opus, tasks: [
      { threadId: "thread-atlas", title: "This one", createdAt: 1, modelSelection: threadModel ?? opus, followsBotModel: threadModel === null },
    ] };
    fixture.bots = [profile];
    return { ...profile, modelSelection: threadModel ?? opus };
  }
  const threadPicker = (forBot: Bot) => renderToStaticMarkup(createElement(ModelPicker, { bot: forBot, threadId: "thread-atlas" }));

  /** The "<bot>'s model" row of the menu's list, as markup. */
  const followRow = (markup: string) => {
    const menu = markup.slice(markup.indexOf("data-model-menu"));
    return /<button[^>]*data-follow-bot-model="true"[^>]*>/.exec(menu)?.[0] ?? "";
  };

  it("offers the bot's model to a thread on its own", () => {
    fixture.instances = [claude(true)];
    const markup = threadPicker(scout(haiku));
    expect(markup).toContain("Use Atlas&#x27;s model");
    expect(markup).toMatch(/Use Atlas&#x27;s model<\/span><\/span><span data-model-panel-description[^>]*>Opus<\/span>/);
    expect(followRow(markup)).toContain('aria-checked="false"');
  });

  it("shows a thread that follows its bot as following, and says so in the chip's tooltip", () => {
    fixture.instances = [claude(true)];
    const markup = threadPicker(scout(null));
    expect(followRow(markup)).toContain('aria-checked="true"');
    expect(markup).toContain("Uses Atlas&#x27;s model");
  });

  it("offers nothing a server too old to say whether a thread follows its bot could not do", () => {
    fixture.instances = [claude(true)];
    fixture.bots = [];
    expect(threadPicker(bot())).not.toContain("data-follow-bot-model");
  });
});
