import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Bot, InstanceInfo } from "@/state/store";

const fixture = vi.hoisted(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  return { layout: "sagax" as "sagax" | "claude", instances: [] as InstanceInfo[], bots: [] as Bot[], dispatch: vi.fn() as (...args: unknown[]) => void };
});
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: () => {} }));
vi.mock("@/lib/interface-layout", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/interface-layout")>();
  return { ...real, useInterfaceLayout: () => real.INTERFACE_LAYOUTS[fixture.layout] };
});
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

// A bot picker opens the mode menu. Asking the panel for the long list opens
// Custom (the providers beside the menu). The flat segment list keeps its
// cases in ModelPanel.test.ts.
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
      { id: "ollama::demo-chat", label: "qwen", custom: true },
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
  it("opens the mode menu, and Custom lists each provider (#3116, #4329)", () => {
    fixture.instances = [claude(true)];
    const markup = html();
    expect(markup).toContain("data-model-panel");
    expect(markup).toContain('role="radiogroup"');
    for (const mode of ["auto", "fast", "expert", "heavy", "all"]) {
      expect(markup).toContain(`data-mode-row="${mode}"`);
    }
    // Custom is open here: the providers, not the flat segments or their models
    expect(markup).toContain('data-mode-level="providers"');
    expect(markup).toContain('data-model-cascade-provider="anthropic"');
    expect(markup).toContain(">Claude<");
    expect(markup).toContain('data-model-cascade-provider="local"');
    expect(markup).not.toContain('data-model-panel-row="claude\u0000claude-opus"');
    expect(markup).not.toContain("Extra three");
    expect(markup).not.toContain('data-model-panel-fold="more"');
    expect(markup).not.toContain("data-model-panel-segment");
    // never the tool's name, never a harness step
    expect(markup).not.toContain("Claude Code");
    expect(markup).not.toContain("data-model-harness");
    expect(markup).not.toContain("data-model-step");
    expect(markup).not.toContain(">demo-chat<");
    expect(markup).not.toContain('placeholder="Search models"');
  });

  it("names the model on the chip and hides the old catalog chrome", () => {
    fixture.instances = [claude(true)];
    const markup = html();
    expect(markup).toContain("Opus");
    expect(markup).toContain('data-mode-row="auto"');
    expect(markup).not.toContain("data-model-show-more");
    expect(markup).not.toContain('data-model-panel-fold="more"');
    expect(markup).not.toContain("Suggested");
    expect(markup).not.toContain("data-model-effort");
    expect(markup).not.toContain("data-model-add-api-keys");
    expect(markup).not.toContain("data-model-engines-link");
    expect(markup).not.toContain("data-model-local-entry");
    expect(markup).not.toContain("Show all");
  });

  it("leaves the search field off the mode menu, even past eight models", () => {
    const instance = claude(true);
    for (let index = 0; index < 5; index += 1) instance.models.options.push({ id: `claude-more-${index}`, label: `More ${index}` });
    fixture.instances = [instance];
    const markup = html();
    expect(markup).not.toContain('placeholder="Search models"');
    expect(markup).toContain('data-model-cascade-provider="anthropic"');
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

  it("lists this computer under Local beside Custom", () => {
    const instance = claude(true);
    instance.models.options.push({ id: "demoloop::demo-chat-compact", label: "Demo server: Demo Chat", custom: true, local: true, anthropic: true });
    fixture.instances = [instance];
    expect(html()).toContain('data-model-cascade-provider="local"');
    const markup = html(onModel("demoloop::demo-chat-compact"));
    expect(markup).toContain('data-mode-pinned-model');
    expect(markup).toContain("Demo server: Demo Chat");
    expect(markup).not.toContain("data-model-local-entry");
    expect(markup).not.toContain('data-model-panel-segment="computer"');
  });

  it("names a local model on the chip, not its server (2026-10-26)", () => {
    const instance = claude(true);
    // The server and the sharer are a line under the model, one level deeper
    // than Custom's provider list. The chip and Custom's row name the model.
    instance.models.options = instance.models.options.filter((option) => option.id !== "ollama::demo-chat");
    instance.models.options.push(
      { id: "deskstudioabc::Demo-Long-Context-Chat", label: "Demo-Long-Context-Chat", custom: true, local: true, anthropic: true },
      { id: "deskstudioabc::Twin-Model", label: "Twin-Model", server: "Demo studio", custom: true, local: true, anthropic: true },
      { id: "deskstudiocd::Shared-Model-With-A-Long-Name", label: "Shared-Model-With-A-Long-Name", sharedBy: "Ada Nimbus", custom: true, local: true, anthropic: true },
      { id: "deskdemoabc::Twin-Model", label: "Twin-Model", server: ":4100", custom: true, local: true, anthropic: true },
    );
    fixture.instances = [instance];
    const markup = html(onModel("deskstudioabc::Demo-Long-Context-Chat"));
    expect(markup).toContain('data-model-cascade-provider="local"');
    expect(markup).toContain("Demo-Long-Context-Chat");
    expect(markup).not.toContain(":4101:");
    expect(markup).not.toContain("Demo studio");
    const shared = html(onModel("deskstudiocd::Shared-Model-With-A-Long-Name"));
    expect(shared).toContain("Shared-Model-With-A-Long-Name");
    expect(shared).not.toContain("Shared by Ada Nimbus");
    expect(shared).not.toContain("Shared-Model-With-A-Long-Name (Shared by");
    const twin = html(onModel("deskdemoabc::Twin-Model"));
    expect(twin).toContain("Twin-Model");
    expect(twin).not.toContain(":4100");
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
    expect(markup).toContain('data-mode-level="providers"');
    expect(markup).toMatch(/Use Atlas&#x27;s model<\/span><span data-model-panel-description[^>]*>Opus<\/span>/);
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

  it("writes the effort after the model's name where the layout writes both under the box (#10941)", () => {
    fixture.instances = [claude(true)];
    const effort = () => /data-composer-model-effort=""[^>]*>([^<]*)</.exec(renderToStaticMarkup(createElement(ModelPicker, { bot: bot(), inComposer: true })))?.[1];
    expect(effort()).toBeUndefined();
    fixture.layout = "claude";
    try { expect(effort()).toBe("High"); } finally { fixture.layout = "sagax"; }
  });
});
