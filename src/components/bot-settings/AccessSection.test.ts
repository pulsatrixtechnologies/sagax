import { loadLocale, setLocale } from "@/lib/i18n";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, useStore, type Bot, type ConfigStatus } from "@/state/store";
import type { useBotSettingsDerived } from "./useBotSettingsDerived";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), mcpError: false, servers: null as null | Array<{ name: string; enabled: boolean }>, config: null as unknown, organization: false }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => (fixture.organization ? { org: { identity: { kind: "perspicax" } } } : null),
}));
function FixtureStore({ children }: { children: React.ReactNode }) {
  return createElement(BotEditorStore, { value: useStore(), children });
}

// Publish the same fixture to selector readers as to the existing store mock.
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, config: fixture.config ?? original.initialState.config }, dispatch: fixture.dispatch }) };
});
vi.mock("@/lib/mcp-servers", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/mcp-servers")>(),
  useMcpServers: () => ({ servers: fixture.servers, error: fixture.mcpError, refresh: vi.fn() }),
}));

// DesktopCapabilities reads `window.ogb` at module scope for its context
// default; the src test suite runs under vitest's "node" environment (no
// window), so it must be stubbed the same way SidebarBotListItem.test.ts does.
vi.mock("../DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({ capabilities: { host: { homeDir: undefined } } }),
}));

const { AccessSection, WorkingFolder, AlwaysAllowedCard } = await import("./AccessSection");
const { SettingsSurfaceProvider } = await import("../SettingsPrimitives");

// WorkingFolder (moved into this file) reads window.ogb?.pickFolder directly
// at render time, same "node" environment gap as above: stub per test, the
// way desktop.test.ts and EngineUpdateNotice.test.ts do.
beforeEach(() => { vi.stubGlobal("window", {}); fixture.dispatch.mockReset(); fixture.mcpError = false; fixture.servers = null; fixture.config = null; fixture.organization = false; });
afterEach(() => vi.unstubAllGlobals());

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: "bot-1",
    threadId: "thread-1",
    name: "Scout",
    title: "Scout",
    description: "",
    notifications: false,
    color: "green",
    unread: false,
    modelSelection: { instanceId: "local", model: "test-model" },
    messages: [],
    ...overrides,
  };
}

function makeDerived(overrides: Partial<ReturnType<typeof useBotSettingsDerived>> = {}): ReturnType<typeof useBotSettingsDerived> {
  return {
    patch: vi.fn(),
    engine: undefined,
    canCoordinate: false,
    canUseVps: false,
    canUseBrowser: false,
    desktopBrowser: false,
    browserBlockedOnWindows: false,
    browserFeature: true,
    browserAllowed: true,
    browserEnabled: false,
    browserSelectable: false,
    browserDisabledReason: "The built-in browser needs the Sagax desktop app",
    sectionName: "General",
    currentChief: undefined,
    botRoutines: [],
    activeBotRoutines: 0,
    localSelectable: false,
    localDisabledReason: null,
    activeState: "idle",
    mascotMotion: null,
    ...overrides,
  } as ReturnType<typeof useBotSettingsDerived>;
}

function render(bot: Bot, derived = makeDerived()) {
  return renderToStaticMarkup(
    createElement(FixtureStore, null, createElement(AccessSection, { bot, derived })),
  );
}

describe("an organization member", () => {
  it("hides the section when none of its fields can be saved", () => {
    const markup = render(makeBot(), makeDerived({ canEdit: () => false }));
    expect(markup).toBe("");
  });
});

describe("AccessSection hides the technical cards and the Developer link", () => {
  it("renders neither the Developer cards nor the link", () => {
    const markup = render(makeBot({ alwaysAllow: ["shell.run"] }));
    for (const label of ["Tool selection", "Webhooks", "Always allowed", "Working folder", "Engine tools"]) {
      expect(markup, label).not.toContain(`>${label}<`);
    }
    expect(markup).not.toContain("shell.run");
    expect(markup).not.toContain('data-bot-webhooks=""');
    expect(markup).not.toContain("data-developer-link");
  });
});

describe("AccessSection always-allowed list", () => {
  it("keeps per-bot MCP changes disabled while any task is active", () => {
    fixture.servers = [{ name: "notes", enabled: true }, { name: "offline", enabled: false }];
    const markup = render(makeBot({ busy: true, mcpServers: ["notes"] }));
    expect(markup).toContain('disabled="" aria-label="Let this bot use Notes"');
    expect(markup).toContain('disabled="" aria-label="Let this bot use Offline"');
    expect(markup).toMatch(/<button type="button" disabled=""[^>]*>Use every enabled server<\/button>/);
    expect(markup).toContain("finishes all active tasks");
    expect(markup).toContain("Individual tool approvals depend on the model provider and approval mode.");
    const idle = render(makeBot({ mcpServers: ["notes"] }));
    expect(idle).not.toContain('disabled="" aria-label="Let this bot use Notes"');
    expect(idle).toContain('disabled="" aria-label="Let this bot use Offline"');
    expect(idle).not.toContain("finishes all active tasks");
  });

  it("offers a retry instead of a permanent MCP loading state after a read failure", () => {
    fixture.mcpError = true;
    fixture.servers = [{ name: "notes", enabled: true }];
    const markup = render(makeBot());
    expect(markup).toContain("Could not refresh MCP servers.");
    expect(markup).toContain("Retry");
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('disabled="" aria-label="Let this bot use Notes"');
  });
});

describe("AccessSection Works on", () => {
  const places = (markup: string) => [...markup.matchAll(/>(Auto(?: \(Cloud\))?|Cloud computer|Cloud \(server environment\)|Local VM|This computer|Browser|Off)<\/button>/g)].map((match) => match[1]);
  const FLAGS = [{}, { boatComputer: true }, { vpsComputer: true }, { boatComputer: true, vpsComputer: true }];

  it("does not list Works on: that control is More > Computer", () => {
    expect(places(render(makeBot()))).toEqual([]);
    fixture.config = { cloudHome: true } as Partial<ConfigStatus>;
    expect(places(render(makeBot()))).toEqual([]);
    fixture.config = { features: { boatComputer: true } } as Partial<ConfigStatus>;
    expect(places(render(makeBot()))).toEqual([]);
    expect(render(makeBot())).not.toContain(">Workspace<");
  });

  it("has no Works on and no cloud backend on an organization server", () => {
    fixture.organization = true;
    for (const features of FLAGS) {
      fixture.config = { features } as Partial<ConfigStatus>;
      const markup = render(makeBot());
      expect(places(markup)).toEqual([]);
      expect(markup).not.toContain(">Workspace<");
      expect(markup).not.toContain("Cloud is your server environment.");
      expect(markup).not.toContain("Cloud backend");
    }
  });

  it("explains Auto and cloud computers on a solo server only when a cloud computer can be chosen", () => {
    expect(render(makeBot())).not.toContain("Auto and cloud computers.");
    expect(render(makeBot())).not.toContain("Cloud backend");
    fixture.config = { features: { boatComputer: true } } as Partial<ConfigStatus>;
    const markup = render(makeBot());
    expect(markup).toContain("Auto and cloud computers.");
    expect(markup).toContain("Cloud backend");
  });
});

// The bot's profile page (#2313): the reference look under the plain
// surface. Every card carries its own grey label, nothing is bordered,
// underlined or a primary pill, and "Manage in Plugins" shows once, as the
// MCP servers card's pill.
describe("AccessSection on the profile page (plain surface)", () => {
  const renderPlain = (bot: Bot, derived = makeDerived()) => renderToStaticMarkup(
    createElement(FixtureStore, null, createElement(SettingsSurfaceProvider, { surface: "plain", children: createElement(AccessSection, { bot, derived }) })),
  );
  // HelpTip popovers keep their own outline (a floating surface, not a card).
  const withoutPopovers = (markup: string) => markup.replace(/<div[^>]*popover-surface[\s\S]*?<\/div>/g, "").replace(/<p data-developer-link[\s\S]*?<\/p>/g, "");
  const BORDER = /\bborder(-\[|-border|-hairline|-accent)/;

  it("has no border, no underline and no primary pill", () => {
    fixture.servers = [{ name: "notes", enabled: true }];
    fixture.config = { features: { boatComputer: true } } as Partial<ConfigStatus>;
    const markup = withoutPopovers(renderPlain(makeBot({ alwaysAllow: ["shell.run"] }), makeDerived({ browserSelectable: true })));
    expect(markup).not.toMatch(BORDER);
    expect(markup).not.toContain("underline");
    expect(markup).not.toContain("ui-button-primary");
  });

  it("keeps the plain working-folder field at 18px line height", () => {
    const folder = createElement(WorkingFolder, { bot: makeBot() });
    const plain = renderToStaticMarkup(createElement(SettingsSurfaceProvider, { surface: "plain", children: folder }));
    const bordered = renderToStaticMarkup(folder);
    expect(plain).toMatch(/<input[^>]+class="[^"]*\btext-\[12\.5px\]\/\[18px\]/);
    expect(bordered).toMatch(/<input[^>]+class="[^"]*\btext-\[12\.5px\]"/);
  });

  it("labels every card with its grey label", () => {
    fixture.servers = [{ name: "notes", enabled: true }];
    fixture.config = { features: { boatComputer: true } } as Partial<ConfigStatus>;
    const markup = renderPlain(makeBot());
    for (const label of ["MCP servers", "Background brief", "Cloud backend"]) {
      expect(markup).toContain(`>${label}<`);
    }
  });

  // #2658 (lot 2 of Settings > Developer): the technical cards (working
  // folder, tool selection, webhooks, always-allowed list) left the bot
  // page's Advanced sub-page for Settings > Developer. The editor dialogs
  // (part "all") keep them in their fold.
  it("renders no technical card on the bot page's Advanced sub-page", () => {
    fixture.servers = [{ name: "notes", enabled: true }];
    fixture.config = { features: { boatComputer: true } } as Partial<ConfigStatus>;
    const markup = renderToStaticMarkup(
      createElement(FixtureStore, null, createElement(SettingsSurfaceProvider, { surface: "plain", children: createElement(AccessSection, { bot: makeBot({ alwaysAllow: ["shell.run"] }), derived: makeDerived(), part: "advanced" }) })),
    );
    expect(markup).toContain(">Cloud backend<");
    for (const label of ["Tool selection", "Webhooks", "Always allowed", "Working folder"]) {
      expect(markup, label).not.toContain(`>${label}<`);
    }
    expect(markup).not.toContain("shell.run");
    expect(markup).not.toContain('data-bot-webhooks=""');
  });

  it("gives the cloud start and the awake desk a row id and no hand-set marker", () => {
    fixture.config = { features: { vpsComputer: true } } as Partial<ConfigStatus>;
    const markup = render(makeBot({ cloudBackend: "vps", autoStartVps: true, keepDesktopRunning: true }));
    expect(markup).toContain('data-settings-row="autoStartVps"');
    expect(markup).toContain('data-settings-row="keepDesktopRunning"');
    expect(markup).not.toContain("data-settings-changed");
  });

  it("offers Manage in Plugins exactly once", () => {
    fixture.servers = [{ name: "notes", enabled: true }];
    const markup = renderPlain(makeBot({ mcpServers: ["notes"] }));
    expect(markup.match(/Manage in Connections/g)).toHaveLength(1);
  });
});

describe("lasting bot permissions", () => {
  const keys = [
    "mcp:notes__read_notes", "mcp:mail:send_message", "native:read_file",
    "provider-tool:office:docs:list_items__v2:0123456789abcdef", "ArtifactData",
    "ask_bot:Demo", "delegate_bot:Demo", "post_to_room:Studio", "message_person:Ada", "use_computer:Desk", "use_computer:host:Desk",
    ...["payment", "send", "delete", "step"].map(kind => `my_chrome:${kind}:https://example.org:8443`),
  ];
  const renderGrants = (alwaysAllow: string[]) => renderToStaticMarkup(createElement(FixtureStore, null,
    createElement(AlwaysAllowedCard, { bot: makeBot({ alwaysAllow }), patch: vi.fn() })));
  afterEach(() => { setLocale("en"); });

  it.each(["en", "fr"])("describes every writer and keeps the exact key on demand in %s", async lang => {
    await loadLocale(lang);
    for (const key of keys) {
      const html = renderGrants([key]);
      expect(html, key).toContain(`>${key}</code>`);
      const visible = html.replace(/<details.*?<\/details>/gs, "").replace(/<[^>]+>/g, "");
      if (key === "ArtifactData") expect(visible).toMatch(/(Write to|Écrire dans).*ArtifactData.*routines/i);
      else expect(visible, key).not.toContain(key);
      expect(visible, key).not.toMatch(/unknown|inconnue/i);
      if (key.startsWith("my_chrome:")) expect(visible).toContain("https://example.org:8443");
      if (key.startsWith("provider-tool:")) expect(visible).toMatch(/Office.*config|config.*Office/i);
      if (key.startsWith("mcp:")) expect(visible).toMatch(lang === "fr" ? /tous les paramètres/i : /any inputs/i);
    }
    const future = renderGrants(["future:example"]).replace(/<details.*?<\/details>/gs, "");
    expect(future).toContain("future:example");
    expect(future).toMatch(lang === "fr" ? /inconnue/i : /unknown/i);
  });
});
