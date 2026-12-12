import type { PluginStatus } from "@/lib/plugins-model";

export interface DetailTool {
  name: string;
  description?: string;
  enabled: boolean;
  /** a word under the name (Skill, MCP connector) */
  detail?: string;
  /** a row that opens its own page (what a marketplace plugin brought) */
  onOpen?: () => void;
  /** the state shown at the end of an opening row */
  status?: PluginStatus;
}

/** Keep the original name in the tooltip. */
export function toolLabel(name: string): string {
  const words = name.replace(/[_\-.]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}
