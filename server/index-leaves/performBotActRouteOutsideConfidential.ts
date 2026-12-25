// @ts-nocheck
/** performBotActRouteOutsideConfidential (#1388). Pure move from server/index.ts. */
import { pageShareActText } from "../pages/published-pages-answers.ts";
export type Host = Record<string, any>;

export function createPerformBotActRouteOutsideConfidential(getHost: () => Host): any {
async function performBotActRouteOutsideConfidential(actor: PerformActor, target: RouteTarget, confirmed?: ActConfirmation, maxChars = 8000, writes?: string): Promise<{ status: number; text: string }> {
  const host = getHost();
  // [D-20261210-032] After the confidential scrub, so its JSON stays parseable.
  // Open, or any act that does not set sharing: `text` unchanged.
  const told = (text: string) => pageShareActText(text, {
    method: target.method, path: target.path, body: target.body,
    linkSharing: host.publishedPages?.policy?.().linkSharing !== false,
  });

  const ids = host.confidentialThreadIds();
  const mark: InternalRequestMark = { onBehalf: true, ...(confirmed ? { confirmed } : {}), ...(writes ? { writes } : {}) };
  if (!ids.size) {
    const answer = await host.performBotActRoute(actor, target, maxChars, mark);
    return { status: answer.status, text: told(answer.text) };
  }
  if (host.namesConfidentialThread(JSON.stringify([target.path, target.query ?? {}, target.body ?? null]), ids)) {
    return { status: 404, text: JSON.stringify({ error: "no such conversation" }) };
  }
  // read whole: a cut answer could not be cleaned
  const answer = await host.performBotActRoute(actor, target, 4_000_000, mark);
  if (!host.namesConfidentialThread(answer.text, ids)) return { status: answer.status, text: told(answer.text.slice(0, maxChars)) };
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.text);
  } catch {
    return { status: 403, text: JSON.stringify({ error: "That answer names a confidential thread." }) };
  }
  const text = JSON.stringify(host.scrubConfidentialThreads(parsed, ids));
  if (host.namesConfidentialThread(text, ids)) return { status: 403, text: JSON.stringify({ error: "That answer names a confidential thread." }) };
  return { status: answer.status, text: told(text.slice(0, maxChars)) };

}
  return performBotActRouteOutsideConfidential;
}
