// 2026-11-02, through a real server on an isolated fixture: a person's turn
// that ends on "I'll ..." is continued once with the internal note; the
// continued turn is not continued again, and a turn that ends on a question
// is never continued. #8629: a turn that ends on a textual give-up is
// continued once too, and the turn carries on to its reply.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb } from "../../scripts/control-omb.ts";
import { request } from "../../scripts/mcp-server.ts";
import { removeTempDir } from "../testing/cleanup.ts";

it("continues an announced turn once, and never one that asks the person", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-unfinished-"));
  const fixture = await launchVerificationServer({
    FAKE_CLAUDE_REPLIES: JSON.stringify([
      "I'll open the routine board now.",
      "I can't open pages for you from here. Open Routines in the sidebar.",
      "Which routine do you mean?",
      "I can't open that page for you from here.",
      "The settings page is open now.",
    ]),
    FAKE_CLAUDE_REPLY_STATE: join(dir, "replies"),
    // no synthetic tool calls: the turns end on their words, as the kinds
    // are judged from the turn's last rows
    FAKE_CLAUDE_TOOL_CALLS: "[]",
  });
  const api = async (path: string) => {
    const response = await fetch(fixture.info.url + path, { headers: { origin: fixture.info.url } });
    expect(response.status).toBe(200);
    return await response.json() as any;
  };
  const control = (...args: string[]) => runControlOmb([...args, "--url", fixture.info.url]) as Promise<any>;
  try {
    const bot = (await (await fetch(fixture.info.url + "/api/bots", { method: "POST", headers: { "content-type": "application/json", origin: fixture.info.url }, body: JSON.stringify({ name: "Scout" }) })).json() as any).bot;
    const transcript = async (): Promise<any[]> => (await api(`/api/threads/${bot.threadId}/messages`)).messages;
    // the bot's words since the person first wrote (the intro greeting is before)
    const botTexts = async () => {
      const rows = await transcript();
      const first = rows.findIndex((message) => message.role === "user");
      return first < 0 ? [] : rows.slice(first).filter((message) => message.role === "bot" && message.kind === "text").map((message) => message.text);
    };

    await control("send", "--bot", bot.id, "--task", bot.threadId, "--text", "Open the routine board");
    await expect.poll(botTexts, { timeout: 30_000 }).toEqual(["I'll open the routine board now.", "I can't open pages for you from here. Open Routines in the sidebar."]);
    const prompt = JSON.stringify(JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")).prompt ?? {});
    expect(prompt).toContain("[Sagax note, not from the person]");
    // the note is not the person's words in the conversation
    expect((await transcript()).filter((message) => message.role === "user").map((message) => message.text)).toEqual(["Open the routine board"]);
    expect((await control("wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "20")).status).toBe("settled");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await botTexts()).toHaveLength(2);

    await control("send", "--bot", bot.id, "--task", bot.threadId, "--text", "Pause one of them");
    await expect.poll(async () => (await botTexts()).at(-1), { timeout: 30_000 }).toBe("Which routine do you mean?");
    expect((await control("wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "20")).status).toBe("settled");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await botTexts()).toHaveLength(3);

    // #8629: a textual give-up no longer ends the turn. The bot writes
    // "I can't ...", the turn is continued once with the internal note, and
    // the same turn carries on to its reply without the person writing again.
    await control("send", "--bot", bot.id, "--task", bot.threadId, "--text", "Open the settings page");
    await expect.poll(async () => (await botTexts()).at(-1), { timeout: 30_000 }).toBe("I can't open that page for you from here.");
    await expect.poll(botTexts, { timeout: 30_000 }).toEqual([
      "I'll open the routine board now.", "I can't open pages for you from here. Open Routines in the sidebar.",
      "Which routine do you mean?", "I can't open that page for you from here.", "The settings page is open now.",
    ]);
    const giveUpPrompt = JSON.stringify(JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")).prompt ?? {});
    expect(giveUpPrompt).toContain("[Sagax note, not from the person]");
    expect(giveUpPrompt).toContain("gave up");
    expect((await control("wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "20")).status).toBe("settled");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await botTexts()).toHaveLength(5);
  } finally {
    await fixture.close();
    await removeTempDir(dir);
  }
}, 120_000);

const local = { instanceId: "claude", model: "llamaserver::demo-small" };
const backup = { instanceId: "claude", model: "claude-sonnet-5" };

it.each(["announcement", "command", ...(process.platform === "win32" ? [] : ["slow diff"])])("continues a successful local turn for %s", async scenario => {
  const command = scenario === "command";
  const slow = scenario === "slow diff";
  const first = command ? "Two tests failed." : "Opening the report now.";
  const last = "The report is ready.";
  const dir = mkdtempSync(join(tmpdir(), "local-answer-"));
  const marker = join(dir, "compared");
  try {
    // Script the checkpoint subprocess. Settlement must wait for
    // its folder comparison, even when that takes longer than the re-ask delay.
    if (slow) writeFileSync(join(dir, "git"), `#!/bin/sh
case "$1" in
  log) echo "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";;
  write-tree) echo bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb;;
  diff) /bin/sleep 1.5; echo done > "\${0%/*}/compared";;
esac
`, { mode: 0o755 });
    const fixture = await launchVerificationServer({
      FAKE_CLAUDE_REPLIES: JSON.stringify([first, last]),
      FAKE_CLAUDE_REPLY_STATE: join(dir, "replies"),
      FAKE_CLAUDE_TOOL_CALLS: JSON.stringify(command ? [{ name: "Bash", input: { command: "pnpm test" }, ok: false, output: "2 failed" }] : []),
    }, undefined, undefined, undefined, undefined, undefined, [], undefined, undefined, {
      fixtureBin: slow ? dir : undefined,
      prepareDataDir(dataDir) {
        const path = join(dataDir, "config.json");
        const config = JSON.parse(readFileSync(path, "utf8"));
        config.instances.claude.environment = { ANTHROPIC_MODEL: local.model };
        config.automaticRecovery = { enabled: true, backup };
        writeFileSync(path, JSON.stringify(config));
      },
    });
    try {
      const api = (path: string, body?: unknown, method = "POST") => request(path, body ? { method, body: JSON.stringify(body) } : {}, fixture.info.url) as Promise<any>;
      const bot = (await api("/api/bots", { name: "Scout" })).bot;
      if (slow) await api(`/api/bots/${bot.id}`, { cwd: dir }, "PATCH");
      const modelSelection = command ? { ...local, auto: true, fast: local } : local;
      await api(`/api/bots/${bot.id}/tasks/${bot.threadId}`, { modelSelection, updateBotDefault: true }, "PATCH");
      await api(`/api/bots/${bot.id}/messages`, { threadId: bot.threadId, text: command ? "How many failed?" : "Open the report" });
      const messages = async (): Promise<any[]> => (await api(`/api/threads/${bot.threadId}/messages`)).messages;
      await expect.poll(async () => (await messages()).some(row => row.text === first), { timeout: 15000 }).toBe(true);
      if (command) {
        const current = (await api("/api/bots?messages=0")).bots.find((b: any) => b.id === bot.id);
        expect(current.tasks.find((task: any) => task.threadId === bot.threadId)?.autoModel?.model).toBe(local.model);
        expect((await messages()).some(row => row.tool?.ok === false)).toBe(true);
      }
      if (slow) await expect.poll(() => existsSync(marker), { timeout: 6000 }).toBe(true);
      await expect.poll(async () => (await messages()).some(row => row.text === last), { timeout: 10000 }).toBe(true);
      const dump = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8"));
      if (command) expect(dump.argv).toContain(backup.model);
      expect(JSON.stringify(dump.prompt).includes(command ? "verify" : "announced")).toBe(true);
      expect((await messages()).filter(row => row.role === "user")).toHaveLength(1);
      if (command) expect((await api("/api/bots?messages=0")).bots.find((b: any) => b.id === bot.id).modelSelection.auto).toBe(true);
    } finally { await fixture.close(); }
  } finally { await removeTempDir(dir); }
}, 90000);
