// Skills list and stage for internal session routes (#1383).
import { canReachPeer, sameOwnerBots } from "../peers/peer-roster.ts";
import { skillRuleCandidate, skillBatchRule } from "../skills/skill-batch.ts";
import { runSkillBatch } from "../skills/skill-batch-stage.ts";
import { learnSource } from "../skills/skill-learn.ts";
import { skillDiscoveryPage } from "../skills/skill-discovery.ts";
import { rankNativeSkills } from "../capabilities/capability-prompt.ts";
import {
  type StagedSkillWrite,
  applySkillWriteWithReceipt,
  listSkills,
  listStagedSkillWrites,
  readSkillFile,
  rejectStagedSkillWrite,
  stageSkillWrite,
} from "../skills/skills.ts";
import type { InternalRouteContext } from "./internal-route.ts";
import type { InternalSessionsBot, InternalSessionsDeps } from "./internal-sessions-types.ts";
import { PASS } from "./table.ts";

export async function handleInternalSessionsSkills(
  deps: InternalSessionsDeps,
  ctx: InternalRouteContext,
  internalSender: InternalSessionsBot,
): Promise<typeof PASS | void> {
  const { res, path, method, json, capability, readBody, url } = ctx;
  if (method === "GET" && path === "/api/internal/skills") {
    const from = internalSender;
    if (!deps.ownsThread(from.id, capability.threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
    const query = url!.searchParams.get("query") ?? "";
    const offset = Number(url!.searchParams.get("offset") ?? 0);
    if (query.length > 200 || !Number.isSafeInteger(offset) || offset < 0) return json(res, 400, { error: "query must be at most 200 characters and offset a nonnegative integer" });
    const person = deps.isPerspicax() ? deps.turnSpeaker(capability.threadId) ?? "" : deps.localPrincipalId();
    const instance = deps.runningTurnInstance(from, capability.threadId);
    const inventory = deps.scopedSkillInventory(from, instance, person);
    // Upstream #4834: the skills an engine loads by itself (native rows) have
    // no match here; the best fits to this bot go first, so a page cut short
    // by the size limit shows them, and skills_list ranks every word query the
    // same way.
    const rows = rankNativeSkills(inventory.rows.filter((row) => row.native), { name: from.name }).concat(inventory.rows.filter((row) => !row.native));
    return json(res, 200, {
      ...skillDiscoveryPage(rows, query, offset),
      incomplete: inventory.incomplete,
      staged: listStagedSkillWrites(from.id).map((s) => deps.stagedSkillListing(s)),
    });
  }
  if (method === "POST" && path === "/api/internal/skills/stage") {
    if (!deps.personalFeatureOn("skillAuthoring", deps.skillAuthoringEnabled(), deps.vaultPrincipal(capability.threadId))) return json(res, 403, { error: "skill authoring is not enabled in Settings" });
    if (!capability.skillAuthoring) {
      return json(res, 403, { error: "skill authoring is not enabled for this turn" });
    }
    const body = await readBody();
    if (!deps.ownsThread(internalSender.id, capability.threadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    // A peer update belongs to the target's skill history and chat. Check
    // the sender's grant in the originating turn, including guest restrictions.
    // A peer takes one update at a time: a list of items is the sender's own.
    const target = body.target_bot_id;
    const peer = target !== undefined && target !== internalSender.id;
    const from = peer ? (typeof target === "string" ? deps.bot(target) : undefined) : internalSender;
    if (!from || (peer && (Array.isArray(body.items) || body.action !== "update" || !sameOwnerBots(internalSender, from)
      || !canReachPeer(internalSender, from) || !(from.skillEditors === "peers"
        || (from.skillEditors === "primary" && internalSender.chiefOfStaff))))) {
      return json(res, 403, { error: "This bot cannot edit the requested skill" });
    }
    const fromThreadId = peer ? from.threadId : capability.threadId;
    if (!fromThreadId) return json(res, 404, { error: "No target conversation" });
    const direct = deps.appliesDirectly(internalSender.id, capability.threadId, from.id);
    const persistence = deps.skillProposalPersistence(from.id, fromThreadId, !direct);
    if (!persistence.ok) return json(res, persistence.status, { error: persistence.error });
    // Skill Smith counts conversation creations at staging, with or without a card.
    const stage = ({ action, targetName, skillMd, gist, source }: {
      action: "create" | "update"; targetName: string; skillMd: string; gist?: string; source: string;
    }) => {
      const staged = stageSkillWrite(from.id, {
        action, targetName: targetName || undefined, files: [{ path: "SKILL.md", content: skillMd }],
        gist, source: learnSource(source),
      });
      if (!("error" in staged) && staged.action === "create" && source === "conversation") {
        deps.recordSkillLearned(fromThreadId, staged.name);
      }
      return staged;
    };
    // Each covered skill gets exactly one receipt and one decision, even in a mixed batch.
    const applyKept = (staged: StagedSkillWrite, ruleId: string) => {
      const previousSkillMd = staged.action === "update" ? readSkillFile(from.id, staged.name) : null;
      const previousSource = listSkills(from.id).find((skill) => skill.name === staged.name)?.source;
      const previous = previousSkillMd !== null && previousSource ? { preview: previousSkillMd, source: previousSource } : undefined;
      return applySkillWriteWithReceipt(from.id, staged, () => {
        const receipt = deps.appendSkillRequestCard({ botId: from.id, threadId: fromThreadId, staged, applied: true, previous });
        deps.appendDecision({ threadId: fromThreadId, requestId: receipt.requestId, botId: from.id, botName: from.name,
          tool: "stage_skill", summary: receipt.summary, decision: "auto-approved", source: "owner-rule", rule: ruleId });
      });
    };
    if (Array.isArray(body.items)) {
      const rules = new Map<string, string>();
      const out = runSkillBatch({
        items: body.items,
        stage: item => stage({ ...item, gist: item.gist || undefined }),
        needsCard: (staged) => {
          if ("error" in staged) return false;
          if (direct) return false;
          const rule = deps.keptCardRule(from, fromThreadId, skillRuleCandidate(staged), ["always-grant"]);
          if (rule) rules.set(staged.id, rule.id);
          return !rule;
        },
        applyNow: (staged) => {
          if ("error" in staged) return { ok: false as const, error: String(staged.error) };
          if (direct) {
            const applied = deps.applyOwnStagedSkill(from, fromThreadId, staged, direct);
            return "error" in applied ? { ok: false as const, error: String(applied.error) } : { ok: true as const };
          }
          const applied = applyKept(staged, rules.get(staged.id)!);
          return "error" in applied ? { ok: false as const, error: String(applied.error) } : { ok: true as const };
        },
        reject: (staged) => { if (!("error" in staged)) rejectStagedSkillWrite(from.id, staged.id); },
        cardFor: (pending) => {
          const ready = pending.filter((staged) => !("error" in staged));
          if (ready.length >= 2) {
            const batch = ready.map((staged) => ({
              stagedId: staged.id,
              name: staged.name,
              action: staged.action,
              gist: staged.gist,
              sha256: staged.sha256,
              source: staged.source,
              warnings: staged.warnings,
              preview: staged.files.find((file) => file.path === "SKILL.md")?.content ?? "",
            }));
            const card = deps.appendSkillRequestCard({
              botId: from.id,
              threadId: fromThreadId,
              staged: ready[0],
              ownerRule: skillBatchRule(batch),
              batch,
            });
            deps.appendDecision({ threadId: fromThreadId, requestId: card.requestId, botId: from.id, botName: from.name,
              tool: "stage_skill", summary: card.summary, decision: "card-shown", source: "skill" });
            return "batch";
          }
          const staged = ready[0];
          if (!staged) return "single";
          const skillRule = skillRuleCandidate(staged);
          const card = deps.appendSkillRequestCard({
            botId: from.id,
            threadId: fromThreadId,
            staged,
            ownerRule: { tool: skillRule.tool, scope: skillRule.scope, description: skillRule.description },
          });
          deps.appendDecision({ threadId: fromThreadId, requestId: card.requestId, botId: from.id, botName: from.name,
            tool: "stage_skill", summary: card.summary, decision: "card-shown", source: "skill" });
          return "single";
        },
      });
      return json(res, out.status, out.body);
    }
    const action = body.action === "create" || body.action === "update" ? body.action : "";
    if (!action) return json(res, 400, { error: 'action must be "create" or "update"' });
    const skillMd = typeof body.skill_md === "string" ? body.skill_md : "";
    if (!skillMd.trim()) {
      return json(res, 400, { error: 'skill_manage needs skill_md: the full SKILL.md including YAML frontmatter, for example ---\\nname: file-expense\\ndescription: Files an expense in the company portal.\\n---\\n\\n# File expense\\n' });
    }
    const source = typeof body.source === "string" ? body.source.trim() : "";
    if (!source) return json(res, 400, { error: 'source must be a URL, folder, or "conversation"' });
    const targetName = typeof body.skill_name === "string" ? body.skill_name.trim() : "";
    if (action === "update" && !targetName) {
      return json(res, 400, { error: "skill_name is required when action is update" });
    }
    const staged = stage({ action, targetName, skillMd, gist: typeof body.gist === "string" ? body.gist : undefined, source });
    if ("error" in staged) return json(res, 422, { error: staged.error });
    // 2026-10-19 ("Toujours permettre" on every card): Always allow on
    // a skill card keeps this skill with this exact content (a skill is
    // instructions the bot reads: new content always shows its card)
    const skillRule = skillRuleCandidate(staged);
    const skillKept = direct || peer ? undefined : deps.keptCardRule(from, fromThreadId, skillRule, ["always-grant"]);
    if (direct) {
      const applied = deps.applyOwnStagedSkill(from, fromThreadId, staged, direct);
      if ("error" in applied) return json(res, 422, { state: "failed", error: applied.error });
      return json(res, 201, { state: "applied", stagedId: staged.id, name: staged.name, action: staged.action,
        gist: staged.gist, warnings: staged.warnings, ...applied, summary: `Skill ${staged.name} ${staged.action === "create" ? "enabled" : "updated"}.` });
    }
    if (skillKept) {
      // Always allow on this skill: apply with a receipt, tagged as owner-rule.
      const applied = applyKept(staged, skillKept.id);
      if ("error" in applied) {
        rejectStagedSkillWrite(from.id, staged.id);
        return json(res, 422, { state: "failed", error: applied.error });
      }
      return json(res, 201, { state: "applied", stagedId: staged.id, name: staged.name, action: staged.action,
        gist: staged.gist, warnings: staged.warnings, ...applied, summary: `Skill ${staged.name} ${staged.action === "create" ? "enabled" : "updated"}.` });
    }
    let card: { requestId: string; summary: string };
    try {
      card = deps.appendSkillRequestCard({ botId: from.id, threadId: fromThreadId, staged, ownerRule: { tool: skillRule.tool, scope: skillRule.scope, description: skillRule.description } });
    } catch (error) {
      rejectStagedSkillWrite(from.id, staged.id);
      throw error;
    }
    deps.appendDecision( {
      threadId: fromThreadId,
      requestId: card.requestId,
      botId: from.id,
      botName: from.name,
      tool: "stage_skill",
      summary: card.summary,
      decision: "card-shown",
      source: "skill",
    });
    return json(res, 201, {
      state: "pending",
      stagedId: staged.id,
      name: staged.name,
      action: staged.action,
      gist: staged.gist,
      warnings: staged.warnings,
      summary: card.summary,
    });
  }
  return PASS;
}
