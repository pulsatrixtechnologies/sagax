// org_usage (#9762) through a real organization server: the same question, asked by an administrator, a manager and a
// member, gets only the figures each one's role shows them.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { callRoomsTool } from "../drivers/agents-tools/rooms.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const STUDIO = { id: "01J9S6TEAM0000000000000T1", name: "Studio" };
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const MONA = { sub: "01J9S6MNA00000000000000M1", name: "Mona", preferred_username: "mona", role: "manager", teams: [{ ...STUDIO, manager: true }] } as const;
const BEN = { sub: "01J9S6BEN00000000000000B1", name: "Ben", preferred_username: "ben", role: "employee", teams: [{ ...STUDIO, manager: false }] } as const;

describe.skipIf(process.platform === "win32")("org_usage on an organization server", () => {
  it("gives an administrator, a manager and a member only what their role can see", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-org-usage-"));
    const dumpFile = join(dir, "dump.json");
    const s = await startOrgServer({
      user: ADA as never, directory: [ADA, MONA, BEN] as never, env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme" },
      instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true },
        environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290" } } },
    });
    try {
      const people = [ADA, MONA, BEN];
      s.idp.directoryTeams = [{ ...STUDIO, managers: [MONA.sub], members: [BEN.sub] }];
      const auth: Auth[] = [];
      for (const person of people) auth.push(await s.signIn(person as never));
      let directory: any;
      await expect.poll(async () => (directory = (await s.api("GET", "/api/org/directory", auth[0])).body).people?.length, { timeout: 30_000 }).toBe(3);
      await expect.poll(async () => (await s.api("GET", "/api/org/directory", auth[0])).body.teams?.[0]?.managers?.length, { timeout: 30_000 }).toBe(1);
      const id = (login: string) => directory.people.find((person: any) => person.login === login).principalId as string;

      // One settled turn each this month, as the ledger books them.
      const at = new Date().toISOString();
      const month = join(s.home, ".sagax", "usage");
      mkdirSync(month, { recursive: true });
      writeFileSync(join(month, `${at.slice(0, 7)}.jsonl`), [["ada", 40], ["mona", 5], ["ben", 3]].map(([login, costUsd]) => JSON.stringify({
        at, botId: `bot-${login}`, botName: `${login} helper`, threadId: `thread-${login}`, instanceId: "claude", driverKind: "claudeAgent", model: "fake-model",
        input: 100, output: 10, costUsd, trigger: { kind: "user", principalId: id(String(login)) }, ownerPrincipalId: id(String(login)),
      })).join("\n") + "\n");
      expect((await s.api("PUT", "/api/config", auth[0], { budgets: { monthlyUsd: 1000 } })).status).toBe(200);

      /** The person asks a bot of theirs; the tool runs on that turn's credential. */
      const ask = async (who: Auth, name: string) => {
        const bot = (await s.api("POST", "/api/bots", who, { name })).body.bot;
        expect((await s.api("PATCH", `/api/bots/${bot.id}`, who, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
        rmSync(dumpFile, { force: true });
        const sent = await s.api("POST", `/api/bots/${bot.id}/messages`, who, { threadId: bot.threadId, text: "How much did the organization spend this month?", typed: true });
        expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
        let env: any;
        await expect.poll(() => { try { env = JSON.parse(readFileSync(dumpFile, "utf8")).mcpConfig.mcpServers.agents.env; return true; } catch { return false; } }, { timeout: 30_000 }).toBe(true);
        const api = async (path: string) => (await (await fetch(`${s.base}${path}`, { headers: { authorization: `Bearer ${env.SAGAX_COMMS_TOKEN}` } })).json()) as any;
        const result = await callRoomsTool("org_usage", { scope: "organization" }, { botId: bot.id, threadId: env.SAGAX_THREAD_ID, client: { api } } as never);
        expect(result?.isError, result?.text).toBeFalsy();
        return result!.text;
      };
      const [ada, mona, ben] = [await ask(auth[0]!, "Nimbus"), await ask(auth[1]!, "Stratus"), await ask(auth[2]!, "Cirrus")];

      expect(ada).toContain("for the whole organization");
      expect(ada).toContain("Total: $48.00, 3 turns");
      expect(ada).toContain("Monthly limit: $1000.00");
      for (const name of ["Ada", "Mona", "Ben"]) expect(ada).toContain(`- ${name}: $`);

      expect(mona).toContain("for the user's team");
      expect(mona).toContain("Total: $8.00, 2 turns");
      expect(mona).not.toMatch(/ada|limit|\$4[08]\.00/i);

      expect(ben).toContain("for the user's own turns only");
      expect(ben).toContain("Total: $3.00, 1 turns");
      expect(ben).not.toMatch(/ada|mona|limit|\$(?:48|40|8|5)\.00/i);
      // the member's figure is the one the app shows them
      expect((await s.api("GET", "/api/me/usage", auth[2])).body.total).toMatchObject({ turns: 1, costUsd: 3 });

      // a session is not a turn, and a turn never names another conversation
      const cookie = await s.api("GET", "/api/internal/org-usage", auth[0]);
      expect(cookie.status).toBeGreaterThanOrEqual(400);
      expect(cookie.body.total).toBeUndefined();
    } finally {
      await s.close();
      await removeTempDir(dir);
    }
  }, 180_000);
});
