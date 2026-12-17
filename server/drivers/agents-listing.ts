import { availableTools, catalogProfileFromEnv, compactListed, compactListingLocal, compactListingRank, compactToolsEnv, compactToolsFromEnv, knownUseFromEnv, withCompactNativeDeferral, withDeferredRareTools } from "./agents-catalog.ts";
import { applyCatalogGroups, catalogGroupsOn } from "./agents-catalog-budget.ts";
import { catalogBridgeDefinitions, catalogBridgeOn } from "./catalog-bridge.ts";
import { mergeByAction } from "./agents-merged.ts";
import { ToolDirectory, type CatalogTool } from "../mcp/mcp-directory.ts";

type Selection = Parameters<typeof compactToolsEnv>[0];

export function canSearchAgents(guestConfined?: boolean, tools?: readonly string[]): boolean {
  return !guestConfined && (tools === undefined || tools.includes("ToolSearch"));
}

/** Shared by the prompt and the driver that mounts the agents server. */
export function agentsListingEnv(input: {
  env: Record<string, string>;
  driverKind: string;
  compact?: Selection;
  knownUse?: Selection;
  guestConfined?: boolean;
  tools?: readonly string[];
}): Record<string, string> {
  const { env, compact, knownUse } = input;
  const claude = input.driverKind === "claudeAgent";
  const defer = claude && canSearchAgents(input.guestConfined, input.tools);
  return {
    ...env,
    ...(compact ? { SAGAX_COMPACT_TOOLS: compactToolsEnv(compact) } : {}),
    ...(defer ? { SAGAX_DEFER_RARE_TOOLS: "1" } : {}),
    ...(claude && !compact ? { SAGAX_MERGED_TOOLS: "1" } : {}),
    ...(defer && !compact && knownUse?.core === "used"
      ? { SAGAX_DEFER_KNOWN_USE: compactToolsEnv(knownUse) } : {}),
  };
}

type ListedTool = { name: string; description?: string; _meta?: Record<string, unknown> };

/** Compute tools/list and its matching call routes from the same mount. */
export function selectAgentsListing(env: NodeJS.ProcessEnv): {
  available: ReturnType<typeof availableTools>;
  listed: readonly ListedTool[];
  bridge: boolean;
  groups: boolean;
  searched: ToolDirectory | undefined;
} {
  const profile = catalogProfileFromEnv(env);
  const available = availableTools(profile);
  const compact = compactToolsFromEnv(env);
  const bridge = catalogBridgeOn(env);
  const groups = !bridge && !compact && catalogGroupsOn(env);
  const defer = env.SAGAX_DEFER_RARE_TOOLS === "1";
  const { coordinating } = profile;
  const base = { available, bridge, groups, searched: undefined };

  if (bridge) {
    // Keep the core and pins callable directly, in stable prefix-cache order.
    const core = { core: "used" as const, pinned: compact?.pinned ?? new Set<string>(), coordinating };
    const direct = available.filter(tool => compactListed(tool.name, core))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const helpers = catalogBridgeDefinitions().map(tool => tool.name === "find_tool" && direct.length
      ? { ...tool, description: `Find a Sagax tool that is not listed here by its own name (call a listed one directly). ${tool.description}` }
      : tool);
    return { ...base, listed: [...direct, ...helpers] };
  }
  if (groups) return { ...base, listed: applyCatalogGroups(available, env) };

  function mergedListing<T extends { name: string }>(tools: T[]) {
    return env.SAGAX_MERGED_TOOLS === "1" ? mergeByAction(tools) : tools;
  }
  if (!compact) {
    const tools = defer ? withDeferredRareTools(available, { coordinating, knownUse: knownUseFromEnv(env) }) : available;
    return { ...base, listed: mergedListing(tools) };
  }
  // Native ToolSearch sees every name and needs no directory tools.
  if (defer) return { ...base, listed: withCompactNativeDeferral(available, { pinned: compact.pinned, coordinating }) };

  const selection = { ...compact, coordinating };
  // The always-listed core first, what tool-keep can move after it: a
  // session's verdict changes only the tail, and the cached head stays
  // byte for byte (agents-catalog.ts compactListingRank). A local-model
  // order only: a "kept" listing on a cloud model keeps its catalog order.
  const direct = available.filter(tool => compactListed(tool.name, selection))
    .sort((a, b) => compactListingLocal(compact) ? compactListingRank(a.name) - compactListingRank(b.name) : 0);
  const searched = new ToolDirectory(available.filter(tool => !compactListed(tool.name, selection)) as unknown as CatalogTool[]);
  const helpers = searched.tools.length ? searched.listed({
    server: "agents", title: "Sagax",
    instructions: "Sagax's own tools: teammates, rooms, routines, settings, artifacts, transcripts, cloud agents, skills and the person's phone.",
  }) : [];
  const listed = [...(compact.core === "kept" ? mergedListing(direct) : direct), ...helpers];
  return { ...base, listed, searched };
}
