/** Whether a turn waits the full relayed-server warm budget (#5976, #6000).
 * A person's turn and a bot-to-bot ask (a person may be waiting) use the
 * short budget; a routine, webhook, startup, or room routine uses the full
 * one. */
export function stdioMcpWarmUnattended(input: {
  automationSource?: string;
  unattended?: boolean;
  peerAsk?: unknown;
  roomRoutine?: boolean;
}): boolean {
  if (input.roomRoutine) return true;
  if (input.automationSource) return true;
  // A peer ask carries unattended from its asker; a person may still be
  // waiting on that chain (#6000).
  if (input.peerAsk) return false;
  return Boolean(input.unattended);
}

/** Structured why a relayed stdio server failed to start (status always;
 * scrubbed stderr only when the thread is the owner's alone). */
export type StdioMcpStartNoticeDetail = {
  status: string;
  tail?: string;
};

/** The start-failure notice for a relayed stdio server, in the person's
 * language (#6000). Same fix path as step.mcpProblem.fix. Keep technical
 * status codes and the optional scrubbed stderr as process diagnostics. */
export function stdioMcpStartFailureNotice(
  server: string,
  detail: StdioMcpStartNoticeDetail,
  language?: string | null,
): { name: string; output: string } {
  const fr = (language ?? "").toLowerCase().startsWith("fr");
  const status = detail.status.trim() || (fr ? "arrêté avant sa première réponse" : "stopped before its first answer");
  const tail = detail.tail?.trim();
  if (fr) {
    const lines = [
      `Impossible de démarrer le serveur MCP « ${server} » dans ton environnement serveur (${status}).`,
      ...(tail ? [`Dernières lignes d'erreur :`, tail] : []),
      `Il ne sera pas relancé pendant 30 minutes.`,
      `Ouvre Capacités > Installés pour vérifier ou tester ce serveur.`,
    ];
    return {
      name: `avis : le serveur MCP « ${server} » n'a pas pu démarrer`,
      output: lines.join("\n"),
    };
  }
  const lines = [
    `Could not start MCP server "${server}" in your server environment (${status}).`,
    ...(tail ? [`Last error output:`, tail] : []),
    `It will not be started again for 30 minutes.`,
    `Open Capabilities > Installed to check or test this server.`,
  ];
  return {
    name: `notice: MCP server "${server}" could not start`,
    output: lines.join("\n"),
  };
}
