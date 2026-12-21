import { createStartGroupTurn } from "./startGroupTurn.ts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { effectiveBotOwner } from "../bots/bot-owner.ts";
import { armTitleAfterReply, noteFirstReplyForTitle, resetTitleAfterReply } from "../threads/title-after-reply.ts";
import type { CatalogRow, LiveEngine, TitleBot, TitleHost } from "../threads/owner-title-writer.ts";
import { installTitleAfterReply } from "./title-after-reply-settle.ts";

const bot: TitleBot = {
  id: "bot-lumen",
  name: "Lumen",
  modelSelection: { instanceId: "bot-engine", model: "bot-model" },
};

const job = {
  threadId: "thread-lumen",
  botId: bot.id,
  snippet: "Plan the picnic",
  request: "Plan a picnic for Saturday",
};

afterEach(() => {
  resetTitleAfterReply();
});

describe("a title waits for the first reply", () => {
  it("uses the first actual speaker's personal model when two room members answer", async () => {
    const host = hostFor();
    const second = { ...bot, id: "scout", ownerUserId: "scout-owner" };
    host.store.bot = (id) => id === second.id ? second : bot;
    host.IDENTITY = { kind: "perspicax" };
    host.effectiveBotOwner = (member) => String(member.ownerUserId ?? "lead-owner");
    host.personSettings = { get: (owner) => owner === "scout-owner"
      ? { summaryModel: { instanceId: "small-engine", model: "small-task" } } : {} };
    host.instancesForViewer.mockResolvedValue([{ instanceId: "small-engine", models: { options: [{ id: "small-task" }] } }]);
    installTitleAfterReply(() => host);
    armTitleAfterReply({ ...job, groupId: "room" });
    noteFirstReplyForTitle(job.threadId, "Unknown speaker");
    noteFirstReplyForTitle(job.threadId, "I'll bring fruit.", second.id);
    noteFirstReplyForTitle(job.threadId, "I'll bring cake.", bot.id);
    await flush();
    expect(host.instancesForViewer).toHaveBeenCalledWith("scout-owner");
    expect(host.bookedOneShot).toHaveBeenCalledWith(second, host.registry.get("small-engine"), "title");
    expect(host.generateThreadTitle).toHaveBeenCalledTimes(1);
    expect(host.generateThreadTitle.mock.calls[0]?.[1]).toContain("fruit");
  });

  it("does not ask before the reply, then asks the bot model when none is chosen", async () => {
    const host = hostFor();
    installTitleAfterReply(() => host);
    armTitleAfterReply(job);
    await flush();
    expect(host.generateThreadTitle).not.toHaveBeenCalled();
    expect(host.instancesForViewer).not.toHaveBeenCalled();

    noteFirstReplyForTitle(job.threadId, "Bring the lemon cake.");
    await vi.waitFor(() => expect(host.generateThreadTitle).toHaveBeenCalledTimes(1));
    expect(host.botTitleEngine).toHaveBeenCalled();
    expect(host.bookedOneShot).not.toHaveBeenCalled();
    expect(host.store.retitleTask).toHaveBeenCalledWith(bot.id, job.threadId, job.snippet, "Picnic plan");
    const excerpt = host.generateThreadTitle.mock.calls[0]?.[1];
    expect(excerpt).toContain("Plan a picnic");
    expect(excerpt).toContain("lemon cake");
    expect(host.generateThreadTitle.mock.calls[0]?.[2]).toBe("first-reply");
  });

  it("does not ask the bot model when the chosen small-task model is not on the owner's list", async () => {
    const host = hostFor();
    host.cfg = { summaryModel: { instanceId: "small-engine", model: "small-task" } };
    host.instancesForViewer = vi.fn(async () => [
      { instanceId: "other-engine", models: { options: [{ id: "other-model" }] } },
    ]);
    installTitleAfterReply(() => host);
    armTitleAfterReply(job);
    noteFirstReplyForTitle(job.threadId, "Bring the lemon cake.");
    await vi.waitFor(() => expect(host.instancesForViewer).toHaveBeenCalled());
    await flush();
    expect(host.generateThreadTitle).not.toHaveBeenCalled();
    expect(host.botTitleEngine).not.toHaveBeenCalled();
    expect(host.bookedOneShot).not.toHaveBeenCalled();
    expect(host.store.retitleTask).not.toHaveBeenCalled();
  });

  // Start at room admission because manually arming a job bypasses the responder.
  it("uses the selected writer after a chat-only room member replies", async () => {
    const host = hostFor();
    delete host.registry.get("bot-engine")!.generateText;
    host.cfg = { summaryModel: { instanceId: "small-engine", model: "small-task" } };
    host.instancesForViewer = vi.fn(async () => [
      { instanceId: "small-engine", models: { options: [{ id: "small-task" }] } },
    ]);
    installTitleAfterReply(() => host);
    const group = { id: "room", threadId: job.threadId, memberIds: [bot.id],
      defaultResponder: { kind: "member", botId: bot.id } };
    const localPrincipalId = () => "person";
    const lines: Record<string, unknown>[] = [];
    const start = createStartGroupTurn(() => ({
      ...host,
      store: { ...host.store, group: () => group, appendMessage: (_threadId: string, line: Record<string, unknown>) => { lines.push(line); return { id: "request" }; },
        titleGroupTaskFromFirstMessage: () => ({ title: job.snippet }) },
      // the line that opens a room's turn keeps what server/index-leaves/botmailConfined.ts answers for it
      botmailConfined: { opening: (threadId: string, _turn: unknown, text: string) => (threadId === job.threadId && text === job.request ? { liftsConfinement: true } : {}) },
      roomHeld: () => false, cachedGroupEngineCommandRoute: () => null,
      // As server/index.ts binds it: the line's sender, else the person here, owns the members it owns.
      roomWriterOwns: (senderId?: string) => (member: { id: string }) => {
        const owned = host.store.bot(member.id);
        return Boolean(owned) && effectiveBotOwner(owned!, localPrincipalId()).trim().toLowerCase() ===
          (senderId ?? localPrincipalId()).trim().toLowerCase();
      },
      registeredWorkers: [], queuedWorkerTurns: [], localPrincipalId,
      replaceQueuedWorkerTurns: vi.fn(),
      beginGroupTurnOperation: () => { throw new Error("pause before dispatch"); },
    }));
    expect(() => start(group.id, job.request)).toThrow("pause before dispatch");
    expect(lines[0]).toMatchObject({ role: "user", text: job.request, liftsConfinement: true });
    expect(host.instancesForViewer).not.toHaveBeenCalled();
    // Room events now identify the speaker even when only one member answers.
    noteFirstReplyForTitle(job.threadId, "Bring cake.", bot.id);
    await vi.waitFor(() => expect(host.store.retitleGroupTask).toHaveBeenCalledWith(
      group.id, job.threadId, job.snippet, "Picnic plan",
    ));
    expect(host.bookedOneShot).toHaveBeenCalledWith(bot, host.registry.get("small-engine"), "title");
    expect(host.botTitleEngine).not.toHaveBeenCalled();
  });

  it("books the small-task model once the reply is in, when that owner can use it", async () => {
    const seen: Array<string | undefined> = [];
    const host = hostFor();
    host.cfg = { summaryModel: { instanceId: "small-engine", model: "small-task" } };
    host.instancesForViewer = vi.fn(async () => [
      { instanceId: "small-engine", models: { options: [{ id: "small-task" }] } },
    ]);
    host.bookedOneShot = vi.fn(() => async (_prompt: string, options?: { model?: string }) => {
      seen.push(options?.model);
      return "Picnic plan";
    });
    host.generateThreadTitle = vi.fn(async (engine) => {
      await engine.generateText?.("Name the conversation");
      return "Picnic plan";
    });
    installTitleAfterReply(() => host);
    armTitleAfterReply({ ...job, groupId: "room-lumen" });
    noteFirstReplyForTitle(job.threadId, "Bring the lemon cake.", bot.id);
    await vi.waitFor(() => expect(host.generateThreadTitle).toHaveBeenCalledTimes(1));
    expect(seen).toEqual(["small-task"]);
    expect(host.bookedOneShot).toHaveBeenCalledWith(bot, host.registry.get("small-engine"), "title");
    expect(host.botTitleEngine).not.toHaveBeenCalled();
    expect(host.store.retitleGroupTask).toHaveBeenCalledWith("room-lumen", job.threadId, job.snippet, "Picnic plan");
  });
});

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function engine(instanceId: string): LiveEngine {
  return { instanceId, driverKind: "demo", generateText: vi.fn(async () => "written") };
}

function hostFor(): TitleHost & {
  generateThreadTitle: ReturnType<typeof vi.fn>;
  instancesForViewer: ReturnType<typeof vi.fn>;
  botTitleEngine: ReturnType<typeof vi.fn>;
  bookedOneShot: ReturnType<typeof vi.fn>;
  store: TitleHost["store"] & { retitleTask: ReturnType<typeof vi.fn>; retitleGroupTask: ReturnType<typeof vi.fn> };
} {
  const engines = new Map<string, LiveEngine>([
    ["bot-engine", engine("bot-engine")],
    ["small-engine", engine("small-engine")],
    ["other-engine", engine("other-engine")],
  ]);
  const store = {
    bot: (id: string) => id === bot.id ? bot : undefined,
    taskByThread: () => ({ title: job.snippet }),
    groupTaskByThread: () => ({ title: job.snippet }),
    retitleTask: vi.fn(),
    retitleGroupTask: vi.fn(),
  };
  return {
    IDENTITY: { kind: "solo" },
    cfg: {},
    store,
    registry: { get: (id) => engines.get(id) },
    instancesForViewer: vi.fn(async () => [] as CatalogRow[]),
    policyModelRefusal: () => undefined,
    botTitleEngine: vi.fn((_bot: TitleBot, instance: LiveEngine) => ({ generateText: instance.generateText })),
    bookedOneShot: vi.fn(() => async () => "booked"),
    generateThreadTitle: vi.fn(async () => "Picnic plan"),
    personalFeatureOn: () => true,
    llmThreadTitlesEnabled: () => true,
    vaultPrincipalForThread: () => null,
  };
}
