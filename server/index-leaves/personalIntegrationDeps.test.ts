import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { OpenApiStore } from "../mcp/openapi-connector.ts";
import { PersonCapabilities, PersonConnections } from "../people/person-connections.ts";
import { PersonalSkills } from "../skills/personal-skills.ts";
import { personalIntegrationDeps } from "./personalIntegrationDeps.ts";

// Installation and tool calls must use the same person's document after route wiring moves.
it("reads an installed service only for the originating person with tools enabled", () => {
  const root = mkdtempSync(join(tmpdir(), "personal-routes-"));
  try {
    const keys = () => ({ kind: "key" as const, key: Buffer.alloc(32, 23) });
    const { integrations, openApi } = personalIntegrationDeps({
      organization: () => true, vaultPrincipalForThread: thread => thread, localPrincipalId: () => "local",
      openApiToolsEnv: bot => bot === "notes",
      openApiStore: new OpenApiStore(root, keys),
      personalSkills: new PersonalSkills(root, new PersonCapabilities(root, keys)),
      personConnections: new PersonConnections(root, keys),
      stdioRelay: { closePerson() {} },
    });
    const spec = JSON.stringify({
      openapi: "3.0.0", servers: [{ url: "https://nimbus.example" }], paths: { "/notes": { get: {} } },
    });
    expect(integrations.installService("ada", "notes", spec)).toHaveProperty("text");
    const turn = { botId: "notes", threadId: "ada", generation: "1" };
    expect(openApi.record(turn)?.baseUrl).toBe("https://nimbus.example");
    expect(openApi.record({ ...turn, threadId: "bea" })).toBeNull();
    expect(openApi.record({ ...turn, botId: "other" })).toBeNull();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
