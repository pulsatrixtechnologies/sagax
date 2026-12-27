import { randomUUID } from "node:crypto";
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
