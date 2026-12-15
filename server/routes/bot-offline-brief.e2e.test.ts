// The offline brief route (#6579, lot 2 of #5951) on the real organization
// server (an isolated fixture: its own temporary home and a fake Perspicax):
// two people, one bot shared with the second. The owner and the person it is
// shared with get their brief; a third person gets "no such bot"; a secret in
// the memory is masked in the brief.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";

const owner = { sub: "brief-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const member = { sub: "brief-member-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;
const outsider = { sub: "brief-outsider-fixture", email: "cleo@example.test", name: "Cleo", preferred_username: "cleo", role: "employee" } as const;

// A credential shape redactSecretsInText masks (an anthropic key).
const SECRET = `sk-ant-api03-${"k".repeat(24)}`;

it("the offline brief of a bot the caller can use, and nobody else's", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, member, outsider] });
  try {
    const { api, signIn, home } = org;
    const a = await signIn(owner);
    const b = await signIn(member);
    const c = await signIn(outsider);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(3);
    const people = (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>;
    const beck = people.find((person) => person.login === "beck")!;

    const created = await api("POST", "/api/bots", a, { name: "Harbor" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const bot = created.body.bot as { id: string };

    // The owner's soul, the memory as a turn reads it, with a secret in it.
    expect((await api("PATCH", `/api/bots/${bot.id}`, a, { soul: "You keep the harbor log.\n" })).status).toBe(200);
    const workspace = join(home, ".sagax", "workspaces", bot.id);
    mkdirSync(join(workspace, "memory"), { recursive: true });
    writeFileSync(join(workspace, "MEMORY.md"), `# Memory\n\n- The survey key is ${SECRET}\n- Answers stay short\n`, { mode: 0o600 });
    expect((await api("PUT", `/api/bots/${bot.id}/workspace/file`, a, { path: "RULES.md", text: "- Never quote a price.\n" })).status).toBe(200);

    // The owner's brief: everything a turn reads of the bot, the secret masked.
    const mine = await api("GET", `/api/bots/${bot.id}/offline-brief`, a);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.version).toBe(1);
    expect(mine.body.botId).toBe(bot.id);
    expect(mine.body.soul).toContain("harbor log");
    expect(mine.body.rules).toContain("Never quote a price.");
    expect(mine.body.memory).toContain("Answers stay short");
    expect(mine.body.memory).not.toContain(SECRET);
    expect(mine.body.memory).toContain("«redacted");
    expect(mine.body.carries).toEqual({ soul: true, rules: true, memory: true, skills: expect.any(Number), model: expect.any(Boolean) });
    expect(mine.body.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(typeof mine.body.computedAt).toBe("string");
    // No secret travels anywhere in the brief.
    expect(JSON.stringify(mine.body)).not.toContain(SECRET);

    // The bot shared with the second person: they get the brief too.
    expect((await api("PUT", `/api/bots/${bot.id}/grants`, a, { target: `user:${beck.principalId}`, level: "use" })).status).toBe(200);
    const shared = await api("GET", `/api/bots/${bot.id}/offline-brief`, b);
    expect(shared.status, JSON.stringify(shared.body)).toBe(200);
    expect(shared.body.botId).toBe(bot.id);
    expect(shared.body.soul).toContain("harbor log");

    // A third person the bot is not shared with: no such bot, and nothing of
    // the bot leaks in the answer.
    const refused = await api("GET", `/api/bots/${bot.id}/offline-brief`, c);
    expect(refused.status).toBe(404);
    expect(refused.body.error).toContain("no such bot");
    expect(JSON.stringify(refused.body)).not.toContain("harbor");
    expect((await api("GET", `/api/bots/no-such-bot/offline-brief`, c)).status).toBe(404);
    expect((await api("POST", `/api/bots/${bot.id}/offline-brief`, a)).status).toBe(405);

    // A message the owner sends keeps working: the brief changes nothing.
    const sent = await api("POST", `/api/bots/${bot.id}/messages`, a, { sendId: randomUUID(), text: "Status?" });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
  } finally {
    await org.close();
  }
}, 120_000);