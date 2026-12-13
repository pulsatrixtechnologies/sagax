// Droid's built-in model catalog, read from `droid exec --help`: an
// "Available Models:" block of `<id>  <name>` rows, the CLI's default marked
// " (default)", then "Model details:" rows
// `- <name>: supports reasoning: Yes; supported: [off, low, ...]; default: high`.
// The help needs no sign-in. Each model's effort values become its variants,
// sent as they are through the session's `reasoning_effort` option (upstream #8630).
import type { ModelCatalog, ModelVariantOption } from "../../contracts.ts";
import { execCli } from "../../procs.ts";

type Option = ModelCatalog["options"][number];

const DEFAULT_MARK = " (default)";
const EFFORT_LABELS: Record<string, string> = { xhigh: "Extra high" };
const HELP_TIMEOUT_MS = 15_000;

const effortLabel = (value: string) => EFFORT_LABELS[value] ?? `${value.charAt(0).toUpperCase()}${value.slice(1)}`;

/** The indented rows under a heading, up to the next line that starts at the margin. */
function section(text: string, heading: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) return [];
  const end = lines.findIndex((line, index) => index > start && line.trim() !== "" && !/^\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).filter((line) => line.trim() !== "");
}

/** The catalog the help lists, or null when the text has no model list (an older CLI, or another one). */
export function parseDroidHelpModels(text: string): ModelCatalog | null {
  const efforts = new Map<string, ModelVariantOption[]>();
  for (const line of section(text, "Model details:")) {
    const row = /^\s*-\s+(.+?):\s+supports reasoning:\s*(Yes|No);\s*supported:\s*\[([^\]]*)\]/.exec(line);
    if (!row || row[2] !== "Yes") continue;
    const values = row[3]!.split(",").map((value) => value.trim()).filter(Boolean);
    efforts.set(row[1]!, values.map((id) => ({ id, label: effortLabel(id) })));
  }
  let marked: string | undefined;
  const options: Option[] = [];
  for (const line of section(text, "Available Models:")) {
    const row = /^\s+(\S+)\s{2,}(.+?)\s*$/.exec(line);
    if (!row || options.some((option) => option.id === row[1])) continue;
    const isDefault = row[2]!.endsWith(DEFAULT_MARK);
    const label = isDefault ? row[2]!.slice(0, -DEFAULT_MARK.length) : row[2]!;
    if (isDefault) marked = row[1];
    const variants = efforts.get(label);
    options.push({ id: row[1]!, label, ...(variants?.length ? { variants } : {}) });
  }
  if (!options.length) return null;
  return { default: marked ?? options[0]!.id, options };
}

/** What each CLI's help last listed, so one failed read does not shorten the menu. */
const lastListed = new Map<string, ModelCatalog>();

/** The installed CLI's own catalog. `written` stands in for a CLI whose help
 * names no models, and for one that cannot answer before any read worked:
 * the lookup never fails, so the person's own and local models stay listed. */
export function droidBuiltInModels(cli: string, env: Record<string, string | undefined>, written: ModelCatalog): Promise<ModelCatalog> {
  return new Promise((resolve) => {
    execCli(cli, ["exec", "--help"], { timeout: HELP_TIMEOUT_MS, env }, (error, stdout) => {
      if (error) return resolve(lastListed.get(cli) ?? written);
      const listed = parseDroidHelpModels(String(stdout));
      if (listed) lastListed.set(cli, listed);
      else lastListed.delete(cli);
      resolve(listed ?? written);
    });
  });
}
