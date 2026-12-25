// #10228: a card counts down to the deadline that really applies. An engine
// that arms its own wait (the Claude broker's 15 minutes) says so on the
// event; without it the inbox policy's days stay the expiry.
import { expect, it, vi } from "vitest";
import { presentRequestOpened } from "./request-opened-present.ts";

vi.mock("../decision-log.ts", () => ({ appendDecision: vi.fn() }));

const DAY_MS = 86_400_000;

function harness() {
  const asker = { id: "bot", name: "Ada" };
  const cards: any[] = [];
  const pushMessage = vi.fn((message: any) => {
    const card = { ...message, id: `card-${cards.length + 1}` };
    cards.push(card);
    return card;
  });
  const known: Record<string, unknown> = {
    store: new Proxy({ messagesFor: () => [] }, { get: (target: any, key) => target[key] ?? (() => undefined) }),
    languageOfPerson: () => "en",
    askMessageByRequest: new Map(),
    directTurnGenerationByThread: new Map(),
    groupSpeakers: new Map(),
    activeInternalGenerationByThread: new Map(),
    pendingExpireDaysForThread: () => 7,
    pendingApprovalExpiresAt: (now: number, days: number) => now + days * DAY_MS,
  };
  const host = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => undefined) });
  const open = (event: Record<string, unknown>) => {
    try {
      presentRequestOpened({ threadId: "run-1", requestId: "ask-1", tool: "Bash", summary: "Run ls in the workspace?", input: { command: "ls" }, ...event },
        { bot: asker, pushMessage }, host, { asker, permission: true, cardAnswerer: "person" });
    } catch { /* the steps after the card need a whole server */ }
    return cards[0]?.card;
  };
  return { open };
}

it("counts a permission card down to the wait the engine armed", () => {
  const before = Date.now();
  const card = harness().open({ approvalTimeoutMs: 15 * 60_000 });
  expect(card?.expiresAt).toBeGreaterThanOrEqual(before + 15 * 60_000);
  expect(card?.expiresAt).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
});

it("keeps the inbox policy's days when the event arms no wait", () => {
  const before = Date.now();
  const card = harness().open({});
  expect(card?.expiresAt).toBeGreaterThanOrEqual(before + 7 * DAY_MS);
});