import { expect, it, vi } from "vitest";
import { isLocalModelId } from "../drivers/local-inject.ts";
import { createNoteTurnDispatch } from "./start-turn-prompt.ts";

it.each([
  ["piAgent", "llamaserver/demo", true],
  ["piAgent", "remote/demo", false],
  ["grokAgent", "llamaserver/demo", false],
  ["grokAgent", "llamaserver::demo", true],
] as const)("retains the answer check for %s on %s after limit settlement", (driverKind, model, expected) => {
  const request: { localModel?: boolean } = {};
  const noteDispatch = vi.fn();
  const note = createNoteTurnDispatch({
    autoPayerKey: () => "payer", limitScopeFor: () => undefined, ownerPaysForMember: () => false,
    directRequestOwners: new Map([["thread", request]]), limitFailover: { noteDispatch }, isLocalModelId,
  } as unknown as Parameters<typeof createNoteTurnDispatch>[0]);
  note({
    threadId: "thread", model, bot: { id: "bot", modelSelection: { model } },
    instance: { instanceId: "engine", driverKind }, opts: {},
  } as Parameters<typeof note>[0], false);
  expect(request.localModel).toBe(expected);
  expect(noteDispatch.mock.calls[0]![1].local === true).toBe(isLocalModelId(model));
});
