// start_research end to end, through the real server: the tool is called the
// way the agents proxy calls it (server/drivers/agents-call.ts), with a
// capability the server minted, against the route table the server booted
// with. A unit test of the route cannot see the route missing from that
// table, which is how the tool once shipped answering "not found" to every
// call. The search provider is a local stand-in; nothing leaves this machine.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RESEARCH_TOOL_NAME } from "../../shared/research.ts";
import { callTool, toolCallContextFromEnv } from "../drivers/agents-call.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { freePortBlock } from "../testing/ports.ts";
import { NO_WEB_SEARCH_PROVIDER } from "../web-search/person-search.ts";

const SERVER_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = await freePortBlock([0, 1]);
const BASE = `http://127.0.0.1:${PORT}`;
const CAPABILITY_KEY = "research-tool-fixture-capability";
const posixOnly = describe.skipIf(process.platform === "win32");

let child: ChildProcess;
let home: string;
let log = "";
let provider: Server;
const searched: string[] = [];

const api = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

/** The tool as a turn of this bot calls it: its own capability, its own conversation. */
async function startResearch(bot: { id: string; threadId: string }, args: Record<string, unknown>) {
  const minted = await fetch(`${BASE}/api/testing/internal-capability`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sagax-test-capability": CAPABILITY_KEY },
    body: JSON.stringify({ botId: bot.id, threadId: bot.threadId, kind: "agents" }),
  });
  expect(minted.status).toBe(201);
  const { token } = (await minted.json()) as { token: string };
  const context = toolCallContextFromEnv({ SAGAX_HARNESS_URL: BASE, SAGAX_BOT_ID: bot.id, SAGAX_THREAD_ID: bot.threadId, SAGAX_COMMS_TOKEN: token });
  return callTool(RESEARCH_TOOL_NAME, args, context);
}

posixOnly("start_research through the real server", () => {
  beforeAll(async () => {
    // a stand-in for the person's own search instance
    provider = createServer((req, res) => {
      searched.push(new URL(req.url ?? "/", "http://provider").searchParams.get("q") ?? "");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ results: [
        { title: "Delta facts", url: "https://example.com/delta", content: "a river mouth" },
        { title: "More", url: "https://example.org/other", content: "other text" },
      ] }));
    });
    await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
    home = mkdtempSync(join(tmpdir(), "sagax-research-tool-"));
    child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
      cwd: join(SERVER_DIR, ".."),
      env: {
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        HOME: home, USERPROFILE: home, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "",
        SAGAX_PORT: String(PORT), SAGAX_WEBHOOK_PORT: String(PORT + 1),
        SAGAX_TEST_INTERNAL_CAPABILITY_KEY: CAPABILITY_KEY,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk) => (log += chunk));
    child.stderr!.on("data", (chunk) => (log += chunk));
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        if ((await fetch(`${BASE}/api/health`)).ok) return;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`server never came up:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }, 90_000);

  afterAll(async () => {
    if (child) await waitForExit(child, { signal: "SIGTERM" });
    await new Promise<void>((resolve) => provider?.close(() => resolve()) ?? resolve());
    if (home) removeTempDir(home);
  });

  it("with no search provider, the tool answers the sentence Settings uses and leaves a blocked run", async () => {
    const bot = (await api("POST", "/api/bots")).body.bot;
    const answer = await startResearch(bot, { question: "the river delta" });
    // a route missing from the server's table answers an error here
    expect(answer.isError).toBeFalsy();
    expect(answer.text).toBe(NO_WEB_SEARCH_PROVIDER);
    const runs = (await api("GET", "/api/me/research")).body.runs;
    expect(runs).toEqual([expect.objectContaining({ bot: bot.id, conversation: bot.threadId, status: "blocked", pageId: null, steps: 0 })]);
    expect((await api("DELETE", `/api/me/research/${runs[0].id}`)).status).toBe(200);
    expect(searched).toEqual([]);
  }, 60_000);

  it("with the person's provider, one run, one search in its journal, one private page; a second start keeps the page", async () => {
    const address = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    expect((await api("PUT", "/api/me/web-search", { provider: "searxng", baseUrl: address })).status).toBe(200);
    const bot = (await api("POST", "/api/bots")).body.bot;

    const answer = await startResearch(bot, { question: "the river delta" });
    expect(answer.isError).toBeFalsy();
    expect(searched).toEqual(["the river delta"]);
    expect(answer.text).toContain("https://example.com/delta");

    const listed = (await api("GET", "/api/me/research")).body.runs;
    expect(listed).toEqual([expect.objectContaining({ bot: bot.id, conversation: bot.threadId, status: "running", steps: 1 })]);
    const { id, pageId } = listed[0] as { id: string; pageId: string };
    expect(answer.text).toContain(id);
    expect(answer.text).toContain(pageId);
    const run = (await api("GET", `/api/me/research/${id}`)).body.run;
    expect(run.journal).toEqual([{ kind: "search", query: "the river delta", done: true, results: [
      { title: "Delta facts", address: "https://example.com/delta", excerpt: "a river mouth" },
      { title: "More", address: "https://example.org/other", excerpt: "other text" },
    ] }]);
    // the report is a page of the page store, private, made by this bot in this conversation
    const page = (await api("GET", `/api/pages/${pageId}`)).body;
    expect(JSON.stringify(page)).toContain("Research: the river delta");

    // going further on the same research: the same run, the same page
    const further = await startResearch(bot, { question: "the river delta, its birds", research_id: id });
    expect(further.isError).toBeFalsy();
    const after = (await api("GET", "/api/me/research")).body.runs;
    expect(after).toEqual([expect.objectContaining({ id, pageId, steps: 2, question: "the river delta, its birds" })]);

    // the person stops it and drops it themselves; the page stays
    expect((await api("POST", `/api/me/research/${id}/stop`)).body.run).toMatchObject({ status: "stopped", pageId });
    expect((await api("DELETE", `/api/me/research/${id}`)).status).toBe(200);
    expect((await api("GET", "/api/me/research")).body.runs).toEqual([]);
    expect((await api("GET", `/api/pages/${pageId}`)).status).toBe(200);
  }, 60_000);

  // The owner's choice: a research started from a confidential conversation is
  // allowed, and all of it stays private with that conversation.
  it("from a confidential conversation: allowed, the report stays in the conversation and both go with it", async () => {
    const address = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    expect((await api("PUT", "/api/me/web-search", { provider: "searxng", baseUrl: address })).status).toBe(200);
    const bot = (await api("POST", "/api/bots")).body.bot;
    const opened = await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Private", confidential: true });
    expect(opened.status).toBe(201);
    const threadId = opened.body.task.threadId as string;

    const answer = await startResearch({ id: bot.id, threadId }, { question: "a private matter" });
    expect(answer.isError).toBeFalsy();
    expect(answer.text).toContain("kept with this confidential conversation");
    const [run] = (await api("GET", "/api/me/research")).body.runs as Array<{ id: string; pageId: string; conversation: string }>;
    expect(run).toMatchObject({ conversation: threadId });
    expect((await api("GET", `/api/me/research/${run!.id}`)).body.run).toMatchObject({ conversationOnly: true, question: "a private matter" });
    // the person reads their report; it is never published or shared
    const page = await api("GET", `/api/pages/${run!.pageId}`);
    expect(page.status).toBe(200);
    expect(page.body.page).toMatchObject({ conversationOnly: true, status: "draft", threadId });
    const published = await api("POST", `/api/pages/${run!.pageId}/publish`, { version: 1, access: "org" });
    expect(published.status).toBe(409);
    expect(published.body).toMatchObject({ code: "conversation_only" });
    // an ordinary conversation of the same bot cannot go on with it
    const elsewhere = await startResearch(bot, { question: "tell me more", research_id: run!.id });
    expect(elsewhere.isError).toBe(true);

    // deleting the conversation is the only way to end it: the run and the page go with it
    expect((await api("DELETE", `/api/bots/${bot.id}/tasks/${threadId}`)).status).toBe(200);
    expect((await api("GET", "/api/me/research")).body.runs).toEqual([]);
    expect((await api("GET", `/api/pages/${run!.pageId}`)).status).toBe(404);
  }, 60_000);
});
