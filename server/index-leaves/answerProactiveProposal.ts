// @ts-nocheck
/** answerProactiveProposal (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createAnswerProactiveProposal(getHost: () => Host): any {
function answerProactiveProposal(botId: string, proposalId: string, accept: boolean, watchesOn?: readonly string[]): { status: number; body: Record<string, unknown> } {
  const host = getHost();

  const bot = host.store.bot(botId);
  const open = bot ? host.proactiveProposals.get(proposalId) : null;
  if (!bot || !open || open.botId !== bot.id) return { status: 404, body: { error: "no such proposal", code: "proposal_gone" } };
  // the caller must be able to write in that conversation
  if (!host.connectorThread(bot.id, open.threadId)) return { status: 404, body: { error: "no such proposal", code: "proposal_gone" } };
  // #3431: a choice card starts no wake: its yes writes the person's choice
  // of that domain with this bot; "Pas maintenant" is kept in the ledger
  if (open.choice) {
    const answered = host.proactiveProposals.answer(proposalId, accept ? "accepted" : "declined");
    if (!answered) return { status: 409, body: { error: "this proposal was already answered" } };
    host.proactiveAsk.answer({ id: answered.id, botId: bot.id, choice: answered.choice }, accept, watchesOn);
    const card = host.store.messagesFor(answered.threadId).find((row) => row.id === answered.messageId)?.card;
    if (card) {
      const picked = (accept ? card.options[0] : card.options[1]) ?? (accept ? "accept" : "decline");
      host.store.patchMessage(answered.threadId, answered.messageId, { card: { ...card, answered: picked, answeredText: picked } });
    }
    return { status: 200, body: { ok: true, accepted: accept } };
  }
  // 2026-11-01: the wake starts before the yes is kept; a wake that cannot
  // start leaves the proposal open (it used to be answered and do nothing).
  let proposal: ReturnType<typeof host.proactiveProposals.answer>;
  try {
    proposal = host.proactiveProposals.answer(proposalId, accept ? "accepted" : "declined", accept ? () => host.startProactiveWake({
      botId: bot.id, mode: host.proactiveModeFor(bot), events: open.events, more: open.more, hops: open.hops,
      confined: open.confined, reasons: []
    }, true) : undefined);
  } catch (error) {
    return { status: 503, body: { error: `The work could not start: ${error instanceof Error ? error.message : String(error)}. The proposal stays open; answer it again.` } };
  }
  if (!proposal) return { status: 409, body: { error: "this proposal was already answered" } };
  const message = host.store.messagesFor(proposal.threadId).find((row) => row.id === proposal.messageId);
  if (message?.card) {
    const picked = (accept ? message.card.options[0] : message.card.options[1]) ?? (accept ? "accept" : "decline");
    host.store.patchMessage(proposal.threadId, message.id, { card: { ...message.card, answered: picked, answeredText: picked } });
  }
  return { status: 200, body: { ok: true, accepted: accept } };

}
  return answerProactiveProposal;
}

/** #3471: the person skipped a proposal card: closed as skipped, no wake. */
export function createSkipProactiveProposal(getHost: () => Host): any {
  return function skipProactiveProposal(botId: string, proposalId: string): { status: number; body: Record<string, unknown> } {
    const host = getHost();
    const bot = host.store.bot(botId);
    const open = bot ? host.proactiveProposals.get(proposalId) : null;
    if (!bot || !open || open.botId !== bot.id) return { status: 404, body: { error: "no such proposal", code: "proposal_gone" } };
    if (!host.connectorThread(bot.id, open.threadId)) return { status: 404, body: { error: "no such proposal", code: "proposal_gone" } };
    const skipped = host.proactiveProposals.answer(proposalId, "skipped");
    if (!skipped) return { status: 409, body: { error: "this proposal was already answered" } };
    const card = host.store.messagesFor(skipped.threadId).find((row) => row.id === skipped.messageId)?.card;
    if (card) {
      const { answeredText: _text, ...rest } = card;
      host.store.patchMessage(skipped.threadId, skipped.messageId, { card: { ...rest, answered: "skipped", skipped: true, options: [] } });
    }
    return { status: 200, body: { ok: true, outcome: "skipped" } };
  };
}
