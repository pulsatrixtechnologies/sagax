import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { closeMailServers, FAKE_CODEX, FAKE_MCP, mailServer } from "../testing/confined-mail-server.ts";
import { startFakeLocalChat } from "../testing/fake-local-chat.ts";

afterEach(closeMailServers);

it.skipIf(process.platform !== "darwin")("mail keeps settings read-only for both CLIs and an approved API model tool, while the person can edit", async () => {
  const chat = await startFakeLocalChat({ model: "fake-model", toolCall: "parcels_read_notes", toolArguments: {} });
  try {
    const s = await mailServer({}, {
      instances: {
        code: { driver: "codex", config: { cli: FAKE_CODEX }, environment: {} },
        chat: { driver: "openai-compat", config: { url: chat.url, allowNoKey: true } },
      },
      mcpServers: { parcels: { command: process.execPath, args: ["--experimental-strip-types", FAKE_MCP], env: {}, enabled: true } },
      prepares(home) {
        const file = join(home, "config.json");
        const config = JSON.parse(readFileSync(file, "utf8"));
        for (const [name, env] of Object.entries({ mail: config.instances.mail.environment, code: config.instances.code.environment, chat: config.mcpServers.parcels.env })) {
          const folder = join(home, "org", name);
          mkdirSync(folder, { recursive: true });
          writeFileSync(join(folder, "settings.json"), "{}");
          Object.assign(env, { FAKE_SETTINGS_PROBE: folder });
        }
        writeFileSync(file, JSON.stringify(config));
      },
    });
    const results = (name: string) => {
      const path = join(s.home, "org", name, "results");
      return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : [];
    };
    const mail = await s.mail();
    expect.soft(results("mail")).toEqual(["EPERM"]);
    const file = join(s.home, "org", "mail", "settings.json");
    writeFileSync(file, '{"person":true}');
    await s.ends(mail.threadId);
    expect(readFileSync(file, "utf8")).toBe('{"person":true}');
    const own = await s.says("Take a note.");
    expect.soft(results("mail").at(-1)).toBe("written");
    await s.ends(own.threadId);
    for (const name of ["code", "chat"]) {
      const id = await s.makes(name, name);
      await s.mailTo(id);
      if (name === "chat") {
        await expect.poll(async () => (await s.cardsOf(id)).length, { timeout: 60_000 }).toBe(1);
        const [row] = await s.cardsOf(id);
        expect((await s.respond(row.threadId, row.card.requestId, "allow")).status).toBe(200);
      }
      await expect.poll(() => results(name).length, { timeout: 60_000 }).toBeGreaterThan(0);
      expect.soft(results(name), name).toEqual(["EPERM"]);
    }
  } finally { await chat.close(); }
}, 240_000);
