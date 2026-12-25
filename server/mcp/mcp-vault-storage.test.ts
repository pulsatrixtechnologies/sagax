import { execFileSync } from "node:child_process";
import { createDecipheriv, hkdfSync } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMigrateCapabilitiesConfigStores } from "../index-leaves/migrateCapabilitiesConfigStores.ts";
import { setInstallationCapabilityBridge } from "../capabilities/installation-capability-bridge.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPersistMcpServers } from "../index-leaves/persistMcpServers.ts";
import { createEngineMcpServers } from "../index-leaves/engineMcpServers.ts";
import { parsePersonalMcpInput, PersonConnections } from "../people/person-connections.ts";
import { CredentialVault, INSTALLATION_VAULT_PRINCIPAL, LOCAL_VAULT_PRINCIPAL } from "../vault/credential-vault.ts";
import { isMcpSecretField } from "./mcp-key-storage.ts";
import { readMcpKey, readSharedMcpKey } from "./mcp-vault-keys.ts";

const id = "a".repeat(24);
const pointer = "vault:" + id;
const POINTER = /^vault:[0-9a-f]{24}$/;
const key = { kind: "key" as const, key: Buffer.alloc(32, 7) };
const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  setInstallationCapabilityBridge(null);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The real vault, save, start migration and turn mount of an installation; only the config file is a list in memory. */
function installation(kind: "sagax" | "perspicax", servers: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-mcp-keys-"));
  dirs.push(dir);
  const vault = new CredentialVault(dir, () => key);
  const organization = kind === "perspicax";
  const saves: string[] = [];
  const host: Record<string, any> = {
    IDENTITY: { kind }, cfg: { mcpServers: servers }, credentialVault: vault, LOCAL_VAULT_PRINCIPAL,
    mcpKeyVaultPrincipal: () => organization ? INSTALLATION_VAULT_PRINCIPAL : LOCAL_VAULT_PRINCIPAL,
    vaultKeyRead: (item: string, person?: string | null) => readSharedMcpKey(vault, { organization, installation: INSTALLATION_VAULT_PRINCIPAL, local: LOCAL_VAULT_PRINCIPAL, person }, item),
    vaultPrincipalForThread: (thread: string) => organization ? thread.slice(1) : LOCAL_VAULT_PRINCIPAL,
    saveConfig: (patch: unknown) => { saves.push(JSON.stringify(patch)); },
    installationCapabilityStore: { hasMigrated: () => false },
    migrateGithubCredentials: () => undefined, migrateCapabilitiesStores: () => ({ imported: [] }),
    recordAdminConfigChange: () => undefined,
    managedPolicy: { filterMcp: Object }, mcpOAuth: { withAuthHeaders: Object },
    mcpServersHost: { health: { usable: (_bot: string, mounted: unknown) => mounted } },
  };
  host.persistMcpServers = createPersistMcpServers(() => host);
  const mount = createEngineMcpServers(() => host);
  return {
    dir, vault, host, saves,
    migrate: createMigrateCapabilitiesConfigStores(() => host),
    save: (next: Record<string, unknown>) => host.persistMcpServers(next),
    /** What a turn of `person` mounts. */
    turn: (person: string) => mount({ id: "bot" }, "#" + person),
    names: (principal: string) => vault.list(principal).map((item) => item.name),
  };
}
const docs = () => ({ type: "http", url: "https://example.org/mcp", headers: { Authorization: "Bearer demo-one", "X-Mode": "fast" } });
const notes = () => ({ command: "node", args: [], env: { NOTES_API_KEY: "demo-two", MODE: "test" } });

describe("an existing configuration with keys in clear (#8623)", () => {
  it("moves only the secrets on a personal installation, once, and the servers keep working", () => {
    const app = installation("sagax", { docs: docs(), notes: notes() });
    app.migrate();
    expect(app.host.cfg.mcpServers.docs.headers).toEqual({ Authorization: expect.stringMatching(POINTER), "X-Mode": "fast" });
    expect(app.host.cfg.mcpServers.notes.env).toEqual({ NOTES_API_KEY: expect.stringMatching(POINTER), MODE: "test" });
    expect(app.saves.join()).not.toMatch(/demo-one|demo-two/);
    expect(app.names(LOCAL_VAULT_PRINCIPAL)).toEqual(["MCP · docs · Authorization", "MCP · notes · NOTES_API_KEY"]);
    expect(app.turn("anyone").docs.headers).toEqual({ Authorization: "Bearer demo-one", "X-Mode": "fast" });
    expect(app.turn("anyone").notes.env).toEqual({ NOTES_API_KEY: "demo-two", MODE: "test" });
    app.migrate();
    expect(app.saves).toHaveLength(1);
    expect(app.vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(2);
  });

  it("keeps a shared server working for an admin and a member on an organization server, after the start and after an admin's save", () => {
    const app = installation("perspicax", { docs: docs() });
    expect(app.turn("member").docs.headers.Authorization).toBe("Bearer demo-one");
    app.migrate();
    app.migrate();
    expect(app.saves).toHaveLength(1);
    expect(app.host.cfg.mcpServers.docs.headers).toEqual({ Authorization: expect.stringMatching(POINTER), "X-Mode": "fast" });
    for (const person of ["admin", "member"]) expect(app.turn(person).docs.headers).toEqual({ Authorization: "Bearer demo-one", "X-Mode": "fast" });
    // an admin adds another shared server: nothing lands in the admin's own vault
    app.save({ ...app.host.cfg.mcpServers, wiki: { type: "http", url: "https://example.net/mcp", headers: { "x-api-key": "demo-three" } } });
    for (const person of ["admin", "member"]) {
      expect(app.turn(person).docs.headers.Authorization).toBe("Bearer demo-one");
      expect(app.turn(person).wiki.headers).toEqual({ "x-api-key": "demo-three" });
      expect(app.vault.list(person)).toEqual([]);
    }
    expect(app.names(INSTALLATION_VAULT_PRINCIPAL)).toEqual(["MCP · docs · Authorization", "MCP · wiki · x-api-key"]);
    expect(app.vault.list(LOCAL_VAULT_PRINCIPAL)).toEqual([]);
    expect(app.saves.join()).not.toMatch(/demo-one|demo-three/);
  });

  it("an admin's save before any migration seals the saved server only, and every person keeps both", () => {
    const app = installation("perspicax", { docs: docs() });
    app.save({ ...app.host.cfg.mcpServers, wiki: { type: "http", url: "https://example.net/mcp", headers: { "x-api-key": "demo-three" } } });
    expect(app.host.cfg.mcpServers.docs).toEqual(docs());
    expect(app.names(INSTALLATION_VAULT_PRINCIPAL)).toEqual(["MCP · wiki · x-api-key"]);
    for (const person of ["admin", "member"]) {
      expect(app.turn(person).docs.headers.Authorization).toBe("Bearer demo-one");
      expect(app.turn(person).wiki.headers["x-api-key"]).toBe("demo-three");
    }
  });

  it("leaves the configuration as it was when the vault refuses, with no item left behind", () => {
    const app = installation("perspicax", { docs: docs(), notes: notes() });
    const before = structuredClone(app.host.cfg.mcpServers);
    const create = app.vault.create.bind(app.vault);
    let calls = 0;
    vi.spyOn(app.vault, "create").mockImplementation((...args) => {
      if (++calls === 2) throw new Error("full");
      return create(...args);
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    app.migrate();
    expect(app.host.cfg.mcpServers).toEqual(before);
    expect(app.saves).toEqual([]);
    expect(app.vault.list(INSTALLATION_VAULT_PRINCIPAL)).toEqual([]);
    expect(app.turn("member").docs.headers.Authorization).toBe("Bearer demo-one");
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/demo-one|demo-two/);
    // the save itself failing is the same: the keys stay in the list, the new items go
    vi.mocked(app.vault.create).mockImplementation(create);
    app.host.saveConfig = () => { throw new Error("disk"); };
    app.migrate();
    expect(app.host.cfg.mcpServers).toEqual(before);
    expect(app.vault.list(INSTALLATION_VAULT_PRINCIPAL)).toEqual([]);
  });
});

describe("the vault items a server save created (#8623)", () => {
  it("go when the key is replaced or the server deleted, never one a person made or another server uses", () => {
    const app = installation("sagax", {});
    const own = "vault:" + app.vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "apiKey", name: "Mine", apiKey: "demo-own" }).id;
    app.save({ docs: docs(), mine: { type: "http", url: "https://example.com/mcp", headers: { Authorization: own } } });
    const first = app.host.cfg.mcpServers.docs.headers.Authorization;
    expect(app.names(LOCAL_VAULT_PRINCIPAL)).toEqual(["MCP · docs · Authorization", "Mine"]);
    // replaced: the old item goes, the new one answers
    app.save({ ...app.host.cfg.mcpServers, docs: { ...docs(), headers: { Authorization: "Bearer demo-next" } } });
    expect(app.host.cfg.mcpServers.docs.headers.Authorization).not.toBe(first);
    expect(app.vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(2);
    expect(app.turn("me").docs.headers.Authorization).toBe("Bearer demo-next");
    // a second server uses the same pointer: deleting the first keeps the item
    const shared = app.host.cfg.mcpServers.docs.headers.Authorization;
    app.save({ ...app.host.cfg.mcpServers, copy: { type: "http", url: "https://example.net/mcp", headers: { Authorization: shared } } });
    const { docs: _docs, ...withoutDocs } = app.host.cfg.mcpServers;
    app.save(withoutDocs);
    expect(app.turn("me").copy.headers.Authorization).toBe("Bearer demo-next");
    // the last user gone: the item goes; the person's own item stays even when its server is deleted
    app.save({});
    expect(app.names(LOCAL_VAULT_PRINCIPAL)).toEqual(["Mine"]);
    expect(app.vault.reveal(LOCAL_VAULT_PRINCIPAL, own.slice(6), "apiKey")).toBe("demo-own");
  });

  it("a turned-off or renamed server keeps its key", () => {
    const app = installation("perspicax", {});
    app.save({ docs: docs() });
    const saved = app.host.cfg.mcpServers.docs;
    app.save({ docs: { ...saved, enabled: false } });
    app.save({ manual: { ...saved, enabled: true } });
    expect(app.vault.list(INSTALLATION_VAULT_PRINCIPAL)).toHaveLength(1);
    expect(app.turn("member").manual.headers.Authorization).toBe("Bearer demo-one");
  });
});

describe("a member's own server on an organization server (#8623)", () => {
  const token = () => parsePersonalMcpInput({ name: "docs", url: "https://example.org", auth: "token", token: "demo-token" }, 1).server;

  it("moves the key to that member's vault, where they alone read it", () => {
    const app = installation("perspicax", {});
    new PersonConnections(app.dir, () => key).add("ada", "docs", token());
    const people = new PersonConnections(app.dir, () => key, app.vault);
    const stored = people.servers("ada").docs as { token: string };
    expect(stored.token).toMatch(POINTER);
    expect(new PersonConnections(app.dir, () => key, app.vault).servers("ada").docs).toEqual(stored);
    expect(app.names("ada")).toEqual(["MCP · docs · token"]);
    expect(app.vault.list(INSTALLATION_VAULT_PRINCIPAL)).toEqual([]);
    expect(people.runtimeServer("ada", "docs")).toMatchObject({ token: "demo-token" });
    // the same pointer written by someone else resolves to nothing, in their own server or a shared one
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(people.runtimeServer("bob", "docs", structuredClone(stored) as never)).not.toHaveProperty("token", "demo-token");
    app.save({ wiki: { type: "http", url: "https://example.net/mcp", headers: { Authorization: stored.token } } });
    expect(app.turn("bob").wiki.headers).toEqual({});
    expect(app.turn("ada").wiki.headers).toEqual({ Authorization: "demo-token" });
    // deleting the shared server never touches the member's item
    app.save({});
    expect(app.names("ada")).toEqual(["MCP · docs · token"]);
  });

  it("keeps the key through an edit and removes it with the server", () => {
    const app = installation("perspicax", {});
    const people = new PersonConnections(app.dir, () => key, app.vault);
    people.add("ada", "docs", token());
    const stored = people.servers("ada").docs;
    people.remove("ada", "docs", { keepKeys: true });
    people.add("ada", "docs", stored);
    people.forgetUnusedKeys("ada", stored);
    expect(people.runtimeServer("ada", "docs")).toMatchObject({ token: "demo-token" });
    people.remove("ada", "docs", { keepKeys: true });
    people.add("ada", "docs", parsePersonalMcpInput({ name: "docs", url: "https://example.org", auth: "token", token: "demo-next" }, 1).server);
    people.forgetUnusedKeys("ada", stored);
    expect(app.vault.list("ada")).toHaveLength(1);
    expect(people.runtimeServer("ada", "docs")).toMatchObject({ token: "demo-next" });
    people.remove("ada", "docs");
    expect(app.vault.list("ada")).toEqual([]);
  });

  it("stays readable, keys in place, when the vault refuses", () => {
    const app = installation("perspicax", {});
    new PersonConnections(app.dir, () => key).add("ada", "docs", token());
    vi.spyOn(app.vault, "create").mockImplementation(() => { throw new Error("full"); });
    const people = new PersonConnections(app.dir, () => key, app.vault);
    expect(people.servers("ada").docs).toMatchObject({ token: "demo-token" });
    expect(people.runtimeServer("ada", "docs")).toMatchObject({ token: "demo-token" });
  });
});

it("sends to the vault what the product treats as a credential, by name or by shape", () => {
  expect(isMcpSecretField("headers", "Authorization", "Bearer demo")).toBe(true);
  expect(isMcpSecretField("headers", "x-api-key", "demo")).toBe(true);
  expect(isMcpSecretField("env", "NOTES_TOKEN", "demo")).toBe(true);
  expect(isMcpSecretField("token", "token", "demo")).toBe(true);
  expect(isMcpSecretField("oauth", "clientSecret", "demo")).toBe(true);
  expect(isMcpSecretField("env", "MODE", "test")).toBe(false);
  expect(isMcpSecretField("env", "PWD", "/srv/app")).toBe(false);
  expect(isMcpSecretField("headers", "X-Region", "eu")).toBe(false);
  expect(isMcpSecretField("env", "EXTRA", "-----BEGIN PRIVATE KEY-----")).toBe(true);
});

it("seals saved values before writing config, preserving kept pointers", () => {
  const create = vi.fn(() => ({ id }));
  const saveConfig = vi.fn();
  const host = { cfg: {}, credentialVault: { create }, saveConfig, LOCAL_VAULT_PRINCIPAL: "local", mcpKeyVaultPrincipal: () => "store" };
  const persist = createPersistMcpServers(() => host);
  persist({ old: { command: "node", env: { KEY: "demo" } }, docs: { url: "https://example.org", headers: { Authorization: "Bearer demo" } } });
  expect(create).toHaveBeenCalledWith("store", expect.objectContaining({ apiKey: "Bearer demo" }), { preserveKeyWhitespace: true, mcpKey: "shared" });
  expect(host.cfg).toMatchObject({ mcpServers: { old: { env: { KEY: pointer } }, docs: { headers: { Authorization: pointer } } } });
  expect(JSON.stringify(saveConfig.mock.calls)).not.toContain("demo");
  persist(saveConfig.mock.calls[0][0].mcpServers);
  expect(create).toHaveBeenCalledTimes(2);
  create.mockImplementation(() => { throw new Error("demo"); });
  expect(() => persist({ notes: { env: { KEY: "demo" } } })).toThrow(/vault/i);
  expect(saveConfig).toHaveBeenCalledTimes(2);
});

it("mounts for the turn speaker and reports distinct safe failure reasons", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const vault = { reveal(person: string) {
    if (person === "ada") return "demo";
    if (person === "empty") return "";
    throw Object.assign(new Error("private detail"), { code: person === "bob" ? "unknown_item" : "unavailable" });
  } };
  const headers = { Authorization: pointer };
  const mount = createEngineMcpServers(() => ({
    IDENTITY: { kind: "perspicax" }, cfg: { mcpServers: { docs: { type: "http", url: "https://example.org", headers } } },
    vaultPrincipalForThread: (thread: string) => thread.slice(1),
    vaultKeyRead: (item: string, person: string) => readMcpKey(vault, person, item),
    managedPolicy: { filterMcp: Object }, mcpOAuth: { withAuthHeaders: Object },
    mcpServersHost: { health: { usable: (_bot: string, servers: unknown) => servers } },
  }));
  expect(mount({ id: "bot" }, "#ada").docs.headers.Authorization).toBe("demo");
  for (const person of ["bob", "bob", "empty", "locked"]) expect(mount({ id: "bot" }, "#" + person).docs.headers).toEqual({});
  expect(headers.Authorization).toBe(pointer);
  expect(warn).toHaveBeenCalledTimes(3);
  const messages = JSON.stringify(warn.mock.calls);
  expect(messages).toMatch(/not found for this person/);
  expect(messages).toMatch(/empty/);
  expect(messages).toMatch(/cannot be read/);
  expect(messages).not.toMatch(/private detail|demo|deleted/);
});

it("migrates the installation once and preserves command literals and OAuth metadata", () => {
  const vault = { create: vi.fn(() => ({ id })) };
  let document = { mcpServers: {
    docs: { url: "https://example.org", oauth: { clientId: "docs", clientSecret: "demo" } },
    notes: { command: "node", env: { ELECTRON_RUN_AS_NODE: "1", KEY: "demo" } },
  } };
  const write = vi.fn((next: typeof document) => { document = next; });
  const host: Record<string, unknown> = {
    cfg: {}, credentialVault: vault, LOCAL_VAULT_PRINCIPAL: "local",
    installationCapabilityStore: { hasMigrated: () => true, read: () => structuredClone(document), write },
    migrateGithubCredentials: vi.fn(), migrateCapabilitiesStores: () => ({ imported: [] }),
    recordAdminConfigChange: vi.fn(), persistMcpServers: createPersistMcpServers(() => host),
  };
  const migrate = createMigrateCapabilitiesConfigStores(() => host);
  migrate();
  migrate();
  expect(write).toHaveBeenCalledTimes(1);
  expect(document.mcpServers.docs.oauth).toEqual({ clientId: "docs", clientSecret: pointer });
  expect(document.mcpServers.notes.env).toEqual({ KEY: pointer, ELECTRON_RUN_AS_NODE: "1" });
  expect(vault.create).toHaveBeenCalledTimes(2);
});

it("asks a turn's sign-in state with the resolved headers, never the pointer", async () => {
  const { createTurnConnectorsFor } = await import("../index-leaves/turnConnectorsFor.ts");
  const status = vi.fn(() => ({ auth: "none" }));
  const stored = { type: "http", url: "https://example.org/mcp", headers: { Authorization: pointer } };
  const rows = createTurnConnectorsFor(() => ({
    IDENTITY: { kind: "sagax" }, remoteMcpServers: () => ({ docs: stored }), engineMcpServers: () => ({ docs: {} }),
    mcpOAuth: { status }, vaultKeyRead: (item: string, person: string) => item === id && person === "ada" ? "demo" : null,
    connectorPlanForTurn: () => ({ claudeAi: false, grokCloudOnTurn: false }), pluginDirsFor: () => ({ pluginDirs: ["one"] }),
    scopedPluginFolders: () => [], turnConnectorsRecord: Object,
  }))({ id: "bot" }, { instanceId: "i", driverKind: "claudeAgent" }, {}, {}, "Ada", false);
  expect(status).toHaveBeenCalledWith("docs", expect.objectContaining({ headers: { Authorization: "demo" } }), undefined);
  expect(rows.serverServers).toEqual([{ name: "docs", auth: "none" }]);
  expect(stored.headers.Authorization).toBe(pointer);
});

describe("the vault file stays readable by the version before this change (#8623)", () => {
  // Frozen on purpose: the item and document fields of server/vault/credential-vault.ts
  // as released before #8623 (main at 543291f832). That version parses the whole
  // vault against a strict schema, so ONE field it does not know makes it refuse
  // the entire vault (every login, card and code of the person, not only the new
  // item) for anyone who goes back a version or runs two devices on different
  // versions. A new fact about an item therefore goes beside the vault file
  // (mcp-key-index.enc), never in it. Do not add a name here to make this pass.
  const RELEASED_ITEM_FIELDS = ["id", "kind", "name", "username", "domains", "password", "totpSeed", "mailFrom", "apiKey", "notes", "card", "address", "contact", "source", "onePassword", "injection", "commandVariable", "grants", "createdAt", "updatedAt", "lastUsedAt", "lastUsedBy", "fromCard"];
  const RELEASED_DOCUMENT_FIELDS = ["version", "items", "purchases", "wallets", "payments"];
  const openVaultFile = (file: string, principal: string) => {
    const envelope = JSON.parse(readFileSync(file, "utf8")) as { iv: string; tag: string; data: string };
    const derived = Buffer.from(hkdfSync("sha256", key.key, Buffer.alloc(0), Buffer.from("sagax credential-vault key v1"), 32));
    const decipher = createDecipheriv("aes-256-gcm", derived, Buffer.from(envelope.iv, "base64"));
    decipher.setAAD(Buffer.from(`sagax credential-vault v1\0${principal}`));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8")) as { items: Record<string, Record<string, unknown>> };
  };
  const written = () => {
    const app = installation("sagax", { docs: docs(), notes: notes() });
    app.vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "login", name: "Mine", username: "me", password: "demo-own", domains: ["example.org"] });
    app.migrate();
    expect(app.vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(3);
    return app;
  };

  it("writes no field the released schema does not know, and keeps the mark beside the file", () => {
    const app = written();
    const document = openVaultFile(join(app.dir, "credential-vault.enc"), LOCAL_VAULT_PRINCIPAL);
    expect(Object.keys(document).filter((field) => !RELEASED_DOCUMENT_FIELDS.includes(field))).toEqual([]);
    expect(Object.keys(document.items)).toHaveLength(3);
    for (const item of Object.values(document.items)) {
      expect(Object.keys(item).filter((field) => !RELEASED_ITEM_FIELDS.includes(field))).toEqual([]);
    }
    expect(existsSync(join(app.dir, "mcp-key-index.enc"))).toBe(true);
    expect(readFileSync(join(app.dir, "mcp-key-index.enc"), "utf8")).not.toMatch(/demo-one|demo-two/);
  });

  // The same proof with the real code of main, where the checkout has it (a
  // shallow clone does not: the frozen lists above still hold there).
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const mainSource = (() => {
    try {
      return execFileSync("git", ["show", "origin/main:server/vault/credential-vault.ts"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024 });
    } catch {
      return null;
    }
  })();
  it.runIf(mainSource)("main's own vault class lists and creates in a vault this code wrote, and this code still removes its items after", async () => {
    const app = written();
    // beside the real module so its relative imports resolve; removed below
    const copy = join(root, "server", "vault", `.credential-vault-main-${process.pid}.tmp.ts`);
    writeFileSync(copy, mainSource!);
    try {
      const main = await import(pathToFileURL(copy).href) as { CredentialVault: typeof CredentialVault };
      const older = new main.CredentialVault(app.dir, () => key);
      expect(older.list(LOCAL_VAULT_PRINCIPAL).map((item) => item.name).sort()).toEqual(["MCP · docs · Authorization", "MCP · notes · NOTES_API_KEY", "Mine"]);
      expect(older.create(LOCAL_VAULT_PRINCIPAL, { kind: "apiKey", name: "Older", apiKey: "demo-older" }).name).toBe("Older");
      expect(older.reveal(LOCAL_VAULT_PRINCIPAL, older.list(LOCAL_VAULT_PRINCIPAL).find((item) => item.name === "Mine")!.id, "password")).toBe("demo-own");
    } finally {
      rmSync(copy, { force: true });
    }
    // back on this version (a new process): the keys answer and a deleted server still takes its items away
    const again = new CredentialVault(app.dir, () => key);
    app.host.credentialVault = again;
    app.host.vaultKeyRead = (item: string) => readMcpKey(again, LOCAL_VAULT_PRINCIPAL, item);
    expect(app.turn("me").docs.headers.Authorization).toBe("Bearer demo-one");
    app.save({});
    expect(again.list(LOCAL_VAULT_PRINCIPAL).map((item) => item.name).sort()).toEqual(["Mine", "Older"]);
  });
});

describe("a save while the installation's store cannot be read (#8623)", () => {
  const unreadable = () => {
    const app = installation("sagax", {});
    app.host.installationCapabilityStore = { hasMigrated: () => true, read: () => { throw new Error("vault key not available"); } };
    return app;
  };

  it("falls through to config.json for a server with no secret, an on/off included, as before", () => {
    const app = unreadable();
    const plain = { command: "node", args: ["server.js"], env: { MODE: "test" }, enabled: true };
    app.save({ plain });
    app.save({ plain: { ...plain, enabled: false } });
    expect(app.saves).toHaveLength(2);
    expect(app.host.cfg.mcpServers).toEqual({ plain: { ...plain, enabled: false } });
  });

  it("refuses a server with a secret in clear words, and nothing is lost or left behind", () => {
    const app = unreadable();
    expect(() => app.save({ docs: docs() })).toThrow(/installation's store cannot be read or written/);
    expect(app.saves).toEqual([]);
    expect(app.host.cfg.mcpServers).toEqual({});
    expect(app.vault.list(LOCAL_VAULT_PRINCIPAL)).toEqual([]);
  });
});

describe("a list of marks that cannot be opened (#8623)", () => {
  const broken = (app: ReturnType<typeof installation>) => {
    app.migrate();
    const before = app.vault.list(LOCAL_VAULT_PRINCIPAL).map((item) => item.id);
    expect(before).toHaveLength(2);
    writeFileSync(join(app.dir, "mcp-key-index.enc"), "{not an index\n");
    return before;
  };

  it("does not stop a save that seals a key: the list starts again, and no earlier key is lost or written in clear", () => {
    const app = installation("sagax", { docs: docs(), notes: notes() });
    const before = broken(app);
    // a second vault object: nothing of the list is still in memory, as after a restart
    const vault = new CredentialVault(app.dir, () => key);
    app.host.credentialVault = vault;
    app.save({ ...app.host.cfg.mcpServers, extra: { command: "node", args: [], env: { EXTRA_API_KEY: "demo-three" } } });
    const saved = app.host.cfg.mcpServers.extra.env.EXTRA_API_KEY as string;
    expect(saved).toMatch(POINTER);
    expect(app.saves.join()).not.toMatch(/demo-one|demo-two|demo-three/);
    expect(readFileSync(join(app.dir, "mcp-key-index.enc"), "utf8")).not.toMatch(/demo-one|demo-two|demo-three/);
    // every earlier key is still there and still read by a turn
    expect(vault.list(LOCAL_VAULT_PRINCIPAL).map((item) => item.id)).toEqual(expect.arrayContaining(before));
    expect(app.turn("anyone").docs.headers.Authorization).toBe("Bearer demo-one");
    expect(app.turn("anyone").notes.env.NOTES_API_KEY).toBe("demo-two");
    expect(vault.reveal(LOCAL_VAULT_PRINCIPAL, saved.slice("vault:".length), "apiKey")).toBe("demo-three");
    // the new list opens again and holds the new item, which goes with its server
    expect(new CredentialVault(app.dir, () => key).mcpKeyIds(LOCAL_VAULT_PRINCIPAL, "shared")).toEqual([saved.slice("vault:".length)]);
    const { extra: _extra, ...rest } = app.host.cfg.mcpServers;
    app.save(rest);
    const left = vault.list(LOCAL_VAULT_PRINCIPAL).map((item) => item.id);
    expect(left).toHaveLength(2);
    expect(left).toEqual(expect.arrayContaining(before));
  });

  it("is left as it is, and the save refused without a value in the error, when the vault itself does not open", () => {
    const app = installation("sagax", { docs: docs(), notes: notes() });
    broken(app);
    app.host.credentialVault = new CredentialVault(app.dir, () => ({ kind: "key" as const, key: Buffer.alloc(32, 9) }));
    let message = "";
    try {
      app.save({ ...app.host.cfg.mcpServers, extra: { command: "node", args: [], env: { EXTRA_API_KEY: "demo-three" } } });
    } catch (error) {
      message = String((error as Error).message) + String((error as Error).stack);
    }
    expect(message).not.toBe("");
    expect(message).not.toMatch(/demo-one|demo-two|demo-three/);
    expect(readFileSync(join(app.dir, "mcp-key-index.enc"), "utf8")).toBe("{not an index\n");
    expect(app.host.cfg.mcpServers.extra).toBeUndefined();
  });
});

describe("an item whose removal failed (#8623)", () => {
  it("goes at the next start, with no second item, and never one in use or one a person made", () => {
    const app = installation("sagax", { notes: notes() });
    app.migrate();
    const own = app.vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "apiKey", name: "Mine", apiKey: "demo-own" }).id;
    // the save is refused, then the removal of the item made for it is refused too
    app.host.saveConfig = () => { throw new Error("disk"); };
    vi.spyOn(app.vault, "removeMcpKey").mockImplementationOnce(() => { throw new Error("vault"); });
    expect(() => app.save({ ...app.host.cfg.mcpServers, docs: docs() })).toThrow("disk");
    expect(app.names(LOCAL_VAULT_PRINCIPAL)).toEqual(["MCP · docs · Authorization", "MCP · notes · NOTES_API_KEY", "Mine"]);
    // next start: the left-over goes; the key in use and the person's item stay
    app.host.saveConfig = (patch: unknown) => { app.saves.push(JSON.stringify(patch)); };
    app.migrate();
    expect(app.names(LOCAL_VAULT_PRINCIPAL)).toEqual(["MCP · notes · NOTES_API_KEY", "Mine"]);
    expect(app.turn("me").notes.env.NOTES_API_KEY).toBe("demo-two");
    expect(app.vault.reveal(LOCAL_VAULT_PRINCIPAL, own, "apiKey")).toBe("demo-own");
  });

  it("is not looked for against a list that could not be read", () => {
    const app = installation("perspicax", { docs: docs() });
    app.migrate();
    expect(app.vault.list(INSTALLATION_VAULT_PRINCIPAL)).toHaveLength(1);
    // the next start cannot read the installation's store: config.json's (empty) list is not the shared list
    app.host.installationCapabilityStore = { hasMigrated: () => true, read: () => { throw new Error("vault key not available"); } };
    const kept = app.host.cfg.mcpServers;
    app.host.cfg.mcpServers = {};
    app.migrate();
    expect(app.vault.list(INSTALLATION_VAULT_PRINCIPAL)).toHaveLength(1);
    app.host.cfg.mcpServers = kept;
    expect(app.turn("member").docs.headers.Authorization).toBe("Bearer demo-one");
  });

  it("goes at the first read of a person's own servers", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-mcp-keys-"));
    dirs.push(dir);
    const vault = new CredentialVault(dir, () => key);
    const own = parsePersonalMcpInput({ name: "docs", url: "https://example.org", auth: "token", token: "demo-token" }, 1).server;
    const people = new PersonConnections(dir, () => key, vault);
    people.add("member", "docs", own);
    vi.spyOn(vault, "removeMcpKey").mockImplementationOnce(() => { throw new Error("vault"); });
    people.remove("member", "docs");
    expect(vault.list("member")).toHaveLength(1);
    new PersonConnections(dir, () => key, vault).servers("member");
    expect(vault.list("member")).toEqual([]);
  });
});

it("says in the log that a start migration the vault refused is waiting, without the key", () => {
  const app = installation("sagax", { docs: docs() });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(app.vault, "create").mockImplementation(() => { throw new Error("Bearer demo-one"); });
  app.migrate();
  expect(app.host.cfg.mcpServers).toEqual({ docs: docs() });
  const lines = warn.mock.calls.map((call) => call.join(" "));
  expect(lines.filter((line) => /could not be moved to the credential vault/.test(line))).toHaveLength(1);
  expect(lines.join("\n")).not.toContain("demo-one");
});

it("refreshes due sign-ins with the resolved configuration", () => {
  const source = readFileSync(fileURLToPath(new URL("../index.ts", import.meta.url)), "utf8");
  const body = source.slice(source.indexOf("async function refreshMcpOAuth("), source.indexOf("async function refreshMcpOAuth(") + 700);
  expect(body).toMatch(/mcpOAuth\.refreshDue\(managedPolicy\.filterMcp\(customMcpServers\(cfg, bot\.mcpServers, bot\.id, keys\)\)/);
  expect(body).toMatch(/vaultKeyRead\(id, /);
});

it("asks the vault's own grant rule, for the person of the turn, about a pointer a bot supplies", () => {
  const source = readFileSync(fileURLToPath(new URL("../internal-routes/host.ts", import.meta.url)), "utf8");
  const body = source.slice(source.indexOf("mcpKeyGranted: (itemId, botId, threadId) => {"), source.indexOf("mcpKeyGranted: (itemId, botId, threadId) => {") + 320);
  expect(body).toContain("const principal = vaultPrincipalForThread(threadId);");
  expect(body).toContain("credentialVault.secretGranted(principal!, itemId, botId, threadId)");
  expect(body).not.toContain("credentialVault.granted(");
  expect(body).toContain("catch { return false; }");
});
