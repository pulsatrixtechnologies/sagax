// @ts-nocheck
/** startProactiveWake (#1388). Pure move from server/index.ts. */
import { proactiveWakePrompt, wakeAlwaysReports, wakeLevel } from "../proactive/proactive-wake.ts";
export type Host = Record<string, any>;

export function createStartProactiveWake(getHost: () => Host): any {
function startProactiveWake(batch: ProactiveWakeBatch, accepted = false, runAs?: string) {
  const host = getHost();
  // A person's yes that cannot start says so (answerProactiveProposal).
  // #4528: a wake that cannot start yet throws, so its events go back to
  // the inbox and are tried again (ProactiveWaker.flush), never left running.
  if (!host.routines) throw new Error("Routines are not ready yet");
  const bot = host.store.bot(batch.botId);
  if (!bot) return false;
  // Person isolation: explicit runAs when known (e.g. failed run's person),
  // else the bot owner. Never an arbitrary member's credentials.
  const person = runAs || host.effectiveBotOwner(bot) || undefined;
  const sources = [...new Set(batch.events.map((event) => event.source))];
  const alwaysReport = wakeAlwaysReports(batch.events);
  // #4250 (S2): the events' writers' level rides the wake to what it tells the person
  const level = wakeLevel(batch.events);
  // #3423: the chosen watches it reports, so the row's "never" stops them
  // #3431: with the reads the yes covers in this wake (decision 3)
  const watches = batch.events.flatMap((event) => event.source === "watch" && event.watch?.domain
    ? [{ id: event.watch.id, domain: event.watch.domain, ...(event.watch.reads?.length ? { reads: [...event.watch.reads] } : {}) }] : []);
  return host.routines.enqueueProactive({
    botId: batch.botId,
    name: `Proactive: ${sources.map((source) => host.PROACTIVE_RUN_NAMES[source]).join(", ")}`,
    prompt: proactiveWakePrompt(batch, { accepted, screen: host.screenContext?.blockFor(batch.botId) || undefined }),
    proactive: {
      mode: batch.mode,
      hops: batch.hops,
      sources,
      ...(batch.confined ? { confined: true as const } : {}),
      ...(accepted ? { accepted: true as const } : {}),
      ...(alwaysReport ? { alwaysReport: true as const } : {}),
      ...(watches.length ? { watches } : {}),
      ...(level ? { level } : {})
    },
    ...(person ? { runAs: person } : {})
  });

}
  return startProactiveWake;
}
