// A route that already checked the bot still names a thread or a message.
// Two people on an organization server: the named object has to belong to
// the conversation the caller may answer in.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";
import { seedThreadMessage } from "../testing/seed-thread-message.ts";

const owner = { sub: "named-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "named-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

type Bot = { id: string; threadId: string };
type Row = { id: string; briefItems?: Array<{ id: string; feedback?: string }>; card?: { answered?: string; roleTransition?: { choice?: string }; teamSetupRequest?: { requestId?: string } } };

const SUGGESTION = "brief_harbor";

it.skipIf(process.platform === "win32")("a named thread or message is only changed in a conversation the caller may answer in", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, other] });
  try {
    const { api, signIn } = org;
    let a = await signIn(owner);
    let b = await signIn(other);
    await expect.poll(async () => (await api("GET", "/api/org/directory", a)).body.people?.length, { timeout: 10_000 }).toBe(2);
    const people = (await api("GET", "/api/org/directory", a)).body.people as Array<{ principalId: string; login: string }>;
    const beck = people.find((person) => person.login === "beck")!;
    const scout = (await api("POST", "/api/bots", a, { name: "Scout" })).body.bot as Bot;
    const mine = (await api("POST", "/api/bots", b, { name: "Mine" })).body.bot as Bot;
    expect((await api("PUT", `/api/bots/${scout.id}/grants`, a, { target: `user:${beck.principalId}`, level: "use" })).status).toBe(200);
    const opened = await api("POST", `/api/bots/${scout.id}/messages`, b, { sendId: randomUUID(), text: "Plan the lighthouse visit" });
    expect(opened.status, JSON.stringify(opened.body)).toBe(202);
    const beckThread = opened.body.threadId as string;
    expect(beckThread).not.toBe(scout.threadId);

    await org.kill("SIGTERM");
    const foreignBrief = seedThreadMessage(org.home, mine.threadId, () => ({
      text: "The harbor survey is due on the ninth",
      briefItems: [{ id: SUGGESTION, text: "The harbor survey is due on the ninth" }],
    }));
    const ownBrief = seedThreadMessage(org.home, scout.threadId, () => ({
      text: "The buoy count is forty",
      briefItems: [{ id: SUGGESTION, text: "The buoy count is forty" }],
    }));
    const foreignCard = seedThreadMessage(org.home, mine.threadId, () => ({
      kind: "options",
      text: "Acting as the harbor clerk",
      card: {
        title: "Acting as",
        options: ["Continue", "Stay", "Always"],
        roleTransition: { botId: scout.id, from: { slug: "clerk", name: "Clerk" }, to: { slug: "pilot", name: "Pilot" }, reason: "ask" },
      },
    }));
    const ownCard = seedThreadMessage(org.home, scout.threadId, () => ({
      kind: "options",
      text: "Acting as the lighthouse keeper",
      card: {
        title: "Acting as",
        options: ["Continue", "Stay", "Always"],
        roleTransition: { botId: scout.id, from: { slug: "keeper", name: "Keeper" }, to: { slug: "pilot", name: "Pilot" }, reason: "ask" },
      },
    }));
    const setupId = "setup-harbor";
    const setup = seedThreadMessage(org.home, beckThread, () => ({
      kind: "options",
      text: "Set up the harbor team",
      card: {
        requestId: setupId,
        title: "Harbor team",
        options: ["Allow", "Deny"],
        teamSetupRequest: { botId: scout.id, threadId: beckThread, requestId: setupId, operations: [], newTeams: [] },
      },
    }));
    writeFileSync(join(org.home, ".sagax", "background-brief.json"), JSON.stringify({
      version: 1,
      bots: {
        [scout.id]: {
          suggestions: [{
            id: SUGGESTION,
            text: "The harbor survey is due on the ninth",
            sources: [{ piece: "notes", asOf: "2026-12-01", text: "Harbor note" }],
            costUsd: 0,
            model: "fixture",
            status: "pending",
            identity: "the harbor survey is due on the ninth",
            at: 1,
          }],
          rejected: [],
        },
      },
    }));
    await org.start();
    a = await signIn(owner);
    b = await signIn(other);

    const rowsOf = async (auth: typeof a, threadId: string) =>
      (await api("GET", `/api/threads/${threadId}/messages`, auth)).body.messages as Row[];

    const stamped = await api("POST", `/api/bots/${scout.id}/background-brief/${SUGGESTION}/feedback`, a, {
      choice: "up", threadId: mine.threadId, messageId: foreignBrief,
    });
    expect(stamped.status, JSON.stringify(stamped.body)).toBe(200);
    const foreignRows = await rowsOf(b, mine.threadId);
    expect(foreignRows.find((row) => row.id === foreignBrief)?.briefItems?.[0]?.feedback).toBeUndefined();

    const ownStamp = await api("POST", `/api/bots/${scout.id}/background-brief/${SUGGESTION}/feedback`, a, {
      choice: "up", threadId: scout.threadId, messageId: ownBrief,
    });
    expect(ownStamp.status, JSON.stringify(ownStamp.body)).toBe(200);
    expect((await rowsOf(a, scout.threadId)).find((row) => row.id === ownBrief)?.briefItems?.[0]?.feedback).toBe("up");

    const foreignRole = await api("POST", `/api/bots/${scout.id}/cards/${foreignCard}/role-transition`, a, { threadId: mine.threadId, choice: "continue" });
    expect(foreignRole.status, JSON.stringify(foreignRole.body)).toBe(404);
    expect(foreignRole.body.error).toBe("no such card");
    expect((await rowsOf(b, mine.threadId)).find((row) => row.id === foreignCard)?.card?.answered).toBeUndefined();

    const ownRole = await api("POST", `/api/bots/${scout.id}/cards/${ownCard}/role-transition`, a, { threadId: scout.threadId, choice: "continue" });
    expect(ownRole.status, JSON.stringify(ownRole.body)).toBe(200);
    expect((await rowsOf(a, scout.threadId)).find((row) => row.id === ownCard)?.card?.answered).toBe("Continue");

    const foreignSetup = await api("POST", `/api/threads/${beckThread}/respond`, a, { requestId: setupId, behavior: "deny" });
    expect(foreignSetup.status, JSON.stringify(foreignSetup.body)).toBe(404);
    expect(foreignSetup.body.error).toBe("no such conversation");
    expect((await rowsOf(b, beckThread)).find((row) => row.id === setup)?.card?.answered).toBeUndefined();

    const held = await api("GET", `/api/bots/${scout.id}/roles/held?threadId=${mine.threadId}`, a);
    expect(held.status, JSON.stringify(held.body)).toBe(404);
    expect(held.body.error).toBe("no such conversation");
    const ownHeld = await api("GET", `/api/bots/${scout.id}/roles/held?threadId=${scout.threadId}`, a);
    expect(ownHeld.status, JSON.stringify(ownHeld.body)).toBe(200);
  } finally {
    await org.close();
  }
}, 120_000);
