// Copilot refuses every function in the reserved `browser` and `computer` namespaces with an HTTP 400 on each turn,
// and names an MCP server's namespace after its config key: only those two keys get a prefix, so other servers keep theirs.
const COPILOT_RESERVED_SERVER_NAMES: ReadonlySet<string> = new Set(["browser", "computer"]);

/** The config key Copilot gets for each server, in order: a reserved name becomes `sagax_<name>` (numbered if taken). */
export function copilotServerNames(names: readonly string[]): string[] {
  const taken = new Set(names);
  return names.map((name) => {
    if (!COPILOT_RESERVED_SERVER_NAMES.has(name.toLowerCase())) return name;
    let key = `sagax_${name}`;
    for (let n = 2; taken.has(key); n++) key = `sagax_${name}_${n}`;
    taken.add(key);
    return key;
  });
}
