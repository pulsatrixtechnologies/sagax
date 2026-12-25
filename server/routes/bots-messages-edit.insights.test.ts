// The product event of an edit (server/insights/interaction-events.ts),
// through the edit route and the real event store: the same words are a
// regenerate, changed words are an edit, and neither text is stored.
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { appends } = vi.hoisted(() => ({ appends: [] as Promise<boolean>[] }));
vi.mock("../insights/events-store.ts", async (importActual) => {
  const actual = await importActual<typeof import("../insights/events-store.ts")>();
  return {
    ...actual,
    appendInsightEvent: (dir: string, row: unknown) => {
      const append = actual.appendInsightEvent(dir, row);
      appends.push(append);
      return append;
    },
  };
});

import { bindProductInsightsEnabled } from "../insights/events-store.ts";
import { bindInteractionEventsDataDir } from "../insights/interaction-events.ts";
import { clearInsightsTokens } from "../insights/session-tokens.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { createBotsMessagesEditRoutes } from "./bots-messages-edit.ts";
import type { RouteContext } from "./table.ts";

const BOT = { id: "b1", threadId: "t1" };
const SOURCE = { id: "m1", role: "user", kind: "text", text: "Send the summary" };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "insights-edit-"));
  bindInteractionEventsDataDir(dir);
  bindProductInsightsEnabled(() => true);
});
afterEach(() => {
  appends.length = 0;
  clearInsightsTokens();
  bindProductInsightsEnabled(() => false);
  removeTempDir(dir);
});

async function edit(text: string): Promise<number> {
  const deps = {
    devPodsThreads: { note: () => {} },
    noteStreamSend: () => {},
    ownPageContext: () => undefined,
    phoneSecretSubmissions: { hasThread: () => false },
    policyModelRefusal: () => null,
    registry: { get: () => ({ id: "engine" }) },
    requirePinnedClientThread: () => {},
    requestedTaskBot: () => BOT,
    startTurn: async () => ({ id: "m2" }),
    store: { messagesFor: () => [SOURCE] },
    threadBusy: () => false,
    turnSelection: () => ({ instanceId: "engine" }),
    usageTriggerFor: () => "person",
  };
  let status = 0;
  await createBotsMessagesEditRoutes(deps)({
    req: { headers: {} }, res: {}, path: `/api/bots/${BOT.id}/messages/${SOURCE.id}/edit`, method: "POST",
    auth: { kind: "session", session: { id: "s1" } },
    json: (_res: unknown, code: number) => { status = code; },
    readBody: async () => ({ text }),
  } as unknown as RouteContext);
  await Promise.all(appends);
  return status;
}

const rows = (): Array<Record<string, unknown>> => {
  const events = join(dir, "insights");
  if (!existsSync(events)) return [];
  return readdirSync(events).flatMap((name) => readFileSync(join(events, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>));
};

describe("the edit route's product event", () => {
  it("counts the same words as a regenerate and changed words as an edit", async () => {
    expect(await edit(SOURCE.text)).toBe(202);
    expect(await edit("Send the full summary")).toBe(202);
    const written = rows();
    expect(written.map((row) => row.n)).toEqual(["turn.regenerated", "message.edited"]);
    expect(written.every((row) => row.d === undefined)).toBe(true);
    expect(JSON.stringify(written)).not.toContain(SOURCE.text);
  });
});
