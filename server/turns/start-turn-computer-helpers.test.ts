import { expect, it, vi } from "vitest";
import { startAutoVmClaim, type AutoVmClaimTable } from "../computer/auto-vm-claims.ts";
import { containerComputerMcp } from "../computer/container-computer.ts";
import { createComputerHelpersStartTurn } from "./start-turn-computer-helpers.ts";
import type { TurnState } from "./start-turn-state.ts";

it.each([false, true])("waits for a routine's first screen call before starting a stopped VM (explicit=%s)", async strict => {
  const autoVmClaims: AutoVmClaimTable = new Map();
  const target = { key: "shared", containerName: "desktop" };
  const owner = { threadId: "thread", generation: "turn", botId: "bot" };
  const readyLocalVmForTurn = vi.fn(async () => ({ runtime: "docker", ready: true }));
  const bindTurnComputer = vi.fn();
  const setup = createComputerHelpersStartTurn({
    autoVmClaims, readyLocalVmForTurn, bindTurnComputer, containerComputerMcp,
    computerPlaceRefusal: () => null, controlIntegration: () => ({}),
    localVmMode: () => "shared", localVmTargetForThread: () => target,
    localVmSeen: new Set(), localVmLifecycleBusy: new Set(),
    localVmActiveThreads: new Map(), localVmThreadTargets: new Map(),
    localVmLeaseFor: () => ({ claim: () => true, current: () => owner }),
    localVmIdleFor: () => ({ touch: vi.fn() }), threadBusy: () => false,
    containerComputerStatus: async () => ({ runtime: "docker", container: "stopped", ready: false, started_at: "old" }),
    autoLocalVmAttachable: () => true,
  } as never);
  const integrations: { localComputer?: { args: string[] } } = {};
  const state = {
    wants: strict ? "vm" : undefined, plan: {}, opts: { automationSource: "routine" },
    bot: { id: owner.botId }, threadId: owner.threadId, resourceOwner: owner,
    dispatchClaimId: owner.generation, mountsComputerMcp: true, integrations,
  } as unknown as TurnState;
  await setup(state);
  expect(await state.attachLocalVm(strict)).toBe(true);
  expect(readyLocalVmForTurn).not.toHaveBeenCalled();
  expect(bindTurnComputer).not.toHaveBeenCalled();
  expect(integrations.localComputer?.args).toContain("--defer");
  startAutoVmClaim(autoVmClaims, owner.threadId, owner.generation);
  startAutoVmClaim(autoVmClaims, owner.threadId, owner.generation);
  const slot = autoVmClaims.get(owner.threadId);
  await slot?.begin;
  expect(slot?.claimed).toBe(true);
  expect(readyLocalVmForTurn).toHaveBeenCalledExactlyOnceWith(owner.botId, target);
});
