// The canonical event log of a conversation on a real server: its lines are
// sealed under the conversation's key with the clear fields its readers filter
// on (docs/content-encryption.md, "Files and logs"), and Activity still lists
// its tool runs after a restart, when nothing is left in memory.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { startOrgServer, type OrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "event-log-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;

describe.skipIf(process.platform === "win32")("a conversation's event log on a real server", () => {
  let org: OrgServer | undefined;
  afterEach(async () => { await org?.close(); org = undefined; });

  for (const insights of [false, true]) {
    it(`takes the conversation's key and keeps its clear fields, product insights ${insights ? "on" : "off"}`, async () => {
      org = await startOrgServer({
        user: owner, directory: [owner], prefix: "event-log-e2e-",
        env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key" },
        instances: {
          claude: {
            driver: "claudeAgent", access: "api",
            environment: { FAKE_CLAUDE_TOOL_CALLS: JSON.stringify([{ name: "Bash", input: { command: "ls" }, output: "notes.md" }]) },
            config: { cli: fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url)), fullAuto: true, requireApiKey: true },
          },
        },
      });
      const server = org;
      const auth = await server.signIn(owner);
      expect((await server.api("PUT", "/api/config", auth, { features: { productInsights: insights } })).status).toBe(200);
      const model = { modelSelection: { instanceId: "claude", model: "fake-model" } };
      const bot = (await server.api("POST", "/api/bots", auth, { name: "Scout", ...model })).body.bot as { id: string; threadId: string };
      expect((await server.api("PATCH", `/api/bots/${bot.id}`, auth, model)).status).toBe(200);
      const sent = await server.api("POST", `/api/bots/${bot.id}/messages`, auth, { threadId: bot.threadId, sendId: randomUUID(), text: "List the folder" });
      expect(sent.status, JSON.stringify(sent.body)).toBe(202);

      const data = join(server.home, ".sagax");
      const file = join(data, "events", `${bot.threadId}.ndjson`);
      type Block = { sealed: string; p: Array<Record<string, unknown>> };
      const blocks = (): Block[] => !existsSync(file) ? [] : readFileSync(file, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as Partial<Block>).filter((line): line is Block => typeof line.sealed === "string");
      const busy = async () => ((await server.api("GET", "/api/bots", auth)).body.bots as Array<{ id: string; busy?: boolean }>).find((row) => row.id === bot.id)?.busy === true;
      await expect.poll(() => blocks().length, { timeout: 60_000 }).toBeGreaterThan(0);
      await expect.poll(busy, { timeout: 60_000 }).toBe(false);
      // a clean stop flushes the log; the restart leaves nothing in memory
      await server.restart("SIGTERM");

      const db = new DatabaseSync(join(data, "messages.db"), { readOnly: true });
      const threadKey = (db.prepare("SELECT key_id FROM thread_keys WHERE thread_id = ?").get(bot.threadId) as { key_id: string }).key_id;
      db.close();
      const used = [...new Set(blocks().map((block) => block.sealed.split(":")[0]!))];
      const types = blocks().flatMap((block) => block.p.map((clear) => `${clear.type}/${clear.itemType ?? ""}`));
      const journal = await server.api("GET", "/api/approvals/journal?days=1", auth);
      expect(types).toContain("item.started/tool");
      expect(used).toEqual([threadKey]);
      expect(JSON.stringify(journal.body)).toContain("Bash");
    }, 180_000);
  }
});
