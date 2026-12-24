// list_org_members (#9743) through a real organization server: a turn's list is the one its speaker reads in the app.
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { callRoomsTool } from "../drivers/agents-tools/rooms.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const STUDIO = "01J9S6TEAM0000000000000T1";
const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const BEN = { sub: "01J9S6BEN00000000000000B1", name: "Ben", preferred_username: "ben", email: "ben@acme.test", role: "employee", teams: [] } as const;
const CLEO = { sub: "01J9S6CLE00000000000000C1", name: "Cleo", preferred_username: "cleo", role: "employee", teams: [] } as const;

describe.skipIf(process.platform === "win32")("list_org_members on an organization server", () => {
  it("returns the list the person sees in the app, and nothing to another credential", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-org-members-"));
    const dumpFile = join(dir, "dump.json");
    const release = join(dir, "release");
    const s = await startOrgServer({
      user: ADA as never, directory: [ADA, BEN, CLEO] as never, env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme" },
      instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true },
        environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290" } } },
    });
    try {
      const ada = await s.signIn(ADA as never);
      const directory = async (auth: Auth) => (await s.api("GET", "/api/org/directory", auth)).body.people as Array<{ name: string; login: string; email?: string; role: string; disabled: boolean }>;
      await expect.poll(async () => ((await directory(ada)) ?? []).length, { timeout: 30_000 }).toBe(3);
      const ben = await s.signIn(BEN as never);
      s.idp.directoryTeams = [{ id: STUDIO, name: "Studio", managers: [ADA.sub], members: [BEN.sub] }];
      await expect.poll(async () => (await s.api("GET", "/api/org/directory", ben)).body.teams?.[0]?.members?.length, { timeout: 30_000 }).toBe(1);

      const read = async (token: string | null, query = "") => {
        const response = await fetch(`${s.base}/api/internal/org-members${query}`, { headers: token === null ? {} : { authorization: `Bearer ${token}` } });
        return { status: response.status, body: await response.json().catch(() => ({})) as any };
      };
      /** A bot of this person, and the credential of a turn they start on it. */
      const turnOf = async (auth: Auth, name: string) => {
        const bot = (await s.api("POST", "/api/bots", auth, { name })).body.bot;
        expect((await s.api("PATCH", `/api/bots/${bot.id}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } })).status).toBe(200);
        rmSync(dumpFile, { force: true });
        const sent = await s.api("POST", `/api/bots/${bot.id}/messages`, auth, { threadId: bot.threadId, text: "Who is on my team?", typed: true });
        expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
        let env: any;
        await expect.poll(() => { try { env = JSON.parse(readFileSync(dumpFile, "utf8")).mcpConfig.mcpServers.agents.env; return true; } catch { return false; } }, { timeout: 30_000 }).toBe(true);
        return { botId: bot.id as string, threadId: env.SAGAX_THREAD_ID as string, token: env.SAGAX_COMMS_TOKEN as string };
      };
      const seen = (people: Awaited<ReturnType<typeof directory>>) => people.map(({ name, login, email, role, disabled }) => ({ name, login, ...(email ? { email } : {}), role, disabled }));

      const own = await turnOf(ben, "Nimbus");
      const mine = await read(own.token);
      expect(mine.status, JSON.stringify(mine.body)).toBe(200);
      expect(seen(mine.body.people)).toEqual(seen(await directory(ben)));
      // the teams, as the app's directory names them
      const { teams, people } = (await s.api("GET", "/api/org/directory", ben)).body;
      expect(teams).toMatchObject([{ name: "Studio", managers: [expect.any(String)], members: [expect.any(String)] }]);
      expect(mine.body.people.map((person: any) => [person.login, person.teams])).toEqual(people.map((person: any) => [person.login, teams
        .filter((team: any) => [...team.managers, ...team.members].includes(person.principalId))
        .map((team: any) => ({ name: team.name, manager: team.managers.includes(person.principalId) }))]));
      expect(mine.body.people.filter((person: any) => person.you).map((person: any) => person.login)).toEqual(["ben"]);

      // the tool itself, on the same credential
      const api = async (path: string) => (await (await fetch(`${s.base}${path}`, { headers: { authorization: `Bearer ${own.token}` } })).json()) as any;
      const said = await callRoomsTool("list_org_members", {}, { botId: own.botId, threadId: own.threadId, client: { api } } as never);
      expect(said?.isError).toBeFalsy();
      for (const { name, login } of await directory(ben)) expect(said!.text).toContain(`${name} (${login}`);

      // a person the organization disables: the app and the tool say it alike
      s.idp.setDirectoryStatus(CLEO.sub, "disabled");
      await expect.poll(async () => (await directory(ben)).find((person) => person.login === "cleo")?.disabled, { timeout: 30_000 }).toBe(true);
      expect(seen((await read(own.token)).body.people)).toEqual(seen(await directory(ben)));

      // no credential, a guessed one, a session cookie, another bot's or conversation's name
      expect((await read(null)).body.people).toBeUndefined();
      expect((await read("guessed-credential")).body.people).toBeUndefined();
      const cookie = await s.api("GET", "/api/internal/org-members", ada);
      expect(cookie.status).toBeGreaterThanOrEqual(400);
      expect(cookie.body.people).toBeUndefined();
      expect((await read(own.token, "?fromBotId=someone-else")).status).toBe(403);
      expect((await read(own.token, "?fromThreadId=someone-else")).status).toBe(403);

      // the person themselves leaves the organization while the turn runs
      s.idp.setDirectoryStatus(BEN.sub, "disabled");
      await expect.poll(async () => (await directory(ada)).find((person) => person.login === "ben")?.disabled, { timeout: 30_000 }).toBe(true);
      const left = await read(own.token);
      expect(left.status, JSON.stringify(left.body)).toBeGreaterThanOrEqual(400);
      expect(left.body.people).toBeUndefined();

      // a finished turn's credential, played again
      const last = await turnOf(ada, "Stratus");
      expect((await read(last.token)).status).toBe(200);
      await expect.poll(async () => {
        // each engine still held takes one release, the earlier turn's included
        if (!existsSync(release)) { writeFileSync(`${release}.new`, "say:Done."); renameSync(`${release}.new`, release); }
        return (await read(last.token)).status;
      }, { timeout: 30_000 }).toBeGreaterThanOrEqual(400);
      expect((await read(last.token)).body.people).toBeUndefined();
    } finally {
      await s.close();
      await removeTempDir(dir);
    }
  }, 180_000);
});
