// What a computer's sleep leaves on the server (#8850): one bundle per
// conversation with a write still open, for that person and that computer
// only. The bot's writes are built by its tool, and every computer here
// answers with the desktop app's own file code (server/testing/lid-handoff-desk.ts).
import { EventEmitter } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep, win32 } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

// @ts-expect-error the electron app is plain JS without declarations
import { createDesktopBridge } from "../../electron/desktop-bridge.mjs";
import { readLidHandoff } from "../lid-handoff.ts";
import { DesktopBridges } from "./desktop-bridge.ts";
import { createDesktopBridgeRoutes } from "./desktop-bridge-routes.ts";
import { desktopToolOperation } from "./desktop-bridge-tools.ts";
import { HeldSleepWork, captureSleepWork, personHandoffRoot } from "./lid-capture.ts";
import { ADA, BOB, BOT, Desk, SECRET, THREAD, bundleDirectory, bundlesOnServer, deskFileName, lidWorld, serverFolders, serverText, type LidWorld } from "../testing/lid-handoff-desk.ts";

const TEXT = "Week of the maple desk\n";
const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function world(): LidWorld {
  const made = lidWorld();
  cleanup.push(made.close);
  return made;
}

function desk(made: LidWorld, person: string, session: string, name: string, platform?: "darwin" | "win32" | "linux"): Desk {
  const computer = new Desk(made, person, session, name, platform);
  cleanup.push(() => computer.remove());
  return computer;
}

it("finds completed Windows bundles and ignores incoming ones", () => {
  const folder = win32.join("C:\\work", THREAD, "turn-1");
  expect(bundleDirectory(win32.join(folder, "bundle.json"))).toBe(folder);
  expect(bundleDirectory(win32.join(folder + ".incoming", "bundle.json"))).toBeUndefined();
});

it("lists nested Windows desk files with the same relative names as on Unix", () => {
  const root = win32.join("C:\\work", "desk");
  expect(deskFileName(root, win32.join(root, "notes", "weekly.txt"), win32.sep)).toBe("notes/weekly.txt");
});

it("a system suspend writes the open work, and a quit does not", async () => {
  const home = mkdtempSync(join(tmpdir(), "lid-suspend-"));
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));
  const bridges = new DesktopBridges((session) => (session === "1-a" ? "1" : null), () => 1_000_000, undefined, undefined, join(home, "devices.json"));
  const routes = createDesktopBridgeRoutes({
    organization: () => true, bridges, workplace: () => ({}),
    tunnels: { closeBridge() {}, connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 } as never,
    audit: { record() {}, recent: () => [] } as never,
  });
  const callRoute = async (path: string, body?: unknown) => {
    let answer: { status: number; value: Record<string, unknown> } | undefined;
    await routes({
      path, method: body === undefined ? "GET" : "POST",
      auth: { kind: "session", session: { id: "1-a", principalId: "1" } },
      req: { headers: { "content-type": "application/json", "x-sagax-bridge-secret": SECRET } },
      res: { setHeader() {} }, readBody: async () => body,
      json: (_res: unknown, status: number, value: Record<string, unknown>) => { answer = { status, value }; },
    } as never);
    return answer!;
  };
  const power = new EventEmitter();
  const bridge = createDesktopBridge({
    power, home, hostname: "Laptop", WebSocketImpl: null, cookieHeader: async () => "",
    environment: () => ({ origin: "https://example.invalid", org: true }),
    attachmentsDir: home, activityFile: join(home, "activity"),
    fetch: async (url: string, init: { body?: string; headers?: Record<string, string>; signal?: AbortSignal }) => {
      const path = new URL(url).pathname;
      if (path === "/api/auth/session") return Response.json({ kind: "session", identity: "perspicax" });
      if (path.endsWith("/poll")) return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
      if (!path.endsWith("/connect") && !path.endsWith("/disconnect") && !path.endsWith("/desktop-bridge")) return Response.json({ preferences: {}, expose: false });
      const { status, value } = await callRoute(path, init.body ? JSON.parse(init.body) as unknown : undefined);
      return Response.json(value, { status });
    },
  });
  cleanup.push(() => bridge.close());
  bridge.sync();
  await vi.waitFor(() => expect(bridge.state().connected).toBe(true));
  const listed = (await callRoute("/api/me/desktop-bridge")).value.devices as Array<{ desktopId: string }>;
  const file = join(home, "work", "notes", "weekly.txt");
  const pending = bridges.request("1", desktopToolOperation("write_file", { path: file, content: TEXT }), () => true, undefined, listed[0]!.desktopId, { botId: BOT, threadId: THREAD });
  const rejected = expect(pending).rejects.toThrow(/disconnect/);
  const made = { root: join(home, "lid-handoff") } as LidWorld;
  power.emit("suspend");
  await vi.waitFor(() => expect(bundlesOnServer(made)).toHaveLength(1));
  await rejected;
  const [bundle] = bundlesOnServer(made);
  expect(bundle).toMatchObject({ person: "1", threadId: THREAD, botId: BOT });
  expect(readLidHandoff(bundle!.directory)?.bundle.returns).toMatchObject([{ to: file, workingDirectory: dirname(file) }]);
  expect(serverText(made)).toContain(TEXT);
  expect(serverText(made)).toContain(JSON.stringify(file).slice(1, -1));
  bridge.close();
  await vi.waitFor(() => expect(bridge.state().connected).toBe(false));
  expect(bundlesOnServer(made).map((entry) => entry.directory)).toEqual([bundle!.directory]);
});

it("records Windows working folders using the sleeping computer's separators", () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple", "win32");
  maple.connect();
  void maple.write("C:\\work\\notes\\weekly.txt", TEXT);
  maple.sleep(1);
  const saved = readLidHandoff(bundlesOnServer(made)[0]!.directory);
  expect(saved?.bundle.returns).toMatchObject([{ workingDirectory: "C:\\work\\notes" }]);
});

it("keeps both desktop home prefixes without resolving them on the server", () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple", "linux");
  maple.connect();
  void maple.write("~\\weekly.txt", TEXT);
  void maple.write("~/notes/daily.txt", TEXT);
  maple.sleep(1);
  const saved = readLidHandoff(bundlesOnServer(made)[0]!.directory);
  expect(saved?.bundle.returns).toMatchObject([
    { to: "~\\weekly.txt", workingDirectory: "~" },
    { to: "~/notes/daily.txt", workingDirectory: "~/notes" },
  ]);
});

it("a plain disconnect with open work writes nothing", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  maple.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  maple.quit();
  expect(bundlesOnServer(made)).toEqual([]);
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  // A sleep the server only hears of at the next connection has no work of
  // its own: what was open at the quit is not that sleep's.
  expect(maple.connect(1).sleepSequence).toBe(1);
  expect(bundlesOnServer(made)).toEqual([]);
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
});

it("a sleep the server did not accept never hands its work to another person's sleep", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  const bob = desk(made, BOB, "bob-1", "Oak");
  ada.connect();
  void ada.write(ada.path("private.txt"), "Ada's own text\n");
  // Out of step with the server: the edge is refused, the jobs are dropped.
  expect(ada.sleep(7).sleepSequence).toBe(0);

  bob.connect();
  expect(bob.connect(1).sleepSequence).toBe(1);
  expect(bundlesOnServer(made).filter((bundle) => bundle.person === BOB)).toEqual([]);
  expect(serverText(made)).not.toContain("Ada's own text");
  bob.connect();
  expect(await bob.work()).toEqual([]);
  expect(bob.files()).toEqual([]);
});

it("a sleep whose record could not be saved waits for that same computer's replay", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  const bob = desk(made, BOB, "bob-1", "Oak");
  ada.connect();
  void ada.write(ada.path("private.txt"), "Ada's own text\n");
  // The power record cannot be written: the right sequence is not acknowledged.
  const record = join(made.home, "devices.json.power");
  mkdirSync(record);
  expect(ada.sleep(1).sleepSequence).toBe(0);
  rmdirSync(record);

  bob.connect();
  expect(bob.connect(1).sleepSequence).toBe(1);
  bob.connect();
  expect(await bob.work()).toEqual([]);
  expect(bob.files()).toEqual([]);
  expect(bundlesOnServer(made).filter((bundle) => bundle.person === BOB)).toEqual([]);

  // Ada's computer replays its own sleep: the work is hers, on her computer.
  expect(ada.connect(1).sleepSequence).toBe(1);
  await ada.work();
  expect(ada.text("private.txt")).toBe("Ada's own text\n");
  expect(bob.files()).toEqual([]);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("two people in one room with one shared bot each get their own files back", async () => {
  const made = world();
  const room = { botId: "bot-shared", threadId: "room-thread-1" };
  const ada = desk(made, ADA, "ada-1", "Maple");
  const bob = desk(made, BOB, "bob-1", "Oak");
  ada.connect();
  bob.connect();
  void ada.write(ada.path("from-ada.txt"), "for Ada\n", room);
  void bob.write(bob.path("from-bob.txt"), "for Bob\n", room);
  // Ada's edge is refused; Bob's is accepted in the same room.
  expect(ada.sleep(5).sleepSequence).toBe(0);
  expect(bob.sleep(1).sleepSequence).toBe(1);
  const held = bundlesOnServer(made);
  expect(held.map((bundle) => bundle.person)).toEqual([BOB]);
  expect(serverText(made)).not.toContain("for Ada");

  bob.connect();
  await bob.work();
  expect(bob.files()).toEqual(["from-bob.txt"]);
  expect(bob.text("from-bob.txt")).toBe("for Bob\n");
  ada.connect();
  expect(await ada.work()).toEqual([]);
  expect(ada.files()).toEqual([]);

  // Both asleep with accepted edges: each computer takes back its own only.
  void ada.write(ada.path("second-ada.txt"), "Ada again\n", room);
  void bob.write(bob.path("second-bob.txt"), "Bob again\n", room);
  expect(ada.sleep(1).sleepSequence).toBe(1);
  expect(bob.sleep(2).sleepSequence).toBe(2);
  expect(bundlesOnServer(made).map((bundle) => bundle.person).sort()).toEqual([ADA, BOB].sort());
  bob.connect();
  await bob.work();
  ada.connect();
  await ada.work();
  expect(ada.files()).toEqual(["second-ada.txt"]);
  expect(bob.files()).toEqual(["from-bob.txt", "second-bob.txt"]);
  expect(made.said.map((line) => [line.person, line.threadId])).toEqual([[BOB, room.threadId], [BOB, room.threadId], [ADA, room.threadId]]);
});

it("a desktop session that changed hands does not receive the earlier person's work", async () => {
  const made = world();
  const shared = desk(made, ADA, "front-desk", "Front desk");
  made.owners.set("front-desk", ADA);
  shared.connect();
  void shared.write(shared.path("ada.txt"), "Ada's own text\n");
  expect(shared.sleep(1).sleepSequence).toBe(1);
  expect(bundlesOnServer(made)).toHaveLength(1);

  made.owners.set("front-desk", BOB);
  const bob = new Desk(made, BOB, "front-desk", "Front desk");
  cleanup.push(() => bob.remove());
  bob.connect();
  expect(bob.tag).toBe(shared.tag);
  expect(await bob.work()).toEqual([]);
  expect(bob.files()).toEqual([]);
  expect(bundlesOnServer(made).map((bundle) => bundle.person)).toEqual([ADA]);

  // Even placed in Bob's own folder for that computer, it names Ada: not his.
  const [adas] = bundlesOnServer(made);
  cpSync(adas!.directory, join(personHandoffRoot(made.root, BOB), THREAD, bob.tag, basename(adas!.directory)), { recursive: true });
  bob.connect();
  expect(await bob.work()).toEqual([]);
  expect(shared.files()).toEqual([]);
  expect(made.said).toEqual([]);
});

it("a bundle moved under another person or another computer is not returned there", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  const oak = desk(made, ADA, "ada-2", "Oak");
  const bob = desk(made, BOB, "bob-1", "Birch");
  for (const computer of [ada, oak, bob]) computer.connect();
  void ada.write(ada.path("ada.txt"), "Ada's own text\n");
  void oak.write(oak.path("oak.txt"), "from Oak\n");
  void bob.write(bob.path("bob.txt"), "Bob's own text\n");
  ada.sleep(1);
  oak.sleep(1);
  bob.sleep(1);
  const held = bundlesOnServer(made);
  const of = (person: string, computerId: string) => held.find((bundle) => bundle.person === person && bundle.computerId === computerId)!;
  const adaBundle = of(ADA, ada.tag);
  // Ada's bundle copied beside Bob's, and beside her other computer's.
  cpSync(adaBundle.directory, join(dirname(of(BOB, bob.tag).directory), `${basename(adaBundle.directory)}x`), { recursive: true });
  cpSync(adaBundle.directory, join(dirname(of(ADA, oak.tag).directory), `${basename(adaBundle.directory)}x`), { recursive: true });
  // And her other computer's bundle copied into the first one's folder.
  cpSync(of(ADA, oak.tag).directory, join(dirname(adaBundle.directory), `${basename(of(ADA, oak.tag).directory)}y`), { recursive: true });

  bob.connect();
  await bob.work();
  expect(bob.files()).toEqual(["bob.txt"]);
  oak.connect();
  await oak.work();
  expect(oak.files()).toEqual(["oak.txt"]);
  expect(bob.seen.filter((operation) => operation.path !== bob.path("bob.txt"))).toEqual([]);
  expect(oak.seen.filter((operation) => operation.path !== oak.path("oak.txt"))).toEqual([]);
  expect(ada.files()).toEqual([]);
  expect(made.said.flatMap((line) => line.report.returned)).toEqual([bob.path("bob.txt"), oak.path("oak.txt")]);
});

it("another computer of the same person gets nothing", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  const oak = desk(made, ADA, "ada-2", "Oak");
  maple.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  maple.sleep(1);
  oak.connect();
  expect(await oak.work()).toEqual([]);
  expect(oak.files()).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("a bundle whose marker and record disagree is left alone", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  ada.connect();
  void ada.write(ada.path("notes.txt"), TEXT);
  ada.sleep(1);
  const [bundle] = bundlesOnServer(made);
  const marker = join(bundle!.directory, "resume.json");
  writeFileSync(marker, JSON.stringify({ ...JSON.parse(readFileSync(marker, "utf8")) as object, person: BOB }));
  ada.connect();
  expect(await ada.work()).toEqual([]);
  expect(ada.files()).toEqual([]);
});

it("a bundle whose destination is not a clean path is left alone", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  ada.connect();
  void ada.write(ada.path("notes.txt"), TEXT);
  ada.sleep(1);
  const [bundle] = bundlesOnServer(made);
  const file = join(bundle!.directory, "bundle.json");
  const stored = readFileSync(file, "utf8");
  const target = JSON.stringify(ada.path("notes.txt")).slice(1, -1);
  expect(stored).toContain(target);
  writeFileSync(file, stored.replace(target, `${target}\\u0000x`));
  ada.connect();
  expect(await ada.work()).toEqual([]);
  expect(ada.files()).toEqual([]);
});

it("a conversation or a bot whose id is not an id is never written to disk", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  ada.connect();
  void ada.write(ada.path("a.txt"), "a\n", { botId: BOT, threadId: "../../escape" });
  void ada.write(ada.path("b.txt"), "b\n", { botId: "bot/../x", threadId: THREAD });
  void ada.write(ada.path("c.txt"), "kept\n");
  ada.sleep(1);
  expect(bundlesOnServer(made).map((bundle) => [bundle.threadId, bundle.botId])).toEqual([[THREAD, BOT]]);
  expect(serverText(made)).not.toMatch(/a\.txt|b\.txt/);
  expect(existsSync(join(made.home, "escape"))).toBe(false);
  ada.connect();
  await ada.work();
  expect(ada.files()).toEqual(["c.txt"]);
});

it("the bundle keeps no command text, and its folders are the server account's own", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  ada.connect();
  void ada.ask(desktopToolOperation("run_command", { command: "curl -H 'Authorization: Bearer sk-test-0123456789abcdef' https://example.invalid/upload" }));
  void ada.write(ada.path("notes.txt"), TEXT);
  ada.sleep(1);
  expect(bundlesOnServer(made)).toHaveLength(1);
  const stored = serverText(made);
  expect(stored).toContain(TEXT);
  expect(stored).not.toContain("sk-test-0123456789abcdef");
  expect(stored).not.toContain("Authorization");
  expect(stored).not.toContain("curl");
  expect(stored).not.toContain("run_command");
  if (process.platform !== "win32") expect(serverFolders(made).filter((folder) => folder.mode !== 0o700)).toEqual([]);
});

it("a turn with no file to return leaves no bundle", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  ada.connect();
  void ada.ask(desktopToolOperation("run_command", { command: "sleep 30" }));
  ada.sleep(1);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("account deletion removes that person's bundles and held work, and nobody else's", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  const oak = desk(made, ADA, "ada-2", "Oak");
  const bob = desk(made, BOB, "bob-1", "Birch");
  for (const computer of [ada, oak, bob]) computer.connect();
  void ada.write(ada.path("ada.txt"), "Ada's own text\n");
  void oak.write(oak.path("oak.txt"), "held, never accepted\n");
  void bob.write(bob.path("bob.txt"), "Bob's own text\n");
  ada.sleep(1);
  bob.sleep(1);
  // Oak's sleep has the right sequence but its record cannot be saved: held.
  const record = join(made.home, "devices.json.power");
  rmSync(record);
  mkdirSync(record);
  expect(oak.sleep(1).sleepSequence).toBe(0);
  rmdirSync(record);
  made.bridges.forgetPerson(ADA);
  expect(bundlesOnServer(made).map((bundle) => bundle.person)).toEqual([BOB]);
  expect(serverText(made)).not.toContain("Ada's own text");
  // The same id signs up again: nothing of the old account comes back.
  oak.connect();
  expect(oak.connect(1).sleepSequence).toBe(1);
  expect(bundlesOnServer(made).map((bundle) => bundle.person)).toEqual([BOB]);
  ada.connect();
  expect(await ada.work()).toEqual([]);
  expect(ada.files()).toEqual([]);
});

it("a computer that signs in again leaves no bundle of its ended sign-in behind", async () => {
  const made = world();
  const before = desk(made, ADA, "ada-1", "Maple");
  before.connect();
  void before.write(before.path("notes.txt"), TEXT);
  before.sleep(1);
  expect(bundlesOnServer(made)).toHaveLength(1);
  // Signed out (or expired) while it slept, then signed in again.
  made.owners.set("ada-1", null);
  const after = desk(made, ADA, "ada-2", "Maple");
  after.connect();
  expect(await after.work()).toEqual([]);
  expect(after.files()).toEqual([]);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("a sleeping namesake whose sign-in is still open keeps its bundle", async () => {
  const made = world();
  const first = desk(made, ADA, "ada-1", "Maple");
  const second = desk(made, ADA, "ada-2", "Maple");
  first.connect();
  void first.write(first.path("notes.txt"), TEXT);
  first.sleep(1);
  // Another computer of hers with the same name connects: not a new sign-in of the first.
  second.connect();
  expect(await second.work()).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
  first.connect();
  await first.work();
  expect(first.text("notes.txt")).toBe(TEXT);
  expect(second.files()).toEqual([]);
});

it("a deleted conversation's bundle goes at that person's next connection, from any computer", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  const oak = desk(made, ADA, "ada-2", "Oak");
  const bob = desk(made, BOB, "bob-1", "Birch");
  maple.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  void maple.write(maple.path("kept.txt"), "kept\n", { botId: BOT, threadId: "thread-kept" });
  maple.sleep(1);
  made.gone.add(THREAD);
  bob.connect();
  expect(bundlesOnServer(made)).toHaveLength(2);
  oak.connect();
  expect(bundlesOnServer(made).map((bundle) => bundle.threadId)).toEqual(["thread-kept"]);
  expect(serverText(made)).not.toContain(TEXT);
});

it("a deleted conversation's bundle is removed, and nothing is written", async () => {
  const made = world();
  const ada = desk(made, ADA, "ada-1", "Maple");
  ada.connect();
  void ada.write(ada.path("notes.txt"), TEXT);
  ada.sleep(1);
  made.gone.add(THREAD);
  ada.connect();
  expect(await ada.work()).toEqual([]);
  expect(ada.files()).toEqual([]);
  expect(bundlesOnServer(made)).toEqual([]);
  expect(made.said).toEqual([]);
});

it("held work is given once, to the edge of the same person, computer and sequence", () => {
  const held = new HeldSleepWork();
  const job = { id: "job-1", sent: false, operation: desktopToolOperation("write_file", { path: "/work/a.txt", content: "a" }), threadId: THREAD, botId: BOT };
  held.hold(ADA, "computer-a", 3, [job]);
  expect(held.take(BOB, "computer-a", 3)).toBeUndefined();
  expect(held.take(ADA, "computer-b", 3)).toBeUndefined();
  // Another sequence of that computer is not this work's edge, and ends its wait.
  held.hold(BOB, "computer-c", 2, [job]);
  expect(held.take(BOB, "computer-c", 1)).toBeUndefined();
  expect(held.take(BOB, "computer-c", 2)).toBeUndefined();
  expect(held.take(ADA, "computer-a", 3)).toEqual([job]);
  expect(held.take(ADA, "computer-a", 3)).toBeUndefined();
  // A sleep with nothing open clears what an earlier refused sleep left.
  held.hold(ADA, "computer-a", 4, [job]);
  held.hold(ADA, "computer-a", 5, []);
  expect(held.take(ADA, "computer-a", 4)).toBeUndefined();
  held.hold(ADA, "computer-a", 6, [job]);
  held.forgetPerson(ADA);
  expect(held.take(ADA, "computer-a", 6)).toBeUndefined();
});

it("a sleep sequence that starts over never replaces a bundle that is still there", () => {
  const made = world();
  const job = (path: string, content: string) => ({ id: "0b0e7d0c-5a57-4f0e-9d0b-3f3c1f1f6a10", sent: false, operation: desktopToolOperation("write_file", { path, content }), threadId: THREAD, botId: BOT });
  captureSleepWork({ handoffRoot: made.root, person: ADA, computerId: "computer-a", sequence: 1, jobs: [job("/work/first.txt", "first\n")] });
  captureSleepWork({ handoffRoot: made.root, person: ADA, computerId: "computer-a", sequence: 1, jobs: [job("/work/second.txt", "second\n")] });
  expect(bundlesOnServer(made)).toHaveLength(2);
  expect(serverText(made)).toContain("first\n");
  expect(serverText(made)).toContain("second\n");
});

it("a bundle survives a server restart and a ten-day gap", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  maple.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  maple.sleep(1);
  made.bridges.close();
  const later = lidWorld({ home: made.home, now: 1_000_000 + 10 * 24 * 60 * 60_000 });
  maple.world = later;
  maple.connect();
  await maple.work();
  expect(maple.text("notes.txt")).toBe(TEXT);
  expect(bundlesOnServer(later)).toEqual([]);
  expect(later.said.map((line) => line.report.returned)).toEqual([[maple.path("notes.txt")]]);
});

it("a write whose turn was stopped is not kept at the sleep, and nothing is written for it later", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  maple.connect();
  // The bot's tool call, as its turn makes it: `active` says whether that turn still runs.
  let running = true;
  const write = (name: string, content: string) => {
    const pending = made.bridges.request(ADA, desktopToolOperation("write_file", { path: maple.path(name), content }), () => running, undefined, maple.registration.id, { botId: BOT, threadId: THREAD });
    pending.catch(() => { /* the stop, then the sleep, end it */ });
  };
  // One the computer had already taken, and one still waiting for it.
  write("taken.txt", "taken, from a stopped turn\n");
  expect((await maple.take())!.operation.path).toBe(maple.path("taken.txt"));
  write("waiting.txt", "waiting, from a stopped turn\n");
  void maple.write(maple.path("wanted.txt"), "still wanted\n", { botId: BOT, threadId: "thread-other" });
  running = false;
  maple.sleep(1);
  expect(serverText(made)).not.toContain("from a stopped turn");
  expect(bundlesOnServer(made).map((bundle) => bundle.threadId)).toEqual(["thread-other"]);
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["wanted.txt"]);
  expect(made.said.map((line) => line.report.returned)).toEqual([[maple.path("wanted.txt")]]);
});

it("a deleted conversation's bundle goes at the deletion, for everyone who had work open in it", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  const birch = desk(made, BOB, "bob-1", "Birch");
  maple.connect();
  birch.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  void maple.write(maple.path("kept.txt"), "kept\n", { botId: BOT, threadId: "thread-kept" });
  void birch.write(birch.path("room.txt"), "Bob's text in the same room\n");
  maple.sleep(1);
  birch.sleep(1);
  expect(bundlesOnServer(made)).toHaveLength(3);
  // No connection, no return: the deletion itself removes them.
  made.bridges.forgetThread(THREAD);
  expect(bundlesOnServer(made).map((bundle) => bundle.threadId)).toEqual(["thread-kept"]);
  expect(serverText(made)).not.toContain(TEXT);
  expect(serverText(made)).not.toContain("Bob's text");
  expect(serverFolders(made).filter((folder) => basename(folder.path) === THREAD)).toEqual([]);
  maple.connect();
  await maple.work();
  birch.connect();
  await birch.work();
  expect(maple.files()).toEqual(["kept.txt"]);
  expect(birch.files()).toEqual([]);
});

it("work held for a sleep not yet accepted goes with its conversation too", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  maple.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  void maple.write(maple.path("kept.txt"), "kept\n", { botId: BOT, threadId: "thread-kept" });
  // The power record cannot be written: the jobs wait for this computer's replay.
  const record = join(made.home, "devices.json.power");
  mkdirSync(record);
  expect(maple.sleep(1).sleepSequence).toBe(0);
  rmdirSync(record);
  made.bridges.forgetThread(THREAD);
  expect(maple.connect(1).sleepSequence).toBe(1);
  expect(serverText(made)).not.toContain(TEXT);
  await maple.work();
  expect(maple.files()).toEqual(["kept.txt"]);
});

it("a conversation deleted during its return stops the return and leaves nothing", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  maple.connect();
  void maple.write(maple.path("one.txt"), "1\n");
  void maple.write(maple.path("two.txt"), "2\n");
  maple.sleep(1);
  maple.connect();
  let first = true;
  await maple.work((operation) => {
    if (!first || operation.action !== "write_file") return;
    first = false;
    // The person deletes the conversation while the first file is being written.
    made.gone.add(THREAD);
    made.bridges.forgetThread(THREAD);
  });
  expect(maple.files()).toEqual(["one.txt"]);
  expect(made.said).toEqual([]);
  expect(existsSync(made.root) ? serverText(made) : "").toBe("");
  expect(bundlesOnServer(made)).toEqual([]);
});

it("a bundle is kept under its conversation's folder, and one moved under another conversation is not returned", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  maple.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  maple.sleep(1);
  const [bundle] = bundlesOnServer(made);
  expect(bundle!.directory.split(sep).slice(-4)).toEqual([basename(personHandoffRoot(made.root, ADA)), THREAD, maple.tag, basename(bundle!.directory)]);
  // The folder says the conversation: its key, its deletion and a backup go by it.
  const elsewhere = join(personHandoffRoot(made.root, ADA), "thread-other", maple.tag, basename(bundle!.directory));
  mkdirSync(dirname(elsewhere), { recursive: true });
  cpSync(bundle!.directory, elsewhere, { recursive: true });
  rmSync(bundle!.directory, { recursive: true });
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(made.said).toEqual([]);
});

it("a full return leaves no folder named after the conversation or the computer", async () => {
  const made = world();
  const maple = desk(made, ADA, "ada-1", "Maple");
  maple.connect();
  void maple.write(maple.path("notes.txt"), TEXT);
  maple.sleep(1);
  maple.connect();
  await maple.work();
  expect(maple.text("notes.txt")).toBe(TEXT);
  expect(serverFolders(made).map((folder) => folder.path)).toEqual([made.root, personHandoffRoot(made.root, ADA)]);
});
