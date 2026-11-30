import type { CoordinatorOptions, Coordinator } from "./runtime/coordinator-types.ts";
export type {
  HandoffStatus,
  HandoffView,
  HandedOutOutcome,
  RoomAddress,
  ComposedTurn,
  LiveHandoffEdge,
  CoordinatorHost,
  Coordinator,
  CoordinatorOptions,
  BeginTurnRequest,
  HostTurnResult,
  HandoffOpener,
  HandoffOptions,
} from "./runtime/coordinator-types.ts";
export type { LegacyThreadResolver } from "./runtime/import-legacy.ts";
// What a finished turn hands back to the conversation that sent the work: the
// host builds it here rather than clipping the reply itself, so the question
// the turn ended on survives a reply longer than the hand-back clip.
export { handoffReply } from "./runtime-coordinator.ts";
// The seam between the server and the coordinator that runs teammate work:
// the job runtime (server/runtime/, docs/runtime-contract.md), reached
// through RuntimeCoordinator. index.ts talks to this interface only; the
// room-handoff tree it replaced is gone, and its node shape survives here
// as the read model (HandoffView) the server's call sites were written
// against. The view goes once those sites read Assignment rows directly.
import { RuntimeCoordinator } from "./runtime-coordinator.ts";

export function createCoordinator(options: CoordinatorOptions): Coordinator {
  return new RuntimeCoordinator(options);
}
