// #6241: the /api/internal/computer-control route moved out of
// internal-environments-handlers.ts so that file stays the size its line pin
// allows (scripts/testing/file-size-ratchet.test.ts) while the Windows path
// move (#6241) adds lines to the sandbox handler. Same behavior, same route:
// a held takeover, its gate, and its expiry.

import type { InternalRouteContext } from "./internal-route.ts";
import { PASS } from "./table.ts";
import { deliverableNotification } from "../notify.ts";
import { surfaceLabel } from "../surface.ts";
import { teamComputerOwner } from "../computer/team-computers.ts";
import type { InternalEnvironmentsDeps } from "./internal-environments-handlers.ts";

type EnvironmentAnswer = typeof PASS | Promise<void>;

export function routeComputerControl(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): EnvironmentAnswer {
  const { path } = ctx;
  if (!(path === "/api/internal/computer-control")) return PASS;
  return handleComputerControl(deps, ctx);
}

async function handleComputerControl(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): Promise<void> {
  const { res, method, json, capability, readBody, url } = ctx;
  const botId = url?.searchParams.get("botId") ?? "";
  const bot = deps.bot(botId);
  if (!bot) return json(res, 404, { error: "no such bot" });
  if (method === "GET") {
    deps.gateChecked(capability);
    const abort = new AbortController();
    res.once("close", () => {
      if (!res.writableEnded) abort.abort();
    });
    return json(res, 200, await deps.computerCallGate(capability, abort.signal));
  }
  if (method === "POST") {
    const body = await readBody();
    const controlKey = capability.teamComputerId ? teamComputerOwner(capability.teamComputerId) : botId;
    const { snapshot, requestId } = deps.requestHelpLease(controlKey, body.reason);
    const roomTurn = deps.activeGroupTurnForBot(bot.id);
    const target = deps.blockedTarget(
      { ...bot, threadId: capability.threadId },
      roomTurn ? { ...roomTurn.group, threadId: roomTurn.threadId } : null,
    );
    const helpPlace = deps.taskSurfacePin(bot.id, capability.threadId)
      ?? deps.computerSelectionMove(capability.threadId)
      ?? bot.computer;
    const helpWhere = helpPlace && helpPlace !== "off" ? ` on ${surfaceLabel(helpPlace as never)}` : "";
    deps.notify(
      deliverableNotification(
        "takeover",
        bot as never,
        target.threadId,
        `${snapshot.helpReason ?? "asked you to take over"}${helpWhere}`,
        { group: target.group as never },
      ),
    );
    return json(res, 200, { held: snapshot.held, helpOpen: snapshot.helpReason !== null, requestId });
  }
  if (method === "DELETE") {
    const body = await readBody();
    const snapshot = deps.expireHelp(
      capability.teamComputerId ? teamComputerOwner(capability.teamComputerId) : botId,
      body.requestId,
    );
    return json(res, 200, { held: snapshot.held, helpOpen: snapshot.helpReason !== null });
  }
  return json(res, 405, { error: "method not allowed" });
}

