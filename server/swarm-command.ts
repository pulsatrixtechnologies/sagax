// `/swarm <request>` shares one request among several bots and brings the
// results back as one report. `/burst` is its older spelling: it does the same
// and is never listed. Like /setup it is a turn-text rewrite on the server, so
// the transcript keeps the person's message as typed.

const SWARM_COMMAND = /^\/(?:swarm|burst)(?:\s+|$)([\s\S]*)$/i;

const SHARE =
  "The user asked for this to be shared between several bots. Split it into separate parts and hand them to several of your teammates at once with coordinate_bots, one part each. When their results come back, give the user one report in this conversation. If you can reach no teammate, say so and do the work yourself.";

/** `/swarm` or `/burst` at the start of a message, optionally followed by the request. */
export function parseSwarmCommand(text: string): { request: string } | null {
  const match = text.trim().match(SWARM_COMMAND);
  return match ? { request: match[1]!.trim() } : null;
}

/** What the model reads in place of a literal `/swarm` message; any other text is unchanged. */
export function expandSwarmTurnText(userText: string): string {
  const swarm = parseSwarmCommand(userText);
  if (!swarm) return userText;
  return swarm.request
    ? `${SHARE}\n\nRequest: ${swarm.request}`
    : "The user wants work shared between several bots but has not said what. Ask me what to split, then hand the parts to your teammates with coordinate_bots and give me one report.";
}
