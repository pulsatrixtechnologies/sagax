// The approval card's LIFECYCLE, as opposed to its verdict. A card that is
// raised but never settled keeps matching the client's "unanswered" filter,
// and the composer stays disabled behind it — so a gate that works
// perfectly can still make a thread unusable. These tests pin the settle.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordTempDir } from "../testing/temp-dirs.ts";

import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import {
  cancelPeerApprovalsFor,
  cancelPeerApprovalsForThread,
  dismissStalePeerCards,
  peerAllowKey,
  requestPeerApproval,
  resolvePeerComms,
  type ApprovalBus,
} from "./peer-approval.ts";
import { closeMessageDb, insertMessage } from "../messages/message-db.ts";
import type { Notification } from "../notify.ts";
import { Store, type BotRecord } from "../store.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "fake-model" });

function pendingCard(store: Store, bot: BotRecord) {
  return store
    .messagesFor(bot.threadId)
    .find((m) => m.kind === "options" && m.card?.requestId && !m.card.answered && !m.card.dismissed);
}

describe("peer approval card lifecycle", () => {
  let store: Store;
  let bus: ApprovalBus;
  let from: BotRecord;
  let target: BotRecord;

  beforeEach(() => {
    store = new Store(selection);
    from = store.patchBot(store.createBot().id, { name: "Asker", approvePeerComms: true })!;
    target = store.patchBot(store.createBot().id, { name: "Helper" })!;
    bus = { store, broadcast: () => {} };
  });

  afterEach(() => {
    cancelPeerApprovalsFor(from.id);
    vi.useRealTimers();
    closeMessageDb();
    // The shared setup closes the registry, then removes this directory once.
    recordTempDir(DATA_DIR);
  });

  it("reaches a bot on the sender's allowed recipients with no card (parité 1C)", async () => {
    from = store.patchBot(from.id, { allowedRecipients: [`bot:${target.id}`] })!;
    expect(await requestPeerApproval(bus, from, target, "ping", "ask_bot")).toBe("allow");
    expect(await requestPeerApproval(bus, from, target, "ping", "delegate_bot")).toBe("allow");
    expect(pendingCard(store, from)).toBeUndefined();
  });

  it("keeps the card for a bot that is not on the list", async () => {
    from = store.patchBot(from.id, { allowedRecipients: ["bot:someone-else", "email:a@b.co"] })!;
    const verdict = requestPeerApproval(bus, from, target, "ping", "ask_bot");
    const card = pendingCard(store, from);
    expect(card).toBeTruthy();
    resolvePeerComms(bus, card!.card!.requestId!, "deny");
    expect(await verdict).toBe("deny");
  });

  it("settles the card when the user allows, so the composer unblocks", async () => {
    const verdict = requestPeerApproval(bus, from, target, "ping", "ask_bot");
    const card = pendingCard(store, from);
    expect(card).toBeTruthy();

    expect(resolvePeerComms(bus, card!.card!.requestId!, "allow")).toBe(true);
    expect(await verdict).toBe("allow");

    // the card the client renders must now be answered — this is the bit
    // whose absence bricked the thread
    const settled = store.messagesFor(from.threadId).find((m) => m.id === card!.id);
    expect(settled?.card?.answered).toBe("allow");
    expect(settled?.card?.dismissed).toBe(false);
    expect(pendingCard(store, from)).toBeUndefined();
  });

  it("settles the card on deny too", async () => {
    const verdict = requestPeerApproval(bus, from, target, "ping", "delegate_bot");
    const card = pendingCard(store, from)!;
    resolvePeerComms(bus, card.card!.requestId!, "deny");
    expect(await verdict).toBe("deny");
    expect(store.messagesFor(from.threadId).find((m) => m.id === card.id)?.card?.answered).toBe("deny");
  });

  it("expires without attributing a decision to the user, and rejects late answers", async () => {
    vi.useFakeTimers();
    const verdict = requestPeerApproval(bus, from, target, "ping", "delegate_bot");
    const card = pendingCard(store, from)!;
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(await verdict).toBe("expired");
    expect(store.messagesFor(from.threadId).find(m => m.id === card.id)?.card)
      .toMatchObject({ answered: "deny", dismissed: true });
    expect(resolvePeerComms(bus, card.card!.requestId!, "allow")).toBe(false);
    expect(pendingCard(store, from)).toBeUndefined();
  });

  // The card is the one bot-to-bot event that blocks on a person. Everything
  // else a hop does is deliberately silent; this must not be.
  it("tells the person the bot is waiting on them: a waiting state and a notification", async () => {
    const frames: Array<Notification | null> = [];
    bus = { store, broadcast: () => {}, notify: (frame) => frames.push(frame) };
    store.setTaskActivity(from.id, from.threadId, "working");

    const verdict = requestPeerApproval(bus, from, target, "Helper, can you take the deploy?", "ask_bot");
    const card = pendingCard(store, from)!;

    expect(store.bot(from.id)?.activity).toBe("waiting-on-you");
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({
      kind: "approval",
      botId: from.id,
      threadId: from.threadId,
      title: "Asker needs approval",
    });
    expect(frames[0]?.requestId).toBe(card.card!.requestId);
    expect(frames[0]?.body).toContain("@Asker wants to contact @Helper");
    expect(frames[0]?.body).toContain("Helper, can you take the deploy?");

    // answered: the turn is working again, and nothing buzzes twice
    resolvePeerComms(bus, card.card!.requestId!, "allow");
    expect(await verdict).toBe("allow");
    expect(store.bot(from.id)?.activity).toBe("working");
    expect(frames).toHaveLength(1);
  });

  it("aims the notification and legacy activity at the room when the card is raised there", () => {
    const frames: Array<Notification | null> = [];
    bus = { store, broadcast: () => {}, notify: (frame) => frames.push(frame) };
    const room = store.createGroup("Standup", [from.id, target.id], false);
    store.setActivity(from.id, "working");

    void requestPeerApproval(bus, from, target, "ping", "post_to_room", room.threadId);

    expect(frames[0]).toMatchObject({
      kind: "approval",
      threadId: room.threadId,
      groupId: room.id,
      title: "Asker in Standup needs approval",
    });
    expect(store.bot(from.id)?.activity).toBe("waiting-on-you");
    expect(store.taskByThread(from.id, from.threadId)?.activity).toBe("idle");
    cancelPeerApprovalsForThread(room.threadId);
    expect(store.bot(from.id)?.activity).toBe("working");
  });

  it("answers task A's approval after switching to B without unblocking B", async () => {
    const threadA = from.threadId;
    const taskB = store.createTask(from.id, "Independent B", true)!;
    store.setTaskActivity(from.id, threadA, "working");
    store.setTaskActivity(from.id, taskB.threadId, "working");
    const answerA = requestPeerApproval(bus, from, target, "A request", "ask_bot", threadA);
    const answerB = requestPeerApproval(bus, from, target, "B request", "ask_bot", taskB.threadId);
    const cardA = store.messagesFor(threadA).find((message) => message.card?.requestId)!;
    const cardB = store.messagesFor(taskB.threadId).find((message) => message.card?.requestId)!;
    expect(store.taskByThread(from.id, threadA)?.activity).toBe("waiting-on-you");
    expect(store.taskByThread(from.id, taskB.threadId)?.activity).toBe("waiting-on-you");

    resolvePeerComms(bus, cardA.card!.requestId!, "allow");
    await expect(answerA).resolves.toBe("allow");
    expect(store.taskByThread(from.id, threadA)?.activity).toBe("working");
    expect(store.taskByThread(from.id, taskB.threadId)?.activity).toBe("waiting-on-you");
    expect(store.bot(from.id)?.activity).toBe("waiting-on-you");
    expect(store.messagesFor(taskB.threadId).find((message) => message.id === cardB.id)?.card?.answered).toBeUndefined();

    cancelPeerApprovalsForThread(taskB.threadId);
    await expect(answerB).resolves.toBe("cancelled");
    expect(store.taskByThread(from.id, threadA)?.activity).toBe("working");
  });

  it("never turns a conversation resting on the card into working once its turn ended (#3300)", async () => {
    const threadA = from.threadId;
    store.setTaskActivity(from.id, threadA, "working");
    const answer = requestPeerApproval(bus, from, target, "A request", "ask_bot", threadA);
    const card = store.messagesFor(threadA).find((message) => message.card?.requestId)!;
    // the turn that raised the card ended: the conversation only rests on it
    store.setTaskActivity(from.id, threadA, "waiting-on-you", { settledQuestion: true });
    expect(store.taskByThread(from.id, threadA)).toMatchObject({ activity: "waiting-on-you", busy: false });

    resolvePeerComms(bus, card.card!.requestId!, "allow");
    await expect(answer).resolves.toBe("allow");
    expect(store.taskByThread(from.id, threadA)).toMatchObject({ busy: false });
    expect(store.taskByThread(from.id, threadA)?.activity).not.toBe("working");
  });

  it("stays quiet when a standing grant answers without a card", async () => {
    const frames: Array<Notification | null> = [];
    bus = { store, broadcast: () => {}, notify: (frame) => frames.push(frame) };
    store.patchBot(from.id, { alwaysAllow: [peerAllowKey("ask_bot", target.id)] });
    store.setTaskActivity(from.id, from.threadId, "working");

    await expect(requestPeerApproval(bus, from, target, "ping", "ask_bot")).resolves.toBe("allow");
    expect(frames).toEqual([]);
    expect(store.bot(from.id)?.activity).toBe("working");
  });

  it("honors Full only for the exact source conversation without prompting or notifying", async () => {
    const frames: Array<Notification | null> = [];
    const fullThread = from.threadId;
    const askThread = store.createTask(from.id, "Ask sibling")!.threadId;
    store.patchBot(from.id, { approvalMode: "full" });
    bus = { store, broadcast: () => {}, notify: frame => frames.push(frame),
      autoApply: (botId, threadId) => botId === from.id && threadId === fullThread };
    for (const action of ["ask_bot", "delegate_bot", "post_to_room", "message_person"] as const) {
      await expect(requestPeerApproval(bus, from, target, "ping", action, fullThread)).resolves.toBe("allow");
    }
    expect(store.messagesFor(fullThread).some(message => message.card?.requestId)).toBe(false);
    expect(frames).toEqual([]);
    const pending = requestPeerApproval(bus, from, target, "ask sibling", "ask_bot", askThread);
    const card = store.messagesFor(askThread).find(message => message.card?.requestId)!.card!;
    expect(card.answered).toBeUndefined();
    resolvePeerComms(bus, card.requestId!, "deny");
    await expect(pending).resolves.toBe("deny");
  });

  it("answers an unknown requestId as not-ours, so provider cards still route", () => {
    expect(resolvePeerComms(bus, "not-a-peer-request", "allow")).toBe(false);
  });

  it("keys persistent grants by target identity, not mutable or duplicate names", async () => {
    const originalName = target.name;
    store.patchBot(from.id, { alwaysAllow: [peerAllowKey("ask_bot", target.id)] });
    store.patchBot(target.id, { name: "Renamed helper" });

    await expect(requestPeerApproval(bus, from, target, "ping", "ask_bot")).resolves.toBe("allow");
    expect(pendingCard(store, from)).toBeUndefined();

    const impostor = store.patchBot(store.createBot().id, { name: originalName })!;
    const verdict = requestPeerApproval(bus, from, impostor, "ping", "ask_bot");
    const card = pendingCard(store, from);
    expect(card).toBeTruthy();
    cancelPeerApprovalsFor(impostor.id);
    await expect(verdict).resolves.toBe("cancelled");
  });

  it.each(["from", "target"] as const)("cancels and settles when the %s bot is deleted", async (side) => {
    const verdict = requestPeerApproval(bus, from, target, "ping", "ask_bot");
    const card = pendingCard(store, from)!;

    cancelPeerApprovalsFor(side === "from" ? from.id : target.id);

    expect(await verdict).toBe("cancelled");
    expect(resolvePeerComms(bus, card.card!.requestId!, "allow")).toBe(false);
    const settled = store.messagesFor(from.threadId).find((m) => m.id === card.id);
    expect(settled?.card?.answered).toBe("deny");
    expect(settled?.card?.dismissed).toBe(true); // not the user's answer
  });

  it("cancels and settles approvals owned by an interrupted thread", async () => {
    const verdict = requestPeerApproval(bus, from, target, "ping", "ask_bot");
    const card = pendingCard(store, from)!;

    cancelPeerApprovalsForThread(from.threadId);

    expect(await verdict).toBe("cancelled");
    expect(resolvePeerComms(bus, card.card!.requestId!, "allow")).toBe(false);
    const settled = store.messagesFor(from.threadId).find((m) => m.id === card.id);
    expect(settled?.card?.answered).toBe("deny");
    expect(settled?.card?.dismissed).toBe(true);
    expect(pendingCard(store, from)).toBeUndefined();
  });

  it("dismisses cards left by a previous run, which nothing can answer", () => {
    // a card on disk whose in-memory approval died with the process
    const orphan = store.appendMessage(from.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "@Asker wants to contact @Helper",
        subtitle: "ping",
        options: ["Allow", "Deny"],
        requestId: "from-a-dead-process",
        tool: "ask_bot",
      },
    });

    expect(dismissStalePeerCards(bus)).toBe(1);
    const settled = store.messagesFor(from.threadId).find((m) => m.id === orphan.id);
    expect(settled?.card?.dismissed).toBe(true);
    // and it is idempotent — a second boot must not re-dismiss or double count
    expect(dismissStalePeerCards(bus)).toBe(0);
  });

  it("dismisses stale cards in non-active task threads", () => {
    const background = store.createTask(from.id, "Background", false)!;
    const orphan = store.appendMessage(background.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "@Asker wants to contact @Helper",
        subtitle: "ping",
        options: ["Allow", "Deny"],
        requestId: "background-dead-process",
        tool: "ask_bot",
      },
    });

    expect(dismissStalePeerCards(bus)).toBe(1);
    expect(
      store.messagesFor(background.threadId).find((message) => message.id === orphan.id)?.card?.dismissed,
    ).toBe(true);
  });

  it("dismisses a stale card left in a room's thread, not just a bot's", () => {
    // post_to_room and ask_bot both run from a room turn, and the card goes
    // into the thread the caller is speaking from — the room's. Quitting the
    // app with one open used to leave that room's composer blocked forever.
    const room = store.createGroup("Standup", [from.id, target.id]);
    const orphan = store.appendMessage(room.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "@Asker wants to post in “Standup”",
        subtitle: "deploy is green",
        options: ["Allow", "Deny"],
        requestId: "room-card-from-a-dead-process",
        tool: "post_to_room",
      },
    });

    expect(dismissStalePeerCards(bus)).toBe(1);
    const settled = store.messagesFor(room.threadId).find((message) => message.id === orphan.id);
    expect(settled?.card?.dismissed, "a room's composer stayed blocked after a restart").toBe(true);
    expect(settled?.card?.answered).toBe("deny");
    expect(dismissStalePeerCards(bus)).toBe(0);
  });

  it("dismisses a stale card left in a room's background task thread", () => {
    const room = store.createGroup("Release", [from.id, target.id]);
    const task = store.createGroupTask(room.id, "Cut 1.2", false)!;
    store.appendMessage(task.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "@Asker wants to contact @Helper",
        subtitle: "ping",
        options: ["Allow", "Deny"],
        requestId: "room-task-card-from-a-dead-process",
        tool: "ask_bot",
      },
    });

    expect(dismissStalePeerCards(bus)).toBe(1);
  });

  it("settles a stale card at boot without reading every transcript (#3473)", () => {
    // A large server: many threads, long ones, one card left open. The sweep
    // used to read and decode every thread in one synchronous stretch, which
    // held the event loop for seconds at each boot.
    const threads: string[] = [];
    for (let t = 0; t < 40; t++) threads.push(store.createTask(from.id, `Work ${t}`, false)!.threadId);
    const filler = "x".repeat(400);
    for (const threadId of threads) {
      for (let m = 0; m < 150; m++) insertMessage(threadId, { id: `${threadId}-m${m}`, at: m + 1, role: "bot", kind: "text", text: filler });
      // an answered card and a dismissed one: never settled again
      insertMessage(threadId, { id: `${threadId}-done`, at: 200, role: "bot", kind: "options", card: { title: "t", subtitle: "ping", options: ["Allow", "Deny"], requestId: `${threadId}-done`, tool: "ask_bot", answered: "allow" } });
    }
    const target = threads[17];
    insertMessage(target, { id: "stale", at: 300, role: "bot", kind: "options", card: { title: "t", subtitle: "ping", options: ["Allow", "Deny"], requestId: "stale-request", tool: "delegate_bot" } });
    // another kind of open card is not a peer card
    insertMessage(threads[3], { id: "question", at: 300, role: "bot", kind: "options", card: { title: "q", subtitle: "pick", options: ["Yes"], requestId: "question-request" } });

    // a fresh process: nothing in the thread cache
    closeMessageDb();
    store = new Store(selection);
    bus = { store, broadcast: () => {} };
    const reads = vi.spyOn(store, "messagesFor");

    expect(dismissStalePeerCards(bus)).toBe(1);
    expect(reads, "the boot sweep read whole transcripts").not.toHaveBeenCalled();
    const settled = store.messagesFor(target).find((message) => message.id === "stale");
    expect(settled?.card).toMatchObject({ answered: "deny", dismissed: true, tool: "delegate_bot" });
    expect(store.messagesFor(threads[3]).find((message) => message.id === "question")?.card?.answered).toBeUndefined();
    expect(dismissStalePeerCards(bus)).toBe(0);
  });

  it("leaves a live card alone at boot", async () => {
    void requestPeerApproval(bus, from, target, "ping", "ask_bot");
    expect(pendingCard(store, from)).toBeTruthy();
    expect(dismissStalePeerCards(bus)).toBe(0);
    expect(pendingCard(store, from)).toBeTruthy();
    cancelPeerApprovalsFor(from.id); // don't leave a timer pending
  });
});
