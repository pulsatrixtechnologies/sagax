import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { filterJournal } from "../../shared/action-journal.ts";
import { searchInboxHistory } from "../../shared/approvals-inbox.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";
import { turnWithPrompt } from "../testing/turn-dump-log.ts";

const admin = { sub: "today-admin-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const member = { sub: "today-member-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

it.skipIf(process.platform === "win32")("scopes Today and live approval traffic to each signed-in person", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "sagax-today-test-"));
  const log = join(scratch, "turns.jsonl");
  const sockets: Socket[] = [];
  const streams: AbortController[] = [];
  let org: Awaited<ReturnType<typeof startOrgServer>> | undefined;
  try {
    org = await startOrgServer({
      user: admin,
      directory: [admin, member],
      env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key" },
      instances: {
        claude: {
          driver: "claudeAgent",
          access: "api",
          environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP_LOG: log },
          config: { cli: fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url)), fullAuto: false, requireApiKey: true },
        },
      },
    });
    const { api, signIn, base, log: serverLog } = org;
    const a = await signIn(admin);
    const b = await signIn(member);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(2);
    const aSecondDevice = await signIn(admin, { fresh: true });
    const openStream = async (auth: Auth) => {
      const { body } = await api("POST", "/api/auth/stream-ticket", auth);
      const controller = new AbortController();
      streams.push(controller);
      const response = await fetch(`${base}/api/events?ticket=${encodeURIComponent(body.ticket)}`, { signal: controller.signal });
      expect(response.status).toBe(200);
      let received = "";
      void (async () => {
        try {
          const reader = response.body!.getReader();
          const decoder = new TextDecoder();
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            received += decoder.decode(next.value, { stream: true });
          }
        } catch (cause) {
          if (!controller.signal.aborted) throw cause;
        }
      })();
      return () => received;
    };
    const aStream = await openStream(a);
    const bStream = await openStream(b);
    const makeBot = async (name: string, auth: Auth) => {
      const { body, status } = await api("POST", "/api/bots", auth, { name, modelSelection: { instanceId: "claude", model: "fake-model" } });
      expect(status).toBe(201);
      const bot = body.bot as { id: string; threadId: string };
      const model = await api("PATCH", `/api/bots/${bot.id}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } });
      expect(model.status).toBe(200);
      const approval = await api("PATCH", `/api/bots/${bot.id}/tasks/${bot.threadId}`, auth, { approvalMode: "ask" });
      expect(approval.status).toBe(200);
      const started = await api("POST", `/api/bots/${bot.id}/messages`, auth, { threadId: bot.threadId, text: `Hold ${name} for the waiting inbox test` });
      expect(started.status).toBe(202);
      const turn = await turnWithPrompt(log, `Hold ${name} for the waiting inbox test`, 12_000)
        .catch(async (cause: unknown) => {
          const transcript = await api("GET", `/api/threads/${bot.threadId}/messages`, auth);
          const fallback = transcript.body.messages?.map((message: { text?: string }) => message.text).filter(Boolean);
          throw new Error(`${String(cause)}\n${serverLog().slice(-2200)}\n${JSON.stringify(fallback)}`);
        });
      return { ...bot, socketPath: turn.mcpConfig.mcpServers.ogb.args.at(-1) as string };
    };
    const alpha = await makeBot("Nimbus", a);
    const beta = await makeBot("Cirrus", b);
    const ask = async (socketPath: string, label: string) => {
      const socket = connect(socketPath);
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
      const id = randomUUID();
      let reply = "";
      socket.on("data", (chunk) => { reply += String(chunk); });
      socket.write(JSON.stringify({ t: "ask", id, kind: "permission", tool: "Write", input: { file_path: label, content: "Draft" } }) + "\n");
      return { id, reply: () => reply };
    };
    const alphaRequest = await ask(alpha.socketPath, "nimbus-personal-draft.txt");
    const betaRequest = await ask(beta.socketPath, "cirrus-personal-draft.txt");
    const list = async (auth: Auth, query = "") => (await api("GET", `/api/approvals${query}`, auth)).body;
    const ids = (rows: Array<{ requestId?: string }>) => rows.map((row) => row.requestId);
    const answer = (auth: Auth, threadId: string, requestId: string) =>
      api("POST", `/api/threads/${threadId}/respond`, auth, { requestId, behavior: "deny" });
    for (const [mine, theirs, bot, request, foreign, mineStream, theirStream] of [
      [a, b, alpha, alphaRequest, betaRequest, aStream, bStream],
      [b, a, beta, betaRequest, alphaRequest, bStream, aStream],
    ] as const) {
      await expect.poll(async () => ids((await list(mine)).pending ?? []), { timeout: 12_000 }).toContain(request.id);
      const payload = await list(mine, "?waiting=1");
      expect(ids(payload.pending)).not.toContain(foreign.id);
      expect(JSON.stringify(payload.waiting)).not.toContain(foreign.id);
      await expect.poll(mineStream, { timeout: 10_000 }).toContain(request.id);
      expect(theirStream()).not.toContain(request.id);
      expect([403, 404]).toContain((await answer(theirs, bot.threadId, request.id)).status);
      expect([403, 404]).toContain((await api("GET", `/api/threads/${bot.threadId}/messages`, theirs)).status);
    }
    const key = { threadId: alpha.threadId, requestId: alphaRequest.id };
    expect((await api("POST", "/api/approvals/ignored", b, { ...key, ignored: true })).status).toBe(404);
    expect((await api("POST", "/api/approvals/ignored", a, { ...key, ignored: true })).status).toBe(200);
    expect(ids((await list(aSecondDevice)).pending)).not.toContain(alphaRequest.id);
    expect(await list(aSecondDevice, "?count=1")).toEqual({ count: 0 });
    expect(ids((await list(aSecondDevice, "?ignored=1")).ignored)).toContain(alphaRequest.id);
    expect(alphaRequest.reply()).toBe("");
    expect((await api("POST", "/api/approvals/ignored", aSecondDevice, { ...key, ignored: false })).status).toBe(200);
    expect(await list(a, "?count=1")).toEqual({ count: 1 });
    expect((await answer(a, alpha.threadId, alphaRequest.id)).status).toBe(200);
    expect((await answer(b, beta.threadId, betaRequest.id)).status).toBe(200);
    // An answer returns before its decision row and its seal are on disk
    // (appendDecision is fire-and-forget, one queue per data folder). Wait for
    // both people's, so each check below reads a log that also holds the other
    // person's decision.
    for (const [mine, own, ownBot] of [[a, alphaRequest, alpha], [b, betaRequest, beta]] as const) {
      await expect.poll(async () => ids((await list(mine, "?history=1")).history), { timeout: 10_000 }).toContain(own.id);
      await expect.poll(async () => (await api("GET", "/api/approvals/journal?export=1", mine)).body.entries.map((link: { botId: string }) => link.botId), { timeout: 10_000 }).toContain(ownBot.id);
    }
    for (const [mine, own, foreign, ownBot, foreignBot, search] of [
      [a, alphaRequest, betaRequest, alpha, beta, "cirrus"],
      [b, betaRequest, alphaRequest, beta, alpha, "nimbus"],
    ] as const) {
      const history = (await list(mine, "?history=1")).history;
      expect(ids(history)).toContain(own.id);
      expect(ids(history)).not.toContain(foreign.id);
      expect(searchInboxHistory(history, search)).toEqual([]);
      const journal = (await api("GET", "/api/approvals/journal", mine)).body.entries;
      expect(ids(journal)).toContain(own.id);
      expect(ids(journal)).not.toContain(foreign.id);
      expect(filterJournal(journal, { outcome: "", bot: "", q: search })).toEqual([]);
      const exported = (await api("GET", "/api/approvals/journal?export=1", mine)).body;
      expect(exported.partial).toBe(true);
      expect(exported.entries.map((link: { botId: string }) => link.botId)).toContain(ownBot.id);
      expect(exported.entries.map((link: { botId: string }) => link.botId)).not.toContain(foreignBot.id);
    }
  } finally {
    for (const controller of streams) controller.abort();
    for (const socket of sockets) socket.destroy();
    await org?.close();
    await removeTempDir(scratch);
  }
}, 110_000);
