// A person's Stop keeps the reply's written words (#10178).
import { afterEach, describe, expect, it } from "vitest";
import { recordTempDir } from "../testing/temp-dirs.ts";

import { DATA_DIR } from "../config.ts";
import { createStopDirectThreadByPerson } from "../index-leaves/stopDirectThreadByPerson.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { Store } from "../store.ts";
import { createIdleThreads } from "../host/idle-threads.ts";
import { MemberLiveText } from "../people/member-live-text.ts";
import type { RuntimeEvent } from "../../shared/runtime-events.ts";

function fixture() {
  const store = new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));
  const bot = store.createBot({ name: "Postie" });
  const thread = bot.threadId;
  const kept = new MemberLiveText();
  const idle = createIdleThreads({
    store, claims: new Map(), generations: new Map(),
    engineTurn: () => true,
    settle: () => {}, releaseComputer: () => {}, notice: () => {}, drain: () => {},
  });
  const liveTurnByThread = new Map([[thread, "turn-1"]]);
  const causes: string[] = [];
  const stop = createStopDirectThreadByPerson(() => ({
    store, idleThreads: idle,
    videoGenerations: { cancelThread: () => {} },
    threadBusy: () => true,
    liveTurnByThread,
    memberLiveText: kept,
    finishUntilRuns: { rounds: () => 0, reset: () => {} },
    stopDirectThread: async (_bot: string, _thread: string, _utterance: string | undefined, cause: string) => { causes.push(cause); },
    stopOwnSubagents: async () => {},
  })) as (botId: string, threadId: string) => Promise<void>;
  const replyTexts = () => store.messagesFor(thread).filter((row) => row.role === "bot" && row.kind === "text");
  const baseline = replyTexts().length;
  return { causes, store, bot, thread, kept, liveTurnByThread, stop, replyTexts, baseline };
}

const delta = (threadId: string, text: string) =>
  ({ eventId: "e", provider: "claudeAgent", createdAt: "2026-12-22T00:00:00Z", threadId, type: "content.delta", streamKind: "assistant_text", delta: text }) as unknown as RuntimeEvent;

describe("a stopped reply keeps what it had written (#10178)", () => {
  afterEach(() => {
    closeMessageDb();
    recordTempDir(DATA_DIR);
  });

  it("marks the direct interrupt as a person’s Stop", async () => {
    const { bot, thread, causes, stop } = fixture();
    await stop(bot.id, thread);
    expect(causes).toEqual(["person"]);
  });

  it("lands the streamed words in the conversation at the person's Stop", async () => {
    const { bot, thread, kept, stop, replyTexts, baseline } = fixture();
    kept.observe(delta(thread, "Les ports "));
    kept.observe(delta(thread, "sont ouverts."));
    await stop(bot.id, thread);
    expect(replyTexts()).toHaveLength(baseline + 1);
    expect(replyTexts().at(-1)!.text).toBe("Les ports sont ouverts.");
    expect(replyTexts().at(-1)).toMatchObject({ turnId: "turn-1" });
  });

  it("stores nothing when the reply completed on its own before the stop landed", async () => {
    const { bot, thread, kept, stop, replyTexts, baseline } = fixture();
    kept.observe(delta(thread, "Some words."));
    kept.observe({ eventId: "e", provider: "claudeAgent", createdAt: "2026-12-22T00:00:00Z", threadId: thread, type: "item.completed", itemType: "assistant_text", text: "Some words." } as unknown as RuntimeEvent);
    await stop(bot.id, thread);
    expect(replyTexts()).toHaveLength(baseline);
  });

  it("keeps nothing when the turn never wrote anything", async () => {
    const { bot, thread, stop, replyTexts, baseline } = fixture();
    await stop(bot.id, thread);
    expect(replyTexts()).toHaveLength(baseline);
  });
});
