import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { formatQuestionAnswers } from "../shared/ask-question.ts";
import { startOrgServer } from "./testing/org-server-harness.ts";

it.skipIf(process.platform === "win32").each(["answer", "deny"])("returns %s to the waiting app through the thread route", async (behavior) => {
  const dir = mkdtempSync(join(tmpdir(), "app-form-"));
  const log = join(dir, "reply.jsonl");
  const server = await startOrgServer({
    personal: true,
    user: { sub: "demo", name: "Demo", preferred_username: "demo", role: "employee", teams: [] },
    instances: { claude: { driver: "claudeAgent", config: { cli: fileURLToPath(new URL("./testing/fake-claude-cli.ts", import.meta.url)) } } },
    env: {
      FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_CONTROL_LOG: log,
      FAKE_CLAUDE_ELICIT: JSON.stringify({
        mcp_server_name: "rooms", display_name: "Room finder", message: "Book tomorrow", mode: "form",
        requested_schema: { type: "object", required: ["room", "people"], properties: {
          room: { type: "string", enum: ["north", "south"] }, people: { type: "integer" },
        } },
      }),
    },
  });
  try {
    const { api } = server;
    const { bot } = (await api("POST", "/api/bots", undefined, {})).body;
    const thread = "/api/threads/" + bot.threadId;
    expect((await api("PATCH", "/api/bots/" + bot.id, undefined, {
      modelSelection: { instanceId: "claude", model: "fake-model" }, approvalMode: "full",
    })).status).toBe(200);
    expect((await api("POST", "/api/bots/" + bot.id + "/messages", undefined, {
      threadId: bot.threadId, text: "Book a room",
    })).status).toBe(202);
    const pending = async () => (await api("GET", thread + "/messages")).body.messages
      .find((row: { card?: { personOnly?: boolean } }) => row.card?.personOnly)?.card;
    await expect.poll(pending, { timeout: 30000 }).toMatchObject({ title: "Room finder", subtitle: "Book tomorrow" });
    expect(existsSync(log)).toBe(false);
    const card = await pending();
    const message = formatQuestionAnswers(card.questionRequest.questions, [["south"], ["8"]]);
    expect((await api("POST", thread + "/respond", undefined, { requestId: card.requestId, behavior, ...(behavior === "answer" ? { message } : {}) })).status).toBe(200);
    await expect.poll(() => existsSync(log)).toBe(true);
    expect(JSON.parse(readFileSync(log, "utf8")).response.response).toEqual(behavior === "deny" ? { action: "decline" } : { action: "accept", content: { room: "south", people: 8 } });
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
