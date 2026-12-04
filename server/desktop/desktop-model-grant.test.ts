import { afterEach, describe, expect, it, vi } from "vitest";

import { beginDeviceAskTurn, desktopModelApiKey, desktopModelGrant, deviceAskContext, withDesktopModelPerson } from "./desktop-model-grant.ts";

const key = (person: string, ttl?: number, context?: { botId: string; threadId: string; answers?: Map<string, Promise<boolean>> }) =>
  withDesktopModelPerson(person, desktopModelApiKey, undefined, context, ttl);

afterEach(() => vi.useRealTimers());

describe("the desktop model grant", () => {
  it("gives a grant in use its time again, and lets an unused one expire", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const media = key("demo-person", 60_000);
    vi.setSystemTime(1_050_000);
    expect(desktopModelGrant(media)?.person).toBe("demo-person");
    vi.setSystemTime(1_100_000);
    expect(desktopModelGrant(media)?.person).toBe("demo-person");
    vi.setSystemTime(1_200_000);
    expect(desktopModelGrant(media)).toBeNull();
  });

  it("drops the least recently used grant when the table is full, never the one a long turn still uses", () => {
    const turn = key("demo-turn");
    const fillers = Array.from({ length: 3_999 }, (_, index) => key(`demo-filler-${index}`));
    expect(desktopModelGrant(turn)?.person).toBe("demo-turn");
    key("demo-latest");
    expect(desktopModelGrant(fillers[0])).toBeNull();
    expect(desktopModelGrant(fillers[1])?.person).toBe("demo-filler-1");
    expect(desktopModelGrant(turn)?.person).toBe("demo-turn");
  });

  it("keeps one answer table per turn, shared by every grant of that turn, and a meeting's own for its clips", () => {
    const turn = beginDeviceAskTurn("demo-bot", "demo-thread");
    // the turn's chat grant and the grant of an image it makes: two grants, one table
    const chat = desktopModelGrant(key("demo-person", undefined, turn));
    const image = desktopModelGrant(key("demo-person", 60_000, { botId: "demo-bot", threadId: "demo-thread" }));
    expect(chat?.context).toEqual({ botId: "demo-bot", threadId: "demo-thread" });
    const answers = deviceAskContext(chat?.context, "demo-person")?.answers;
    expect(answers).toBeInstanceOf(Map);
    expect(deviceAskContext(image?.context, "demo-person")?.answers).toBe(answers);
    // another conversation, and the same conversation's next turn, start fresh
    expect(deviceAskContext({ botId: "demo-bot", threadId: "other-thread" }, "demo-person")?.answers).not.toBe(answers);
    beginDeviceAskTurn("demo-bot", "demo-thread");
    expect(deviceAskContext(chat?.context, "demo-person")?.answers).not.toBe(answers);
    const meeting = new Map<string, Promise<boolean>>();
    const clips = [1, 2].map(() => desktopModelGrant(key("demo-person", undefined, { botId: "demo-bot", threadId: "demo-thread", answers: meeting })));
    expect(clips.map((grant) => deviceAskContext(grant?.context, "demo-person")?.answers)).toEqual([meeting, meeting]);
    expect(deviceAskContext(clips[0]?.context, "demo-person")?.answers).toBe(meeting);
    expect(desktopModelGrant(key("demo-person"))?.context).toBeUndefined();
    expect(deviceAskContext(undefined, "demo-person")).toBeUndefined();
  });
});
