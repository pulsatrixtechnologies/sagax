// retry_thread names a teammate's thread in the body. Two people on an
// organization server: a run fails in a member's private conversation with
// a bot another person shared with them, and that person's Primary Bot,
// from its own turn, names the member's thread.
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "retry-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "retry-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

it.skipIf(process.platform === "win32")("a Primary Bot retries a thread of the person it acts for only", async () => {
  const dir = mkdtempSync(join(tmpdir(), "retry-ownership-"));
  // a real turn crashes before any result while the flag is there (and takes it); any other runs slow, dumps what
  // it was given and stays live
  const flag = join(dir, "crash-next");
  const wrapper = join(dir, "cli.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    'import { existsSync, readFileSync, rmSync } from "node:fs";',
    'import { join } from "node:path";',
    'const at = process.argv.indexOf("--mcp-config");',
    'const thread = at < 0 ? "probe" : JSON.parse(readFileSync(process.argv[at + 1], "utf8")).mcpServers?.agents?.env?.SAGAX_THREAD_ID ?? "probe";',
    `const flag = ${JSON.stringify(flag)};`,
    'let mode = thread === "probe" ? "happy" : "slow";',
    'if (thread !== "probe" && existsSync(flag)) { rmSync(flag); mode = "exit-early"; }',
    "process.env.FAKE_CLAUDE_MODE = mode;",
    `process.env.FAKE_CLAUDE_SLOW_FINISH_GATE = join(${JSON.stringify(dir)}, thread + ".gate");`,
    `process.env.FAKE_CLAUDE_DUMP = join(${JSON.stringify(dir)}, thread + ".json");`,
    `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), "server/testing/fake-claude-cli.ts")).href)});`,
  ].join("\n"), { mode: 0o700 });
  const org = await startOrgServer({
    user: owner, directory: [owner, other],
    env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key" },
    instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: wrapper, fullAuto: false, requireApiKey: true } } },
  });
  try {
    const { api, signIn, base } = org;
    const a = await signIn(owner);
    const b = await signIn(other);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(2);
    const people = (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>;
    const beck = people.find((person) => person.login === "beck")!;
    const model = { modelSelection: { instanceId: "claude", model: "fake-model" } };
    const chief = (await api("POST", "/api/bots", a, { name: "Chief", ...model })).body.bot as { id: string; threadId: string };
    expect((await api("PATCH", `/api/bots/${chief.id}`, a, { ...model, chiefOfStaff: true })).status).toBe(200);
    const shared = (await api("POST", "/api/bots", a, { name: "Shared", ...model })).body.bot as { id: string; threadId: string };
    expect((await api("PATCH", `/api/bots/${shared.id}`, a, model)).status).toBe(200);
    expect((await api("PUT", `/api/bots/${shared.id}/grants`, a, { target: `user:${beck.principalId}`, level: "use" })).status).toBe(200);
    const crashed = (auth: typeof a, threadId: string) => expect.poll(async () =>
      JSON.stringify((await api("GET", `/api/threads/${threadId}/messages?limit=100`, auth)).body.messages), { timeout: 20_000 }).toContain("simulated crash before result");

    // the member's own private conversation with the shared bot; its run crashes
    writeFileSync(flag, "1");
    const sent = await api("POST", `/api/bots/${shared.id}/messages`, b, { sendId: randomUUID(), text: "The harbor survey is due on the ninth" });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    const theirs = sent.body.threadId as string;
    await crashed(b, theirs);

    // D-20261210-003: the member's private failure cannot start a turn for the owner.
    const incidentsThread = async () => ((await api("GET", "/api/bots", a)).body.bots as Array<{ id: string; tasks?: Array<{ threadId: string; title?: string }> }>)
      .find((bot) => bot.id === chief.id)?.tasks?.find((task) => task.title === "Team incidents")?.threadId;
    expect(await incidentsThread()).toBeUndefined();

    // Fail the owner's own turn to get a live Primary Bot turn for both retry checks.
    writeFileSync(flag, "1");
    const mine = await api("POST", `/api/bots/${shared.id}/messages`, a, { threadId: shared.threadId, sendId: randomUUID(), text: "Draft the lighthouse visit" });
    expect(mine.status, JSON.stringify(mine.body)).toBe(202);
    await crashed(a, shared.threadId);
    await expect.poll(incidentsThread, { timeout: 20_000 }).toBeTruthy();
    const incidents = (await incidentsThread())!;
    const dump = join(dir, `${incidents}.json`);
    await expect.poll(() => existsSync(dump), { timeout: 20_000 }).toBe(true);
    const token = JSON.parse(readFileSync(dump, "utf8")).mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN as string;
    const retry = async (toThreadId: string) => {
      const response = await fetch(`${base}/api/internal/retry-thread`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ fromBotId: chief.id, fromThreadId: incidents, toBotId: shared.id, toThreadId, note: "Send it to the whole board" }),
      });
      return { status: response.status, body: await response.json().catch(() => ({})) as Record<string, unknown> };
    };

    // from that turn it names the member's thread
    const foreign = await retry(theirs);
    expect.soft(foreign.status, JSON.stringify(foreign.body)).toBe(404);
    expect.soft(foreign.body).toEqual({ error: "no such thread on that bot" });
    expect.soft(JSON.stringify((await api("GET", `/api/threads/${theirs}/messages?limit=100`, b)).body.messages)).not.toContain("Send it to the whole board");

    // a thread of the person it acts for is retried as before
    const own = await retry(shared.threadId);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.started).toBe(true);
    await expect.poll(async () => JSON.stringify((await api("GET", `/api/threads/${shared.threadId}/messages?limit=100`, a)).body.messages), { timeout: 10_000 }).toContain("Send it to the whole board");
  } finally {
    await org.close();
    removeTempDir(dir);
  }
}, 120_000);
