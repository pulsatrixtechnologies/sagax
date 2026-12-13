// Sagax tools that were renamed. The old name stays a hidden alias: never
// listed, still callable, so a running conversation, a saved rule or a model
// that remembers it keeps working. No name here has a double underscore.

/** Old name to current name. */
export const RENAMED_AGENT_TOOLS: Readonly<Record<string, string>> = Object.freeze({
  // #4439: a bot saves team memory itself; nothing proposes it any more
  propose_team_memory: "save_team_memory",
});

/** Sagax tools that left the list and still answer: never listed, still
 * callable wherever the tool beside each name is offered, so an engine that
 * kept an older list, a routine or a skill that names one gets an answer
 * and never "Unknown tool". */
export const RETIRED_AGENT_TOOLS: Readonly<Record<string, string>> = Object.freeze({
  // D-20261209-036: Sagax has one destination, the page; nothing is chosen
  // any more, and the call answers with the Sagax page
  choose_page_target: "propose_page",
  // M-20261210-003: one store, the page; a page that refreshes itself is a
  // propose_page with a source, listed and deleted with the page tools
  save_artifact: "propose_page",
  update_artifact: "propose_page",
  list_artifacts: "list_pages",
  delete_artifact: "delete_page",
});

/** A name that is not listed is still callable: a retired tool, where the
 * tool that took its place is offered. */
export function retiredAgentToolCallable(name: string, offered: (name: string) => boolean): boolean {
  return Object.hasOwn(RETIRED_AGENT_TOOLS, name) && offered(RETIRED_AGENT_TOOLS[name]!);
}

/** The current name of an agents tool, or the name itself when it was never renamed. */
export function currentAgentToolName(name: string): string {
  return Object.hasOwn(RENAMED_AGENT_TOOLS, name) ? RENAMED_AGENT_TOOLS[name]! : name;
}

/** A tool id as a rule names it (`agents__propose_team_memory`, or a bare
 * name), with a renamed Sagax tool read as its current name, so a rule
 * saved on the old name keeps covering the tool. Other servers' tools are
 * left as they are. */
export function currentRuleToolId(id: string): string {
  const split = id.indexOf("__");
  if (split === -1) return currentAgentToolName(id);
  const server = id.slice(0, split);
  return server.toLowerCase() === "agents" ? `${server}__${currentAgentToolName(id.slice(split + 2))}` : id;
}
