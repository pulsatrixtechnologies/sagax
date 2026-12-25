// A scheduled room message on the running organization server (#9810): the
// route, the timer, and what a restart finds in the durable rows. Its own
// server, two real people.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { startOrgServer, type Auth, type OrgServer } from "../testing/org-server-harness.ts";

const ADA: FakeOidcUser = { sub: "01JAZSCHEDULEDADA0000000AD", name: "Ada Admin", preferred_username: "ada", role: "admin", teams: [] };
const BEA: FakeOidcUser = { sub: "01JAZSCHEDULEDBEA0000000BE", name: "Bea B", preferred_username: "bea", role: "employee", teams: [] };
const DUE_IN_MS = 8_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(process.platform === "win32")("a scheduled room message on a running server", () => {
  let server: OrgServer;
  let ada: Auth;
  let bea: Auth;
  let room: { id: string; threadId: string };

  beforeAll(async () => {
    server = await startOrgServer({ user: ADA, directory: [ADA, BEA], prefix: "sagax-scheduled-" });
    bea = await server.signIn(BEA);
    ada = await server.signIn(ADA);
    // the directory lists people once the first sync answered
    let people: Array<{ principalId: string; login: string }> = [];
    for (let tries = 0; people.length < 2 && tries < 100; tries++) {
      people = (await server.api("GET", "/api/org/directory", ada)).body.people ?? [];
      if (people.length < 2) await sleep(200);
    }
    const ids = ["ada", "bea"].map((login) => people.find((person) => person.login === login)!.principalId);
    const bot = await server.api("POST", "/api/bots", ada, { name: "Nimbus", instanceId: "grok" });
    expect(bot.status, JSON.stringify(bot.body)).toBe(201);
    const created = await server.api("POST", "/api/groups", ada, { name: "acme", memberIds: [(bot.body.bot ?? bot.body).id], humanIds: ids });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    room = created.body.group;
  }, 60_000);

  afterAll(async () => {
    await server?.close();
  }, 30_000);

  const schedule = async (auth: Auth, text: string, at: number) => {
    const answer = await server.api("POST", `/api/groups/${room.id}/scheduled-messages`, auth, { text, at });
    expect(answer.status, JSON.stringify(answer.body)).toBe(202);
    return answer.body as { id: string };
  };

  const database = <T>(read: (db: DatabaseSync) => T): T => {
    const db = new DatabaseSync(join(server.home, ".sagax", "messages.db"));
    try { return read(db); } finally { db.close(); }
  };
  const row = (id: string) => database((db) => db.prepare("SELECT status, payload FROM chat_followups WHERE id = ?").get(id) as { status: string; payload: string } | undefined);
  /** The people's lines of the room, as a member reads them. */
  const lines = async () => {
    const answer = await server.api("GET", `/api/threads/${room.threadId}/messages`, ada);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return (answer.body.messages as Array<{ role: string; text?: string }>).filter((message) => message.role === "user").map((message) => message.text);
  };

  const until = async (done: () => boolean, ms = 30_000) => {
    const deadline = Date.now() + ms;
    while (!done()) {
      if (Date.now() > deadline) throw new Error(`timed out. server log:\n${server.log().slice(-3000)}`);
      await sleep(200);
    }
  };

  it("keeps whose words it is: what a bot has posted later, on what is not the person's own request, is not theirs", async () => {
    const written = async (text: string) => ((await server.api("GET", `/api/threads/${room.threadId}/messages`, ada)).body.messages as Array<{ role: string; text?: string; provenance?: string }>).find((line) => line.role === "user" && line.text === text)?.provenance;
    for (const [asked, provenance] of [["unproven:a-text", "unproven"], ["unproven", "unproven"], ["handed", "handed"], [undefined, "person"]] as const) {
      const text = `the count, asked by ${asked}`;
      const answer = await server.api("POST", `/api/groups/${room.id}/scheduled-messages`, ada, { text, at: Date.now() + 300, provenance: "person" }, asked ? { "x-sagax-bot-act": asked } : {});
      expect(answer.status, JSON.stringify(answer.body)).toBe(202);
      await expect.poll(() => written(text), { timeout: 60_000, interval: 500 }).toBe(provenance);
    }
  }, 240_000);

  it("posts once after a restart past its time, drops a departed author's, and keeps a restored one unposted", async () => {
    const at = Date.now() + DUE_IN_MS;
    const kept = await schedule(ada, "standup notes are ready", at);
    const departed = await schedule(bea, "words of someone who left", at);
    // what a workspace restore does to every waiting row (workspace-backup.ts)
    const restored = await schedule(ada, "words waiting in a restored copy", at);
    const left = await server.api("POST", `/api/groups/${room.id}/leave`, bea, {});
    expect(left.status, JSON.stringify(left.body)).toBe(200);

    const before = await lines();
    await server.kill("SIGTERM");
    database((db) => db.prepare("UPDATE chat_followups SET status = 'interrupted' WHERE id = ?").run(restored.id));
    await sleep(Math.max(0, at - Date.now()) + 500);
    await server.start();

    await until(() => !row(kept.id) && row(departed.id)?.status === "cancelled");
    expect(await lines()).toEqual([...before, "standup notes are ready"]);

    await server.restart("SIGTERM");
    await sleep(12_000); // one more pass of the timer
    expect(await lines()).toEqual([...before, "standup notes are ready"]);
    expect(row(restored.id)?.status).toBe("interrupted");
    // a cancelled row would have been emptied
    expect(row(restored.id)?.payload).not.toBe('{"text":""}');
  }, 120_000);
});
