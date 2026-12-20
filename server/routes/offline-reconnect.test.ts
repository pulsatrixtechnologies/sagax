import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { DATA_DIR } from "../config.ts";
import { localMemoryHash } from "../offline-reconnect.ts";
import { Store } from "../store.ts";
import { markOfflineConversation, saveOfflineBrief } from "../offline-brief.ts";
import { wireOfflineReturnRoutes } from "../index-leaves/wireOfflineReturnRoutes.ts";
import { OFFLINE_RETURNS_FILE, OfflineReturnStore } from "../offline-return-store.ts";
import { MEMORY_INDEX, writeMemoryDoc } from "../memory/memory-store.ts";
import type { RouteContext, RouteHandler } from "./table.ts";
import type { ParentMessageListener } from "../parent-port.ts";

it("returns only marked turns once and keeps a named memory conflict across reload", async () => {
  const store = new Store(() => ({ instanceId: "local", model: "small" }));
  const ownerUserId = "person-1";
  const bot = store.createBot({ name: "Sample", ownerUserId }, { seedMessages: false })!;
  const root = join(DATA_DIR, "personal");
  const identity = { origin: "https://example.org", principalId: ownerUserId };
  const routes: RouteHandler[] = [];
  const send = vi.fn();
  let receive: ParentMessageListener = () => {};
  wireOfflineReturnRoutes({ push: route => routes.push(route) }, DATA_DIR, store, () => true,
    (auth, id) => auth.kind === "session" && store.bot(id)?.ownerUserId === auth.session.principalId,
    { root, port: { on: (_, listener) => { receive = listener; }, postMessage: send } });
  const call = async (suffix: string, body: unknown, principalId = ownerUserId) => {
    const json = vi.fn();
    for (const route of routes) await route({
      path: `/api/bots/${bot.id}/offline-proposals${suffix}`, method: "POST",
      auth: { kind: "session", session: { principalId } }, json, readBody: async () => body,
    } as unknown as RouteContext);
    return json.mock.calls[0]?.[1];
  };
  saveOfflineBrief(root, { botId: bot.id, name: bot.name, model: "small", soul: "", rules: "",
    memoryLines: ["initial"], updatedAt: 1, skillNames: [] });
  const line = (text: string) => store.appendMessage(bot.threadId, { role: "user", kind: "text", text });
  line("earlier");
  const mark = (text: string) => {
    const request = line(text);
    markOfflineConversation(root, bot.threadId, bot.id, identity, request.id, localMemoryHash(bot.id));
    return request.id;
  };
  const first = mark("first");
  store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "reply", requestMessageId: first });
  writeMemoryDoc(bot.id, MEMORY_INDEX, "local");
  mark("second");
  const reconnect = (who = identity) => receive({ data: { type: "offline:connected", ...who } });
  reconnect({ ...identity, principalId: "other" });
  expect(send).not.toHaveBeenCalled();
  reconnect();
  expect(send).toHaveBeenCalledTimes(1);
  const { payload } = send.mock.calls[0]![0];
  writeMemoryDoc(bot.id, MEMORY_INDEX, "remote");
  expect(await call("", payload, "other")).toBe(403);
  expect(await call("", { ...payload, botId: "other" })).toBe(400);
  expect(await call("", payload)).toBe(200);
  reconnect();
  expect(await call("", send.mock.calls[1]![0].payload)).toBe(200);
  const saved = () => new OfflineReturnStore(join(DATA_DIR, OFFLINE_RETURNS_FILE)).list(bot.id);
  expect(saved()).toHaveLength(1);
  const proposal = saved()[0]!;
  expect(proposal).toMatchObject({ ownerUserId, status: "pending", conversation: [{ text: "first" }, { role: "bot", text: "reply" }, { text: "second" }],
    merge: { conflicts: [{ name: "MEMORY.md", base: { text: "initial" }, local: { text: "local" }, server: { text: "remote" } }] } });
  expect(proposal.merge?.report.join(" ")).toContain("conflict: MEMORY.md");
  expect(await call(`/${proposal.id}/accept`, {})).toBe(200);
  expect(await call(`/${proposal.id}/accept`, {})).toBe(409);
  receive({ data: { type: "offline:received", id: payload.id } });
  reconnect();
  expect(send).toHaveBeenCalledTimes(2);
  mark("later");
  reconnect();
  const next = send.mock.calls.at(-1)![0].payload;
  expect(await call("", next)).toBe(200);
  expect(await call(`/${next.id}/decline`, {})).toBe(200);
  expect(saved().map(row => row.status)).toEqual(["accepted", "declined"]);
  expect(store.messagesFor(bot.threadId).filter(row => row.offlineSegment)).toHaveLength(1);
});
