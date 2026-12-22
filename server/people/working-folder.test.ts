// The one check of a working folder: whose folders bound it, by who asks.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import { createWorkingFolderRule, workingFolderRefusalBody } from "./working-folder.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "working-folder-")));
const [adas, bobs, server] = ["ada", "bob", "server"].map((name) => { const path = join(dir, name); mkdirSync(path); return path; }) as [string, string, string];
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ADMIN = "pr_admin";
const bots = [{ id: "adminBot", ownerUserId: ADMIN }, { id: "adaBot", ownerUserId: "pr_ada" }, { id: "bobBot", ownerUserId: "pr_bob" }];
function rule(options: { organization?: boolean; speakers?: Record<string, TurnSpeaker> } = {}) {
  return createWorkingFolderRule({
    organization: () => options.organization ?? true,
    sessionPrincipal: (auth) => (auth as { person?: string }).person,
    effectiveBotOwner: (bot) => String(bot.ownerUserId ?? ""),
    memberOwnedInOrg: (bot) => (options.organization ?? true) && bot.ownerUserId !== ADMIN,
    isOrgAdmin: (person) => person === ADMIN,
    memberFolderRoots: (person) => person === "pr_ada" ? [adas] : person === "pr_bob" ? [bobs] : [],
    bot: (id) => bots.find((bot) => bot.id === id),
    // "<bot>:<person>" is that person's own conversation with the bot; "room" is a group
    botByThread: (threadId) => bots.find((bot) => bot.id === threadId.split(":")[0]),
    taskByThread: (_botId, threadId) => ({ ownerPrincipalId: threadId.split(":")[1] }),
    turnSpeaker: (threadId) => options.speakers?.[threadId],
  });
}
const session = (person: string | undefined, scopes: string[] = ["client"]) => ({ kind: "session", scopes, person }) as unknown as RequestAuth;
const verdict = (check: { ok: true } | { ok: false; status: number }) => check.ok ? "ok" : check.status;

describe("the working-folder rule", () => {
  it("bounds a member's request, never an admin's, the operator's or a solo server's", () => {
    const { forRequest } = rule();
    expect(verdict(forRequest(session("pr_ada"), adas))).toBe("ok");
    expect(verdict(forRequest(session("pr_ada"), bobs))).toBe(403);
    expect(verdict(forRequest(session(undefined), adas))).toBe(403);
    expect(verdict(forRequest(session(ADMIN, ["admin"]), server))).toBe("ok");
    expect(verdict(forRequest({ kind: "loopback", scopes: [] } as unknown as RequestAuth, server))).toBe("ok");
    expect(verdict(rule({ organization: false }).forRequest(session("pr_ada"), server))).toBe("ok");
    // the form comes first, and no folder is the private workspace
    expect(verdict(forRequest(session("pr_ada"), "relative"))).toBe(400);
    expect(forRequest(session("pr_ada"), "")).toEqual({ ok: true, cwd: null });
  });

  it("bounds a bot by its person and by the person its turn works for", () => {
    const { forBot } = rule({ speakers: {
      "adminBot:pr_bob": { origin: "person", principalId: "pr_bob" },
      roomBob: { origin: "person", principalId: "pr_bob" },
      roomAdmin: { origin: "person", principalId: ADMIN },
      roomPeer: { origin: "peer", fromBotId: "bobBot" },
    } });
    const at = (botId: string, threadId: string, folder: string, confirmed?: boolean) => verdict(forBot(botId, folder, { threadId, ...(confirmed ? { confirmed } : {}) }));
    expect(at("adaBot", "adaBot:pr_ada", adas)).toBe("ok");
    expect(at("adaBot", "adaBot:pr_ada", server)).toBe(403);
    expect(at("adminBot", `adminBot:${ADMIN}`, server)).toBe("ok");
    // a member speaking with an admin's bot
    expect(at("adminBot", "adminBot:pr_bob", server)).toBe(403);
    expect(at("adminBot", "adminBot:pr_bob", bobs)).toBe("ok");
    expect(at("adminBot", "adminBot:pr_bob", server, true)).toBe(403);
    // a group: who spoke, a bot's hop its person, nobody known refused
    expect(at("adminBot", "roomBob", server)).toBe(403);
    expect(at("adminBot", "roomPeer", server)).toBe(403);
    expect(at("adminBot", "roomAdmin", server)).toBe("ok");
    expect(at("adminBot", "roomNobody", server)).toBe(403);
    // the card is answered by the bot's person now, whoever spoke last
    expect(at("adminBot", "roomBob", server, true)).toBe("ok");
    expect(at("adaBot", "roomBob", server, true)).toBe(403);
    expect(at("gone", "roomAdmin", server)).toBe(403);
    expect(verdict(rule({ organization: false }).forBot("adaBot", server, { threadId: "x" }))).toBe("ok");
  });

  it("bounds a new bot by the person it will belong to, and says why it refuses", () => {
    const { forOwner } = rule();
    expect(verdict(forOwner({ ownerUserId: ADMIN }, server))).toBe("ok");
    const refused = forOwner({ ownerUserId: "pr_ada" }, server);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(workingFolderRefusalBody(refused)).toMatchObject({ code: "folder_outside_own_space", field: "cwd" });
  });
});
