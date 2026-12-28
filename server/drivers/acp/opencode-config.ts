import { isDeepStrictEqual } from "node:util";

// The OpenCode configuration Sagax writes into a turn's environment, kept
// out of opencode-go.ts (which sits at its size ceiling).
/** JSON with comments and trailing commas, as OpenCode reads its config. */
export function parseJsonc(text: string): unknown {
  let plain = "";
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (inString) {
      plain += character;
      if (character === "\\") plain += text[++index] ?? "";
      else if (character === '"') inString = false;
    } else if (character === '"') {
      inString = true;
      plain += character;
    } else if (character === "/" && text[index + 1] === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
      plain += "\n";
    } else if (character === "/" && text[index + 1] === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index += 1;
      index += 1;
    } else plain += character;
  }
  try {
    return JSON.parse(plain.replace(/,(\s*[}\]])/gu, "$1"));
  } catch {
    return undefined;
  }
}

export function parseOpenCodeConfigContent(raw: string | undefined): Record<string, unknown> | null {
  if (!raw?.trim()) return {};
  const parsed = parseJsonc(raw);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
}

// OpenCode uses the last matching rule. Move an existing deny past any later allows.
function withFinalDeny(entries: unknown, action: string, resource: string): unknown[] {
  const deny = { action, resource, effect: "deny" };
  const rules = Array.isArray(entries) ? entries : [];
  return [...rules.filter((rule) => !isDeepStrictEqual(rule, deny)), deny];
}

/** OpenCode 2.6.4 turns on built-in `automation` tools, `/automation` and its
 * scheduler lease unless `automations` is false in OPENCODE_CONFIG_CONTENT;
 * 2.0.14 ignores unknown keys, while 1.x rejects them, so a 1.x installation
 * is left untouched. */
export function configureOpenCodeV2(env: Record<string, string | undefined>, denyBackgroundSubagents = false): void {
  const config = parseOpenCodeConfigContent(env.OPENCODE_CONFIG_CONTENT);
  if (!config) return;
  // Background reports arrive after the ACP turn ends, when the chat no longer receives updates.
  if (denyBackgroundSubagents) {
    config.permissions = withFinalDeny(config.permissions, "subagent", "*");
    config.policies = withFinalDeny(config.policies, "tool.use", "subagent:*");
  }
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ ...config, automations: false });
}