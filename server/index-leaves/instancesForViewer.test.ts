import { describe, expect, it, vi } from "vitest";
import { createProviderAccountsFailureLog, ProviderAccountsError } from "../engines/provider-accounts.ts";
import { createInstancesForViewer, visibleProviderInstances } from "./instancesForViewer.ts";

it("keeps a legacy personally owned model server in its owner's catalog and gives the organization address its usual payer", () => {
  const host = {
    IDENTITY: { kind: "perspicax" }, cfg: { openaiCompatServers: [] },
    personalProviderInstances: { visible: () => true, get: () => undefined },
    compatServerOwner: (_servers: unknown, id: string) => id === "compat-personal" ? "owner" : undefined,
    compatServerVisible: (owner: string | undefined, viewer: { principalId: string }) => !owner || owner === viewer.principalId,
  };
  const rows = [{ instanceId: "compat-personal" }, { instanceId: "compat-shared" }];
  expect(visibleProviderInstances(host, "owner", rows)).toEqual([{ ...rows[0], ownAddress: true }, rows[1]]);
  expect(visibleProviderInstances(host, "colleague", rows)).toEqual([rows[1]]);
});

describe("instancesForViewer provider sync (#3519)", () => {
  it("logs a failed provider sync by its step and kind of provider, once, never as the generic background line", async () => {
    const lines: string[] = [];
    const failures = createProviderAccountsFailureLog((line) => lines.push(line));
    const sync = vi.fn(async (_owner: unknown) => { throw Object.assign(new ProviderAccountsError(503), { step: "list" as const, upstream: "unreachable" }); });
    const reportBackgroundError = vi.fn();
    const host = {
      IDENTITY: { kind: "solo" },
      providerAccountOwner: () => undefined,
      syncPersonalProviders: sync,
      syncPersonalProvidersInBackground: (owner: unknown) => failures.run("solo", () => sync(owner)),
      reportBackgroundError,
      describeInstances: async () => [],
      refusedModelsFor: () => [],
      personalProviderInstances: { visible: () => true, get: () => undefined },
      overlayModelServers: (instances: unknown[]) => instances,
      piModelServersForViewer: async () => [],
    };
    const instancesForViewer = createInstancesForViewer(() => host);
    await instancesForViewer(null);
    await instancesForViewer(null);
    expect(reportBackgroundError).not.toHaveBeenCalled();
    expect(lines).toEqual(["provider accounts: the list step failed (organization server: unreachable)"]);
  });
});

describe("instancesForViewer account names (#4376)", () => {
  it("shows a person the name they gave one of their accounts, and nobody else", async () => {
    const names: Record<string, string> = { "pr_alice:codex": "Work plan" };
    const host = {
      IDENTITY: { kind: "perspicax" },
      providerAccountOwner: () => null,
      describeInstances: async () => [{ instanceId: "codex", displayName: "Codex" }, { instanceId: "claude", displayName: "Claude" }],
      refusedModelsFor: () => [],
      personalProviderInstances: { visible: () => true, get: () => undefined },
      compatServerVisible: () => true,
      orgOfferedEngines: (instances: unknown[]) => instances,
      piKeyProviders: { forViewer: () => [] },
      overlayModelServers: (instances: unknown[]) => instances,
      piModelServersForViewer: async () => [],
      desktopLocalModels: { overlay: (instances: unknown[]) => instances },
      accountNames: { get: (person: string | null, id: string) => (person ? names[`${person}:${id}`] : undefined) },
    };
    const instancesForViewer = createInstancesForViewer(() => host);
    expect((await instancesForViewer("pr_alice")).map((entry: { displayName: string }) => entry.displayName)).toEqual(["Work plan", "Claude"]);
    expect((await instancesForViewer("pr_bob")).map((entry: { displayName: string }) => entry.displayName)).toEqual(["Codex", "Claude"]);
  });
});

// M-20261129-085: a manager's list carried the server's own sign-in
// (signed out) while their own accounts were connected: the model menu said
// "Sign-in required" and Settings > Providers said "Connected".
describe("instancesForViewer sign-in state (M-20261129-085)", () => {
  const host = (identity: "perspicax" | "solo", turns: Record<string, { supported: boolean; myTurns: string }>) => ({
    IDENTITY: { kind: identity },
    providerAccountOwner: () => null,
    describeInstances: async () => [
      { instanceId: "claude", displayName: "Claude", snapshot: { state: "available", authenticated: false } },
      { instanceId: "claude-2", displayName: "Claude 2", snapshot: { state: "available", authenticated: false } },
      { instanceId: "codex", displayName: "Codex", snapshot: { state: "available", authenticated: true } },
      { instanceId: "openai-key", displayName: "OpenAI", snapshot: { state: "available", authenticated: false } },
    ],
    refusedModelsFor: () => [],
    personalProviderInstances: { visible: () => true, get: () => undefined },
    compatServerVisible: () => true,
    orgOfferedEngines: (instances: unknown[]) => instances,
    piKeyProviders: { forViewer: () => [] },
    overlayModelServers: (instances: unknown[]) => instances,
    piModelServersForViewer: async () => [],
    desktopLocalModels: { overlay: (instances: unknown[]) => instances },
    registry: { entries: () => Object.keys(turns).map((instanceId) => ({ instanceId })) },
    myEngineAccess: (_person: string, entry: { instanceId: string }) => turns[entry.instanceId],
  });
  const states = async (identity: "perspicax" | "solo", person: string | null) => {
    const list = await createInstancesForViewer(() => host(identity, {
      claude: { supported: true, myTurns: "subscription" },
      "claude-2": { supported: true, myTurns: "key" },
      codex: { supported: true, myTurns: "none" },
      "openai-key": { supported: false, myTurns: "none" },
    }))(person);
    return Object.fromEntries(list.map((entry: { instanceId: string; snapshot: { authenticated?: boolean } }) => [entry.instanceId, entry.snapshot.authenticated]));
  };

  it("answers a person with their own access on an organization server, never the server's own sign-in", async () => {
    expect(await states("perspicax", "pr_alice")).toEqual({
      // their sign-in, or their key, pays: connected although the server's own is not
      claude: true, "claude-2": true,
      // nothing of theirs pays: signed out although the server's own is signed in
      codex: false,
      // a key engine with no key: no sign-in to speak of, the engine's answer stands
      "openai-key": false,
    });
  });

  it("leaves a solo server's own sign-in as it is", async () => {
    expect(await states("solo", null)).toEqual({ claude: false, "claude-2": false, codex: true, "openai-key": false });
  });
});

// #5699 review 2, point 4: what the tested-version pass says on an engine's
// row is in the viewer's language, so the rows are read for the viewer.
describe("instancesForViewer reads the rows for its viewer (#5699)", () => {
  it("hands the viewer to describeInstances", async () => {
    const readFor: Array<string | null | undefined> = [];
    const host = {
      IDENTITY: { kind: "perspicax" },
      providerAccountOwner: () => null,
      describeInstances: async (person?: string | null) => {
        readFor.push(person);
        return [{ instanceId: "codex", displayName: "Codex" }];
      },
      refusedModelsFor: () => [],
      personalProviderInstances: { visible: () => true, get: () => undefined },
      compatServerVisible: () => true,
      orgOfferedEngines: (instances: unknown[]) => instances,
      piKeyProviders: { forViewer: () => [] },
      overlayModelServers: (instances: unknown[]) => instances,
      piModelServersForViewer: async () => [],
      desktopLocalModels: { overlay: (instances: unknown[]) => instances },
    };
    await createInstancesForViewer(() => host)("pr_lea");
    expect(readFor).toEqual(["pr_lea"]);
  });
});

it("shares a catalogue row that cannot read pictures with the menu and the composer", async () => {
  const eye: { id: string; label: string; images?: boolean } = { id: "nimbus-eye", label: "Nimbus Eye" };
  const quiet = { id: "acme-quiet", label: "Acme Quiet" };
  const announced = { id: "nimbus-seen", label: "Nimbus Seen", images: true as const };
  const host = {
    IDENTITY: { kind: "solo" },
    providerAccountOwner: () => null,
    describeInstances: async () => [{
      instanceId: "lens",
      driverKind: "codex",
      displayName: "Lens",
      capabilities: { images: true },
      models: { default: "nimbus-eye", options: [eye, quiet, announced] },
    }],
    refusedModelsFor: () => [],
    personalProviderInstances: { visible: () => true, get: () => undefined },
    overlayModelServers: (instances: unknown[]) => instances,
    piModelServersForViewer: async () => [],
    autoCatalogLookup: (_driver: string, id: string) => (id === "nimbus-eye" ? { vision: false } : undefined),
  };
  const [engine] = await createInstancesForViewer(() => host)(null);
  const row = (id: string) => engine.models.options.find((option: { id: string; images?: boolean }) => option.id === id);
  // a text-only main engine can paste a photo only when this flag says the photo row reads
  expect(row("nimbus-eye").images).toBe(false);
  expect(row("acme-quiet").images).toBeUndefined();
  expect(row("nimbus-seen").images).toBe(true);
  expect(eye.images).toBeUndefined();
});

it("overlays paired models on solo and hides a moved instance from new choices", async () => {
  const rows = [{ instanceId: "compat-demo" }, { instanceId: "pi" }];
  const overlay = vi.fn((instances: unknown[]) => instances);
  const list = createInstancesForViewer(() => ({
    IDENTITY: { kind: "solo" },
    cfg: { instances: { "compat-demo": { config: { localEndpoint: "ownfixture" } } } },
    personalProviderInstances: { visible: () => true, get: () => undefined },
    providerAccountOwner: () => null, describeInstances: async () => rows, refusedModelsFor: () => [],
    overlayModelServers: (instances: unknown[]) => instances, piModelServersForViewer: async () => [],
    desktopLocalModels: { overlay },
  }));
  await list("ada");
  expect(overlay).toHaveBeenCalledWith([rows[1]], "ada");
});

it("lists an update offer for a tool the person installed and does not start that update", async () => {
  const start = vi.fn();
  const host = {
    IDENTITY: { kind: "solo" },
    providerAccountOwner: () => null,
    describeInstances: async () => [
      { instanceId: "ada", displayName: "Ada tool" },
      { instanceId: "nimbus", displayName: "Nimbus tool" },
    ],
    refusedModelsFor: () => [],
    personalProviderInstances: { visible: () => true, get: () => undefined },
    overlayModelServers: (instances: unknown[]) => instances,
    piModelServersForViewer: async () => [],
    desktopLocalModels: { overlay: (instances: unknown[]) => instances },
    cliToolUpdates: {
      prepare: async () => {},
      offer: (id: string) => id === "ada" ? { state: "offered", current: "1.0.0", latest: "1.2.0" } : { state: "hidden" },
      start,
    },
  };
  const list = await createInstancesForViewer(() => host)(null);
  expect(list.find((entry: { instanceId: string }) => entry.instanceId === "ada").cliToolUpdate).toEqual({ state: "offered", current: "1.0.0", latest: "1.2.0" });
  expect(list.find((entry: { instanceId: string }) => entry.instanceId === "nimbus").cliToolUpdate).toBeUndefined();
  expect(start).not.toHaveBeenCalled();
});
