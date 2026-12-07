// D-20261207-039, M-20261130-015: the one list of providers says which
// connection an organization can name for bots' routines: a person's sign-in
// to an engine that runs from a login folder, on an organization server.
import { describe, expect, it } from "vitest";

import { providerCatalog, type CatalogInstance } from "./provider-catalog.ts";

const instance = (fields: Partial<CatalogInstance> & Pick<CatalogInstance, "instanceId" | "driverKind">, models: string[] = []): CatalogInstance => ({
  displayName: fields.instanceId,
  snapshot: { state: "available" },
  models: { options: models.map((id) => ({ id, label: id })) },
  ...fields,
});

const instances: CatalogInstance[] = [
  instance({ instanceId: "claude", driverKind: "claudeAgent", access: "subscription", displayName: "Claude" }, ["claude-opus-5"]),
  instance({ instanceId: "claude-99999999-8888-4777-8666-555555555555", driverKind: "claudeAgent", access: "subscription", displayName: "Claude 2" }, ["claude-opus-5"]),
  instance({ instanceId: "claudeApi", driverKind: "claudeAgent", access: "api", displayName: "Claude (API key)" }, ["claude-opus-5"]),
  instance({ instanceId: "codex", driverKind: "codex", access: "subscription", displayName: "Codex" }, ["gpt-6"]),
  instance({ instanceId: "grok", driverKind: "grokAgent", access: "subscription", displayName: "Grok" }, ["grok-5"]),
  instance({ instanceId: "kimi", driverKind: "kimiAgent", access: "subscription", displayName: "Kimi" }, ["kimi-k3"]),
  instance({ instanceId: "personal-1", driverKind: "openai-compat", access: "api", displayName: "Home server", providerAccount: { provider: "compat:lab", serverId: "lab" } }, ["qwen3"]),
];

const named = (place: "organization" | "solo") => providerCatalog({ instances, place, servers: [{ instanceId: "lab", protocol: "openai" }] })
  .providers.flatMap((provider) => provider.connections.filter((connection) => connection.forBots).map((connection) => connection.instanceId));

describe("connections an organization can name for bots (D-20261207-039)", () => {
  it("every sign-in of Claude, Codex, Grok Build and Kimi Code, added accounts included; never a key or an address", () => {
    expect(named("organization").sort()).toEqual(["claude", "claude-99999999-8888-4777-8666-555555555555", "codex", "grok", "kimi"]);
  });

  it("says nothing on a server without an organization", () => {
    expect(named("solo")).toEqual([]);
  });
});
