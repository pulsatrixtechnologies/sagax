/** A server of its own whose bot is woken by an email (a confined turn), for the tests of what such a turn may do
 * (server/mail/confined-*.e2e.test.ts). A person's own turns run on it beside. */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

import { verificationServerEnvironment } from "../../scripts/control-omb.ts";
import { removeTempDir, waitForExit } from "./cleanup.ts";
import { freePortBlock } from "./ports.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server/testing/fake-claude-cli.ts");
export const FAKE_ACP = join(ROOT, "server/testing/fake-acp-cli.ts");
export const FAKE_CODEX = join(ROOT, "server/testing/fake-codex-app-server.ts");
export const FAKE_MCP = join(ROOT, "server/testing/fake-mcp-server.ts");

/** Removed with the server. */
export const homes: string[] = [];
const children: ChildProcess[] = [];
export async function closeMailServers(): Promise<void> {
  for (const child of children.splice(0)) await waitForExit(child, { signal: "SIGTERM" });
  for (const home of homes.splice(0)) await removeTempDir(home);
}

/** `more`: what the server is set with beside its Claude engine (other engines, tool servers); `prepares`: what its data
 * folder holds before it starts. */
export async function mailServer(engine: Record<string, string> = {}, more: { instances?: Record<string, unknown>; mcpServers?: Record<string, unknown>; prepares?: (home: string) => void } = {}) {
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const home = mkdtempSync(join(tmpdir(), "sagax-confined-writes-"));
  homes.push(home);
  const release = join(home, "release");
  const dumpFile = join(home, "dump.json");
  writeFileSync(join(home, "config.json"), JSON.stringify({ instances: {
    mail: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE }, environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290", ...engine } },
    ...more.instances,
  }, ...(more.mcpServers ? { mcpServers: more.mcpServers } : {}) }));
  more.prepares?.(home);
  const environment = () => ({ SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1", ...verificationServerEnvironment(process.env, home, port) });
  const boot = async () => {
    const child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "server/index.ts")], {
      cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
      env: environment(),
    });
    children.push(child);
    let output = "";
    child.stdout!.on("data", (chunk) => { output += String(chunk); });
    child.stderr!.on("data", (chunk) => { output += String(chunk); });
    await expect.poll(async () => {
      if (child.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
      try { return (await fetch(`${base}/api/health`)).ok; } catch { return false; }
    }, { timeout: 60_000, interval: 100 }).toBe(true);
  };
  await boot();
  /** Once every run is settled on disk: one that is not starts again. */
  const restarts = async () => {
    await expect.poll(() => (JSON.parse(readFileSync(join(home, "routines.json"), "utf8")).runs as any[]).every((run) => run.status === "completed"), { timeout: 30_000 }).toBe(true);
    await waitForExit(children.pop()!, { signal: "SIGTERM" });
    await boot();
  };
  const api = async (method: string, path: string, body?: unknown, bearer?: string) => {
    const response = await fetch(base + path, {
      method, headers: { origin: base, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  const makes = async (name: string, instanceId = "mail") => {
    const id = (await api("POST", "/api/bots", { name })).body.bot.id as string;
    expect((await api("PATCH", `/api/bots/${id}`, { modelSelection: { instanceId, model: "fake-model" } })).status).toBe(200);
    expect((await api("PATCH", `/api/bots/${id}`, { approvalMode: "ask" })).status).toBe(200);
    return id;
  };
  const bot = await makes("Nimbus");
  const main = async (id: string) => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id).threadId as string;
  /** The turn `start` gives, once its engine runs. */
  const turn = async (start: () => Promise<{ status: number; body: any }>) => {
    rmSync(dumpFile, { force: true });
    const sent = await start();
    expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
    let dump: any;
    await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 30_000 }).toBe(true);
    const comms = dump.mcpConfig.mcpServers.agents.env;
    const threadId = comms.SAGAX_THREAD_ID as string;
    const call = (path: string, body: Record<string, unknown>) => api("POST", `/api/internal/${path}`, body, comms.SAGAX_COMMS_TOKEN);
    const reads = async (path: string) => (await api("GET", `/api/internal/workspace/read?path=${encodeURIComponent(path)}`, undefined, comms.SAGAX_COMMS_TOKEN)).body.text as string;
    return { dump, threadId, call, reads, restricted: dump.argv.includes("--restricted") as boolean };
  };
  const messages = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages?limit=200`)).body.messages as any[];
  /** Every row a bot's conversations hold, with its conversation. */
  const rowsOf = async (id: string): Promise<any[]> => {
    const { tasks } = (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id);
    return (await Promise.all(tasks.map(async (task: any) => (await messages(task.threadId)).map((row) => ({ ...row, threadId: task.threadId }))))).flat();
  };
  /** Every card among them, each once (a card is shown in the main one too). */
  const cardsOf = async (id: string) => (await rowsOf(id)).filter((row) => row.kind === "options" && row.card.requestId && !row.card.approvalOrigin);
  /** The turn under way there ends on these words. */
  const ends = async (threadId: string, words = "Done.", id = bot) => {
    writeFileSync(`${release}.new`, `say:${words}`);
    renameSync(`${release}.new`, release);
    await expect.poll(() => existsSync(release), { timeout: 30_000 }).toBe(false);
    await expect.poll(async () => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === id).tasks.find((task: any) => task.threadId === threadId)?.busy ?? false, { timeout: 30_000 }).toBe(false);
  };
  const hook = await api("POST", "/api/webhooks", { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
  /** The same mail to another bot, or one that asks something else: only that it was received. */
  const mailTo = async (id: string, prompt = "Read the mail.") => {
    const made = await api("POST", "/api/webhooks", { name: "Mail", prompt, botId: id, enabled: true, sameConversation: true, source: { type: "botmail", events: [], filters: { subject: ["invoice"] } } });
    expect((await api("POST", `/api/webhooks/${made.body.webhook.id}/test`, {})).status).toBeLessThan(300);
  };
  const mail = () => turn(() => api("POST", `/api/webhooks/${hook.body.webhook.id}/test`, {}));
  /** The person's own words, in their conversation with that bot. */
  const says = async (text: string, id = bot) => { const threadId = await main(id); return turn(() => api("POST", `/api/bots/${id}/messages`, { threadId, text, typed: true })); };
  const waiting = async (threadId: string) => (await messages(threadId)).filter((row) => row.kind === "options" && !row.card.answered && !row.card.dismissed && !row.card.expired);
  const respond = (threadId: string, requestId: string, behavior: "allow" | "deny", more = {}) => api("POST", `/api/threads/${threadId}/respond`, { requestId, behavior, ...more });
  /** A command of the product's own, run beside the server on the same data. */
  const command = (...args: string[]) => execFileSync(process.execPath, [...(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts.omb as string).split(" ").slice(1), ...args], { cwd: ROOT, env: environment(), encoding: "utf8" });
  return { home, base, api, command, bot, makes, turn, messages, ends, mail, mailTo, rowsOf, cardsOf, main, says, waiting, respond, restarts };
}
