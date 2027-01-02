import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useEffect, useId, useState } from "react";
import { Check, Minus, Pause, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { botLabel } from "@/lib/human-label";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { api, type ConfigStatus, useStoreOptional } from "@/state/store";
import { PERSON_APPROVAL_MODES, type PersonApprovalMode } from "../../../shared/approval-mode";
import { ConfirmDialog } from "../ConfirmDialog";
import { PillSelect, SettingsGroup, SettingsNotice } from "../SettingsPrimitives";
import type { OwnerRuleRow } from "../bot-settings/OwnerPermissionsCard";
import { ApprovalRuleDraft } from "./ApprovalRuleDraft";
import { myRulesInOrder } from "./MyApprovalRules";
import { OutsideRuleSwitch } from "./OutsideRuleSwitch";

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
// M-20261211-002, D-20261211-004: the reference's Exceptions, one card each:
// Ask first (orange pause), Never ask (green check), then Sagax's Always
// refuse (red), with the same rules as before (same data, new look).
const SECTIONS = [
  { behavior: "ask", title: "approvalRules.card.ask", hint: "approvalRules.section.askHint", dot: "bg-warning", Glyph: Pause },
  { behavior: "allow", title: "approvalRules.card.allow", hint: "approvalRules.section.allowHint", dot: "bg-success", Glyph: Check },
  { behavior: "deny", title: "approvalRules.section.deny", hint: "approvalRules.section.denyHint", dot: "bg-danger", Glyph: Minus },
] as const;

/** The mode that applies while the person chose none: the server's own rule for
 * a new bot (newBotApprovalMode, server/index.ts), read from what it tells its
 * clients. Undefined while that is not known. */
export function unsetApprovalMode(config: (Pick<ConfigStatus, "newBotDefaults"> & { membership?: { pairingCodes: boolean }; signIn?: object }) | null | undefined): PersonApprovalMode | undefined {
  if (!config?.membership) return undefined;
  // pairing codes: a server of one person's own, neither hosted nor linked to an organization
  if (config.membership.pairingCodes) return "full";
  // an organization's server has no sign-in list of its own
  if (!config.signIn) return config.newBotDefaults?.profile?.approvalMode === "ask" ? "ask" : "auto";
  return "ask";
}

function DefaultApprovalMode() {
  const config = useStoreOptional()?.state.config;
  const rows = useInterfaceLayout().settingsChoices === "rows";
  const name = useId();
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

  const applied = mode === null ? unsetApprovalMode(config) : undefined;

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
    <SettingsGroup title={t("approvalRules.mode.title")} groupId="approval-mode">
      <div data-approval-mode="" className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-3.5 py-3">
        {rows ? (
          <fieldset className="min-w-0 w-full" disabled={mode === undefined} aria-disabled={busy} aria-busy={busy}>
            <legend className="text-[13px] text-ink">{t("approvalRules.mode.row")}</legend>
            {mode == null && !applied && <p role="status" className="text-[13px] text-ink-secondary">
              {t(mode === null ? "approvalRules.mode.unset" : error ? "approvalRules.mode.unavailable" : "common.checking")}
            </p>}
            {PERSON_APPROVAL_MODES.map((value, index) => (
              <label key={value} className="flex min-h-[65px] cursor-pointer items-center gap-3 border-t border-border px-3 py-2 first-of-type:border-t-0 hover:bg-hover active:bg-selected has-disabled:cursor-default has-focus-visible:ring-2 has-focus-visible:ring-focus">
                <input type="radio" className="sr-only" name={name} value={value} checked={mode === value}
                  aria-label={t(MODE_LABELS[value])} aria-describedby={applied === value ? `${name}applied ${name}${value}` : name + value}
                  onChange={() => { if (!busy) void save(value); }}
                  onKeyDown={event => {
                    // Native radio arrows would immediately grant the highlighted mode.
                    const { key, currentTarget } = event;
                    if (key === "Enter") {
                      event.preventDefault();
                      if (!busy) currentTarget.click();
                      return;
                    }
                    const step = key === "ArrowUp" || key === "ArrowLeft" ? -1
                      : key === "ArrowDown" || key === "ArrowRight" ? 1 : 0;
                    // Escape is left to Settings, which closes.
                    if (!step) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const choices = currentTarget.closest("fieldset")!.querySelectorAll("input");
                    choices[(index + step + choices.length) % choices.length]?.focus();
                  }} />
                <span className="flex-1 text-[14px] text-ink">
                  {t(MODE_LABELS[value])}
                  {applied === value && <span id={`${name}applied`} className="text-ink-secondary"> · {t("model.defaultTag")}</span>}
                  <span id={name + value} className="block text-[13px] text-ink-secondary">{t(MODE_HINTS[value])}</span>
                </span>
                {mode === value && <Check aria-hidden="true" size={18} className="shrink-0 text-accent-text" />}
                {/* nothing chosen yet: a quiet check on the one that applies */}
                {applied === value && <Check data-mode-applied="" aria-hidden="true" size={18} className="shrink-0 text-ink-tertiary" />}
              </label>
            ))}
          </fieldset>
        ) : <>
          <div className="min-w-0 flex-1 basis-48">
            <h4 className="text-[13px] text-ink">{t("approvalRules.mode.row")}</h4>
            {(mode ?? applied) && <p className="text-[13px] text-ink-secondary">{t(MODE_HINTS[(mode ?? applied)!])}</p>}
          </div>
          <PillSelect value={mode ?? undefined} ariaLabel={t("approvalRules.mode.title")} disabled={mode === undefined || busy}
            // #10232: the closed pill must not sit empty: it names the mode that applies, else says no default is chosen.
            placeholder={applied ? `${t(MODE_LABELS[applied])} · ${t("model.defaultTag")}` : t(mode === undefined ? error ? "approvalRules.mode.unavailable" : "common.checking" : "approvalRules.mode.unset")}
            emptyLabel={t(mode === undefined ? error ? "approvalRules.mode.unavailable" : "common.checking" : "approvalRules.mode.unset")}
            onChange={(next) => void save(next)}
            options={PERSON_APPROVAL_MODES.map((value) => ({ value, label: t(MODE_LABELS[value]) }))} />
        </>}
        {error && <p role="alert" className="basis-full text-[13px] text-danger">{error}</p>}
      </div>
    </SettingsGroup>
  );
}

// M-20261208-100, M-20261208-101, D-20261208-053: show saved rules directly
// in Permissions, with Always refuse following Always ask and Allow without asking.
export function ApprovalRulesSections() {
  const inlineAdd = useInterfaceLayout().settingsChoices === "rows";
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

  const exceptions = (<>
      {error && <SettingsNotice tone="danger">{error}</SettingsNotice>}
      {!error && !rules && <p className="px-3.5 text-[13px] text-ink-secondary" role="status">{t("common.checking")}</p>}
      {rules && (
        <section aria-labelledby={`${headingId}-exceptions`} data-settings-group="approval-exceptions" className="flex min-w-0 flex-col gap-2">
          <h3 id={`${headingId}-exceptions`} className="px-3.5 text-[13px] leading-[18px] text-ink-secondary">{t("settings.permissions.exceptions")}</h3>
          <div className="flex min-w-0 flex-col gap-3">
            {SECTIONS.map(({ behavior, title, hint, dot, Glyph }) => {
              const rows = ordered.filter((rule) => rule.behavior === behavior);
              return (
                <SettingsGroup key={behavior} groupId={`approval-rules-${behavior}`}>
                  <div data-exception-head={behavior} className={cn("flex min-w-0 items-center gap-3 px-3.5 py-3", inlineAdd && "flex-wrap")}>
                    {!inlineAdd && <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full text-app ${dot}`}>
                      <Glyph size={11} strokeWidth={3} />
                    </span>}
                    <div className={cn("min-w-0", inlineAdd && "flex-1 basis-[240px]")}>
                      <h4 id={`${headingId}-${behavior}`} className="text-[14px] leading-5 text-ink">{t(title)}</h4>
                      <p className="text-[13px] leading-[18px] text-ink-secondary">{t(hint)}</p>
                    </div>
                    {inlineAdd && adding !== behavior && (
                      <button type="button" aria-describedby={`${headingId}-${behavior}`} data-add-rule={behavior} aria-expanded={false} disabled={adding !== undefined}
                        onClick={() => setAdding(behavior)} className="ui-button ml-auto min-h-11 shrink-0 disabled:opacity-50 md:min-h-0">
                        {t("approvalRules.section.add")}
                      </button>
                    )}
                  </div>
                  {rows.length > 0 && (
                    <ul aria-labelledby={`${headingId}-${behavior}`} className="m-0 max-h-[340px] list-none overflow-y-auto p-0">
                      {rows.map((rule) => (
                        <li key={rule.id} data-my-rule-row={rule.behavior}
                          className="group/rule flex min-w-0 items-center gap-3 px-3.5 py-2.5 [&+li]:border-t [&+li]:border-[var(--settings-card-line)]">
                          <div className="min-w-0 flex-1 break-words text-[13px] leading-[18px] text-ink">
                            {rule.description}
                            {rule.botId !== null && <span className="block text-ink-secondary">{botName(rule.botId)}</span>}
                            <OutsideRuleSwitch rule={rule} onError={setError}
                              onSaved={(saved) => setRules((previous) => previous?.map((row) => (row.id === rule.id ? { ...saved, botName: row.botName } : row)))} />
                          </div>
                          <button type="button" aria-label={t("botPanel.rules.remove")} title={t("botPanel.rules.remove")} onClick={() => setRemoving(rule)}
                            className="flex size-7 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-hover hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 opacity-0 focus-visible:opacity-100 group-hover/rule:opacity-100 touch:opacity-100">
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {adding === behavior
                    ? <ApprovalRuleDraft key={behavior} inline behavior={behavior} bots={ownBots} onClose={() => setAdding(undefined)} onSaved={add} />
                    : !inlineAdd && (
                      <div className="px-1.5 py-1">
                        <button type="button" data-add-rule={behavior} aria-expanded={false} disabled={adding !== undefined} onClick={() => setAdding(behavior)}
                          className="flex min-h-[44px] items-center gap-2 rounded-full px-2 text-[14px] leading-5 text-ink transition-colors hover:bg-ink/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:text-ink-tertiary disabled:hover:bg-transparent motion-reduce:transition-none md:min-h-9">
                          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                          {t("approvalRules.section.add")}
                        </button>
                      </div>
                    )}
                </SettingsGroup>
              );
            })}
          </div>
        </section>
      )}
  </>);
  return (
    <div data-settings-card="security.rules" data-approval-rules-sections="" className="flex min-w-0 flex-col gap-3">
      {inlineAdd ? <SettingsChoiceBlocks zoneId="reviewChoices" items={{
        reviewMode: <DefaultApprovalMode />, exceptions,
      }} /> : <><DefaultApprovalMode />{exceptions}</>}
      <ConfirmDialog open={Boolean(removing)} title={t("botPanel.rules.removeTitle")} body={removing?.description ?? ""}
        confirmLabel={t("botPanel.rules.remove")} tone="danger" onCancel={() => setRemoving(undefined)}
        onConfirm={() => { if (removing) void remove(removing); setRemoving(undefined); }} />
    </div>
  );
}
