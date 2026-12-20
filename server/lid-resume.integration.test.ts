// A lid handoff written on the server goes back to the computer it names,
// through the desktop bridge, each file checked by its hash once it is on
// that computer.
//
// Why these tests changed: the earlier ones pinned a move from one server
// folder to another (task-workspaces/<bot>/<thread>) and called that "the
// computer". The owner's decision is that the files are copied to the
// computer itself through the bridge, with the hash check of the copy
// between computers. So every test now reads the files where the computer
// keeps them, and none reads a server folder as proof of a return.
//
// The read side goes through the real bridge routes: a fake desktop app
// signs in, connects, polls and answers over HTTP, and it runs the desktop
// app's own file code (electron/desktop-bridge.mjs) over a temp home folder.
// The write side has no trigger in the product yet (no lid signal reaches
// the server), so the bundle is written by the lid module's own simulated
// device, the same entry the lid module's tests use.
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { executeBridgeOperation } from "../electron/desktop-bridge.mjs";
import type { RequestAuth } from "./auth/request-auth.ts";
import { DesktopBridges } from "./desktop/desktop-bridge.ts";
import { createBridgeAudit, createDesktopBridgeRoutes } from "./desktop/desktop-bridge-routes.ts";
import { DesktopTunnels } from "./desktop/desktop-egress.ts";
import { json, readBody } from "./harness/http.ts";
import { LID_BUNDLE_FILE, lidHandoffRoot, observeSimulatedDevice, type DeviceWork, type LidHandoffBundle } from "./lid-handoff.ts";
import { LID_RESUME_STATE_FILE, LID_RETURN_FILE, lidResumeHooks, type LidResumeStore, type ReturnedTurn } from "./lid-resume.ts";
import { PASS } from "./routes/table.ts";
import { connectFakeDesktop, type FakeDesktop } from "./testing/fake-desktop.ts";

const PERSON_A = "ada";
const PERSON_B = "bea";
const SESSION_A = "sess-ada";
const SESSION_B = "sess-bea";
const COMPUTER_A = "11111111-1111-4111-8111-111111111111";
const COMPUTER_B = "22222222-2222-4222-8222-222222222222";
const BOT_A = "bot-counter";
const NOTES = "apples: 2\npears: 2\n";
const WHEN = () => new Date("2026-04-04T15:00:00.000Z");
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

type Operation = Record<string, unknown> & { action: string };
interface ThreadRow { botId: string; botOwner: string; threadOwner: string }

const dataDir = mkdtempSync(join(tmpdir(), "lid-return-"));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "lid-return-homes-")));
const threads = new Map<string, ThreadRow>();
const transcript = new Map<string, string[]>();
const people: Record<string, string> = { [SESSION_A]: PERSON_A, [SESSION_B]: PERSON_B };
const store: LidResumeStore = {
  appendMessage(threadId, message) { transcript.set(threadId, [...(transcript.get(threadId) ?? []), message.text]); },
  botByThread(threadId) {
    const row = threads.get(threadId);
    return row ? { id: row.botId, ownerPrincipalId: row.botOwner } : null;
  },
  taskByThread(_botId, threadId) {
    const row = threads.get(threadId);
    return row ? { ownerPrincipalId: row.threadOwner } : undefined;
  },
};
const bridges = new DesktopBridges((sessionId) => people[sessionId] ?? null);
const route = createDesktopBridgeRoutes({
  organization: () => true,
  bridges,
  tunnels: new DesktopTunnels((sessionId) => people[sessionId] ?? null),
  audit: createBridgeAudit(join(dataDir, "audit.log")),
  workplace: () => ({ place: "computer" }),
  ...lidResumeHooks(dataDir, store, bridges),
});
let server: ReturnType<typeof createServer>;
let base = "";

async function answered(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", base || "http://127.0.0.1");
  const sessionId = /(?:^|;\s*)sid=([^;]+)/.exec(String(req.headers.cookie ?? ""))?.[1] ?? "";
  const person = people[sessionId];
  if (!person) { json(res, 403, { error: "Sign in first" }); return; }
  const auth = { kind: "session", via: "cookie", scopes: ["client"], session: { id: sessionId, principalId: person } } as unknown as RequestAuth;
  const out = await route({ req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
  if (out === PASS && !res.headersSent) json(res, 404, { error: "no route" });
}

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
  rmSync(scratch, { recursive: true, force: true });
});

// Every test starts with no handoff waiting: one left by an earlier test
// would be tried again by the next computer that connects.
afterEach(() => { rmSync(lidHandoffRoot(dataDir), { recursive: true, force: true }); });

let homes = 0;
/** A computer's home folder. `.ssh` stands for what the desktop app protects. */
function newHome(): string {
  const home = join(scratch, `home-${homes += 1}`);
  mkdirSync(join(home, ".ssh"), { recursive: true });
  return home;
}

/** The desktop app's own answer to one operation, over `home`. */
function desktopCode(home: string, protectedPaths: string[] = []) {
  const deps = { home, attachmentsDir: join(home, "tmp", "attachments"), protectedPaths: [join(home, ".ssh"), ...protectedPaths], appDataPaths: [] };
  return (operation: Operation) => executeBridgeOperation(operation, deps, new AbortController().signal) as Promise<unknown>;
}

async function connect(id: string, session: string, handle: (operation: Operation) => unknown): Promise<FakeDesktop> {
  return connectFakeDesktop({ base, cookie: `sid=${session}`, id, name: `Desk ${id.slice(0, 4)}`, tunnel: false, handle });
}

function own(threadId: string, person: string, botId = BOT_A, botOwner = person): void {
  threads.set(threadId, { botId, botOwner, threadOwner: person });
}

function closeLid(computerId: string, work: Pick<DeviceWork, "turnId" | "threadId" | "workspaceFiles">): string {
  const wrote = observeSimulatedDevice(
    { computerId, lid: "closed", work: { partialResult: "Still drafting", jobQueue: [], ...work } },
    "open",
    lidHandoffRoot(dataDir),
    WHEN,
  );
  expect(wrote.wrote).toBe(true);
  return wrote.directory!;
}

const texts = (threadId: string) => transcript.get(threadId) ?? [];
const onComputer = (home: string, threadId: string, path: string) => join(home, "Sagax", "returned", threadId, ...path.split("/"));
const writes = (desk: FakeDesktop) => desk.operations.filter((operation) => operation.action === "write_file").map((operation) => String(operation.path));

function returnedTurn(computerId: string, turnId: string): ReturnedTurn | undefined {
  try {
    const state = JSON.parse(readFileSync(join(dataDir, LID_RESUME_STATE_FILE), "utf8")) as { turns: Record<string, ReturnedTurn> };
    return state.turns[`${computerId}/${turnId}`];
  } catch { return undefined; }
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Long enough for a return that had something to do to have started. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

describe("the files of a closed lid go back to the computer through the bridge", () => {
  it("copies every file to the computer, proves each by its hash, then records the return and removes the handoff", async () => {
    const threadId = "thread-fruit";
    const turnId = "turn-fruit";
    const files = [
      { path: "notes/counts.txt", text: NOTES },
      { path: "notes/deep/more.md", text: "# Café\n\nnaïve résumé\n" },
      { path: "empty.txt", text: "" },
      { path: "big.txt", text: "0123456789abcdef".repeat(20_000) },
    ];
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: files });
    const home = newHome();
    const desk = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => texts(threadId).length === 1, "the return message");
      for (const file of files) expect(readFileSync(onComputer(home, threadId, file.path), "utf8")).toBe(file.text);
      expect(texts(threadId)[0]).toBe(
        `Your computer is back. The files kept on the server while its lid was closed were copied to ~/Sagax/returned/${threadId} on your computer, each checked by its hash there: notes/counts.txt, notes/deep/more.md, empty.txt, big.txt.`,
      );
      await until(() => !existsSync(directory), "the handoff folder to be removed");
      const row = returnedTurn(COMPUTER_A, turnId);
      expect(row).toMatchObject({ person: PERSON_A, computerId: COMPUTER_A, turnId, threadId, botId: BOT_A, place: "computer" });
      expect(row?.files).toEqual(files.map((file) => ({ path: file.path, bytes: Buffer.byteLength(file.text), sha256: sha(file.text) })));
      // Nothing was moved into a server folder and called the computer.
      expect(existsSync(join(dataDir, "task-workspaces"))).toBe(false);
    } finally { await desk.close(); }

    // The state file is lost after a good return: the next connection finds
    // no handoff, copies nothing and says nothing.
    unlinkSync(join(dataDir, LID_RESUME_STATE_FILE));
    const again = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await settle();
      expect(again.operations).toEqual([]);
      expect(texts(threadId)).toHaveLength(1);
    } finally { await again.close(); }
  }, 40_000);

  // The earlier version of this test proved that no count cap dropped a
  // bundle on the server move. The move is gone; the same proof now reads
  // the computer: more files and folders than any old cap all arrive.
  it("returns a nested workspace with more files than any old cap", async () => {
    const threadId = "thread-many";
    const turnId = "turn-many";
    const files = Array.from({ length: 45 }, (_, index) => ({ path: `set-${index % 5}/part ${index}/file-${index}.txt`, text: `line ${index}\n` }));
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: files });
    const home = newHome();
    const desk = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => returnedTurn(COMPUTER_A, turnId) !== undefined, "the recorded return");
      for (const file of files) expect(readFileSync(onComputer(home, threadId, file.path), "utf8")).toBe(file.text);
      expect(returnedTurn(COMPUTER_A, turnId)?.files.map((file) => file.sha256)).toEqual(files.map((file) => sha(file.text)));
      expect(texts(threadId)).toHaveLength(1);
      await until(() => !existsSync(directory), "the handoff folder to be removed");
    } finally { await desk.close(); }
  }, 60_000);

  it("says which files are on the computer and which are not, then picks up only what is left", async () => {
    const threadId = "thread-partial";
    const turnId = "turn-partial";
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, {
      turnId, threadId,
      workspaceFiles: [{ path: "a.txt", text: "first\n" }, { path: "b.txt", text: "second\n" }, { path: "c.txt", text: "third\n" }],
    });
    const home = newHome();
    // b.txt cannot land: a folder of that name already stands on the computer.
    mkdirSync(onComputer(home, threadId, "b.txt"), { recursive: true });
    const first = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => texts(threadId).length === 1, "the partial message");
      expect(readFileSync(onComputer(home, threadId, "a.txt"), "utf8")).toBe("first\n");
      expect(readFileSync(onComputer(home, threadId, "c.txt"), "utf8")).toBe("third\n");
      expect(texts(threadId)[0]).toBe(
        `Copied to ~/Sagax/returned/${threadId} on your computer and checked by hash there: a.txt, c.txt. Still on the server, not copied: b.txt (Writing b.txt on the computer was refused: ~/Sagax/returned/${threadId}/b.txt is a folder on the computer). The next time this computer connects, the copy picks up what is left.`,
      );
      // Not every file has its proof: the turn is not recorded on the computer.
      expect(returnedTurn(COMPUTER_A, turnId)).toBeUndefined();
      expect(existsSync(join(directory, "workspace", "b.txt"))).toBe(true);
      const kept = JSON.parse(readFileSync(join(directory, LID_RETURN_FILE), "utf8")) as { returned: Array<{ path: string }> };
      expect(kept.returned.map((file) => file.path)).toEqual(["a.txt", "c.txt"]);
    } finally { await first.close(); }

    // Nothing changed on the computer: the same words are not posted again.
    const same = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      // The four folders from the home folder down to b.txt are listed, then it is refused again.
      await until(() => same.operations.length === 4, "the second try");
      await settle();
      expect(writes(same)).toEqual([]);
      expect(texts(threadId)).toHaveLength(1);
    } finally { await same.close(); }

    rmSync(onComputer(home, threadId, "b.txt"), { recursive: true });
    const second = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => texts(threadId).length === 2, "the final message");
      expect(readFileSync(onComputer(home, threadId, "b.txt"), "utf8")).toBe("second\n");
      // Only what was left crossed the bridge again.
      expect(writes(second)).toEqual([`~/Sagax/returned/${threadId}/b.txt`]);
      expect(texts(threadId)[1]).toContain("each checked by its hash there: a.txt, c.txt, b.txt.");
      await until(() => !existsSync(directory), "the handoff folder to be removed");
      expect(returnedTurn(COMPUTER_A, turnId)?.files.map((file) => file.path)).toEqual(["a.txt", "c.txt", "b.txt"]);
    } finally { await second.close(); }
  }, 40_000);

  it("does not call a file returned when the hash read back from the computer differs", async () => {
    const threadId = "thread-hash";
    const turnId = "turn-hash";
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: [{ path: "report.txt", text: "the real report\n" }] });
    const home = newHome();
    const real = desktopCode(home);
    // A computer that stores something else than what it was sent.
    const corrupting = (operation: Operation) => real(operation.action === "write_file"
      ? { ...operation, content: Buffer.from("something else\n").toString("base64") }
      : operation);
    const bad = await connect(COMPUTER_A, SESSION_A, corrupting);
    try {
      await until(() => texts(threadId).length === 1, "the mismatch message");
      expect(texts(threadId)[0]).toContain("Nothing was copied to ~/Sagax/returned/thread-hash on your computer.");
      expect(texts(threadId)[0]).toContain(`Hash mismatch for report.txt: the copy landed as ${sha("something else\n")}, not ${sha("the real report\n")}`);
      expect(returnedTurn(COMPUTER_A, turnId)).toBeUndefined();
      expect(existsSync(join(directory, "workspace", "report.txt"))).toBe(true);
    } finally { await bad.close(); }

    // The next connection overwrites the wrong file under the hash it read there.
    const good = await connect(COMPUTER_A, SESSION_A, real);
    try {
      await until(() => texts(threadId).length === 2, "the return message");
      expect(readFileSync(onComputer(home, threadId, "report.txt"), "utf8")).toBe("the real report\n");
      expect(returnedTurn(COMPUTER_A, turnId)?.files).toEqual([{ path: "report.txt", bytes: 16, sha256: sha("the real report\n") }]);
    } finally { await good.close(); }
  }, 40_000);
});

describe("no file is written through a link or outside the destination folder", () => {
  it("refuses a link on the computer at the file, at a folder above it and at the destination itself", async () => {
    const threadId = "thread-link";
    const turnId = "turn-link";
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, {
      turnId, threadId,
      workspaceFiles: [{ path: "notes/planted.txt", text: "planted\n" }, { path: "direct.txt", text: "direct\n" }, { path: "ok.txt", text: "fine\n" }],
    });
    const home = newHome();
    const outside = join(scratch, "outside-link");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "target.txt"), "untouched\n");
    mkdirSync(onComputer(home, threadId, "."), { recursive: true });
    symlinkSync(outside, onComputer(home, threadId, "notes"));
    symlinkSync(join(outside, "target.txt"), onComputer(home, threadId, "direct.txt"));
    const desk = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => texts(threadId).length === 1, "the link message");
      expect(existsSync(join(outside, "planted.txt"))).toBe(false);
      expect(readFileSync(join(outside, "target.txt"), "utf8")).toBe("untouched\n");
      expect(readFileSync(onComputer(home, threadId, "ok.txt"), "utf8")).toBe("fine\n");
      expect(writes(desk)).toEqual([`~/Sagax/returned/${threadId}/ok.txt`]);
      expect(texts(threadId)[0]).toContain("checked by hash there: ok.txt.");
      expect(texts(threadId)[0]).toContain(`~/Sagax/returned/${threadId}/notes is a link on the computer. Nothing is written through a link`);
      expect(texts(threadId)[0]).toContain(`~/Sagax/returned/${threadId}/direct.txt is a link on the computer. Nothing is written through a link`);
      expect(returnedTurn(COMPUTER_A, turnId)).toBeUndefined();
      expect(existsSync(directory)).toBe(true);
    } finally { await desk.close(); }

    // The whole destination is a link to somewhere else: nothing is written at all.
    const elsewhere = newHome();
    mkdirSync(join(elsewhere, "Sagax"), { recursive: true });
    symlinkSync(outside, join(elsewhere, "Sagax", "returned"));
    const linked = await connect(COMPUTER_A, SESSION_A, desktopCode(elsewhere));
    try {
      await until(() => texts(threadId).length === 2, "the second link message");
      expect(writes(linked)).toEqual([]);
      expect(existsSync(join(outside, threadId))).toBe(false);
      expect(texts(threadId)[1]).toContain("~/Sagax/returned is a link on the computer. Nothing is written through a link");
    } finally { await linked.close(); }
  }, 40_000);

  it("leaves a path the computer protects to the computer's own refusal", async () => {
    const threadId = "thread-protected";
    const turnId = "turn-protected";
    own(threadId, PERSON_A);
    closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: [{ path: "key.txt", text: "not a key\n" }] });
    const home = newHome();
    // The desktop app protects a folder that exists; one that does not exist yet protects nothing.
    mkdirSync(onComputer(home, threadId, "."), { recursive: true });
    const desk = await connect(COMPUTER_A, SESSION_A, desktopCode(home, [onComputer(home, threadId, ".")]));
    try {
      await until(() => texts(threadId).length === 1, "the refusal message");
      expect(texts(threadId)[0]).toContain("Nothing was copied to");
      expect(texts(threadId)[0]).toContain("cannot be accessed");
      expect(existsSync(onComputer(home, threadId, "key.txt"))).toBe(false);
      expect(returnedTurn(COMPUTER_A, turnId)).toBeUndefined();
    } finally { await desk.close(); }
  }, 40_000);

  it("does not read a handoff file through a link on the server", async () => {
    const threadId = "thread-server-link";
    const turnId = "turn-server-link";
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: [{ path: "notes/a.txt", text: "12345\n" }, { path: "b.txt", text: "kept\n" }] });
    const secret = join(scratch, "server-secret");
    mkdirSync(secret, { recursive: true });
    // Same size as the bundle recorded, so only the link check can refuse it.
    writeFileSync(join(secret, "a.txt"), "SECRT\n");
    rmSync(join(directory, "workspace", "notes"), { recursive: true });
    symlinkSync(secret, join(directory, "workspace", "notes"));
    const home = newHome();
    const desk = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => texts(threadId).length === 1, "the server link message");
      expect(existsSync(onComputer(home, threadId, "notes/a.txt"))).toBe(false);
      expect(readFileSync(onComputer(home, threadId, "b.txt"), "utf8")).toBe("kept\n");
      expect(texts(threadId)[0]).toContain("notes/a.txt (a link stands in its path on the server, and no link is followed)");
      expect(JSON.stringify(desk.operations)).not.toContain(Buffer.from("SECRT\n").toString("base64"));
    } finally { await desk.close(); }
  }, 40_000);
});

describe("only the person's own named computer takes the files", () => {
  it("gives nothing to another person's computer, even one that registers under the same id", async () => {
    const threadId = "thread-private";
    const turnId = "turn-private";
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: [{ path: "notes/counts.txt", text: NOTES }] });
    const home = newHome();
    const stranger = await connect(COMPUTER_A, SESSION_B, desktopCode(home));
    try {
      await settle();
      expect(stranger.operations).toEqual([]);
      expect(existsSync(join(home, "Sagax"))).toBe(false);
      expect(texts(threadId)).toEqual([]);
      expect(existsSync(join(directory, "workspace", "notes", "counts.txt"))).toBe(true);
      expect(existsSync(join(directory, LID_RETURN_FILE))).toBe(false);
    } finally { await stranger.close(); }

    // Another computer of the same person is not the one the turn named.
    const otherHome = newHome();
    const other = await connect(COMPUTER_B, SESSION_A, desktopCode(otherHome));
    try {
      await settle();
      expect(other.operations).toEqual([]);
      expect(texts(threadId)).toEqual([]);
      expect(existsSync(join(directory, "workspace", "notes", "counts.txt"))).toBe(true);
    } finally { await other.close(); }
    rmSync(directory, { recursive: true });
  }, 40_000);

  it("refuses a thread whose bot is someone else's, and a bundle that disagrees with its marker", async () => {
    own("thread-borrowed", PERSON_A, "bot-other", PERSON_B);
    const borrowed = closeLid(COMPUTER_A, { turnId: "turn-borrowed", threadId: "thread-borrowed", workspaceFiles: [{ path: "a.txt", text: "a\n" }] });
    own("thread-tampered", PERSON_A);
    const tampered = closeLid(COMPUTER_A, { turnId: "turn-tampered", threadId: "thread-tampered", workspaceFiles: [{ path: "a.txt", text: "a\n" }] });
    const bundle = JSON.parse(readFileSync(join(tampered, LID_BUNDLE_FILE), "utf8")) as LidHandoffBundle;
    writeFileSync(join(tampered, LID_BUNDLE_FILE), JSON.stringify({ ...bundle, threadId: "thread-fruit" }));
    const home = newHome();
    const desk = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => texts("thread-borrowed").length === 1 && texts("thread-tampered").length === 1, "both refusals");
      expect(texts("thread-borrowed")).toEqual(["This lid handoff is on a thread whose bot is not yours. Nothing was copied."]);
      expect(texts("thread-tampered")).toEqual(["This lid handoff could not be read on the server. Nothing was copied to your computer."]);
      expect(desk.operations).toEqual([]);
      expect(existsSync(join(home, "Sagax"))).toBe(false);
    } finally { await desk.close(); }
    rmSync(borrowed, { recursive: true });
    rmSync(tampered, { recursive: true });
  }, 40_000);

  it("follows the person's setting for that computer: Never allow copies nothing, and the next connection after the change does", async () => {
    const threadId = "thread-never";
    const turnId = "turn-never";
    own(threadId, PERSON_A);
    const home = newHome();
    // The setting is in place before the lid closes, so no copy starts ahead of it.
    const closed = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    bridges.setAccess(PERSON_A, closed.id, "never");
    await closed.close();
    closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: [{ path: "a.txt", text: "a\n" }] });
    const refused = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => texts(threadId).some((text) => text.includes("Never allow")), "the Never allow message");
      expect(writes(refused)).toEqual([]);
      expect(existsSync(join(home, "Sagax"))).toBe(false);
      expect(returnedTurn(COMPUTER_A, turnId)).toBeUndefined();
      bridges.setAccess(PERSON_A, refused.id, "always");
    } finally { await refused.close(); }
    const allowed = await connect(COMPUTER_A, SESSION_A, desktopCode(home));
    try {
      await until(() => returnedTurn(COMPUTER_A, turnId) !== undefined, "the return after the change");
      expect(readFileSync(onComputer(home, threadId, "a.txt"), "utf8")).toBe("a\n");
    } finally { await allowed.close(); }
  }, 40_000);
});

describe("a computer that goes offline during the return", () => {
  it("keeps what is left on the server and returns it at the next connection", async () => {
    const threadId = "thread-offline";
    const turnId = "turn-offline";
    own(threadId, PERSON_A);
    const directory = closeLid(COMPUTER_A, { turnId, threadId, workspaceFiles: [{ path: "a.txt", text: "a\n" }, { path: "b.txt", text: "b\n" }] });
    const home = newHome();
    const real = desktopCode(home);
    let leaving: FakeDesktop | null = null;
    // The computer leaves when the first write reaches it, before it writes.
    const leaves = async (operation: Operation) => {
      if (operation.action !== "write_file") return real(operation);
      await leaving!.close();
      throw new Error("gone");
    };
    leaving = await connect(COMPUTER_A, SESSION_A, leaves);
    await until(() => texts(threadId).length === 1, "the offline message");
    expect(texts(threadId)[0]).toContain("Nothing was copied to");
    expect(texts(threadId)[0]).toContain("a.txt (");
    expect(texts(threadId)[0]).toContain("b.txt (That computer is not connected right now");
    expect(existsSync(onComputer(home, threadId, "a.txt"))).toBe(false);
    expect(returnedTurn(COMPUTER_A, turnId)).toBeUndefined();
    expect(existsSync(join(directory, "workspace", "a.txt"))).toBe(true);

    const back = await connect(COMPUTER_A, SESSION_A, real);
    try {
      await until(() => texts(threadId).length === 2, "the return message");
      expect(readFileSync(onComputer(home, threadId, "a.txt"), "utf8")).toBe("a\n");
      expect(readFileSync(onComputer(home, threadId, "b.txt"), "utf8")).toBe("b\n");
      expect(returnedTurn(COMPUTER_A, turnId)?.place).toBe("computer");
      await until(() => !existsSync(directory), "the handoff folder to be removed");
    } finally { await back.close(); }
  }, 40_000);
});

describe("a handoff error never refuses the desktop connection", () => {
  it("connects when the handoff hook throws", async () => {
    const throwing = createDesktopBridgeRoutes({
      organization: () => true,
      bridges: new DesktopBridges((sessionId) => people[sessionId] ?? null),
      tunnels: new DesktopTunnels((sessionId) => people[sessionId] ?? null),
      audit: createBridgeAudit(join(dataDir, "audit-throwing.log")),
      workplace: () => ({ place: "computer" }),
      onDesktopWake: () => { throw new Error("disk full"); },
    });
    const other = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const auth = { kind: "session", via: "cookie", scopes: ["client"], session: { id: SESSION_A, principalId: PERSON_A } } as unknown as RequestAuth;
        const out = await throwing({ req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
        if (out === PASS && !res.headersSent) json(res, 404, { error: "no route" });
      })().catch(() => { if (!res.headersSent) json(res, 500, { error: "failed" }); });
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", () => resolve()));
    try {
      const desk = await connectFakeDesktop({ base: `http://127.0.0.1:${(other.address() as AddressInfo).port}`, cookie: `sid=${SESSION_A}`, id: COMPUTER_A, tunnel: false });
      await desk.close();
    } finally {
      other.closeAllConnections();
      await new Promise<void>((resolve) => other.close(() => resolve()));
    }
  }, 20_000);
});
