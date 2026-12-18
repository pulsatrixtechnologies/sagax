import { describe, expect, it } from "vitest";
import { locateSelection } from "./harness-choices.ts";
import { PROVIDER_USES, providerCatalog, providersFor, type CatalogInstance, type ProviderUse } from "./provider-catalog.ts";

const instance = (fields: Partial<CatalogInstance> & Pick<CatalogInstance, "instanceId" | "driverKind">, models: string[] = []): CatalogInstance => ({
  displayName: fields.instanceId,
  snapshot: { state: "available" },
  models: { options: models.map((id) => ({ id, label: id })) },
  ...fields,
});

describe("the provider catalog (#4329)", () => {
  const instances: CatalogInstance[] = [
    instance({ instanceId: "pi", driverKind: "piAgent", access: "custom" }, ["anthropic/claude-opus-5", "anthropic/claude-new-6", "openai/gpt-6"]),
    instance({ instanceId: "claude", driverKind: "claudeAgent", access: "subscription", displayName: "Claude", snapshot: { state: "available", account: { email: "ada@example.com" } } }, ["claude-opus-5"]),
    instance({ instanceId: "codex", driverKind: "codex", access: "subscription", displayName: "Codex", snapshot: { state: "available", account: { email: "ada@example.com" } } }, ["gpt-6"]),
    instance({ instanceId: "chatgpt", driverKind: "codex", access: "subscription", displayName: "ChatGPT plan", snapshot: { state: "available", authenticated: false } }, ["gpt-6"]),
    instance({ instanceId: "grok", driverKind: "grokAgent", access: "subscription", displayName: "Grok" }, ["grok-5"]),
    instance({ instanceId: "mistral", driverKind: "mistral", displayName: "Mistral", snapshot: { state: "unavailable" } }, []),
    instance({ instanceId: "personal-1", driverKind: "openai-compat", access: "api", displayName: "Home server", providerAccount: { provider: "compat:lab", serverId: "lab" } }, ["qwen3"]),
    instance({ instanceId: "opencodeGo", driverKind: "opencodeGo", displayName: "OpenCode" }, ["opencode/big-pickle", "openai/gpt-6"]),
  ];
  const withLocal = instances.map((entry) => entry.instanceId === "codex"
    ? { ...entry, models: { options: [...entry.models.options, { id: "deskabc::qwen3", label: "qwen3", local: true }] } }
    : entry);

  it("lists one row per provider in the agreed order, OpenAI once with its two accounts", () => {
    const { providers } = providerCatalog({ instances: withLocal, place: "solo" });
    expect(providers.map((provider) => provider.label)).toEqual(["Claude", "OpenAI", "SpaceXSI", "Mistral", "OpenCode", "Home server", "This computer"]);
    const openai = providers.find((provider) => provider.id === "openai")!;
    expect(openai.kind).toBe("account");
    expect(openai.connections.map((connection) => [connection.instanceId, connection.label, connection.state])).toEqual([
      ["codex", "ada@example.com", "connected"],
      // no email: the provider's name, never the instance's
      ["chatgpt", "OpenAI", "signedOut"],
    ]);
    expect(openai.state).toBe("connected");
    // no provider is named after a tool
    expect(providers.some((provider) => ["Codex", "pi", "Claude Code"].includes(provider.label))).toBe(false);
  });

  it("lists a model once under its vendor with every engine that lists the same canonical id", () => {
    const { providers } = providerCatalog({ instances, place: "solo" });
    const claude = providers.find((provider) => provider.id === "anthropic")!;
    expect(claude.models.map((model) => [model.id, model.engines.map((engine) => `${engine.harness}:${engine.model}`)])).toEqual([
      ["claude-opus-5", ["claudeAgent:claude-opus-5", "piAgent:anthropic/claude-opus-5"]],
      // pi alone lists it: only pi is offered for it
      ["claude-new-6", ["piAgent:anthropic/claude-new-6"]],
    ]);
    const openai = providers.find((provider) => provider.id === "openai")!;
    expect(openai.models).toHaveLength(1);
    expect(openai.models[0]!.engines.map((engine) => engine.instanceId)).toEqual(["codex", "chatgpt", "pi", "opencodeGo"]);
    const opencode = providers.find((provider) => provider.id === "opencode")!;
    expect(opencode.models.map((model) => model.id)).toEqual(["big-pickle"]);
  });

  it("gives each connection the matrix's harnesses and recommendation", () => {
    const { providers } = providerCatalog({ instances: withLocal, place: "organization", servers: [{ instanceId: "lab", protocol: "openai" }] });
    const claude = providers.find((provider) => provider.id === "anthropic")!.connections[0]!;
    expect(claude.kind).toBe("account");
    expect(claude.recommended).toBe("claudeAgent");
    // #4410 lot 1 + #5523: pi and OpenCode also run on the person's own Claude sign-in; Claude Code stays the recommendation
    expect(claude.harnesses.filter((pair) => pair.mark === "works").map((pair) => pair.harness)).toEqual(["claudeAgent", "piAgent", "opencodeGo"]);
    // #5524: same for an OpenAI/Codex account; Codex stays the recommendation
    const openaiAccount = providers.find((provider) => provider.id === "openai")!.connections[0]!;
    expect(openaiAccount.kind).toBe("account");
    expect(openaiAccount.recommended).toBe("codex");
    expect(openaiAccount.harnesses.filter((pair) => pair.mark === "works").map((pair) => pair.harness)).toEqual(["codex", "piAgent", "opencodeGo"]);
    const server = providers.find((provider) => provider.id === "server:lab")!;
    expect(server.connections[0]).toMatchObject({ kind: "address", recommended: "openai-compat" });
    const computer = providers.find((provider) => provider.id === "computer")!;
    expect(computer.connections[0]).toMatchObject({ kind: "computer", recommended: "codex" });
    expect(providers.find((provider) => provider.id === "mistral")).toMatchObject({ kind: "key", state: "unavailable" });
  });

  it("puts the bots link under the xAI group, never as a model source, and hides it when the organization turned it off with no link", () => {
    const linked = providerCatalog({ instances, place: "organization", botsLink: { linked: true, enabled: true, orgAllowed: true } });
    const xai = linked.providers.find((provider) => provider.id === "xai")!;
    expect(xai.connections.map((connection) => [connection.kind, connection.state])).toEqual([["account", "connected"], ["botsLink", "connected"]]);
    expect(xai.connections[1]!.harnesses).toEqual([]);
    expect(providerCatalog({ instances, place: "organization", botsLink: { linked: true, enabled: true, orgAllowed: false } })
      .providers.find((provider) => provider.id === "xai")!.connections[1]!.state).toBe("adminOff");
    expect(providerCatalog({ instances, place: "organization", botsLink: { linked: false, enabled: false, orgAllowed: false } })
      .providers.find((provider) => provider.id === "xai")!.connections.some((connection) => connection.kind === "botsLink")).toBe(false);
    // a link with no xAI engine still shows the group
    expect(providerCatalog({ instances: [], place: "solo", botsLink: { linked: true, enabled: false, orgAllowed: true } }).providers)
      .toEqual([expect.objectContaining({ id: "xai", label: "SpaceXSI", connections: [expect.objectContaining({ kind: "botsLink", state: "off" })] })]);
    // no xAI account, not linked, the organization allows it: its Connect step is still offered
    expect(providerCatalog({ instances: [], place: "solo", botsLink: { linked: false, enabled: false, orgAllowed: true } }).providers)
      .toEqual([expect.objectContaining({ id: "xai", label: "SpaceXSI", connections: [expect.objectContaining({ kind: "botsLink", state: "signedOut" })] })]);
  });

  it("offers only the built in runtime for an Azure resource, behind the default address row or a person's server", () => {
    const azureInstances: CatalogInstance[] = [
      instance({ instanceId: "openaiCompat", driverKind: "openai-compat", access: "api", displayName: "Other" }, ["gpt-6-deployment"]),
      instance({ instanceId: "personal-2", driverKind: "openai-compat", access: "api", displayName: "Team resource", providerAccount: { provider: "compat:res", serverId: "res" } }, ["gpt-6-deployment"]),
      instance({ instanceId: "personal-1", driverKind: "openai-compat", access: "api", displayName: "Home server", providerAccount: { provider: "compat:lab", serverId: "lab" } }, ["qwen3"]),
    ];
    const { providers } = providerCatalog({
      instances: azureInstances, place: "organization", azureInstances: ["openaiCompat"],
      servers: [{ instanceId: "res", protocol: "openai", azure: true }, { instanceId: "lab", protocol: "openai" }],
    });
    for (const id of ["server:openaiCompat", "server:res"]) {
      const connection = providers.find((provider) => provider.id === id)!.connections[0]!;
      expect(connection.harnesses.map((pair) => [pair.harness, pair.mark])).toEqual([["openai-compat", "works"], ["piAgent", "no"], ["opencodeGo", "no"]]);
      expect(connection.recommended).toBe("openai-compat");
    }
    // an address that is no Azure resource keeps the address pairs
    const lab = providers.find((provider) => provider.id === "server:lab")!.connections[0]!;
    expect(lab.harnesses.find((pair) => pair.harness === "piAgent")?.mark).toBe("works");
  });

  it("never names a tool on a connection's line: an account with no email reads as its provider, the tool's name stays for Advanced", () => {
    const tools: CatalogInstance[] = [
      instance({ instanceId: "codex", driverKind: "codex", access: "subscription", displayName: "Codex", snapshot: { state: "available", authenticated: false } }, ["gpt-6"]),
      instance({ instanceId: "antigravity", driverKind: "antigravityAgent", access: "subscription", displayName: "Antigravity", snapshot: { state: "available" } }, ["gemini-4"]),
      instance({ instanceId: "claudeApi", driverKind: "claudeAgent", access: "api", displayName: "Claude (API key)" }, ["claude-opus-5"]),
    ];
    const { providers } = providerCatalog({ instances: tools, place: "solo" });
    const connections = providers.flatMap((provider) => provider.connections.map((connection) => ({ provider: provider.label, ...connection })));
    expect(connections.find((connection) => connection.instanceId === "codex")).toMatchObject({ kind: "account", label: "OpenAI", name: "Codex", state: "signedOut" });
    for (const connection of connections) {
      expect(connection.label).toBe(connection.provider);
      expect(["Codex", "Antigravity", "Claude (API key)"]).not.toContain(connection.label);
    }
  });

  it("is empty with nothing connected", () => {
    expect(providerCatalog({ instances: [], place: "solo" })).toEqual({ providers: [] });
  });
});

// M-20261119-015: a person with two Claude accounts, each with its own list
describe("the accounts that offer each model", () => {
  const personal = instance({ instanceId: "claude-personal", driverKind: "claudeAgent", access: "subscription", displayName: "Personal",
    snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } }, ["claude-opus-5-5", "claude-fable-5-2"]);
  const team = instance({ instanceId: "claude-team", driverKind: "claudeAgent", access: "subscription", displayName: "Team",
    snapshot: { state: "available", authenticated: true, account: { email: "ada@acme.test" } } }, ["claude-mythos-5-2", "claude-opus-5-5", "claude-fable-5-2"]);
  const claudeOf = (input: Parameters<typeof providerCatalog>[0]) => providerCatalog(input).providers.find((provider) => provider.id === "anthropic")!;

  it("keeps every account that offers a model, and the one account a model comes from alone", () => {
    const claude = claudeOf({ instances: [personal, team], place: "solo" });
    const byId = new Map(claude.models.map((model) => [model.id, model]));
    expect(byId.get("claude-opus-5-5")).toMatchObject({ accounts: ["claude-personal", "claude-team"] });
    expect(byId.get("claude-opus-5-5")?.onlyAccount).toBeUndefined();
    expect(byId.get("claude-mythos-5-2")).toMatchObject({ accounts: ["claude-team"], onlyAccount: "claude-team" });
  });

  it("one account: nothing to tell apart", () => {
    const claude = claudeOf({ instances: [team], place: "solo" });
    expect(claude.models.find((model) => model.id === "claude-mythos-5-2")).toMatchObject({ accounts: ["claude-team"] });
    expect(claude.models.some((model) => model.onlyAccount)).toBe(false);
  });

  it("reads the person's own sign-in on an organization server, not the instance's", () => {
    // the server's own state says signed out; the person's own sign-ins are on
    const signedOut = [personal, team].map((entry) => ({ ...entry, snapshot: { ...entry.snapshot, authenticated: false } }));
    const off = claudeOf({ instances: signedOut, place: "organization" });
    expect(off.models.some((model) => model.onlyAccount)).toBe(false);
    const mine = claudeOf({ instances: signedOut, place: "organization", accountConnected: () => true });
    expect(mine.models.find((model) => model.id === "claude-mythos-5-2")?.onlyAccount).toBe("claude-team");
  });

  it("two tools of one sign-in (Codex and the ChatGPT plan) are never two accounts", () => {
    const codex = instance({ instanceId: "codex", driverKind: "codex", access: "subscription", displayName: "Codex", snapshot: { state: "available", authenticated: true } }, ["gpt-6"]);
    const plan = instance({ instanceId: "chatgpt", driverKind: "codex", access: "subscription", displayName: "ChatGPT plan", snapshot: { state: "available", authenticated: true, chatgptPlan: true } }, ["gpt-6", "gpt-6-pro"]);
    const openai = providerCatalog({ instances: [codex, plan], place: "solo" }).providers.find((provider) => provider.id === "openai")!;
    expect(openai.models.find((model) => model.id === "gpt-6-pro")).toMatchObject({ accounts: ["chatgpt"] });
    expect(openai.models.some((model) => model.onlyAccount)).toBe(false);
  });
});

// #5742 (M-20261130-015): the one list says what each provider does
describe("what each provider does (uses)", () => {
  const announced = { images: ["demo-image"], speech: ["demo-voice"], transcription: ["demo-voice"] };
  const server = (models: string[], uses?: CatalogInstance["models"]["uses"], fields: Partial<CatalogInstance> = { providerAccount: { provider: "compat:lab", serverId: "lab" } }): CatalogInstance => ({
    ...instance({ instanceId: "personal-1", driverKind: "openai-compat", access: "api", displayName: "Demo lab", ...fields }, models),
    ...(uses ? { models: { options: models.map((id) => ({ id, label: id })), uses } } : {}),
  });
  const base: CatalogInstance[] = [
    instance({ instanceId: "claude", driverKind: "claudeAgent", access: "subscription", displayName: "Claude" }, ["claude-opus-5"]),
    instance({ instanceId: "codex", driverKind: "codex", access: "subscription", displayName: "Codex" }, ["gpt-6", "deskabc::demo-flash"]),
    instance({ instanceId: "chatgpt", driverKind: "codex", access: "subscription", displayName: "ChatGPT plan", snapshot: { state: "available", chatgptPlan: true } }, ["gpt-6"]),
    instance({ instanceId: "openai", driverKind: "openai-compat", access: "api", displayName: "OpenAI" }, ["gpt-6"]),
    instance({ instanceId: "grok", driverKind: "grokAgent", access: "subscription", displayName: "Grok" }, ["grok-5"]),
  ];
  const usesOf = (catalog: ReturnType<typeof providerCatalog>) => Object.fromEntries(catalog.providers.map((provider) => [provider.id, provider.uses]));
  const all = ["chat", "images", "speech", "transcription", "call"];

  it("matches the server's voice and image adapters, way by way (a sign-in, a key)", async () => {
    const { autoSpeechProviders, isVoiceSttProvider } = await import("./voice-providers.ts");
    const { chatImageCredentials } = await import("../server/media/chat-image.ts");
    const doing = (way: "account" | "key", use: ProviderUse) => Object.keys(PROVIDER_USES).filter((vendor) => PROVIDER_USES[vendor]![way]?.includes(use)).sort();
    // the servers (Chatterbox, the custom image API) and the system's voices are no vendor's key
    const vendors = (list: readonly string[]) => list.filter((id) => !["chatterbox", "custom", "system"].includes(id)).sort();
    const imageKeys = await chatImageCredentials({
      organization: false, solo: async (vendor) => vendor, personal: async () => ({ ok: false, error: "no_key" }),
      organizationXaiAllowed: () => false, organizationXaiKey: () => undefined,
    });
    expect(doing("key", "images")).toEqual(Array.isArray(imageKeys) && imageKeys.map((entry) => entry.credential.provider).sort());
    expect(doing("key", "speech")).toEqual(vendors(autoSpeechProviders));
    expect(doing("key", "transcription")).toEqual(vendors(autoSpeechProviders.filter(isVoiceSttProvider)));
    // a sign-in: the Grok account makes images, speaks and hears (chat-image xaiAccountImage, voice grokAccount)
    for (const use of ["images", "speech", "transcription"] as const) expect(doing("account", use)).toEqual(["xai"]);
    // a vendor's call stays xAI's alone, by its sign-in and its key; a computer
    // and a declared server announce a call by announcing speech (announcedUses)
    expect(doing("account", "call")).toEqual(["xai"]);
    expect(doing("key", "call")).toEqual(["xai"]);
  });

  it("adds only `uses` when nothing is announced: the same providers, connections and models an older client reads", () => {
    const catalog = providerCatalog({ instances: [...base, server(["demo-flash"])], place: "solo" });
    expect(usesOf(catalog)).toEqual({
      anthropic: ["chat"],
      // a ChatGPT plan and a Codex sign-in only chat; the OpenAI key makes images, speaks and hears
      openai: ["chat", "images", "speech", "transcription"],
      xai: all,
      // a server that announces nothing chats, as before
      "server:lab": ["chat"],
      computer: ["chat"],
    });
    expect(catalog.providers.find((provider) => provider.id === "openai")!.connections.map((connection) => [connection.instanceId, connection.uses])).toEqual([
      ["codex", ["chat"]], ["chatgpt", ["chat"]], ["openai", ["chat", "images", "speech", "transcription"]],
    ]);
    // without `uses` and `payer`, every object has exactly the fields it had before #5742
    const older = JSON.parse(JSON.stringify(catalog, (key, value: unknown) => (key === "uses" || key === "payer" ? undefined : value))) as typeof catalog;
    for (const provider of older.providers) {
      expect(Object.keys(provider).sort()).toEqual(["connections", "id", "kind", "label", "models", "state"]);
      for (const connection of provider.connections) expect(Object.keys(connection).every((key) => ["kind", "instanceId", "label", "name", "state", "harnesses", "recommended"].includes(key))).toBe(true);
    }
    expect(older.providers.map((provider) => provider.label)).toEqual(["Claude", "OpenAI", "SpaceXSI", "Demo lab", "This computer"]);
  });

  it("reads a demo server's images, voice and listening from what it announces, its chat model alone a model", () => {
    const catalog = providerCatalog({ instances: [server(["demo-flash"], announced)], place: "organization" });
    const lab = catalog.providers.find((provider) => provider.id === "server:lab")!;
    // D-20261206-089: the lock "a server announces no call" changes because a
    // call must use the bot's own voice settings, including a speech provider
    // on the person's computer or a declared server, in addition to the vendor
    // that already serves calls. Announced speech is enough; one list.
    expect(lab.uses).toEqual(["chat", "images", "speech", "transcription", "call"]);
    expect(lab.connections[0]!.uses).toEqual(lab.uses);
    expect(lab.models.map((model) => model.id)).toEqual(["demo-flash"]);
  });

  it("lists a provider with no chat model in no model menu: it has no model, it makes images", () => {
    const catalog = providerCatalog({ instances: [server([], { images: ["demo-image"] })], place: "solo" });
    const lab = catalog.providers.find((provider) => provider.id === "server:lab")!;
    expect(lab).toMatchObject({ uses: ["images"], models: [], state: "connected" });
    expect(locateSelection(catalog, { instanceId: "personal-1", model: "demo-image" })).toBeNull();
    expect(providersFor(catalog, "chat")).toEqual([]);
    expect(providersFor(catalog, "images").map((provider) => provider.id)).toEqual(["server:lab"]);
    expect(providersFor(catalog, "call")).toEqual([]);
  });

  it("announced speech alone is enough to serve a call, for a declared server and for this computer", () => {
    // D-20261206-089: replaces the lock that a server announces no call. A call
    // uses the bot's own voice settings, including a speech provider on the
    // person's computer or a declared server, in addition to the vendor that
    // already serves calls. One list: announced speech is enough. Images alone
    // do not add a call (asserted above).
    const speechOnly = providerCatalog({ instances: [server([], { speech: ["demo-voice"] })], place: "solo" });
    expect(speechOnly.providers.find((provider) => provider.id === "server:lab")!.uses).toEqual(["speech", "call"]);
    expect(providersFor(speechOnly, "call").map((provider) => provider.id)).toEqual(["server:lab"]);
    const both = providerCatalog({ instances: [server(["demo-flash"], announced)], place: "solo", computer: announced });
    expect(providersFor(both, "call").map((provider) => provider.id)).toEqual(["server:lab", "computer"]);
  });

  it("a decision model is a use a server or this computer announces, last in the list, and no vendor's (#8129)", () => {
    const catalog = providerCatalog({
      instances: [...base, server(["demo-flash"], { ...announced, decision: ["clef-flash"] })], place: "solo", computer: { decision: ["clef-flash"] },
    });
    expect(usesOf(catalog)["server:lab"]).toEqual(["chat", "images", "speech", "transcription", "call", "decision"]);
    expect(usesOf(catalog).xai).toEqual(all);
    expect(providersFor(catalog, "decision").map((provider) => provider.id)).toEqual(["server:lab", "computer"]);
    for (const vendor of Object.values(PROVIDER_USES)) for (const way of Object.values(vendor)) expect(way).not.toContain("decision");
    // in an organization its own server decides for its members only once it gives its means
    const org = (given: boolean) => providersFor(providerCatalog({
      instances: [server([], { decision: ["clef-flash"] }, {})], place: "organization", orgMeansForMembers: given,
    }), "decision").map((provider) => provider.id);
    expect(org(false)).toEqual([]);
    expect(org(true)).toHaveLength(1);
  });

  it("says what a connected computer announces, even with no chat model; a closed one is no provider", () => {
    const withComputer = providerCatalog({ instances: base, place: "organization", computer: announced });
    // D-20261206-089: same reason as the speech server above. Announced speech
    // on this computer is enough to serve a call.
    expect(withComputer.providers.find((provider) => provider.id === "computer")!.uses).toEqual(["chat", "images", "speech", "transcription", "call"]);
    // an image-only computer: listed with no model
    const imagesOnly = providerCatalog({ instances: [base[0]!], place: "organization", computer: { images: ["demo-image"] } });
    expect(imagesOnly.providers.find((provider) => provider.id === "computer")).toMatchObject({ kind: "computer", models: [], uses: ["images"] });
    // closed (the server passes null): no provider of anything
    const closed = providerCatalog({ instances: [base[0]!], place: "organization", computer: null });
    expect(closed.providers.some((provider) => provider.id === "computer")).toBe(false);
    for (const use of ["images", "speech", "transcription"] as const) expect(providersFor(closed, use)).toEqual([]);
  });

  it("lets the person's own keys in for what they do besides chat, never as a model connection", () => {
    const catalog = providerCatalog({ instances: base, place: "organization", keys: ["elevenlabs", "fish", "anthropic", "openai"] });
    // ElevenLabs and Fish enter by the person's key; a key no table names (Claude) adds nothing; OpenAI keeps its one key
    expect(catalog.providers.find((provider) => provider.id === "elevenlabs")).toMatchObject({ kind: "key", state: "connected", models: [], uses: ["speech"] });
    expect(catalog.providers.find((provider) => provider.id === "fish")).toMatchObject({ kind: "key", models: [], uses: ["speech"] });
    expect(catalog.providers.find((provider) => provider.id === "anthropic")!.connections).toHaveLength(1);
    expect(catalog.providers.find((provider) => provider.id === "openai")!.connections.filter((connection) => connection.kind === "key")).toHaveLength(1);
    // in the list's order, voice vendors after the accounts
    expect(providersFor(catalog, "speech").map((provider) => provider.id)).toEqual(["openai", "xai", "elevenlabs", "fish"]);
    // keys only: a vendor's call stays xAI's. A speech-announcing server is
    // covered below.
    expect(providersFor(catalog, "call").map((provider) => provider.id)).toEqual(["xai"]);
  });

  it("an OpenAI key beside a signed-out Codex alone: the provider stays signed out, the key runs no model", () => {
    const codex = instance({ instanceId: "codex", driverKind: "codex", access: "subscription", displayName: "Codex", snapshot: { state: "available", authenticated: false } }, ["gpt-6"]);
    const openai = providerCatalog({ instances: [codex], place: "organization", keys: ["openai"] }).providers.find((provider) => provider.id === "openai")!;
    expect(openai.state).toBe("signedOut");
    expect(openai.connections.map((connection) => [connection.kind, connection.instanceId, connection.uses])).toEqual([
      ["account", "codex", ["chat"]],
      ["key", undefined, ["images", "speech", "transcription"]],
    ]);
    expect(openai.uses).toEqual(["chat", "images", "speech", "transcription"]);
  });

  it("what the organization pays for says nothing beyond chat until the admin gives its means to members (M-20261128-333)", () => {
    const orgKey = instance({ instanceId: "grok-api", driverKind: "grokAgent", access: "api", displayName: "Grok key" }, ["grok-5"]);
    const orgServer = server(["demo-flash"], announced, { instanceId: "compat-lab" });
    const ownServer = { ...server(["demo-flash"], announced), instanceId: "personal-2" };
    // the organization's key runs the person's turns on it (GET /api/me/engines)
    const turns = (instanceId: string) => (instanceId === "grok-api" ? "org-key" : undefined);
    const uses = (orgMeansForMembers: boolean) => {
      const catalog = providerCatalog({ instances: [orgKey, orgServer, ownServer], place: "organization", turns, orgMeansForMembers });
      return Object.fromEntries(catalog.providers.flatMap((provider) => provider.connections.map((connection) => [connection.instanceId, [connection.payer, connection.uses]])));
    };
    // off: the organization's xAI key and its server chat only; the person's own server says all it does
    // D-20261206-089: the person's own server announces a call because it announces speech.
    expect(uses(false)).toEqual({ "grok-api": ["org", ["chat"]], "compat-lab": ["org", ["chat"]], "personal-2": ["me", all] });
    // given: the organization's means say what they do, including a call when speech is announced
    expect(uses(true)).toEqual({ "grok-api": ["org", all], "compat-lab": ["org", all], "personal-2": ["me", all] });
    // the person's own key runs their turns on it: theirs, whatever the grant
    expect(providerCatalog({ instances: [orgKey], place: "organization", turns: () => "key" }).providers[0]!.connections[0]).toMatchObject({ payer: "me", uses: all });
    // a solo server has no organization to ask
    expect(providerCatalog({ instances: [orgKey], place: "solo" }).providers[0]!.uses).toEqual(all);
    // the person's own sign-in is theirs
    expect(providerCatalog({ instances: base, place: "organization" }).providers.find((provider) => provider.id === "xai")!.uses).toEqual(all);
  });

  // review 2, point 2: who pays is the person's verdict on the engine, never
  // whether they hold a key of its vendor somewhere
  it("a member's own xAI key while the organization's runs their turns: each says what it does for them, the grant off and on", () => {
    const orgKey = instance({ instanceId: "grok-api", driverKind: "grokAgent", access: "api", displayName: "Grok key" }, ["grok-5"]);
    const xai = (orgMeansForMembers: boolean) => providerCatalog({
      instances: [orgKey], place: "organization", keys: ["xai"], turns: () => "org-key", orgMeansForMembers,
    }).providers.find((provider) => provider.id === "xai")!.connections.map((connection) => [connection.instanceId, connection.payer, connection.uses]);
    // off: the organization's key chats only; the member's own key says all it does besides chat
    expect(xai(false)).toEqual([["grok-api", "org", ["chat"]], [undefined, "me", ["images", "speech", "transcription", "call"]]]);
    // given: the organization's key says it too
    expect(xai(true)).toEqual([["grok-api", "org", all], [undefined, "me", ["images", "speech", "transcription", "call"]]]);
  });

  // #5948 review 3: none and expired are not paying verdicts; turnsPayer still
  // says "me", but the connection announces nothing beyond chat
  it("a member with myTurns none or expired, grant off: chat only, never images speech transcription call", () => {
    const orgKey = instance({ instanceId: "grok-api", driverKind: "grokAgent", access: "api", displayName: "Grok key" }, ["grok-5"]);
    for (const myTurns of ["none", "expired"] as const) {
      const connection = providerCatalog({
        instances: [orgKey], place: "organization", turns: () => myTurns, orgMeansForMembers: false,
      }).providers.find((provider) => provider.id === "xai")!.connections[0]!;
      expect(connection).toMatchObject({ payer: "me", uses: ["chat"] });
      expect(connection.uses).not.toEqual(expect.arrayContaining(["images", "speech", "transcription", "call"]));
    }
    // a paying verdict still says what it does
    expect(providerCatalog({
      instances: [orgKey], place: "organization", turns: () => "key", orgMeansForMembers: false,
    }).providers[0]!.connections[0]).toMatchObject({ payer: "me", uses: all });
  });

  // #5948 review 4: the none/expired strip applies only to key/account, never
  // to an address (payer org + forPerson already rule the grant)
  it("a keyless organization model server with myTurns none: grant on announces images and speech, grant off chat only", () => {
    const orgServer = server(["demo-flash"], announced, { instanceId: "compat-lab" });
    const connection = (orgMeansForMembers: boolean) => providerCatalog({
      instances: [orgServer], place: "organization", turns: () => "none", orgMeansForMembers,
    }).providers.find((provider) => provider.id === "server:compat-lab")!.connections[0]!;
    expect(connection(false)).toMatchObject({ kind: "address", payer: "org", uses: ["chat"] });
    // D-20261206-089: with the grant on, announced speech also announces a call.
    expect(connection(true)).toMatchObject({ kind: "address", payer: "org", uses: all });
  });

  // #5948 review 4: a chat-only engine connection must not hide the person's
  // own saved key
  it("a member's own xAI key while myTurns is none: the key announces its uses, payer me", () => {
    const orgKey = instance({ instanceId: "grok-api", driverKind: "grokAgent", access: "api", displayName: "Grok key" }, ["grok-5"]);
    const connections = providerCatalog({
      instances: [orgKey], place: "organization", keys: ["xai"], turns: () => "none", orgMeansForMembers: false,
    }).providers.find((provider) => provider.id === "xai")!.connections.map((connection) => [connection.instanceId, connection.payer, connection.uses]);
    expect(connections).toEqual([
      ["grok-api", "me", ["chat"]],
      [undefined, "me", ["images", "speech", "transcription", "call"]],
    ]);
  });

  // review 2, point 1: the installation's ElevenLabs and Fish keys (config `tts`)
  it("lets the installation's voice keys in: the person's on a solo server, the organization's behind the grant", () => {
    const voice = (place: "solo" | "organization", orgMeansForMembers = false, keys: string[] = []) => providerCatalog({ instances: base, place, keys, installationKeys: ["elevenlabs", "fish"], orgMeansForMembers })
      .providers.filter((provider) => provider.id === "elevenlabs" || provider.id === "fish")
      .map((provider) => [provider.id, provider.connections.map((connection) => [connection.payer, connection.uses])]);
    expect(voice("solo")).toEqual([["elevenlabs", [["me", ["speech"]]]], ["fish", [["me", ["speech"]]]]]);
    // the same key read twice on a solo server (GET /api/me/providers lists it too) is one connection
    expect(voice("solo", false, ["elevenlabs"])).toEqual([["elevenlabs", [["me", ["speech"]]]], ["fish", [["me", ["speech"]]]]]);
    // an organization's: nothing for the person until the admin gives its means, then speech
    expect(voice("organization")).toEqual([]);
    expect(voice("organization", true)).toEqual([["elevenlabs", [["org", ["speech"]]]], ["fish", [["org", ["speech"]]]]]);
    // the member's own ElevenLabs key beside the organization's: two connections, each its payer's
    expect(voice("organization", false, ["elevenlabs"])).toEqual([["elevenlabs", [["me", ["speech"]]]]]);
    expect(voice("organization", true, ["elevenlabs"])).toEqual([["elevenlabs", [["me", ["speech"]], ["org", ["speech"]]]], ["fish", [["org", ["speech"]]]]]);
  });
});

describe("Ollama as a provider of its own (D-20261215-026, LOT A)", () => {
  // The person's computer: two local servers, one on Ollama's usual port,
  // one not. The rows enter through the engine that lists them, as before.
  const instances: CatalogInstance[] = [
    instance({ instanceId: "claude", driverKind: "claudeAgent", access: "subscription", displayName: "Claude" }),
    instance({ instanceId: "codex", driverKind: "codex", access: "subscription", displayName: "Codex" }, ["gpt-6"]),
  ].map((entry) => entry.instanceId === "codex"
    ? { ...entry, models: { options: [
        { id: "desk11434::llama3", label: "llama3", local: true },
        { id: "desk8002::splash", label: "splash", local: true },
      ] } }
    : entry);

  it("moves the rows of the Ollama endpoint out of This computer into a provider of its own", () => {
    const { providers } = providerCatalog({ instances, place: "solo", ollama: { hostIds: ["desk11434"], responded: true, uses: { speech: ["llama3"] } } });
    const ollama = providers.find((provider) => provider.id === "ollama")!;
    expect(ollama.label).toBe("Ollama");
    expect(ollama.models.map((model) => model.id)).toEqual(["desk11434::llama3"]);
    // what its own models announce, in the list's order
    expect(ollama.uses).toEqual(["chat", "speech", "call"]);
    expect(ollama.connections[0]).toMatchObject({ kind: "computer", state: "connected", payer: "computer" });
    const computer = providers.find((provider) => provider.id === "computer")!;
    expect(computer.models.map((model) => model.id)).toEqual(["desk8002::splash"]);
  });

  it("reads an Ollama address that does not answer as unavailable", () => {
    const ollama = providerCatalog({ instances, place: "solo", ollama: { hostIds: ["desk11434"], responded: false } })
      .providers.find((provider) => provider.id === "ollama")!;
    expect(ollama.state).toBe("unavailable");
  });

  it("lists the entry while no row is known yet, and not at all without the probe's word", () => {
    const empty = providerCatalog({ instances: [instances[0]!], place: "solo", ollama: { hostIds: ["desk11434"], responded: false } });
    expect(empty.providers.find((provider) => provider.id === "ollama")).toMatchObject({ models: [] });
    expect(providerCatalog({ instances, place: "solo" }).providers.some((provider) => provider.id === "ollama")).toBe(false);
  });
});
