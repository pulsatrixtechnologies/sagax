// What a "post" webhook writes in a bot's conversation, on a real server, for an engine of each kind: the message is
// shown as the webhook's, by its name, and the turn it wakes stays an ordinary one [D-20261226-007]. Invented names.
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { closeMailServers, FAKE_ACP, FAKE_CODEX, homes, mailServer } from "../testing/confined-mail-server.ts";

afterEach(async () => { vi.unstubAllEnvs(); await closeMailServers(); }, 60_000);

describe.skipIf(process.platform === "win32")("a post webhook's message", () => {
  it("names its webhook in the chat, and wakes an ordinary turn on every engine", async () => {
    vi.stubEnv("SAGAX_PROACTIVE_GATHER_MS", "200");
    const codexDump = join(tmpdir(), `sagax-webhook-post-codex-${process.pid}.json`);
    homes.push(codexDump);
    const acpModel = "fixture/primary";
    // an engine that asks (Claude Code), one that asks each operation (Codex), one that can neither ask nor run without its shell
    const s = await mailServer({ FAKE_CLAUDE_MODE: "" }, { instances: {
      codex: { driver: "codex", config: { cli: FAKE_CODEX }, environment: { FAKE_CODEX_DUMP: codexDump } },
      acp: { driver: "opencodeGo", config: { cli: FAKE_ACP }, environment: { FAKE_ACP_MODELS: acpModel, FAKE_ACP_TEXT_REPLY: "Seen." } },
    } });
    for (const engine of ["mail", "codex", "acp"]) {
      const bot = await s.makes(`Nimbus on ${engine}`, engine);
      if (engine === "acp") {
        // The OpenCode fixture needs a provider-qualified model for the wake.
        expect((await s.api("PATCH", `/api/bots/${bot}`, { modelSelection: { instanceId: engine, model: acpModel } })).status).toBe(200);
      }
      const hook = (await s.api("POST", "/api/webhooks", { name: "Deploys", prompt: "", botId: bot, delivery: "post" })).body;
      const text = `Deploy 42 finished on ${engine}.`;
      const delivered = await fetch(hook.credential.endpointUrl, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${hook.credential.token}` }, body: JSON.stringify({ text }),
      });
      expect(delivered.ok, engine).toBe(true);

      const row = (await s.messages(await s.main(bot))).find((message) => message.text === text);
      expect.soft(row, `${engine}: the message`).toMatchObject({ role: "bot", kind: "text", webhookPost: true, relayVia: "webhook", relayAsk: { by: "Deploys" } });
      expect.soft(row?.confinedTurn, `${engine}: it confines nothing`).toBeUndefined();

      let run: any;
      await expect.poll(async () => (run = ((await s.api("GET", "/api/routines")).body.runs as any[]).find((one) => one.botId === bot && one.proactive))?.threadId, { timeout: 60_000, message: `${engine}: the turn it wakes` }).toBeTruthy();
      expect.soft({ confined: run.confined, wake: run.proactive.confined }, `${engine}: its run`).toEqual({ confined: undefined, wake: undefined });
      let opened: any;
      await expect.poll(async () => (opened = (await s.messages(run.threadId)).find((message) => message.role === "user")), { timeout: 60_000, message: `${engine}: the line that opens it` }).toBeTruthy();
      expect.soft(opened.confinedOpening, `${engine}: an ordinary turn`).toBeUndefined();
      const over = async () => ((await s.api("GET", "/api/routines")).body.runs as any[]).find((one) => one.id === run.id);
      await expect.poll(async () => (await over())?.status, { timeout: 60_000, message: `${engine}: it ran` }).toMatch(/^(completed|failed)$/);
      expect((await over())?.status, `${engine}: the ordinary turn completed`).toBe("completed");
      if (engine === "mail") {
        const { argv } = JSON.parse(readFileSync(join(s.home, "dump.json"), "utf8"));
        expect.soft(argv.includes("--restricted"), "Claude Code keeps its tools").toBe(false);
      }
      if (engine === "codex") {
        expect(existsSync(codexDump), "Codex ran").toBe(true);
        expect.soft(readFileSync(codexDump, "utf8"), "Codex keeps its shell").not.toContain("features.shell_tool=false");
      }
      // the person's own words after it: as before
      const own = await s.api("POST", `/api/bots/${bot}/messages`, { threadId: await s.main(bot), text: "Thanks.", typed: true });
      expect.soft({ status: own.status, opening: own.body?.message?.confinedOpening }, `${engine}: her own words`).toEqual({ status: 202, opening: undefined });
    }
  }, 240_000);
});
