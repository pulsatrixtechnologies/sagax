import { peerAllowKey } from "../../../server/peers/peer-approval-key";
import { myChromeAllowKey } from "../../../server/browser/my-chrome/pilot";
import { providerToolAllowKey } from "../../../server/provider-tool-allow";
import { mcpAllowKey } from "../../../shared/approval-describe";
import { ARTIFACT_DATA_TOOL } from "../../../shared/artifact-data-consent";
import { pluginAgentToolScope } from "../../../shared/plugin-team-tools";
import { loadLocale, setLocale } from "@/lib/i18n";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotEditorStore, useStore, type Bot, type ConfigStatus } from "@/state/store";
import type { useBotSettingsDerived } from "./useBotSettingsDerived";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), mcpError: false, servers: null as null | Array<{ name: string; enabled: boolean }>, config: null as unknown, organization: false }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  useOrgPeople: () => new Map(people.map(person => [person.principalId, person])),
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

const people = ["ada", "ada2"].map((login, i) => ({
  principalId: `pr_12345678-1234-4567-890a-00000000000${i}`, name: "Ada", login,
}));
vi.mock("@/lib/desktop-bridge", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/desktop-bridge")>(),
  useDesktopBridgeStatus: () => ({ devices: [{ kind: "computer", key: "studio pc", name: "Studio PC" }] }),
}));
const hostId = "h_" + "a".repeat(32);
vi.mock("@/lib/host-computers", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/host-computers")>(),
  useHostComputers: () => ({ hosts: [{ hostId, name: "Lab\u202e" + "x".repeat(100) }] }),
}));

describe("lasting bot permissions", () => {
  const id = "12345678-1234-4567-890a-000000000001";
  const grants = people.map(person => peerAllowKey("message_person", person.principalId));
  const desktop = peerAllowKey("use_computer", people[0].principalId + "/studio mac");
  const host = peerAllowKey("use_computer", "host:" + hostId);
  const missing = peerAllowKey("message_person", "pr_abcdef01-1234-4567-890a-000000000002");
  const absentHost = peerAllowKey("use_computer", "host:h_" + "b".repeat(32));
  const keys = [
    mcpAllowKey("mcp__notes__read_notes")!,
    providerToolAllowKey("office", "mcp__docs__list_issues", {})!, ARTIFACT_DATA_TOOL,
    peerAllowKey("ask_bot", id), peerAllowKey("delegate_bot", id), peerAllowKey("post_to_room", id),
    ...grants, desktop, host, absentHost, missing,
    ...(["payment", "send", "delete", "step"] as const).map(kind => myChromeAllowKey(kind, "https://example.org:8443/page")!),
  ];
  const renderGrants = (alwaysAllow: string[]) => renderToStaticMarkup(createElement(FixtureStore, null,
    createElement(AlwaysAllowedCard, { bot: makeBot({ alwaysAllow }), patch: vi.fn() })));
  afterEach(() => { setLocale("en"); });

  const visibleLabel = (key: string) => renderGrants([key]).replace(/<details.*?<\/details>/gs, "").replace(/<[^>]+>/g, "");
  it("distinguishes namesakes and missing recipients", () => {
    expect(visibleLabel(grants[0])).toContain("Ada");
    expect(visibleLabel(grants[1])).toContain("ada2");
    expect(visibleLabel(grants[0])).not.toEqual(visibleLabel(grants[1]));
    expect(visibleLabel(missing)).toMatch(/no longer in the directory.*abcdef01/);
  });
  it("distinguishes missing people even when their identifiers differ only at the end", () => {
    const pair = ["1", "2"].map(end => peerAllowKey("message_person", "pr_abcdef01-1234-4567-890a-00000000000" + end));
    const labels = Array.from(renderGrants(pair).matchAll(/<bdi>(.*?)<\/bdi>/g), match => match[1]);
    expect(new Set(labels).size).toBe(2);
  });

  it("keeps the same desktop label when a similar grant is removed", () => {
    const keys = ["alpha", "beta", "gamma"].map(end => peerAllowKey("use_computer", "local-owner/" + "x".repeat(48) + end));
    const labels = (entries: string[]) => Array.from(renderGrants(entries).matchAll(/<bdi>(.*?)<\/bdi>/g), match => match[1]);
    expect(labels(keys.slice(1))).toEqual(labels(keys).slice(1));
    expect(labels(keys.slice(2))).toEqual(labels(keys).slice(2));
  });

  it("distinguishes the same computer key under different owners", () => {
    const keys = ["pr_abcdef01-a", "pr_abcdef01-b", "pr_abcdef01-cc", "pr_abcdef01-ddd"].map(owner => `use_computer:${owner}/studio`);
    const labels = Array.from(renderGrants(keys).matchAll(/<bdi>(.*?)<\/bdi>/g), match => match[1]);
    expect(new Set(labels).size).toBe(keys.length);
  });

  it("keeps a computer's label when the rule of its twin is removed", () => {
    const labels = (keys: string[]) => Array.from(renderGrants(keys).matchAll(/<bdi>(.*?)<\/bdi>/g), match => match[1]);
    const keys = ["pr_abcdef01-a", "pr_12345678-b"].map(owner => `use_computer:${owner}/studio`);
    expect(labels(keys.slice(0, 1))[0]).toBe(labels(keys)[0]);
  });

  it("uses the registered spelling for the viewer's computer only", () => {
    expect(visibleLabel("use_computer:local-owner/studio pc")).toContain("Studio PC");
    expect(visibleLabel("use_computer:other/studio pc")).not.toContain("Studio PC");
  });

  it("pairs inner quotation marks without changing apostrophes", () => {
    expect(visibleLabel('use_computer:local-owner/Ada’s "Lab"')).toContain("Ada’s ‘Lab’");
  });

  it("distinguishes desktops even with identical truncated names and different lengths", () => {
    const keys = ["a", "bb"].map(end => peerAllowKey("use_computer", people[0].principalId + "/" + "x".repeat(47) + end + "z"));
    const labels = Array.from(renderGrants(keys).matchAll(/<bdi>(.*?)<\/bdi>/g), match => match[1]);
    expect(new Set(labels).size).toBe(2);
  });

  it("names the desktop and isolates a bounded host name", () => {
    expect(visibleLabel(desktop)).toContain("studio mac");
    expect(visibleLabel(host)).toContain("Lab");
    expect(visibleLabel(host)).not.toMatch(/\u202e|x{50}/);
    expect(visibleLabel(absentHost)).toContain("bbbbbbbb");
  });
  it("does not infer deletion from invisible bots or rooms", () => {
    expect(visibleLabel(peerAllowKey("ask_bot", id))).toMatch(/Name unavailable .*12345678/);
    expect(visibleLabel(peerAllowKey("post_to_room", id))).toMatch(/Name unavailable .*12345678/);
  });

  it("keeps ambiguous MCP names whole and supports older tool selectors", () => {
    const ambiguous = mcpAllowKey("mcp__my__notes__read_notes")!;
    expect(visibleLabel(ambiguous)).toContain(ambiguous);
    const selectors = pluginAgentToolScope(["Read", "mcp__mail__send_message"], "grok").scope!.allow!;
    const legacy = selectors.filter(k => k.startsWith("native:") || k.startsWith("mcp:mail:"));
    expect(legacy).toHaveLength(2);
    for (const key of legacy) {
      expect(visibleLabel(key)).toContain("any inputs");
    }
  });

  it.each(["en", "fr"])("describes every writer and keeps the exact key on demand in %s", async lang => {
    await loadLocale(lang);
    expect(visibleLabel(desktop)).toContain(lang === "fr" ? "« \u2068studio mac\u2069 »" : "“\u2068studio mac\u2069”");
    if (lang === "fr") expect(visibleLabel(missing)).toContain("une personne qui ne figure plus dans le répertoire");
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
