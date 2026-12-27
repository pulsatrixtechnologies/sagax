import { afterEach, expect, it, vi } from "vitest";
import { DATA_DIR } from "../config.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { cancelPeerApprovalsForThread, requestPeerApproval, resolvePeerComms } from "../peers/peer-approval.ts";
import { Store } from "../store.ts";
import { ADA, Desk, lidWorld } from "../testing/lid-handoff-desk.ts";
import { recordTempDir } from "../testing/temp-dirs.ts";

afterEach(() => {
  vi.useRealTimers();
  closeMessageDb();
  recordTempDir(DATA_DIR);
});

it.each(["deny", "cancelled", "expired"])("asks again after a %s device card", async (outcome) => {
  const store = new Store(() => ({ instanceId: "claude", model: "fake-model" }));
  const bot = store.createBot();
  const bus = { store, broadcast: () => {} };
  const made = lidWorld();
  const desk = new Desk(made, ADA, "ada-1", "Maple");
  const pending = () => store.messagesFor(bot.threadId).filter(m => m.card?.requestId && !m.card.answered && !m.card.dismissed);
  made.bridges.setAskHook(async ({ device, context }) =>
    await requestPeerApproval(bus, bot, device, "Use Maple", "use_computer", context.threadId) === "allow");
  try {
    desk.connect();
    void desk.write(desk.path("report.txt"), "report", { botId: bot.id, threadId: bot.threadId });
    desk.sleep(1);
    made.bridges.setAccess(ADA, "Maple", "ask");
    vi.useFakeTimers();
    desk.connect();
    await vi.advanceTimersByTimeAsync(1);
    expect(pending()).toHaveLength(1);
    const first = pending()[0]!.card!.requestId!;
    if (outcome === "expired") await vi.advanceTimersByTimeAsync(15 * 60_000);
    else if (outcome === "cancelled") cancelPeerApprovalsForThread(bot.threadId);
    else resolvePeerComms(bus, first, "deny");
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    expect(pending()).toHaveLength(0);
    expect(resolvePeerComms(bus, first, "allow")).toBe(false);
    desk.sleep(2);
    desk.connect();
    expect(await desk.work()).toEqual([]);
    expect(pending()).toHaveLength(1);
    resolvePeerComms(bus, pending()[0]!.card!.requestId!, "allow");
    await desk.work();
    expect(desk.text("report.txt")).toBe("report");
  } finally {
    cancelPeerApprovalsForThread(bot.threadId);
    desk.remove();
    made.close();
  }
});
