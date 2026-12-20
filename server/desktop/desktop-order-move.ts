// One move when a computer the saved order picked never took the call
// (D-20261207-056). A computer the person named is not this path
// (M-20261129-036). A call a poll already took keeps today's outcome.
import type { AutoComputerState } from "../computer/auto-computer.ts";
import type { TurnComputer } from "../computer/device-choice.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge.ts";
import { nextOrderPlace, type ComputerOrderKind } from "../../shared/computer-order.ts";
import { workspaceLineName } from "../../shared/workspace-line.ts";

export interface DesktopMoveDeps {
  desktopBridgesRequest(
    person: string,
    operation: DesktopBridgeOperation,
    active: () => boolean,
    onProgress: (() => void) | undefined,
    context: { botId: string; threadId: string; desktopId?: string },
  ): Promise<unknown>;
  bridgeAuditRecord(row: Record<string, unknown>): void;
  turnWorkplace(threadId: string): {
    generation: string;
    auto?: AutoComputerState;
    decision: { principal?: string };
  } | undefined;
  turnComputers?(threadId: string): TurnComputer[];
  setTurnWorkplaceDevice?(threadId: string, key: string): void;
  setTurnWorkplaceAuto(threadId: string, auto: AutoComputerState): void;
  appendMessage(threadId: string, message: unknown): { id: string };
  appendAdminAction(row: Record<string, unknown>): void;
  auditBotTarget(botId: string): { kind: string; id: string; name?: string };
}

export interface DesktopMoveInput {
  person: string;
  operation: DesktopBridgeOperation;
  active: () => boolean;
  onProgress?: () => void;
  capability: { botId: string; threadId: string; generation: string };
  detail: string;
  /** A desktop this call named. Set: that computer only, and no move to the next. */
  desktopId?: string;
}

const MOVED_CODES = new Set(["not_taken", "not_connected"]);

function record(deps: DesktopMoveDeps, input: DesktopMoveInput, answer: unknown, error?: string): void {
  deps.bridgeAuditRecord({
    person: input.person,
    botId: input.capability.botId,
    threadId: input.capability.threadId,
    target: "user-desktop",
    // #8611: a call that named its computer stays on that computer's rows
    ...(input.desktopId ? { computer: input.desktopId } : {}),
    kind: "tool",
    detail: input.detail,
    ok: error ? false : (answer as { isError?: boolean } | null)?.isError !== true,
    ...(error ? { error } : {}),
  });
}

/** Move once, or return null when this failure stays where it is. */
function moveOnce(deps: DesktopMoveDeps, input: DesktopMoveInput, error: unknown): "this_computer" | "cloud" | null {
  const code = (error as { code?: string } | null)?.code;
  if (!code || !MOVED_CODES.has(code)) return null;
  const threadId = input.capability.threadId;
  const workplace = deps.turnWorkplace(threadId);
  const auto = workplace?.auto;
  if (!workplace || !auto?.fromOrder || auto.orderMoved || !auto.order?.length) return null;
  if (workplace.generation !== input.capability.generation) return null;
  const failedKey = auto.device;
  if (!failedKey) return null;
  const computers = deps.turnComputers?.(threadId) ?? auto.computers ?? [];
  const devices = computers.flatMap((computer) =>
    computer.access === "always" || computer.access === "ask" || computer.access === "never"
      ? [{ key: computer.key, online: computer.online, access: computer.access }]
      : []);
  const kind: ComputerOrderKind = auto.orderKind ?? (auto.routine ? "routine" : "asked");
  const next = nextOrderPlace({
    personOrder: auto.order,
    devices,
    kind,
    sandboxConfigured: auto.sandboxConfigured,
    failedKey,
    alreadyMoved: false,
  });
  if (!next) return null;
  if (next.place === "this_computer" && !next.key) return null;
  const place = next.place === "cloud" ? "cloud" : "this_computer";
  const moved: AutoComputerState = {
    ...auto,
    orderMoved: true,
    ...(place === "cloud" ? { selected: "cloud" } : { device: next.key! }),
  };
  deps.setTurnWorkplaceAuto(threadId, moved);
  if (place === "this_computer" && next.key) deps.setTurnWorkplaceDevice?.(threadId, next.key);
  deps.appendMessage(threadId, {
    role: "bot",
    kind: "activity",
    tool: {
      name: workspaceLineName({ target: place, fallback: { wanted: "this_computer", reason: "offline" } }),
      ok: true,
    },
  });
  const person = workplace.decision.principal;
  const machine = next.key ? computers.find((entry) => entry.key === next.key)?.name ?? next.key : undefined;
  deps.appendAdminAction({
    category: "computer",
    action: "computer.switch",
    target: deps.auditBotTarget(input.capability.botId),
    changed: ["computer"],
    before: { computer: "this_computer" },
    after: {
      computer: place,
      ...(machine ? { machine } : {}),
      threadId,
      by: "bot",
      reason: "offline",
      ...(auto.routine ? { routine: true } : {}),
    },
    actor: person ? { kind: "person", principalId: person, via: "sagax" } : { kind: "worker" },
  });
  return place;
}

/** The desktop call, then at most one move to the next ordered place. */
export async function callDesktopOrMove(deps: DesktopMoveDeps, input: DesktopMoveInput): Promise<unknown> {
  const ask = () => deps.desktopBridgesRequest(
    input.person,
    input.operation,
    input.active,
    input.onProgress,
    { botId: input.capability.botId, threadId: input.capability.threadId, ...(input.desktopId ? { desktopId: input.desktopId } : {}) },
  );
  try {
    const answer = await ask();
    record(deps, input, answer);
    return answer;
  } catch (error) {
    record(deps, input, undefined, (error as Error).message);
    // A computer this call named stays that computer, even when the saved order would move (M-20261129-036).
    if (input.desktopId || moveOnce(deps, input, error) !== "this_computer") throw error;
    try {
      const answer = await ask();
      record(deps, input, answer);
      return answer;
    } catch (again) {
      record(deps, input, undefined, (again as Error).message);
      throw again;
    }
  }
}
