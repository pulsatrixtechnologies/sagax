// Stage several skill installs. A card is opened only for installs that
// already need approval, and only one card when there are two or more.
import { skillBatchPlan, skillBatchUsesOneCard } from "./skill-batch.ts";
import type { SkillBatchOutcome } from "../../shared/skill-request.ts";

export interface SkillBatchStageResult {
  name: string;
  outcome: SkillBatchOutcome;
  detail?: string;
}

export function runSkillBatch<T extends { id: string; name: string }>(input: {
  items: unknown;
  stage: (item: { action: "create" | "update"; skillMd: string; source: string; targetName: string; gist: string }) => T | { error: string };
  needsCard: (staged: T) => boolean;
  applyNow: (staged: T) => { ok: true } | { ok: false; error: string };
  reject: (staged: T) => void;
  cardFor: (pending: T[]) => "single" | "batch";
}): { status: number; body: { state: string; card: "none" | "single" | "batch"; results: SkillBatchStageResult[] } } {
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 10) {
    return { status: 400, body: { state: "refused", card: "none", results: [] } };
  }
  const results: SkillBatchStageResult[] = [];
  const pending: T[] = [];
  for (const raw of input.items) {
    if (!raw || typeof raw !== "object") {
      results.push({ name: "skill", outcome: "refused", detail: "each item must be an object" });
      continue;
    }
    const record = raw as Record<string, unknown>;
    const action = record.action === "create" || record.action === "update" ? record.action : "";
    const skillMd = typeof record.skill_md === "string" ? record.skill_md : "";
    const source = typeof record.source === "string" ? record.source.trim() : "";
    const targetName = typeof record.skill_name === "string" ? record.skill_name.trim() : "";
    const gist = typeof record.gist === "string" ? record.gist : "";
    if (!action || !skillMd.trim() || !source || (action === "update" && !targetName)) {
      results.push({ name: targetName || "skill", outcome: "refused", detail: "action, skill_md and source are required" });
      continue;
    }
    const staged = input.stage({ action, skillMd, source, targetName, gist });
    if ("error" in staged) {
      results.push({ name: targetName || "skill", outcome: "refused", detail: staged.error });
      continue;
    }
    if (!input.needsCard(staged)) {
      const applied = input.applyNow(staged);
      if (applied.ok) results.push({ name: staged.name, outcome: "installed" });
      else {
        input.reject(staged);
        results.push({ name: staged.name, outcome: "failed", detail: applied.error });
      }
      continue;
    }
    pending.push(staged);
  }
  const plan = skillBatchPlan([
    ...results.filter((result) => result.outcome === "installed" || result.outcome === "failed").map((result) => ({ name: result.name, needsApproval: false })),
    ...pending.map((staged) => ({ name: staged.name, needsApproval: true })),
  ]);
  if (!skillBatchUsesOneCard(plan)) {
    if (pending.length === 1) {
      input.cardFor(pending);
      results.push({ name: pending[0]!.name, outcome: "waiting" });
      return { status: 201, body: { state: "pending", card: "single", results } };
    }
    const state = results.some((result) => result.outcome === "installed") ? "applied" : "refused";
    return { status: state === "applied" ? 201 : 422, body: { state, card: "none", results } };
  }
  const kind = input.cardFor(pending);
  for (const staged of pending) results.push({ name: staged.name, outcome: "waiting" });
  return { status: 201, body: { state: "pending", card: kind, results } };
}
