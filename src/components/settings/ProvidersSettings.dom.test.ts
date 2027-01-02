// @vitest-environment happy-dom
// Settings > Providers after #4329 lot 1 (the owner 2026-11-14: "You select a
// provider, you log in, done"): one short list, one row per provider, a
// second account as a second line with its own button, no group that
// unfolds; a row opens the provider's page (Accounts, Runs with, Models,
// Advanced). No address and no tool name outside Advanced. Add a provider is
// one list then one step. Still: no organization band, no row the
// organization pays for, Other services and Providers' own Advanced.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const visibility = vi.hoisted(() => ({ providerAdvanced: false }));
vi.mock("./provider-settings-visibility", async (original) => ({
  ...await original<typeof import("./provider-settings-visibility")>(),
  get SHOW_PROVIDER_ADVANCED() { return visibility.providerAdvanced; },
}));

import type { InstanceInfo } from "@/state/store";
import type { MyEngine } from "@/lib/perspicax-org";
import { setLocale } from "@/lib/i18n";
import { XAI_GROUP_LABEL } from "../../../shared/model-provider";
import { providerCatalog, type CatalogInstance } from "../../../shared/provider-catalog";
import type { AnnouncedModels } from "../../../shared/local-model-engines";
import { createMemberInstanceView } from "../../../server/index-leaves/memberInstanceView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  org: null as null | { org: { name: string; identity: { kind: "perspicax"; issuer: string } } },
  mine: null as null | MyEngine[],
  /** M-20261215-004: the accounts the person took off their own list */
  removed: [] as import("@/lib/perspicax-org").RemovedAccount[],
  config: {} as Record<string, unknown>,
  instances: [] as InstanceInfo[],
  bots: [] as import("@/state/store").Bot[],
  dispatch: vi.fn(),
  local: { expose: false, share: false, connected: false, endpoints: [], published: [], probes: [] } as Record<string, unknown>,
  piServers: [] as unknown[],
  keys: [] as { provider: string; last4: string | null }[],
  accountsDown: false,
  harnessByProvider: {} as Record<string, string>,
  /** #4415: the answers of one test (a sign-in's verbs, a refused removal) */
  answer: null as null | ((path: string, init?: RequestInit) => unknown),
  contextByProvider: {} as Record<string, number>,
  /** 2026-11-18: where each bot on an account goes (GET .../moves) */
  moves: { moves: [], noEngine: false } as { moves: Array<{ botId: string; name: string; via: string; engine?: string }>; defaultModel?: { via: string; engine?: string }; noEngine: boolean },
  /** #5742: what the server's own list is given beside the fixture's engines and keys */
  computer: null as null | AnnouncedModels,
  /** D-20261215-026: what the computer's probes saw of Ollama, as the served list is given it */
  ollama: null as null | { hostIds: string[]; responded: boolean; uses?: AnnouncedModels },
  orgMeansForMembers: false,
  /** #6870: GET /api/plan-usage, the plan report the app already reads */
  plans: { providers: [] } as import("@/lib/plan-usage").PlanUsageReport,
  /** #6870: how many times GET /api/plan-usage was read (zero extra reads) */
  planReads: 0,
}));

/** The served list from the fixture: its engines, the person's keys, the
 * installation's voice keys (config `tts.keys`), who pays (myTurns). */
const servedCatalog = () => {
  const voice = (fixture.config as { tts?: { keys?: Record<string, boolean> } }).tts?.keys ?? {};
  return providerCatalog({
    instances: fixture.instances as unknown as CatalogInstance[], place: fixture.org ? "organization" : "solo", keys: fixture.keys.map((key) => key.provider),
    installationKeys: Object.keys(voice).filter((vendor) => voice[vendor]),
    turns: (instanceId) => fixture.mine?.find((engine) => engine.instanceId === instanceId)?.myTurns,
    computer: fixture.computer, orgMeansForMembers: fixture.orgMeansForMembers,
    ollama: fixture.ollama,
  });
};

const answers = (path: string, init?: RequestInit): unknown => {
  const own = fixture.answer?.(path, init);
  if (own !== undefined) return own;
  if (path === "/api/me/models/tool-tests") return {};
  if (path === "/api/me/models") {
    const body = JSON.parse(String(init?.body ?? "{}")) as { disabledModels?: string[]; harnessByProvider?: Record<string, string>; contextByProvider?: Record<string, number> };
    if (body.harnessByProvider) fixture.harnessByProvider = { ...fixture.harnessByProvider, ...body.harnessByProvider };
    if (body.contextByProvider) fixture.contextByProvider = { ...fixture.contextByProvider, ...body.contextByProvider };
    return { mine: body.disabledModels ?? [], harnessByProvider: fixture.harnessByProvider, contextByProvider: fixture.contextByProvider };
  }
  if (path.endsWith("/moves")) return fixture.moves;
  if (path.startsWith("/api/instances/")) return { instances: fixture.instances };
  if (/^\/api\/me\/engines\/[^/]+\/name$/.test(path)) return { ok: true };
  if (path === "/api/me/credential-serves") {
    return {
      organization: Boolean(fixture.org),
      aspects: [
        { aspect: "text", forms: [{ form: "personal-account", via: "subscription", rank: 1, state: "active" }] },
        { aspect: "image", forms: [{ form: "personal-account", via: "grok-account", rank: 1, state: "active" }] },
        { aspect: "realtime", forms: [{ form: "personal-account", via: "grok-account", rank: 1, state: "active" }] },
        { aspect: "speech", forms: [{ form: "personal-account", via: "grok-account", rank: 1, state: "active" }] },
        { aspect: "phone", forms: [{ form: "personal-account", via: "grok-account", rank: 1, state: "active" }] },
        { aspect: "connector", forms: [{ form: "personal-account", via: "subscription", rank: 1, state: "active" }] },
      ],
    };
  }
  if (path === "/api/me/providers") {
    if (fixture.accountsDown) throw new Error("personal keys unreachable");
    return { keys: fixture.keys, servers: [] };
  }
  if (path === "/api/me/local-models") return fixture.local;
  // #6870: the plan report the app reads elsewhere (Settings > Usage)
  if (path === "/api/plan-usage" || path === "/api/plan-usage?refresh=1") { fixture.planReads += 1; return fixture.plans; }
  // #5742: the served provider list, built as the server builds it
  if (path === "/api/me/providers/catalog") return servedCatalog();
  if (path === "/api/me/pi-model-servers") return { servers: fixture.piServers };
  if (path.startsWith("/api/me/pi-model-servers/")) return {};
  if (path.startsWith("/api/me/providers/")) return { keys: [], servers: [] };
  throw new Error(`no answer for ${path}`);
};

vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  const state = () => ({ instances: fixture.instances, bots: fixture.bots, selectedId: fixture.bots[0]?.id, groups: [], config: fixture.config });
  return {
    ...actual,
    api: vi.fn(async (path: string, init?: RequestInit) => answers(path, init)),
    useStore: () => ({ state: state(), dispatch: fixture.dispatch, refreshInstances: vi.fn(), refreshModels: vi.fn() }),
    useStoreOptional: () => ({ state: state(), dispatch: fixture.dispatch }),
  };
});
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => fixture.org,
  useMyEngines: () => fixture.mine,
  removedAccountsOf: () => fixture.removed,
}));
vi.mock("@/lib/desktop-local-models", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/desktop-local-models")>(),
  loadLocalModels: vi.fn(async () => fixture.local),
  saveLocalModels: vi.fn(async () => fixture.local),
}));
// #4415: the vendor's sign-in page a browser sign-in opens at once
const opened = vi.hoisted(() => ({ links: [] as string[] }));
vi.mock("@/lib/app-links", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/app-links")>(),
  openExternalLink: vi.fn(async (url: string) => { opened.links.push(url); }),
}));
vi.mock("../DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: {} }) }));
vi.mock("../HarnessConnectorsSection", () => ({ HarnessConnectorsSection: () => createElement("div", { "data-harness-connectors": "" }) }));

const { ProvidersSettings, addChoices } = await import("./ProvidersSettings");
const { PlanReports, createPlanReports } = await import("@/state/plan-reports");
const { PlanUsage } = await import("../PlanUsage");
const { usePlanRows } = await import("../ChatUsageNotices");
let reports: ReturnType<typeof createPlanReports>;
function Meter() {
  usePlanRows();
  return null;
}
const { api: apiMock } = await import("@/state/store");
const { forgetContextDefaults } = await import("@/lib/context-size");
const apiCalls = (method: string) => vi.mocked(apiMock).mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === method).map(([path, init]) => [path, (init as RequestInit).body ?? null]);
const { ProviderPage } = await import("./ProviderPage");
const { ConfirmProvider } = await import("../ConfirmProvider");
const { resetSettingsCards, requestSettingsCard } = await import("../SettingsPrimitives");

let host: HTMLDivElement;
let root: Root;

async function settle() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}
async function render(element: Parameters<Root["render"]>[0] = createElement(ProvidersSettings)) {
  await act(async () => { root.render(createElement(PlanReports.Provider, { value: reports }, element)); });
  await settle();
  return host;
}
// the app's one confirmation (Remove and Sign out read it, 2026-11-18)
const page = (providerId: string) => render(createElement(ConfirmProvider, null, createElement(ProviderPage, { providerId })));
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const confirmDialog = () => click(document.querySelector('[data-confirm-action]'));
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); await settle(); };
/** What the person reads without opening anything: hidden blocks left out. */
function visibleText(node: Element): string {
  if ((node as HTMLElement).hidden) return "";
  return [...node.childNodes].map((child) => child.nodeType === Node.TEXT_NODE ? child.textContent ?? "" : child instanceof Element ? visibleText(child) : "").join(" ");
}

const instance = (instanceId: string, driverKind: string, displayName: string, over: Partial<InstanceInfo> = {}): InstanceInfo => ({
  instanceId, driverKind, displayName, access: "api", cliDefault: instanceId,
  snapshot: { state: "available", authenticated: true },
  models: { default: `${instanceId}-1`, options: [{ id: `${instanceId}-1`, label: `${displayName} One` }, { id: `${instanceId}-2`, label: `${displayName} Two` }] },
  ...over,
} as InstanceInfo);
const mine = (instanceId: string, driver: string, displayName: string, over: Partial<MyEngine> = {}): MyEngine => ({
  instanceId, driver, displayName, installed: true, subscription: { supported: false, signedIn: false }, myKey: false, orgKey: false, myTurns: "none", ...over,
});
const ORG = { org: { name: "Example", identity: { kind: "perspicax" as const, issuer: "https://px.example.test" } } };
const TOOL_NAMES = ["Codex", "Claude Code", "Grok", "Gemini CLI", "OpenAI-compatible"];

beforeEach(() => {
  visibility.providerAdvanced = false;
  setLocale("en");
  resetSettingsCards();
  fixture.org = null;
  fixture.mine = null;
  fixture.removed = [];
  fixture.config = { viewer: { operator: true, role: "admin" } };
  fixture.instances = [];
  fixture.dispatch = vi.fn();
  fixture.local = { expose: false, share: false, connected: false, endpoints: [], published: [], probes: [] };
  fixture.piServers = [];
  fixture.keys = [];
  fixture.accountsDown = false;
  fixture.harnessByProvider = {};
  fixture.answer = null;
  fixture.contextByProvider = {};
  fixture.moves = { moves: [], noEngine: false };
  fixture.computer = null;
  fixture.ollama = null;
  fixture.orgMeansForMembers = false;
  fixture.plans = { providers: [] };
  fixture.bots = [];
  fixture.planReads = 0;
  // #6870: the app's shared plan report starts unread in each test, as at launch
  reports = createPlanReports();
  forgetContextDefaults();
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Settings > Providers: the short list (#4329 B1)", () => {
  it("draws Other services directly and keeps the Advanced models row in Accounts after Add a provider", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    await render();
    expect(host.querySelector("[data-settings-intro]")).toBeNull();
    expect(host.querySelector("[data-providers-org-band]")).toBeNull();
    const row = host.querySelector<HTMLElement>('[data-provider="mistral"]')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain("Mistral");
    expect(row.querySelector("[data-provider-summary]")!.textContent).toBe("Connected");
    expect(row.querySelectorAll("[data-provider-action]"), "a connected provider carries no button").toHaveLength(0);
    const services = host.querySelector('[data-settings-card="providers.services"]')!;
    expect(services.textContent).toContain("Web search");
    expect(services.querySelector('[data-settings-card="connections.image"]'), "image generation editable in solo").not.toBeNull();
    expect(host.querySelector('[data-settings-card="providers.advanced"]')).toBeNull();
    expect(host.querySelector('[data-settings-group="providers-cloud-agents"]')).toBeNull();
    const add = host.querySelector<HTMLElement>('[data-settings-card="providers.list"] [data-add-provider-row] [data-add-provider-open]')!;
    expect(add.className, "a row of the list, not a pill of another kind").not.toContain("ui-button");
    expect(add.className).toContain("rounded-2xl");
    expect(add.className).toContain("min-h-16");
    expect(add.textContent).toBe("Add a provider");
    expect(row.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const models = host.querySelector<HTMLElement>('[data-settings-card="providers.list"] [data-models-page-open]')!;
    expect(models.textContent).toContain("Advanced");
    // On a phone the summary is the only explanation of what Advanced opens.
    const summary = models.querySelector(".text-ink-secondary:not([aria-hidden])");
    expect(summary?.textContent).toContain("Fast");
    expect(summary?.classList.contains("truncate")).toBe(false);
    expect(add.compareDocumentPosition(models) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the old Model servers for pi card is gone from the page: each server is a row
    expect(host.querySelector('[data-settings-card="providers.modelServers"]')).toBeNull();
  });

  it("draws a provider with two accounts as ONE row: one target, one summary, no second line, no Sign out (#4376)", async () => {
    fixture.instances = [
      instance("claude", "claudeAgent", "Claude Code", { access: "subscription", authentication: { method: "browser" as const, signOut: true }, snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } }),
      instance("claude-work", "claudeAgent", "Claude work", { access: "subscription", authentication: { method: "browser" as const, signOut: true }, snapshot: { state: "available", authenticated: true, account: { email: "ada.work@example.com" } } }),
    ];
    await render();
    // #8614: this computer keeps its own row whatever its state; the account
    // test is about the account row, so it reads that one.
    const rows = host.querySelectorAll<HTMLElement>('[data-provider]:not([data-provider="computer"])');
    expect(rows).toHaveLength(1);
    const claude = rows[0]!;
    expect(claude.textContent).toContain("Claude");
    expect(claude.querySelector("[data-provider-summary]")!.textContent).toBe("2 accounts connected");
    expect(claude.querySelectorAll("[data-provider-line], [data-provider-line-row]"), "no second line").toHaveLength(0);
    expect(claude.querySelectorAll("[data-provider-action]"), "signing out is on the page").toHaveLength(0);
    expect(claude.querySelectorAll("button"), "one target").toHaveLength(1);
    expect(claude.textContent).not.toContain("ada@example.com");
    // the target spans the whole row, under the words; the hover belongs to the whole row
    const open = claude.querySelector<HTMLElement>("[data-provider-open]")!;
    expect(open.className).toContain("absolute inset-0");
    expect(open.getAttribute("aria-label")).toBe("Claude, 2 accounts connected");
    expect(claude.querySelector<HTMLElement>("[data-provider-row-body]")!.className).toContain("pointer-events-none");
    expect(claude.className).toContain("hover:bg-ink/[0.05]");
    expect(claude.querySelector("[aria-expanded]"), "no disclosure").toBeNull();
  });

  it("reads the account's plan on its own line, in English and in French, and keeps the list's words for the provider (#6870, #6870 review)", async () => {
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription" })];
    fixture.plans = { providers: [{ id: "claude", name: "Claude", driver: "claude", plan: "max_20x", ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude" }] };
    await render(createElement(PlanUsage));
    expect(fixture.planReads).toBe(1);
    await render();
    // the list's row keeps today's words: the plan belongs to the account's line
    expect(host.querySelector('[data-provider="anthropic"] [data-provider-summary]')!.textContent).toBe("Connected");
    await click(host.querySelector('[data-provider="anthropic"] [data-provider-open]'));
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "providers", subPage: "providers.provider:anthropic" });
    await page("anthropic");
    expect(host.querySelector('[data-provider-line="account:claude"] [data-provider-account-line]')!.textContent).toBe("Connected · Max 20x");
    setLocale("fr");
    await page("anthropic");
    expect(host.querySelector('[data-provider-line="account:claude"] [data-provider-account-line]')!.textContent).toBe("Connecté · Max 20x");
    // re-rendering the open list (an update re-renders) never opens another
    // request: the page's renders are not one request each
    await render();
    expect(fixture.planReads).toBe(1);
  });

  it("never reads the plan report itself: the app shares what it already loaded (#6870 review)", async () => {
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription" })];
    fixture.plans = { providers: [{ id: "claude", name: "Claude", driver: "claude", plan: "max_20x", ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude" }] };
    // The old assertion allowed Providers to fetch once. Only the existing
    // meter may read, even on a cold open, a rerender or a remount (#6870).
    await render();
    await page("anthropic");
    expect(fixture.planReads).toBe(0);
    await render(createElement(Meter));
    expect(fixture.planReads).toBe(1);
    await page("anthropic");
    const status = () => host.querySelector("[data-provider-account-line]")!.textContent;
    expect(status()).toBe("Connected · Max 20x");
    setLocale("fr");
    await page("anthropic");
    expect(status()).toBe("Connecté · Max 20x");
    act(() => root.unmount());
    root = createRoot(host);
    await render();
    await page("anthropic");
    expect(status()).toBe("Connecté · Max 20x");
    expect(fixture.planReads).toBe(1);
    reports = createPlanReports();
    await page("anthropic");
    expect(status(), "another viewer with the same instance id").toBe("Connecté");
    expect(fixture.planReads).toBe(1);
  });

  it("keeps today's words when the provider reports no plan (#6870)", async () => {
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription" })];
    fixture.plans = { providers: [{ id: "claude", name: "Claude", driver: "claude", plan: null, ok: true, error: null, state: "windows", access: "subscription", instanceId: "claude" }] };
    reports.publish(fixture.plans);
    await render();
    expect(host.querySelector('[data-provider="anthropic"] [data-provider-summary]')!.textContent).toBe("Connected");
  });

  it("shows OpenAI once for its two sign-ins, the xAI group under the owner's label, and no tool name or address on the first level", async () => {
    fixture.instances = [
      instance("codex", "codex", "Codex", { access: "subscription" }),
      instance("chatgpt", "codex", "ChatGPT plan", { access: "subscription" }),
      instance("grok", "grokAgent", "Grok", { access: "subscription" }),
      instance("compat-lab", "openai-compat", "Lab", { access: "custom" }),
    ];
    fixture.config = { viewer: { operator: true, role: "admin" }, openaiCompatServers: [{ instanceId: "compat-lab", name: "Home server", url: "https://lab.example.test/v1", configured: true }] };
    await render();
    const list = host.querySelector<HTMLElement>("[data-providers-active]")!;
    // #8614: this computer's own row closes the list whatever its state.
    expect([...list.querySelectorAll("[data-provider]")].map((row) => row.getAttribute("data-provider"))).toEqual(["openai", "xai", "server:compat-lab", "computer"]);
    expect(list.querySelector('[data-provider="xai"]')!.textContent).toContain(XAI_GROUP_LABEL);
    const text = visibleText(list);
    for (const name of TOOL_NAMES) expect(text, name).not.toContain(name);
    expect(text).not.toContain("lab.example.test");
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it("says a session expired in words and offers Sign in again", async () => {
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription" })];
    fixture.org = ORG;
    fixture.config = { viewer: { operator: false, role: "member" } };
    fixture.mine = [mine("claude", "claudeAgent", "Claude Code", { subscription: { supported: true, signedIn: true, expired: true }, myTurns: "expired" })];
    await render();
    const row = host.querySelector<HTMLElement>('[data-provider="anthropic"]')!;
    expect(row.textContent).toContain("Session expired");
    expect(row.querySelector('[data-provider-action="signInAgain"]')!.textContent).toBe("Sign in again");
  });

  it("says on the row, in amber, that one account of a connected provider must sign in again, with its Sign in again (#4376 review)", async () => {
    fixture.instances = [
      instance("claude", "claudeAgent", "Claude Code", { access: "subscription" }),
      instance("claude-work", "claudeAgent", "Claude work", { access: "subscription" }),
    ];
    fixture.org = ORG;
    fixture.config = { viewer: { operator: false, role: "member" } };
    fixture.mine = [
      mine("claude", "claudeAgent", "Claude Code", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
      mine("claude-work", "claudeAgent", "Claude work", { subscription: { supported: true, signedIn: true, expired: true }, myTurns: "expired" }),
    ];
    await render();
    const row = host.querySelector<HTMLElement>('[data-provider="anthropic"]')!;
    const summary = row.querySelector("[data-provider-summary]")!;
    expect(summary.textContent).toBe("Connected · 1 account to sign in again");
    expect(summary.querySelector("[data-status-text]")!.getAttribute("data-status-text"), "amber, not neutral grey").toBe("warning");
    expect(row.querySelector('[data-provider-action="signInAgain"]')!.textContent).toBe("Sign in again");
    setLocale("fr");
    await render();
    expect(host.querySelector('[data-provider="anthropic"] [data-provider-summary]')!.textContent).toBe("Connecté · 1 compte à reconnecter");
  });

  it("opens the provider's page from its row, and on the line a button names", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    await render();
    await click(host.querySelector('[data-provider-open="mistral"]'));
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "providers", subPage: "providers.provider:mistral" });
  });

  it("never cuts a long server name or email: the row wraps instead", async () => {
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription", snapshot: { state: "available", authenticated: true, account: { email: "research.team.shared.account@example.com" } } })];
    await render();
    const row = host.querySelector<HTMLElement>('[data-provider="anthropic"]')!;
    expect(row.querySelectorAll(".truncate")).toHaveLength(0);
  });

  it("a saved key's Remove sits in the page's API key section and removes the key after one confirm (#4376)", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    await render();
    expect(host.querySelector('[data-provider="mistral"] [data-provider-action]'), "nothing to remove from the list").toBeNull();
    await page("mistral");
    vi.mocked(apiMock).mockClear();
    const remove = host.querySelector('[data-settings-group="provider-key"] [data-provider-action="remove"] button')!;
    expect(remove.textContent).toBe("Remove");
    await click(remove);
    expect(apiCalls("DELETE"), "the first click only asks to confirm").toHaveLength(0);
    expect(remove.textContent).toBe("Confirm removal");
    await click(remove);
    expect(apiCalls("DELETE")).toEqual([["/api/me/providers/keys/mistral", null]]);
  });

  it("draws Remove as the same grey pill as Replace beside it; only its armed words turn red", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    await page("mistral");
    const remove = host.querySelector<HTMLElement>('[data-settings-group="provider-key"] [data-provider-action="remove"] button')!;
    const replace = host.querySelector<HTMLElement>('[data-settings-group="provider-key"] [data-provider-change-key]')!;
    expect(replace.textContent).toBe("Replace");
    expect(remove.className).toBe(replace.className);
    expect(remove.className).not.toContain("text-danger");
    await click(remove);
    expect(remove.getAttribute("data-confirm-pill")).toBe("armed");
    // [M-20261211-003, D-20261206-088] was "h-[26px]": Replace and Remove share
    // Connect apps' action pill, and the reference look draws that pill at h-8.
    // Armed, only the words turn red; the height stays the pill's.
    expect(remove.className).toContain("h-8");
    expect(remove.className).toContain("text-danger");
  });

  it("a server for pi is one row with no button: its Remove is on its page (#4376)", async () => {
    fixture.instances = [instance("pi", "piAgent", "pi", { access: "custom" })];
    fixture.piServers = [{ id: "sx-1", name: "Demo studio", url: "http://127.0.0.1:4101/v1", configured: false, models: [{ id: "demo-chat" }], provider: "px-own-sx-1" }];
    await render();
    const row = host.querySelector<HTMLElement>('[data-provider="pi-server:sx-1"]')!;
    expect(row.querySelector("[data-provider-action]")).toBeNull();
    expect(row.querySelector("[data-provider-summary]")!.textContent).toBe("1 model");
    await click(row.querySelector("[data-provider-open]"));
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "providers", subPage: "providers.provider:pi-server:sx-1" });
  });

  it("lists this computer when it is on by its models, its switch on its page; a server for pi as a provider of its own", async () => {
    fixture.local = { expose: true, share: false, connected: true, endpoints: [{ id: "e1", label: "", baseUrl: "http://127.0.0.1:4101/v1" }], published: [{ id: "e1", label: "", models: ["a", "b", "c"] }], probes: [] };
    fixture.instances = [instance("pi", "piAgent", "pi", { access: "custom" })];
    fixture.piServers = [{ id: "sx-1", name: "Demo studio", url: "http://127.0.0.1:4101/v1", configured: false, models: [{ id: "demo-chat" }], provider: "px-own-sx-1" }];
    await render();
    const computer = host.querySelector<HTMLElement>('[data-provider="computer"]')!;
    expect(computer.textContent).toContain("This computer");
    expect(computer.querySelector("[data-provider-summary]")!.textContent).toBe("3 models on this computer");
    expect(computer.querySelector("[data-provider-action]"), "Turn off is on its page").toBeNull();
    const server = host.querySelector<HTMLElement>('[data-provider="pi-server:sx-1"]')!;
    expect(server.textContent).toContain("Demo studio");
    expect(server.textContent).not.toContain("127.0.0.1");
  });

  it("says what this computer does besides its models as the served list says it, nothing it does not say (#5742)", async () => {
    fixture.local = { expose: true, share: false, connected: true, endpoints: [{ id: "e1", label: "", baseUrl: "http://127.0.0.1:4101/v1" }], published: [{ id: "e1", label: "", models: ["demo-flash"] }], probes: [] };
    fixture.computer = { images: ["demo-image"], speech: ["demo-voice"], transcription: ["demo-voice"] };
    await render();
    const summary = () => host.querySelector('[data-provider="computer"] [data-provider-summary]')!.textContent;
    // D-20261206-089: announced speech is enough, so the existing Calls word
    // joins the line this computer already draws. No new control.
    expect(summary()).toBe("1 model on this computer · Images · Voice · Listening · Calls");
    // closed: the served list says nothing of it, the line its models alone
    act(() => root.unmount());
    root = createRoot(host);
    fixture.computer = null;
    await render();
    expect(summary()).toBe("1 model on this computer");
  });

  it("says a server with no chat model in the same words on the list and on its page (#5742)", async () => {
    fixture.config = { ...fixture.config, openaiCompatServers: [{ instanceId: "compat-lab", name: "Demo lab", url: "https://lab.example.test/v1", configured: true }] };
    const models = { default: "", options: [], uses: { images: ["demo-image"] } };
    fixture.instances = [instance("compat-lab", "openai-compat", "Demo lab", { models })];
    await render();
    expect(host.querySelector('[data-provider="server:compat-lab"] [data-provider-summary]')!.textContent).toBe("Images");
    act(() => root.unmount());
    root = createRoot(host);
    await page("server:compat-lab");
    const line = host.querySelector('[data-provider-line="server:compat-lab"]')!.textContent;
    expect(line).toContain("Images");
    expect(line, "never \"0 models · Images\" on its page").not.toContain("model");
  });

  // #5948 review 2, points 3 and 4
  it("keeps an installation ElevenLabs key's Voice while the served list loads and from an older server whose list says none", async () => {
    visibility.providerAdvanced = true;
    fixture.config = { ...fixture.config, tts: { keys: { elevenlabs: true, fish: false } } };
    const brings = async () => {
      await page("elevenlabs");
      await click(host.querySelector('[data-settings-card="providers.page.advanced.elevenlabs"] button[aria-expanded]'));
      return host.querySelector('[data-provider-advanced="key:me:server:elevenlabs"] [data-provider-brings]')?.textContent;
    };
    // the served list never answers: the line keeps its word
    fixture.answer = (path) => (path === "/api/me/providers/catalog" ? new Promise(() => {}) : undefined);
    expect(await brings()).toBe("Voice");
    // an older server's list: no `uses` anywhere
    act(() => root.unmount());
    root = createRoot(host);
    fixture.answer = (path) => (path === "/api/me/providers/catalog" ? JSON.parse(JSON.stringify(servedCatalog(), (key, value: unknown) => (key === "uses" || key === "payer" ? undefined : value))) : undefined);
    expect(await brings()).toBe("Voice");
    // this server's list says it too
    act(() => root.unmount());
    root = createRoot(host);
    fixture.answer = null;
    expect(await brings()).toBe("Voice");
  });

  it("reads the served list again only when what it is built from changes, after a failure, and when the window comes back after a while", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const asked = () => vi.mocked(apiMock).mock.calls.filter(([path]) => path === "/api/me/providers/catalog").length;
      fixture.instances = [instance("grok", "grokAgent", "Grok", { access: "subscription" })];
      // the first read fails: asked again a little later, by itself
      let fail = true;
      fixture.answer = (path) => {
        if (path !== "/api/me/providers/catalog" || !fail) return undefined;
        fail = false;
        throw new Error("offline");
      };
      vi.mocked(apiMock).mockClear();
      await render();
      expect(asked()).toBe(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
      await settle();
      expect(asked()).toBe(2);
      // the same engines in a new array (a refresh on focus, EngineSetup's probe): not again
      fixture.instances = fixture.instances.map((entry) => ({ ...entry, snapshot: { ...entry.snapshot } }));
      await render();
      expect(asked()).toBe(2);
      // a key added: again
      fixture.keys = [{ provider: "elevenlabs", last4: "abcd" }];
      await act(async () => { window.dispatchEvent(new Event("sagax:provider-accounts")); });
      await settle();
      expect(asked()).toBe(3);
      // the window back at once: not again; after a while (the grant, the computer): again
      // focus and visibilitychange coalesce to one read
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(0);
      });
      await settle();
      expect(asked()).toBe(3);
      vi.setSystemTime(Date.now() + 31_000);
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(0);
      });
      await settle();
      expect(asked()).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says in a sign-in's Advanced what it does besides chat, read off the served list (#5742)", async () => {
    visibility.providerAdvanced = true;
    fixture.instances = [instance("grok", "grokAgent", "Grok", { access: "subscription" })];
    await page("xai");
    await click(host.querySelector('[data-settings-card="providers.page.advanced.xai"] button[aria-expanded]'));
    expect(host.querySelector('[data-provider-advanced="account:grok"] [data-provider-brings]')!.textContent).toBe("Images · Voice · Listening · Calls");
    expect(vi.mocked(apiMock).mock.calls.some(([path]) => path === "/api/me/providers/catalog")).toBe(true);
  });
});

// D-20261215-026 (mockup A): Ollama as its own line of the list, from the
// served catalog alone. Each test fails without the change: the line does not
// exist and the computer's count keeps every model.
describe("Ollama as its own line of the list (D-20261215-026, mockup A)", () => {
  const ollamaFixture = () => {
    fixture.local = { expose: true, share: false, connected: true,
      endpoints: [{ id: "e-ollama", label: "", baseUrl: "http://127.0.0.1:11434/v1" }, { id: "e-lab", label: "", baseUrl: "http://127.0.0.1:4101/v1" }],
      published: [{ id: "e-ollama", label: "", models: ["llama3", "qwen3", "mistral"] }, { id: "e-lab", label: "", models: ["demo-flash", "demo-fast"] }], probes: [] };
    fixture.instances = [instance("codex", "codex", "Codex", { models: { default: "", options: [
      { id: "e-ollama::llama3", label: "llama3", local: true },
      { id: "e-ollama::qwen3", label: "qwen3", local: true },
      { id: "e-ollama::mistral", label: "mistral", local: true },
      { id: "e-lab::demo-flash", label: "demo-flash", local: true },
      { id: "e-lab::demo-fast", label: "demo-fast", local: true },
    ] } })];
  };
  const row = () => host.querySelector<HTMLElement>('[data-provider="ollama"]');
  const computerSummary = () => host.querySelector('[data-provider="computer"] [data-provider-summary]')!.textContent;

  it("answers with its models, and this computer counts its own alone", async () => {
    ollamaFixture();
    fixture.ollama = { hostIds: ["e-ollama"], responded: true };
    await render();
    expect(row()!.querySelector("[data-provider-summary]")!.textContent).toBe("3 models");
    expect(computerSummary()).toBe("2 models on this computer");
    expect(row()!.querySelector("[data-provider-action]"), "the first step is the computer's switch on Cet ordinateur").toBeNull();
  });

  it("is known but not answering when the probe got no answer", async () => {
    ollamaFixture();
    fixture.ollama = { hostIds: ["e-ollama"], responded: false };
    await render();
    expect(row()!.querySelector("[data-provider-summary]")!.textContent).toBe("Not responding");
    expect(computerSummary()).toBe("2 models on this computer");
  });

  it("opens the This computer page from its row, where its address and the computer's switch live", async () => {
    ollamaFixture();
    fixture.ollama = { hostIds: ["e-ollama"], responded: true };
    await render();
    await click(row()!.querySelector("[data-provider-open]"));
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "providers", subPage: "providers.provider:computer" });
  });

  it("has no line while the probes know no Ollama address", async () => {
    ollamaFixture();
    await render();
    expect(row()).toBeNull();
    expect(computerSummary()).toBe("5 models on this computer");
  });
});

describe("The local engine's own row of Connected accounts (#8614)", () => {
  it("says the engine is missing while no loopback server is added, in English and in French", async () => {
    await render();
    const row = host.querySelector<HTMLElement>('[data-provider="computer"]')!;
    expect(row.querySelector("[data-provider-summary]")!.textContent).toBe("Not set up");
    expect(row.querySelector("[data-provider-action]"), "nothing to flip from the list: servers are added on Cet ordinateur").toBeNull();
    setLocale("fr");
    await render();
    expect(host.querySelector('[data-provider="computer"] [data-provider-summary]')!.textContent).toBe("Pas encore configuré");
  });

  it("says not responding when every listed server is probed offline", async () => {
    fixture.local = { expose: false, share: false, connected: true,
      endpoints: [{ id: "e-lab", label: "", baseUrl: "http://127.0.0.1:4101/v1" }],
      published: [], probes: [{ id: "e-lab", status: "offline" }] };
    await render();
    const row = host.querySelector<HTMLElement>('[data-provider="computer"]')!;
    expect(row.querySelector("[data-provider-summary]")!.textContent).toBe("Not responding");
    expect(row.querySelector("[data-provider-action]"), "a dead server is fixed on Cet ordinateur, not by flipping the switch").toBeNull();
  });

  it("asks no key on the row: its models count stays the line when servers answer", async () => {
    fixture.local = { expose: false, share: false, connected: true,
      endpoints: [{ id: "e-lab", label: "", baseUrl: "http://127.0.0.1:4101/v1" }],
      published: [{ id: "e-lab", label: "", models: ["demo-flash"] }],
      probes: [{ id: "e-lab", status: "answered" }] };
    await render();
    const row = host.querySelector<HTMLElement>('[data-provider="computer"]')!;
    expect(row.querySelector("[data-provider-summary]")!.textContent).toBe("1 model on this computer");
    expect(row.querySelector('input[type="password"], [data-provider-key]'), "the key stays on Cet ordinateur").toBeNull();
  });
});

describe("Add a provider (#4329 B2): one list, then one step", () => {
  it("lists sign-ins, keys and something else in two columns, never one already connected, and searches", async () => {
    fixture.instances = [
      instance("claude", "claudeAgent", "Claude Code", { access: "subscription" }),
      instance("codex", "codex", "Codex", { access: "subscription", snapshot: { state: "available", authenticated: false } }),
    ];
    await render();
    await click(host.querySelector("[data-add-provider-open]"));
    const add = host.querySelector<HTMLElement>("[data-add-provider]")!;
    expect(add.dataset.step).toBe("choose");
    const signIn = add.querySelector('[data-add-provider-section="signIn"]')!;
    expect(signIn.querySelector("ul")!.className).toContain("grid-cols-2");
    expect(signIn.querySelector('[data-add-provider-choice="openai"]')!.textContent).toContain("OpenAI");
    expect(add.querySelector('[data-add-provider-choice="anthropic"]'), "connected: not offered").toBeNull();
    // OpenAI is a sign-in, so its key is behind "Use a key instead", not a second entry
    expect(add.querySelectorAll('[data-add-provider-choice="openai"]')).toHaveLength(1);
    expect(add.querySelector('[data-add-provider-section="keys"] [data-add-provider-choice="mistral"]')).not.toBeNull();
    expect(add.querySelector('[data-add-provider-section="other"] [data-add-provider-choice="server"]')).not.toBeNull();
    expect(add.querySelector('[data-add-provider-section="other"] [data-add-provider-choice="computer"]')).not.toBeNull();
    const search = add.querySelector<HTMLInputElement>("[data-add-provider-search]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "mist");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect([...add.querySelectorAll("[data-add-provider-choice]")].map((node) => node.getAttribute("data-add-provider-choice"))).toEqual(["mistral"]);
  });

  it("a key: one field and one button; a sign-in: the provider's page on that account", async () => {
    fixture.instances = [instance("codex", "codex", "Codex", { access: "subscription", snapshot: { state: "available", authenticated: false } })];
    await render();
    await click(host.querySelector("[data-add-provider-open]"));
    await click(host.querySelector('[data-add-provider-choice="mistral"]'));
    expect(host.querySelector("[data-add-provider]")!.getAttribute("data-step")).toBe("personalKey");
    expect(host.querySelectorAll("[data-add-provider] input[type=password]")).toHaveLength(1);
    await click(host.querySelector('[data-add-provider] button[aria-label="Back"]'));
    await click(host.querySelector('[data-add-provider-choice="openai"]'));
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "providers", subPage: "providers.provider:openai" });
  });

  it("on a solo server, a server by its address is added one way only: through Another server, never as a key", async () => {
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription" })];
    await render();
    await click(host.querySelector("[data-add-provider-open]"));
    const add = host.querySelector<HTMLElement>("[data-add-provider]")!;
    expect(add.querySelector('[data-add-provider-choice="key:openaiCompat"]')).toBeNull();
    expect(add.querySelector('[data-add-provider-choice="key:azureFoundry"]')).toBeNull();
    expect(visibleText(add)).not.toContain("OpenAI-compatible");
    await click(add.querySelector('[data-add-provider-choice="server"]'));
    const step = host.querySelector<HTMLElement>('[data-add-provider][data-step="server"]')!;
    expect(visibleText(step)).not.toContain("OpenAI-compatible");
    // the server's own setting (an address, an Azure resource) sits in the step's Advanced
    const more = step.querySelector<HTMLElement>("[data-add-server-advanced]")!;
    await click(more.querySelector("button[aria-expanded]"));
    expect(more.textContent).toContain("OpenAI-compatible server");
    expect(more.textContent).toContain("Azure AI Foundry");
  });

  it("#5700: Mistral stays a key pasted in one step; Mistral Vibe, Kiro and Command Code are sign-ins with their own marks, never the key glyph", async () => {
    const cli = (instanceId: string, driverKind: string, displayName: string) =>
      instance(instanceId, driverKind, displayName, { access: "custom", snapshot: { state: "unavailable", authenticated: false, reason: "Not installed." }, models: { default: "", options: [] } });
    fixture.instances = [
      cli("vibe", "vibeAgent", "Mistral Vibe"),
      cli("kiro", "kiroAgent", "Kiro CLI"),
      cli("minimaxCode", "minimaxCodeAgent", "MiniMax Code"),
      cli("qoder", "qoderAgent", "Qoder"),
      cli("commandCode", "commandCodeAgent", "Command Code"),
      cli("devin", "devinAgent", "Devin"),
    ];
    await render();
    await click(host.querySelector("[data-add-provider-open]"));
    const add = host.querySelector<HTMLElement>("[data-add-provider]")!;
    const signIn = add.querySelector('[data-add-provider-section="signIn"]')!;
    expect(add.querySelector('[data-add-provider-section="keys"] [data-add-provider-choice="mistral"]'), "Mistral is still under Paste a key").not.toBeNull();
    expect(signIn.querySelector('[data-add-provider-choice="mistral"]'), "Vibe does not pull Mistral into the sign-ins").toBeNull();
    const vibe = signIn.querySelector('[data-add-provider-choice="vibe"]')!;
    expect(vibe.textContent).toContain("Mistral Vibe");
    // Mistral's own mark (its orange path), as on the Mistral row
    expect(vibe.querySelector('[data-provider-logo] path[fill="#FA520F"]')).not.toBeNull();
    for (const [id, letters] of [["kiro", "KI"], ["minimaxcode", "MC"], ["qoder", "QO"], ["commandcode", "CC"], ["devin", "DE"]] as const) {
      const choice = signIn.querySelector(`[data-add-provider-choice="${id}"]`)!;
      expect(choice.querySelector(`[data-provider-monogram="${letters}"]`), id).not.toBeNull();
      expect(choice.querySelector('[data-provider-generic="key"]'), id).toBeNull();
    }
    // a person with only a Mistral API key: one click, then the key field
    await click(add.querySelector('[data-add-provider-choice="mistral"]'));
    expect(host.querySelector("[data-add-provider]")!.getAttribute("data-step")).toBe("personalKey");
    expect(host.querySelectorAll("[data-add-provider] input[type=password]")).toHaveLength(1);
  });

  // M-20261215-004: Claude was gone for good once the person removed the
  // organization's Claude account from their own list
  it("offers an account the person removed under Sign in with your account; picking it brings it back and opens its line", async () => {
    fixture.org = ORG;
    fixture.config = { viewer: { operator: false, role: "admin" } };
    fixture.instances = [instance("codex", "codex", "Codex", { access: "subscription" })];
    fixture.mine = [mine("codex", "codex", "Codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" })];
    fixture.removed = [{ instanceId: "claude", driver: "claudeAgent", displayName: "Claude Code" }];
    fixture.answer = (path, init) => path === "/api/me/engines/claude/restore" && init?.method === "POST" ? { ok: true } : undefined;
    await render();
    expect(host.querySelector('[data-provider-open="anthropic"]'), "never back on the list by itself").toBeNull();
    await click(host.querySelector("[data-add-provider-open]"));
    const choice = host.querySelector('[data-add-provider-section="signIn"] [data-add-provider-choice="anthropic"]');
    expect(choice, "offered where the person signs in").not.toBeNull();
    expect(host.querySelector('[data-add-provider-section="keys"] [data-add-provider-choice="anthropic"]'), "never as a key instead").toBeNull();
    await click(choice);
    expect(apiCalls("POST").filter(([path]) => String(path).endsWith("/restore"))).toEqual([["/api/me/engines/claude/restore", "{}"]]);
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "providers", subPage: "providers.provider:anthropic" });
  });

  it("offers a removed account even while another account of its provider is connected (pure, M-20261215-004)", () => {
    const removed = { id: "account:claude", kind: "account", name: "Claude Code", payer: "me", keyWhere: "session", state: "available", instanceIds: ["claude"], brings: [], manage: true, removed: true, provider: "anthropic" };
    const list = { groups: [{ id: "anthropic" }], toConnect: [removed], instances: [], organization: true, manageKeys: false, accounts: { view: { keys: [], servers: [] } }, piServers: { servers: [] }, local: null };
    const choices = addChoices(list as never, null);
    expect(choices.signIn.map((choice) => [choice.id, choice.kind === "signIn" ? choice.row.id : null])).toEqual([["anthropic", "account:claude"]]);
  });

  it("offers nothing already connected (pure)", () => {
    const list = { groups: [{ id: "mistral" }], toConnect: [], instances: [], organization: true, manageKeys: false, accounts: { view: { keys: [{ provider: "openai", last4: null }], servers: [] } }, piServers: { servers: [] }, local: null };
    const choices = addChoices(list as never, null);
    const ids = choices.keys.map((choice) => choice.id);
    expect(ids).not.toContain("mistral");
    expect(ids).not.toContain("openai");
    expect(ids).toContain("anthropic");
  });
});

describe("One provider's page (#4329 B3)", () => {
  it("a key-only provider: its API key section, its models in place, Advanced folded; no Accounts, no Runs with (#4376)", async () => {
    visibility.providerAdvanced = true;
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    await page("mistral");
    const root = host.querySelector<HTMLElement>('[data-provider-page="mistral"]')!;
    expect(root.querySelector('[data-settings-group="provider-accounts"]'), "a key is not an account").toBeNull();
    expect(root.querySelector('[data-settings-group="provider-key"]')!.textContent).toContain("A key is saved");
    expect(root.querySelector("[data-provider-runs-with], [data-settings-group=\"provider-runs-with\"]"), "one engine only can run it: nothing to choose").toBeNull();
    const models = root.querySelector<HTMLElement>('[data-settings-group="provider-models"]')!;
    expect(models.querySelector("h3")!.textContent).toBe("Models");
    expect(models.textContent).toContain("2 of 2 on");
    expect(models.querySelector("[data-count-pill]")!.textContent!.trim(), "the line says the count; the pill does not say it again").toBe("");
    expect(models.querySelector("[data-link-row]"), "never sent to another page").toBeNull();
    const advanced = root.querySelector<HTMLElement>("[data-provider-page-advanced]")!;
    expect(advanced.hidden, "folded each time it opens").toBe(true);
    await click(root.querySelector('[data-settings-card="providers.page.advanced.mistral"] button[aria-expanded]'));
    expect(advanced.hidden).toBe(false);
    expect(advanced.querySelector('[data-settings-row^="providers.whoPays."]')).not.toBeNull();
    expect(advanced.querySelector("[data-engine-advanced], [data-provider-copy-id]")).not.toBeNull();
  });

  it("reuses the Models card on computer and personal server pages and restores a dated success", async () => {
    fixture.piServers = [{ id: "demo", name: "Demo", models: [{ id: "small" }], provider: "px-own-demo", configured: false }];
    fixture.instances = [instance("pi", "piAgent", "Demo runner", { models: { default: "small", options: [
      { id: "px-own-demo/small", label: "Small", custom: true, server: "Demo" },
      { id: "desk::local", label: "Local", local: true },
    ] } })];
    fixture.answer = path => path === "/api/me/models/tool-tests" ? {
      [JSON.stringify(["computer", "desk::local"])]: { outcome: "passed", at: Date.UTC(2025, 5, 10), word: "example" },
    } : undefined;
    await page("computer");
    const local = host.querySelector('[data-provider-models="computer"]')!;
    await click(local.querySelector("button[aria-expanded]"));
    expect(local.textContent).toContain("Tools verified");
    expect(local.textContent).toContain("2025");
    expect(local.querySelectorAll("[data-tool-test]")).toHaveLength(1);
    await page("pi-server:demo");
    const server = host.querySelector('[data-provider-models="pi-server:demo"]')!;
    await click(server.querySelector("button[aria-expanded]"));
    expect(server.querySelectorAll("[data-tool-test]")).toHaveLength(1);
    expect(server.textContent).not.toContain("Tools verified");
    expect(apiCalls("POST")).toHaveLength(0);
  });

  it("runs only on click, leaves the switch on and shows the saved warning in the provider list", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    const results: Record<string, unknown> = {};
    fixture.answer = (path, init) => {
      if (path !== "/api/me/models/tool-tests") return undefined;
      if (init?.method === "POST") {
        const { provider, model } = JSON.parse(String(init.body));
        results[JSON.stringify([provider, model])] = { at: Date.now(), outcome: "unused", word: "sample" };
      }
      return { ...results };
    };
    await page("mistral");
    const models = host.querySelector<HTMLElement>('[data-provider-models="mistral"]')!;
    await click(models.querySelector("button[aria-expanded]"));
    expect(models.querySelectorAll("[data-tool-test]")).toHaveLength(2);
    expect(apiCalls("POST")).toHaveLength(0);
    await click(models.querySelector("[data-tool-test]"));
    expect(apiCalls("POST")).toHaveLength(1);
    expect(models.textContent).toContain("sample");
    expect(models.textContent).toContain("Retry");
    expect(models.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
    expect(apiCalls("PUT")).toHaveLength(0);
    await render();
    expect(host.querySelector('[data-provider-summary="mistral"]')?.textContent).toContain("Tool test failed");
  });

  it("unfolds the models in place, one switch each, on the same state Active models reads (#4376)", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    fixture.config = { viewer: { operator: true, role: "admin" }, myDisabledModels: [] };
    await page("mistral");
    const models = host.querySelector<HTMLElement>('[data-provider-models="mistral"]')!;
    await click(models.querySelector("button[aria-expanded]"));
    const switches = models.querySelectorAll<HTMLElement>("[data-model-switch] button[role=switch]");
    expect(switches).toHaveLength(2);
    vi.mocked(apiMock).mockClear();
    await click(switches[0]);
    const [[path, body]] = apiCalls("PUT") as [[string, string]];
    expect(path).toBe("/api/me/models");
    expect(JSON.parse(body).disabledModels).toHaveLength(1);
    // the store's config now holds it: Settings > Models > Active models reads the same
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "configStatus", config: expect.objectContaining({ myDisabledModels: JSON.parse(body).disabledModels }) });
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ section: "engines" }));
  });

  it("keeps a provider's Advanced card hidden even when an old link asks for it", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    requestSettingsCard("providers.advanced.mistral");
    await page("mistral");
    expect(host.querySelector("[data-provider-page-advanced]")).toBeNull();
    expect(host.querySelector('[data-settings-group="provider-models"]')).not.toBeNull();
  });

  it("opens Advanced when an old link asked for a row's card", async () => {
    visibility.providerAdvanced = true;
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    requestSettingsCard("providers.advanced.mistral");
    await page("mistral");
    expect(host.querySelector<HTMLElement>("[data-provider-page-advanced]")!.hidden).toBe(false);
  });

  it("lists every account of OpenAI by email or plan name, never the tool's name, until Advanced", async () => {
    visibility.providerAdvanced = true;
    fixture.instances = [
      instance("codex", "codex", "Codex", { access: "subscription", snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } }),
      instance("chatgpt", "codex", "ChatGPT plan", { access: "subscription", snapshot: { state: "available", authenticated: false } }),
    ];
    await page("openai");
    const accounts = host.querySelector<HTMLElement>('[data-settings-group="provider-accounts"]')!;
    expect(accounts.querySelectorAll("[data-provider-line]")).toHaveLength(2);
    expect(accounts.textContent).toContain("ada@example.com");
    expect(accounts.textContent).toContain("ChatGPT plan");
    expect(accounts.querySelector('[data-provider-line="account:chatgpt"] [data-provider-action="signIn"]')).not.toBeNull();
    const first = visibleText(host.querySelector('[data-provider-page="openai"]')!.firstElementChild!);
    expect(first).not.toContain("Codex");
    // Advanced names the tool
    expect(host.querySelector("[data-provider-page-advanced]")!.textContent).toContain("Codex");
  });

  it("a Codex sign-in made with an API key is shown as an API key, with no Sign out that cannot work", async () => {
    fixture.instances = [
      instance("codex", "codex", "Codex", { access: "subscription", authentication: { method: "device-code" as const, signOut: true }, snapshot: { state: "available", authenticated: true, account: { method: "api-key" } } }),
    ];
    await page("openai");
    const line = host.querySelector<HTMLElement>('[data-provider-line="account:codex"]')!;
    expect(line).not.toBeNull();
    expect(line.textContent).toContain("Uses an API key");
    expect(line.querySelector('[data-provider-action="signOut"]')).toBeNull();
  });

  it("removes a second Claude account from its own row, never from Advanced too (#4415)", async () => {
    visibility.providerAdvanced = true;
    const account = (configDir: string, isDefault: boolean) => ({ configDir, signInCommand: "claude auth login", signInShell: "sh" as const, isDefault });
    fixture.instances = [
      instance("claude", "claudeAgent", "Claude Code", { access: "subscription", claudeAccount: account("~/.claude", true), snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } }),
      instance("claude-alex", "claudeAgent", "Claude alex", { access: "subscription", claudeAccount: account("~/.claude-alex", false), snapshot: { state: "available", authenticated: true, account: { email: "alex@example.com" } } }),
    ];
    await page("anthropic");
    const line = host.querySelector<HTMLElement>('[data-provider-line="account:claude-alex"]')!;
    expect(line.querySelector('[data-provider-action="remove"]'), "Remove on the account's row").not.toBeNull();
    expect(line.querySelector('[data-provider-action="signOut"]'), "no sign-out on this computer").toBeNull();
    // #4426: the first account goes like the others while another one stays
    expect(host.querySelector('[data-provider-line="account:claude"] [data-provider-action="remove"]'), "the first account too").not.toBeNull();
    await click(host.querySelector('[data-settings-card="providers.page.advanced.anthropic"] button[aria-expanded]'));
    const advanced = host.querySelector<HTMLElement>('[data-provider-advanced="account:claude-alex"]')!;
    expect(advanced.textContent).toContain("Check account");
    await click([...advanced.querySelectorAll<HTMLElement>("[data-inline-fold] > button")].find((button) => button.textContent?.includes("Manage account")));
    expect([...advanced.querySelectorAll("button")].some((button) => /Remove/.test(button.textContent ?? "")), "said once, on the row").toBe(false);
  });

  it("draws no empty block in Advanced for an account with nothing of its own to show", async () => {
    visibility.providerAdvanced = true;
    fixture.instances = [
      instance("claude", "claudeAgent", "Claude Code", { access: "subscription", snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } }),
      instance("claude-alex", "claudeAgent", "Claude alex", { access: "subscription", snapshot: { state: "available", authenticated: true, account: { email: "alex@example.com" } } }),
    ];
    await page("anthropic");
    const advanced = host.querySelector<HTMLElement>("[data-provider-page-advanced]")!;
    for (const block of advanced.querySelectorAll("[data-provider-advanced] > *")) {
      expect(block.childNodes.length + (block.textContent ?? "").length, block.outerHTML.slice(0, 80)).toBeGreaterThan(0);
    }
    for (const card of advanced.querySelectorAll("[data-engine-card]")) expect(card.childNodes.length).toBeGreaterThan(0);
  });

  it("on a solo server, the API key section offers the server's key for a signed-in vendor (#4376: never a row of Accounts)", async () => {
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription", snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } })];
    await page("anthropic");
    const accounts = host.querySelector<HTMLElement>('[data-settings-group="provider-accounts"]')!;
    expect(accounts.textContent).not.toContain("Key");
    const key = host.querySelector<HTMLElement>('[data-settings-group="provider-key"]')!;
    expect(key.textContent).toContain("No key saved");
    await click(key.querySelector("[data-provider-add-key-open]"));
    expect(key.querySelector('[data-provider-add-key] [data-provider-key-dialog="anthropic"]')).not.toBeNull();
  });

  it("a saved key's Replace opens the key's form in place, in the API key section", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    await page("mistral");
    expect(host.querySelector("[data-personal-provider-key]")).toBeNull();
    await click(host.querySelector('[data-settings-group="provider-key"] [data-provider-change-key]'));
    expect(host.querySelector('[data-settings-group="provider-key"] [data-provider-panel] [data-personal-provider-key="mistral"]')).not.toBeNull();
  });

  it("says what belongs to the tool once per tool: one connectors sentence and one CLI path fold for two Claude accounts", async () => {
    visibility.providerAdvanced = true;
    fixture.instances = [
      instance("claude", "claudeAgent", "Claude Code", { access: "subscription", cliDefault: "claude", snapshot: { state: "available", authenticated: true, version: "2.1.0", account: { email: "ada@example.com" } } }),
      instance("claude-alex", "claudeAgent", "Claude alex", { access: "subscription", cliDefault: "claude", snapshot: { state: "available", authenticated: true, version: "2.1.0", account: { email: "alex@example.com" } } }),
    ];
    await page("anthropic");
    const advanced = host.querySelector<HTMLElement>("[data-provider-page-advanced]")!;
    expect(advanced.querySelectorAll('[data-engine-connectors="claudeAgent"]')).toHaveLength(1);
    expect(advanced.querySelectorAll('[data-settings-card^="providers.advanced."]')).toHaveLength(1);
    // each account still has its own identifier
    expect(advanced.querySelectorAll("[data-provider-copy-id]")).toHaveLength(2);
  });

  it("on a solo computer page, an offline probe is named and a network server can move into this list", async () => {
    fixture.local = {
      // The settings response knows who probes even while organization data loads.
      transport: "server",
      expose: true, share: false, connected: true,
      endpoints: [
        { id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" },
        { id: "desk9002", label: "Quiet", baseUrl: "http://demo.local:8081/v1" },
      ],
      published: [{ id: "desk9001", label: "Demo", models: ["demo-chat"] }],
      probes: [{ id: "desk9001", status: "answered" }, { id: "desk9002", status: "offline" }],
    };
    fixture.config = {
      ...fixture.config,
      openaiCompatServers: [{ instanceId: "compat-lan", name: "Lab box", url: "http://lab.local:8081/v1", configured: false }],
    };
    await page("computer");
    const settings = host.querySelector<HTMLElement>('[data-provider-page="computer"] [data-settings-card="providers.localModels"]')!;
    expect(settings.textContent).toContain("Not responding");
    expect(settings.textContent).toContain("1 model");
    const move = settings.querySelector<HTMLButtonElement>('[data-local-models-takeover="compat-lan"]')!;
    expect(settings.textContent).toContain("even when the desktop app is closed");
    expect(move.textContent).toBe("Move Lab box into this computer's list");
    // A refused move must keep a retry action. A retry uses one server operation.
    const path = "/api/instances/openai-compat-servers/compat-lan";
    fixture.answer = (url) => { if (url === path) throw new Error("write failed"); };
    await click(move);
    expect(move.isConnected).toBe(true);
    fixture.answer = (url) => url === path ? fixture.local : undefined;
    await click(move);
    expect(settings.querySelector("[data-local-models-takeover]")).toBeNull();
    expect(apiCalls("PATCH").filter(([url, body]) => url === path && body === JSON.stringify({ takeOver: true }))).toHaveLength(2);
    expect(apiCalls("DELETE")).toEqual([]);
  });

  it("saves a solo key on the server even inside Electron", async () => {
    const { saveLocalModels } = await import("@/lib/desktop-local-models");
    const setKey = vi.fn();
    const previous = window.ogb;
    window.ogb = { localModels: { keyBases: async () => [], setKey } } as unknown as typeof window.ogb;
    try {
      fixture.local = { transport: "server", expose: true, share: false, connected: true,
        endpoints: [{ id: "desk9001", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1" }],
        published: [], probes: [], keyed: [] };
      await page("computer");
      await click(host.querySelector("[data-loopback-key] button"));
      const input = host.querySelector<HTMLInputElement>("[data-loopback-key-editing] input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "fixture");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(saveLocalModels).toHaveBeenCalledWith({ keys: { desk9001: "fixture" } });
      expect(setKey).not.toHaveBeenCalled();
    } finally { window.ogb = previous; }
  });

  it("this computer's page holds its full models settings (from Settings > Computer)", async () => {
    fixture.local = { expose: true, share: false, connected: true, endpoints: [], published: [], probes: [] };
    await page("computer");
    const settings = host.querySelector<HTMLElement>('[data-provider-page="computer"] [data-settings-card="providers.localModels"]')!;
    expect(settings).not.toBeNull();
    expect(settings.dataset.localModels).toBe("on");
  });

  it("keeps a local model on this computer's existing card and does not add a models panel", async () => {
    fixture.instances = [instance("desk", "openai-compat", "Desk", {
      models: { default: "nimbus-local", options: [{ id: "nimbus-local", label: "Nimbus Local", local: true }] },
    })];
    await page("computer");
    expect(host.querySelector('[data-provider-page="computer"] [data-settings-card="providers.localModels"]')).not.toBeNull();
    // Changed when main put the one Models card on this computer's page, for
    // its tool tests ("reuses the Models card on computer and personal server
    // pages"). This page used to hold no Models card, so this test asked for
    // none. What it protects is unchanged: the summary choice adds no panel
    // of its own. It rides that one card, once.
    expect(host.querySelectorAll('[data-settings-group="provider-models"]')).toHaveLength(1);
    expect(host.querySelectorAll("[data-summary-choice-heading]")).toHaveLength(1);
    expect(host.querySelector('[data-settings-group="provider-models"] [data-summary-choice-heading]')).not.toBeNull();
  });
  it("opens a key setup on Add key for a key engine with no key row of its own: Groq on a solo server (#4376 review)", async () => {
    // no personal key list to take it (the server's personal keys unreachable): the engine's own setup
    fixture.accountsDown = true;
    fixture.instances = [instance("groq", "groq", "Groq", { snapshot: { state: "unavailable", reason: "No API key." } })];
    await page("groq");
    const line = host.querySelector<HTMLElement>('[data-provider-line="engine:groq"]')!;
    expect(line, "the key line of the engine").not.toBeNull();
    await click(line.querySelector('[data-provider-action="addKey"]'));
    const panel = host.querySelector<HTMLElement>('[data-provider-panel="engine:groq"]')!;
    expect(panel, "Add key opens a panel").not.toBeNull();
    expect(panel.children.length, "the panel is never empty").toBeGreaterThan(0);
    expect(panel.querySelector('[data-engine-api-key="groq"] input'), "the engine's key field").not.toBeNull();
  });
});

describe("A provider's accounts (#4376: named, renamed in place, the key never one of them)", () => {
  const signedIn = (email: string) => ({ access: "subscription" as const, authentication: { method: "browser" as const, signOut: true }, snapshot: { state: "available" as const, authenticated: true, account: { email } } });

  it("names each account, its sign-in address and state under the name, one button; a sensible default, never the provider's or the tool's name", async () => {
    fixture.instances = [
      instance("codex", "codex", "Codex", signedIn("ada@example.com")),
      instance("codex-2", "codex", "OpenAI", signedIn("ada.work@example.com")),
      instance("chatgpt", "codex", "ChatGPT plan", { access: "subscription", snapshot: { state: "available", authenticated: false } }),
    ];
    await page("openai");
    const lines = [...host.querySelectorAll<HTMLElement>('[data-settings-group="provider-accounts"] [data-provider-account]')];
    expect(lines.map((line) => line.querySelector("[data-account-name]")!.textContent)).toEqual(["Account 1", "Account 2", "ChatGPT plan"]);
    const ada = host.querySelector<HTMLElement>('[data-provider-line="account:codex"]')!;
    expect(ada.querySelector("[data-provider-account-line]")!.textContent).toBe("ada@example.com · Connected");
    // #4426: and Remove, while the provider keeps another account
    expect([...ada.querySelectorAll("[data-provider-action]")].map((node) => node.getAttribute("data-provider-action"))).toEqual(["signOut", "remove"]);
    expect(ada.querySelector('[data-provider-action="signOut"]')!.getAttribute("aria-label")).toBe("Sign out · Account 1");
    expect(host.querySelector('[data-provider-line="account:chatgpt"] [data-provider-action="signIn"]')).not.toBeNull();
  });

  it("shows the original active account after a refused change restores the server snapshot", async () => {
    const { initialState, reducer } = await import("@/state/store");
    const saved = { id: "iris", threadId: "garden", name: "Iris", color: "green" as const,
      notifications: true, unread: false, title: "", description: "", messages: [],
      modelSelection: { instanceId: "codex", model: "fern" } };
    fixture.instances = [
      instance("codex", "codex", "Codex", signedIn("iris@example.com")),
      instance("codex-2", "codex", "OpenAI", signedIn("fern@example.com")),
    ];
    reports.publish({ providers: [{ id: "fern", name: "Fern", ok: true, error: null, instanceId: "codex",
      weekly: { available: true, usedPercent: 28, remainingPercent: 72, resetsAt: null } }] });
    const pending = reducer({ ...initialState, bots: [saved] }, { type: "setModel", botId: saved.id,
      threadId: saved.threadId, updateBotDefault: true, selection: { instanceId: "codex-2", model: "fern" } });
    expect(pending.bots[0]?.modelSelection.instanceId).toBe("codex-2");
    fixture.bots = reducer(pending, { type: "botPatched", bot: saved }).bots;
    await page("openai");
    const balance = (id: string) => host.querySelector(`[data-provider-line="account:${id}"] [data-account-balance]`)?.textContent;
    expect(balance("codex")).toBe("Active · 72% left");
    expect(balance("codex-2")).toBe("Balance unknown");
  });

  it("says each connected account's own plan on its own line when the report carries them; an unknown plan keeps the plain status (#6870, #6870 review)", async () => {
    // two accounts of one provider, one paid (Pro) and one free (Free)
    fixture.instances = [
      instance("codex", "codex", "Codex", signedIn("ada@example.com")),
      instance("codex-2", "codex", "OpenAI", signedIn("ada.work@example.com")),
    ];
    fixture.plans = { providers: [
      { id: "codex", name: "Codex", driver: "codex", plan: "pro", ok: true, error: null, state: "windows", access: "subscription", instanceId: "codex" },
      { id: "codex-2", name: "Codex", driver: "codex", plan: "free", ok: true, error: null, state: "windows", access: "subscription", instanceId: "codex-2" },
    ] };
    reports.publish(fixture.plans);
    await page("openai");
    const paidLine = () => host.querySelector<HTMLElement>('[data-provider-line="account:codex"] [data-provider-account-line]')!.textContent;
    const freeLine = () => host.querySelector<HTMLElement>('[data-provider-line="account:codex-2"] [data-provider-account-line]')!.textContent;
    expect(paidLine()).toBe("ada@example.com · Connected · Pro");
    expect(freeLine()).toBe("ada.work@example.com · Connected · Free");
    setLocale("fr");
    await page("openai");
    expect(paidLine()).toBe("ada@example.com · Connecté · Pro");
    // A live update must clear a missing plan without remounting. Identical
    // outcomes must also reach both accounts before one loses its plan.
    const [first, second] = fixture.plans.providers;
    act(() => reports.publish({ providers: [{ ...first!, plan: "free" }, second!] }));
    expect(paidLine()).toBe("ada@example.com · Connecté · Free");
    expect(freeLine()).toBe("ada.work@example.com · Connecté · Free");
    setLocale("en");
    act(() => reports.publish({ providers: [{ ...first!, plan: null }, second!] }));
    expect(paidLine()).toBe("ada@example.com · Connected");
    expect(freeLine()).toBe("ada.work@example.com · Connected · Free");
  });

  it("calls a lone account 'Your account' when its own name is only the tool's", async () => {
    fixture.instances = [instance("codex", "codex", "Codex", signedIn("ada@example.com"))];
    await page("openai");
    expect(host.querySelector('[data-account-name="account:codex"]')!.textContent).toBe("Your account");
  });

  it("renames an account on a solo server: a click on its name, type, Enter (PATCH /api/instances/:id)", async () => {
    fixture.instances = [instance("codex", "codex", "Codex", signedIn("ada@example.com"))];
    await page("openai");
    await click(host.querySelector('[data-account-name="account:codex"]'));
    const input = host.querySelector<HTMLInputElement>('[data-account-name-input="account:codex"]')!;
    expect(input.value).toBe("Your account");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "  Work plan ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(apiMock).mockClear();
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle();
    expect(apiCalls("PATCH")).toEqual([["/api/instances/codex", JSON.stringify({ displayName: "Work plan" })]]);
    expect(host.querySelector("[data-account-name-input]"), "back to the name").toBeNull();
  });

  it("Escape leaves the name as it was, and saves nothing", async () => {
    fixture.instances = [instance("codex", "codex", "Codex", signedIn("ada@example.com"))];
    await page("openai");
    await click(host.querySelector('[data-account-rename="account:codex"]'));
    const input = host.querySelector<HTMLInputElement>('[data-account-name-input="account:codex"]')!;
    vi.mocked(apiMock).mockClear();
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(host.querySelector("[data-account-name-input]")).toBeNull();
    expect(apiCalls("PATCH")).toEqual([]);
  });

  it("the xAI provider with its bots there: one row 'Connected · your bots there too', Disconnect on its page only", async () => {
    fixture.instances = [instance("grok", "grokAgent", "Grok", signedIn("ada@example.com"))];
    const bridge = { linked: true, enabled: true, orgAllowed: true, keySet: true, bots: ["Scout"], mayCallOwner: false, mayTextOwner: true, webhookUrl: "https://bots.example.test/hook" };
    vi.mocked(apiMock).mockImplementation(async (path: string, init?: RequestInit) => (path === "/api/me/grok-bridge" ? bridge : answers(path, init)));
    try {
      await render();
      const rows = host.querySelectorAll<HTMLElement>('[data-provider="xai"]');
      expect(rows).toHaveLength(1);
      expect(rows[0]!.querySelector("[data-provider-summary]")!.textContent).toBe("Connected · your bots there too");
      expect(rows[0]!.querySelector("[data-bots-link-action], [data-provider-action]")).toBeNull();
      expect(rows[0]!.getAttribute("data-settings-row"), "a search still finds the link").toBe("providers.botsLink");
    } finally {
      vi.mocked(apiMock).mockImplementation(async (path: string, init?: RequestInit) => answers(path, init));
    }
  });
});

describe("Settings > Providers, in an organization", () => {
  beforeEach(() => {
    fixture.org = ORG;
    fixture.config = { viewer: { operator: false, role: "admin" } };
    fixture.instances = [instance("mistral", "mistral", "Mistral"), instance("codex", "codex", "Codex", { access: "subscription" })];
    fixture.mine = [
      mine("mistral", "mistral", "Mistral", { orgKey: true, myTurns: "org-key" }),
      mine("codex", "codex", "Codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
    ];
  });

  // Changed on the owner's request (M-20261214-019, "hide that in that
  // section"): the Connected accounts section no longer shows the link to the
  // console. This test used to expect that link at the top of the section (#6411).
  it("shows no console link in Connected accounts and keeps a personal key", async () => {
    await render();
    expect(host.querySelector("[data-providers-console]")).toBeNull();
    expect(host.querySelector('[data-settings-card="providers.list"] a[href*="/console/"]')).toBeNull();
    expect(host.querySelector('[data-settings-card="providers.list"]')?.textContent).not.toContain("Manage in Perspicax");
    await click(host.querySelector("[data-add-provider-open]"));
    await click(host.querySelector('[data-add-provider-choice="mistral"]'));
    expect(host.textContent).not.toContain("For the organization");
    expect(host.querySelector("[data-provider-key-dialog]")).toBeNull();
    expect(host.querySelector('[data-personal-provider-key-input="mistral"]')).not.toBeNull();
  });

  it("hides the organization band and what the organization pays for (it still applies, out of sight)", async () => {
    await render();
    expect(host.querySelector("[data-providers-org-band]")).toBeNull();
    expect(host.querySelector("[data-org-band]")).toBeNull();
    expect(host.querySelector('[data-provider="mistral"]')).toBeNull();
    expect(host.querySelector('a[href*="/console/settings"]')).toBeNull();
    expect(host.querySelector("[data-view-as-member]"), "no View as a member").toBeNull();
  });

  it("a member signed in with a vendor still adds their own key for it, in the page's API key section (the key Grok voice uses, say)", async () => {
    await page("openai");
    expect(host.querySelector('[data-provider-line="account:codex"] [data-provider-action="signOut"]')).not.toBeNull();
    const open = host.querySelector<HTMLElement>('[data-settings-group="provider-key"] [data-provider-add-key-open]')!;
    expect(open, "Add key in the API key section").not.toBeNull();
    expect(open.textContent).toBe("Add key");
    await click(open);
    const input = host.querySelector<HTMLInputElement>('[data-provider-add-key] [data-personal-provider-key-input="openai"]')!;
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "sk-test-123");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(apiMock).mockClear();
    await click([...host.querySelectorAll<HTMLElement>("[data-provider-add-key] button")].find((button) => button.textContent === "Save"));
    expect(apiCalls("PUT")).toEqual([["/api/me/providers/keys/openai", JSON.stringify({ key: "sk-test-123" })]]);
  });

  it("offers the key once: not in Advanced when a line of the page already holds it", async () => {
    fixture.keys = [{ provider: "openai", last4: "1234" }];
    await page("openai");
    expect(host.querySelector('[data-provider-line="personal-key:openai"]'), "the saved key is a line of its own").not.toBeNull();
    expect(host.querySelector("[data-provider-add-key-open]")).toBeNull();
  });

  it("keeps the person's own sign-in: Connected on the list, Sign out on the page; image generation read-only", async () => {
    await render();
    const openai = host.querySelector<HTMLElement>('[data-provider="openai"]')!;
    expect(openai).not.toBeNull();
    expect(openai.querySelector("[data-provider-summary]")!.textContent).toBe("Connected");
    expect(openai.querySelector("[data-provider-action]")).toBeNull();
    await page("openai");
    expect(host.querySelector('[data-provider-line="account:codex"] [data-provider-action="signOut"]')!.textContent).toBe("Sign out");
    await render();
    const services = host.querySelector('[data-settings-card="providers.services"]')!;
    expect(services.querySelector('[data-settings-card="connections.image"]')).toBeNull();
    expect(services.querySelector('[data-settings-row="providers.imageGen"]')).not.toBeNull();
  });

  it("#4435: a member adds their own account beside the first one (Claude, the ChatGPT plan), no administrator", async () => {
    fixture.config = { viewer: { operator: false, role: "member" } };
    // what the server really sends a member: its member view of each engine
    const memberView = createMemberInstanceView(() => ({ engineNameForPerson: (_id: string, name: string) => name }));
    fixture.instances = [
      instance("claude", "claudeAgent", "Claude Code", { access: "subscription" }),
      instance("codex", "codex", "Codex", { access: "subscription", snapshot: { state: "available", authenticated: true, chatgptPlan: true } }),
    ].map((entry) => memberView(entry, "member-1") as InstanceInfo);
    fixture.mine = [
      mine("claude", "claudeAgent", "Claude Code", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
      mine("codex", "codex", "Codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
    ];
    await page("anthropic");
    const claude = host.querySelector('[data-settings-group="provider-accounts"] [data-provider-add-account]');
    expect(claude, "Add account under Accounts").not.toBeNull();
    expect(claude!.textContent).toBe("Add Claude account");
    // a member picks no folder of the server's own: the field is not offered
    await click(claude!.querySelector("button"));
    expect(claude!.querySelector("form"), "the add form opens").not.toBeNull();
    expect(claude!.textContent).not.toContain("Advanced");
    expect(claude!.querySelectorAll("form input")).toHaveLength(1);
    await page("openai");
    const plan = host.querySelector('[data-settings-group="provider-accounts"] [data-provider-add-account]');
    expect(plan, "Add another plan account under Accounts").not.toBeNull();
    const planButton = plan!.querySelector("button");
    expect(planButton, "the plan adder shows from the member's own copy of the engine").not.toBeNull();
    await click(planButton);
    const input = plan!.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "My plan");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(apiMock).mockClear();
    await click(plan!.querySelector('button[type="submit"]'));
    expect(apiCalls("POST")).toEqual([["/api/instances/chatgpt-accounts", JSON.stringify({ displayName: "My plan" })]]);
    // providerAccountsChanged: the person's own accounts and engines load again
    expect(vi.mocked(apiMock).mock.calls.some(([path]) => path === "/api/me/providers"), "the person's own list reloads").toBe(true);
  });

  // M-20261207-051: "I tried to add a new Claude account: nothing happens".
  // The account was created, but the page draws a person's accounts from the
  // organization's list in their settings, read when the app opened; the
  // server now sends the list naming the account (a config frame) at the add.
  it("the Claude account a person adds gets its row and Sign in once their settings name it", async () => {
    const id = "claude-00000001-aaaa-4bbb-8ccc-dddddddddddd";
    fixture.config = { viewer: { operator: false, role: "member" }, allowedEngines: ["claude"], ownAccountsOutsideList: true };
    const memberView = createMemberInstanceView(() => ({ engineNameForPerson: (_id: string, name: string) => name }));
    fixture.instances = [instance("claude", "claudeAgent", "Claude Code", { access: "subscription" })].map((entry) => memberView(entry, "member-1") as InstanceInfo);
    fixture.mine = [mine("claude", "claudeAgent", "Claude Code", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" })];
    fixture.answer = (path, init) => {
      if (path !== "/api/instances/claude-accounts" || init?.method !== "POST") return undefined;
      // what the server answers and lists next: the person's new account, not signed in
      fixture.instances = [...fixture.instances, memberView(instance(id, "claudeAgent", "Work", { access: "subscription", snapshot: { state: "available", authenticated: false } }), "member-1") as InstanceInfo];
      fixture.mine = [...fixture.mine!, mine(id, "claudeAgent", "Work", { subscription: { supported: true, signedIn: false } })];
      return { instanceId: id, instances: fixture.instances };
    };
    await page("anthropic");
    const add = host.querySelector('[data-settings-group="provider-accounts"] [data-provider-add-account]')!;
    await click(add.querySelector("button"));
    const input = add.querySelector<HTMLInputElement>("form input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Work");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(add.querySelector('button[type="submit"]'));
    expect(apiCalls("POST")).toContainEqual(["/api/instances/claude-accounts", JSON.stringify({ displayName: "Work" })]);
    await page("anthropic");
    // the settings the app read when it opened: the page has nothing to draw
    expect(host.querySelector(`[data-provider-line="account:${id}"]`), "what the person saw: nothing").toBeNull();
    // the person's settings as the server sends them after the add
    fixture.config = { ...fixture.config, allowedEngines: ["claude", id] };
    await page("anthropic");
    const row = host.querySelector<HTMLElement>(`[data-provider-line="account:${id}"]`)!;
    expect(row, "the new account's row").not.toBeNull();
    expect(row.querySelector("[data-provider-account-line]")!.textContent).toContain("Not connected");
    expect(row.querySelector('[data-provider-action="signIn"]')!.textContent).toBe("Sign in");
  });

  it("renames an account for this person alone: PUT /api/me/engines/:id/name (#4376)", async () => {
    await page("openai");
    await click(host.querySelector('[data-account-rename="account:codex"]'));
    const input = host.querySelector<HTMLInputElement>('[data-account-name-input="account:codex"]')!;
    expect(input.closest("[data-keeps-escape]"), "Escape cancels the rename, not the page").not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Team plan");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(apiMock).mockClear();
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle();
    expect(apiCalls("PUT")).toEqual([["/api/me/engines/codex/name", JSON.stringify({ name: "Team plan" })]]);
    expect(apiCalls("PATCH"), "never the organization's engine").toEqual([]);
  });

  it("gives an account its default name back when the person empties the name (#4376 review)", async () => {
    await page("openai");
    await click(host.querySelector('[data-account-rename="account:codex"]'));
    const input = host.querySelector<HTMLInputElement>('[data-account-name-input="account:codex"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(apiMock).mockClear();
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle();
    expect(apiCalls("PUT")).toEqual([["/api/me/engines/codex/name", JSON.stringify({ name: "" })]]);
  });
});

// #4384 (#4329 lot 6): "Runs with" on the provider's page, the answer on
// screen to "how do I use pi with this provider": between the API key (or
// Your bots there) and Models, its words in plain language, the tool named
// only in the opened list, a pick saved as the person's default for it.
describe("Runs with on a provider's page (#4384)", () => {
  const openaiKey = () => instance("openai", "openai-compat", "OpenAI", { models: { default: "gpt-6", options: [{ id: "gpt-6", label: "GPT-6" }] } });
  const pi = () => instance("pi", "piAgent", "pi", { access: "custom", models: { default: "openai/gpt-6", options: [{ id: "openai/gpt-6", label: "GPT-6" }] } });

  it("says what runs the bots with this provider, between the key and Models, and saves the pick as the person's default", async () => {
    fixture.instances = [openaiKey(), pi()];
    await page("openai");
    const root = host.querySelector<HTMLElement>('[data-provider-page="openai"]')!;
    const section = root.querySelector<HTMLElement>('[data-settings-group="provider-runs-with"]');
    expect(section, "drawn: built in and pi can both run it").not.toBeNull();
    const key = root.querySelector('[data-settings-group="provider-key"]')!;
    const models = root.querySelector('[data-settings-group="provider-models"]')!;
    expect(key.compareDocumentPosition(section!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section!.compareDocumentPosition(models) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(visibleText(section!)).toContain("Runs with");
    expect(visibleText(section!)).toContain("What runs your bots when they use OpenAI.");
    const pill = section!.querySelector<HTMLButtonElement>('[data-runs-with="settings"] button[data-pill-select]')!;
    expect(pill.textContent).toBe("Built in (recommended)");
    for (const name of TOOL_NAMES) expect(visibleText(section!), name).not.toContain(name);
    await click(pill);
    const options = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual([
      "Built in (recommended)Sagax talks to the provider directly",
      "piAn open engine that works with many providers",
    ]);
    await click(options[1]);
    expect(apiCalls("PUT")).toEqual([["/api/me/models", JSON.stringify({ harnessByProvider: { openai: "piAgent" } })]]);
    expect(section!.querySelector('[data-runs-with="settings"]')!.getAttribute("data-runs-with-value")).toBe("piAgent");
    expect(section!.querySelector("button[data-pill-select]")!.textContent).toBe("pi");
  });

  it("reads the person's saved default, in Quebec French", async () => {
    setLocale("fr");
    fixture.instances = [openaiKey(), pi()];
    fixture.harnessByProvider = { openai: "piAgent" };
    await page("openai");
    const section = host.querySelector<HTMLElement>('[data-settings-group="provider-runs-with"]')!;
    expect(visibleText(section)).toContain("Roule avec");
    expect(visibleText(section)).toContain("Ce qui fait rouler tes bots quand ils utilisent OpenAI.");
    expect(section.querySelector("button[data-pill-select]")!.textContent).toBe("pi");
  });

  it("is absent where one engine only can run the provider", async () => {
    fixture.instances = [openaiKey()];
    await page("openai");
    expect(host.querySelector('[data-settings-group="provider-runs-with"]')).toBeNull();
  });
});

// #4415 (the owner 2026-11-15, on a provider's Accounts: "I should be able to
// delete accounts", "why does the first one says connect claude ?? I already
// have the sign in button", "This looks awful.", "I signed into one account
// for chatgpt and it shows two rows"): one sign-in is one row; one state and
// one way in or out per row, the older per-engine blocks never drawn in it; a
// sign-in runs in the row, its state in place of the button, its step under
// it with no card; an added account is removed from its row, and a refusal
// names the bots to move. The states of each provider with accounts.
describe("A provider's accounts: sign in, sign out and remove in the row (#4415)", () => {
  const uuid = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`;
  const later = () => new Date(Date.now() + 10 * 60_000).toISOString();
  const signedOut = { access: "subscription" as const, snapshot: { state: "available" as const, authenticated: false } };
  const posts = () => apiCalls("POST");
  const line = (rowId: string) => host.querySelector<HTMLElement>(`[data-provider-line="${rowId}"]`)!;
  const type = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  /** No older block of one engine inside an account row: its own Connect, Connected or Disconnect. */
  const noOldBlocks = (root: Element) => {
    expect(root.querySelector("[data-engine-connect], [data-engine-connected], [data-claude-sign-in], [data-device-sign-in], [data-chatgpt-plan-sign-in], [data-my-engine], [data-grok-accounts]")).toBeNull();
    expect(visibleText(root)).not.toMatch(/Connect (Claude|ChatGPT|Grok)|Disconnect/);
  };
  /** The flow's step sits in the row: no card in a card, no brand colour, no full-width button. */
  const quietSteps = (steps: HTMLElement) => {
    // no card: nothing framed inside the row
    for (const node of [steps, ...steps.querySelectorAll<HTMLElement>("div, form, p")]) {
      expect(node.className.toString(), node.outerHTML.slice(0, 80)).not.toMatch(/\bborder\b|\bborder-hairline|\bbg-app\b|\brounded-(lg|xl)\b/);
    }
    // no brand-coloured or full-width button
    for (const node of steps.querySelectorAll<HTMLElement>("button, a")) {
      expect(node.className.toString(), node.outerHTML.slice(0, 80)).not.toMatch(/\bbg-accent\b|\bw-full\b|\bbg-white\b/);
    }
    expect(steps.querySelector<HTMLElement>("[data-sign-in-open]")!.className).toContain("rounded-full");
    expect(steps.querySelectorAll("button, a").length, "never a stack of buttons").toBeLessThanOrEqual(3);
  };
  afterEach(() => { vi.useRealTimers(); });

  describe("in an organization (the person's own sign-ins)", () => {
    beforeEach(() => {
      fixture.org = ORG;
      fixture.config = { viewer: { operator: false, role: "admin" } };
    });

    it("Claude, four accounts all signed out: one Sign in per account, Remove on each, no 'Connect Claude' anywhere", async () => {
      const ids = ["claude", `claude-${uuid(1)}`, `claude-${uuid(2)}`, `claude-${uuid(3)}`];
      const names = ["Claude Code", "Work", "Lab", "Side"];
      fixture.instances = ids.map((id, at) => instance(id, "claudeAgent", names[at]!, signedOut));
      fixture.mine = ids.map((id, at) => mine(id, "claudeAgent", names[at]!, { subscription: { supported: true, signedIn: false } }));
      await page("anthropic");
      const accounts = host.querySelector<HTMLElement>('[data-settings-group="provider-accounts"]')!;
      const rows = [...accounts.querySelectorAll<HTMLElement>("[data-provider-account]")];
      expect(rows).toHaveLength(4);
      for (const row of rows) {
        expect(row.querySelectorAll('[data-provider-action="signIn"]'), row.dataset.providerLine).toHaveLength(1);
        expect(row.querySelector("[data-provider-account-line]")!.textContent).toContain("Not connected");
      }
      // #4426: the first account too, while the provider keeps another one
      expect(rows.map((row) => Boolean(row.querySelector('[data-provider-action="remove"]')))).toEqual([true, true, true, true]);
      noOldBlocks(accounts);
    });

    it("Claude, a sign-in in progress: the row's button becomes the flow's state; one sentence, the page, the code field, Finish; Cancel is quiet", async () => {
      const id = `claude-${uuid(1)}`;
      fixture.instances = [instance("claude", "claudeAgent", "Claude Code", signedOut), instance(id, "claudeAgent", "Work", signedOut)];
      fixture.mine = [
        mine("claude", "claudeAgent", "Claude Code", { subscription: { supported: true, signedIn: false } }),
        mine(id, "claudeAgent", "Work", { subscription: { supported: true, signedIn: false } }),
      ];
      fixture.answer = (path) => path === `/api/me/engines/${id}/login/start`
        ? { auth: { phase: "waiting", flowId: "flow-1", authorizationUrl: "https://claude.ai/oauth/authorize?code=true", expiresAt: later() } }
        : path.startsWith(`/api/me/engines/${id}/login/`) ? { ok: true } : undefined;
      await page("anthropic");
      vi.mocked(apiMock).mockClear();
      await click(line(`account:${id}`).querySelector('[data-provider-action="signIn"]'));
      expect(posts()).toEqual([[`/api/me/engines/${id}/login/start`, "{}"]]);
      const row = line(`account:${id}`);
      expect(row.querySelector('[data-provider-action="signIn"]'), "replaced, not shown beside it").toBeNull();
      expect(row.querySelector("[data-sign-in-state]")!.textContent).toContain("Waiting for sign-in");
      const steps = row.querySelector<HTMLElement>(`[data-sign-in-steps="account:${id}"]`)!;
      expect(visibleText(steps)).toContain("Paste only a code from a sign-in started here; your bots share this subscription's limits.");
      expect(visibleText(steps)).toMatch(/Expires at /);
      expect(steps.querySelector<HTMLAnchorElement>("[data-sign-in-open]")!.href).toBe("https://claude.ai/oauth/authorize?code=true");
      quietSteps(steps);
      noOldBlocks(host.querySelector('[data-settings-group="provider-accounts"]')!);
      // the other account keeps its own Sign in
      expect(line("account:claude").querySelector('[data-provider-action="signIn"]')).not.toBeNull();
      await type(steps.querySelector<HTMLInputElement>("[data-sign-in-code-input]")!, " pasted-code-123 ");
      await click(steps.querySelector("[data-sign-in-finish]"));
      expect(posts().at(-1)).toEqual([`/api/me/engines/${id}/login/complete`, JSON.stringify({ flowId: "flow-1", code: "pasted-code-123" })]);
      expect(line(`account:${id}`).querySelector("[data-sign-in-state], [data-sign-in-steps]"), "done: the row says it").toBeNull();
      // the server now says it is signed in: one state, one way out
      fixture.mine = [fixture.mine[0]!, mine(id, "claudeAgent", "Work", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" })];
      await page("anthropic");
      const done = line(`account:${id}`);
      expect(done.querySelector("[data-provider-account-line]")!.textContent).toBe("Connected");
      expect([...done.querySelectorAll("[data-provider-action]")].map((node) => node.getAttribute("data-provider-action"))).toEqual(["signOut", "remove"]);
      noOldBlocks(done);
    });

    it("Cancel ends the sign-in and gives the row its Sign in back", async () => {
      fixture.instances = [instance("claude", "claudeAgent", "Claude Code", signedOut)];
      fixture.mine = [mine("claude", "claudeAgent", "Claude Code", { subscription: { supported: true, signedIn: false } })];
      fixture.answer = (path) => path === "/api/me/engines/claude/login/start"
        ? { auth: { phase: "waiting", flowId: "flow-2", authorizationUrl: "https://claude.ai/oauth/authorize", expiresAt: later() } }
        : path.startsWith("/api/me/engines/claude/login/") ? { ok: true } : undefined;
      await page("anthropic");
      await click(line("account:claude").querySelector('[data-provider-action="signIn"]'));
      const cancel = line("account:claude").querySelector<HTMLElement>("[data-sign-in-cancel]")!;
      expect(cancel.className, "a quiet action").not.toMatch(/bg-control|bg-accent|w-full/);
      await click(cancel);
      expect(posts().at(-1)).toEqual(["/api/me/engines/claude/login/cancel", JSON.stringify({ flowId: "flow-2" })]);
      expect(line("account:claude").querySelector('[data-provider-action="signIn"]')).not.toBeNull();
      expect(line("account:claude").querySelector("[data-sign-in-steps], [data-sign-in-state]")).toBeNull();
    });

    it("OpenAI, one sign-in read by two engines (Codex and the ChatGPT plan) is ONE account: one row, one state, Sign out", async () => {
      fixture.instances = [instance("codex", "codex", "Codex", { access: "subscription" }), instance("chatgpt", "codex", "ChatGPT plan", { access: "subscription" })];
      fixture.mine = [
        mine("codex", "codex", "Codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
        mine("chatgpt", "codex", "ChatGPT plan", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", sharesSignInWith: "codex" }),
      ];
      await render();
      expect(host.querySelector('[data-provider="openai"] [data-provider-summary]')!.textContent, "never '2 accounts connected'").toBe("Connected");
      await page("openai");
      const accounts = host.querySelector<HTMLElement>('[data-settings-group="provider-accounts"]')!;
      const rows = accounts.querySelectorAll<HTMLElement>("[data-provider-account]");
      expect(rows).toHaveLength(1);
      // one way out (Sign out); M-20261215-005: the only account has its Remove too
      expect([...rows[0]!.querySelectorAll("[data-provider-action]")].map((node) => node.getAttribute("data-provider-action"))).toEqual(["signOut", "remove"]);
      noOldBlocks(accounts);
      vi.mocked(apiMock).mockClear();
      fixture.answer = (path) => path === "/api/me/engines/codex/login/sign-out" ? { ok: true } : undefined;
      await click(rows[0]!.querySelector('[data-provider-action="signOut"]'));
      expect(posts()).toEqual([["/api/me/engines/codex/login/sign-out", "{}"]]);
    });

    it("OpenAI, a device code: the code to enter, the page, no paste field; done once the server says so", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setTimeout", "clearTimeout"] });
      fixture.instances = [instance("codex", "codex", "Codex", signedOut)];
      fixture.mine = [mine("codex", "codex", "Codex", { subscription: { supported: true, signedIn: false } })];
      let phase = "waiting";
      fixture.answer = (path) => path === "/api/me/engines/codex/login/start"
        ? { auth: { phase: "waiting", flowId: "flow-3", authorizationUrl: "https://auth.openai.com/codex/device", userCode: "ABCD-EFGH", expiresAt: later() } }
        : path.startsWith("/api/me/engines/codex/login/status") ? { auth: { phase, flowId: "flow-3", authorizationUrl: null, expiresAt: null } } : undefined;
      await page("openai");
      await click(line("account:codex").querySelector('[data-provider-action="signIn"]'));
      const steps = line("account:codex").querySelector<HTMLElement>("[data-sign-in-steps]")!;
      expect(steps.querySelector("[data-sign-in-code]")!.textContent).toContain("ABCD-EFGH");
      expect(steps.querySelector("[data-sign-in-code-input]")).toBeNull();
      expect(visibleText(steps)).toContain("Enter this code on the sign-in page; your bots share this subscription's limits.");
      quietSteps(steps);
      phase = "succeeded";
      await act(async () => { vi.advanceTimersByTime(2100); });
      await settle();
      expect(apiCalls("GET").length + vi.mocked(apiMock).mock.calls.filter(([path]) => String(path).includes("/login/status")).length).toBeGreaterThan(0);
      expect(line("account:codex").querySelector("[data-sign-in-state], [data-sign-in-steps]"), "signed in: the row says it").toBeNull();
    });

    // M-20261207-032: an empty second sign-in was a second row with the
    // first one's name, "Not connected", that nothing could remove
    it("xAI: no row for a second sign-in that does not exist; once the first is in, the second signs in with its own code", async () => {
      fixture.instances = [instance("grok", "grokAgent", "Grok", signedOut)];
      fixture.mine = [mine("grok", "grokAgent", "Grok", { subscription: { supported: true, signedIn: false }, accounts: [{ slot: "primary", signedIn: false }, { slot: "second", signedIn: false }] })];
      await page("xai");
      let accounts = host.querySelector<HTMLElement>('[data-settings-group="provider-accounts"]')!;
      expect([...accounts.querySelectorAll<HTMLElement>("[data-provider-account]")].map((row) => row.dataset.providerLine)).toEqual(["account:grok"]);
      expect(accounts.querySelector("[data-provider-add-second]"), "the first sign-in comes first").toBeNull();
      expect(visibleText(accounts)).not.toContain("Switch between accounts");

      fixture.mine = [mine("grok", "grokAgent", "Grok", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", accounts: [{ slot: "primary", signedIn: true }, { slot: "second", signedIn: false }] })];
      fixture.answer = (path) => path === "/api/me/engines/grok/login/start?account=second"
        ? { auth: { phase: "waiting", flowId: "flow-4", authorizationUrl: "https://accounts.x.ai/device?user_code=WXYZ-1234", userCode: "WXYZ-1234", expiresAt: later() } }
        : undefined;
      await page("xai");
      accounts = host.querySelector<HTMLElement>('[data-settings-group="provider-accounts"]')!;
      expect([...accounts.querySelectorAll<HTMLElement>("[data-provider-account]")].map((row) => row.dataset.providerLine)).toEqual(["account:grok"]);
      noOldBlocks(accounts);
      const add = accounts.querySelector<HTMLElement>("[data-provider-add-second]")!;
      expect(visibleText(add)).toContain("Connect a second Grok account");
      await click(add.querySelector("[data-sign-in-start]"));
      expect(posts().at(-1)).toEqual(["/api/me/engines/grok/login/start?account=second", "{}"]);
      const steps = add.querySelector<HTMLElement>("[data-sign-in-steps]")!;
      expect(steps.querySelector("[data-sign-in-code]")!.textContent).toContain("WXYZ-1234");
      quietSteps(steps);
    });

    it("does not give a second login the primary instance's plan (#6870)", async () => {
      fixture.instances = [instance("grok", "grokAgent", "Grok", { access: "subscription" })];
      fixture.mine = [mine("grok", "grokAgent", "Grok", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", accounts: [{ slot: "primary", signedIn: true }, { slot: "second", signedIn: true }] })];
      reports.publish({ providers: [{ id: "grok", instanceId: "grok", name: "Grok", plan: "pro", ok: true, error: null }] });
      await page("xai");
      expect(line("account:grok").querySelector("[data-provider-account-line]")!.textContent).toBe("Connected · Pro");
      expect(line("account:grok#second").querySelector("[data-provider-account-line]")!.textContent).toBe("Connected");
    });

    it("xAI: the person removes their second sign-in, connected or not, after one confirmation", async () => {
      for (const expired of [false, true]) {
        fixture.instances = [instance("grok", "grokAgent", "Grok", { access: "subscription" })];
        fixture.mine = [mine("grok", "grokAgent", "Grok", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", accounts: [{ slot: "primary", signedIn: true }, { slot: "second", signedIn: true, ...(expired ? { expired: true } : {}), email: "second@example.test" }] })];
        fixture.answer = (path) => path === "/api/me/engines/grok/login/sign-out?account=second" ? { ok: true } : undefined;
        await page("xai");
        const second = line("account:grok#second");
        expect(visibleText(second)).toContain("Second Grok account");
        expect(visibleText(second)).toContain("second@example.test");
        vi.mocked(apiMock).mockClear();
        await click(second.querySelector<HTMLElement>('[data-provider-action="remove"] button'));
        expect(dialog()!.textContent, "one confirmation first").toContain("No bot uses this account.");
        expect(posts()).toEqual([]);
        await confirmDialog();
        expect(posts()).toEqual([["/api/me/engines/grok/login/sign-out?account=second", "{}"]]);
      }
    });

    it("removes an added account from the person's own list (DELETE /api/me/engines/:id)", async () => {
      const id = `chatgpt-${uuid(4)}`;
      fixture.instances = [instance("codex", "codex", "Codex", signedOut), instance(id, "codex", "Side plan", signedOut)];
      fixture.mine = [mine("codex", "codex", "Codex", { subscription: { supported: true, signedIn: false } }), mine(id, "codex", "Side plan", { subscription: { supported: true, signedIn: false } })];
      fixture.answer = (path, init) => path === `/api/me/engines/${id}` && init?.method === "DELETE" ? { ok: true } : undefined;
      await page("openai");
      const remove = line(`account:${id}`).querySelector<HTMLElement>('[data-provider-action="remove"] button')!;
      await click(remove);
      expect(dialog()!.textContent, "one confirmation first").toContain("No bot uses this account.");
      expect(apiCalls("DELETE")).toEqual([]);
      await confirmDialog();
      expect(vi.mocked(apiMock).mock.calls.some(([path, init]) => path === `/api/me/engines/${id}` && (init as RequestInit | undefined)?.method === "DELETE")).toBe(true);
    });

    // #4426 ("I should be able to delete accounts"): the first account too
    it("removes the first of several accounts, connected, in one gesture: Sign out and Remove side by side", async () => {
      const id = `chatgpt-${uuid(8)}`;
      fixture.instances = [instance("codex", "codex", "Codex", { access: "subscription" }), instance("chatgpt", "codex", "ChatGPT plan", { access: "subscription" }), instance(id, "codex", "Side plan", signedOut)];
      fixture.mine = [
        mine("codex", "codex", "Codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
        mine("chatgpt", "codex", "ChatGPT plan", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", sharesSignInWith: "codex" }),
        mine(id, "codex", "Side plan", { subscription: { supported: true, signedIn: false } }),
      ];
      fixture.answer = (path, init) => path === "/api/me/engines/codex" && init?.method === "DELETE" ? { ok: true } : undefined;
      await page("openai");
      vi.mocked(apiMock).mockClear();
      const first = line("account:codex");
      expect([...first.querySelectorAll("[data-provider-action]")].map((node) => node.getAttribute("data-provider-action"))).toEqual(["signOut", "remove"]);
      const remove = first.querySelector<HTMLElement>('[data-provider-action="remove"] button')!;
      await click(remove);
      expect(dialog(), "the page's one confirm").not.toBeNull();
      await confirmDialog();
      expect(vi.mocked(apiMock).mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "DELETE").map(([path]) => path)).toEqual(["/api/me/engines/codex"]);
      expect(posts().some(([path]) => String(path).endsWith("/login/sign-out")), "no sign-out first").toBe(false);
    });

    // #4426 kept the only account (its row is where to sign in); no decision
    // carried that limit and M-20261215-005 lifts it on an organization
    // server: the person takes it off their own list, connected or not, the
    // engine stays for everyone else and Add a provider offers it back.
    it("the only account is removed from the person's own list too, connected or not (M-20261215-005)", async () => {
      for (const signedIn of [true, false]) {
        fixture.instances = [instance("grok", "grokAgent", "Grok", { access: "subscription" })];
        fixture.mine = [mine("grok", "grokAgent", "Grok", { subscription: { supported: true, signedIn }, ...(signedIn ? { myTurns: "subscription" as const } : {}) })];
        fixture.answer = (path, init) => path === "/api/me/engines/grok" && init?.method === "DELETE" ? { ok: true } : undefined;
        await page("xai");
        expect([...line("account:grok").querySelectorAll("[data-provider-action]")].map((node) => node.getAttribute("data-provider-action"))).toEqual([signedIn ? "signOut" : "signIn", "remove"]);
        vi.mocked(apiMock).mockClear();
        await click(line("account:grok").querySelector<HTMLElement>('[data-provider-action="remove"] button'));
        expect(dialog(), "one confirmation first").not.toBeNull();
        await confirmDialog();
        expect(apiCalls("DELETE").map(([path]) => path)).toEqual(["/api/me/engines/grok"]);
      }
    });
  });

  describe("on a solo server (the server's own sign-ins)", () => {
    it("Claude, the first account, connected, is removed from the server in one gesture; an account the person added stays removable, the sole first account has nothing to remove (#4426)", async () => {
      const id = `claude-${uuid(9)}`;
      const connected = { access: "subscription" as const, snapshot: { state: "available" as const, authenticated: true, account: { email: "ada@example.com" } } };
      fixture.instances = [instance("claude", "claudeAgent", "Claude Code", connected), instance(id, "claudeAgent", "Work", connected)];
      fixture.answer = (path, init) => {
        if (path !== "/api/instances/claude" || init?.method !== "DELETE") return undefined;
        fixture.instances = fixture.instances.slice(1);
        return { instances: fixture.instances };
      };
      await page("anthropic");
      vi.mocked(apiMock).mockClear();
      const remove = line("account:claude").querySelector<HTMLElement>('[data-provider-action="remove"] button')!;
      await click(remove);
      await confirmDialog();
      expect(apiCalls("DELETE").map(([path]) => path)).toEqual(["/api/instances/claude"]);
      await page("anthropic");
      // the account the person added can still be removed (the server accepts it, #4426)
      expect(line(`account:${id}`).querySelector('[data-provider-action="remove"]'), "an added account stays removable").not.toBeNull();
    });

    it("the only account of a provider, the first one, has nothing to remove (#4426)", async () => {
      const connected = { access: "subscription" as const, snapshot: { state: "available" as const, authenticated: true, account: { email: "ada@example.com" } } };
      fixture.instances = [instance("claude", "claudeAgent", "Claude Code", connected)];
      await page("anthropic");
      expect(line("account:claude").querySelector('[data-provider-action="remove"]')).toBeNull();
    });

    it("OpenAI, several accounts all signed out: one Sign in each, Remove on each", async () => {
      fixture.instances = [
        instance("codex", "codex", "Codex", { ...signedOut, authentication: { method: "device-code" } }),
        instance("chatgpt", "codex", "ChatGPT plan", { ...signedOut, authentication: { method: "browser-pkce" } }),
        instance(`chatgpt-${uuid(5)}`, "codex", "Side plan", { ...signedOut, authentication: { method: "browser-pkce" } }),
      ];
      await page("openai");
      const accounts = host.querySelector<HTMLElement>('[data-settings-group="provider-accounts"]')!;
      const rows = [...accounts.querySelectorAll<HTMLElement>("[data-provider-account]")];
      expect(rows).toHaveLength(3);
      for (const row of rows) expect(row.querySelectorAll('[data-provider-action="signIn"]')).toHaveLength(1);
      expect(rows.map((row) => Boolean(row.querySelector('[data-provider-action="remove"]')))).toEqual([true, true, true]);
      noOldBlocks(accounts);
    });

    it("OpenAI, the ChatGPT plan signs in on its page: it opens at once, the row waits, nothing to paste", async () => {
      opened.links = [];
      fixture.instances = [instance("chatgpt", "codex", "ChatGPT plan", { ...signedOut, authentication: { method: "browser-pkce" } })];
      const url = "https://auth.openai.com/api/accounts/authorize?client_id=app_example";
      fixture.answer = (path) => path === "/api/instances/chatgpt/auth/start" ? { auth: { phase: "waiting", flowId: "flow-5", authorizationUrl: url, expiresAt: later() } } : undefined;
      await page("openai");
      await click(line("account:chatgpt").querySelector('[data-provider-action="signIn"]'));
      expect(opened.links).toEqual([url]);
      const steps = line("account:chatgpt").querySelector<HTMLElement>("[data-sign-in-steps]")!;
      expect(visibleText(steps)).toContain("Finish signing in on the page that opened; your bots share this subscription's limits.");
      expect(steps.querySelector("[data-sign-in-code-input], [data-sign-in-code]")).toBeNull();
      quietSteps(steps);
      expect(line("account:chatgpt").querySelector("[data-sign-in-state]")).not.toBeNull();
    });

    it("Claude, Remove lists the bots on the account and where each goes; one click moves them and removes it (2026-11-18)", async () => {
      const id = `claude-${uuid(6)}`;
      fixture.instances = [
        instance("claude", "claudeAgent", "Claude Code", { access: "subscription", snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } }),
        instance(id, "claudeAgent", "Work", { access: "subscription", snapshot: { state: "available", authenticated: true, account: { email: "work@example.com" } } }),
      ];
      fixture.moves = {
        moves: [
          { botId: "b1", name: "Scout", via: "account", engine: "Claude Code" },
          { botId: "b2", name: "Atlas", via: "fallback", engine: "Codex" },
          { botId: "b3", name: "Juniper", via: "stays", engine: "Codex" },
        ],
        defaultModel: { via: "account", engine: "Claude Code" },
        noEngine: false,
      };
      await page("anthropic");
      vi.mocked(apiMock).mockClear();
      await click(line(`account:${id}`).querySelector<HTMLElement>('[data-provider-action="remove"] button'));
      expect(vi.mocked(apiMock).mock.calls.map(([path]) => path)).toEqual([`/api/instances/${id}/moves`]);
      const card = dialog()!;
      expect(card.querySelector("#confirm-dialog-title")!.textContent).toBe("Remove Work?");
      // what a Claude account's removal keeps, said as before
      expect(card.querySelector("#confirm-dialog-body")!.textContent).toBe("These bots use this account. Each one moves as shown, then the account is removed. This removes the account from Sagax only. Its login credentials and files stay on disk; it does not sign out of Claude.");
      expect([...card.querySelectorAll("[data-account-move]")].map((row) => row.textContent)).toEqual([
        "ScoutMoves to Claude Code, your other account",
        "AtlasMoves to Codex, its next backup",
        "JuniperKeeps Codex; its backup on this account goes",
        "Default model for new botsMoves to Claude Code, your other account",
      ]);
      expect(card.querySelector("[data-confirm-action]")!.textContent).toBe("Move and remove");
      expect(apiCalls("DELETE"), "nothing before the click").toEqual([]);
      await confirmDialog();
      expect(apiCalls("DELETE").map(([path]) => path)).toEqual([`/api/instances/${id}`]);
      expect(line(`account:${id}`).querySelector("[data-account-error]"), "never a block").toBeNull();
    });

    it("says plainly when no other engine exists, and removes anyway (2026-11-18)", async () => {
      const id = `claude-${uuid(10)}`;
      fixture.instances = [
        instance("claude", "claudeAgent", "Claude Code", { access: "subscription", snapshot: { state: "available", authenticated: true } }),
        instance(id, "claudeAgent", "Work", { access: "subscription", snapshot: { state: "available", authenticated: true } }),
      ];
      fixture.moves = { moves: [{ botId: "b1", name: "Scout", via: "none" }], noEngine: true };
      await page("anthropic");
      await click(line(`account:${id}`).querySelector<HTMLElement>('[data-provider-action="remove"] button'));
      expect(dialog()!.querySelector("#confirm-dialog-body")!.textContent).toContain("No other engine is available: these bots have no engine until you choose one.");
      expect(dialog()!.querySelector("[data-account-move]")!.textContent).toBe("ScoutNo engine until you choose one");
      await confirmDialog();
      expect(apiCalls("DELETE").map(([path]) => path)).toEqual([`/api/instances/${id}`]);
    });

    it("Sign out moves the bots on the account in the same confirmation (2026-11-18)", async () => {
      const id = `claude-${uuid(11)}`;
      fixture.instances = [
        instance("claude", "claudeAgent", "Claude Code", { access: "subscription", authentication: { method: "paste-code", signOut: true }, snapshot: { state: "available", authenticated: true } }),
        instance(id, "claudeAgent", "Work", { access: "subscription", snapshot: { state: "available", authenticated: true } }),
      ];
      fixture.moves = { moves: [{ botId: "b1", name: "Scout", via: "account", engine: "Work" }], noEngine: false };
      await page("anthropic");
      await click(line("account:claude").querySelector('[data-provider-action="signOut"]'));
      expect(dialog()!.querySelector("#confirm-dialog-title")!.textContent).toBe("Sign out of Account 1?");
      expect(dialog()!.querySelector("[data-confirm-action]")!.textContent).toBe("Move and sign out");
      expect(apiCalls("POST")).toEqual([]);
      await confirmDialog();
      expect(apiCalls("POST")).toEqual([["/api/instances/claude/auth/sign-out", JSON.stringify({ move: true })]]);
    });

    it("says the moves and the sign-in in Quebec French", async () => {
      setLocale("fr");
      const id = `claude-${uuid(7)}`;
      fixture.instances = [
        instance("claude", "claudeAgent", "Claude Code", { ...signedOut, authentication: { method: "paste-code" } }),
        instance(id, "claudeAgent", "Travail", { access: "subscription", snapshot: { state: "available", authenticated: true } }),
      ];
      fixture.answer = (path) => {
        if (path === "/api/instances/claude/auth/start") return { auth: { phase: "waiting", flowId: "flow-6", authorizationUrl: "https://claude.ai/oauth/authorize", expiresAt: later() } };
        return undefined;
      };
      await page("anthropic");
      await click(line("account:claude").querySelector('[data-provider-action="signIn"]'));
      const steps = line("account:claude").querySelector<HTMLElement>("[data-sign-in-steps]")!;
      expect(visibleText(steps)).toContain("Colle seulement un code d'une connexion lancée ici; tes bots partagent les limites de cet abonnement.");
      expect(line("account:claude").querySelector("[data-sign-in-state]")!.textContent).toContain("En attente de la connexion");
      fixture.moves = { moves: [{ botId: "b1", name: "Scout", via: "default", engine: "Codex" }, { botId: "b2", name: "Atlas", via: "none" }], noEngine: false };
      await click(line(`account:${id}`).querySelector<HTMLElement>('[data-provider-action="remove"] button'));
      expect(dialog()!.querySelector("#confirm-dialog-title")!.textContent).toBe("Retirer Travail ?");
      expect([...dialog()!.querySelectorAll("[data-account-move]")].map((row) => row.textContent)).toEqual([
        "ScoutVa sur Codex, ton moteur par défaut",
        "AtlasAucun moteur tant que tu n'en choisis pas un",
      ]);
      expect(dialog()!.querySelector("[data-confirm-action]")!.textContent).toBe("Déplacer et retirer");
    });
  });
});

// #4417: the person's default context size, at the head of the Models section
describe("Context size on a provider's page (#4417)", () => {
  const SIZES = { contextWindow: 1_000_000, contextWindows: [200_000, 1_000_000] };
  const claude = () => instance("claude", "claudeAgent", "Claude", { access: "subscription", models: { default: "claude-opus-5-5", options: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", ...SIZES }, { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
  ] } });

  it("offers the sizes the provider's models run at in the Models section, and saves the pick as the person's default", async () => {
    fixture.instances = [claude()];
    await page("anthropic");
    const models = host.querySelector<HTMLElement>('[data-settings-group="provider-models"]')!;
    const row = models.querySelector<HTMLElement>('[data-provider-context-size="anthropic"]');
    expect(row, "drawn in the Models section").not.toBeNull();
    expect(visibleText(row!)).toContain("Context size");
    expect(visibleText(row!)).toContain("The size your bots' Claude models run at, unless a bot has its own.");
    const pill = row!.querySelector<HTMLButtonElement>('[data-context-size="settings"] button[data-pill-select]')!;
    expect(pill.textContent).toBe("Each model's own");
    await click(pill);
    const options = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["Each model's own", "200K", "1M"]);
    await click(options[1]);
    expect(apiCalls("PUT")).toEqual([["/api/me/models", JSON.stringify({ contextByProvider: { anthropic: 200_000 } })]]);
    expect(row!.querySelector('[data-context-size="settings"]')!.getAttribute("data-context-size-value")).toBe("200000");
  });

  it("reads the saved default, in Quebec French", async () => {
    setLocale("fr");
    fixture.instances = [claude()];
    fixture.contextByProvider = { anthropic: 200_000 };
    await page("anthropic");
    const row = host.querySelector<HTMLElement>('[data-provider-context-size="anthropic"]')!;
    expect(visibleText(row)).toContain("Taille du contexte");
    expect(row.querySelector("button[data-pill-select]")!.textContent).toBe("200K");
  });

  it("is absent where each model has one size", async () => {
    fixture.instances = [instance("mistral", "mistral", "Mistral")];
    await page("mistral");
    expect(host.querySelector("[data-provider-context-size]")).toBeNull();
  });
});

it("shows the MiniMax failure in French", async () => {
  fixture.instances = [instance("studio", "minimaxCodeAgent", "Studio", {
    access: "subscription", authentication: { method: "device-code", signOut: false },
    snapshot: { state: "available", authenticated: false },
  })];
  await page("minimaxcode");
  setLocale("fr");
  fixture.answer = path => path.endsWith("/auth/start") ? { auth: {
    phase: "failed", message: "MiniMax Code sign-in did not finish. Start sign-in again for a new code.",
  } } : undefined;
  await click(host.querySelector('[data-provider-line="account:studio"] [data-provider-action="signIn"]'));
  expect(host.textContent).toContain("La connexion n'a pas abouti.");
});

it("offers a separate MiniMax account and reflects only its own connected state", async () => {
  const account = (id: string, authenticated: boolean) => instance(id, "minimaxCodeAgent", id, {
    access: "subscription", authentication: { method: "device-code", signOut: false },
    snapshot: { state: "available", authenticated },
  });
  fixture.instances = [account("personal", true), account("studio", false)];
  await page("minimaxcode");
  const line = (id: string) => host.querySelector('[data-provider-line="account:' + id + '"]');
  expect(line("personal")?.textContent).toContain("Connected");
  expect(line("studio")?.textContent).not.toContain("Connected");
  expect(line("studio")?.querySelector("[data-provider-remove]")?.getAttribute("title")).toContain("on disk");
  expect(host.querySelector("[data-provider-add-account]")?.textContent).toContain("Add MiniMax account");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const base = "/api/instances/studio/auth";
    fixture.answer = (path) => {
      if (path === base + "/start") return { auth: {
        phase: "waiting", flowId: "demo", expiresAt: new Date(Date.now() + 60_000).toISOString(),
        authorizationUrl: "https://account.minimax.io/oauth2/device/authorize?user_code=DEMO1234", userCode: "DEMO1234",
      } };
      if (path !== base + "/status?flowId=demo") return undefined;
      fixture.instances = [account("personal", true), account("studio", true)];
      return { auth: { phase: "succeeded", flowId: "demo", authorizationUrl: null, expiresAt: null } };
    };
    await click(line("studio")!.querySelector('[data-provider-action="signIn"]'));
    expect(!!line("studio")?.querySelector("[data-sign-in-open]")).toBe(true);
    expect(line("studio")?.querySelector("[data-sign-in-state]")?.parentElement?.classList.contains("flex-wrap")).toBe(true);
    expect(!!line("personal")?.querySelector("[data-sign-in-open]")).toBe(false);
    await act(async () => { vi.advanceTimersByTime(2000); });
    await page("minimaxcode");
    expect(line("studio")?.textContent).toContain("Connected");
    expect(line("personal")?.textContent).toContain("Connected");
    expect(!!host.querySelector("[data-sign-in-code]")).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("omits MiniMax account creation in an organization", async () => {
  fixture.org = ORG;
  fixture.instances = [instance("studio", "minimaxCodeAgent", "Studio", {
    access: "subscription", authentication: { method: "device-code", signOut: true },
    snapshot: { state: "available", authenticated: true },
  })];
  await page("minimaxcode");
  expect(host.textContent).not.toContain("Add MiniMax account");
});

it.each(["en", "fr"] as const)("keeps a retry for MiniMax sign-out waiting for the network (%s)", async lang => {
  setLocale(lang);
  fixture.instances = [instance("studio", "minimaxCodeAgent", "Studio", {
    access: "subscription", authentication: { method: "device-code", signOut: true },
    snapshot: { state: "available", authenticated: false, reason: "MiniMax Code sign-out is pending. Check your network connection and try signing out again." },
  })];
  await page("minimaxcode");
  expect(host.textContent).toContain(lang === "fr" ? "Vérifie ta connexion réseau" : "Check your network");
  expect(host.querySelector('[data-provider-action="signOut"]')).not.toBeNull();
  await render();
  const row = host.querySelector('[data-providers-active] [data-provider="minimaxcode"]');
  expect(row?.textContent).toContain(lang === "fr" ? "Vérifie ta connexion réseau" : "Check your network");
  expect(row?.querySelector("[data-provider-summary]")?.classList.contains("line-clamp-2")).toBe(false);
  expect(row?.querySelector("[data-provider-action]")).toBeNull();
  await page("minimaxcode");
  expect(host.querySelector('[data-provider-action="signOut"]')).not.toBeNull();
});
