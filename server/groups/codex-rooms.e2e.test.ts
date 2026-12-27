import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { request } from "../../scripts/mcp-server.ts";
import { launchVerificationServer } from "../../scripts/verification-server.ts";
import type { WireMessage } from "../../shared/wire.ts";
import { readHandoffs } from "../testing/handoff-rows.ts";
import { roomMessagesFor } from "../testing/room-messages.ts";

it("routes simultaneous questions to the same Codex member and keeps each answer in its own room", async () => {
  const server = await launchVerificationServer({}, undefined, undefined, undefined, undefined, undefined, ["codex"],
    undefined, undefined, {
      prepareDataDir(dir) {
        const path = join(dir, "config.json");
        const config = JSON.parse(readFileSync(path, "utf8"));
        config.instances.codex.environment = { FAKE_CODEX_ROOM_PLAN: join(dir, "plan.json") };
        writeFileSync(path, JSON.stringify(config));
      },
    });
  const api = (path: string, body?: unknown) => request(path,
    body ? { method: "POST", body: JSON.stringify(body) } : {}, server.info.url);
  const messages = async (threadId: string): Promise<WireMessage[]> =>
    (await api(`/api/threads/${threadId}/messages`)).messages;
  try {
    const { instances } = await api("/api/instances");
    const codex = instances.find((instance: { instanceId: string }) => instance.instanceId === "codex");
    const { bot } = await api("/api/bots", { name: "Guide", modelSelection: { instanceId: "codex", model: codex.models.default } });
    const { bot: helper } = await api("/api/bots", { name: "Helper" });
    async function room(name: string, question: string, reply: string) {
      const { group } = await api("/api/groups", {
        name, memberIds: [bot.id, helper.id],
        setup: { bulletin: "", defaultResponder: { kind: "member", botId: bot.id } },
      });
      return { id: group.id, threadId: group.threadId, question, reply };
    }
    const garden = await room("Jardin", "Guide, quand semer les pois?", "Semez en avril.");
    const orchard = await room("Orchard", "Guide, when do we pick apples?", "Pick in September.");
    const rooms = [garden, orchard];
    const plan = join(server.info.dataDir, "plan.json");
    const script = rooms.map(({ id, question, reply }) => ({ key: id, match: [question], reply }));
    writeFileSync(plan, JSON.stringify({ [bot.id]: { script } }));
    await Promise.all(rooms.map(({ id, question }) => api(`/api/groups/${id}/messages`, { text: question })));
    await expect.poll(() => readHandoffs(server.info.dataDir).map(row => row.status),
      { timeout: 30000 }).toEqual(["completed", "completed"]);

    const turns = readFileSync(plan + ".evidence.jsonl", "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(turns).toHaveLength(2);
    for (const current of rooms) {
      const other = current === garden ? orchard : garden;
      const turn = turns.find(row => row.threadId === current.threadId);
      expect(turn).toMatchObject({ botId: bot.id, planKey: current.id });
      expect(turn.prompt.message.content).not.toContain(other.question);
      const history = await roomMessagesFor({ api, messages }, current.id);
      const answers = history.filter(line => line.role === "bot" && line.kind === "text" && line.text);
      expect(answers).toMatchObject([{ from: { botId: bot.id }, text: current.reply }]);
      expect(history.some(line => line.text?.includes(other.reply))).toBe(false);
    }
  } finally {
    await server.close();
  }
});
