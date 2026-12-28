import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startOrgServer } from "../testing/org-server-harness.ts";
import { captureSleepWork } from "./lid-capture.ts";

type Card = { requestId: string; toolInput: string; answered?: string; dismissed?: boolean; expired?: boolean };

it("a server restart replaces a pending group and a lost write reply leaves the files pending", async () => {
  const user = { sub: "01J9S5ADA0000000000000000A", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" as const };
  const server = await startOrgServer({ user, startMs: 90000 });
  try {
    const auth = await server.signIn(user);
    const post = async (path: string, body: unknown) => {
      const response = await server.api("POST", path, auth, body, { "x-sagax-bridge-secret": "a".repeat(64) });
      expect(response.status, path).toBeGreaterThanOrEqual(200);
      expect(response.status, path).toBeLessThan(300);
      return response.body;
    };
    let id = "";
    const connect = () => {
      id = randomUUID();
      return post("/api/desktop-bridge/connect", {
        id, name: "Maple", platform: "linux", attachmentsDir: "/work/attachments",
        capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false, exclusiveWrite: true },
      });
    };
    const { person, computerId } = await connect();
    const { bot } = await post("/api/bots", { name: "Scribe" });
    const threadId = bot.threadId;
    const cards = async (): Promise<Card[]> => {
      const { body } = await server.api("GET", `/api/threads/${threadId}/messages`, auth);
      return body.messages.map((m: { card?: Card }) => m.card).filter((c?: Card) => c?.requestId && !c.answered && !c.dismissed && !c.expired);
    };
    await post("/api/custom-rules", { when: "writing files in /work/reports", behavior: "ask", botId: bot.id, riskScope: [] });
    const paths = Array.from({ length: 20 }, (_, i) => `/work/reports/${i}.txt`);
    captureSleepWork({
      handoffRoot: join(server.home, ".sagax", "lid-handoff"), person, computerId, sequence: 1,
      jobs: paths.map((path, i) => ({ id: String(i), botId: bot.id, threadId, sent: false, operation: { action: "write_file", path, content: "report" } })),
    });
    await connect();
    await expect.poll(async () => (await cards()).length).toBe(1);
    const first = (await cards())[0]!;
    expect(JSON.parse(first.toolInput)).toEqual({ returnPaths: paths });
    await server.restart("SIGTERM");
    await connect();
    await expect.poll(async () => (await cards()).map(c => c.requestId)).not.toContain(first.requestId);
    const next = await cards();
    expect(next).toHaveLength(1);
    expect(JSON.parse(next[0]!.toolInput)).toEqual({ returnPaths: paths });
    await post(`/api/threads/${threadId}/respond`, { requestId: next[0]!.requestId, behavior: "allow" });
    const { job } = await post(`/api/desktop-bridge/${id}/poll`, {});
    expect(job.operation).toMatchObject({ action: "write_file", exclusive: true, path: paths[0] });
    await post(`/api/desktop-bridge/${id}/disconnect`, {});
    await connect();
    await expect.poll(async () => (await cards()).length).toBe(1);
    const retry = (await cards())[0]!;
    expect(JSON.parse(retry.toolInput)).toEqual({ returnPaths: paths });
    await post(`/api/threads/${threadId}/respond`, { requestId: retry.requestId, behavior: "deny" });
    expect(await cards()).toEqual([]);
  } finally {
    await server.close();
  }
}, 240000);

it("returns five MiB after a disk refusal through an isolated server and fake desktop", async () => {
  const user = { sub: "01J9S5ADA0000000000000000A", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" as const };
  const server = await startOrgServer({ user, startMs: 90000 });
  try {
    const auth = await server.signIn(user);
    const post = async (path: string, body: unknown) => {
      const response = await server.api("POST", path, auth, body, { "x-sagax-bridge-secret": "b".repeat(64), "x-sagax-chunked-return": "1" });
      expect(response.status, path).toBeGreaterThanOrEqual(200);
      expect(response.status, path).toBeLessThan(300);
      return response.body;
    };
    let id = "";
    const connect = () => {
      id = randomUUID();
      return post("/api/desktop-bridge/connect", {
        id, name: "Maple", platform: "linux", attachmentsDir: "/work/attachments",
        capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false, exclusiveWrite: true },
      });
    };
    const { person, computerId } = await connect();
    const { bot } = await post("/api/bots", { name: "Scribe" });
    const threadId = bot.threadId;
    const url = "/api/me/kept-files/" + threadId;
    const get = async () => (await server.api("GET", url, auth)).body.files;
    const original = Buffer.alloc(5 * 1024 * 1024, 193);
    captureSleepWork({
      handoffRoot: join(server.home, ".sagax", "lid-handoff"), person, computerId, sequence: 1,
      jobs: [{ id: "job", botId: bot.id, threadId, sent: false, operation: { action: "write_file", path: "/work/report.bin", content: original.toString("base64"), encoding: "base64" } }],
    });
    await connect();
    const take = async () => (await post("/api/desktop-bridge/" + id + "/poll", {})).job;
    const answer = (jobId: string, text: string, isError = false) => post("/api/desktop-bridge/" + id + "/result", { jobId, result: { isError, content: [{ type: "text", text }] } });
    await answer((await take()).id, "ENOSPC", true);
    await expect.poll(get).toMatchObject([{ name: "report.bin", reason: "disk", busy: false }]);
    const [file] = await get();
    const download = await fetch(server.base + url + "/" + file.id, { headers: { cookie: auth.cookie } });
    expect(Buffer.from(await download.arrayBuffer()).equals(original)).toBe(true);
    await post(url, { action: "retry", ids: [file.id] });
    const disk = Buffer.alloc(original.length);
    let position = 0;
    while (position < original.length) {
      const { id: jobId, operation } = await take();
      expect(operation).toMatchObject({ action: "write_file", position, exclusive: true });
      position += Buffer.from(operation.content, "base64").copy(disk, position);
      expect(operation.final).toBe(position === original.length);
      await answer(jobId, "ok");
    }
    expect(disk.equals(original)).toBe(true);
    for (let offset = 0; offset < disk.length;) {
      const { id: jobId, operation } = await take();
      expect(operation).toMatchObject({ action: "read_file", offset });
      const bytes = disk.subarray(offset, offset + operation.max_bytes);
      offset += bytes.length;
      await answer(jobId, bytes.toString("base64") + (offset < disk.length ? "\n[" + (disk.length - offset) + " more bytes; read again with offset " + offset + "]" : ""));
    }
    await expect.poll(get).toEqual([]);
  } finally {
    await server.close();
  }
}, 240000);

it("addresses the return card to the person whose computer it is", async () => {
  const ada = { sub: "01JAZROOMINBOXADA0000000AD", name: "Ada", preferred_username: "ada", role: "admin" as const };
  const bea = { sub: "01JAZROOMINBOXBEA0000000BE", name: "Bea", preferred_username: "bea", role: "employee" as const };
  const server = await startOrgServer({
    user: ada, directory: [ada, bea], startMs: 90000,
    env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key", FAKE_CLAUDE_MODE: "slow", FAKE_CLAUDE_SLOW_FINISH_GATE: join(tmpdir(), randomUUID()) },
    instances: { claude: { driver: "claudeAgent", access: "api",
      config: { cli: join(process.cwd(), "server/testing/fake-claude-cli.ts"), fullAuto: true, requireApiKey: true } } },
  });
  try {
    const owner = await server.signIn(ada);
    const user = await server.signIn(bea);
    const { api } = server;
    const post = async (path: string, body: unknown, auth = user) => {
      const result = await api("POST", path, auth, body, path.startsWith("/api/desktop-bridge/") ? { "x-sagax-bridge-secret": "a".repeat(64) } : {});
      expect(result.status, path).toBeGreaterThanOrEqual(200);
      expect(result.status, path).toBeLessThan(300);
      return result.body;
    };
    const connect = () => post("/api/desktop-bridge/connect", {
      id: randomUUID(), name: "Maple", platform: "linux", attachmentsDir: "/work/attachments",
      capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false, exclusiveWrite: true },
    });
    const { person, computerId } = await connect();
    const directory = async () => (await api("GET", "/api/org/directory", owner)).body.people as { principalId: string }[];
    await expect.poll(directory).toHaveLength(2);
    const humanIds = (await directory()).map(p => p.principalId);
    const modelSelection = { instanceId: "claude", model: "fake-model" };
    const { bot } = await post("/api/bots", { name: "Scribe", modelSelection }, owner);
    expect((await api("PUT", `/api/bots/${bot.id}/grants`, owner, { target: `user:${person}`, level: "use" })).status).toBe(200);
    const { task } = await post(`/api/bots/${bot.id}/tasks`, { title: "Reports" });
    const { bot: helper } = await post("/api/bots", { name: "Nimbus", modelSelection }, owner);
    expect((await api("PATCH", `/api/bots/${helper.id}`, owner, { modelSelection })).status).toBe(200);
    const { group } = await post("/api/groups", { name: "Reports", humanIds, memberIds: [bot.id, helper.id] }, owner);
    await post("/api/custom-rules", { when: "writing files in /work/reports", behavior: "ask", botId: null, riskScope: [] });
    const busy = async () => (await api("GET", "/api/groups", owner)).body.groups.find((g: { id: string }) => g.id === group.id).busyBotId;
    for (const [i, threadId] of [task.threadId, group.threadId, group.threadId].entries()) {
      if (i === 1) expect(await busy()).toBeFalsy();
      if (i === 2) {
        await post(`/api/groups/${group.id}/messages`, { text: "@Nimbus prepare a summary" }, owner);
        await expect.poll(busy, { timeout: 10000 }).toBe(helper.id);
      }
      const path = `/work/reports/${i}.txt`;
      captureSleepWork({
        handoffRoot: join(server.home, ".sagax", "lid-handoff"), person, computerId, sequence: i + 1,
        jobs: [{ id: randomUUID(), botId: bot.id, threadId, sent: false, operation: { action: "write_file", path, content: "report" } }],
      });
      await connect();
      const url = `/api/threads/${threadId}`;
      const current = async () => (await api("GET", url + "/messages", user)).body.messages.find((m: { card?: Card }) => m.card?.toolInput === JSON.stringify({ path }));
      await expect.poll(current, { message: path, timeout: 5000 }).toBeTruthy();
      if (i === 2) expect(await busy()).toBe(helper.id);
      const row = await current();
      expect(row.from?.botId).toBe(bot.id);
      expect(row.card.destinationAnswerer).toBe(person);
      const inbox = async (auth: typeof user) => JSON.stringify((await api("GET", "/api/approvals", auth)).body);
      expect(await inbox(user), path).toContain(row.card.requestId);
      expect(await inbox(owner)).not.toContain(row.card.requestId);
      const other = await api("GET", url + "/messages", owner);
      if (i) expect(other.status).toBe(200);
      expect(JSON.stringify(other.body)).not.toContain(path);
      const reply = { requestId: row.card.requestId, behavior: "deny" };
      expect([403, 404]).toContain((await api("POST", url + "/respond", owner, reply)).status);
      await post(url + "/respond", reply);
      expect((await current()).card.answered).toBeTruthy();
    }
  } finally {
    await server.close();
  }
}, 180000);
