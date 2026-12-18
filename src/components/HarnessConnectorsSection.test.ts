import { describe, expect, it } from "vitest";

import en from "@/locales/en.json";
import fr from "@/locales/fr.json";
import { accountSections, holdsAccountOf, myClaudeEngine, myEngineFor, type HarnessConnectorsAnswer } from "./HarnessConnectorsSection";
import type { MyEngine } from "@/lib/perspicax-org";
import type { InstanceInfo } from "@/state/store";
import { pageProviderRows, providerGroups, providerRows, visibleProviderRows } from "@/lib/provider-rows";

const EN = en as Record<string, string>;
const FR = fr as Record<string, string>;

const mine = (instanceId: string, driver = "claudeAgent", over: Partial<MyEngine["subscription"]> = {}, myTurns: MyEngine["myTurns"] = "none"): MyEngine => ({
  instanceId, driver, displayName: instanceId, installed: true, subscription: { supported: true, signedIn: false, ...over }, myKey: false, orgKey: false, myTurns,
});

describe("HarnessConnectorsSection copy (#4408)", () => {
  it("has English and French words for each section, naming the provider, never a single one", () => {
    for (const key of ["harnessConnectors.providedBy", "harnessConnectors.help", "harnessConnectors.accountsTitle", "harnessConnectors.loadingAccounts", "providers.advanced.help"]) {
      expect(Object.hasOwn(EN, key), key).toBe(true);
      expect(Object.hasOwn(FR, key), key).toBe(true);
    }
    expect(EN["harnessConnectors.providedBy"]).toBe("Provided by {provider} (your account)");
    expect(FR["harnessConnectors.providedBy"]).toBe("Fournis par {provider} (ton compte)");
    // the Advanced sentence names no single provider any more
    for (const words of [EN["providers.advanced.help"], FR["providers.advanced.help"]]) expect(words).not.toMatch(/claude|chatgpt|grok|openai|xai/i);
  });
});

describe("#1533: the connectors sections sign in to the person's own engine", () => {
  it("picks the default engine of the driver first, then another, never another engine", () => {
    expect(myClaudeEngine([mine("claude-2"), mine("claude")])?.instanceId).toBe("claude");
    expect(myClaudeEngine([mine("codex", "codex"), mine("claude-2")])?.instanceId).toBe("claude-2");
    expect(myClaudeEngine([mine("codex", "codex")])).toBeUndefined();
    expect(myClaudeEngine(null)).toBeUndefined();
    expect(myEngineFor([mine("grok-2", "grokAgent"), mine("grok", "grokAgent")], "grokAgent")?.instanceId).toBe("grok");
  });

  it("M-20261215-006: the account added in Connected accounts counts, an added one as much as the default one", () => {
    const added = "grok-0f8e2a4c-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
    expect(myEngineFor([mine("grok", "grokAgent"), mine(added, "grokAgent", { signedIn: true })], "grokAgent")?.instanceId).toBe(added);
    expect(myEngineFor([mine("grok", "grokAgent", { signedIn: true }), mine(added, "grokAgent", { signedIn: true })], "grokAgent")?.instanceId).toBe("grok");
    expect(holdsAccountOf([mine("grok", "grokAgent"), mine(added, "grokAgent", { signedIn: true })], "grokAgent")).toBe(true);
    // a key of the person's own already runs their turns: Connected accounts holds it
    expect(holdsAccountOf([mine("codex", "codex", {}, "key")], "codex")).toBe(true);
    // (review of #8086, was true) the organization's key is not the person's: Connected accounts hides
    // its row (provider-rows.ts visibleProviderRows), so it never stands for an account of theirs
    expect(holdsAccountOf([mine("codex", "codex", {}, "org-key")], "codex")).toBe(false);
    expect(holdsAccountOf([mine("codex", "codex")], "codex")).toBe(false);
    expect(holdsAccountOf([mine("grok", "grokAgent", { signedIn: true })], "codex")).toBe(false);
  });
});

describe("#4408: one section per provider whose account carries connectors", () => {
  const answer = (providers: HarnessConnectorsAnswer["providers"]): HarnessConnectorsAnswer => ({
    manageUrl: "https://claude.ai/customize/connectors", canManage: false, enabled: true,
    claude: { available: true, connectors: [{ name: "Gmail", status: "connected" }] }, codex: { available: false }, providers,
  });
  const claude = { provider: "claude-ai" as const, vendor: "anthropic" as const, manageUrl: "https://claude.ai/customize/connectors" };
  const openai = { provider: "chatgpt-apps" as const, vendor: "openai" as const, manageUrl: "https://chatgpt.com/#settings/Connectors" };
  const xai = { provider: "grok-com" as const, vendor: "xai" as const, manageUrl: "https://grok.com/connectors" };

  it("draws every provider that has connectors, in order, under the Providers page's names", () => {
    const sections = accountSections(answer([
      { ...claude, available: true, connectors: [{ name: "Gmail", status: "connected" }] },
      { ...openai, available: true, connectors: [{ name: "Notes", status: "connected" }] },
      { ...xai, available: true, connectors: [{ id: "outlook", name: "Outlook", status: "needs_auth" }] },
    ]), null);
    expect(sections.map((section) => [section.name, section.kind, section.entry.connectors.length])).toEqual([
      ["Claude", "list", 1], ["OpenAI", "list", 1], ["SpaceXSI", "list", 1],
    ]);
  });

  it("a provider whose sign-in expired draws nothing here: its row on the same page owns that first step", () => {
    const engines = [mine("claude", "claudeAgent", { signedIn: true, expired: true }), mine("codex", "codex"), mine("grok", "grokAgent", { signedIn: true, expired: true })];
    const sections = accountSections(answer([
      { ...claude, available: false, reason: "not_signed_in", connectors: [] },
      { ...openai, available: true, connectors: [] },
      { ...xai, available: false, reason: "unknown", connectors: [] },
    ]), engines);
    expect(sections).toEqual([]);
    // a read that did not answer on a live sign-in: Check again
    expect(accountSections(answer([{ ...xai, available: false, reason: "unknown", connectors: [] }]), [mine("grok", "grokAgent", { signedIn: true })])
      .map((section) => [section.entry.provider, section.kind])).toEqual([["grok-com", "unknown"]]);
    // a key, someone else's sign-in, no engine: nothing
    expect(accountSections(answer([
      { ...claude, available: false, reason: "key", connectors: [] },
      { ...openai, available: false, reason: "not_operator", connectors: [] },
      { ...xai, available: false, reason: "no_engine", connectors: [] },
    ]), engines)).toEqual([]);
  });

  it("a provider the person holds no account of points to Connected accounts, for each provider the same way", () => {
    // M-20261215-006 (was: its engine's own Connect here): an account is added
    // in one place, Connected accounts; this page only says where, never a sign-in of its own
    const engines = [mine("claude"), mine("codex", "codex"), mine("grok", "grokAgent")];
    const sections = accountSections(answer([
      { ...claude, available: false, reason: "not_signed_in", connectors: [] },
      { ...openai, available: false, reason: "not_signed_in", connectors: [] },
      { ...xai, available: false, reason: "not_signed_in", connectors: [] },
    ]), engines);
    expect(sections.map((section) => [section.name, section.kind])).toEqual([
      ["Claude", "addAccount"], ["OpenAI", "addAccount"], ["SpaceXSI", "addAccount"],
    ]);
    expect(sections.some((section) => "engine" in section)).toBe(false);
    // no engine of the person's own (a solo server): nothing
    expect(accountSections(answer([{ ...claude, available: false, reason: "not_signed_in", connectors: [] }]), null)).toEqual([]);
    // signed in meanwhile (the answer lags): its row is on the page, nothing here
    expect(accountSections(answer([{ ...claude, available: false, reason: "not_signed_in", connectors: [] }]), [mine("claude", "claudeAgent", { signedIn: true })])).toEqual([]);
  });

  it("M-20261215-006: an account Connected accounts already holds never asks for a sign-in here", () => {
    const added = "grok-0f8e2a4c-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
    const notSignedIn = answer([
      { ...openai, available: false, reason: "not_signed_in", connectors: [] },
      { ...xai, available: false, reason: "not_signed_in", connectors: [] },
    ]);
    // an added Grok account signed in while the default instance is not; a Codex key
    expect(accountSections(notSignedIn, [mine("grok", "grokAgent"), mine(added, "grokAgent", { signedIn: true }), mine("codex", "codex", {}, "key")])).toEqual([]);
  });

  it("M-20261215-006: a member on the organization's key or account still gets the way to add their own, to a page that holds it", () => {
    // Connected accounts hides a row the organization pays (provider-rows.ts),
    // so neither its list nor this page may treat that row as the person's
    const notSignedIn = answer([
      { ...openai, available: false, reason: "not_signed_in", connectors: [] },
      { ...xai, available: false, reason: "not_signed_in", connectors: [] },
    ]);
    // the organization's key runs Codex; the organization's Grok account runs Grok (its myTurns is none: no key, no sign-in of theirs)
    const engines = [mine("codex", "codex", {}, "org-key"), mine("grok", "grokAgent")];
    expect(accountSections(notSignedIn, engines).map((section) => [section.name, section.kind])).toEqual([["OpenAI", "addAccount"], ["SpaceXSI", "addAccount"]]);
    // the button opens the provider's page (openProviderPage, its vendor): it lists the person's own
    // sign-in to add, while the list of Connected accounts shows nothing of the provider
    const instance = (instanceId: string, driverKind: string): InstanceInfo => ({
      instanceId, driverKind, displayName: instanceId, access: "subscription", snapshot: { state: "available", authenticated: true }, models: { default: "", options: [] },
    } as InstanceInfo);
    const instances = [instance("codex", "codex"), instance("grok", "grokAgent")];
    const rows = providerRows({
      organization: true, instances, allInstances: instances, allowedEngines: null, manageKeys: false, savedKeys: [],
      mine: engines.map((engine) => ({ ...engine, ...(engine.myTurns === "org-key" ? { orgKey: true } : {}) })),
      keyRowOf: (driver) => (driver === "codex" ? "openai" : null), apiKeyEngine: () => false, ready: () => true,
      compatServers: [], voiceKeys: null, local: null, keyName: (id) => id,
    });
    expect(providerGroups(visibleProviderRows(rows), instances).map((group) => group.id)).toEqual([]);
    const pages = providerGroups(pageProviderRows(rows), instances);
    for (const vendor of ["openai", "xai"]) {
      expect(pages.find((page) => page.id === vendor)?.rows.map((row) => [row.kind, row.payer, row.state]), vendor).toEqual([["account", "me", "available"]]);
    }
  });

  it("an older server's answer (no providers list) reads the same way", () => {
    const older: HarnessConnectorsAnswer = {
      manageUrl: "https://claude.ai/customize/connectors", canManage: false, enabled: true,
      claude: { available: true, connectors: [{ name: "Gmail", status: "connected" }] },
      codex: { available: true, connectors: [{ name: "Notes", status: "connected" }] },
      grok: { accounts: [{ auth: "subscription", connectors: [{ id: "outlook", name: "Outlook", status: "connected" }] }] },
    };
    expect(accountSections(older, null).map((section) => section.name)).toEqual(["Claude", "OpenAI", "SpaceXSI"]);
  });
});
