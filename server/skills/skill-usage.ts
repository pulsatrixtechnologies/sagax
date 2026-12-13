import type { WireMessage } from "../../shared/wire.ts";
import { markWorkspaceUse } from "../workspace/workspace-usage.ts";

export function skillUsagePath(name: string, origin = "private") {
  const folder = origin === "me" ? "capability-skills/me/skills"
    : origin === "library" ? "skill-library"
    : origin === "native" ? "native-skills" : "skills";
  return `${folder}/${name}/SKILL.md`;
}

/** Use the same per-bot clock and path as workspace_read. */
export function recordUses(bot: string, names: string[], origin: (name: string) => string) {
  markWorkspaceUse(bot, names.map(name => skillUsagePath(name, origin(name))));
}

type Activity = Pick<WireMessage, "kind" | "tool">;

/** One use per successful invocation or read. The same path can occur in
 * both the input and the summary. Listing, editing and setup are not uses. */
export function skillUsage(messages: readonly Activity[]) {
  const counts = new Map<string, number>();
  for (const { kind, tool } of messages) {
    if (kind !== "activity" || !tool?.ok || tool.setup) continue;
    const found = new Set<string>();
    const input = tool.input ?? "";
    if (/(?:^|[.:_])(?:workspace_read|read|read_file|readfile)$/i.test(tool.name)) {
      const paths = [input, tool.summary].join(" ").replace(/\\+/g, "/");
      for (const match of paths.matchAll(/(?:^|[\s"'/(])(?:skills|skill-library)\/([a-z0-9][a-z0-9-]*)\/skill\.md(?=$|[\s"'):,])/gi)) {
        found.add(match[1]!.toLowerCase());
      }
    } else if (/^skill$/i.test(tool.name)) {
      const name = /^(?:\s*\{\s*"(?:skill|name)"\s*:\s*")?([a-z0-9][a-z0-9-]*)(?="|\s|$)/i.exec(input)?.[1];
      if (name) found.add(name.toLowerCase());
    }
    for (const name of found) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}
