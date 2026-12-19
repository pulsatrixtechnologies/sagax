import { describe, expect, it } from "vitest";

import type { InstanceInfo } from "@/state/store";
import type { MyEngine } from "@/lib/perspicax-org";
import { connectionAction, connectionLabel, pageProviderRows, providerGroupKey, providerGroups, providerRows, splitProviderRows, visibleProviderRows, type ProviderInput } from "./provider-rows";
import { XAI_GROUP_LABEL } from "../../shared/model-provider";
import { providerCatalog, type CatalogInput, type CatalogInstance, type ProviderCatalog } from "../../shared/provider-catalog";

const instance = (instanceId: string, driverKind: string, access: InstanceInfo["access"], extra: Partial<InstanceInfo> = {}): InstanceInfo => ({
  instanceId, driverKind, displayName: instanceId, access,
  snapshot: { state: "available", authenticated: true },
  models: { default: "", options: [] },
  ...extra,
} as InstanceInfo);

const mine = (instanceId: string, driver: string, facts: Partial<MyEngine>): MyEngine => ({
  instanceId, driver, displayName: instanceId, installed: true,
  subscription: { supported: false, signedIn: false }, myKey: false, orgKey: false, myTurns: "none",
  ...facts,
});

const base = (input: Partial<ProviderInput>): ProviderInput => ({
  organization: false, instances: [], allInstances: [], allowedEngines: null, mine: null, manageKeys: true, savedKeys: [],
  keyRowOf: (driver) => (driver === "codex" ? "openai" : driver === "claudeAgent" ? "anthropic" : driver === "grok" ? "xai" : null),
  apiKeyEngine: (entry) => entry.access === "api",
  ready: (entry) => entry.snapshot.state === "available" && entry.snapshot.authenticated !== false,
  compatServers: [], voiceKeys: null, local: null, keyName: (id) => id,
  ...input,
});

/** #5742: the served list as the server builds it from what Settings reads
 * too: the engines, the person's keys, the installation's voice keys, who
 * pays each engine (myTurns). */
const served = (input: ProviderInput, extra: Partial<CatalogInput> = {}): ProviderCatalog => providerCatalog({
  instances: input.instances as unknown as CatalogInstance[], place: input.organization ? "organization" : "solo",
  // the person's keys, their voice keys among them (the server reads voice-keys.enc into them)
  keys: [...input.accounts?.keys.map((key) => key.provider) ?? [], ...Object.entries(input.voiceKeys ?? {}).flatMap(([provider, key]) => (key?.configured ? [provider] : []))],
  installationKeys: input.savedKeys.flatMap((id) => (id === "elevenlabs" ? ["elevenlabs"] : id === "fishAudio" ? ["fish"] : [])),
  turns: (instanceId) => input.mine?.find((engine) => engine.instanceId === instanceId)?.myTurns,
  ...extra,
});
/** An older server's list: no `uses`, no `payer`. */
const older = (catalog: ProviderCatalog): ProviderCatalog => JSON.parse(JSON.stringify(catalog, (key, value: unknown) => (key === "uses" || key === "payer" ? undefined : value))) as ProviderCatalog;
const words = (rows: ReturnType<typeof providerRows>) => new Map(rows.map((row) => [row.id, row.brings.filter((item) => typeof item === "string")]));

describe("providerRows", () => {
  // M-20261215-004: the organization's Claude account the person removed
  // from their own list could never come back
  it("offers an account the person removed under its provider, to connect again only: never on their list or its page", () => {
    const instances = [instance("codex", "codex", "subscription")];
    const rows = providerRows(base({ organization: true, instances, allInstances: instances, manageKeys: false,
      mine: [mine("codex", "codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" })],
      removedAccounts: [{ instanceId: "claude", driver: "claudeAgent", displayName: "Claude Code" }] }));
    const removed = rows.find((row) => row.id === "account:claude")!;
    expect(removed).toMatchObject({ kind: "account", payer: "me", state: "available", instanceIds: ["claude"], removed: true, claude: true });
    expect(providerGroupKey(removed, instances)).toBe("anthropic");
    expect(splitProviderRows(rows).toConnect.map((row) => row.id)).toEqual(["account:claude"]);
    expect(visibleProviderRows(rows).some((row) => row.removed)).toBe(false);
    expect(pageProviderRows(rows).some((row) => row.removed)).toBe(false);
    // a solo server keeps no such list
    expect(providerRows(base({ instances, allInstances: instances, removedAccounts: [{ instanceId: "claude", driver: "claudeAgent", displayName: "Claude Code" }] })).some((row) => row.removed)).toBe(false);
  });
  it("lists one sign-in read by two engines as ONE account row, both engines behind it (#4415)", () => {
    const instances = [instance("codex", "codex", "subscription"), instance("chatgpt", "codex", "subscription"), instance("chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd", "codex", "subscription")];
    const rows = providerRows(base({ organization: true, instances, allInstances: instances, manageKeys: false, mine: [
      mine("codex", "codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
      mine("chatgpt", "codex", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", sharesSignInWith: "codex" }),
      mine("chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd", "codex", { subscription: { supported: true, signedIn: false } }),
    ] }));
    const accounts = rows.filter((row) => row.kind === "account");
    expect(accounts.map((row) => [row.id, row.instanceIds, row.state])).toEqual([
      ["account:codex", ["codex", "chatgpt"], "connected"],
      ["account:chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd", ["chatgpt-00000001-aaaa-4bbb-8ccc-dddddddddddd"], "available"],
    ]);
    // the list's row and count follow: one connected account
    expect(providerGroups(pageProviderRows(rows), instances).find((group) => group.id === "openai")!.rows.filter((row) => row.kind === "account" && row.state === "connected")).toHaveLength(1);
  });
  it("gives an engine's second sign-in (Grok) a row of its own with its own state (#4415)", () => {
    const instances = [instance("grok", "grokAgent", "subscription")];
    const rows = providerRows(base({ organization: true, instances, allInstances: instances, manageKeys: false, mine: [
      mine("grok", "grokAgent", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", accounts: [{ slot: "primary", signedIn: true }, { slot: "second", signedIn: true, expired: true }] }),
    ] }));
    expect(rows.filter((row) => row.kind === "account").map((row) => [row.id, row.state, row.slot ?? null])).toEqual([
      ["account:grok", "connected", null],
      ["account:grok#second", "reconnect", "second"],
    ]);
  });
  // M-20261207-032: an empty second sign-in drew a second row with the
  // first one's name, "Not connected", that nothing could remove
  it("draws no row for a second Grok sign-in that does not exist", () => {
    const instances = [instance("grok", "grokAgent", "subscription")];
    for (const primary of [false, true]) {
      const rows = providerRows(base({ organization: true, instances, allInstances: instances, manageKeys: false, mine: [
        mine("grok", "grokAgent", { subscription: { supported: true, signedIn: primary }, accounts: [{ slot: "primary", signedIn: primary }, { slot: "second", signedIn: false }] }),
      ] }));
      expect(rows.filter((row) => row.kind === "account").map((row) => row.id)).toEqual(["account:grok"]);
    }
  });
  it("merges a personal key with its engines and lists own voice keys and compatible servers", () => {
    const server = { instanceId: "lab", name: "Lab", url: "https://api.example.com/v1", protocol: "anthropic" as const, models: [{ id: "vendor/model", label: "Model" }] };
    const instances = [instance("codex", "codex", "subscription"), instance("personal-lab", "openai-compat", "api", { providerAccount: { serverId: "lab", provider: "compat:lab" } })];
    const keys = [{ provider: "openai", last4: "abcd" }, { provider: "fish", last4: "efgh" }, { provider: "compat:lab", last4: "ijkl" }];
    const rows = providerRows(base({ organization: true, instances, allInstances: instances, manageKeys: false,
      mine: [mine("codex", "codex", { myKey: true, myTurns: "key", keyWhere: "perspicax" })],
      accounts: { keys, servers: [server] },
      // #5742: what each line does, read off the served list
      catalog: providerCatalog({ instances: instances as CatalogInstance[], place: "organization", keys: keys.map((key) => key.provider) }) }));
    expect(rows.filter((row) => row.accountProvider === "openai")).toHaveLength(1);
    expect(rows.find((row) => row.accountProvider === "openai")).toMatchObject({ manage: true, instanceIds: ["codex"], keyWhere: "perspicax", brings: ["images", "speech", "transcription"] });
    expect(rows.find((row) => row.accountProvider === "fish")).toMatchObject({ payer: "me", keyWhere: "perspicax", brings: ["speech"] });
    expect(rows.filter((row) => row.kind === "server")).toEqual([expect.objectContaining({ accountServer: server, instanceIds: ["personal-lab"], manage: true })]);
  });

  // #5935: a personal server that stopped answering keeps its last model list
  // but the row says Not responding (models.issue unreachable), like this computer.
  it("marks a personal server offline when its last /models read was unreachable", () => {
    const server = { instanceId: "demo", name: "Demo server", url: "http://127.0.0.1:9/v1", protocol: "openai" as const, models: [{ id: "demo-fast", label: "Demo Fast" }] };
    const down = instance("personal-demo", "openai-compat", "api", {
      providerAccount: { serverId: "demo", provider: "compat:demo" },
      models: { default: "demo-fast", issue: "unreachable", options: [{ id: "demo-fast", label: "Demo Fast" }, { id: "demo-big", label: "Demo Big" }, { id: "demo-tiny", label: "Demo Tiny" }] },
    });
    const up = instance("personal-demo", "openai-compat", "api", {
      providerAccount: { serverId: "demo", provider: "compat:demo" },
      models: { default: "demo-fast", options: [{ id: "demo-fast", label: "Demo Fast" }, { id: "demo-big", label: "Demo Big" }, { id: "demo-tiny", label: "Demo Tiny" }] },
    });
    const rowOf = (entry: InstanceInfo) => providerRows(base({
      organization: true, manageKeys: false, instances: [entry], allInstances: [entry],
      accounts: { keys: [], servers: [server] },
    })).find((row) => row.id === "personal-server:demo")!;
    expect(rowOf(down)).toMatchObject({ state: "offline", brings: [{ models: 3 }] });
    expect(rowOf(up)).toMatchObject({ state: "connected", brings: [{ models: 3 }] });
  });
  it("shows a personally owned legacy model server and its images with the person's payer when the organization grant is closed", () => {
    const entry = { ...instance("compat-studio", "openai-compat", "custom"), ownAddress: true,
      models: { default: "", options: [], uses: { images: ["illustrator"] } } };
    const catalog = providerCatalog({ place: "organization", orgMeansForMembers: false, instances: [entry] });
    const input = base({ organization: true, instances: [entry], compatServers: [{ instanceId: entry.instanceId, name: "Studio", configured: true }], catalog });
    expect(providerRows(input).find((row) => row.compatServerId === entry.instanceId)).toMatchObject({ payer: "me", brings: [{ models: 0 }, "images"] });
  });
  it("solo: a subscription, a key with its engine, a named server, a model of this computer", () => {
    const instances = [
      instance("claude", "claudeAgent", "subscription"),
      instance("openai-api", "codex", "api"),
      instance("compat-azure", "openaiCompat", "custom", { models: { default: "", options: [{ id: "gpt-4.1", label: "gpt-4.1" }, { id: "o4-mini", label: "o4-mini" }] } }),
    ];
    // main's input: the installation's keys only (#5948 review 2, point 1)
    const input = base({
      instances, allInstances: instances, savedKeys: ["openai", "elevenlabs"],
      compatServers: [{ instanceId: "compat-azure", name: "Azure Foundry", configured: true }],
      local: { expose: true, share: false, connected: true, endpoints: [{ id: "e1", baseUrl: "http://127.0.0.1:4101/v1", label: "Demo studio" }], published: [{ id: "e1", label: "Demo studio", models: ["a", "b"] }], probes: [] },
    });
    const rows = providerRows({ ...input, catalog: served(input) });
    expect(rows.map((row) => [row.id, row.payer, row.keyWhere, row.state])).toEqual([
      ["account:claude", "me", "session", "connected"],
      ["key:me:server:openai", "me", "server", "connected"],
      ["key:me:server:elevenlabs", "me", "server", "connected"],
      ["server:compat-azure", "me", "server", "connected"],
      ["local:e1", "computer", "none", "connected"],
    ]);
    expect(rows.find((row) => row.id === "key:me:server:openai")?.instanceIds).toEqual(["openai-api"]);
    expect(rows.find((row) => row.id === "key:me:server:elevenlabs")?.brings).toEqual(["speech"]);
    // while the list loads, and from an older server: the words it had (Voice)
    expect(providerRows(input).find((row) => row.id === "key:me:server:elevenlabs")?.brings).toEqual(["speech"]);
    expect(rows.find((row) => row.id === "key:me:server:openai")?.brings).toEqual(["images", "speech", "transcription"]);
    // a sign-in that only chats, and a server that announces nothing, bring nothing more
    expect(rows.find((row) => row.id === "account:claude")?.brings).toEqual([]);
    expect(rows.find((row) => row.id === "server:compat-azure")?.brings).toEqual([{ models: 2 }]);
    expect(rows.find((row) => row.id === "account:claude")?.claude).toBe(true);
  });

  it("organization: the person's own sign-in, their key in Perspicax or on the server, the organization's key", () => {
    const instances = [instance("claude", "claudeAgent", "subscription"), instance("codex", "codex", "subscription"), instance("grok", "grok", "api")];
    const rows = providerRows(base({
      organization: true, manageKeys: false, instances, allInstances: instances,
      mine: [
        mine("claude", "claudeAgent", { subscription: { supported: true, signedIn: true, expired: true }, myTurns: "expired" }),
        mine("codex", "codex", { subscription: { supported: true, signedIn: false }, myKey: true, keyWhere: "perspicax", myTurns: "key" }),
        mine("grok", "grok", { orgKey: true, myTurns: "org-key" }),
      ],
      voiceKeys: { elevenlabs: { configured: true, last4: null }, fish: { configured: false, last4: null }, xai: { configured: false, last4: null }, openai: { configured: false, last4: null } },
    }));
    const byId = new Map(rows.map((row) => [row.id, row]));
    // the person's voice key, read through their accounts by the served list
    const listed = providerRows(base({
      organization: true, manageKeys: false, instances, allInstances: instances, mine: [],
      voiceKeys: { elevenlabs: { configured: true, last4: null }, fish: { configured: false, last4: null }, xai: { configured: false, last4: null }, openai: { configured: false, last4: null } },
      catalog: providerCatalog({ instances: [], place: "organization", keys: ["elevenlabs"] }),
    }));
    expect(listed.find((row) => row.id === "voice:elevenlabs")?.brings).toEqual(["speech"]);
    // an expired sign-in is never connected
    expect(byId.get("account:claude")?.state).toBe("reconnect");
    // not signed in: the sign-in waits under To connect; their key serves it, and its row carries the engine
    expect(byId.get("account:codex")?.state).toBe("available");
    expect(byId.get("key:me:perspicax:openai")?.instanceIds).toEqual(["codex"]);
    expect(byId.get("key:org:server:xai")).toMatchObject({ payer: "org", manage: false, instanceIds: ["grok"] });
    expect(byId.get("voice:elevenlabs")).toMatchObject({ payer: "me", keyWhere: "server", brings: ["speech"] });
  });

  it("reads what a sign-in, a server and this computer do off the served list, never from the engines again (#5742)", () => {
    const announced = { images: ["demo-image"], speech: ["demo-voice"], transcription: ["demo-voice"] };
    const instances = [
      instance("grok", "grokAgent", "subscription"),
      instance("compat-lab", "openai-compat", "api", { models: { default: "", options: [{ id: "demo-flash", label: "Demo Flash" }] } }),
      instance("personal-lab", "openai-compat", "api", { providerAccount: { serverId: "lab", provider: "compat:lab" } }),
    ];
    const served = providerCatalog({ instances: [
      instances[0]!, { ...instances[1]!, models: { options: [{ id: "demo-flash", label: "Demo Flash" }], uses: announced } }, { ...instances[2]!, models: { options: [], uses: { images: ["demo-image"] } } },
    ] as CatalogInstance[], place: "solo", computer: announced });
    const input = base({
      instances, allInstances: instances,
      compatServers: [{ instanceId: "compat-lab", name: "Demo lab", configured: false }],
      accounts: { keys: [], servers: [{ instanceId: "lab", name: "Demo images", url: "https://images.example.test/v1", protocol: "openai", models: [] }] },
      local: { expose: true, share: false, connected: true, endpoints: [{ id: "e1", baseUrl: "http://127.0.0.1:4101/v1", label: "Demo gateway" }], published: [{ id: "e1", label: "Demo gateway", models: ["demo-flash"] }], probes: [] },
    });
    const byId = new Map(providerRows({ ...input, catalog: served }).map((row) => [row.id, row]));
    expect(byId.get("account:grok")?.brings).toEqual(["images", "speech", "transcription", "call"]);
    // D-20261206-089: announced speech is enough for this server and this
    // computer to serve a call. An image-only server still does not.
    expect(byId.get("server:compat-lab")?.brings).toEqual([{ models: 1 }, "images", "speech", "transcription", "call"]);
    // a server with no chat model still says what it does, with no model
    expect(byId.get("personal-server:lab")?.brings).toEqual([{ models: 0 }, "images"]);
    expect(byId.get("local:e1")?.brings).toEqual([{ models: 1 }, "images", "speech", "transcription", "call"]);
    // no list served (an older server): the models alone, as before
    expect(providerRows(input).map((row) => row.brings.filter((item) => typeof item === "string"))).toEqual(providerRows(input).map(() => []));
  });

  it("an organization's key says nothing beyond chat until the admin gives its means to members, as the served list says (M-20261128-333)", () => {
    const instances = [instance("grok", "grokAgent", "subscription"), instance("grok-api", "grokAgent", "api")];
    const input = base({
      organization: true, manageKeys: false, instances, allInstances: instances,
      keyRowOf: (driver) => (driver === "grokAgent" ? "xai" : null),
      mine: [
        mine("grok", "grokAgent", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
        mine("grok-api", "grokAgent", { orgKey: true, myTurns: "org-key" }),
      ],
    });
    const lines = (orgMeansForMembers: boolean) => new Map(providerRows({ ...input, catalog: served(input, { orgMeansForMembers }) }).map((row) => [row.id, row.brings]));
    expect(lines(false).get("key:org:server:xai")).toEqual([]);
    expect(lines(true).get("key:org:server:xai")).toEqual(["images", "speech", "transcription", "call"]);
    // the person's own sign-in is theirs either way
    expect(lines(false).get("account:grok")).toEqual(["images", "speech", "transcription", "call"]);
  });

  // #5948 review 3: Advanced line for myTurns none (keyMissing) and expired
  // says nothing beyond chat, grant off
  it("an Advanced keyMissing or reconnect line for myTurns none or expired says no Images · Voice · Listening · Calls", () => {
    const instances = [instance("grok-api", "grokAgent", "api")];
    for (const myTurns of ["none", "expired"] as const) {
      const input = base({
        organization: true, manageKeys: false, instances, allInstances: instances,
        keyRowOf: () => null,
        mine: [mine("grok-api", "grokAgent", { myTurns })],
      });
      const row = providerRows({ ...input, catalog: served(input, { orgMeansForMembers: false }) }).find((entry) => entry.id === "engine:grok-api")!;
      expect(row.state).toBe(myTurns === "expired" ? "reconnect" : "keyMissing");
      expect(row.brings).toEqual([]);
    }
  });

  // #5948 review 2, point 2: who pays is decided once (turnsPayer of the
  // person's verdict), read by the served list and by these lines
  it("a member's own xAI key while the organization's key runs their turns: each line says what it does for them, the grant off and on", () => {
    const instances = [instance("grok-api", "grokAgent", "api")];
    const input = base({
      organization: true, manageKeys: false, instances, allInstances: instances,
      keyRowOf: (driver) => (driver === "grokAgent" ? "xai" : null),
      mine: [mine("grok-api", "grokAgent", { orgKey: true, myTurns: "org-key" })],
      accounts: { keys: [{ provider: "xai", last4: "abcd" }], servers: [] },
    });
    const lines = (orgMeansForMembers: boolean) => words(providerRows({ ...input, catalog: served(input, { orgMeansForMembers }) }));
    expect(lines(false).get("key:org:server:xai")).toEqual([]);
    expect(lines(false).get("personal-key:xai")).toEqual(["images", "speech", "transcription", "call"]);
    expect(lines(true).get("key:org:server:xai")).toEqual(["images", "speech", "transcription", "call"]);
    expect(lines(true).get("personal-key:xai")).toEqual(["images", "speech", "transcription", "call"]);
  });

  // #5948 review 2, point 1: the installation's ElevenLabs and Fish keys on
  // an organization server: the organization's, said once the admin gives them
  it("the organization's installation voice keys say Voice once the admin gives the organization's means; a member's own beside them is theirs", () => {
    const input = base({ organization: true, manageKeys: false, savedKeys: ["elevenlabs", "fishAudio"], mine: [], accounts: { keys: [{ provider: "elevenlabs", last4: "abcd" }], servers: [] } });
    const lines = (orgMeansForMembers: boolean) => words(providerRows({ ...input, catalog: served(input, { orgMeansForMembers }) }));
    expect([...lines(false)]).toEqual([["key:org:server:elevenlabs", []], ["key:org:server:fishAudio", []], ["personal-key:elevenlabs", ["speech"]]]);
    expect([...lines(true)]).toEqual([["key:org:server:elevenlabs", ["speech"]], ["key:org:server:fishAudio", ["speech"]], ["personal-key:elevenlabs", ["speech"]]]);
  });

  it("shows organization image services only with the media grant, for members and managers", () => {
    for (const manageKeys of [true, false]) {
      const input = base({ organization: true, manageKeys, savedKeys: ["openaiImage", "customImage"] });
      for (const allowed of [false, true]) {
        const rows = providerRows({ ...input, catalog: served(input, { orgMeansForMembers: allowed }) });
        for (const id of input.savedKeys) {
          expect(rows.find((row) => row.keyRow === id)?.brings).toEqual(allowed ? ["images"] : []);
        }
      }
    }
  });

  // #5948 review 2, point 4: a newer app against an older server
  it("an older server's list (no `uses`) keeps each line's own words: no key line loses Voice", () => {
    const instances = [instance("grok-api", "grokAgent", "api"), instance("codex", "codex", "api")];
    for (const organization of [false, true]) {
      const input = base({
        organization, manageKeys: !organization, instances, allInstances: instances, savedKeys: ["elevenlabs", "fishAudio", "openaiImage"],
        keyRowOf: (driver) => (driver === "grokAgent" ? "xai" : driver === "codex" ? "openai" : null),
        mine: organization ? [mine("grok-api", "grokAgent", { orgKey: true, myTurns: "org-key" }), mine("codex", "codex", { myKey: true, myTurns: "key", keyWhere: "perspicax" })] : null,
        accounts: { keys: [{ provider: "fish", last4: "abcd" }], servers: [] },
      });
      const loading = words(providerRows(input));
      expect(words(providerRows({ ...input, catalog: older(served(input)) }))).toEqual(loading);
      const payer = organization ? "org" : "me";
      expect(loading.get(`key:${payer}:server:elevenlabs`)).toEqual(["speech"]);
      expect(loading.get(`key:${payer}:server:fishAudio`)).toEqual(["speech"]);
      expect(loading.get(`key:${payer}:server:openaiImage`)).toEqual(organization ? [] : ["images"]);
    }
  });

  // #5948 review 2, point 1: Settings' lines, each row kind, on the served
  // list and on the words a line had before it (loading, an older server):
  // none says less, but what the organization pays for with the grant off
  it("no line says less once the served list is read, but the organization's with the admin's grant off", () => {
    const announced = { images: ["demo-image"], speech: ["demo-voice"] };
    const instances = [
      instance("claude", "claudeAgent", "subscription"), instance("grok", "grokAgent", "subscription"), instance("grok-api", "grokAgent", "api"),
      instance("codex", "codex", "api"), instance("cursor", "cursorAgent", "custom"),
      instance("compat-lab", "openai-compat", "api", { models: { default: "", options: [{ id: "demo-flash", label: "Demo Flash" }], uses: announced } as InstanceInfo["models"] }),
      instance("personal-lab", "openai-compat", "api", { providerAccount: { serverId: "lab", provider: "compat:lab" } }),
    ];
    const local = { expose: true, share: false, connected: true, endpoints: [{ id: "e1", baseUrl: "http://127.0.0.1:4101/v1", label: "Demo gateway" }], published: [{ id: "e1", label: "Demo gateway", models: ["demo-flash"] }], probes: [] };
    const accounts = {
      keys: ["xai", "openai", "elevenlabs", "fish", "anthropic"].map((provider) => ({ provider, last4: "abcd" })),
      servers: [{ instanceId: "lab", name: "Demo images", url: "https://images.example.test/v1", protocol: "openai" as const, models: [] }],
    };
    const savedKeys = ["xai", "openai", "elevenlabs", "fishAudio", "openaiImage", "customImage"] as const;
    const voiceKeys = { elevenlabs: { configured: true, last4: null }, fish: { configured: true, last4: null }, xai: { configured: true, last4: null }, openai: { configured: true, last4: null } };
    const keyRowOf = (driver: string) => (driver === "grokAgent" ? "xai" : driver === "codex" ? "openai" : driver === "claudeAgent" ? "anthropic" : null);
    const shapes = [
      base({ instances, allInstances: instances, savedKeys: [...savedKeys], keyRowOf, local, voiceKeys, compatServers: [{ instanceId: "compat-lab", name: "Demo lab", configured: true }] }),
      base({ instances, allInstances: instances, savedKeys: [...savedKeys], keyRowOf, local, accounts, voiceKeys, compatServers: [{ instanceId: "compat-lab", name: "Demo lab", configured: true }] }),
      base({
        organization: true, manageKeys: false, instances, allInstances: instances, savedKeys: [...savedKeys], keyRowOf, local, accounts, voiceKeys,
        allowedEngines: ["claude", "grok", "grok-api", "codex", "cursor"],
        compatServers: [{ instanceId: "compat-lab", name: "Demo lab", configured: true }],
        mine: [
          mine("claude", "claudeAgent", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" }),
          mine("grok", "grokAgent", { subscription: { supported: true, signedIn: true }, myTurns: "subscription", accounts: [{ slot: "primary", signedIn: true }, { slot: "second", signedIn: true }] }),
          mine("grok-api", "grokAgent", { orgKey: true, myTurns: "org-key" }),
          mine("codex", "codex", { myKey: true, myTurns: "key", keyWhere: "perspicax" }),
          mine("cursor", "cursorAgent", { keyWhere: "server", myTurns: "key" }),
        ],
      }),
    ];
    const kinds = new Set<string>();
    for (const input of shapes) {
      const before = words(providerRows(input));
      for (const row of providerRows(input)) kinds.add(row.id.split(":")[0]!);
      for (const grant of [true, false]) {
        const after = providerRows({ ...input, catalog: served(input, { orgMeansForMembers: grant, computer: announced }) });
        const less = after.filter((row) => (before.get(row.id) ?? []).some((use) => !row.brings.includes(use))).map((row) => [row.id, row.payer]);
        // the grant on (or a solo server): none; off: only what the organization pays for
        expect(less.filter(([, payer]) => grant || payer !== "org")).toEqual([]);
        if (input.organization && !grant) expect(less).toEqual([["key:org:server:elevenlabs", "org"], ["key:org:server:fishAudio", "org"]]);
        // and the models each line counts are the same
        expect(after.map((row) => row.brings.find((item) => typeof item === "object"))).toEqual(providerRows(input).map((row) => row.brings.find((item) => typeof item === "object")));
      }
    }
    // every row kind was read: accounts, keys of each origin, servers, this computer
    expect([...kinds].sort()).toEqual(["account", "engine", "key", "local", "personal-key", "personal-server", "server", "voice"]);
  });

  it("a key sealed on the server for the person says so", () => {
    const instances = [instance("cursor", "cursorAgent", "custom")];
    const rows = providerRows(base({
      organization: true, manageKeys: false, instances, allInstances: instances,
      mine: [mine("cursor", "cursorAgent", { keyWhere: "server", myTurns: "key" })],
    }));
    expect(rows).toMatchObject([{ id: "engine:cursor", payer: "me", keyWhere: "server", state: "connected" }]);
  });

  it("an organization admin does not manage the organization's keys from the desktop (#6411)", () => {
    const instances = [
      instance("claude", "claudeAgent", "subscription"),
      instance("mistral", "mistral", "api", { snapshot: { state: "available", authenticated: true } }),
    ];
    const rows = providerRows(base({
      organization: true, manageKeys: true, savedKeys: ["anthropic", "openaiImage"],
      instances, allInstances: instances,
      mine: [mine("claude", "claudeAgent", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" })],
    }));
    expect(rows.find((row) => row.keyRow === "anthropic")).toMatchObject({ payer: "org", manage: false });
    expect(rows.find((row) => row.keyRow === "openaiImage")).toMatchObject({ payer: "org", manage: false });
    expect(rows.find((row) => row.id === "engine:mistral")).toMatchObject({ payer: "org", manage: false });
    expect(rows.find((row) => row.id === "account:claude")).toMatchObject({ payer: "me", manage: true });
  });

  it("a solo server still manages its own provider keys (#6411)", () => {
    const rows = providerRows(base({ organization: false, manageKeys: true, savedKeys: ["openai"] }));
    expect(rows.find((row) => row.keyRow === "openai")).toMatchObject({ payer: "me", manage: true });
  });

  it("an engine left out of the organization's list is turned off by the admin, for everyone", () => {
    const all = [instance("claude", "claudeAgent", "subscription"), instance("kimi", "kimiAgent", "subscription")];
    const rows = providerRows(base({
      organization: true, manageKeys: true, instances: [all[0]], allInstances: all, allowedEngines: ["claude"],
      mine: [mine("claude", "claudeAgent", { subscription: { supported: true, signedIn: true }, myTurns: "subscription" })],
    }));
    const { active, off } = splitProviderRows(rows);
    expect(active.map((row) => row.id)).toEqual(["account:claude"]);
    expect(off).toMatchObject([{ id: "off:kimi", state: "adminOff" }]);
  });

  it("not connected yet waits under To connect, never counted as ready", () => {
    const instances = [instance("codex", "codex", "subscription", { snapshot: { state: "available", authenticated: false } }), instance("mistral", "mistral", "api", { snapshot: { state: "available", authenticated: false } })];
    const { active, toConnect } = splitProviderRows(providerRows(base({ instances, allInstances: instances })));
    expect(active).toEqual([]);
    expect(toConnect.map((row) => [row.id, row.state])).toEqual([["account:codex", "available"], ["engine:mistral", "keyMissing"]]);
  });

  it("groups by provider (#2080): several accounts in one row, connected when one works, else the state to fix", () => {
    const instances = [instance("claude", "claudeAgent", "subscription"), instance("claude-work", "claudeAgent", "subscription"), instance("mistral", "mistral", "api")];
    const signedIn = (expired: boolean) => mine("x", "claudeAgent", { subscription: { supported: true, signedIn: true, expired } });
    const input = (expired: [boolean, boolean]) => base({
      organization: true, manageKeys: false, instances, allInstances: instances,
      mine: [{ ...signedIn(expired[0]), instanceId: "claude" }, { ...signedIn(expired[1]), instanceId: "claude-work" }, mine("mistral", "mistral", { orgKey: true, myTurns: "org-key" })],
    });
    const rows = providerRows(input([false, true]));
    // the organization's key still applies, out of sight
    expect(rows.some((row) => row.payer === "org")).toBe(true);
    const visible = visibleProviderRows(rows);
    expect(visible.some((row) => row.payer === "org")).toBe(false);
    const groups = providerGroups(visible, instances);
    expect(groups.map((group) => [group.name, group.rows.length, group.state])).toEqual([["Claude", 2, "connected"]]);
    // the account to fix comes first inside the group
    expect(groups[0]!.rows.map((row) => row.id)).toEqual(["account:claude-work", "account:claude"]);
    expect(providerGroups(visibleProviderRows(providerRows(input([true, true]))), instances)[0]!.state).toBe("reconnect");
  });

  it("hides what waits to be connected and what the admin turned off", () => {
    const instances = [instance("codex", "codex", "subscription", { snapshot: { state: "available", authenticated: false } }), instance("claude", "claudeAgent", "subscription")];
    expect(visibleProviderRows(providerRows(base({ instances, allInstances: instances }))).map((row) => row.id)).toEqual(["account:claude"]);
  });

  // #4329 lot 1: the list reads the shared grouping, one provider per row.
  it("groups under the catalog's providers: OpenAI's two sign-ins are one provider, the xAI group under its label, in the catalog's order", () => {
    const instances = [
      instance("mistral", "mistral", "api"),
      instance("lab", "openai-compat", "custom"),
      instance("grok", "grokAgent", "subscription"),
      instance("chatgpt", "codex", "subscription", { displayName: "ChatGPT plan" }),
      instance("codex", "codex", "subscription", { displayName: "Codex", snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } }),
      instance("claude", "claudeAgent", "subscription", { displayName: "Claude Code" }),
    ];
    const rows = providerRows(base({
      instances, allInstances: instances, savedKeys: ["mistral"],
      keyRowOf: (driver) => (driver === "mistral" ? "mistral" : null),
      compatServers: [{ instanceId: "lab", name: "Home server", configured: false }],
      local: { expose: true, share: false, connected: true, endpoints: [{ id: "e1", baseUrl: "http://127.0.0.1:4101/v1", label: "" }], published: [{ id: "e1", label: "", models: ["a"] }], probes: [] },
    }));
    const groups = providerGroups(visibleProviderRows(rows), instances);
    expect(groups.map((group) => [group.id, group.name, group.kind, group.rows.length])).toEqual([
      ["anthropic", "Claude", "account", 1],
      ["openai", "OpenAI", "account", 2],
      ["xai", XAI_GROUP_LABEL, "account", 1],
      ["mistral", "Mistral", "key", 1],
      ["server:lab", "Home server", "server", 1],
      ["computer", "This computer", "computer", 1],
    ]);
    // no nested group: every account is one line of its provider
    const openai = groups.find((group) => group.id === "openai")!;
    expect(openai.rows.map((row) => row.id).sort()).toEqual(["account:chatgpt", "account:codex"]);
    // a line never names a tool: the email, a plan's own name, else the provider
    const label = (id: string) => connectionLabel(rows.find((row) => row.id === id)!, openai, instances);
    expect(label("account:codex")).toBe("ada@example.com");
    expect(label("account:chatgpt")).toBe("ChatGPT plan");
    const claude = groups[0]!;
    expect(connectionLabel(claude.rows[0]!, claude, instances)).toBe("Claude");
    expect(providerGroupKey(rows.find((row) => row.id === "account:grok")!, instances)).toBe("xai");
  });

  it("a provider's page also lists what waits to be connected, never what the organization pays or turned off", () => {
    const instances = [instance("codex", "codex", "subscription", { snapshot: { state: "available", authenticated: false } }), instance("claude", "claudeAgent", "subscription")];
    const rows = providerRows(base({ instances, allInstances: instances }));
    expect(pageProviderRows(rows).map((row) => row.id).sort()).toEqual(["account:claude", "account:codex"]);
    expect(pageProviderRows([{ ...rows[0]!, state: "adminOff" }, { ...rows[1]!, payer: "org" }])).toEqual([]);
  });

  it("one button per line, in the design's words; none when nothing can be done here", () => {
    expect(connectionAction({ kind: "account", state: "connected", manage: true }, true)).toBe("signOut");
    expect(connectionAction({ kind: "account", state: "connected", manage: true }, false)).toBeNull();
    expect(connectionAction({ kind: "account", state: "available", manage: true }, false)).toBe("signIn");
    expect(connectionAction({ kind: "account", state: "reconnect", manage: true }, true)).toBe("signInAgain");
    expect(connectionAction({ kind: "key", state: "keyMissing", manage: true }, false)).toBe("addKey");
    expect(connectionAction({ kind: "key", state: "connected", manage: true }, false)).toBe("remove");
    expect(connectionAction({ kind: "key", state: "connected", manage: false }, false)).toBeNull();
    expect(connectionAction({ kind: "server", state: "connected", manage: true }, false)).toBe("remove");
    expect(connectionAction({ kind: "local", state: "connected", manage: true }, false)).toBe("turnOff");
    // #8614: a local engine that is missing or not responding is fixed on
    // Cet ordinateur (add a server), never by a list button flipping the
    // expose switch over nothing; only the off-but-listed engine keeps Turn on.
    expect(connectionAction({ kind: "local", state: "offline", manage: true }, false)).toBeNull();
    expect(connectionAction({ kind: "local", state: "missing", manage: true }, false)).toBeNull();
    expect(connectionAction({ kind: "local", state: "available", manage: true }, false)).toBe("turnOn");
    expect(connectionAction({ kind: "key", state: "adminOff", manage: true }, false)).toBeNull();
  });
});

