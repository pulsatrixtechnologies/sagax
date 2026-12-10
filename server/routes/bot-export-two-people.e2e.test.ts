// D-20261210-004. On an organization server the export of a bot with its
// conversations (GET /api/bots/:id/export.zip?conversations=1) holds only the
// conversations the person who exports may read: their own. The owner of a
// shared bot does not receive the private conversation of the person it is
// shared with; that person, at the manage level, exports their own only.
// Each zip is unpacked and searched whole: by thread id, by title, by content.
//
// The real organization server (an isolated fixture: its own temporary home
// and a fake Perspicax).
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";
import { ZipReader } from "../zip.ts";

const owner = { sub: "export-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "export-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

it.skipIf(process.platform === "win32")("a bot export carries only the conversations of the person who exports", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, other] });
  try {
    const { api, signIn, base, home } = org;
    const a = await signIn(owner);
    const b = await signIn(other);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(2);
    const people = (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>;
    const beck = people.find((person) => person.login === "beck")!;
    const shared = (await api("POST", "/api/bots", a, { name: "Shared" })).body.bot as { id: string; threadId: string };
    expect((await api("PUT", `/api/bots/${shared.id}/grants`, a, { target: `user:${beck.principalId}`, level: "manage" })).status).toBe(200);
    const send = async (who: Auth, text: string) => {
      const sent = await api("POST", `/api/bots/${shared.id}/messages`, who, { sendId: randomUUID(), text });
      expect(sent.status, JSON.stringify(sent.body)).toBe(202);
      return sent.body.threadId as string;
    };
    const theirs = await send(b, "The harbor survey is due on the ninth");
    const mine = await send(a, "Count the lighthouse lamps");
    expect(theirs).not.toBe(mine);
    expect((await api("GET", `/api/threads/${theirs}/messages`, a)).status, "the owner cannot open the other person's conversation").toBe(404);
    expect((await api("GET", `/api/threads/${mine}/messages`, b)).status, "nor that person the owner's").toBe(404);

    let count = 0;
    const exported = async (who: Auth) => {
      const response = await fetch(`${base}/api/bots/${shared.id}/export.zip?conversations=1&sharing=1`, { headers: { cookie: who.cookie } });
      expect(response.status).toBe(200);
      const file = join(home, `export-${++count}.zip`);
      writeFileSync(file, Buffer.from(await response.arrayBuffer()));
      const reader = ZipReader.open(file, { maxEntries: 10_000, maxTotalBytes: 512 * 1024 ** 2, maxEntryBytes: 512 * 1024 ** 2 });
      const names = [...reader.entries.keys()];
      return { names, text: names.map((name) => `${name}\n${reader.read(name).toString("latin1")}`).join("\n") };
    };

    // the owner's export: their own conversation, nothing of the other person's
    const owners = await exported(a);
    expect(owners.names).toContain(`conversations/threads/${mine}.json`);
    expect(owners.names).toContain("conversations/tasks.json");
    expect(owners.text).toContain("Count the lighthouse lamps");
    expect(owners.text).not.toContain(theirs);
    expect(owners.text).not.toMatch(/harbor survey/i);
    // the rest of the bot is there as before
    expect(owners.names).toEqual(expect.arrayContaining(["manifest.json", "bot.json", "SOUL.md", "sharing.json"]));

    // the other person, who manages the bot: their own conversation only
    const members = await exported(b);
    expect(members.names).toContain(`conversations/threads/${theirs}.json`);
    expect(members.text).toContain("The harbor survey is due on the ninth");
    expect(members.text).not.toContain(mine);
    expect(members.text).not.toMatch(/lighthouse lamps/i);
    expect(members.names).toEqual(expect.arrayContaining(["manifest.json", "bot.json", "SOUL.md"]));
  } finally {
    await org.close();
  }
}, 120_000);
