import { createMigrateCapabilitiesConfigStores } from "../index-leaves/migrateCapabilitiesConfigStores.ts";
import { setInstallationCapabilityBridge } from "../capabilities/installation-capability-bridge.ts";
import { afterEach, expect, it, vi } from "vitest";
import { createPersistMcpServers } from "../index-leaves/persistMcpServers.ts";
import { createEngineMcpServers } from "../index-leaves/engineMcpServers.ts";
import { readMcpKey } from "./mcp-vault-keys.ts";

const id = "a".repeat(24);
const pointer = "vault:" + id;
afterEach(() => { vi.restoreAllMocks(); });

it("seals saved and legacy values before writing config, preserving kept pointers", () => {
  const create = vi.fn(() => ({ id }));
  const saveConfig = vi.fn();
  const host = { cfg: {}, credentialVault: { create }, saveConfig, LOCAL_VAULT_PRINCIPAL: "local" };
  const persist = createPersistMcpServers(() => host);
  persist({ old: { command: "node", env: { KEY: "demo" } }, docs: { url: "https://example.org", headers: { Authorization: "Bearer demo" } } }, "ada");
  expect(create).toHaveBeenCalledWith("ada", expect.objectContaining({ apiKey: "Bearer demo" }), { preserveKeyWhitespace: true });
  expect(host.cfg).toMatchObject({ mcpServers: { old: { env: { KEY: pointer } }, docs: { headers: { Authorization: pointer } } } });
  expect(JSON.stringify(saveConfig.mock.calls)).not.toContain("demo");
  persist(saveConfig.mock.calls[0][0].mcpServers, "ada");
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
  try {
    migrate();
    migrate();
    expect(write).toHaveBeenCalledTimes(1);
    expect(document.mcpServers.docs.oauth).toEqual({ clientId: "docs", clientSecret: pointer });
    expect(document.mcpServers.notes.env).toEqual({ KEY: pointer, ELECTRON_RUN_AS_NODE: "1" });
    expect(vault.create).toHaveBeenCalledTimes(2);
  } finally {
    setInstallationCapabilityBridge(null);
  }
});
