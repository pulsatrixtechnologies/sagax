import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";
import { startSessionChannel, requestSessionChannel } from "./channel.mjs";
import { createAgentSessions } from "./controller.mjs";
import { agentHookFiles, hookLauncher } from "./hook-install.mjs";
import { runSessionHook } from "./hook-cli.mjs";
import { createSessionInbox } from "./inbox.mjs";

const codingSession = { session_id: "nimbus-session", cwd: "/code/nimbus" };
const script = fileURLToPath(new URL("./hook-cli.mjs", import.meta.url));

describe("coding session inbox", () => {
  it("keeps replies with their sending bot, removes ended sessions and keeps their replies", async () => {
    const channel = await startSessionChannel();
    try {
      const hook = (event, fields = {}) => runSessionHook("claude", { ...codingSession, ...fields, hook_event_name: event }, channel.hook);
      await hook("SessionStart");
      const { sessions: [session] } = channel.operate({ kind: "list" }, "workspace-a");
      assert.equal(session.folder, "nimbus");
      const actor = "ada/planner";
      const { messageId } = channel.operate({ kind: "send", actor, session: session.id, message: "What is the test status?" }, "workspace-a");
      const read = (sender = actor, workspace = "workspace-a") => channel.operate({ kind: "read", actor: sender, messageId }, workspace);
      assert.equal(read().status, "queued");
      const output = await hook("UserPromptSubmit");
      assert.match(output.hookSpecificOutput.additionalContext, /What is the test status\?/);
      assert.equal(read().status, "delivered");
      assert.deepEqual(await hook("UserPromptSubmit"), {});
      await hook("Stop", { session_id: "other-session", last_assistant_message: `SAGAX_REPLY ${messageId} other session` });
      assert.equal(read().status, "delivered");
      await hook("Stop", { last_assistant_message: `Private conversation text\nSAGAX_REPLY ${messageId} All tests passed.` });
      await hook("SessionEnd");
      assert.deepEqual(read(), { status: "replied", reply: "All tests passed." });
      assert.throws(() => read("ada/reviewer"));
      assert.throws(() => read(actor, "workspace-b"));
      assert.equal(channel.operate({ kind: "list" }, "workspace-a").sessions.some(row => row.id === session.id), false);
    } finally {
      channel.close();
    }
  });

  it("hands a message queued while the session works to the end of that turn, where the engine continues", async () => {
    const channel = await startSessionChannel();
    try {
      const hook = (engine, event, fields = {}) => runSessionHook(engine, { ...codingSession, session_id: engine, ...fields, hook_event_name: event }, channel.hook);
      const queue = async (engine) => {
        await hook(engine, "SessionStart");
        const session = channel.operate({ kind: "list" }, "workspace").sessions.find(row => row.engine === engine);
        return channel.operate({ kind: "send", actor: "ada/planner", session: session.id, message: "Answer with ORBIT." }, "workspace").messageId;
      };
      const read = (messageId) => channel.operate({ kind: "read", actor: "ada/planner", messageId }, "workspace");
      for (const engine of ["claude", "codex", "qwen"]) {
        const messageId = await queue(engine);
        const ended = await hook(engine, "Stop", { last_assistant_message: "Tests are green." });
        assert.equal(ended.decision, "block");
        assert.match(ended.reason, /Answer with ORBIT\./);
        assert.equal(read(messageId).status, "delivered");
        assert.deepEqual(await hook(engine, "Stop", { stop_hook_active: true, last_assistant_message: `SAGAX_REPLY ${messageId} ORBIT` }), {});
        assert.deepEqual(read(messageId), { status: "replied", reply: "ORBIT" });
      }
      // an engine whose turn end cannot continue keeps the message for its next prompt
      const waiting = await queue("pi");
      assert.deepEqual(await hook("pi", "Stop", { last_assistant_message: "done" }), {});
      assert.equal(read(waiting).status, "queued");
      assert.match((await hook("pi", "UserPromptSubmit")).hookSpecificOutput.additionalContext, /Answer with ORBIT\./);
    } finally {
      channel.close();
    }
  });

  it("separates hook and app credentials and ages out crashed sessions", async () => {
    const channel = await startSessionChannel();
    try {
      await assert.rejects(requestSessionChannel(channel.hook, "app", { kind: "list" }));
      await assert.rejects(requestSessionChannel(channel.app, "hook", { phase: "start" }));
    } finally {
      channel.close();
    }
    let now = 0;
    const inbox = createSessionInbox(() => now);
    inbox.hook({ engine: "codex", native: "a", cwd: "C:\\Code\\nimbus", phase: "start" });
    assert.equal(inbox.operate({ kind: "list" }, "workspace").sessions[0].folder, "nimbus");
    now += 25 * 60 * 60 * 1000;
    assert.deepEqual(inbox.operate({ kind: "list" }, "workspace"), { sessions: [] });
  });
});

describe("desktop coding hooks", () => {
  it("installs by default, preserves the user's hooks, runs the generated POSIX command, and removes managed hooks", async () => {
    const home = await mkdtemp(join(tmpdir(), "coding-sessions-"));
    const dir = join(home, "sagax");
    const env = {};
    const files = agentHookFiles(home, env);
    const settings = files[0].file;
    const original = { theme: "dark", hooks: { Stop: [{ hooks: [{ type: "command", command: "echo custom" }] }] } };
    await mkdir(dirname(settings), { recursive: true });
    await writeFile(settings, JSON.stringify(original));
    const desktop = createAgentSessions({ dir, home, executable: process.execPath, script, env });
    try {
      assert.deepEqual(await desktop.start(), { enabled: true, failures: [] });
      const config = JSON.parse(await readFile(settings, "utf8"));
      assert.deepEqual(config.hooks.Stop[0], original.hooks.Stop[0]);
      if (process.platform !== "win32") {
        const command = config.hooks.SessionStart[0].hooks[0].command;
        const payload = JSON.stringify({ ...codingSession, hook_event_name: "SessionStart" });
        await new Promise((resolve, reject) => {
          const child = execFile("sh", ["-c", command], { env: { PATH: process.env.PATH }, timeout: 2000 }, error => error ? reject(error) : resolve());
          child.stdin.end(payload);
        });
        assert.equal(desktop.operate({ kind: "list" }, "local").sessions[0].folder, "nimbus");
      }
      assert.deepEqual(await desktop.set(false), { enabled: false, failures: [] });
      assert.deepEqual(JSON.parse(await readFile(settings, "utf8")), original);
      assert.throws(() => desktop.operate({ kind: "list" }, "local"), /off/);
      assert.equal((await desktop.start()).enabled, false);
      const windows = hookLauncher("C:\\Program Files\\Sagax.exe", "C:\\App\\hook-cli.mjs", "C:\\Data\\hook.json", "win32");
      assert.match(windows, /"C:\\Program Files\\Sagax\.exe"/);
    } finally {
      desktop.close();
      await rm(home, { recursive: true, force: true });
    }
  });
});
