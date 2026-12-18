// M-20261211-008, the live state: the rows a teammate's request left waiting
// on the person before the fix close at the start (the waiting rows' pass,
// once the server listens, then every hour), and the parked work hears why
// once. A real question for the person, and a request naming a bot of another
// person, stay. Real store and indexes; Kiro and Orla are bots of the same
// person, Mira of another.
import { mkdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";

import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { recordedBotOwner } from "../bots/bot-owner.ts";
import { closeMessageDb, insertMessage, openPendingInboxCards, openWaitingRowCandidates } from "../messages/message-db.ts";
import { Store, type Message } from "../store.ts";
import { createPendingExpiryDeps } from "./pendingExpiryDeps.ts";
import { createWaitingCardSkip } from "./waitingCardSkip.ts";
import { createRunPendingApprovalExpirySweep } from "./runPendingApprovalExpirySweep.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "fake-model" });
const NOW = Date.now();
const REQUEST = "Kiro, can you restart the import thread so the seven blocks land there?";

describe("closing the teammate requests left waiting on the person (M-20261211-008)", () => {
  beforeEach(async () => {
    closeMessageDb();
    await removeTempDir(DATA_DIR);
    mkdirSync(DATA_DIR, { recursive: true });
  });
  afterEach(() => {
    closeMessageDb();
    return removeTempDir(DATA_DIR);
  });

  it("closes the two rows of one request (2 of the fixture's 4 open rows), tells the work once, keeps the rest", () => {
    const seed = new Store(selection);
    const kiro = seed.patchBot(seed.createBot().id, { name: "Kiro" })!;
    const orla = seed.patchBot(seed.createBot().id, { name: "Orla" })!;
    const mira = seed.patchBot(seed.createBot().id, { name: "Mira" })!;
    const owners: Record<string, string> = { [kiro.id]: "person-a", [orla.id]: "person-a", [mira.id]: "person-b" };
    const openedBy = (bot: typeof kiro) => ({ botId: bot.id, name: bot.name, kind: "work" as const, threadId: bot.threadId, at: NOW - 3_600_000 });
    const work = seed.createTask(orla.id, "@Kiro · work", false, undefined, openedBy(kiro))!.threadId;
    const realWork = seed.createTask(orla.id, "@Kiro · work", false, undefined, openedBy(kiro))!.threadId;
    const otherWork = seed.createTask(orla.id, "@Mira · work", false, undefined, openedBy(mira))!.threadId;
    const asked = (id: string, threadId: string, workThreadId: string, question: string) => insertMessage(threadId, {
      id, at: NOW - 3_000_000, role: "bot", kind: "activity",
      inputRequest: { botId: orla.id, threadId: workThreadId, botName: "Orla", title: "@Kiro · work", question },
    } as unknown as Message);
    // the production pair: the same request in Orla's conversation and in Kiro's
    asked("own", orla.threadId, work, REQUEST);
    asked("sender", kiro.threadId, work, REQUEST);
    asked("real", orla.threadId, realWork, "Which account should I bill?");
    asked("other-person", orla.threadId, otherWork, "Mira, can you restart the import thread?");
    closeMessageDb();

    const store = new Store(selection);
    const answer = vi.fn(() => true);
    const host: Record<string, any> = {
      store, openPendingInboxCards, openWaitingRowCandidates, recordedBotOwner,
      hasUnprojectedSealedRows: () => false,
      runningTurnEngines: new Map(), registry: new Map(), askMessageByRequest: new Map(), pendingCommandRules: new Map(),
      settleWaitingActivity: vi.fn(), withdrawApprovalNotice: vi.fn(),
      pendingExpireDaysForThread: () => 7,
      languageOfPerson: () => "en",
      coordinator: { answer },
      settleInputRequests: vi.fn(),
      sameBotOwner: (a: string, b: string) => owners[a] === owners[b],
    };
    host.pendingExpiryDeps = createPendingExpiryDeps(() => host);
    host.waitingCardSkip = createWaitingCardSkip(() => host);
    const sweep = createRunPendingApprovalExpirySweep(() => host);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      sweep.waitingRows();
      expect(log).toHaveBeenCalledWith("[approval] closed 2 teammate request(s) that waited on the person");
    } finally {
      log.mockRestore();
    }
    const row = (threadId: string, id: string) => store.messagesFor(threadId).find((message) => message.id === id)!;
    expect(row(orla.threadId, "own").inputRequest).toMatchObject({ expired: true });
    expect(row(kiro.threadId, "sender").inputRequest).toMatchObject({ expired: true });
    expect(row(orla.threadId, "real").inputRequest?.expired).toBeUndefined();
    expect(row(orla.threadId, "other-person").inputRequest?.expired).toBeUndefined();
    // the parked work hears why, once
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith(work, expect.stringContaining("This question was for Kiro, not for the person"));
    // a second pass finds nothing more
    sweep.waitingRows();
    expect(answer).toHaveBeenCalledTimes(1);
  });
});
