// #8129: a room member on Auto with words to read asks the decision model
// before the prepare phase, which stays without a wait of its own.
import { expect, it, vi } from "vitest";
import { createRunGroupMemberTurn } from "./group-member-turn.ts";
import { roomAutoText } from "./group-member-turn-prepare.ts";
import type { GroupMemberTurnHost } from "./group-member-turn-types.ts";

function world(reading: () => Promise<string | undefined> | undefined) {
  const order: string[] = [];
  const bot = { id: "bot", title: "Analyst", modelSelection: { instanceId: "writer", model: "nimbus-large", auto: true } };
  const readTaskClass = vi.fn((_input: Record<string, unknown>) => { order.push("read"); return reading(); });
  const values: Record<string, unknown> = {
    // the prepare phase ends at its first check, after the reading came back
    workspaceMaintenance: { get active() { order.push("prepare"); return true; } },
    store: { bot: () => bot },
    autoPickForTurn: Object.assign(() => null, { readTaskClass }),
  };
  const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as GroupMemberTurnHost;
  const run = createRunGroupMemberTurn(host);
  const turn = (orchestration?: unknown, operation?: unknown) =>
    run("group", "thread", "bot", 0, new Set(), undefined, () => {}, undefined, undefined, undefined, { claimed: false }, orchestration, operation);
  return { turn, readTaskClass, order, bot };
}

it("reads the goal and the work handed to the member, nothing for an ordinary round", () => {
  expect(roomAutoText({ operation: { goalRun: { goal: "Ship the report" } }, orchestration: { turnInstructions: "Draft section two" } })).toBe("Ship the report\nDraft section two");
  expect(roomAutoText({ operation: {}, orchestration: undefined })).toBe("");
});

it("asks for handed-out work before the prepare phase, with the round's Stop signal", async () => {
  let release: (value: string) => void = () => {};
  const { turn, readTaskClass, order, bot } = world(() => new Promise<string>((resolve) => { release = resolve; }));
  const signal = new AbortController().signal;
  const done = turn({ turnInstructions: "Draft section two" }, { cancellation: { signal } });
  await Promise.resolve();
  expect(order).toEqual(["read"]);
  release("coding");
  expect(await done).toBe(false);
  expect(order).toEqual(["read", "prepare"]);
  expect(readTaskClass.mock.calls[0]![0]).toEqual({ bot, role: "worker", text: "Draft section two", signal });
});

it("asks as the person's own turn for a goal with no hand-off", async () => {
  const { turn, readTaskClass } = world(async () => "reasoning");
  await turn(undefined, { goalRun: { goal: "Ship the report" } });
  expect(readTaskClass.mock.calls[0]![0]).toMatchObject({ role: "orchestration", text: "Ship the report" });
});

it("asks nothing for an ordinary round: it has no words to read", async () => {
  const { turn, readTaskClass, order } = world(async () => "quick");
  await turn();
  expect(readTaskClass).not.toHaveBeenCalled();
  expect(order).toEqual(["prepare"]);
});
