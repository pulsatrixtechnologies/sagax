// An agent made for a task that another bot made: put away on the person's proved words, or once they allowed it in the app.
import { EventEmitter } from "node:events";
import { expect, it } from "vitest";

import { goOnAnswered } from "../approvals/answered-in-app.ts";
import { createTemporaryAgentSetting } from "./temporaryAgentSetting.ts";

it("needs the person's words, or their yes on its card", async () => {
  const kept: unknown[] = [];
  const bots: Record<string, any> = { main: { id: "main", name: "Nimbus" }, helper: { id: "helper", name: "Helper", temporary: { createdBy: "ledger" } } };
  const host = {
    DATA_DIR: "", appendAdminAction: () => {}, archiveMark: () => ({ purgeAt: 1 }), mayDeleteTemporary: () => false, peerInScope: () => true, primaryCovers: () => true,
    effectiveBotOwner: () => "pr_ada", threadBusy: () => false,
    store: { bot: (id: string) => bots[id], tasks: () => [], setBotTemporary: (id: string) => kept.push(id) },
  };
  const put = () => createTemporaryAgentSetting(() => host)({ args: { action: "set", key: "bot.hidden", target: "helper", value: true }, botId: "main", threadId: "t-1", generation: "g-1" });
  expect(await put()).toMatchObject({ status: 403 });
  expect(kept).toEqual([]);
  await (async () => {
    goOnAnswered("t-1", new EventEmitter() as never);
    expect(await put()).toMatchObject({ status: 200 });
  })();
  expect(kept).toEqual(["helper"]);
});
