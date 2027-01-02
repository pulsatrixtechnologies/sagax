// @vitest-environment happy-dom
// Settings split (2026-10-28, the owner): Account kept only the account;
// Security (security keys, approval rules, tool access) and Vault (the
// vault and the one-time card) are pages of their own, and Models and voice
// became Models and Voice. Nothing was removed: every moved setting is on its
// new page, the rules list is paged like the usage traces, old links and
// anchors open the new page, and the search finds each setting there.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type AppSettingsSection, type InstanceInfo } from "@/state/store";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RULES = Array.from({ length: 23 }, (_, index) => ({
  id: `rule-${String(index + 1).padStart(2, "0")}`,
  botId: "bot-a",
  botName: "Scout",
  tool: "Bash",
  scope: { command: `echo ${index + 1}` },
  behavior: index % 3 === 0 ? "deny" : index % 3 === 1 ? "ask" : "allow",
  description: `Rule ${String(index + 1).padStart(2, "0")}`,
}));

const fixture = vi.hoisted(() => ({
  section: "account" as AppSettingsSection,
  subPage: null as string | null,
  dispatch: vi.fn(),
  config: undefined as Record<string, unknown> | undefined,
  rules: [] as unknown[],
  instances: [] as InstanceInfo[],
  refreshInstances: vi.fn(),
  refreshModels: vi.fn(),
}));

const answers = (path: string, init?: RequestInit): unknown => {
  if (path === "/api/approval-rules/default") {
    return { mode: init?.method === "PUT" ? JSON.parse(String(init.body)).mode : "auto" };
  }
  if (path === "/api/approval-rules/preview") {
    return { draft: { behavior: "ask", tool: "Read", target: { kind: "any" }, botId: null }, missing: [], scope: {} };
  }
  if (path === "/api/approval-rules" && init?.method === "POST") {
    return { rule: { id: "new-rule", behavior: "ask", tool: "Read", botId: null, description: "Read files", scope: {} } };
  }
  if (path === "/api/approval-rules") return { rules: fixture.rules };
  if (path === "/api/security-keys") return { keys: [], classes: [], rpId: "localhost" };
  if (path === "/api/me/tool-grants") return { grants: [], adminOnlyAreas: [] };
  if (path === "/api/me/voice-keys") return { elevenlabs: { configured: false }, fish: { configured: false }, xai: { configured: false } };
  if (path === "/api/me/credentials/list") return { items: [], onePassword: { available: false, reason: "absent" }, wallets: {} };
  if (path === "/api/instances/codex/auth/start" || path === "/api/instances/codex/auth/status?flowId=flow-a") return { auth: { phase: "waiting", flowId: "flow-a", userCode: "ABCD-EFGH", authorizationUrl: "https://auth.openai.com/codex/device", expiresAt: null } };
  throw new Error(`no answer for ${path}`);
};

vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  const state = () => ({ appSettingsSection: fixture.section, appSettingsSubPage: fixture.subPage, instances: fixture.instances, bots: [{ id: "bot-a", name: "Scout", modelSelection: { instanceId: "grok", model: "grok-4" } }], groups: [], config: fixture.config });
  return {
    ...actual,
    api: vi.fn(async (path: string, init?: RequestInit) => answers(path, init)),
    useStore: () => ({ state: state(), dispatch: fixture.dispatch, refreshInstances: fixture.refreshInstances, refreshModels: fixture.refreshModels }),
    useStoreOptional: () => ({ state: state(), dispatch: fixture.dispatch }),
  };
});
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: {} }) }));
// D-20261211-004: Permissions > This computer draws the Mac control row, which reads the desktop app's
// capabilities (absent in this suite).
vi.mock("./settings/ComputerMacControlRow", () => ({ ComputerMacControlRow: () => null }));

const { SettingsModal } = await import("./SettingsModal");
const { MyApprovalRules } = await import("./settings/MyApprovalRules");
const { clampPageOffset } = await import("./SettingsPager");
const { openSettings, currentSettingsSection, settingsPlaceLabel, settingsSectionLabel } = await import("@/lib/settings-link");

let host: HTMLDivElement;
let root: Root;

async function render(element: Parameters<Root["render"]>[0]) {
  await act(async () => { root.render(element); });
  // the cards load their data in an effect: let the answers land
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}

async function settings(section: AppSettingsSection): Promise<HTMLElement> {
  fixture.section = section;
  const { AccountPage, BotPage, CredentialsSettings, EnginesSettings, PermissionsPage, ProviderPage, ProvidersSettings, SecurityKeySettings, VoiceSettingsPage } = await import("./lazy-settings-sections");
  await Promise.all([
    // D-20261211-004: Account, Bot and Permissions are lazy pages
    AccountPage.preload(),
    BotPage.preload(),
    PermissionsPage.preload(),
    CredentialsSettings.preload(),
    ProviderPage.preload(),
    EnginesSettings.preload(),
    ProvidersSettings.preload(),
    SecurityKeySettings.preload(),
    VoiceSettingsPage.preload(),
  ]);
  await render(createElement(SettingsModal));
  return host;
}

const rail = () => host.querySelector("nav")!;
const railLabels = () => [...rail().querySelectorAll("[data-settings-nav-row]")].map((node) => node.textContent?.trim());
const pane = () => host.querySelector<HTMLElement>("[data-settings-pane]")!;
const card = (id: string) => pane().querySelector(`[data-settings-card="${id}"]`);
const group = (id: string) => pane().querySelector(`[data-settings-group="${id}"]`);

beforeEach(() => {
  setLocale("en");
  fixture.section = "account";
  fixture.subPage = null;
  fixture.dispatch = vi.fn();
  fixture.config = { rooms: { turnTimeoutMinutes: 5 } };
  fixture.rules = RULES;
  fixture.instances = [];
  vi.mocked(api).mockClear();
  // happy-dom has no layout: every node counts as visible
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLocale("en");
  vi.useRealTimers();
});

describe("Settings split: navigation", () => {
  it("returns to the drawer button if the sidebar that opened Settings is now folded away", async () => {
    const sidebar = document.createElement("div");
    sidebar.dataset.focusSidebar = "";
    const drawer = document.createElement("button");
    drawer.dataset.drawerButton = "";
    drawer.setAttribute("aria-expanded", "false");
    const account = document.createElement("button");
    sidebar.append(drawer, account);
    document.body.append(sidebar);
    try {
      account.focus();
      await settings("account");
      await render(null);
      expect(document.activeElement === drawer).toBe(true);
    } finally {
      sidebar.remove();
    }
  });

  it("hands keyboard focus between the settings rail and the narrow page selector when one disappears", async () => {
    await settings("account");
    const search = rail().querySelector<HTMLInputElement>("[data-settings-search]")!;
    const selector = host.querySelector<HTMLSelectElement>("select")!;
    act(() => search.focus());
    search.checkVisibility = () => false;
    act(() => search.blur());
    expect(document.activeElement === selector).toBe(true);
    selector.checkVisibility = () => false;
    search.checkVisibility = () => true;
    act(() => selector.blur());
    expect(document.activeElement === search).toBe(true);
    act(() => search.blur());
    expect(document.activeElement === selector).toBe(false);
  });

  it("focuses Back when the row that opened Advanced leaves the page", async () => {
    await settings("account");
    const row = host.querySelector<HTMLButtonElement>("[data-models-page-open]")!;
    act(() => { row.focus(); row.click(); });
    fixture.subPage = "providers.models";
    await settings("account");
    const back = host.querySelector<HTMLButtonElement>("[data-settings-subpage] button")!;
    expect(back.getAttribute("aria-label")).toBe("Back to Account");
    expect(document.activeElement === back).toBe(true);
  });

  it("leaves Advanced open while the model menu handles Escape", async () => {
    await settings("engines");
    const menu = document.createElement("div");
    menu.dataset.modelMenu = "";
    pane().append(menu);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    menu.addEventListener("keydown", event => event.preventDefault());
    fixture.dispatch.mockClear();
    act(() => { menu.dispatchEvent(escape); });
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "toggleAppSettings" }));
  });

  // #4457: the reference app's rail with no group title. Updated for D-20261211-004: its six entries.
  it("lists General, Account, Usage, Bot, Permissions and Vault", async () => {
    await settings("account");
    expect(railLabels()).toEqual(["General", "Account", "Usage", "Bot", "Permissions", "Vault"]);
    expect(rail().textContent).not.toContain("Models and voice");
  });

  it("opens each new page from its entry", async () => {
    await settings("account");
    const button = [...rail().querySelectorAll("button")].find((node) => node.textContent?.trim() === "Vault")!;
    act(() => button.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: true, section: "credentials" });
  });

  it("reads in French", async () => {
    setLocale("fr");
    await settings("account");
    // Updated for D-20261211-004: the six pages in French
    expect(railLabels()).toEqual(["Général", "Compte", "Utilisation", "Bot", "Autorisations", "Coffre"]);
  });
});

describe("Settings split: every moved setting at its new place", () => {
  it("keeps an in-progress sign-in and its polling when another account of the provider is opened", async () => {
    fixture.instances = ["codex", "other"].map((id) => ({
      instanceId: id, driverKind: "codex", displayName: id, access: "subscription",
      snapshot: { state: "available", authenticated: false }, models: { default: "", options: [] },
      authentication: { method: "device-code" }, install: { signInCommand: "codex login" },
    } as InstanceInfo));
    // #4329 lot 1: Add a provider opens the provider's page, where each
    // account is a line whose Sign in opens the sign-in card in place
    fixture.subPage = "providers.provider:openai";
    await settings("providers");
    const line = (id: string) => host.querySelector<HTMLElement>(`[data-provider-line="account:${id}"]`)!;
    const signIn = (id: string) => line(id).querySelector<HTMLButtonElement>('[data-provider-action="signIn"]')!;
    // #4415: the row's Sign in starts the sign-in itself; the row shows its
    // state in place of the button, the code under it
    vi.useFakeTimers();
    await act(async () => signIn("codex").click());
    expect(line("codex").getAttribute("data-open")).toBe("true");
    const steps = line("codex").querySelector<HTMLElement>("[data-sign-in-steps]")!;
    expect(steps.textContent).toContain("ABCD-EFGH");
    await act(async () => signIn("other").click());
    expect(line("codex").querySelector("[data-sign-in-steps]"), "still there: it lives in its own row").toBe(steps);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(api).toHaveBeenCalledWith("/api/instances/codex/auth/status?flowId=flow-a", expect.anything());
    expect(steps.textContent).toContain("ABCD-EFGH");
    expect(vi.mocked(api).mock.calls.filter(([path]) => path === "/api/instances/codex/auth/start")).toHaveLength(1);
  });

  it("Account keeps the account only", async () => {
    await settings("account");
    expect(group("account")).not.toBeNull();
    for (const id of ["security", "security.keys", "security.classes", "myApprovalRules", "myToolAccess", "credentials.items", "credentials.wallets"]) {
      expect(card(id) ?? group(id), id).toBeNull();
    }
  });

  it("Permissions shows the three rule groups and keeps security and tool access deep links working", async () => {
    await settings("security");
    expect(pane().querySelector("h2")?.textContent).toBe("Permissions");
    expect(pane().querySelector("[data-security-page]")).not.toBeNull();
    for (const id of ["security.keys", "security.rules"]) expect(card(id), id).not.toBeNull();
    expect(card("security.toolGrants")).toBeNull();
    expect(card("security.peopleToolAccess")).toBeNull();
    expect(pane().textContent).not.toContain("Keep people apart");
    // Updated for D-20261211-004: the reference's Exceptions cards and words (Ask first, Never ask), then Sagax's Always refuse
    expect([...pane().querySelectorAll("[data-approval-rules-sections] [data-exception-head] h4")].map((heading) => heading.textContent))
      .toEqual(["Ask first", "Never ask", "Always refuse"]);
    expect(pane().querySelectorAll("[data-my-rule-row]")).toHaveLength(RULES.length);
    expect(card("credentials.items")).toBeNull();
    fixture.subPage = "security.keys";
    await settings("security");
    expect(card("security")).not.toBeNull();
    expect(group("security.keys")).not.toBeNull();
    expect(pane().querySelector('[data-settings-row="security-classes"]')).not.toBeNull();
    expect(pane().textContent).toContain("Ask for a key for");
    fixture.subPage = "security.rules";
    await settings("security");
    expect(group("myApprovalRules")).not.toBeNull();
    expect(pane().textContent).toContain("Your approval rules");
    fixture.subPage = "security.toolGrants";
    await settings("security");
    expect(group("myToolAccess")).not.toBeNull();
    expect(pane().textContent).toContain("My tool access");
    fixture.subPage = null;
  });

  it("previews the sentence and saves only the rule explicitly confirmed", async () => {
    await settings("security");
    await act(async () => { pane().querySelector<HTMLButtonElement>('[data-add-rule="ask"]')!.click(); });
    const form = pane().querySelector<HTMLFormElement>("[data-add-rule-form]")!;
    const input = form.querySelector<HTMLInputElement>("input")!;
    const sentence = "Ask tool Read on any target for all my bots";
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, sentence);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(vi.mocked(api)).toHaveBeenCalledWith("/api/approval-rules/preview", {
      method: "POST", body: JSON.stringify({ sentence }),
    });
    expect(form.textContent).toContain("Any target");
    expect(form.textContent).toContain("All my bots");
    expect(vi.mocked(api).mock.calls.filter(([path, init]) => path === "/api/approval-rules" && init?.method === "POST")).toHaveLength(0);
    await act(async () => { form.querySelector<HTMLButtonElement>("[data-rule-confirm]")!.click(); });
    expect(vi.mocked(api)).toHaveBeenCalledWith("/api/approval-rules", {
      method: "POST", body: JSON.stringify({ behavior: "ask", botId: null, tool: "Read", target: { kind: "any" }, confirmed: true }),
    });
    expect(pane().querySelector('[data-settings-group="approval-rules-ask"]')?.textContent).toContain("Read files");
  });

  it("reads and writes the person's default approval mode with exactly three choices", async () => {
    await settings("security");
    const card = pane().querySelector("[data-approval-mode]")!;
    expect(card.textContent).toContain("Approve for me");
    await act(async () => { card.querySelector<HTMLButtonElement>("[data-pill-select]")!.click(); });
    const options = [...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]')];
    expect(options.map((option) => option.textContent?.trim())).toEqual(["Ask first", "Approve for me", "Full access"]);
    await act(async () => { options[2]!.click(); });
    expect(vi.mocked(api)).toHaveBeenCalledWith("/api/approval-rules/default", { method: "PUT", body: JSON.stringify({ mode: "full" }) });
    expect(card.querySelector("[data-pill-select]")?.textContent).toContain("Full access");
  });

  it("Vault holds the items (New item, Import, Export) and the One-time card", async () => {
    await settings("credentials");
    expect(pane().querySelector("h2")?.textContent).toBe("Vault");
    // #5988: New item sits on the toolbar row with the filters and search
    const toolbar = pane().querySelector("[data-vault-toolbar]")!;
    expect(toolbar.querySelector("[data-vault-new]")).not.toBeNull();
    expect(pane().querySelector("[data-settings-page-actions] [data-vault-new]")).toBeNull();
    expect(pane().querySelector("[data-vault-empty]")?.textContent).toContain("Your vault is empty");
    await act(async () => { toolbar.querySelector<HTMLButtonElement>("[data-vault-new] button")!.click(); });
    expect(document.querySelector('[data-bot-profile-add-item="import"]')).not.toBeNull();
    // #3294: an empty vault has nothing to export: Export is left out, never greyed
    expect(document.querySelector('[data-bot-profile-add-item="export"]')).toBeNull();
    // the one-time wallets are rows of the Payments tab
    await act(async () => { pane().querySelector<HTMLButtonElement>('[data-filter-chip="payments"]')!.click(); });
    expect(group("credentials.wallets")).toBeNull();
    expect(card("credentials.wallets")).not.toBeNull();
    expect(pane().textContent).toContain("One-time card");
    expect(card("credentials.onePassword")).not.toBeNull();
    expect(card("security")).toBeNull();
  });

  // #4094 review: the Vault's windows are portalled over Settings and keep
  // the keys: a dropdown's Escape closes the dropdown only, Shift+Tab never
  // jumps behind the veil, and Escape closes the window, not Settings.
  const openNewApiKey = async () => {
    await settings("credentials");
    const toolbar = pane().querySelector("[data-vault-toolbar]")!;
    await act(async () => { toolbar.querySelector<HTMLButtonElement>("[data-vault-new] button")!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-bot-profile-add-item="apiKey"]')!.click(); });
    const dialog = document.querySelector<HTMLElement>('[data-vault-dialog][data-credential-dialog="new"]')!;
    expect(dialog).not.toBeNull();
    return dialog;
  };
  const press = (target: Element, key: string, shiftKey = false) => {
    const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    act(() => { target.dispatchEvent(event); });
    return event;
  };
  const closedSettings = () => fixture.dispatch.mock.calls.some(([action]) => action?.type === "toggleAppSettings" && action.open === false);

  it("Vault window: Escape in an open dropdown closes the dropdown, never the window or Settings", async () => {
    const dialog = await openNewApiKey();
    const trigger = dialog.querySelector<HTMLButtonElement>("[data-pill-select]")!;
    await act(async () => { trigger.click(); });
    const option = document.querySelector<HTMLElement>('[role="listbox"] [role="option"]')!;
    expect(option).not.toBeNull();
    act(() => option.focus());
    press(option, "Escape");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.querySelector('[data-vault-dialog][data-credential-dialog="new"]')).not.toBeNull();
    expect(closedSettings()).toBe(false);
    // a second Escape closes the window only
    press(document.activeElement ?? dialog, "Escape");
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector("[data-vault-dialog]")).toBeNull();
    expect(closedSettings()).toBe(false);
  });

  it("Vault window: Shift+Tab stays inside the window, never Settings behind it", async () => {
    const dialog = await openNewApiKey();
    const fields = [...dialog.querySelectorAll<HTMLElement>("input")];
    const middle = fields[1]!;
    act(() => middle.focus());
    press(middle, "Tab", true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    // from the first control it wraps to the window's last one
    const first = dialog.querySelector<HTMLElement>("button, input")!;
    act(() => first.focus());
    press(first, "Tab", true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(first);
  });

  it("Voice holds the microphone, the voice engine and Live calls; Advanced keeps the bot models, Providers the image generation", async () => {
    // #4457: Voice and Models are sub-pages of Providers; the microphone is General > System
    const title = () => host.querySelector('[data-settings-subpage] [aria-current="page"]')?.textContent;
    await settings("voice");
    // #4457: Providers > Voice > Live calls (who speaks and who listens is Providers' Voice card)
    expect(title()).toBe("Live calls");
    for (const id of ["connections.voice", "voice.advanced"]) expect(card(id), id).not.toBeNull();
    expect(card("connections.audio")).toBeNull();
    expect(pane().querySelector("[data-keys-section]")).toBeNull();
    await settings("engines");
    expect(title()).toBe("Advanced");
    // 2026-11-05 (option B): image generation and web search moved to Providers > Other services
    expect(card("connections.image"), "connections.image").toBeNull();
    expect(card("models.advanced"), "models.advanced").toBeNull();
    // 2026-10-30 (Providers, lot 1): the former engines list moved to Providers
    expect(card("engines.legacy"), "engines.legacy").toBeNull();
    // 2026-10-30: Engines and Keys are the former view, folded until asked for
    for (const id of ["engines.list", "engines.keys"]) expect(card(id), id).toBeNull();
    await settings("providers");
    // Updated for D-20261211-004: Providers is Account > Connected accounts
    expect(pane().querySelector("h2")?.textContent).toBe("Account");
    expect(card("providers.list"), "providers.list").not.toBeNull();
    for (const id of ["connections.audio", "connections.voice", "voice.advanced"]) expect(card(id), id).toBeNull();
  });

  it("the Add in Keys link of a section that uses a key opens Providers, with the key's dialog", async () => {
    // 2026-10-30 (#1812): Voice no longer draws the key line; Image generation still does
    const { KeyInKeys } = await import("./settings/ProviderKeys");
    await render(createElement(KeyInKeys, { row: "elevenlabs", saved: false }));
    const add = host.querySelector<HTMLButtonElement>('[data-add-in-keys="elevenlabs"]')!;
    expect(add).not.toBeNull();
    act(() => add.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: true, section: "providers" });
  });

  it("keeps voice keys off an organization member's Voice page: they are managed on Providers", async () => {
    fixture.config = { rooms: { turnTimeoutMinutes: 5 }, viewer: { operator: false, role: "member" } };
    await settings("voice");
    expect(card("connections.voiceKeys")).toBeNull();
    expect(pane().querySelector("[data-add-in-keys]")).toBeNull();
    // a member does not manage the installation: no voice engine, as before
    expect(card("connections.voice")).toBeNull();
  });
});

describe("Settings split: the approval rules fold under a summary (#2080)", () => {
  const rows = () => [...host.querySelectorAll("[data-my-rule-row]")].map((node) => node.textContent ?? "");

  it("shows a summary, then every rule after View, with filters", async () => {
    await render(createElement(MyApprovalRules));
    expect(host.querySelector("[data-my-rules]")?.getAttribute("data-my-rules")).toBe("23");
    expect(host.textContent).toContain("23 rules");
    expect(host.querySelector("[data-my-rules-list]")).toBeNull();
    const view = host.querySelector<HTMLButtonElement>('button[aria-label="Your approval rules"]')!;
    await act(async () => { view.click(); });
    expect(host.querySelector("[data-my-rules-list]")).toBeTruthy();
    expect(rows()).toHaveLength(23);
    expect(host.querySelector("[data-my-rule-row] > div")?.classList.contains("max-sm:col-span-full")).toBe(true);
    expect(rows()[0]).toContain("Rule 01");
    expect(host.querySelector('[data-filter-chips]')).toBeTruthy();
    const deny = host.querySelector<HTMLButtonElement>('[data-filter-chip="deny"]')!;
    await act(async () => { deny.click(); });
    expect(rows()).toHaveLength(RULES.filter((rule) => rule.behavior === "deny").length);
    expect([...host.querySelectorAll("[data-my-rule-row]")].every((node) => node.getAttribute("data-my-rule-row") === "deny")).toBe(true);
  });

  it("shows the empty summary when there is no rule", async () => {
    fixture.rules = [];
    await render(createElement(MyApprovalRules));
    expect(host.textContent).toContain("No rules yet");
    expect(host.querySelector("[data-my-rules-list]")).toBeNull();
  });

  it("keeps clampPageOffset for other pagers", () => {
    expect(clampPageOffset(20, 20, 10)).toBe(10);
    expect(clampPageOffset(20, 23, 10)).toBe(20);
    expect(clampPageOffset(10, 0, 10)).toBe(0);
  });
});

describe("Settings split: old links and anchors open the new page", () => {
  const opened = (section: AppSettingsSection, cardId?: string) => {
    const sent: Array<{ section?: string }> = [];
    openSettings((action) => sent.push(action as { section?: string }), section, cardId);
    return sent[0]?.section;
  };

  it("sends Account's old security and vault anchors to Security and Vault", () => {
    // #4457: Permissions keeps the id "security"
    expect(opened("account", "security")).toBe("security");
    expect(opened("account", "myApprovalRules")).toBe("security");
    expect(opened("account", "myToolAccess")).toBe("security");
    expect(opened("account", "credentials.items")).toBe("credentials");
    expect(opened("account", "credentials.wallets")).toBe("credentials");
    expect(opened("security")).toBe("security");
    expect(opened("credentials")).toBe("credentials");
  });

  // Updated for D-20261211-004: Voice is Bot's, the keys and services are Account > Connected accounts
  it("sends Models and voice's voice anchors to Bot > Voice, the microphone to General and the keys to Account", () => {
    expect(opened("engines", "connections.voice")).toBe("bot");
    expect(opened("engines", "voice.advanced")).toBe("bot");
    expect(opened("connections", "connections.audio")).toBe("general");
    expect(opened("engines", "voice.microphone")).toBe("general");
    expect(opened("engines", "connections.voiceKeys")).toBe("account");
    expect(opened("engines", "engines.keys")).toBe("account");
    expect(opened("connections", "connections.image")).toBe("account");
  });

  it("names the new page in a sentence's link (the sub-page when it is one page further)", () => {
    expect(settingsPlaceLabel("engines", "voice.advanced")).toBe("Live calls");
    expect(settingsPlaceLabel("account", "credentials.items")).toBe("Vault");
    expect(settingsPlaceLabel("account", "security")).toBe("Your keys");
    expect(settingsSectionLabel(currentSettingsSection("account", "myApprovalRules"))).toBe("Permissions");
  });

  it("the store opens the page an old section names", async () => {
    const { currentSettingsSection: fromStore } = await import("@/lib/settings-sections");
    expect(fromStore("security")).toBe("security");
    expect(fromStore("credentials")).toBe("credentials");
    // Updated for D-20261211-004: Voice is Bot's
    expect(fromStore("voice")).toBe("bot");
  });

});

describe("Settings split: the search finds each setting at its new place", () => {
  async function search(query: string): Promise<string[]> {
    await settings("account");
    const input = host.querySelector<HTMLInputElement>("[data-settings-search]")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, query);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return [...rail().querySelectorAll("[data-settings-nav-row]")].map((node) => node.textContent?.trim() ?? "");
  }

  it.each([
    ["yubikey", "Permissions"],
    ["always deny", "Permissions"],
    ["demander d'abord", "Permissions"],
    ["my tool access", "Permissions"],
    ["one-time card", "Vault"],
    ["1password", "Vault"],
    ["coffre", "Vault"],
    ["microphone", "General"],
    // Updated for D-20261211-004: Voice is Bot's; keys are Account > Connected accounts
    ["live calls", "Bot"],
    // 2026-10-30: keys are on Providers (Account since D-20261211-004)
    ["openrouter", "Account"],
  ])("%s lands on %s only", async (query, page) => {
    const pages = await search(query);
    expect(pages).toEqual([page]);
  });
});
