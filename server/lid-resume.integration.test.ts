// The desktop bridge is the product path: a lid handoff written by the
// lid-close module is claimed for the signed-in person, and only that
// person's named computer takes the workspace back. One copy.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { RequestAuth } from "./auth/request-auth.ts";
import { DesktopBridges } from "./desktop/desktop-bridge.ts";
import { createBridgeAudit, createDesktopBridgeRoutes } from "./desktop/desktop-bridge-routes.ts";
import { DesktopTunnels } from "./desktop/desktop-egress.ts";
import { json, readBody } from "./harness/http.ts";
import {
  LID_BUNDLE_FILE,
  LID_MARKER_FILE,
  listPendingLidHandoffs,
  lidHandoffRoot,
  observeSimulatedDevice,
  writeLidHandoff,
  type DeviceWork,
  type LidHandoffBundle,
  type LidResumeMarker,
} from "./lid-handoff.ts";
import { lidResumeHooks, type LidResumeStore } from "./lid-resume.ts";
import { PASS } from "./routes/table.ts";
import { connectFakeDesktop, type FakeDesktop } from "./testing/fake-desktop.ts";

const PERSON_A = "ada";
const PERSON_B = "bea";
const SESSION_A = "sess-ada";
const SESSION_B = "sess-bea";
const COMPUTER_A = "11111111-1111-4111-8111-111111111111";
const COMPUTER_B = "22222222-2222-4222-8222-222222222222";
const BOT_A = "bot-counter";
const BOT_B = "bot-other";
const NOTES = "apples: 2\npears: 2\n";
const WHEN = () => new Date("2026-04-04T15:00:00.000Z");

interface ThreadRow { botId: string; botOwner: string; threadOwner: string }

function harness(dataDir: string) {
  const threads = new Map<string, ThreadRow>();
  const transcript = new Map<string, { role: string; text: string }[]>();
  const store: LidResumeStore = {
    appendMessage(threadId, message) {
      const rows = transcript.get(threadId) ?? [];
      rows.push({ role: message.role, text: message.text });
      transcript.set(threadId, rows);
    },
    botByThread(threadId) {
      const row = threads.get(threadId);
      return row ? { id: row.botId, ownerPrincipalId: row.botOwner } : null;
    },
    taskByThread(_botId, threadId) {
      const row = threads.get(threadId);
      return row ? { ownerPrincipalId: row.threadOwner } : undefined;
    },
  };
  const people: Record<string, string> = { [SESSION_A]: PERSON_A, [SESSION_B]: PERSON_B };
  const bridges = new DesktopBridges((sessionId) => people[sessionId] ?? null);
  const route = createDesktopBridgeRoutes({
    organization: () => true,
    bridges,
    tunnels: new DesktopTunnels((sessionId) => people[sessionId] ?? null),
    audit: createBridgeAudit(join(dataDir, "audit.log")),
    workplace: () => ({ place: "computer" }),
    ...lidResumeHooks(dataDir, store),
  });
  return { threads, transcript, route, people };
}

function own(threads: Map<string, ThreadRow>, threadId: string, person: string, botId: string, botOwner = person): void {
  threads.set(threadId, { botId, botOwner, threadOwner: person });
}

function closeLid(dataDir: string, computerId: string, work: DeviceWork): void {
  const wrote = observeSimulatedDevice(
    { computerId, lid: "closed", work },
    "open",
    lidHandoffRoot(dataDir),
    WHEN,
  );
  expect(wrote.wrote).toBe(true);
}

function handoffFile(dataDir: string, computerId: string, turnId: string, path: string): string {
  return join(lidHandoffRoot(dataDir), computerId, turnId, "workspace", ...path.split("/"));
}

function deskFile(dataDir: string, botId: string, threadId: string, path: string): string {
  return join(dataDir, "task-workspaces", botId, threadId, ...path.split("/"));
}

describe("a closed lid is read from the handoff the product already writes", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "lid-resume-"));
  const { threads, transcript, route, people } = harness(dataDir);
  let server: ReturnType<typeof createServer>;
  let base = "";

  const answered = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? "/", base || "http://127.0.0.1");
    const cookie = String(req.headers.cookie ?? "");
    const sessionId = /(?:^|;\s*)sid=([^;]+)/.exec(cookie)?.[1] ?? "";
    const person = people[sessionId];
    if (!person) { json(res, 403, { error: "Sign in first" }); return; }
    const auth = { kind: "session", via: "cookie", scopes: ["client"], session: { id: sessionId, principalId: person } } as unknown as RequestAuth;
    const out = await route({ req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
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
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function connect(id: string, session: string): Promise<FakeDesktop> {
    return connectFakeDesktop({ base, cookie: `sid=${session}`, id, name: "Desk", tunnel: false });
  }

  async function disconnect(desk: FakeDesktop, session: string): Promise<number> {
    const res = await fetch(`${base}/api/desktop-bridge/${desk.id}/disconnect`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `sid=${session}`, "x-sagax-bridge-secret": desk.secret },
      body: "{}",
    });
    await desk.close();
    return res.status;
  }

  function texts(threadId: string): string[] {
    return (transcript.get(threadId) ?? []).map((message) => message.text);
  }

  it("keeps the workspace in the cloud until the named computer wakes, then moves it once", async () => {
    const threadId = "thread-fruit";
    const turnId = "turn-fruit";
    own(threads, threadId, PERSON_A, BOT_A);
    const asleep = await connect(COMPUTER_A, SESSION_A);
    closeLid(dataDir, COMPUTER_A, {
      turnId,
      threadId,
      partialResult: "The notes list 2 and 2, so",
      workspaceFiles: [{ path: "notes/counts.txt", text: NOTES }],
      jobQueue: [{ id: "add", kind: "turn", summary: "Add the two counts" }],
    });
    expect(listPendingLidHandoffs(lidHandoffRoot(dataDir))).toContain(join(lidHandoffRoot(dataDir), COMPUTER_A, turnId));
    expect(await disconnect(asleep, SESSION_A)).toBe(200);

    const held = handoffFile(dataDir, COMPUTER_A, turnId, "notes/counts.txt");
    const taken = deskFile(dataDir, BOT_A, threadId, "notes/counts.txt");
    expect(existsSync(held)).toBe(true);
    expect(readFileSync(held, "utf8")).toBe(NOTES);
    expect(existsSync(taken)).toBe(false);
    expect(texts(threadId)).toEqual([]);

    const woken = await connect(COMPUTER_A, SESSION_A);
    try {
      expect(existsSync(taken)).toBe(true);
      expect(readFileSync(taken, "utf8")).toBe(NOTES);
      expect(existsSync(held)).toBe(false);
      expect(texts(threadId)).toEqual([]);
    } finally {
      expect(await disconnect(woken, SESSION_A)).toBe(200);
    }

    const again = await connect(COMPUTER_A, SESSION_A);
    try {
      expect(existsSync(taken)).toBe(true);
      expect(existsSync(held)).toBe(false);
      expect(texts(threadId)).toEqual([]);
    } finally { await again.close(); }
  }, 20_000);

  it("leaves the workspace in the cloud when a different computer of the same person wakes", async () => {
    const threadId = "thread-other";
    const turnId = "turn-other";
    own(threads, threadId, PERSON_A, BOT_A);
    closeLid(dataDir, COMPUTER_A, {
      turnId,
      threadId,
      partialResult: "Still drafting",
      workspaceFiles: [{ path: "notes/counts.txt", text: NOTES }],
      jobQueue: [],
    });
    const other = await connect(COMPUTER_B, SESSION_A);
    try {
      expect(existsSync(handoffFile(dataDir, COMPUTER_A, turnId, "notes/counts.txt"))).toBe(true);
      expect(existsSync(deskFile(dataDir, BOT_A, threadId, "notes/counts.txt"))).toBe(false);
      expect(texts(threadId)).toEqual([]);
    } finally { await other.close(); }
  }, 20_000);

  it("does not publish another person's bundle or move it", async () => {
    const threadId = "thread-bea";
    const turnId = "turn-bea";
    own(threads, threadId, PERSON_B, BOT_B);
    closeLid(dataDir, COMPUTER_B, {
      turnId,
      threadId,
      partialResult: "Bea was writing",
      workspaceFiles: [{ path: "notes/counts.txt", text: NOTES }],
      jobQueue: [{ id: "job-bea", kind: "turn", summary: "Finish Bea note" }],
    });
    const ada = await connect(COMPUTER_A, SESSION_A);
    try {
      expect(texts(threadId)).toEqual([]);
      expect(existsSync(handoffFile(dataDir, COMPUTER_B, turnId, "notes/counts.txt"))).toBe(true);
      expect(existsSync(deskFile(dataDir, BOT_B, threadId, "notes/counts.txt"))).toBe(false);
    } finally { await ada.close(); }
  }, 20_000);

  it("refuses a bundle that names another person's thread or computer", async () => {
    const theirs = "thread-stolen";
    const ours = "thread-named-other";
    own(threads, theirs, PERSON_B, BOT_B);
    own(threads, ours, PERSON_A, BOT_A);
    closeLid(dataDir, COMPUTER_A, {
      turnId: "turn-stolen",
      threadId: theirs,
      partialResult: "Not ada",
      workspaceFiles: [{ path: "secret-note.txt", text: "bea only\n" }],
      jobQueue: [],
    });
    const renamed = writeLidHandoff({
      computerId: COMPUTER_A,
      work: {
        turnId: "turn-renamed",
        threadId: ours,
        partialResult: "Names the other computer",
        workspaceFiles: [{ path: "stay.txt", text: "stay\n" }],
        jobQueue: [],
      },
      handoffRoot: lidHandoffRoot(dataDir),
      now: WHEN,
    });
    const bundle = JSON.parse(readFileSync(join(renamed.directory, LID_BUNDLE_FILE), "utf8")) as LidHandoffBundle;
    const marker = JSON.parse(readFileSync(join(renamed.directory, LID_MARKER_FILE), "utf8")) as LidResumeMarker;
    bundle.computerId = COMPUTER_B;
    marker.computerId = COMPUTER_B;
    writeFileSync(join(renamed.directory, LID_BUNDLE_FILE), `${JSON.stringify(bundle)}\n`);
    writeFileSync(join(renamed.directory, LID_MARKER_FILE), `${JSON.stringify(marker)}\n`);

    const ada = await connect(COMPUTER_A, SESSION_A);
    try {
      expect(texts(theirs)).toEqual([]);
      expect(existsSync(handoffFile(dataDir, COMPUTER_A, "turn-stolen", "secret-note.txt"))).toBe(true);
      expect(existsSync(deskFile(dataDir, BOT_B, theirs, "secret-note.txt"))).toBe(false);
      expect(existsSync(handoffFile(dataDir, COMPUTER_A, "turn-renamed", "stay.txt"))).toBe(true);
      expect(existsSync(deskFile(dataDir, BOT_A, ours, "stay.txt"))).toBe(false);
      expect(texts(ours).join(" ")).toContain("Nothing was moved.");
      expect(texts(theirs).join(" ")).not.toContain("Nothing was moved.");
    } finally { await ada.close(); }
  }, 20_000);

  it("refuses a bundle whose bot belongs to someone else", async () => {
    const threadId = "thread-shared-bot";
    const turnId = "turn-shared-bot";
    own(threads, threadId, PERSON_A, BOT_B, PERSON_B);
    closeLid(dataDir, COMPUTER_A, {
      turnId,
      threadId,
      partialResult: "On a shared bot",
      workspaceFiles: [{ path: "shared.txt", text: "shared\n" }],
      jobQueue: [],
    });
    const ada = await connect(COMPUTER_A, SESSION_A);
    try {
      expect(existsSync(handoffFile(dataDir, COMPUTER_A, turnId, "shared.txt"))).toBe(true);
      expect(existsSync(deskFile(dataDir, BOT_B, threadId, "shared.txt"))).toBe(false);
      expect(texts(threadId).join(" ")).toContain("Nothing was moved.");
    } finally { await ada.close(); }
  }, 20_000);

  it("tells the owner when the marker and the bundle disagree, and still connects", async () => {
    const threadId = "thread-tamper";
    const turnId = "turn-tamper";
    const foreign = "thread-tamper-foreign";
    own(threads, threadId, PERSON_A, BOT_A);
    own(threads, foreign, PERSON_B, BOT_B);
    const written = writeLidHandoff({
      computerId: COMPUTER_A,
      work: {
        turnId,
        threadId,
        partialResult: "Marker and bundle",
        workspaceFiles: [{ path: "notes/counts.txt", text: NOTES }],
        jobQueue: [],
      },
      handoffRoot: lidHandoffRoot(dataDir),
      now: WHEN,
    });
    const bundle = JSON.parse(readFileSync(join(written.directory, LID_BUNDLE_FILE), "utf8")) as LidHandoffBundle;
    bundle.threadId = foreign;
    writeFileSync(join(written.directory, LID_BUNDLE_FILE), `${JSON.stringify(bundle)}\n`);

    const ada = await connect(COMPUTER_A, SESSION_A);
    try {
      expect(texts(threadId)).toEqual(["This lid handoff could not be read. Nothing was moved."]);
      expect(texts(foreign)).toEqual([]);
      expect(existsSync(handoffFile(dataDir, COMPUTER_A, turnId, "notes/counts.txt"))).toBe(true);
      expect(existsSync(deskFile(dataDir, BOT_A, threadId, "notes/counts.txt"))).toBe(false);
    } finally {
      expect(await disconnect(ada, SESSION_A)).toBe(200);
    }
    expect(texts(threadId)).toEqual(["This lid handoff could not be read. Nothing was moved."]);
  }, 20_000);

  it("moves a nested workspace with more files and jobs than any old cap", async () => {
    const threadId = "thread-wide";
    const turnId = "turn-wide";
    own(threads, threadId, PERSON_A, BOT_A);
    const workspaceFiles = Array.from({ length: 21 }, (_, index) => ({
      path: index === 20 ? "notes/deep/last.txt" : `file-${index}.txt`,
      text: `body ${index}\n`,
    }));
    const jobQueue = Array.from({ length: 21 }, (_, index) => ({
      id: `job-${index}`,
      kind: "turn",
      summary: `step ${index}`,
    }));
    closeLid(dataDir, COMPUTER_A, {
      turnId,
      threadId,
      partialResult: "x".repeat(20_001),
      workspaceFiles,
      jobQueue,
    });
    const woken = await connect(COMPUTER_A, SESSION_A);
    try {
      for (const file of workspaceFiles) {
        expect(existsSync(deskFile(dataDir, BOT_A, threadId, file.path))).toBe(true);
        expect(readFileSync(deskFile(dataDir, BOT_A, threadId, file.path), "utf8")).toBe(file.text);
        expect(existsSync(handoffFile(dataDir, COMPUTER_A, turnId, file.path))).toBe(false);
      }
      expect(texts(threadId)).toEqual([]);
    } finally { await woken.close(); }
  }, 20_000);

  it("keeps the first turn after more than two hundred, and a second pass does not move it again", async () => {
    for (let index = 0; index < 201; index += 1) {
      const threadId = `thread-many-${index}`;
      const turnId = `turn-many-${index}`;
      own(threads, threadId, PERSON_A, BOT_A);
      writeLidHandoff({
        computerId: COMPUTER_A,
        work: {
          turnId,
          threadId,
          partialResult: `partial ${index}`,
          workspaceFiles: [{ path: "one.txt", text: `n${index}\n` }],
          jobQueue: [],
        },
        handoffRoot: lidHandoffRoot(dataDir),
        now: WHEN,
      });
    }
    const woken = await connect(COMPUTER_A, SESSION_A);
    const first = deskFile(dataDir, BOT_A, "thread-many-0", "one.txt");
    const last = deskFile(dataDir, BOT_A, "thread-many-200", "one.txt");
    try {
      expect(readFileSync(first, "utf8")).toBe("n0\n");
      expect(readFileSync(last, "utf8")).toBe("n200\n");
      expect(existsSync(handoffFile(dataDir, COMPUTER_A, "turn-many-0", "one.txt"))).toBe(false);
    } finally {
      expect(await disconnect(woken, SESSION_A)).toBe(200);
    }
    expect(existsSync(first)).toBe(true);
    expect(existsSync(handoffFile(dataDir, COMPUTER_A, "turn-many-0", "one.txt"))).toBe(false);
    expect(texts("thread-many-0")).toEqual([]);
  }, 60_000);
});

describe("a handoff error never refuses the desktop connection", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "lid-resume-throw-"));
  const people: Record<string, string> = { [SESSION_A]: PERSON_A };
  const bridges = new DesktopBridges((sessionId) => people[sessionId] ?? null);
  const route = createDesktopBridgeRoutes({
    organization: () => true,
    bridges,
    tunnels: new DesktopTunnels((sessionId) => people[sessionId] ?? null),
    audit: createBridgeAudit(join(dataDir, "audit.log")),
    workplace: () => ({ place: "computer" }),
    onDesktopWake: () => { throw new Error("disk full"); },
    onDesktopSleep: () => { throw new Error("disk full"); },
  });
  let server: ReturnType<typeof createServer>;
  let base = "";

  beforeAll(async () => {
    server = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? "/", base || "http://127.0.0.1");
        const auth = { kind: "session", via: "cookie", scopes: ["client"], session: { id: SESSION_A, principalId: PERSON_A } } as unknown as RequestAuth;
        const out = await route({ req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
        if (out === PASS && !res.headersSent) json(res, 404, { error: "no route" });
      })().catch((error: unknown) => {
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
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("connects and disconnects when the handoff hook throws", async () => {
    const desk = await connectFakeDesktop({ base, cookie: `sid=${SESSION_A}`, id: COMPUTER_A, name: "Desk", tunnel: false });
    const res = await fetch(`${base}/api/desktop-bridge/${desk.id}/disconnect`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `sid=${SESSION_A}`, "x-sagax-bridge-secret": desk.secret },
      body: "{}",
    });
    expect(res.status).toBe(200);
    await desk.close();
  }, 20_000);
});

describe("a workspace that cannot be written is reported on the thread", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "lid-resume-block-"));
  const { threads, transcript, route } = harness(dataDir);
  let server: ReturnType<typeof createServer>;
  let base = "";

  beforeAll(async () => {
    writeFileSync(join(dataDir, "task-workspaces"), "not a directory\n");
    server = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? "/", base || "http://127.0.0.1");
        const auth = { kind: "session", via: "cookie", scopes: ["client"], session: { id: SESSION_A, principalId: PERSON_A } } as unknown as RequestAuth;
        const out = await route({ req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
        if (out === PASS && !res.headersSent) json(res, 404, { error: "no route" });
      })().catch((error: unknown) => {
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
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("tells the person and leaves the handoff in place", async () => {
    const threadId = "thread-blocked";
    const turnId = "turn-blocked";
    own(threads, threadId, PERSON_A, BOT_A);
    closeLid(dataDir, COMPUTER_A, {
      turnId,
      threadId,
      partialResult: "Could not land",
      workspaceFiles: [{ path: "notes/counts.txt", text: NOTES }],
      jobQueue: [],
    });
    const woken = await connectFakeDesktop({ base, cookie: `sid=${SESSION_A}`, id: COMPUTER_A, name: "Desk", tunnel: false });
    try {
      expect(transcript.get(threadId)?.map((message) => message.text)).toEqual([
        "This lid handoff could not be read. Nothing was moved.",
      ]);
      expect(existsSync(handoffFile(dataDir, COMPUTER_A, turnId, "notes/counts.txt"))).toBe(true);
    } finally { await woken.close(); }
  }, 20_000);
});
