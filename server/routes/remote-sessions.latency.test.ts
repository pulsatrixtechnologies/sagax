import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS } from "./table.ts";
import { createRemoteSessionRoutes } from "./remote-sessions.ts";

// The card's measure button posts to .../remote-sessions/:id/latency. The
// latency pattern lives outside ONE (its own tool policy row, #8224), so the
// handler must route it before it declines with PASS.
function call(method: string, path: string, measureLatency = vi.fn(async () => ({ id: "abcdef012345" }))) {
  const answers: Array<{ status: number; body: unknown }> = [];
  const handler = createRemoteSessionRoutes({
    sessions: { measureLatency } as never,
    principalId: () => "pr_test",
  });
  const json = ((_res: unknown, status: number, body: unknown) => { answers.push({ status, body }); }) as never;
  return { measureLatency, answers, done: handler({ req: {} as never, res: {} as never, url: new URL(`http://x${path}`), path, method, auth: {} as RequestAuth, json, readBody: (async () => ({})) as never }) };
}

describe("remote session latency route", () => {
  it("measures on POST .../latency instead of declining", async () => {
    const { measureLatency, answers, done } = call("POST", "/api/bots/bot-1/remote-sessions/abcdef012345/latency");
    expect(await done).not.toBe(PASS);
    expect(measureLatency).toHaveBeenCalledWith("pr_test", "bot-1", "abcdef012345");
    expect(answers).toEqual([{ status: 200, body: { session: { id: "abcdef012345" } } }]);
  });

  it("still declines a GET on .../latency", async () => {
    const { measureLatency, done } = call("GET", "/api/bots/bot-1/remote-sessions/abcdef012345/latency");
    expect(await done).toBe(PASS);
    expect(measureLatency).not.toHaveBeenCalled();
  });
});
