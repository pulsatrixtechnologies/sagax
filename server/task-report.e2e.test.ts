import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ROUTE_REFUSAL } from "../shared/route-refusals.ts";
import type { WireMessage } from "../shared/wire.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";
import { startOrgServer, type Auth } from "./testing/org-server-harness.ts";
import { FIXTURE_ANTHROPIC_KEY_V1 } from "./testing/seed-claude-api-key-interrupt.ts";

it("returns one report from two parallel assignments and refuses another person's private bot", async () => {
  const owner = { sub: "report-owner", preferred_username: "ada", name: "Ada", role: "admin" };
  const member = { sub: "report-member", preferred_username: "bea", name: "Bea", role: "employee" };
  const dir = mkdtempSync(join(tmpdir(), "report-"));
  const plan = join(dir, "plan.json");
  const gate = join(dir, "release");
  const server = await startOrgServer({
    user: owner, directory: [owner, member],
    env: { SAGAX_ANTHROPIC_API_KEY: FIXTURE_ANTHROPIC_KEY_V1 },
    instances: { claude: {
      driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_ROOM_PLAN: plan },
      config: { cli: join(process.cwd(), "server/testing/fake-claude-cli.ts"), fullAuto: true, requireApiKey: true },
    } },
  });
  const { api, signIn } = server;
  try {
    const admin = await signIn(owner);
    const user = await signIn(member);
    await expect.poll(async () => (await api("GET", "/api/org/directory", admin)).body.people?.length, { timeout: 15000 }).toBe(2);
    async function create(auth: Auth, name: string): Promise<string> {
      const result = await api("POST", "/api/bots", auth, { name, modelSelection: { instanceId: "claude", model: "fake-model" } });
      expect(result.status).toBe(201);
      return result.body.bot.id;
    }
    const privateBot = await create(admin, "Private");
    const lead = await create(user, "Lead");
    const stock = await create(user, "Stock");
    const delivery = await create(user, "Delivery");
    const roster = (await api("GET", "/api/bots", user)).body.bots.map((bot: { id: string }) => bot.id);
    expect(roster).toEqual(expect.arrayContaining([lead, stock, delivery]));
    expect(roster).not.toContain(privateBot);

    const count = "Stock: 37 caisses";
    const date = "Delivery: Friday";
    const report = `${count}. ${date}.`;
    const assign = (id: string, message: string) => ({ tool: "coordinate_bots", arguments: { bot_ids: [id], message } });
    writeFileSync(plan, JSON.stringify({
      [lead]: { steps: [
        { ...assign(privateBot, "Read the private notes"), expectError: true },
        assign(stock, "Compter les caisses"), assign(delivery, "Confirm the delivery date"),
      ], reply: "Vérification en cours / Checking", resumeReply: report },
      [stock]: { gateFile: gate, reply: count },
      [delivery]: { gateFile: gate, reply: date },
      [privateBot]: { reply: "Private notes" },
    }));
    const sent = await api("POST", `/api/bots/${lead}/messages`, user, {
      text: "Combien de caisses? When will they arrive? Return one report.", sendId: randomUUID(),
    });
    expect(sent.status).toBe(202);
    const nodes = () => readHandoffs(join(server.home, ".sagax"));
    const children = () => nodes().filter(row => row.parentId);
    // Neither worker can finish until both have started.
    await expect.poll(() => children().filter(row => row.status === "running").map(row => row.botId).sort(),
      { timeout: 20000 }).toEqual([stock, delivery].sort());
    writeFileSync(gate, "");
    await expect.poll(() => nodes().find(row => row.botId === lead)?.status, { timeout: 30000 }).toBe("completed");
    const root = nodes().find(row => row.botId === lead)!;
    expect(children()).toHaveLength(2);
    for (const [botId, result] of [[stock, count], [delivery, date]]) {
      expect(children().find(row => row.botId === botId)).toMatchObject({ parentId: root.id, status: "completed", result });
    }
    const turns = readFileSync(plan + ".evidence.jsonl", "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(turns.some(turn => turn.botId === privateBot)).toBe(false);
    const leadTurns = turns.filter(turn => turn.botId === lead);
    expect(leadTurns).toHaveLength(2);
    const denied = leadTurns[0].evidence.find((call: { step?: { arguments: { bot_ids: string[] } } }) =>
      call.step?.arguments.bot_ids.includes(privateBot));
    expect(denied.response.result.isError).toBe(true);
    expect(denied.response.result.content[0].text).toContain(ROUTE_REFUSAL.otherPersonBot);
    expect(leadTurns[1].prompt.message.content).toContain(count);
    expect(leadTurns[1].prompt.message.content).toContain(date);
    const history = await api("GET", `/api/threads/${root.threadId}/messages`, user);
    expect(history.status).toBe(200);
    // Progress rows have their own marker. Only the final answer combines
    // the results in the lead's words.
    const replies = (history.body.messages as WireMessage[]).filter(line => line.role === "bot" && line.kind === "text" && !line.teamReport);
    expect(replies.filter(line => line.text?.includes(count) || line.text?.includes(date)).map(line => line.text)).toEqual([report]);
    expect(replies.at(-1)?.text).toBe(report);
    expect((history.body.messages as WireMessage[]).filter(line => line.text === report)).toHaveLength(1);
  } finally {
    writeFileSync(gate, "");
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
