// One approval card for several skill installs that already need a card.
// An install that does not need a card stays cardless.
import { createHash } from "node:crypto";
import type { SkillBatchCardItem, SkillBatchOutcome } from "../../shared/skill-request.ts";

export interface SkillBatchPlanItem {
  name: string;
  needsApproval: boolean;
}

export function skillBatchPlan(items: readonly SkillBatchPlanItem[]): { direct: string[]; card: string[] } {
  return {
    direct: items.filter((item) => !item.needsApproval).map((item) => item.name),
    card: items.filter((item) => item.needsApproval).map((item) => item.name),
  };
}

/** One card only when at least two installs already need approval. */
export function skillBatchUsesOneCard(plan: { card: readonly string[] }): boolean {
  return plan.card.length >= 2;
}

export interface SkillBatchLine {
  name: string;
  outcome: SkillBatchOutcome;
  detail?: string;
}

export function skillBatchResults(lines: readonly SkillBatchLine[]): SkillBatchLine[] {
  return lines.map((line) => ({ name: line.name, outcome: line.outcome, ...(line.detail ? { detail: line.detail } : {}) }));
}

export function skillBatchDigest(items: readonly { name: string; sha256: string }[]): string {
  return createHash("sha256").update(items.map((item) => `${item.name}:${item.sha256}`).join("\n")).digest("hex");
}

/** Settle every item on one card. A bad review hash writes nothing.
 * A later failure is recorded and does not hide the installs that landed. */
export function settleSkillBatch(input: {
  behavior: "allow" | "deny";
  reviewedSha256?: string;
  items: readonly SkillBatchCardItem[];
  apply: (item: SkillBatchCardItem) => { ok: true } | { ok: false; error: string };
  reject: (item: SkillBatchCardItem) => void;
}): { ok: true; items: SkillBatchCardItem[] } | { ok: false; error: string; items: SkillBatchCardItem[] } {
  const items = input.items.map((item) => ({ ...item }));
  if (input.behavior !== "allow") {
    for (const item of items) {
      input.reject(item);
      item.outcome = "refused";
    }
    return { ok: true, items };
  }
  const digest = skillBatchDigest(items.flatMap((item) => item.sha256 ? [{ name: item.name, sha256: item.sha256 }] : []));
  if (!input.reviewedSha256 || input.reviewedSha256 !== digest || items.some((item) => !item.sha256)) {
    return { ok: false, error: "reviewedSha256 must match the skills shown on the approval card", items };
  }
  for (const item of items) {
    const previewHash = typeof item.preview === "string"
      ? createHash("sha256").update(item.preview).digest("hex")
      : "";
    if (previewHash !== item.sha256) {
      return { ok: false, error: "a skill preview changed after review", items: input.items.map((entry) => ({ ...entry })) };
    }
  }
  for (const item of items) {
    const applied = input.apply(item);
    if (applied.ok) item.outcome = "installed";
    else {
      item.outcome = "failed";
      item.detail = applied.error;
    }
  }
  return { ok: true, items };
}
