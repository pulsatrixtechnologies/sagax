import { CLAUDE_MODEL_OPTIONS } from "../drivers/claude/config.ts";

// The model's window, when the driver did not say. A conservative pattern
// table over the model id: a wrong window would put a wrong percentage next
// to the context figure, so unknown models get no window and the chip shows
// the absolute count alone.
export function modelContextWindow(model: string | undefined): number | undefined {
  if (!model) return undefined;
  const id = model.toLowerCase();
  // Match a whole Claude id, optionally qualified by a provider. Local
  // suffixes and host:: ids stay on the generic rule below.
  const slug = id.match(/(?:^|[/.])(claude-[a-z0-9-]+(?:\.\d+)?)$/)?.[1];
  if (slug) {
    const canonical = slug.replace(/(\d)\.(\d+)$/, "$1-$2");
    const option = CLAUDE_MODEL_OPTIONS.find((row) => row.id === canonical);
    const window = option?.publishedContextWindow ?? option?.contextWindow;
    if (window !== undefined) return window;
  }
  if (/claude/.test(id) || /^(opus|sonnet|haiku|fable)\b/.test(id)) return /\[1m\]|-1m\b|1m-context/.test(id) ? 1_000_000 : 200_000;
  if (/^(gpt-5|o[34]\b|codex)/.test(id)) return 272_000;
  if (id.startsWith("gpt-4.1")) return 1_000_000;
  if (/gemini/.test(id)) return 1_000_000;
  if (id === "grok-4.7") return 500_000;
  if (id.startsWith("grok")) return 256_000;
  return undefined;
}
