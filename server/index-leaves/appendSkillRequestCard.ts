// @ts-nocheck
/** appendSkillRequestCard (#1388). Pure move from server/index.ts. */
import { skillBatchCopy } from "./skillCardCopy.ts";
import { randomUUID } from "node:crypto";
import { skillBatchDigest } from "../skills/skill-batch.ts";
import { CONFINED_PROPOSAL } from "../approvals/confined-writes.ts";
export type Host = Record<string, any>;

export function createAppendSkillRequestCard(getHost: () => Host): any {
function appendSkillRequestCard(args: {
  /** What Always allow keeps on this card (skillRuleCandidate). */
  ownerRule?: { tool: string; scope: Record<string, string>; description: string };
  botId: string;
  threadId: string;
  /** The conversation whose turn asks, when the card is drawn in another one (a peer's skill). */
  askedIn?: string;
  /** Applied without a person: a one-line receipt with Undo. */
  applied?: boolean;
  previous?: SkillRequestCardData["previous"];
  staged: {
    id: string;
    action: "create" | "update";
    name: string;
    gist: string;
    source: string;
    files: Array<{ path: string; content: string }>;
    sha256: string;
    warnings: string[];
  };
  /** Two or more installs that already need a card, settled together. */
  batch?: Array<{
    stagedId: string;
    name: string;
    action: "create" | "update";
    gist: string;
    sha256: string;
    source?: string;
    preview?: string;
    warnings: string[];
  }>;
}): { requestId: string; summary: string } {
  const host = getHost();
  const requestId = randomUUID();
  const batch = args.batch && args.batch.length > 1
    ? args.batch.map((item) => ({ ...item, outcome: "waiting" as const }))
    : undefined;
  const copy = batch ? skillBatchCopy(batch) : host.skillCardCopy(args.staged);
  const names = batch?.map(item => item.name).join(", ");
  const payload: SkillRequestCardData = {
    version: 1,
    requestId,
    botId: args.botId,
    threadId: args.threadId,
    stagedId: args.staged.id,
    action: args.staged.action,
    name: names ?? args.staged.name,
    gist: names ?? args.staged.gist,
    source: batch ? batch.map(item => `${item.name}: ${item.source || "unknown"}`).join(", ") : args.staged.source,
    preview: batch
      ? batch.map(item => `${item.name} / SKILL.md\n${item.preview ?? ""}`).join("\n\n")
      : args.staged.files.find((file) => file.path === "SKILL.md")?.content ?? "",
    sha256: batch ? skillBatchDigest(batch.map((item) => ({ name: item.name, sha256: item.sha256 }))) : args.staged.sha256,
    warnings: batch ? batch.flatMap(item => item.warnings ?? []) : args.staged.warnings,
    createdAt: Date.now(),
    ...(args.applied && args.previous ? { previous: args.previous } : {}),
    ...(batch ? { batch } : {}),
  };
  const provenance = args.applied && args.staged.source ? `\nSource: ${args.staged.source}` : "";
  const from = host.store.bot(args.botId);
  // The bot changed its skills here: automatic review starts counting again.
  host.skillReview.noteSkillChange(args.botId, args.threadId);
  // a skill proposal, applied at Full (args.applied); full-access: proposal
  host.store.appendMessage(args.threadId, {
    role: "bot",
    kind: "options",
    from: from ? { botId: from.id, name: from.name, color: from.color } : undefined,
    card: {
      title: copy.title,
      subtitle: copy.subtitle + provenance,
      options: args.applied ? [] : batch ? ["Allow", "Deny"] : [args.staged.action === "create" ? "Enable" : "Update", "Deny"],
      ...(args.applied ? { answered: "allow", autoApplied: true, title: `Skill "${args.staged.name}" ${args.staged.action === "create" ? "enabled" : "updated"}` } : {}),
      requestId,
      tool: copy.tool,
      skillRequest: payload,
      // the card says where a confined turn's skill comes from [D-20261222-017]
      ...(!args.applied && host.botmailConfined?.(args.askedIn ?? args.threadId) ? CONFINED_PROPOSAL : {}),
      ...(args.ownerRule && !args.applied ? { ownerRule: args.ownerRule } : {})
    }
  });
  return {
    requestId,
    summary: `${copy.title} ${batch ? copy.subtitle : args.staged.gist}${provenance}`.trim()
  };
}
  return appendSkillRequestCard;
}
