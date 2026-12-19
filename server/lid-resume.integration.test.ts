// The lid closes, the cloud place finishes the interrupted turn, and the
// woken device continues the same thread. A different computer leaves the
// work in the cloud. One answer, one copy of the workspace files.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { RequestAuth } from "./auth/request-auth.ts";
import { DesktopBridges } from "./desktop/desktop-bridge.ts";
import { createBridgeAudit, createDesktopBridgeRoutes } from "./desktop/desktop-bridge-routes.ts";
import { DesktopTunnels } from "./desktop/desktop-egress.ts";
import { json, readBody } from "./harness/http.ts";
import { createLidResume, type LidHandoffBundle } from "./lid-resume.ts";
import { PASS } from "./routes/table.ts";
import { connectFakeDesktop, type FakeDesktop } from "./testing/fake-desktop.ts";

const PERSON = "ada";
const SESSION = "sess-ada";
const COMPUTER_A = "11111111-1111-4111-8111-111111111111";
const COMPUTER_B = "22222222-2222-4222-8222-222222222222";
const NOTES = "apples: 2\npears: 2\n";

const bundleFor = (over: { threadId: string; turnId: string; namedComputerId: string }): LidHandoffBundle & { resumeMarker: true } => ({
  version: 1,
  resumeMarker: true,
  threadId: over.threadId,
  turnId: over.turnId,
  botId: "bot-counter",
  personId: PERSON,
  namedComputerId: over.namedComputerId,
  prompt: "Add the two counts in the notes.",
  partialResult: "The notes list 2 and 2, so",
  workspaceFiles: [{ name: "notes.txt", text: NOTES }],
  jobs: [{ id: "add", label: "Add the two counts" }],
});

function findFiles(dir: string, name: string, found: string[] = []): string[] {
  let entries: { name: string; isDirectory: () => boolean }[] = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) findFiles(path, name, found);
    else if (entry.name === name) found.push(path);
  }
  return found;
}

describe("a lid close resumes on the cloud place", () => {
  const root = mkdtempSync(join(tmpdir(), "lid-resume-"));
  const transcript = new Map<string, { role: string; text: string }[]>();
  const lid = createLidResume({
    root,
    cloud: {
      finish(bundle) {
        const notes = bundle.workspaceFiles.find((file) => file.name === "notes.txt")?.text ?? "";
        const total = (notes.match(/\d+/g) ?? []).reduce((sum, item) => sum + Number(item), 0);
        return `${bundle.partialResult.trim()} the total is ${total}.`;
      },
    },
    threads: {
      append(threadId, message) {
        const rows = transcript.get(threadId) ?? [];
        rows.push(message);
        transcript.set(threadId, rows);
      },
      messages(threadId) { return transcript.get(threadId) ?? []; },
    },
  });
  const sessionPerson = (sessionId: string) => sessionId === SESSION ? PERSON : null;
  const bridges = new DesktopBridges(sessionPerson);
  const route = createDesktopBridgeRoutes({
    organization: () => true,
    bridges,
    tunnels: new DesktopTunnels(sessionPerson),
    audit: createBridgeAudit(join(root, "audit.log")),
    workplace: () => ({ place: "computer" }),
    onDesktopWake: async ({ computerId }) => {
      await lid.resumePending();
      lid.wake(computerId);
    },
    onDesktopSleep: async () => { await lid.resumePending(); },
  });
  const auth = { kind: "session", via: "cookie", scopes: ["client"], session: { id: SESSION, principalId: PERSON } } as unknown as RequestAuth;
  let server: ReturnType<typeof createServer>;
  let base = "";

  const answered = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? "/", base || "http://127.0.0.1");
    const path = url.pathname;
    const method = req.method ?? "GET";
    const signedIn = String(req.headers.cookie ?? "").includes(`sid=${SESSION}`);
    if (!signedIn) { json(res, 403, { error: "Sign in first" }); return; }
    const threadId = /^\/api\/threads\/([^/]+)\/(?:messages|answer)$/.exec(path)?.[1];
    if (method === "GET" && path === "/api/threads") { json(res, 200, { ids: [...transcript.keys()] }); return; }
    if (method === "GET" && threadId && path.endsWith("/messages")) {
      json(res, 200, { messages: transcript.get(decodeURIComponent(threadId)) ?? [] });
      return;
    }
    if (method === "POST" && threadId && path.endsWith("/answer")) {
      const body = await readBody(req) as { text?: unknown; computerId?: unknown };
      const result = lid.continueThread({
        threadId: decodeURIComponent(threadId),
        computerId: typeof body?.computerId === "string" ? body.computerId : "",
        text: typeof body?.text === "string" ? body.text : "",
      });
      json(res, result.ok ? 200 : 409, result);
      return;
    }
    const out = await route({ req, res, url, path, method, auth, json, readBody });
    if (out === PASS && !res.headersSent) json(res, 404, { error: "no route" });
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      void answered(req, res).catch((error: unknown) => {
        if (res.headersSent || res.destroyed) return;
        json(res, 500, { error: error instanceof Error ? error.message : "failed" });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  const readThread = async (threadId: string) => {
    const res = await fetch(`${base}/api/threads/${threadId}/messages`, { headers: { cookie: `sid=${SESSION}` } });
    expect(res.status).toBe(200);
    return await res.json() as { messages: { role: string; text: string }[] };
  };

  async function connect(id: string): Promise<FakeDesktop> {
    return connectFakeDesktop({ base, cookie: `sid=${SESSION}`, id, name: "Desk", tunnel: false });
  }

  function writeBundle(bundle: ReturnType<typeof bundleFor>): void {
    writeFileSync(join(root, "inbox", `${bundle.turnId}.json`), JSON.stringify(bundle), { mode: 0o600 });
  }

  it("finishes the interrupted turn in the cloud, then the named computer continues it", async () => {
    const threadId = "thread-fruit";
    const turnId = "turn-fruit";
    transcript.set(threadId, [{ role: "user", text: "Add the two counts in the notes." }]);
    const asleep = await connect(COMPUTER_A);
    writeBundle(bundleFor({ threadId, turnId, namedComputerId: COMPUTER_A }));
    await asleep.close();

    const finished = await readThread(threadId);
    expect(finished.messages.map((message) => message.text)).toEqual([
      "Add the two counts in the notes.",
      "The notes list 2 and 2, so the total is 4.",
    ]);
    expect(lid.placeFor(threadId)).toBe("cloud");
    const whileAsleep = findFiles(root, "notes.txt");
    expect(whileAsleep).toEqual([join(lid.filesDir(turnId)!, "notes.txt")]);
    expect(readFileSync(whileAsleep[0]!, "utf8")).toBe(NOTES);

    writeBundle(bundleFor({ threadId, turnId, namedComputerId: COMPUTER_A }));
    await lid.resumePending();
    expect((await readThread(threadId)).messages.filter((message) => message.role === "bot")).toHaveLength(1);

    const woken = await connect(COMPUTER_A);
    try {
      expect(lid.placeFor(threadId)).toBe("computer");
      const taken = findFiles(root, "notes.txt");
      expect(taken).toHaveLength(1);
      expect(taken[0]).toBe(join(lid.filesDir(turnId)!, "notes.txt"));
      expect(existsSync(join(root, "cloud", turnId, "notes.txt"))).toBe(false);
      expect(readFileSync(taken[0]!, "utf8")).toBe(NOTES);

      const answer = await fetch(`${base}/api/threads/${threadId}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `sid=${SESSION}` },
        body: JSON.stringify({ text: "Thanks, keep going on this same thread.", computerId: COMPUTER_A }),
      });
      expect(answer.status).toBe(200);
      expect(await answer.json()).toMatchObject({ ok: true, threadId, place: "computer" });
      const refused = await fetch(`${base}/api/threads/thread-copy/answer`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `sid=${SESSION}` },
        body: JSON.stringify({ text: "Start a copy.", computerId: COMPUTER_A }),
      });
      expect(refused.status).toBe(409);
      const ids = await (await fetch(`${base}/api/threads`, { headers: { cookie: `sid=${SESSION}` } })).json() as { ids: string[] };
      expect(ids.ids).toEqual([threadId]);
      const continued = await readThread(threadId);
      expect(continued.messages.map((message) => `${message.role}: ${message.text}`)).toEqual([
        "user: Add the two counts in the notes.",
        "bot: The notes list 2 and 2, so the total is 4.",
        "user: Thanks, keep going on this same thread.",
      ]);
      expect(findFiles(root, "notes.txt")).toHaveLength(1);
      console.log(`lid resume ${threadId} place ${lid.placeFor(threadId)} :: ${continued.messages.map((message) => message.text).join(" | ")}`);
    } finally { await woken.close(); }
  }, 20_000);

  it("leaves the work in the cloud when a different computer wakes", async () => {
    const threadId = "thread-other";
    const turnId = "turn-other";
    transcript.set(threadId, [{ role: "user", text: "Add the two counts in the notes." }]);
    writeBundle(bundleFor({ threadId, turnId, namedComputerId: COMPUTER_A }));
    const other = await connect(COMPUTER_B);
    try {
      expect(lid.placeFor(threadId)).toBe("cloud");
      const copies = findFiles(root, "notes.txt").filter((path) => path.includes(turnId));
      expect(copies).toEqual([join(root, "cloud", turnId, "notes.txt")]);
      expect(existsSync(join(root, "computers", COMPUTER_B, turnId, "notes.txt"))).toBe(false);
      const answer = await fetch(`${base}/api/threads/${threadId}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `sid=${SESSION}` },
        body: JSON.stringify({ text: "I am on another computer.", computerId: COMPUTER_B }),
      });
      expect(await answer.json()).toMatchObject({ ok: true, threadId, place: "cloud" });
      const messages = await readThread(threadId);
      expect(messages.messages.filter((message) => message.role === "bot")).toEqual([
        { role: "bot", text: "The notes list 2 and 2, so the total is 4." },
      ]);
      expect(messages.messages.at(-1)).toEqual({ role: "user", text: "I am on another computer." });
      expect(findFiles(root, "notes.txt").filter((path) => path.includes(turnId))).toHaveLength(1);
      console.log(`lid resume ${threadId} stayed in the cloud :: ${messages.messages.map((message) => message.text).join(" | ")}`);
    } finally { await other.close(); }
  }, 20_000);
});
