// Isolation between people (M-20261215-006, review of #8086): the connector
// registry, which the Connectors page lists (GET /api/me/harness-connectors)
// and call_connector reaches (server/routes/internal-connectors.ts), holds a
// person's OWN sign-ins and keys only, each read from their own folder. The
// organization's Grok account (#5200) is a named person's sign-in: a member
// it serves never sees its grok.com connectors on the Connectors page, and
// an ordinary turn of that member never reaches them through call_connector.
// A turn mounts them only when it really runs on that account, in a bot that
// turned grokAccountConnectors on (server/connectors/turn-plan.ts
// grokCloudConnectorsForTurn, D-20261207-039): that one rule stays there.
//
// The registry and the hub are wired in the composition root
// (server/index.ts), so this reads that wiring, in the style of
// server/connectors/one-source.guard.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const INDEX = readFileSync(join(import.meta.dirname, "..", "index.ts"), "utf8");

/** The organization's account, under any of its names. */
const ORG_ACCOUNT = /orgGrokAccount|ORG_GROK_ACCOUNT|org-account|orgAccount|voiceOrgAccount|org-grok-account/;

/** From the folder rule of a person's sign-ins to the end of the hub that
 * runs call_connector: the registry's accounts, its record of a call, and
 * each host's launch. */
function registryWiring(): string {
  const start = INDEX.indexOf("function folderInstance(");
  const hub = INDEX.indexOf("const connectorHub = createConnectorHub([");
  const end = INDEX.indexOf("\n]);", hub);
  expect(start, "the folder rule of a person's sign-ins").toBeGreaterThan(0);
  expect(hub, "the connector hub").toBeGreaterThan(start);
  expect(end).toBeGreaterThan(hub);
  expect(INDEX.slice(start, end)).toContain("const connectorRegistry = new ConnectorRegistry(");
  return INDEX.slice(start, end);
}

describe("M-20261215-006: the Connectors page and call_connector count only the person's own accounts", () => {
  it("a member served by the organization's Grok account gets no account of it in the registry, and call_connector has no launch of its holder's folder", () => {
    const hits = registryWiring().split("\n").flatMap((line, index) => (ORG_ACCOUNT.test(line) ? [`${index + 1}: ${line.trim()}`] : []));
    expect(hits).toEqual([]);
  });

  it("the composition root never imports a registry entry for the organization's account", () => {
    expect(INDEX).not.toMatch(/from "\.\/connectors\/org-grok-account\.ts"/);
  });
});
