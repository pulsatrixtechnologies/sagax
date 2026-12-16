// A bot's "Send on your behalf" set to "Send without asking" (#8065,
// D-20261215-006). Real server, scripted fake engine, both bots at Ask:
//
//   - the bot set to Send without asking mails with no card
//   - another bot, left on Ask every time, keeps its card for the same send
//   - set back to Ask every time, the first bot asks again
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

it("sends with no card only for the bot set to Send without asking", async () => {
  const fixture = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, { scripted: true });
  const { url, dataDir } = fixture.info;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${url}${path}`, {
      method, headers: { "content-type": "application/json", origin: url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) as any };
  };
  const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
  const messages = async (threadId: string): Promise<any[]> => (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).body.messages ?? [];
  const openCard = async (threadId: string) => (await messages(threadId)).some((m) => m.kind === "options" && m.card?.requestId && !m.card.answered);
  const mail = (key: string, word: string) => ({
    key, match: [word], reply: `SENT ${word}`, replyIfDenied: `NOT SENT ${word}`,
    approve: { tool_name: "mcp__composio__GMAIL_SEND_EMAIL", input: { recipient_email: "eve@example.com", subject: "Hi", body: "x" } },
  });
  try {
    const { bot: sender } = await cli("new-bot", "--name", "Sender");
    const { bot: other } = await cli("new-bot", "--name", "Other");
    for (const bot of [sender, other]) expect((await api("PATCH", `/api/bots/${bot.id}`, { approvalMode: "ask" })).status).toBe(200);
    const allowed = await api("PATCH", `/api/bots/${sender.id}`, { outbound: { policy: "allow" } });
    expect(allowed.status).toBe(200);
    expect(allowed.body.bot.outbound.policy).toBe("allow");

    writeFileSync(join(dataDir, "room-plan.json"), JSON.stringify({
      [sender.id]: { script: [mail("first", "MAIL ONE"), mail("again", "MAIL TWO")] },
      [other.id]: { script: [mail("other", "MAIL THREE")] },
    }));

    await cli("send", "--bot", sender.id, "--task", sender.activeTaskId, "--text", "MAIL ONE");
    await expect.poll(async () => (await messages(sender.activeTaskId)).some((m) => m.text === "SENT MAIL ONE"), { timeout: 30_000 }).toBe(true);
    expect((await messages(sender.activeTaskId)).some((m) => m.kind === "options" && m.card?.requestId)).toBe(false);

    await cli("send", "--bot", other.id, "--task", other.activeTaskId, "--text", "MAIL THREE");
    await expect.poll(() => openCard(other.activeTaskId), { timeout: 30_000 }).toBe(true);
    expect((await messages(other.activeTaskId)).some((m) => m.text === "SENT MAIL THREE")).toBe(false);

    expect((await api("PATCH", `/api/bots/${sender.id}`, { outbound: { policy: "ask" } })).status).toBe(200);
    await cli("send", "--bot", sender.id, "--task", sender.activeTaskId, "--text", "MAIL TWO");
    await expect.poll(() => openCard(sender.activeTaskId), { timeout: 30_000 }).toBe(true);
    expect((await messages(sender.activeTaskId)).some((m) => m.text === "SENT MAIL TWO")).toBe(false);
  } finally {
    await fixture.close();
  }
}, 120_000);
