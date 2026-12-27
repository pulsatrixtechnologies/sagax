// Where what a turn asks is done: what an email's turn is refused on this machine is a card on another one [D-20261222-102].
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { createForeignMcpServerNames } from "./foreignMcpServerNames.ts";
import { turnGround } from "./turnGround.ts";

const dir = mkdtempSync(join(tmpdir(), "sagax-turn-ground-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const leaf = {
  isPrincipalId: (id: string) => id.startsWith("pr_"), turnPluginMcpServers: new Map(), turnSpeakerPrincipals: new Map([["t", "pr_bob"]]), effectiveBotOwner: () => "pr_ada",
  engineMcpServers: () => ({ files: { command: "npx", args: [] }, remote: { url: "https://parcels.example.test/mcp" }, near: { url: "http://127.0.0.1:9/mcp" } }),
  personConnections: { servers: (person: string) => (person === "pr_ada" ? { hers: { kind: "stdio", command: "npx" } } : { his: { kind: "remote", url: "http://127.0.0.1:9/mcp" } }) },
};
const at = (event: Record<string, unknown>, cwd?: string, folder?: string) =>
  turnGround({ foreignMcpServerNames: createForeignMcpServerNames(() => leaf), store: { taskByThread: () => ({ cwd }) } }, { id: "b", cwd: folder }, { threadId: "t", ...event });

it("a server reached at another address, one of the person's own and this server's tools for other computers work elsewhere", () => {
  for (const [server, elsewhere] of [["files", false], ["near", false], ["unknown", false], ["remote", true], ["hers", true], ["his", true], ["sagax-environment", true], ["sagax-desktop", true], ["data", false]] as const) {
    expect(at({ tool: `mcp__${server}__write_file` }).elsewhere, server).toBe(elsewhere);
    expect(at({ tool: "write_file", mcpTool: `${server}__write_file` }).elsewhere, server).toBe(elsewhere);
  }
  expect(at({ tool: "Write" }).elsewhere).toBe(false);
  expect(at({ tool: "mcp__files__write_file", accountConnector: true }).elsewhere).toBe(true);
  expect(at({ tool: "mcp__files__write_file", connectorHub: true }).elsewhere).toBe(true);
});

it("the conversation's project is its folder and those above it in the same repository; the bot's own folders are none", () => {
  const repo = join(dir, "site"), app = join(repo, "apps/web");
  mkdirSync(app, { recursive: true });
  expect(at({}, app).projects).toEqual([app]);
  mkdirSync(join(repo, ".git"));
  expect(at({}, app).projects).toEqual([app, join(repo, "apps"), repo]);
  expect(at({}, undefined, app).projects, "the bot's, when the conversation has none").toEqual([app, join(repo, "apps"), repo]);
  for (const none of [undefined, join(DATA_DIR, "task-workspaces/b/t")]) expect(at({}, none).projects).toEqual([]);
  expect(at({}, homedir()).projects?.[0]).toBe(homedir());
});
