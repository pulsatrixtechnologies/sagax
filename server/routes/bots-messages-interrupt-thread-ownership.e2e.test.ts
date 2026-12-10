// Stop names its thread in the body. A person who uses a shared bot without
// owning it stops their own conversation with it, never a conversation of
// another bot that they name.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "stop-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "stop-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

it.skipIf(process.platform === "win32")("a person using a shared bot cannot stop a conversation of another bot", async () => {
  const org = await startOrgServer({
    user: owner,
    directory: [owner, other],
    env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key" },
    instances: {
      claude: {
        driver: "claudeAgent",
        access: "api",
        environment: { FAKE_CLAUDE_MODE: "hang" },
        config: { cli: fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url)), fullAuto: false, requireApiKey: true },
      },
    },
  });
  try {
    const { api, signIn } = org;
    const a = await signIn(owner);
    const b = await signIn(other);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(2);
    const people = (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>;
    const beck = people.find((person) => person.login === "beck")!;
    const model = { modelSelection: { instanceId: "claude", model: "fake-model" } };
    const scout = (await api("POST", "/api/bots", a, { name: "Scout", ...model })).body.bot as { id: string; threadId: string };
    expect((await api("PATCH", `/api/bots/${scout.id}`, a, model)).status).toBe(200);
    const shared = (await api("POST", "/api/bots", a, { name: "Shared" })).body.bot as { id: string; threadId: string };
    expect((await api("PUT", `/api/bots/${shared.id}/grants`, a, { target: `user:${beck.principalId}`, level: "use" })).status).toBe(200);

    // the owner's private conversation with their own bot is working
    const started = await api("POST", `/api/bots/${scout.id}/messages`, a, { threadId: scout.threadId, sendId: randomUUID(), text: "Draft the harbor survey" });
    expect(started.status, JSON.stringify(started.body)).toBe(202);
    const busy = async () => ((await api("GET", "/api/bots", a)).body.bots as Array<{ id: string; busy?: boolean }>).find((bot) => bot.id === scout.id)?.busy === true;
    await expect.poll(busy, { timeout: 15_000 }).toBe(true);

    // the other person, through the bot shared with them, names that conversation
    const stop = await api("POST", `/api/bots/${shared.id}/interrupt`, b, { threadId: scout.threadId });
    expect.soft(stop.status, JSON.stringify(stop.body)).toBe(409);
    expect.soft(stop.body.error).toBe("the bot switched tasks before it could be interrupted");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect.soft(await busy()).toBe(true);
    const request = ((await api("GET", `/api/threads/${scout.threadId}/messages`, a)).body.messages as Array<{ id: string; requestCancelled?: boolean }>)
      .find((row) => row.id === started.body.message.id);
    expect.soft(request?.requestCancelled).not.toBe(true);

    // their own conversation with the shared bot still stops, and the owner still stops theirs
    expect((await api("POST", `/api/bots/${shared.id}/interrupt`, b, {})).status).toBe(200);
    expect((await api("POST", `/api/bots/${scout.id}/interrupt`, a, { threadId: scout.threadId })).status).toBe(200);
    await expect.poll(busy, { timeout: 15_000 }).toBe(false);
  } finally {
    await org.close();
  }
}, 120_000);
