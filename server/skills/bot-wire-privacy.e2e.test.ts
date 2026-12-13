// The bot wire projection is the security boundary between server-private
// BotRecord fields and every client payload. BotWirePrivateKeys enforces the
// boundary at compile time, but a `...rest` spread does not fail typecheck
// when it carries a private key out — assignedSkills reached /api/bots
// exactly that way. This suite pins the projection at runtime, against the
// real server, with the private field live on the stored record both while
// the skills library flag is off and after it is switched on.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { registrySnapshot } from "../bots/bot-registry.ts";
import { freePortBlock } from "../testing/ports.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";

// Library store import is root-explicit, so the spawned server’s DATA_DIR never has to match this process.
import { installLibrarySkill } from "./skill-library.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SERVER_DIR, "..", "..");
const FAKE_CLI = join(SERVER_DIR, "..", "testing", "fake-acp-cli.ts");

describe("bot wire privacy against the real server", () => {
  let home = "";
  let data = "";
  let output = "";
  let child: ChildProcess | null = null;
  let base = "";

  async function until<T>(read: () => T | Promise<T>, accept: (value: T) => boolean): Promise<T> {
    const end = Date.now() + 20_000;
    for (;;) {
      const value = await read();
      if (accept(value)) return value;
      if (Date.now() >= end) throw new Error(`Fixture wait expired: ${JSON.stringify(value)}`);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  async function start(skillsLibrary: boolean) {
    const port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    output = "";
    writeFileSync(join(data, "config.json"), JSON.stringify({
      features: { skillsLibrary },
      instances: { grok: { driver: "grokAgent", config: { cli: FAKE_CLI, fullAuto: false } } },
    }));
    const proc = spawn(process.execPath, [join(SERVER_DIR, "..", "index.ts")], {
      cwd: ROOT,
      env: {
        PATH: dirname(process.execPath), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        HOME: home, USERPROFILE: home, SAGAX_DATA_DIR: data,
        APPDATA: join(home, "appdata"), LOCALAPPDATA: join(home, "localappdata"),
        SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = proc;
    proc.stdout!.on("data", (chunk) => { output += chunk; });
    proc.stderr!.on("data", (chunk) => { output += chunk; });
    await until(async () => {
      if (proc.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
      try { return (await fetch(base + "/api/health")).ok; } catch { return false; }
    }, Boolean);
  }

  async function stop() {
    if (!child) return;
    const proc = child;
    child = null;
    await waitForExit(proc, { signal: "SIGTERM" });
  }

  const api = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const response = await fetch(base + path, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };

  beforeEach(() => {
    chmodSync(FAKE_CLI, 0o755);
    home = mkdtempSync(join(tmpdir(), "omb-bot-wire-privacy-"));
    data = join(home, "data");
    mkdirSync(data, { recursive: true });
  });
  afterEach(async () => {
    await stop();
    if (home) await removeTempDir(home);
  });

  // Assign through the server so the committed registry already contains the
  // private field. Editing legacy JSON would test a restore on the next boot.
  async function assignThenDisableLibrary(botName: string, name: string) {
    const instructions = `---\nname: ${name}\ndescription: Serves through the assigned-skill route.\n---\n\n# ${name}\n\nReads through the library.\n`;
    const installed = installLibrarySkill({
      name, instructions, source: "test", reviewState: "approved", root: join(data, "skills-library"),
    });
    expect("error" in installed).toBe(false);
    await start(true);
    const created = await api("POST", "/api/bots", { name: botName });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const botId = created.body.bot.id as string;
    expect(await api("PUT", `/api/bots/${botId}/skills-library`, { skills: [name] }))
      .toMatchObject({ status: 200, body: { assignedSkills: [name] } });
    expect(await api("PATCH", "/api/config", { features: { skillsLibrary: false } }))
      .toMatchObject({ status: 200, body: { features: { skillsLibrary: false } } });
    return { botId, instructions };
  }

  function storedAssignment(botId: string) {
    return registrySnapshot(data)?.find((bot) => bot.id === botId)?.assignedSkills;
  }

  it("never serializes assignedSkills, flag off or on, even when the record carries assignments", async () => {
    const { botId } = await assignThenDisableLibrary("Wire Privacy Bot", "some-library-skill");
    for (const flag of [false, true]) {
      if (flag) await start(true);
      const listed = await api("GET", "/api/bots?messages=0");
      expect(listed.status, JSON.stringify(listed.body)).toBe(200);
      expect(listed.body.bots.some((bot: any) => bot.id === botId)).toBe(true);
      expect(JSON.stringify(listed.body)).not.toContain("assignedSkills");
      await stop();
      expect(storedAssignment(botId)).toEqual(["some-library-skill"]);
    }
  });

  it("serves an assigned library-only skill on the single-skill GET route only while the library is on", async () => {
    const { botId, instructions } = await assignThenDisableLibrary("Library Route Bot", "route-library-skill");
    const path = `/api/bots/${botId}/skills/route-library-skill`;
    expect(await api("GET", path)).toMatchObject({ status: 404 });
    await stop();
    expect(storedAssignment(botId)).toEqual(["route-library-skill"]);

    await start(true);
    expect(await api("GET", path)).toMatchObject({ status: 200, body: { text: instructions } });
    await stop();
  });
});
