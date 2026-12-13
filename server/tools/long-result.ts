import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { redactSecretsInText } from "../redact.ts";
import { bareMcpToolName } from "../../shared/mcp-tool-name.ts";
import { QUERY_TOOL_NAME } from "../mcp/mcp-trim.ts";
import { TOOL_RESULT_READ, TOOL_TEXT_BUDGET } from "./tool-output-bound.ts";

export function isResultLink(path: string): boolean {
  return /^result-[a-f0-9]{32}\.txt$/.test(path);
}

/** Only text, never binary blocks or a path supplied by a tool. A fresh
 * exclusive file directly in the workspace needs no writable subfolder. */
export function saveLongResult(root: string, content: unknown, toolName = "") {
  const name = bareMcpToolName(toolName);
  if (name === QUERY_TOOL_NAME || name === TOOL_RESULT_READ) return;
  const raw = typeof content === "string" ? content : Array.isArray(content)
    ? content.flatMap(part => part?.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n")
    : "";
  if (raw.length <= TOOL_TEXT_BUDGET) return;
  // Gate banners and machine omission notices can push the excerpt
  // over budget. A link to that excerpt would promise a complete file.
  if (/^⚠️ (?:SHAPED|TRUNCATED) by Sagax:/m.test(raw) ||
      /^\[… [\d,]+ more lines \([\d,]+ characters\) not shown; characters /m.test(raw)) return;
  try {
    const full = redactSecretsInText(raw);
    const href = "result-" + randomUUID().replaceAll("-", "") + ".txt";
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (!lstatSync(root).isDirectory()) return;
    writeFileSync(join(root, href), full, { flag: "wx", mode: 0o600 });
    // A quoted extract cannot create links, directives or another card.
    const excerpt = full.slice(0, 320).replaceAll("`", "'").replace(/\s+/g, " ");
    return { href, text: "\n\n`" + excerpt + "…`\n\n[result.txt](" + href + ")\n\n" };
  } catch {
    // Keep the normal step preview if storage is unavailable.
    return;
  }
}
