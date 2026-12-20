// Whether a person's message to a bot can be answered right now (the maintainer,
// 2026-10-27): when it certainly cannot (the engine is not connected for this
// person, the computer or the local server that serves its model is down),
// the composer does not send and says why in one line, with the one thing to
// do. Anything uncertain sends as before, so nobody is blocked by a guess.
// Pure: the harness (server/index.ts, GET /api/bots/<id>/send-state) passes what it
// knows; the clients ask again while blocked, so the composer comes back on
// its own once the cause is fixed.

// #3552: a usage limit or used-up credit is no block. The message goes out,
// the server holds it for the reset, and the conversation's one line says so
// (shared/limit-failover.ts); the model picker's dot keeps the detail.
export type SendBlockReason = "engine_not_connected" | "computer_offline" | "local_server_offline" | "owner_computer_offline"
  /** #2013: the engine refused this conversation's last turn before any
   * prompt went out (not ready, or its own configuration conflicts with
   * the bot's). Advisory: the line says it, the next message still sends. */
  | "engine_refused";

export type SendBlockAction =
  /** Connect this engine (Settings > Engines). */
  | { kind: "connect"; instanceId: string; engine: string }
  /** Nothing to change here: try again once the computer or server is back. */
  | { kind: "retry" }
  /** Send the conversation's last message again. */
  | { kind: "resend" }
  /** Sagax repairs the cause itself, then sends the last message again
   * (POST /api/bots/<id>/send-state/fix). */
  | { kind: "fix"; fix: SendBlockFix };

/** What a Fix action repairs. */
export type SendBlockFix =
  /** Turn the Codex account's own native MCP entries off (its config.toml). */
  | "codex_native_mcp";

export interface SendBlock {
  reason: SendBlockReason;
  /** The English line, for clients that do not word `reason` themselves. */
  message: string;
  action: SendBlockAction;
  /** The engine's display name, or the owner's for owner_computer_offline. */
  name?: string;
  /** True: the line informs, the composer still sends (engine_refused).
   * Absent: the message does not go out. */
  advisory?: true;
  /** engine_refused: what kind of refusal, and the engine's own words for a
   * Details disclosure. A refused sign-in is not one of these lines. */
  refusal?: { kind: "config_conflict" | "engine_not_ready"; cause: string };
}

/** How the computer-shared model behind a bot is doing, as the server last
 * heard from that computer. "unknown" for any other model. */
export type LocalReach = "ok" | "computer_offline" | "server_offline" | "unknown";

export interface SendStateInput {
  /** Auto picks an engine per turn: never blocked here. */
  auto: boolean;
  engine: { instanceId: string; name: string } | null;
  /** The engine refuses this person (no sign-in, no key, not given) and no
   * model of theirs takes its place. */
  accessRefused: boolean;
  /** The owner pays and the model is on the owner's computer, offline now. */
  ownerComputerOffline?: { ownerName: string } | null;
  local: LocalReach;
  /** #2013: the engine refused this conversation's last turn before any
   * prompt went out; `fix` when Sagax can repair it in one click. */
  refused?: { kind: "config_conflict" | "engine_not_ready" | "signed_out"; cause: string; fix?: SendBlockFix } | null;
}

export function offlineSendRefusal(subject: string): string {
  return `${subject} is offline. Try again once it is back.`;
}

export function sendBlockFor(input: SendStateInput): SendBlock | null {
  if (input.auto || !input.engine) return null;
  if (input.ownerComputerOffline) {
    const owner = input.ownerComputerOffline.ownerName.trim();
    return {
      reason: "owner_computer_offline", ...(owner ? { name: owner } : {}),
      message: offlineSendRefusal(`${owner ? `${owner}'s` : "The bot owner's"} computer, which serves this bot's model,`),
      action: { kind: "retry" },
    };
  }
  if (input.local === "computer_offline") {
    return {
      reason: "computer_offline",
      message: "The computer that serves this bot's local model is offline or asleep. Open Sagax on it, then try again.",
      action: { kind: "retry" },
    };
  }
  if (input.local === "server_offline") {
    return {
      reason: "local_server_offline",
      message: "The local model is not responding: its server on that computer is stopped. Start it, then try again.",
      action: { kind: "retry" },
    };
  }
  if (input.accessRefused) {
    const { instanceId, name } = input.engine;
    return {
      reason: "engine_not_connected", name,
      message: `${name} is not connected for you. Connect ${name} to talk to this bot.`,
      action: { kind: "connect", instanceId, engine: name },
    };
  }
  if (input.refused) {
    const { name } = input.engine;
    const { kind, cause, fix } = input.refused;
    // A refused sign-in is not a block on the message bar. A direct turn
    // moves to another account of the person, and the chat's one reconnect
    // line is the statement when none can answer (shared/limit-failover.ts).
    // There is no Connect action here while another account can still answer.
    if (kind === "signed_out") return null;
    const refusal = { kind, cause };
    return {
      reason: "engine_refused", name, advisory: true, refusal,
      message: kind === "config_conflict"
        ? `${name} has its own settings that conflict with this bot's tools. Nothing was sent.`
        : `${name} could not start this turn. Nothing was sent.`,
      action: fix ? { kind: "fix", fix } : { kind: "resend" },
    };
  }
  return null;
}


