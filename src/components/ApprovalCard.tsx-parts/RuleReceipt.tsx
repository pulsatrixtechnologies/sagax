// D-20261226-002: what became of "Always allow" on a card whose yes covers its words (shared/wire.ts `ruleKept`), in
// the same words wherever the answered card is drawn: its receipt, a routine's schedule, the Inbox tray's line. Only
// where the person pressed it: a call that a kept rule lets through later says nothing of it (2026-10-28).
import { Check } from "lucide-react";
import { StepRow } from "@/components/StepRow";
import { t } from "@/lib/i18n";
import type { OptionCardData } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { redactSecretsInText } from "../../../shared/redact";
import { localizedMasked } from "../approval-card-display";

type RuleCard = Pick<OptionCardData, "answered" | "expired" | "undone" | "ruleKept" | "ruleSaved">;

/** The status with whether a rule was kept, when the answer asked for one. */
export function withRuleKept(label: string, kept: boolean | undefined): string {
  return kept === undefined ? label : `${label} · ${t(kept ? "approval.receipt.ruleKept" : "approval.receipt.noRuleKept")}`;
}

/** The same, for a settled card. */
export function withRule(label: string, card: Omit<RuleCard, "ruleSaved">): string {
  return withRuleKept(label, card.answered !== "allow" || card.expired || card.undone ? undefined : card.ruleKept);
}

/** Why no rule was kept. */
export function NoRuleKeptNote({ card, className }: { card: Pick<OptionCardData, "answered" | "ruleKept">; className?: string }) {
  return card.answered === "allow" && card.ruleKept === false ? <div data-no-rule-kept="" className={className}>{t("approval.receipt.noRuleWhy")}</div> : null;
}

/** 2026-10-14: the owner's rule saved with this answer, in its words, with
 * a way to the rules page. */
export function OwnerRuleInset({ rule }: { rule: NonNullable<OptionCardData["ruleSaved"]> }) {
  const dispatch = useStoreDispatch();
  return (
    <div data-owner-rule-saved={rule.behavior} className="mt-2 rounded-lg bg-inset px-3 py-2 text-[12.5px] text-ink-secondary">
      <div className="font-medium text-ink">{rule.behavior === "deny" ? t("approval.rule.savedDeny") : t("approval.rule.savedAllow")}</div>
      {/* #10714: the saved rule's mask reads in the app's language, display only */}
      <div className="mt-0.5">« {localizedMasked(redactSecretsInText(rule.description))} »</div>
      <button
        type="button"
        className="mt-1 text-accent-text hover:underline"
        onClick={() => dispatch({ type: "toggleSettings", open: true, section: "permissions" })}
      >
        {t("approval.rule.edit")}
      </button>
    </div>
  );
}

/** Under the schedule a confirmed routine is drawn as: the receipt's line, only when the answer asked for a rule. */
export function RoutineRuleReceipt({ card }: { card?: RuleCard }) {
  if (!card || card.ruleKept === undefined || card.answered !== "allow" || card.expired || card.undone) return null;
  return (
    <div className="mt-3" data-testid="routine-rule-receipt">
      <StepRow keepLabel icon={<Check size={13} aria-hidden="true" className="text-success" />} label={withRule(t("approval.status.routineScheduled"), card)}>
        {() => (
          <div className="text-[12.5px] text-ink-secondary">
            <NoRuleKeptNote card={card} />
            {card.ruleSaved && <OwnerRuleInset rule={card.ruleSaved} />}
          </div>
        )}
      </StepRow>
    </div>
  );
}
