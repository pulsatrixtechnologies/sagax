// #3503: a bot's words to another bot of the same person stay between them.
// D-20261210-019: a question the work parks on reaches the person through
// the hand-over's own card (server/index-leaves/postInputRequest.test.ts),
// so the rule that kept it for the bot that handed the work over and the
// upgrade's sweep that closed those cards as skipped are gone with it.
import { describe, expect, it } from "vitest";

import { openedByOwnBot } from "./bot-to-bot.ts";

const OWNERS: Record<string, string> = { "bot-team": "person-a", "bot-lead": "person-a", "bot-other": "person-b" };
const sameOwner = (botId: string, other: string) => Boolean(OWNERS[botId]) && OWNERS[botId] === OWNERS[other];
const opened = (botId: string, kind: "work" | "pair" | "agent" = "work") => ({ openedBy: { botId, name: botId, kind, at: 1 } });

describe("openedByOwnBot", () => {
  it("is a thread another bot of the same person opened, never anything else", () => {
    expect(openedByOwnBot(opened("bot-lead"), "bot-team", sameOwner)).toBe(true);
    expect(openedByOwnBot(opened("bot-lead", "pair"), "bot-team", sameOwner)).toBe(true);
    // isolation between people
    expect(openedByOwnBot(opened("bot-other"), "bot-team", sameOwner)).toBe(false);
    // an AI client, a thread the bot opened for itself, a routine run
    expect(openedByOwnBot(opened("agent:client", "agent"), "bot-team", sameOwner)).toBe(false);
    expect(openedByOwnBot(opened("bot-team"), "bot-team", sameOwner)).toBe(false);
    expect(openedByOwnBot({ ...opened("bot-lead"), routineRunId: "run-1" }, "bot-team", sameOwner)).toBe(false);
    expect(openedByOwnBot({}, "bot-team", sameOwner)).toBe(false);
    expect(openedByOwnBot(opened("bot-lead"), "bot-team", undefined)).toBe(false);
  });
});
