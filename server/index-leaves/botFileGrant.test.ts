// Who may download what a bot cited in a conversation (D-20261130-003,
// D-20261202-010): on by default, the person a conversation belongs to always,
// the operator at the server's own computer as the person they are, and a bot
// that is gone keeps granting what it already shared.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { effectiveBotOwner } from "../bots/bot-owner.ts";
import { PersonSettingsStore } from "../people/person-settings.ts";
import { channelViewerId } from "../rooms/channel-visibility.ts";
import { createActorPrincipalId } from "./actorPrincipalId.ts";
import { createBotFileGrant } from "./botFileGrant.ts";

const OPERATOR = "operator";
const session = (principalId: string): RequestAuth => ({
  kind: "session", via: "cookie", scopes: ["client"],
  session: { id: `s-${principalId}`, label: "web", scopes: ["client"], createdAt: 0, expiresAt: 0, lastUsedAt: 0, principalId } as never,
});
const loopback: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] };
const service: RequestAuth = { kind: "loopback", scopes: ["client"], trust: "service" };

let dir: string;
let settings: PersonSettingsStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sagax-bot-file-grant-"));
  settings = new PersonSettingsStore(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function grant(kind = "perspicax") {
  const bots: Record<string, { ownerUserId?: string }> = {
    "ada": { ownerUserId: "owner" },
    "desk": {},
  };
  // the private thread "t-shared" is the member's own with the owner's shared bot
  const threadPeople: Record<string, string> = { "t-shared": "member", "t-owner": "owner" };
  const actorPrincipalId = createActorPrincipalId(() => ({ channelViewerId, localPrincipalId: () => OPERATOR }));
  return createBotFileGrant(() => ({
    IDENTITY: { kind },
    store: { bot: (id: string) => bots[id] ?? null },
    personSettings: settings,
    effectiveBotOwner: (bot: { ownerUserId?: unknown }) => effectiveBotOwner(bot, OPERATOR),
    actorPrincipalId,
    achievementThreadPerson: (threadId: string) => threadPeople[threadId] ?? null,
  }));
}

describe("botFileGrant", () => {
  it("opens every file on a solo server: one person", () => {
    expect(grant("solo")("ada", session("member"), "t-room")).toBe(true);
    expect(grant("solo")(undefined, service)).toBe(true);
  });

  it("is on by default: another reader opens what the owner's bot cited until the owner turns it off", () => {
    const botFileGrant = grant();
    expect(botFileGrant("ada", session("member"), "t-room")).toBe(true);
    settings.setFeatures("owner", { shareBotFiles: false });
    expect(botFileGrant("ada", session("member"), "t-room")).toBe(false);
    expect(botFileGrant("ada", session("owner"), "t-room")).toBe(true);
    // a reader's own switch grants nothing of someone else's
    settings.setFeatures("member", { shareBotFiles: true });
    expect(botFileGrant("ada", session("member"), "t-room")).toBe(false);
    settings.setFeatures("owner", { shareBotFiles: null });
    expect(botFileGrant("ada", session("member"), "t-room")).toBe(true);
  });

  it("always opens the files cited in the reader's own conversation, whatever the owner's switch", () => {
    settings.setFeatures("owner", { shareBotFiles: false });
    const botFileGrant = grant();
    expect(botFileGrant("ada", session("member"), "t-shared")).toBe(true);
    expect(botFileGrant("ada", session("MEMBER"), "t-shared")).toBe(true);
    // someone else's conversation is not theirs
    expect(botFileGrant("ada", session("member"), "t-owner")).toBe(false);
    expect(botFileGrant("ada", session("stranger"), "t-shared")).toBe(false);
    expect(botFileGrant("ada", session("member"))).toBe(false);
  });

  it("reads the operator at the server's own computer as the person they are (loopback)", () => {
    const botFileGrant = grant();
    settings.setFeatures(OPERATOR, { shareBotFiles: false });
    // the operator's own bot (no recorded owner): theirs, switch off or not
    expect(botFileGrant("desk", loopback, "t-room")).toBe(true);
    // another person's bot with sharing off: the operator is a reader like any other
    settings.setFeatures("owner", { shareBotFiles: false });
    expect(botFileGrant("ada", loopback, "t-room")).toBe(false);
    // a bot's shell on a shared server is nobody
    expect(botFileGrant("desk", service, "t-room")).toBe(false);
    expect(botFileGrant("desk", session("member"), "t-room")).toBe(false);
  });

  it("keeps a removed bot's cited files readable by whoever reads the conversation", () => {
    settings.setFeatures("owner", { shareBotFiles: false });
    expect(grant()("removed-bot", session("member"), "t-room")).toBe(true);
    // a citation with no bot author names nobody to ask
    expect(grant()(undefined, session("member"), "t-room")).toBe(false);
  });
});
