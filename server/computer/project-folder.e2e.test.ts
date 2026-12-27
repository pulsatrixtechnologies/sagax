// A bot's project folder follows it between two computers (#9624): real
// server, two paired desktops of one person, the real agent MCP process and
// desktop connectors. Only the model is fake; files live in the fixture home.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../../scripts/control-omb.ts";
import { createComputerSharing, type SharedFolder } from "../../electron/computer-sharing.mjs";

let fixture: VerificationServer;
let proxy: ChildProcess;
let env: { id: string; origin: string; name: string };
let sequence = 0;
const waiting = new Map<number, (value: any) => void>();
const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const response = await fetch(`${fixture.info.url}${path}`, {
    method, headers: { "content-type": "application/json", origin: fixture.info.url, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as any };
};
const rpc = (method: string, params?: unknown): Promise<any> => new Promise((resolve, reject) => {
  const id = ++sequence;
  const timeout = setTimeout(() => { waiting.delete(id); reject(new Error(`MCP ${method} timed out`)); }, 40_000);
  waiting.set(id, value => { clearTimeout(timeout); resolve(value); });
  proxy.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
});

/** One of the person's computers: its own paired session, desktop connector
 * and shared "site" folder. */
interface Desktop { token: string; folder: SharedFolder; root: string; id: () => string; close: () => void; /** Writes left before this computer goes away mid-job; -1 never. */ dropAfter: number;
  /** A file this computer refuses to overwrite, as if it changed under the copy. */ refuse: string;
  sleep: () => Promise<void>; wake: () => Promise<void>;
  /** What happens on this computer just before a write lands. */ meanwhile?: (path: string) => void }
let first: Desktop;
let second: Desktop;

async function desktop(name: string): Promise<Desktop> {
  const opened = await api("POST", "/api/auth/pairing", { label: name, scopes: ["admin", "client"] });
  const paired = (await api("POST", "/api/auth/pair", { code: opened.body.code })).body;
  const root = join(fixture.info.dataDir, name, "site");
  mkdirSync(root, { recursive: true });
  const folder: SharedFolder = { id: randomUUID(), name: "site", path: realpathSync(root), write: true };
  const file = join(fixture.info.dataDir, `${name}-profile`, "computer-sharing.json");
  const self = { token: paired.token, folder, root, dropAfter: -1, refuse: "" } as Desktop;
  let asleep = false;
  let lastPoll: { url: string; init: RequestInit } | undefined;
  const connector = createComputerSharing({
    file, environments: () => [env], cuaConnection: async () => null, enabled: async () => true,
    fetch: async (url: string, init: RequestInit) => {
      const request = { ...init, headers: { ...init.headers, authorization: `Bearer ${paired.token}` } };
      if (asleep) return new Response("{}", { status: 503 });
      if (url.endsWith("/poll")) lastPoll = { url, init: request };
      const response = await fetch(url, request);
      if (!url.endsWith("/poll") || (self.dropAfter < 0 && !self.refuse && !self.meanwhile) || !response.ok) return response;
      const job = await response.clone().json() as any;
      const operation = job?.operation ?? job?.job?.operation;
      if (operation?.action !== "write_file") return response;
      self.meanwhile?.(operation.path);
      if (self.refuse && operation.path === self.refuse && operation.expected_sha256) {
        operation.expected_sha256 = "0".repeat(64);
        return new Response(JSON.stringify(job), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (self.dropAfter < 0) return response;
      if (self.dropAfter > 0) { self.dropAfter -= 1; return response; }
      // The computer goes away with a write in flight.
      self.dropAfter = -1;
      await fetch(url.replace(/poll$/, "disconnect"), { ...request, method: "POST", body: "{}" });
      return new Response("{}", { status: 503 });
    },
  });
  await connector.save(env, { folders: [folder], terminal: true, computer: false }, await connector.identity(env));
  await vi.waitFor(() => expect(connector.state(env.id).connected).toBe(true), { timeout: 8000 });
  self.id = () => JSON.parse(readFileSync(file, "utf8")).records[env.id].id;
  self.close = () => connector.close();
  self.sleep = async () => {
    await vi.waitFor(() => expect(lastPoll).toBeDefined(), { timeout: 30_000 });
    asleep = true;
    await fetch(lastPoll!.url.replace(/poll$/, "disconnect"), { ...lastPoll!.init, method: "POST", body: "{}", signal: undefined });
  };
  self.wake = async () => {
    asleep = false;
    await vi.waitFor(async () => expect((await rpc("tools/call", { name: "list_shared_computers", arguments: {} })).result.content[0].text).toContain(self.id()), { timeout: 30_000 });
  };
  return self;
}

const tool = async (computer: Desktop, action: string, rest = {}) =>
  (await rpc("tools/call", { name: "shared_computer", arguments: { computer_id: computer.id(), folder_id: computer.folder.id, action, ...rest } })).result;
const said = (result: any) => (result.content as Array<{ text: string }>).map(part => part.text).join("\n");
const put = (computer: Desktop, path: string, content: string, at?: Date) => {
  const file = join(computer.root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  if (at) utimesSync(file, at, at);
};
const get = (computer: Desktop, path: string) => readFileSync(join(computer.root, path), "utf8");

/** A fresh bot and its turn's agent tools, asked by the person. */
async function newBot(name: string): Promise<void> {
  proxy?.kill();
  const bot = (await api("POST", "/api/bots", { name })).body.bot;
  const dump = join(fixture.info.dataDir, "fake-claude-dump.json");
  rmSync(dump, { force: true });
  expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "Work on the site project." }, { authorization: `Bearer ${first.token}` })).status).toBe(202);
  await vi.waitFor(() => expect(existsSync(dump)).toBe(true), { timeout: 15_000 });
  const agents = JSON.parse(readFileSync(dump, "utf8")).mcpConfig.mcpServers.agents;
  proxy = spawn(agents.command, agents.args, { env: { PATH: process.env.PATH, HOME: fixture.info.dataDir, ...agents.env }, stdio: ["pipe", "pipe", "pipe"] });
  createInterface({ input: proxy.stdout! }).on("line", line => { const msg = JSON.parse(line); waiting.get(msg.id)?.(msg); waiting.delete(msg.id); });
  await rpc("initialize", { protocolVersion: "2024-11-05" });
  for (const computer of [first, second]) { rmSync(computer.root, { recursive: true, force: true }); mkdirSync(computer.root, { recursive: true }); }
}

beforeAll(async () => {
  fixture = await launchVerificationServer({ FAKE_CLAUDE_MODE: "hang" });
  expect((await api("PATCH", "/api/config", { features: { sharedComputers: true } })).status).toBe(200);
  env = { id: "hosted-fixture", name: "Hosted fixture", origin: fixture.info.url };
  first = await desktop("laptop");
  second = await desktop("studio");
}, 60_000);

afterAll(async () => {
  first?.close(); second?.close(); proxy?.kill();
  await fixture?.close();
});

describe.skipIf(process.platform === "win32")("a project folder that follows the bot", () => {
  it("is saved as the work goes and restored on the other computer, without dependencies or build outputs", async () => {
    await newBot("Follow tester");
    put(first, "index.html", "<h1>v1</h1>");
    put(first, "src/app.js", "one");
    put(first, "node_modules/dep/index.js", "dependency");
    put(first, "dist/bundle.js", "built");
    put(first, ".git/config", "[core]");
    expect(said(await tool(first, "project_folder"))).toContain("follows you");
    // Saved as the work goes: the bot's own write, then a command's output.
    expect((await tool(first, "write_file", { path: "notes.md", content: "kept" })).isError).toBeUndefined();
    expect((await tool(first, "run_command", { command: "echo two > src/app.js" })).isError).toBeUndefined();

    const resumed = await tool(second, "list_files");
    expect(said(resumed)).toContain("brought up to date on");
    expect(get(second, "index.html")).toBe("<h1>v1</h1>");
    expect(get(second, "src/app.js")).toBe("two\n");
    expect(get(second, "notes.md")).toBe("kept");
    for (const excluded of ["node_modules", "dist", ".git"]) expect(existsSync(join(second.root, excluded)), excluded).toBe(false);

    // And back again, with nothing to report as a second copy.
    expect((await tool(second, "write_file", { path: "from-second.md", content: "hello" })).isError).toBeUndefined();
    const back = said(await tool(first, "list_files"));
    expect(back).not.toContain("two computers");
    expect(get(first, "from-second.md")).toBe("hello");
  }, 90_000);

  it("keeps both copies when the folder changed on two computers, the most recent one as the folder", async () => {
    const kept = (computer: Desktop) => readdirSync(computer.root).filter(name => name.startsWith("Other copy (")).sort();
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    await newBot("Two copies tester");
    put(first, "plan.txt", "start");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    expect(get(second, "plan.txt")).toBe("start");

    // The saved copy is the more recent one: the computer the bot resumes on keeps its own beside it.
    put(first, "plan.txt", "from the first", later(1));
    put(second, "plan.txt", "from the second", later(2));
    const notes = said(await tool(first, "list_files"));
    expect(notes).toContain("changed on two computers");
    expect(notes).toContain("Tell the person");
    expect(get(first, "plan.txt")).toBe("from the second");
    expect(kept(first)).toHaveLength(1);
    expect(kept(first)[0]).toMatch(/\d{4}-\d{2}-\d{2} \d{2}h\d{2} UTC\)$/);
    expect(get(first, `${kept(first)[0]}/plan.txt`)).toBe("from the first");

    // The computer the bot resumes on holds the more recent copy: it stays the
    // folder, and the saved one is written beside it.
    await tool(second, "list_files");
    put(second, "plan.txt", "saved work", later(3));
    put(first, "plan.txt", "newest", later(4));
    expect(said(await tool(second, "run_command", { command: "true" }))).toBe('{"exitCode":0,"output":""}');
    const again = said(await tool(first, "list_files"));
    expect(again).toContain("changed on two computers");
    expect(get(first, "plan.txt")).toBe("newest");
    expect(kept(first).map(name => get(first, `${name}/plan.txt`))).toContain("saved work");
    await tool(second, "list_files");
    expect(get(second, "plan.txt")).toBe("newest");
  }, 90_000);

  it("does not count a system metadata file or a file only one computer has as a second copy", async () => {
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    await newBot("Metadata tester");
    put(first, "plan.txt", "v1");
    await tool(first, "project_folder");
    // Never in step: its folder only holds a newer file of the system.
    put(second, ".DS_Store", "finder", later(5));
    expect(said(await tool(second, "list_files"))).not.toContain("two computers");
    expect(get(second, "plan.txt")).toBe("v1");

    // Already in step: newer work on the first, then stray files on the second.
    await tool(first, "write_file", { path: "added.txt", content: "added on the first" });
    await tool(first, "run_command", { command: "echo v2 > plan.txt" });
    put(second, "Thumbs.db", "thumbs", later(6));
    put(second, "scratch.txt", "only on the second", later(6));
    expect(said(await tool(second, "list_files"))).not.toContain("two computers");
    expect(get(second, "plan.txt")).toBe("v2\n");
    expect(get(second, "added.txt")).toBe("added on the first");
    await tool(first, "list_files");
    expect(get(first, "plan.txt")).toBe("v2\n");
    expect(get(first, "added.txt")).toBe("added on the first");
    expect(get(first, "scratch.txt")).toBe("only on the second");
    expect(existsSync(join(first.root, "Thumbs.db"))).toBe(false);
  }, 90_000);

  it("keeps updating the listed files of a folder with more than 200 entries", async () => {
    await newBot("Large folder tester");
    const name = (index: number) => `f${String(index).padStart(3, "0")}.txt`;
    for (let index = 0; index < 205; index += 1) put(first, name(index), "old");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    put(second, "f000.txt", "edited on the second", new Date(Date.now() + 60_000));
    const notes = said(await tool(first, "list_files"));
    expect(notes).toContain("more than 200 entries");
    expect(get(first, "f000.txt")).toBe("edited on the second");
    expect(notes).not.toContain("two computers");
  }, 120_000);

  it("never writes a second kept copy over the first one", async () => {
    await newBot("Same minute tester");
    const sameMinute = new Date("2030-01-01T10:00:00Z");
    put(first, "plan.txt", "start");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    for (const round of [1, 2]) {
      await tool(second, "list_files");
      put(second, "plan.txt", `saved ${round}`, new Date(sameMinute.getTime() + round * 3_600_000));
      put(first, "plan.txt", `kept ${round}`, sameMinute);
      expect(said(await tool(first, "list_files"))).toContain("two computers");
    }
    const kept = readdirSync(first.root).filter(entry => entry.startsWith("Other copy ("));
    expect(kept.map(entry => get(first, `${entry}/plan.txt`)).sort()).toEqual(["kept 1", "kept 2"]);
  }, 90_000);

  it("asks which project a differently named folder is for, instead of merging two", async () => {
    await newBot("Two projects tester");
    put(first, "alpha.txt", "alpha");
    await tool(first, "project_folder");
    put(second, "beta/beta.txt", "beta");
    const asked = await tool(second, "project_folder", { path: "beta" });
    expect(asked.isError).toBe(true);
    expect(said(asked)).toContain('name "site"');
    expect(readdirSync(join(second.root, "beta"))).toEqual(["beta.txt"]);

    // Said to be the same project under another path: it follows there.
    expect(said(await tool(second, "project_folder", { path: "beta", name: "site" }))).toContain("follows you");
    expect(get(second, "beta/alpha.txt")).toBe("alpha");

    // Said to be a new project: nothing of the old one goes into it.
    await newBot("New project tester");
    put(first, "alpha.txt", "alpha");
    await tool(first, "project_folder");
    put(second, "beta/beta.txt", "beta");
    expect(said(await tool(second, "project_folder", { path: "beta", name: "new" }))).toContain("follows you");
    expect(readdirSync(join(second.root, "beta"))).toEqual(["beta.txt"]);
    expect(existsSync(join(second.root, "alpha.txt"))).toBe(false);
  }, 90_000);

  it("leaves a listing as it was for the bot", async () => {
    await newBot("Listing tester");
    put(first, "a.txt", "a");
    expect(said(await tool(first, "list_files"))).not.toContain("stats");
  }, 60_000);

  it("follows a file that is removed and comes back with the same content", async () => {
    const command = async (line: string) => expect((await tool(first, "run_command", { command: line })).isError).toBeUndefined();
    await newBot("Comes back tester");
    put(first, "config.json", "{}");
    put(first, "a.txt", "same words");
    await tool(first, "project_folder");

    await command("mv config.json ../config.aside");
    await command("mv ../config.aside config.json");
    await command("mv a.txt b.txt");
    await command("mv b.txt a.txt");
    await tool(second, "list_files");
    expect(get(second, "config.json")).toBe("{}");
    expect(get(second, "a.txt")).toBe("same words");
    expect(existsSync(join(second.root, "b.txt"))).toBe(false);
  }, 90_000);

  it("keeps both when the bot writes a file whose newer version never landed", async () => {
    const kept = (computer: Desktop) => readdirSync(computer.root).filter(entry => entry.startsWith("Other copy ("))
      .map(entry => get(computer, `${entry}/plan.txt`));
    await newBot("Stale write tester");
    put(first, "plan.txt", "v1");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    put(first, "plan.txt", "v2", new Date(Date.now() - 60_000));
    await tool(first, "run_command", { command: "true" });
    second.refuse = "plan.txt";
    expect(said(await tool(second, "list_files"))).toContain("not restored");
    second.refuse = "";
    const old = createHash("sha256").update("v1").digest("hex");
    expect((await tool(second, "write_file", { path: "plan.txt", content: "v1 and more", expected_sha256: old })).isError).toBeUndefined();

    expect(said(await tool(first, "list_files"))).toContain("two computers");
    expect(get(first, "plan.txt")).toBe("v1 and more");
    expect([...kept(first), ...kept(second)]).toContain("v2");
  }, 90_000);

  it("keeps the other copy once when the computer refuses one file of it", async () => {
    const kept = () => readdirSync(second.root).filter(entry => entry.startsWith("Other copy ("));
    await newBot("Refused file tester");
    put(first, "p.txt", "start");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    put(first, "p.txt", "saved work", new Date(Date.now() + 120_000));
    await tool(first, "run_command", { command: "true" });
    put(second, "p.txt", "held work", new Date(Date.now() + 60_000));
    second.refuse = "p.txt";
    const notes = said(await tool(second, "list_files"));
    expect(notes).toContain("two computers");
    expect(notes).toContain("not restored");
    for (let action = 0; action < 2; action += 1) {
      expect(said(await tool(second, "run_command", { command: "true" }))).not.toContain("two computers");
    }
    expect(kept()).toHaveLength(1);
    expect(get(second, `${kept()[0]}/p.txt`)).toBe("held work");
    second.refuse = "";
    await tool(second, "run_command", { command: "true" });
    expect(get(second, "p.txt")).toBe("saved work");
    expect(kept()).toHaveLength(1);
  }, 90_000);

  it("never overwrites an edit made between the scan and the restore", async () => {
    const kept = () => readdirSync(second.root).filter(entry => entry.startsWith("Other copy (")).map(entry => get(second, `${entry}/p.txt`));
    await newBot("Late edit tester");
    put(first, "p.txt", "start");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    put(first, "p.txt", "saved work");
    await tool(first, "run_command", { command: "true" });
    second.meanwhile = path => { if (path !== "p.txt") return; second.meanwhile = undefined; put(second, "p.txt", "typed just now", new Date(Date.now() - 60_000)); };
    expect(said(await tool(second, "list_files"))).toContain("not restored");
    expect(get(second, "p.txt")).toBe("typed just now");
    expect(said(await tool(second, "run_command", { command: "true" }))).toContain("two computers");
    expect([get(second, "p.txt"), ...kept()]).toContain("typed just now");
  }, 90_000);

  it("never overwrites a file the scan did not list", async () => {
    await newBot("Unlisted file tester");
    put(first, "start.txt", "start");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    put(first, "README.md", "saved");
    await tool(first, "run_command", { command: "true" });
    // As where names ignore case: the write meets a file the listing never named.
    second.meanwhile = path => { if (path === "README.md") put(second, "README.md", "another file"); };
    expect(said(await tool(second, "list_files"))).toContain("not restored");
    second.meanwhile = undefined;
    expect(get(second, "README.md")).toBe("another file");
  }, 90_000);

  const keptDir = (computer: Desktop) => readdirSync(computer.root).find(entry => entry.startsWith("Other copy ("))!;
  const keptFiles = (computer: Desktop) => readdirSync(join(computer.root, keptDir(computer))).sort();

  it("never overwrites a file inside the kept copy", async () => {
    await newBot("Two spellings tester");
    // One spelling on each computer, so the test holds on a disk that ignores case too.
    put(first, "README.md", "upper");
    put(first, "f.txt", "v1");
    await tool(first, "project_folder");
    put(second, "Readme.md", "mixed");
    await tool(second, "list_files");
    put(first, "f.txt", "from the first", new Date(Date.now() + 60_000));
    await tool(first, "run_command", { command: "true" });
    put(second, "f.txt", "from the second", new Date(Date.now() + 120_000));
    // As where names ignore case: the second spelling meets the first one's file.
    let stoodIn = false;
    second.meanwhile = path => {
      if (!path.startsWith("Other copy (") || !path.endsWith("/Readme.md") || existsSync(join(second.root, path))) return;
      stoodIn = true;
      put(second, path, "held");
    };
    expect(said(await tool(second, "list_files"))).toContain("two computers");
    second.meanwhile = undefined;
    const contents = keptFiles(second).map(name => get(second, `${keptDir(second)}/${name}`));
    expect(contents).toEqual(expect.arrayContaining(["upper", "mixed", "from the first", ...(stoodIn ? ["held"] : [])]));
  }, 90_000);

  it("finishes an interrupted kept copy without a second name for what already landed", async () => {
    await newBot("Interrupted kept copy tester");
    put(first, "a.txt", "one");
    put(first, "b.txt", "two");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    put(first, "a.txt", "saved work", new Date(Date.now() + 60_000));
    await tool(first, "run_command", { command: "true" });
    put(second, "a.txt", "newest", new Date(Date.now() + 120_000));
    second.dropAfter = 1;
    expect(said(await tool(second, "list_files"))).toContain("offline");
    await expect.poll(async () => (await rpc("tools/call", { name: "list_shared_computers", arguments: {} })).result.content[0].text, { timeout: 30_000 }).toContain(second.id());
    expect(said(await tool(second, "list_files"))).toContain("two computers");
    expect(keptFiles(second)).toEqual(["a.txt", "b.txt"]);
    expect(get(second, `${keptDir(second)}/a.txt`)).toBe("saved work");
  }, 120_000);

  const connected = (computer: Desktop) => expect.poll(async () => (await rpc("tools/call", { name: "list_shared_computers", arguments: {} })).result.content[0].text, { timeout: 30_000 }).toContain(computer.id());

  it("applies a win of the resumed computer once, not again after an interrupted restore", async () => {
    await newBot("Resumed win tester");
    put(first, "f.txt", "v1");
    await tool(first, "project_folder");
    await tool(second, "list_files");
    put(first, "f.txt", "from the first", new Date(Date.now() + 60_000));
    put(first, "new.txt", "new");
    await tool(first, "run_command", { command: "true" });
    put(second, "f.txt", "from the second", new Date(Date.now() + 120_000));
    // The second wins, then goes away while new.txt is restored.
    second.meanwhile = path => { if (path === "new.txt") second.dropAfter = 0; };
    expect(said(await tool(second, "list_files"))).toContain("offline");
    second.meanwhile = undefined;
    await tool(first, "run_command", { command: "true" });
    expect(get(first, "f.txt")).toBe("from the second");
    put(first, "f.txt", "later work", new Date(Date.now() + 180_000));
    await tool(first, "run_command", { command: "true" });
    await connected(second);
    expect(said(await tool(second, "list_files"))).toContain("changed on two computers");
    expect(get(second, "f.txt")).toBe("later work");
    await tool(first, "list_files");
    expect(get(first, "f.txt")).toBe("later work");
  }, 150_000);

  it("keeps a file and a folder of the same name in one kept copy", async () => {
    await newBot("File and folder tester");
    put(first, "a", "a file");
    put(first, "f.txt", "v1");
    await tool(first, "project_folder");
    put(second, "a/x.txt", "in a folder");
    await tool(second, "list_files");
    put(first, "f.txt", "from the first", new Date(Date.now() + 60_000));
    await tool(first, "run_command", { command: "true" });
    put(second, "f.txt", "from the second", new Date(Date.now() + 120_000));
    const notes = said(await tool(second, "list_files"));
    expect(notes).not.toContain("could not be kept");
    expect(notes).toContain("changed on two computers");
    expect(keptFiles(second)).toEqual(["a", "a (2)", "f.txt"]);
  }, 90_000);

  it("tells the person about an edit made on a file whose restore was interrupted, keeping a dot name", async () => {
    await newBot("Unfinished tester");
    put(first, ".env", "SITE=1");
    await tool(first, "project_folder");
    second.meanwhile = path => { if (path === ".env") second.dropAfter = 0; };
    expect(said(await tool(second, "list_files"))).toContain("offline");
    second.meanwhile = undefined;
    put(second, ".env", "SITE=2");
    await connected(second);
    const notes = said(await tool(second, "list_files"));
    expect(notes).toContain("unfinished");
    expect(notes).toContain("Tell the person");
  }, 120_000);

  it("has saved a write and a command before the computer goes away", async () => {
    await newBot("Gone away tester");
    put(first, "start.txt", "start");
    await tool(first, "project_folder");
    expect((await tool(first, "write_file", { path: "written.txt", content: "by the bot" })).isError).toBeUndefined();
    await first.sleep();
    await tool(second, "list_files");
    expect(get(second, "written.txt")).toBe("by the bot");

    await first.wake();
    await tool(first, "list_files");
    expect((await tool(first, "run_command", { command: "echo made > made.txt" })).isError).toBeUndefined();
    await first.sleep();
    await tool(second, "list_files");
    expect(get(second, "made.txt")).toBe("made\n");
    await first.wake();
  }, 150_000);

  it("finishes a restore that was interrupted halfway, without calling it a second copy", async () => {
    await newBot("Interrupted tester");
    for (let index = 0; index < 6; index += 1) put(first, `part-${index}.txt`, `content ${index}`);
    await tool(first, "project_folder");
    second.dropAfter = 2;
    const stopped = said(await tool(second, "list_files"));
    expect(stopped).toContain("offline");
    const landed = () => readdirSync(second.root).length;
    expect(landed()).toBeGreaterThan(0);
    expect(landed()).toBeLessThan(6);
    await expect.poll(async () => (await rpc("tools/call", { name: "list_shared_computers", arguments: {} })).result.content[0].text, { timeout: 30_000 }).toContain(second.id());
    const resumed = said(await tool(second, "list_files"));
    expect(resumed).not.toContain("two computers");
    for (let index = 0; index < 6; index += 1) expect(get(second, `part-${index}.txt`)).toBe(`content ${index}`);
    expect(readdirSync(second.root).filter(name => name.startsWith("Other copy ("))).toEqual([]);
  }, 120_000);
});
