// The sender check reads the mail server's send-as list with the person's
// sign-in, so an expired one is renewed first, as at the start of a turn.
import { describe, expect, it, vi } from "vitest";

import { createRequestEmailDraftSend } from "./requestEmailDraftSend.ts";

const ask = async (draft: Record<string, unknown>) => {
  const calls: string[] = [];
  const bot = { id: "b1", name: "Ada" };
  const refreshMcpOAuth = vi.fn(async () => { await Promise.resolve(); calls.push("refreshed"); });
  const host = {
    cfg: {},
    store: { groupByThread: () => null, messagesFor: () => [] },
    emailDraftBot: () => ({ bot }),
    emailConnectorsFor: () => [{ kind: "bot", id: "gmail", label: "gmail" }],
    languageOfRequest: () => "en",
    actorPrincipalId: () => "ada",
    refreshMcpOAuth,
    // no server to probe: the sender is refused, which ends the request here
    engineMcpServers: () => { calls.push("servers"); return {}; },
  };
  const answer = await createRequestEmailDraftSend(() => host)({}, "t1", { draft });
  return { answer, calls, refreshMcpOAuth, bot };
};
const draft = { to: ["marie@example.com"], subject: "Hello", body: "Hi" };

describe("requestEmailDraftSend with a sender", () => {
  it("renews the person's due sign-ins before it reads the mail server", async () => {
    const { answer, calls, refreshMcpOAuth, bot } = await ask({ ...draft, from: "sales@acme.test" });
    expect(answer).toMatchObject({ status: 400, body: { code: "sender_unchecked" } });
    expect(refreshMcpOAuth).toHaveBeenCalledWith(bot, "ada");
    expect(calls).toEqual(["refreshed", "servers"]);
  });
});
