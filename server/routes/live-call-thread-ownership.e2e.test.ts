// A Live call names its bot and conversation in the body. Two people on an
// organization server (Live calls are an administrator's there): the
// administrator starts a call naming a member's bot and conversation.
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { startFakeOpenAiLive } from "../testing/fake-openai-live.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

const admin = { sub: "call-admin-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const member = { sub: "call-member-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;
const SDP = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n";

it.skipIf(process.platform === "win32")("a Live call starts only on a bot and a conversation the caller may use", async () => {
  const live = await startFakeOpenAiLive();
  const org = await startOrgServer({ user: admin, directory: [admin, member], env: { SAGAX_LIVE_CALLS: "1", SAGAX_OPENAI_LIVE_URL: live.url, SAGAX_OPENAI_API_KEY: "sk-fake-live-fixture" } });
  try {
    const { api, signIn } = org;
    const a = await signIn(member);
    const b = await signIn(admin);
    const botA = (await api("POST", "/api/bots", a, { name: "Scout" })).body.bot as { id: string; threadId: string };
    const botB = (await api("POST", "/api/bots", b, { name: "Mine" })).body.bot as { id: string; threadId: string };
    const said = await api("POST", `/api/bots/${botA.id}/messages`, a, { threadId: botA.threadId, sendId: randomUUID(), text: "The harbor survey is due on the ninth" });
    expect(said.status, JSON.stringify(said.body)).toBe(202);

    // the administrator names the member's bot, with and without its conversation
    for (const body of [{ botId: botA.id, threadId: botA.threadId }, { botId: botA.id }, { botId: botB.id, threadId: botA.threadId }]) {
      const foreign = await api("POST", "/api/live/session", b, { ...body, sdp: SDP, client: "desktop" });
      expect.soft(foreign.status, JSON.stringify(foreign.body)).toBe(404);
      expect.soft(foreign.body.error).toBe("That bot or chat does not exist.");
      if (foreign.body.call?.callId) await api("POST", "/api/live/call/end", b, { callId: foreign.body.call.callId });
    }
    expect.soft(JSON.stringify(live.sessions.map((session) => session.body))).not.toContain("harbor survey");

    // their own bot and conversation are called as before
    const own = await api("POST", "/api/live/session", b, { botId: botB.id, threadId: botB.threadId, sdp: SDP, client: "desktop" });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect((await api("POST", "/api/live/call/end", b, { callId: own.body.call.callId })).status).toBe(200);

    // a call from another conversation of their bot (a task) starts too
    const side = await api("POST", `/api/bots/${botB.id}/tasks`, b, { title: "Side work" });
    expect(side.status, JSON.stringify(side.body)).toBe(201);
    const fromTask = await api("POST", "/api/live/session", b, { botId: botB.id, threadId: side.body.task.threadId, sdp: SDP, client: "desktop" });
    expect(fromTask.status, JSON.stringify(fromTask.body)).toBe(201);
    expect((await api("POST", "/api/live/call/end", b, { callId: fromTask.body.call.callId })).status).toBe(200);

    // the member shares their bot at use level: the administrator calls it in their OWN conversation with it,
    // never in the member's
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(2);
    const people = (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>;
    const grant = await api("PUT", `/api/bots/${botA.id}/grants`, a, { target: `user:${people.find((person) => person.login === "ada")!.principalId}`, level: "use" });
    expect(grant.status, JSON.stringify(grant.body)).toBe(200);
    const mine = await api("POST", `/api/bots/${botA.id}/messages`, b, { sendId: randomUUID(), text: "Plan the lighthouse visit" });
    expect(mine.status, JSON.stringify(mine.body)).toBe(202);
    expect(mine.body.threadId).not.toBe(botA.threadId);
    const before = live.sessions.length;
    const shared = await api("POST", "/api/live/session", b, { botId: botA.id, threadId: mine.body.threadId, sdp: SDP, client: "desktop" });
    expect(shared.status, JSON.stringify(shared.body)).toBe(201);
    expect((await api("POST", "/api/live/call/end", b, { callId: shared.body.call.callId })).status).toBe(200);
    expect(live.sessions.length).toBeGreaterThan(before);
    expect(JSON.stringify(live.sessions.map((session) => session.body))).not.toContain("harbor survey");
    for (const body of [{ botId: botA.id, threadId: botA.threadId }, { botId: botA.id }]) {
      const theirs = await api("POST", "/api/live/session", b, { ...body, sdp: SDP, client: "desktop" });
      expect.soft(theirs.status, JSON.stringify(theirs.body)).toBe(404);
      if (theirs.body.call?.callId) await api("POST", "/api/live/call/end", b, { callId: theirs.body.call.callId });
    }
    expect.soft(JSON.stringify(live.sessions.map((session) => session.body))).not.toContain("harbor survey");
  } finally {
    await org.close();
    await live.stop();
  }
}, 120_000);
