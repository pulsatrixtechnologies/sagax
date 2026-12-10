/** The row a wake's feedback names (POST /api/bots/:id/background-brief/wake/feedback
 * with a thread id and a message id in the body), or undefined when this
 * caller may not rate it on this bot.
 *
 * The thread is the bot's own, read by its person (connectorThread). A card
 * about this bot may also sit in a conversation of another bot of the same
 * person: a teammate's question is written into the conversation the work
 * started in (postInputRequest), a legacy routine run reports into the
 * conversation that made it (routineSourceOwner), and Today and the chat rate
 * such a card on the bot the card names. That row is taken only when the
 * caller may answer in the conversation that holds it and the row itself names
 * this bot. The holder comes from botByThread, a bot's own thread, so this
 * second way never opens a room. */
export type Host = Record<string, any>;

type Row = { id: string; inputRequest?: { botId?: string }; attention?: { botId?: string } };

export function createWakeFeedbackRow<M extends Row>(getHost: () => Host) {
  return function wakeFeedbackRow(bot: { id: string }, named: string, messageId: string): M | undefined {
    const host = getHost();
    let own = false;
    try {
      own = Boolean(host.connectorThread(bot.id, host.routeThreadId(bot, named)));
    } catch {
      return undefined;
    }
    if (!own) {
      const holder = host.store.botByThread(named);
      if (!holder || holder.id === bot.id || !host.connectorThread(holder.id, named)) return undefined;
    }
    // read only once the conversation is known to be the caller's
    const row = (host.store.messagesFor(named) as M[]).find((candidate) => candidate.id === messageId);
    if (!row) return undefined;
    return own || row.inputRequest?.botId === bot.id || row.attention?.botId === bot.id ? row : undefined;
  };
}
