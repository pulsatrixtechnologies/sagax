// What comes back when the computer reconnects (#8850): each file at its own
// place, by the bridge's ordinary request route (the person's access setting
// applies), never over a file that is there, once, and said in the
// conversation. Every computer answers with the desktop app's own file code
// (server/testing/lid-handoff-desk.ts).
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { userSandboxProxyRequest } from "../user-sandbox-proxy.ts";
import { TurnWatchdog } from "../turns/turn-watchdog.ts";
import { createSmsReplyAfter } from "../index-leaves/smsReplyAfter.ts";
import { createLidReturnHost } from "./lid-return-host.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { requestOnTurnDesktop } from "./named-mac-tools.ts";
import { captureSleepWork } from "./lid-capture.ts";
import { readLidHandoff } from "../lid-handoff.ts";
import { ADA, BOT, Desk, THREAD, bundlesOnServer, lidWorld, serverText, type LidWorld } from "../testing/lid-handoff-desk.ts";

const TEXT = "Week of the maple desk\n";
const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function world(): LidWorld {
  const made = lidWorld();
  cleanup.push(made.close);
  return made;
}

function desk(made: LidWorld, name = "Maple", platform?: "darwin" | "win32" | "linux", session = "ada-1"): Desk {
  const computer = new Desk(made, ADA, session, name, platform);
  cleanup.push(() => computer.remove());
  return computer;
}

/** A computer asleep with these writes open. */
function asleep(made: LidWorld, files: Record<string, string>, computer = desk(made)): Desk {
  computer.connect();
  for (const [name, content] of Object.entries(files)) void computer.write(computer.path(name), content);
  expect(computer.sleep(1).sleepSequence).toBe(1);
  return computer;
}

it("the file comes back to its own place, once, and the conversation says so", async () => {
  const made = world();
  const maple = asleep(made, { "notes/weekly.txt": TEXT });
  maple.connect();
  const jobs = await maple.work();
  expect(jobs.filter((job) => job.action === "write_file")).toHaveLength(1);
  expect(maple.files()).toEqual(["notes/weekly.txt"]);
  expect(maple.text("notes/weekly.txt")).toBe(TEXT);
  expect(bundlesOnServer(made)).toEqual([]);
  expect(made.said).toEqual([{
    person: ADA, botId: BOT, threadId: THREAD,
    report: { computer: "Maple", returned: [maple.path("notes/weekly.txt")], keptBoth: [], refused: [] },
  }]);
  // Nothing is sent or said again at the next connection.
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.said).toHaveLength(1);
});

it("Ask every time raises one card for the whole return, and writes only after the answer", async () => {
  const made = world();
  const maple = asleep(made, { "one.txt": "1\n", "two.txt": "2\n" });
  made.bridges.setAccess(ADA, "Maple", "ask");
  let allow!: (value: boolean) => void;
  made.state.answer = new Promise<boolean>((resolve) => { allow = resolve; });
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(made.asked).toHaveLength(1);
  expect(made.asked[0]).toMatchObject({ person: ADA, device: { name: "Maple" }, context: { botId: BOT, threadId: THREAD } });
  allow(true);
  await maple.work();
  expect(maple.files()).toEqual(["one.txt", "two.txt"]);
  expect(made.asked).toHaveLength(1);
});

it("a refused card keeps the bundle, says so once, and stays quiet on a quick reconnect", async () => {
  const made = world();
  const maple = asleep(made, { "one.txt": "1\n" });
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
  expect(made.asked).toHaveLength(1);
  expect(made.said.map((line) => line.report)).toEqual([{ computer: "Maple", returned: [], keptBoth: [], refused: [], denied: 1 }]);

  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.asked).toHaveLength(1);
  expect(made.said).toHaveLength(1);

  made.bridges.setAccess(ADA, "Maple", "always");
  maple.connect();
  await maple.work();
  expect(maple.text("one.txt")).toBe("1\n");
  expect(bundlesOnServer(made)).toEqual([]);
  expect(made.said[1]!.report.returned).toEqual([maple.path("one.txt")]);
});

it("Never allow writes nothing and keeps the bundle", async () => {
  const made = world();
  const maple = asleep(made, { "one.txt": "1\n" });
  made.bridges.setAccess(ADA, "Maple", "never");
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(made.asked).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("a desktop app that cannot create a file without replacing one is sent nothing until it is updated", async () => {
  const made = world();
  const maple = asleep(made, { "one.txt": "1\n" });
  maple.older = true;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(maple.files()).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.said.map(row => row.report)).toMatchObject([{ updateRequired: true }]);
  maple.older = false;
  maple.connect();
  await maple.work();
  expect(maple.text("one.txt")).toBe("1\n");
});

it("a file created just before the write is kept, and the returned one lands beside it", async () => {
  const made = world();
  const maple = asleep(made, { "report.md": "from the bot\n" });
  maple.connect();
  let raced = false;
  await maple.work((operation) => {
    if (operation.action !== "write_file" || raced) return;
    raced = true;
    writeFileSync(maple.path("report.md"), "typed by the person\n");
  });
  expect(maple.text("report.md")).toBe("typed by the person\n");
  expect(maple.text("report-2.md")).toBe("from the bot\n");
  expect(maple.files()).toEqual(["report-2.md", "report.md"]);
  expect(made.said.map((line) => line.report)).toEqual([{
    computer: "Maple", returned: [], refused: [],
    keptBoth: [{ existing: maple.path("report.md"), returned: maple.path("report-2.md") }],
  }]);
});

it("a file that was already there is kept, whatever it holds", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  writeFileSync(maple.path("report.md"), "from the bot\n");
  void maple.write(maple.path("report.md"), "from the bot\n");
  void maple.write(maple.path(".gitignore"), "dist\n");
  writeFileSync(maple.path(".gitignore"), "node_modules\n");
  maple.sleep(1);
  maple.connect();
  await maple.work();
  // The write had not reached the computer: the same words in a file of the
  // person's are still the person's file.
  expect(maple.files()).toEqual([".gitignore", ".gitignore-2", "report-2.md", "report.md"]);
  expect(maple.text(".gitignore")).toBe("node_modules\n");
  expect(maple.text(".gitignore-2")).toBe("dist\n");
});

it("a broken link at the file's name is not followed", async () => {
  const made = world();
  const maple = asleep(made, { "inside/report.md": "from the bot\n" });
  mkdirSync(maple.path("inside"), { recursive: true });
  symlinkSync(maple.path("outside", "target.md"), maple.path("inside", "report.md"));
  maple.connect();
  await maple.work();
  expect(existsSync(maple.path("outside"))).toBe(false);
  expect(lstatSync(maple.path("inside", "report.md")).isSymbolicLink()).toBe(true);
  expect(maple.text("inside", "report-2.md")).toBe("from the bot\n");
});

it("two files with one name from two folders both come back, each to its folder", async () => {
  const made = world();
  const maple = asleep(made, { "one/README.md": "first\n", "two/README.md": "second\n" }, desk(made, "Maple", process.platform === "win32" ? "win32" : "darwin"));
  const saved = readLidHandoff(bundlesOnServer(made)[0]!.directory);
  expect(saved?.bundle.returns).toMatchObject([
    { to: maple.path("one/README.md"), workingDirectory: maple.path("one") },
    { to: maple.path("two/README.md"), workingDirectory: maple.path("two") },
  ]);
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["one/README.md", "two/README.md"]);
  expect(maple.text("one/README.md")).toBe("first\n");
  expect(maple.text("two/README.md")).toBe("second\n");
  expect(made.said[0]!.report.returned).toEqual([maple.path("one/README.md"), maple.path("two/README.md")]);
});

it("names outside plain letters come back: accents, a leading dot, a plus, an at sign, an underscore", async () => {
  const made = world();
  const names = ["résumé.txt", ".gitignore", "a+b.txt", "@types.ts", "_index.md"];
  const maple = asleep(made, Object.fromEntries(names.map((name) => [name, `${name}\n`])));
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual([...names].sort());
  for (const name of names) expect(maple.text(name)).toBe(`${name}\n`);
});

it("bytes sent in base64 and text holding a null byte come back exact", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  const bytes = Buffer.from([0, 1, 2, 255, 254, 0, 65]);
  void maple.write(maple.path("blob.bin"), bytes.toString("base64"), undefined, { encoding: "base64" });
  void maple.write(maple.path("odd.txt"), "a\0b\n");
  maple.sleep(1);
  maple.connect();
  await maple.work();
  expect(readFileSync(maple.path("blob.bin")).equals(bytes)).toBe(true);
  expect(maple.text("odd.txt")).toBe("a\0b\n");
});

it("a file the computer refuses is said once and stays on the server, and the next ones still arrive", async () => {
  const made = world();
  const big = `kept-on-the-server ${"x".repeat(1_200_000)}`;
  const maple = asleep(made, { "big.txt": big, "small.txt": "small, back on the computer\n" }, desk(made, "Maple", process.platform === "win32" ? "win32" : "darwin"));
  maple.chunked = false; // legacy desktop
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["small.txt"]);
  expect(made.said).toHaveLength(1);
  expect(made.said[0]!.report.returned).toEqual([maple.path("small.txt")]);
  expect(made.said[0]!.report.refused).toEqual([{ path: maple.path("big.txt"), reason: expect.stringMatching(/1 MiB/) }]);
  // The refused file is kept: its text and its place are still on the server, whole.
  const [bundle] = bundlesOnServer(made);
  expect(bundle).toBeDefined();
  const kept = readLidHandoff(bundle!.directory)!;
  expect(kept.bundle.returns).toEqual([{ path: "f1", to: maple.path("big.txt"), workingDirectory: maple.path() }]);
  expect(kept.workspace).toEqual([{ path: "f1", text: big }]);
  // The file that is back does not stay on the server with it.
  expect(serverText(made)).not.toContain("small, back on the computer");
  expect(serverText(made)).not.toContain(maple.path("small.txt"));
  // A refusal is not sent or said again at every connection, and the file is still kept.
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.said).toHaveLength(1);
  expect(readLidHandoff(bundle!.directory)!.workspace).toEqual([{ path: "f1", text: big }]);
});

it("a folder the computer cannot write in: the file stays on the server", async () => {
  const made = world();
  const maple = asleep(made, { "locked/plan.txt": "the plan, kept\n" });
  if (process.platform === "win32" || process.getuid?.() === 0) return; // no read-only folder to make there
  mkdirSync(maple.path("locked"));
  chmodSync(maple.path("locked"), 0o555);
  cleanup.push(() => chmodSync(maple.path("locked"), 0o755));
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual([]);
  expect(made.said.map((line) => line.report.refused)).toEqual([[{ path: maple.path("locked/plan.txt"), reason: expect.stringMatching(/EACCES|EPERM/) }]]);
  expect(bundlesOnServer(made)).toHaveLength(1);
  expect(serverText(made)).toContain("the plan, kept");
});

it("a refusal is remembered when the return is cut and resumes", async () => {
  const made = world();
  const maple = asleep(made, { "big.txt": "x".repeat(1_200_000), "small.txt": "small\n" });
  maple.chunked = false;
  maple.connect();
  await maple.work((operation) => (operation.path === maple.path("small.txt") ? "drop" : undefined));
  maple.quit();
  await new Promise((resolve) => setImmediate(resolve));
  expect(made.said.map((line) => line.report.refused.map((entry) => entry.path))).toEqual([[maple.path("big.txt")]]);
  maple.connect();
  const second = await maple.work();
  expect(second.filter((operation) => operation.path === maple.path("big.txt"))).toEqual([]);
  expect(maple.files()).toEqual(["small.txt"]);
  expect(made.said).toHaveLength(2);
  expect(made.said[1]!.report).toEqual({ computer: "Maple", returned: [maple.path("small.txt")], keptBoth: [], refused: [] });
});

it("a second sleep during the return loses nothing and adds no copy", async () => {
  const made = world();
  const maple = asleep(made, { "report.md": "from the bot\n" });
  maple.connect();
  // Asleep again before the first answer.
  expect(await maple.take()).not.toBeNull();
  expect(maple.sleep(2).sleepSequence).toBe(2);
  expect(maple.files()).toEqual([]);
  expect(bundlesOnServer(made)).toHaveLength(1);

  maple.connect();
  // Asleep again after the write reached the disk and before its answer.
  const job = (await maple.take())!;
  await maple.run(job.operation);
  expect(maple.text("report.md")).toBe("from the bot\n");
  expect(maple.sleep(3).sleepSequence).toBe(3);
  expect(bundlesOnServer(made)).toHaveLength(1);

  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["report.md"]);
  expect(maple.text("report.md")).toBe("from the bot\n");
  expect(bundlesOnServer(made)).toEqual([]);
  expect(made.said.map((line) => line.report.returned)).toEqual([[maple.path("report.md")]]);
});

it("a write the computer finished just before it slept is not copied a second time", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  void maple.write(maple.path("report.md"), "from the bot\n");
  const job = (await maple.take())!;
  await maple.run(job.operation);
  maple.sleep(1);
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["report.md"]);
  expect(made.said.map((line) => line.report)).toEqual([{ computer: "Maple", returned: [maple.path("report.md")], keptBoth: [], refused: [] }]);
});

it("a connection cut after the write and before its check adds no copy, however often", async () => {
  const made = world();
  const maple = asleep(made, { "n.txt": "one copy\n" });
  for (let round = 0; round < 3; round += 1) {
    maple.connect();
    let wrote = false;
    await maple.work((operation) => {
      if (operation.action === "write_file") { wrote = true; return; }
      // The check that follows the write: the connection drops under it.
      if (wrote) return "drop";
    });
    expect(wrote).toBe(true);
    maple.quit();
    expect(maple.files()).toEqual(["n.txt"]);
    expect(bundlesOnServer(made)).toHaveLength(1);
  }
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["n.txt"]);
  expect(maple.text("n.txt")).toBe("one copy\n");
  expect(bundlesOnServer(made)).toEqual([]);
});

it("a return cut part of the way resumes with the files that are left", async () => {
  const made = world();
  const maple = asleep(made, { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
  maple.connect();
  await maple.work((operation) => (operation.path === maple.path("b.txt") ? "drop" : undefined));
  maple.quit();
  await new Promise((resolve) => setImmediate(resolve));
  expect(maple.files()).toEqual(["a.txt"]);
  expect(made.said.map((line) => line.report.returned)).toEqual([[maple.path("a.txt")]]);

  maple.connect();
  const second = await maple.work();
  expect(second.filter((operation) => operation.path === maple.path("a.txt"))).toEqual([]);
  expect(maple.files()).toEqual(["a.txt", "b.txt", "c.txt"]);
  expect(made.said.map((line) => line.report.returned)).toEqual([[maple.path("a.txt")], [maple.path("b.txt"), maple.path("c.txt")]]);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("a copy that does not read back as sent is not reported as returned", async () => {
  const made = world();
  const maple = asleep(made, { "report.md": "from the bot\n", "next.md": "next\n" });
  maple.connect();
  let written = false;
  await maple.work((operation) => {
    // The disk holds something else by the time the check reads it.
    if (written && operation.action === "read_file" && operation.path === maple.path("report.md")) writeFileSync(maple.path("report.md"), "damaged\n");
    if (operation.action === "write_file" && operation.path === maple.path("report.md")) written = true;
  });
  expect(made.said).toHaveLength(1);
  expect(made.said[0]!.report.returned).toEqual([maple.path("next.md")]);
  expect(made.said[0]!.report.refused).toEqual([{ path: maple.path("report.md"), reason: expect.any(String) }]);
  expect(maple.files()).toEqual(["next.md", "report.md"]);
});

it("an app restart during the return still brings the file back, once", async () => {
  const made = world();
  const maple = asleep(made, { "report.md": "from the bot\n" });
  maple.connect();
  // The app starts again before it took the first job: a new registration.
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["report.md"]);
  expect(bundlesOnServer(made)).toEqual([]);
  expect(made.said).toHaveLength(1);
});

it("a second sleep with new work keeps both bundles and returns both", async () => {
  const made = world();
  const maple = asleep(made, { "first.txt": "1\n" });
  // The first bundle stays (an app that cannot take it back yet), and the
  // same conversation has a new write open at the next sleep.
  maple.older = true;
  maple.connect();
  void maple.write(maple.path("second.txt"), "2\n");
  expect(maple.sleep(2).sleepSequence).toBe(2);
  expect(bundlesOnServer(made)).toHaveLength(2);
  maple.older = false;
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["first.txt", "second.txt"]);
  expect(bundlesOnServer(made)).toEqual([]);
});

it.each([
  { names: ["NUL.txt", "con", "Com1.log", "aux.tar.gz", "LPT9"] },
  { names: ["COM0", "LPT0", "NUL:", "CON:"] },
])("on Windows reserved device names are refused before anything is sent, and said: $names", async ({ names }) => {
  const made = world();
  const pc = desk(made, "Tower", "win32");
  pc.connect();
  for (const name of names) void pc.write(`C:\\work\\${name}`, "lost\n");
  pc.sleep(1);
  pc.connect();
  expect(await pc.work()).toEqual([]);
  expect(made.said).toHaveLength(1);
  expect(made.said[0]!.report.refused).toEqual(names.map((name) => ({ path: `C:\\work\\${name}`, reason: expect.stringMatching(/reserved/i) })));
  // Refused, so kept on the server, and not said again.
  expect(bundlesOnServer(made)).toHaveLength(1);
  pc.connect();
  expect(await pc.work()).toEqual([]);
  expect(made.said).toHaveLength(1);
});

it("on Windows a reserved name is refused wherever it sits in the path, the console's names and the superscript ports included", async () => {
  const made = world();
  const pc = desk(made, "Tower", "win32");
  const paths = ["C:\\work\\AUX\\inner.txt", "C:/work/nul/deep/inner.txt", "C:\\work\\CONIN$", "C:\\work\\conout$.log", "C:\\work\\COM\u00b9", "C:\\work\\lpt\u00b2.txt", "C:\\work\\COM\u00b3\\x.txt"];
  pc.connect();
  for (const path of paths) void pc.write(path, "lost\n");
  pc.sleep(1);
  pc.connect();
  expect(await pc.work()).toEqual([]);
  expect(made.said[0]!.report.refused).toEqual(paths.map((path) => ({ path, reason: expect.stringMatching(/reserved/i) })));
  expect(made.said[0]!.report.refused.map((entry) => entry.reason.split('"')[1])).toEqual(["AUX", "nul", "CONIN$", "conout$.log", "COM\u00b9", "lpt\u00b2.txt", "COM\u00b3"]);
});

it("the same names are ordinary files on a Mac", async () => {
  const made = world();
  const maple = asleep(made, { "aux.txt": "fine\n", "con": "fine too\n" });
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["aux.txt", "con"]);
});

it("the desktop's own path rules hold at the return: its protected folders, and no relative path", async () => {
  const made = world();
  const maple = asleep(made, { "app-data/settings.json": "{}\n", "fine.txt": "fine\n" });
  // A record changed on the server to a relative path.
  const [bundle] = bundlesOnServer(made);
  const file = join(bundle!.directory, "bundle.json");
  const target = JSON.stringify(maple.path("fine.txt")).slice(1, -1);
  writeFileSync(file, readFileSync(file, "utf8").replace(target, "../outside/fine.txt"));
  mkdirSync(maple.path("app-data"));
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual([]);
  expect(existsSync(join(maple.disk, "..", "outside"))).toBe(false);
  expect(made.said[0]!.report.returned).toEqual([]);
  expect(made.said[0]!.report.refused).toEqual([
    { path: maple.path("app-data/settings.json"), reason: expect.stringMatching(/cannot be accessed/) },
    { path: "../outside/fine.txt", reason: expect.stringMatching(/absolute path/) },
  ]);
});

it("two open writes to one path return the last one, once", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  void maple.write(maple.path("draft.md"), "first draft\n");
  void maple.write(maple.path("draft.md"), "second draft\n");
  maple.sleep(1);
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["draft.md"]);
  expect(maple.text("draft.md")).toBe("second draft\n");
});

it("a file of the same length at the noted name is not taken for the returned one", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  void maple.write(maple.path("plan.txt"), "bot's plan\n");
  // The computer took the write, then slept before it ran it.
  expect((await maple.take())!.operation.path).toBe(maple.path("plan.txt"));
  maple.sleep(1);
  // The person made a file there meanwhile: the same size, other words.
  writeFileSync(maple.path("plan.txt"), "her own 12\n");
  expect(Buffer.byteLength("her own 12\n")).toBe(Buffer.byteLength("bot's plan\n"));
  maple.connect();
  await maple.work();
  expect(maple.text("plan.txt")).toBe("her own 12\n");
  expect(maple.text("plan-2.txt")).toBe("bot's plan\n");
  expect(made.said.map((line) => line.report.keptBoth)).toEqual([[{ existing: maple.path("plan.txt"), returned: maple.path("plan-2.txt") }]]);
});

it("a yes after a no ends the no, also when the return is cut part of the way", async () => {
  const made = world();
  const maple = asleep(made, { "one.txt": "1\n", "two.txt": "2\n" });
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.asked).toHaveLength(1);
  // They allow the computer: the first file is written, then the connection is cut.
  made.bridges.setAccess(ADA, "Maple", "always");
  maple.connect();
  await maple.work((operation) => (operation.path === maple.path("two.txt") ? "drop" : undefined));
  maple.quit();
  await new Promise((resolve) => setImmediate(resolve));
  expect(maple.files()).toEqual(["one.txt"]);
  // Back to Ask every time: the earlier no is over, so what is left asks again.
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = true;
  maple.connect();
  await maple.work();
  expect(made.asked).toHaveLength(2);
  expect(maple.files()).toEqual(["one.txt", "two.txt"]);
});

it("the return's notes are the server account's own file", async () => {
  const made = world();
  const maple = asleep(made, { "one.txt": "1\n" });
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  const notes = join(bundlesOnServer(made)[0]!.directory, "return.json");
  expect(existsSync(notes)).toBe(true);
  if (process.platform !== "win32") expect(statSync(notes).mode & 0o777).toBe(0o600);
});

it("a pending card stays single and a no lasts just one accepted wake", async () => {
  const made = world();
  const maple = asleep(made, { "one.txt": TEXT });
  made.bridges.setAccess(ADA, "Maple", "ask");
  let decline!: (answer: boolean) => void;
  made.state.answer = new Promise<boolean>((resolve) => { decline = resolve; });
  maple.connect();
  await maple.work();
  maple.connect();
  await maple.work();
  expect(made.asked).toHaveLength(1);
  decline(false);
  await maple.work();
  expect(made.asked).toHaveLength(1);
  maple.sleep(2);
  maple.connect();
  await maple.work();
  expect(made.asked).toHaveLength(2);
  maple.sleep(3);
  made.state.answer = true;
  maple.connect();
  await maple.work();
  expect(made.asked).toHaveLength(3);
  expect(maple.text("one.txt")).toBe(TEXT);
});

it("short drops do not accumulate into a new wake, a full offline interval does", async () => {
  const clock = { home: world().home, now: 1000000 };
  const made = lidWorld(clock);
  cleanup.push(made.close);
  const maple = asleep(made, { "one.txt": TEXT });
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  await maple.work();
  for (let i = 0; i < 5; i++) {
    maple.quit();
    clock.now += 10000;
    maple.connect();
    await maple.work();
  }
  expect(made.asked).toHaveLength(1);
  maple.quit();
  clock.now += 40000;
  maple.connect();
  await maple.work();
  expect(made.asked).toHaveLength(2);
});

it.each([false, true])("an answer pending through a short reconnect still covers the same files (quit: %s)", async quit => {
  const made = world();
  const maple = asleep(made, { "one.txt": TEXT });
  made.bridges.setAccess(ADA, "Maple", "ask");
  let approve!: (answer: boolean) => void;
  made.state.answer = new Promise<boolean>(resolve => { approve = resolve; });
  maple.connect();
  await maple.work();
  if (quit) maple.quit();
  maple.connect();
  await maple.work();
  approve(true);
  await maple.work();
  expect(maple.text("one.txt")).toBe(TEXT);
  expect(made.asked).toHaveLength(1);
});

function capturedSleeps(made: LidWorld, names: string[]): Desk {
  const maple = desk(made);
  maple.connect();
  maple.quit();
  names.forEach((name, index) => {
    captureSleepWork({
      handoffRoot: made.root, person: ADA, computerId: maple.tag, sequence: index + 1,
      jobs: [{ id: `write-${index}`, botId: BOT, threadId: THREAD, sent: false,
        operation: { action: "write_file", path: maple.path(name), content: String(index), encoding: "utf8" } }],
    });
  });
  expect(bundlesOnServer(made)).toHaveLength(names.length);
  return maple;
}

it("two sleeps targeting the same file never open concurrent computer cards", async () => {
  const made = world();
  const maple = capturedSleeps(made, ["notes.txt", "notes.txt"]);
  made.bridges.setAccess(ADA, "Maple", "ask");
  let approve!: (answer: boolean) => void;
  made.state.answer = new Promise<boolean>(resolve => { approve = resolve; });
  maple.connect();
  await maple.work();
  expect(made.asked).toHaveLength(1);
  approve(true);
  await maple.work();
  expect(maple.text("notes.txt")).toBe("0");
  expect(maple.text("notes-2.txt")).toBe("1");
  expect(bundlesOnServer(made)).toEqual([]);
});

it("returns all twelve sleep bundles in one connection beyond the bridge queue limit", async () => {
  const made = world();
  const names = Array.from({ length: 12 }, (_, i) => `report-${i}.txt`);
  const maple = capturedSleeps(made, names);
  maple.connect();
  await maple.work();
  expect(maple.files()).toHaveLength(12);
  names.forEach((name, i) => expect(maple.text(name)).toBe(String(i)));
  expect(bundlesOnServer(made)).toEqual([]);
});

it("waits for a bridge slot when ordinary jobs fill the queue on wake", async () => {
  const made = world();
  const maple = capturedSleeps(made, ["saved.txt"]);
  maple.connect();
  const jobs = Array.from({ length: 8 }, (_, i) => maple.write(maple.path(`live-${i}.txt`), TEXT));
  await maple.work();
  await Promise.all(jobs);
  expect(maple.has("saved.txt")).toBe(true);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("returns five MiB through bounded exclusive writes and leaves no partial destination", async () => {
  const made = world();
  const big = "é".repeat(5 * 512 * 1024);
  const maple = asleep(made, { "large.txt": big });
  maple.connect();
  const sent = await maple.work(op => {
    if (op.action === "write_file") {
      expect(maple.has("large.txt")).toBe(false);
      expect(op.content!.length).toBeLessThan(1_500_000);
    }
  });
  expect(sent.filter(op => op.action === "write_file").length).toBeGreaterThan(1);
  expect(maple.text("large.txt") === big).toBe(true);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("only the owner can recover a refusal and a download survives until removal", async () => {
  const made = world();
  const maple = asleep(made, { "notes.txt": TEXT });
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  await maple.work();
  const [file] = made.bridges.keptFiles(ADA, THREAD);
  expect(file!.name).toBe("notes.txt");
  expect(made.bridges.keptFiles("other", THREAD)).toEqual([]);
  expect(made.bridges.keptFiles(ADA, "other")).toEqual([]);
  expect(made.bridges.changeKept("other", THREAD, [file!.id], "remove")).toBe(false);
  expect(made.bridges.changeKept(ADA, THREAD, [file!.id], "saved")).toBe(true);
  expect(made.bridges.keptFiles(ADA, THREAD)[0]?.saved).toBe(true);
  expect(made.bridges.changeKept(ADA, THREAD, [file!.id], "remove")).toBe(true);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("retrying one refusal keeps the other visible and stops sending on another no", async () => {
  const made = world();
  const maple = asleep(made, { "first.txt": TEXT, "second.txt": TEXT });
  made.bridges.setAccess(ADA, "Maple", "ask");
  made.state.answer = false;
  maple.connect();
  await maple.work();
  const files = () => made.bridges.keptFiles(ADA, THREAD);
  const first = files()[0]!.id;
  expect(made.bridges.changeKept(ADA, THREAD, [first], "retry")).toBe(true);
  await maple.work();
  expect(files()).toHaveLength(2);
  expect(files()[0]).toMatchObject({ queued: false, again: true });
  made.state.answer = true;
  expect(made.bridges.changeKept(ADA, THREAD, [first], "retry")).toBe(true);
  await maple.work();
  expect(maple.files()).toEqual(["first.txt"]);
  expect(files().map(file => file.name)).toEqual(["second.txt"]);
});

it("an updated app can recover a file refused by an older app", async () => {
  const made = world();
  const maple = asleep(made, { "large.txt": "a".repeat(1_200_000) });
  maple.chunked = false;
  maple.connect();
  await maple.work();
  expect(made.bridges.keptFiles(ADA, THREAD)[0]?.reason).toBe("legacy");
  maple.chunked = true;
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual(["large.txt"]);
});

it("keeps verification offsets above one GiB valid without changing attachment staging", async () => {
  const { desktopBridgeOperation } = await import("./desktop-bridge-operation.ts");
  const read = { action: "read_file", path: "report", encoding: "base64", offset: 2 ** 31 };
  expect(desktopBridgeOperation.safeParse(read).success).toBe(true);
  expect(desktopBridgeOperation.safeParse({ ...read, action: "stage_file" }).success).toBe(false);
});

it.each(["before", "during"])("follows a parent linked %s sleep", async when => {
  const made = world();
  const maple = desk(made);
  mkdirSync(maple.path("other"));
  const link = () => symlinkSync(maple.path("other"), maple.path("work"), "junction");
  if (when === "before") link();
  asleep(made, { "work/sub/result.txt": TEXT }, maple);
  if (when === "during") link();
  maple.connect();
  await maple.work();
  expect(maple.text("other/sub/result.txt")).toBe(TEXT);
  expect(made.said[0]?.report.returned).toEqual([maple.path("work/sub/result.txt")]);
  expect(bundlesOnServer(made)).toEqual([]);
});

it("never invents a file for a folder destination or trailing separator", async () => {
  const made = world();
  const maple = desk(made);
  mkdirSync(maple.path("folder"));
  maple.connect();
  void maple.write(maple.path("folder"), TEXT);
  void maple.write(maple.path("other") + "/", TEXT);
  maple.sleep(1);
  maple.connect();
  await maple.work();
  expect(maple.files()).toEqual([]);
  expect(made.said[0]?.report.refused).toHaveLength(2);
});

it("retries a failed announcement without sending the file again", async () => {
  const made = world();
  const maple = asleep(made, { "plan.txt": TEXT });
  const push = made.said.push.bind(made.said);
  made.said.push = () => { throw new Error("busy"); };
  maple.connect();
  await maple.work();
  made.said.push = push;
  maple.connect();
  expect(await maple.work()).toEqual([]);
  expect(made.said[0]?.report.returned).toEqual([maple.path("plan.txt")]);
  expect(bundlesOnServer(made)).toEqual([]);
});

function turnWrite(made: LidWorld, maple: Desk, active = () => true) {
  return requestOnTurnDesktop(made.bridges, () => undefined, ADA,
    { action: "write_file", path: maple.path("note.txt"), content: TEXT },
    active, undefined, { threadId: THREAD, botId: BOT, desktopId: maple.registration.id })
    .catch((error: Error) => error.message);
}

it("resumes the same turn's pending write with the verified sibling on wake", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  const pending = turnWrite(made, maple);
  maple.sleep(1);
  writeFileSync(maple.path("note.txt"), "mine");
  maple.connect();
  await maple.work();
  expect(await pending).toEqual({ content: [{ type: "text", text: expect.stringContaining(maple.path("note-2.txt")) }] });
  expect(maple.text("note-2.txt")).toBe(TEXT);
  expect(maple.text("note.txt")).toBe("mine");
});

it("returns a tool error to the waiting turn when the computer refuses the return", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  const pending = turnWrite(made, maple);
  maple.sleep(1);
  mkdirSync(maple.path("note.txt"));
  maple.connect();
  await maple.work();
  expect(await pending).toMatchObject({ isError: true });
  expect(bundlesOnServer(made)).toHaveLength(1);
});

it("keeps the turn waiting across a second disconnect during the return", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  const pending = turnWrite(made, maple);
  maple.sleep(1);
  maple.connect();
  await maple.work(() => "drop");
  maple.quit();
  maple.connect();
  await maple.work();
  expect(await pending).toEqual({ content: [{ type: "text", text: expect.stringContaining(maple.path("note.txt")) }] });
  expect(maple.text("note.txt")).toBe(TEXT);
});

it("releases a deleted thread without waiting for another wake", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  const pending = turnWrite(made, maple);
  maple.sleep(1);
  made.bridges.forgetThread(THREAD);
  expect(await pending).toMatchObject({ isError: true });
  expect(bundlesOnServer(made)).toEqual([]);
});

it("settles the live write even when the announcement throws", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  const pending = turnWrite(made, maple);
  maple.sleep(1);
  made.said.push = () => { throw new Error("busy"); };
  maple.connect();
  await maple.work();
  expect(maple.text("note.txt")).toBe(TEXT);
  expect(await Promise.race([pending, Promise.resolve("still waiting")])).toMatchObject({
    content: [{ text: expect.stringContaining(maple.path("note.txt")) }],
  });
});

it("keeps the desktop proxy write alive beyond 720 seconds of sleep", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  let started!: () => void;
  const writing = new Promise<void>(resolve => { started = resolve; });
  const server = createServer(async (req, res) => {
    req.resume();
    const result = turnWrite(made, maple);
    started();
    res.end(JSON.stringify({ result: await result }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing proxy test address");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  try {
    const pending = userSandboxProxyRequest({
      jsonrpc: "2.0", method: "tools/call", id: 1,
      params: { name: "write_file", arguments: { path: maple.path("note.txt"), content: TEXT } },
    }, { server: "sagax-desktop", url: "http://127.0.0.1:" + address.port, token: "test" });
    await Promise.race([writing, pending]);
    maple.sleep(1);
    await vi.advanceTimersByTimeAsync(721_000);
    vi.useRealTimers();
    maple.connect();
    await maple.work();
    expect(await pending).toMatchObject({ id: 1, result: { content: [{ text: expect.stringContaining(maple.path("note.txt")) }] } });
  } finally {
    timeout.mockRestore();
    vi.useRealTimers();
  }
});

it("parks the watchdog across a long sleep and ends the wait on return", async () => {
  let now = 0;
  const onStall = vi.fn();
  const dog = new TurnWatchdog({ stallMs: 1200000, toolStallMs: 7200000, checkMs: 60000, now: () => now, onStall });
  dog.watch(THREAD, BOT);
  dog.observe({ eventId: "write", threadId: THREAD, provider: "harness", createdAt: new Date().toISOString(),
    type: "item.started", itemType: "tool", itemId: "write" });
  const host = createLidReturnHost(() => ({ bus: { publish: (event: RuntimeEvent) => dog.noteWait(event) } }));
  const made = lidWorld(undefined, { ...host, atRest: undefined, rule: undefined, threadOpen: () => true, announce: () => {} });
  cleanup.push(made.close);
  const maple = desk(made);
  maple.connect();
  const pending = turnWrite(made, maple);
  maple.sleep(1);
  now = 7200001;
  dog.sweep();
  expect(onStall).not.toHaveBeenCalled();
  expect(dog.peek(THREAD)?.waitingOnComputer).toBe(true);
  maple.connect();
  await maple.work();
  await pending;
  expect(dog.peek(THREAD)?.waitingOnComputer).toBe(false);
});

it.each(["delete", "shutdown", "stop", "expire", "return", "writing", "approval"])("reports the actual desktop wait ending on %s", async action => {
  const publish = vi.fn();
  const appendMessage = vi.fn();
  const host = createLidReturnHost(() => ({
    bus: { publish }, languageOfPerson: () => "en", botThreadReadable: () => true,
    store: { bot: () => ({ id: BOT }), groupByThread: () => undefined, taskByThread: () => ({}), appendMessage },
  }));
  const made = lidWorld(undefined, { ...host, atRest: undefined, rule: undefined, announce: () => {} });
  cleanup.push(made.close);
  const maple = desk(made);
  maple.connect();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    let active = true;
    const pending = turnWrite(made, maple, () => active);
    maple.sleep(1);
    expect.soft(appendMessage).toHaveBeenCalledWith(THREAD, expect.objectContaining({
      kind: "text", text: expect.stringMatching(/computer.*15 minutes/),
    }));
    if (action === "delete") made.bridges.forgetThread(THREAD);
    if (action === "shutdown") made.bridges.close();
    if (action === "stop") { active = false; await vi.advanceTimersByTimeAsync(1000); }
    if (action === "return") { maple.connect(); await maple.work(); }
    if (action === "writing" || action === "approval") {
      await vi.advanceTimersByTimeAsync(899_000);
      let allow!: (value: boolean) => void;
      if (action === "approval") {
        made.bridges.setAccess(ADA, "Maple", "ask");
        made.state.answer = new Promise<boolean>(resolve => { allow = resolve; });
      }
      maple.connect();
      if (action === "approval") {
        await maple.work();
        expect(made.asked).toHaveLength(1);
      }
      await vi.advanceTimersByTimeAsync(1000);
      expect.soft(appendMessage.mock.calls.at(-1)?.[1].text).toMatch(/return is pending/);
      expect.soft(await Promise.race([pending, Promise.resolve("waiting")])).toMatchObject({
        isError: true, content: [{ text: expect.stringContaining("return is pending") }],
      });
      if (action === "approval") allow(true);
      await maple.work();
      expect(maple.text("note.txt")).toBe(TEXT);
    }
    if (action === "expire") {
      await vi.advanceTimersByTimeAsync(899_999);
      expect(publish).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect.soft(appendMessage).toHaveBeenLastCalledWith(THREAD, expect.objectContaining({
        kind: "text", text: "Stopped waiting for the computer after 15 minutes. The file is kept on the server for return when the computer wakes up.",
      }));
      expect(await Promise.race([pending, Promise.resolve("still waiting")])).toMatchObject({ isError: true });
      expect.soft(await pending).toMatchObject({ content: [{ text: expect.stringContaining("kept on the server") }] });
      const rows = appendMessage.mock.calls.map(([, row]) => row);
      rows.push({ role: "bot", kind: "text", text: "Actual reply" });
      const reply = createSmsReplyAfter(() => ({ store: { messagesFor: () => rows } }));
      expect.soft(reply(THREAD, "")).toBe("Actual reply");
      expect(bundlesOnServer(made)).toHaveLength(1);
    }
    await pending;
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "turn.wait_ended", outcome: action === "return" ? "acquired" : ["expire", "writing", "approval"].includes(action) ? "gave_up" : "stopped",
    }));
  } finally { vi.useRealTimers(); }
});

it("reports an unconfirmed write when sleep storage fails", async () => {
  const made = world();
  const maple = desk(made);
  maple.connect();
  writeFileSync(made.root, "not a directory");
  const pending = turnWrite(made, maple);
  maple.sleep(1);
  expect(await pending).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("not confirmed") }] });
});
