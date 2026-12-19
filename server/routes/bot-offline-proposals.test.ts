// #8605: the two routes that answer a returned offline proposal, against the
// real store and the real memory write paths: accept adds the offline
// conversation as its own marked segment and writes the notes; decline drops
// the proposal; the bot's settings stay the server copy in both.
import { rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { Store } from "../store.ts";
import { OfflineReturnStore } from "../offline-return-store.ts";
import { readMemoryDoc } from "../memory/memory-store.ts";
import { offlineSegmentText, type OfflineReturnProposal } from "../../shared/offline-return.ts";
import { acceptOfflineReturn, declineOfflineReturn, OFFLINE_NOTES_DOC, type OfflineReturnHost } from "../index-leaves/answerOfflineReturn.ts";
import { createOfflineProposalRoutes } from "./bot-offline-proposals.ts";
import { PASS, type RouteContext } from "./table.ts";
import type { ModelSelection } from "../contracts.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });

const proposalOf = (over: Partial<OfflineReturnProposal> = {}): OfflineReturnProposal => ({
  id: "ret-1",
  botId: "osprey",
  ownerUserId: "user-1",
  takenAt: Date.parse("2026-12-18T15:00:00Z"),
  conversation: [
    { role: "user", text: "the first offline ask", at: Date.parse("2026-12-18T15:00:00Z") },
    { role: "bot", text: "the offline answer", at: Date.parse("2026-12-18T15:00:05Z") },
  ],
  notes: ["the shopfloor visit went well"],
  status: "pending",
  ...over,
});

function rig(over: Partial<OfflineReturnProposal> = {}) {
  rmSync(DATA_DIR, { recursive: true, force: true });
  const dir = mkdtempSync(join(tmpdir(), "sagax-offline-return-"));
  const store = new Store(selection);
  const bot = store.createBot({ name: "Osprey" }, { seedMessages: false })!;
  const proposals = new OfflineReturnStore(join(dir, "org-offline-returns.json"));
  const proposal = proposals.add(proposalOf({ botId: bot.id, ...over }));
  const host: OfflineReturnHost = { store, offlineReturns: proposals, canAnswerInConversation: () => true };
  return { store, bot, proposals, proposal, host };
}

describe("accept a returned offline proposal (#8605)", () => {
  it("adds the conversation as one marked segment and writes the notes", () => {
    const { store, bot, proposals, proposal, host } = rig();
    const before = { ...store.bot(bot.id)! };
    const result = acceptOfflineReturn(host, bot.id, proposal.id);
    expect(result).toEqual({ status: 200, body: { ok: true, accepted: true } });
    // One row holding the whole offline conversation, marked as a segment.
    const rows = store.messagesFor(bot.threadId).filter((row) => row.offlineSegment);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.offlineSegment).toEqual({ proposalId: proposal.id, from: proposal.takenAt, lines: 2 });
    expect(rows[0]!.text).toBe(offlineSegmentText(proposals.get(proposal.id)!));
    // The notes joined the memory topic document, one marked line each.
    const notes = readMemoryDoc(bot.id, OFFLINE_NOTES_DOC);
    expect(notes.text).toContain("- the shopfloor visit went well (offline, ");
    // The proposal is answered once.
    expect(proposals.get(proposal.id)?.status).toBe("accepted");
    expect(acceptOfflineReturn(host, bot.id, proposal.id).status).toBe(409);
    // The bot's settings stay the server copy: nothing on the record moved.
    expect(store.bot(bot.id)).toEqual(before);
  });

  it("appends each accepted proposal's notes to the same document", () => {
    const { store, bot, proposals, proposal, host } = rig();
    expect(acceptOfflineReturn(host, bot.id, proposal.id).status).toBe(200);
    const second = proposals.add(proposalOf({ id: "ret-2", botId: bot.id, notes: ["a second note"] }));
    expect(acceptOfflineReturn(host, bot.id, second.id).status).toBe(200);
    const doc = readMemoryDoc(bot.id, OFFLINE_NOTES_DOC);
    expect(doc.text.trim().split("\n")).toHaveLength(2);
    expect(doc.text).toContain("- the shopfloor visit went well (offline, ");
    expect(doc.text).toContain("- a second note (offline, ");
    expect(store.messagesFor(bot.threadId).filter((row) => row.offlineSegment)).toHaveLength(2);
  });
});

describe("decline a returned offline proposal (#8605)", () => {
  it("drops it without touching the conversation, the notes or the settings", () => {
    const { store, bot, proposals, proposal, host } = rig();
    const before = { ...store.bot(bot.id)! };
    const result = declineOfflineReturn(host, bot.id, proposal.id);
    expect(result).toEqual({ status: 200, body: { ok: true, declined: true } });
    expect(proposals.get(proposal.id)?.status).toBe("declined");
    expect(store.messagesFor(bot.threadId).some((row) => row.offlineSegment)).toBe(false);
    expect(readMemoryDoc(bot.id, OFFLINE_NOTES_DOC).exists).toBe(false);
    expect(store.bot(bot.id)).toEqual(before);
    expect(declineOfflineReturn(host, bot.id, proposal.id).status).toBe(409);
  });
});

describe("the offline proposal routes", () => {
  const context = (path: string, method = "POST") => {
    const json = vi.fn();
    const url = new URL(`http://fixture${path}`);
    const ctx = {
      req: { headers: {} }, res: { setHeader: vi.fn() }, url, path: url.pathname, method,
      auth: { kind: "loopback", scopes: ["client"] }, json, readBody: vi.fn(async () => ({})),
    } as unknown as RouteContext;
    return { ctx, json };
  };

  it("passes unrelated requests to the next route", async () => {
    const route = createOfflineProposalRoutes({ accept: () => ({ status: 200, body: {} }), decline: () => ({ status: 200, body: {} }) });
    expect(await route(context("/api/unrelated").ctx)).toBe(PASS);
  });

  it("answers only on POST", async () => {
    const route = createOfflineProposalRoutes({ accept: () => ({ status: 200, body: {} }), decline: () => ({ status: 200, body: {} }) });
    const { ctx, json } = context("/api/bots/osprey/offline-proposals/ret-1/accept", "GET");
    await route(ctx);
    expect(json).toHaveBeenCalledWith(ctx.res, 405, { error: "method not allowed" });
  });

  it("sends the accept and decline answers through", async () => {
    const { bot, proposal, host } = rig();
    const route = createOfflineProposalRoutes({
      accept: (botId, proposalId) => acceptOfflineReturn(host, botId, proposalId),
      decline: (botId, proposalId) => declineOfflineReturn(host, botId, proposalId),
    });
    const accepted = context(`/api/bots/${bot.id}/offline-proposals/${proposal.id}/accept`);
    await route(accepted.ctx);
    expect(accepted.json).toHaveBeenCalledWith(accepted.ctx.res, 200, { ok: true, accepted: true });
    const declined = context(`/api/bots/${bot.id}/offline-proposals/other/decline`);
    await route(declined.ctx);
    expect(declined.json).toHaveBeenCalledWith(declined.ctx.res, 404, { error: "no such proposal" });
  });
});