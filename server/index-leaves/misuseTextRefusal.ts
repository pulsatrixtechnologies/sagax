// @ts-nocheck
/** misuseTextRefusal (#1388). Pure move from server/index.ts. */
import { setMisuseTurnTriage } from "../safety/misuse-guardrails.ts";
export type Host = Record<string, any>;

export function createMisuseTextRefusal(getHost: () => Host): any {
  // #10416: a turn's prompt says what this server decided about security.triage
  // for the person it acts for, read the way every tool call of the turn is.
  setMisuseTurnTriage((threadId) => getHost().safetyPrincipal(threadId).triage === true);
function misuseTextRefusal(   text: string,   principalId: string | undefined | null,   surface: "message" | "shell" | "file" | "terminal" | "mcp" | "flow" | "desktop",   extra?: { botId?: string; threadId?: string; tool?: string; origin?: string }, ) {
  const host = getHost();
  const { misuseRefusal } = host;

  const actor = host.misuseActor(principalId, extra?.origin);
  return misuseRefusal(text, { ...actor, surface, botId: extra?.botId, threadId: extra?.threadId, tool: extra?.tool })?.message ?? null;

}
  return misuseTextRefusal;
}
