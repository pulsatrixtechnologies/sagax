// One inventory feeds the turn, its Capabilities receipt and skills_list.
// Paths are workspace_read references, never authority supplied by a caller.
// The prompt renders it per capability (server/capabilities/capability-prompt.ts).
import { allowsTool } from "../../shared/tool-scope.ts";

export interface DiscoveredSkill {
  id: string;
  name: string;
  kind: "skill" | "command" | "agent";
  scope: "organization" | "person" | "bot" | "library";
  source: string;
  enabled: boolean;
  description?: string;
  path?: string;
  /** Native file-tools path, kept separate from workspace_read aliases. */
  filePath?: string;
  editable?: boolean;
  native?: boolean;
  /** The capability this reference belongs to (its key in the resolved
   * list, never shown) and its readable name: the prompt budgets per
   * capability (server/capabilities/capability-prompt.ts). */
  capability?: { key: string; name: string };
}

export const DISCOVERY_PAGE_SIZE = 20;

export function skillDiscoveryAvailable(agentsMcp: boolean, scope: unknown): boolean {
  return agentsMcp && ["skills_list", "workspace_read"].every((name) => allowsTool(scope, { kind: "mcp", server: "agents", name }));
}

/** Names in different plugins are distinct. Scope precedence is resolved by
 * the source stores before this stable sort, never by a bare-name dedupe. */
export function orderedSkillDiscovery(rows: readonly DiscoveredSkill[]): DiscoveredSkill[] {
  return [...rows].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Upstream #4834: with hundreds of imported skills a whole-name substring
 * match finds almost nothing ("invoice" never matches "monthly-invoices").
 * Every word of the query must still occur; a multi-word query also matches
 * by any one word, so nothing a name holds under several words loses its
 * route. */
function searchTermsOf(query: string): string[] {
  const needle = query.trim().toLowerCase();
  return needle ? [...new Set(needle.split(/\s+/).filter(Boolean))] : [];
}

/** First the names holding every word (a name holding one of several words
 * comes next), then the other fields, and never a match by description
 * alone: an unreviewed description is content, not a name. */
function searchRank(row: DiscoveredSkill, terms: readonly string[]): number {
  const name = row.name.toLowerCase();
  const every = (value: string) => terms.every((term) => value.includes(term));
  if (every(name)) return 0;
  if (terms.length > 1 && terms.some((term) => name.includes(term))) return 0.5;
  const fields = [row.source, row.scope, row.kind, ...(row.enabled ? [row.description ?? ""] : [])]
    .map((value) => value.toLowerCase());
  return fields.some(every) ? 1 : Number.POSITIVE_INFINITY;
}

/** Disabled metadata is never provider-visible. Filter before pagination,
 * and return a next offset so a large install cannot silently lose skills. */
export function skillDiscoveryPage(rows: readonly DiscoveredSkill[], query = "", offset = 0) {
  const terms = searchTermsOf(query);
  const ranked = (terms.length ? orderedSkillDiscovery(rows)
    .map((row) => ({ row, rank: searchRank(row, terms) }))
    .filter((entry) => Number.isFinite(entry.rank))
    .sort((a, b) => a.rank - b.rank || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0))
    : orderedSkillDiscovery(rows).map((row) => ({ row, rank: 0 })))
    .map((entry) => entry.row);
  const skills: DiscoveredSkill[] = ranked.slice(offset, offset + DISCOVERY_PAGE_SIZE).map((row) => {
    if (row.enabled) { const { filePath: _filePath, capability: _capability, ...entry } = row; return entry; }
    const { description: _description, path: _path, filePath: _filePath, capability: _capability, ...summary } = row;
    return summary;
  });
  return { skills, total: ranked.length, offset, nextOffset: offset + skills.length < ranked.length ? offset + skills.length : null };
}
