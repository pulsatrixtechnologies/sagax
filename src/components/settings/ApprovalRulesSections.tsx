import { useEffect, useId, useState } from "react";
import { Trash2 } from "lucide-react";
import { botLabel } from "@/lib/human-label";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { api, useStoreOptional } from "@/state/store";
import { PERSON_APPROVAL_MODES, type PersonApprovalMode } from "../../../shared/approval-mode";
import { ConfirmDialog } from "../ConfirmDialog";
import { PILL, PillSelect, SettingsGroup, SettingsNotice } from "../SettingsPrimitives";
import type { OwnerRuleRow } from "../bot-settings/OwnerPermissionsCard";
import { ApprovalRuleDraft } from "./ApprovalRuleDraft";
import { myRulesInOrder } from "./MyApprovalRules";

const MODE_LABELS = {
  ask: "approvalRules.mode.ask",
  auto: "approvalMode.auto.label",
  full: "approvalMode.full.label",
} as const;
const MODE_HINTS = {
  ask: "approvalRules.mode.askHint",
  auto: "approvalRules.mode.autoHint",
  full: "approvalRules.mode.fullHint",
} as const;
const SECTIONS = [
  { behavior: "ask", title: "approvalRules.section.ask", hint: "approvalRules.section.askHint" },
  { behavior: "allow", title: "approvalRules.section.allow", hint: "approvalRules.section.allowHint" },
  { behavior: "deny", title: "approvalRules.section.deny", hint: "approvalRules.section.denyHint" },
] as const;

function DefaultApprovalMode() {
  // D-20261208-051, D-20261208-054: a person-level default with three modes.
  // The server leaves each bot's explicit setting in place.
  const [mode, setMode] = useState<PersonApprovalMode | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    void api<{ mode: PersonApprovalMode | null }>("/api/approval-rules/default", { signal: controller.signal })
      .then((result) => setMode(result.mode))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(readableError(failure));
      });
    return () => controller.abort();
  }, []);

  async function save(next: PersonApprovalMode) {
    setBusy(true);
    setError(undefined);
    try {
      const result = await api<{ mode: PersonApprovalMode | null }>("/api/approval-rules/default", {
        method: "PUT", body: JSON.stringify({ mode: next }),
      });
      setMode(result.mode);
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsGroup groupId="approval-mode">
      <div data-approval-mode="" className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-3.5 py-3">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="text-[13px] text-ink">{t("approvalRules.mode.title")}</h3>
          {mode && <p className="text-[13px] text-ink-secondary">{t(MODE_HINTS[mode])}</p>}
        </div>
        <PillSelect value={mode ?? undefined} ariaLabel={t("approvalRules.mode.title")} disabled={mode === undefined || busy}
          emptyLabel={t(mode === undefined ? error ? "approvalRules.mode.unavailable" : "common.checking" : "approvalRules.mode.unset")}
          onChange={(next) => void save(next)}
          options={PERSON_APPROVAL_MODES.map((value) => ({ value, label: t(MODE_LABELS[value]) }))} />
        {error && <p role="alert" className="basis-full text-[13px] text-danger">{error}</p>}
      </div>
    </SettingsGroup>
  );
}

// M-20261208-100, M-20261208-101, D-20261208-053: show saved rules directly
// in Permissions, with Always refuse following Always ask and Allow without asking.
export function ApprovalRulesSections() {
  const headingId = useId();
  const store = useStoreOptional();
  const bots = store?.state.bots ?? [];
  const principal = store?.state.config?.viewer?.principalId?.toLowerCase();
  const ownBots = principal ? bots.filter((bot) => bot.ownerUserId?.toLowerCase() === principal) : bots;
  const [rules, setRules] = useState<OwnerRuleRow[]>();
  const [adding, setAdding] = useState<OwnerRuleRow["behavior"]>();
  const [removing, setRemoving] = useState<OwnerRuleRow>();
  const [error, setError] = useState<string>();
  const botName = (id: string) => botLabel(bots.find((bot) => bot.id === id)?.name ?? rules?.find((rule) => rule.botId === id)?.botName);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ rules: OwnerRuleRow[] }>("/api/approval-rules", { signal: controller.signal })
      .then((result) => setRules(result.rules))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(readableError(failure));
      });
    return () => controller.abort();
  }, []);

  async function remove(rule: OwnerRuleRow) {
    setError(undefined);
    try {
      // A JSON body lets the API use its existing security-key retry.
      await api(`/api/approval-rules/${encodeURIComponent(rule.id)}`, { method: "DELETE", body: "{}" });
      setRules((previous) => previous?.filter((row) => row.id !== rule.id));
    } catch (failure) {
      setError(t("botPanel.rules.error", { error: readableError(failure) }));
    }
  }

  function add(saved: OwnerRuleRow) {
    setRules((previous) => [...(previous ?? []).filter((row) => row.id !== saved.id), saved]);
    setAdding(undefined);
  }
  const ordered = myRulesInOrder(rules ?? [], botName);

  return (
    <div data-settings-card="security.rules" data-approval-rules-sections="" className="flex min-w-0 flex-col gap-5">
      <DefaultApprovalMode />
      {error && <SettingsNotice tone="danger">{error}</SettingsNotice>}
      {!error && !rules && <p className="px-3.5 text-[13px] text-ink-secondary" role="status">{t("common.checking")}</p>}
      {rules && SECTIONS.map(({ behavior, title, hint }) => {
        const rows = ordered.filter((rule) => rule.behavior === behavior);
        return (
          <section key={behavior} data-settings-group={`approval-rules-${behavior}`}
            aria-labelledby={`${headingId}-${behavior}`} className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3.5">
              <div className="min-w-0">
                <h3 id={`${headingId}-${behavior}`} className="text-[13px] text-ink-secondary">{t(title)}</h3>
                <p className="text-[13px] text-ink-tertiary">{t(hint)}</p>
              </div>
              <button type="button" data-add-rule={behavior} className={PILL} aria-expanded={adding === behavior}
                disabled={adding !== undefined} onClick={() => setAdding(behavior)}>{t("approvalRules.section.add")}</button>
            </div>
            {adding === behavior && <ApprovalRuleDraft key={behavior} behavior={behavior} bots={ownBots} onClose={() => setAdding(undefined)} onSaved={add} />}
            {rows.length > 0 && (
              <SettingsGroup groupId={`approval-rule-rows-${behavior}`}>
                <ul className="m-0 max-h-[340px] list-none overflow-y-auto p-0">
                  {rows.map((rule) => (
                    <li key={rule.id} data-my-rule-row={rule.behavior}
                      className="group/rule flex min-w-0 items-center gap-3 px-3.5 py-2.5 [&+li]:border-t [&+li]:border-border">
                      <div className="min-w-0 flex-1 break-words text-[13px] leading-[18px] text-ink">
                        {rule.description}
                        {rule.botId !== null && <span className="block text-ink-secondary">{botName(rule.botId)}</span>}
                      </div>
                      <button type="button" aria-label={t("botPanel.rules.remove")} title={t("botPanel.rules.remove")} onClick={() => setRemoving(rule)}
                        className="flex size-7 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-hover hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 opacity-0 focus-visible:opacity-100 group-hover/rule:opacity-100 touch:opacity-100">
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </SettingsGroup>
            )}
          </section>
        );
      })}
      <ConfirmDialog open={Boolean(removing)} title={t("botPanel.rules.removeTitle")} body={removing?.description ?? ""}
        confirmLabel={t("botPanel.rules.remove")} tone="danger" onCancel={() => setRemoving(undefined)}
        onConfirm={() => { if (removing) void remove(removing); setRemoving(undefined); }} />
    </div>
  );
}
