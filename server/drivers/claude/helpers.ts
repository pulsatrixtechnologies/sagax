/** Shared Claude driver leaf helpers (#1383 wave 5). */
import { readFileSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { SPAWNED_PROXIES } from "../../proxy-paths.ts";
import { ARTIFACT_HTML_MAX } from "../../../shared/claude-chat-blocks.ts";

// Resolved from the server root, never relative to this file: bundling inlines
// this module into an entry one directory up, so a `".."` here would climb too
// far. See server/proxy-paths.ts.
export const PERM_PROXY_PATH = SPAWNED_PROXIES.permission;
export const DWEB_PROXY_PATH = SPAWNED_PROXIES.dweb;
export const HOOK_HELPER_PATH = SPAWNED_PROXIES.hook;
// in the packaged app process.execPath is the Electron binary — this env
// makes it behave as plain node for the spawned MCP proxies (harmless in dev)
export const NODE_ENV_FLAG = { ELECTRON_RUN_AS_NODE: "1" };

export function removePrivateTempDir(filePath: string | null | undefined): boolean {
  if (!filePath) return true;
  try {
    rmSync(dirname(filePath), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    return true;
  } catch {
    return false;
  }
}

export function firstText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b?.type === "text" && b.text)
      .map((b) => b.text)
      .join("");
  }
  return "";
}

/** Small HTML/SVG the Artifact tool wrote. Host paths never reach the
 * transcript; the bytes ride a sibling ```widget fence. Anything else
 * (missing file, huge file, non-HTML) is skipped. */
export function readArtifactHtml(filePath: string): string | undefined {
  if (!isAbsolute(filePath) || filePath.includes("\0")) return undefined;
  const lower = filePath.toLowerCase();
  if (!lower.endsWith(".html") && !lower.endsWith(".htm") && !lower.endsWith(".svg")) return undefined;
  try {
    const html = readFileSync(filePath, "utf8");
    if (html.length === 0 || html.length > ARTIFACT_HTML_MAX) return undefined;
    return html;
  } catch {
    return undefined;
  }
}

/** The claude.ai account a CLI config folder is signed in to, from the
 * CLI's own state file (`.claude.json`: oauthAccount.emailAddress), or
 * undefined. Only the address is read; tokens live elsewhere. */
export function claudeAccountEmail(configDir: string | null | undefined): string | undefined {
  if (!configDir) return undefined;
  for (const file of [join(configDir, ".claude.json"), join(dirname(configDir), ".claude.json")]) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { oauthAccount?: { emailAddress?: unknown } };
      const email = parsed?.oauthAccount?.emailAddress;
      if (typeof email === "string" && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) return email;
    } catch { /* absent or unreadable */ }
  }
  return undefined;
}

/** The person's own MCP servers this process could not connect: the CLI
 * lists each one's startup state in `mcp_servers` on its `system/init`
 * frame, and a server it could not reach stays out for the life of that
 * process (it connects them only when a process starts). Names of the
 * `custom` mounts only, never a harness server the person never set up.
 * (port de OpenMausBot #4386) */
export function failedCustomMcpNames(servers: unknown, custom: Readonly<Record<string, unknown>> | undefined): string[] {
  if (!Array.isArray(servers) || !custom) return [];
  return servers.flatMap((server) => {
    const row = server && typeof server === "object" ? server as { name?: unknown; status?: unknown } : null;
    return typeof row?.name === "string" && row.status === "failed" && Object.hasOwn(custom, row.name) ? [row.name] : [];
  });
}
