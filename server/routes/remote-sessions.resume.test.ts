import { expect, it, vi } from "vitest";
import { createRemoteSessionRoutes } from "./remote-sessions.ts";

const id = "abcdef012345";
const session = { id, code: "ABCDEF", state: "connected" };

async function check(before: boolean, after: boolean, absent: boolean) {
  const list = vi.fn().mockReturnValueOnce(before ? [session] : []).mockReturnValue(after ? [session] : []);
  const resumeStatus = vi.fn(async () => ({ state: "connected" }));
  const handler = createRemoteSessionRoutes({
    sessions: { list, missingForResume: () => absent } as never,
    principalId: () => "viewer",
    resumeStatus,
  });
  const json = vi.fn();
  await handler({
    req: { headers: { "x-remote-resume": "1" } },
    path: `/api/bots/bot/remote-sessions/${id}`,
    method: "GET", json,
  } as never);
  return { resumeStatus, body: json.mock.calls[0]?.[2] };
}

it("checks the owned session and catches a close while the gateway was answering", async () => {
  const active = await check(true, true, false);
  expect(active.resumeStatus).toHaveBeenCalledWith("viewer", "bot", id, session.code);
  expect(active.body).toEqual({ session });
  expect((await check(true, false, false)).body).toEqual({ session: null, closed: true });
});

it("never attempts a replacement for an ended or hidden row", async () => {
  const stopped = await check(false, false, false);
  expect(stopped.resumeStatus).not.toHaveBeenCalled();
  expect(stopped.body).toEqual({ session: null, closed: true });
});

it("rechecks expiry and passes only server-held scope and rights to the normal opening", async () => {
  const renewal = { hostId: undefined, scope: "view-only", rights: "standard" } as const;
  const renew = vi.fn(async () => ({ session: "abcdef123456", botId: "bot", code: "ABCDEF" }));
  const handler = createRemoteSessionRoutes({
    sessions: { list: () => [session] } as never,
    principalId: () => "viewer",
    resumeStatus: async () => ({ state: "expired", renewal }),
    renew,
  });
  const json = vi.fn();
  await handler({
    req: { headers: {} }, res: {}, path: `/api/bots/bot/remote-sessions/${id}/resume`,
    method: "POST", json,
  } as never);
  expect(renew).toHaveBeenCalledWith("viewer", "bot", renewal);
  expect(json.mock.calls[0]?.[2]).toMatchObject({ code: "ABCDEF" });
});
