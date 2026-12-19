// The person's answer to a returned offline proposal (#6581 lot 4, #8605).
//
//   POST /api/bots/:id/offline-proposals/:proposalId/accept
//   POST /api/bots/:id/offline-proposals/:proposalId/decline
//
// Accept adds the offline conversation as its own marked segment and writes
// its notes through the memory write paths; decline drops the proposal
// (server/index-leaves/answerOfflineReturn.ts). Authenticated: the route
// table runs it after the auth gate; the handler checks the caller may
// answer in the bot's conversation.

import { PASS, type RouteHandler } from "./table.ts";

export interface OfflineProposalRouteDeps {
  /** Answer one proposal of this bot: accepted (marked segment + notes) or
   * declined (dropped); the status and body to send. */
  accept(botId: string, proposalId: string): { status: number; body: Record<string, unknown> };
  decline(botId: string, proposalId: string): { status: number; body: Record<string, unknown> };
}

export function createOfflineProposalRoutes(deps: OfflineProposalRouteDeps): RouteHandler {
  return async ({ req, res, path, method, json, readBody }) => {
    const match = /^\/api\/bots\/([\w-]+)\/offline-proposals\/([\w-]+)\/(accept|decline)$/.exec(path);
    if (!match) return PASS;
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    await readBody(req);
    const result = match[3] === "accept" ? deps.accept(match[1]!, match[2]!) : deps.decline(match[1]!, match[2]!);
    return json(res, result.status, result.body);
  };
}