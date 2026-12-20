import { z } from "zod";
import { parseToolId } from "../../shared/approval-describe.ts";
import {
  APP_RULE_TOOL, EXACT_KEYS, MAX_EXACT_VALUE, RULE_BEHAVIORS, TARGET_KEYS,
  normalizeRuleTool, ruleCandidateFor, scopeKeepable, type RuleBehavior,
} from "./owner-approval.ts";

const text = z.string().trim().min(1).max(MAX_EXACT_VALUE).refine(value => Array.from(value).every(char => {
  const code = char.charCodeAt(0);
  return code >= 32 && code !== 127;
}));
const targetKeys = [...TARGET_KEYS, ...EXACT_KEYS, "cwd"] as const;
const toolId = z.string().trim().max(300).regex(/^[a-z0-9][a-z0-9_.-]*$/i)
  .refine(tool => (!/^mcp__/i.test(tool) || Boolean(parseToolId(tool).server)) && normalizeRuleTool(tool) !== APP_RULE_TOOL);

const target = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("any") }),
  z.strictObject({
    kind: z.literal("arguments"),
    values: z.partialRecord(z.enum(targetKeys), z.union([text, z.array(text).max(100)]))
      .refine(values => Object.keys(values).length > 0 && Object.keys(values).length <= 16),
  }),
]);

export const confirmedOwnerRule = z.strictObject({
  confirmed: z.literal(true),
  behavior: z.enum(RULE_BEHAVIORS),
  botId: z.string().min(1).max(200).nullable(),
  tool: toolId,
  target,
  stepUp: z.unknown().optional(),
});

export function manualRuleCandidate(tool: string, selection: z.infer<typeof target>) {
  const values = selection.kind === "arguments" ? selection.values : {};
  const { cwd, ...args } = values;
  if (Array.isArray(cwd)) return null;
  if (typeof args.url === "string") {
    const url = URL.parse(args.url);
    if (!url || url.pathname !== "/" || url.search || url.hash || url.username || url.password || url.port) return null;
  }
  const input = JSON.stringify(args);
  const candidate = ruleCandidateFor({ tool, input, cwd });
  for (const key of ["resource", "resource_prefix", "entity"] as const) {
    // A numeric record target is narrower than the family the rule matcher
    // stores. Require the family to be selected explicitly in that case.
    const value = args[key];
    if (typeof value === "string" && /(?:^|[/.])\d+\/*$/.test(value) && !candidate.scope[key]?.endsWith(value.toLowerCase().replace(/\/+$/, ""))) return null;
  }
  // Compare counts as well as keepability so no empty or unsupported
  // argument is silently dropped from a target the person confirmed.
  if (!scopeKeepable(candidate.scope) || Object.keys(candidate.scope).length !== Object.keys(values).length) return null;
  return candidate;
}

const behaviors: Readonly<Record<string, RuleBehavior>> = {
  allow: "allow", "toujours permettre": "allow", "toujours autoriser": "allow",
  ask: "ask", "toujours demander": "ask",
  deny: "deny", "toujours refuser": "deny",
};

export function recognizeOwnerRule(sentence: string, bots: ReadonlyArray<{ id: string; name: string }>) {
  const behavior = /^(?:always )?(allow|ask|deny|toujours permettre|toujours autoriser|toujours demander|toujours refuser)(?:\s|$)/i.exec(sentence.trim());
  const details = /^(?:the tool|tool|l[’']outil|outil) (\w(?:[\w.-]*\w)?)(?: (?:on|sur) (any target|toute cible|[a-z_]+ `[^`]+`))?(?: (?:for|pour) (all my bots|tous mes bots|(?:bot )?"[^"]+"))?[.!]?$/i
    .exec(behavior ? sentence.trim().slice(behavior[0].length) : sentence.trim());
  const recognized: Partial<Pick<z.infer<typeof confirmedOwnerRule>, "behavior" | "botId" | "tool" | "target">> = {};
  if (behavior) recognized.behavior = behaviors[behavior[1]!.toLowerCase()];
  const parsedTool = toolId.safeParse(details?.[1]);
  if (parsedTool.success) recognized.tool = normalizeRuleTool(parsedTool.data);
  if (details?.[2]) {
    const value = /^([a-z_]+) `([^`]+)`$/i.exec(details[2]);
    const parsedTarget = target.safeParse(value
      ? { kind: "arguments", values: { [value[1]!]: value[2] } }
      : { kind: "any" });
    if (parsedTarget.success && recognized.tool && manualRuleCandidate(recognized.tool, parsedTarget.data)) recognized.target = parsedTarget.data;
  }
  let botName: string | undefined;
  if (details?.[3]) {
    if (/^(all my bots|tous mes bots)$/i.test(details[3])) recognized.botId = null;
    else {
      const name = /"([^"]+)"/.exec(details[3])?.[1]?.toLowerCase();
      const matches = bots.filter(bot => bot.name.toLowerCase() === name);
      if (matches.length === 1) {
        recognized.botId = matches[0]!.id;
        botName = matches[0]!.name;
      }
    }
  }
  const fields = ["behavior", "tool", "target", "botId"] as const;
  const candidate = recognized.tool && recognized.target ? manualRuleCandidate(recognized.tool, recognized.target) : null;
  return {
    draft: recognized,
    missing: fields.filter(field => !Object.hasOwn(recognized, field)),
    scope: candidate?.scope,
    ...(botName !== undefined ? { botName } : {}),
  };
}
