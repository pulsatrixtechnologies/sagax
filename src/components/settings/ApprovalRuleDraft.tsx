import { useId, useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { botLabel } from "@/lib/human-label";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { api } from "@/state/store";
import { FIELD, PILL, PRIMARY_PILL, SettingsGroup } from "../SettingsPrimitives";
import type { OwnerRuleRow } from "../bot-settings/OwnerPermissionsCard";
import type { recognizeOwnerRule } from "../../../server/approvals/manual-owner-rule";

type Preview = ReturnType<typeof recognizeOwnerRule>;
type Rule = Required<Preview["draft"]>;
type Behavior = Rule["behavior"];
type Phase = "sentence" | "details" | "review";
const BEHAVIORS = ["ask", "allow", "deny"] as const;
const BEHAVIOR_LABELS = {
  ask: "botPanel.rules.ask",
  allow: "botPanel.rules.allow",
  deny: "botPanel.rules.deny",
} as const;
const behaviorLabel = (behavior: Behavior) => t(BEHAVIOR_LABELS[behavior]);

// The preview names the bot it matched. A phrase the person typed can
// differ from that name, and a bot missing from this screen's list used
// to be labeled from the phrase.
function confirmedBotName(
  botId: string | null,
  bots: ReadonlyArray<{ id: string; name: string }>,
  serverBot: { id: string; name: string } | undefined,
): string {
  if (botId === null) return t("botPanel.rules.allBots");
  const named = serverBot?.id === botId ? serverBot.name : undefined;
  return botLabel(named ?? bots.find((bot) => bot.id === botId)?.name);
}

// D-20261208-050: represent the server's recognized fields and require a
// separate, explicit confirmation of the exact payload that will be saved.
export function ApprovalRuleDraft({ behavior: initialBehavior, bots, onClose, onSaved, inline = false }: {
  behavior: Behavior;
  /** M-20261211-002: drawn inside its Exceptions card (no card of its own),
   * the sentence as the reference's inline field with a check and an X. */
  inline?: boolean;
  bots: ReadonlyArray<{ id: string; name: string }>;
  onClose: () => void;
  onSaved: (rule: OwnerRuleRow) => void;
}) {
  const id = useId();
  const [phase, setPhase] = useState<Phase>("sentence");
  const [sentence, setSentence] = useState("");
  const [behavior, setBehavior] = useState(initialBehavior);
  const [botId, setBotId] = useState<string | null | undefined>();
  const [tool, setTool] = useState("");
  const [target, setTarget] = useState<Rule["target"]>();
  const [argument, setArgument] = useState("");
  const [value, setValue] = useState("");
  const [scope, setScope] = useState<Preview["scope"]>();
  const [review, setReview] = useState<Rule>();
  const [serverBot, setServerBot] = useState<{ id: string; name: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function preview() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await api<Preview>("/api/approval-rules/preview", {
        method: "POST", body: JSON.stringify({ sentence: sentence.trim() }),
      });
      const draft = result.draft;
      setBehavior(draft.behavior ?? initialBehavior);
      setBotId(draft.botId);
      setServerBot(result.botName && draft.botId ? { id: draft.botId, name: result.botName } : undefined);
      setTool(draft.tool ?? "");
      setTarget(draft.target);
      setScope(result.scope);
      setArgument("");
      setValue("");
      if (draft.behavior && draft.botId !== undefined && draft.tool && draft.target) {
        setReview({ behavior: draft.behavior, botId: draft.botId, tool: draft.tool, target: draft.target });
        setPhase("review");
      } else {
        setPhase("details");
      }
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function reviewDetails() {
    if (botId === undefined || !tool.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      let selectedTool = tool.trim();
      let selectedTarget = target;
      if (selectedTarget?.kind !== "arguments") {
        const targetWords = selectedTarget ? "any target" : `${argument.trim()} \`${value.trim()}\``;
        const sentence = `tool ${selectedTool} on ${targetWords}`;
        const result = await api<Preview>("/api/approval-rules/preview", {
          method: "POST", body: JSON.stringify({ sentence }),
        });
        if (!result.draft.tool || result.draft.target?.kind !== (selectedTarget ? "any" : "arguments") || !result.scope) {
          setError(t("approvalRules.draft.invalidTarget"));
          return;
        }
        selectedTool = result.draft.tool;
        selectedTarget = result.draft.target;
        setScope(result.scope);
      }
      setReview({ behavior, botId, tool: selectedTool, target: selectedTarget });
      setPhase("review");
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function save(rule: Rule) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const { rule: saved } = await api<{ rule: OwnerRuleRow }>("/api/approval-rules", {
        method: "POST", body: JSON.stringify({ ...rule, confirmed: true }),
      });
      onSaved(saved);
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      setBusy(false);
    }
  }

  const targetLabel = (selected: Rule["target"], recognizedScope?: Preview["scope"]) =>
    selected.kind === "any" ? t("botPanel.rules.anyTarget")
      : Object.entries(recognizedScope ?? selected.values).map(([key, entry]) => `${key}: ${Array.isArray(entry) ? JSON.stringify(entry) : entry}`).join(" · ");
  const canReview = botId !== undefined && Boolean(tool.trim() && (target || (argument.trim() && value.trim())));

  const wrap = (form: ReactNode) => inline ? form : <SettingsGroup groupId="approval-rule-draft">{form}</SettingsGroup>;
  const inlineSentence = inline && phase === "sentence";
  const iconButton = "flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-40 motion-reduce:transition-none";
  return wrap(
      <form data-add-rule-form={inline ? "inline" : ""} className="flex min-w-0 flex-col gap-2.5 px-3.5 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || phase === "review") return;
          if (phase === "sentence" && sentence.trim()) void preview();
          if (phase === "details") void reviewDetails();
        }}>
        <label htmlFor={id} className={inlineSentence ? "sr-only" : "text-[13px] text-ink"}>{t("botPanel.rules.appliesTo")}</label>
        <div className="flex min-w-0 items-center gap-1.5">
          <input id={id} className={FIELD} autoFocus required maxLength={500} readOnly={phase !== "sentence" || busy}
            value={sentence} onChange={(event) => setSentence(event.target.value)}
            onKeyDown={(event) => { if (inlineSentence && event.key === "Escape") { event.preventDefault(); onClose(); } }} />
          {inlineSentence && <>
            <button type="submit" data-rule-preview="" className={iconButton} disabled={busy || !sentence.trim()} aria-label={t("approvalRules.draft.preview")} title={t("approvalRules.draft.preview")}><Check size={16} aria-hidden="true" /></button>
            <button type="button" className={iconButton} disabled={busy} onClick={onClose} aria-label={t("common.cancel")} title={t("common.cancel")}><X size={16} aria-hidden="true" /></button>
          </>}
        </div>
        {phase === "sentence" && <p className="text-[13px] text-ink-secondary">{t("approvalRules.draft.hint")}</p>}
        {phase === "details" && (
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-[13px]">{t("botPanel.rules.behavior")}
              <select className={FIELD} value={behavior} onChange={(event) => setBehavior(event.target.value as Behavior)}>
                {BEHAVIORS.map((entry) => <option key={entry} value={entry}>{behaviorLabel(entry)}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-[13px]">{t("approvalRules.draft.bots")}
              <select className={FIELD} required value={botId === undefined ? "" : botId === null ? "all" : `bot:${botId}`}
                onChange={(event) => setBotId(event.target.value === "all" ? null : event.target.value.slice(4) || undefined)}>
                <option value="">{t("approvalRules.draft.choose")}</option>
                <option value="all">{t("botPanel.rules.allBots")}</option>
                {bots.map((bot) => <option key={bot.id} value={`bot:${bot.id}`}>{botLabel(bot.name)}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-[13px]">{t("botAccess.tools.toolName")}
              <input className={FIELD} required maxLength={300} value={tool}
                onChange={(event) => { setTool(event.target.value); setTarget(undefined); setScope(undefined); }} />
            </label>
            {target?.kind === "arguments" ? (
              <p className="break-all text-[13px]">{t("approvalRules.draft.target")}: {targetLabel(target, scope)}</p>
            ) : (
              <label className="grid gap-1 text-[13px]">{t("approvalRules.draft.target")}
                <select className={FIELD} value={target?.kind ?? "arguments"}
                  onChange={(event) => { setScope(undefined); setTarget(event.target.value === "any" ? { kind: "any" } : undefined); }}>
                  <option value="arguments">{t("approvalRules.draft.argument")}</option>
                  <option value="any">{t("botPanel.rules.anyTarget")}</option>
                </select>
              </label>
            )}
            {!target && <>
              <label className="grid gap-1 text-[13px]">{t("approvalRules.draft.argument")}
                <input className={FIELD} required value={argument} onChange={(event) => setArgument(event.target.value)} placeholder="path" />
              </label>
              <label className="grid gap-1 text-[13px]">{t("approvalRules.draft.value")}
                <input className={FIELD} required maxLength={500} value={value} onChange={(event) => setValue(event.target.value)} />
              </label>
            </>}
          </div>
        )}
        {phase === "review" && review && (
          <dl className="grid gap-1 break-all text-[13px]" aria-live="polite">
            <div><dt className="inline text-ink-secondary">{t("botPanel.rules.behavior")}: </dt><dd className="inline">{behaviorLabel(review.behavior)}</dd></div>
            <div><dt className="inline text-ink-secondary">{t("botAccess.tools.toolName")}: </dt><dd className="inline">{review.tool}</dd></div>
            <div><dt className="inline text-ink-secondary">{t("approvalRules.draft.target")}: </dt><dd className="inline">{targetLabel(review.target, scope)}</dd></div>
            <div><dt className="inline text-ink-secondary">{t("approvalRules.draft.bots")}: </dt><dd className="inline">{confirmedBotName(review.botId, bots, serverBot)}</dd></div>
          </dl>
        )}
        {error && <p role="alert" className="text-[13px] text-danger">{t("botPanel.rules.error", { error })}</p>}
        {!inlineSentence && <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={PILL} disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
          {phase !== "sentence" && <button type="button" className={PILL} disabled={busy}
            onClick={() => { setError(undefined); setPhase("sentence"); }}>{t("approvalRules.draft.edit")}</button>}
          {phase === "review" && review ? (
            <button type="button" data-rule-confirm="" className={PRIMARY_PILL} disabled={busy}
              onClick={() => void save(review)}>{t("approval.label.confirmRuleChange")}</button>
          ) : (
            <button type="submit" className={PRIMARY_PILL} disabled={busy || (phase === "sentence" ? !sentence.trim() : !canReview)}>
              {t("approvalRules.draft.preview")}
            </button>
          )}
        </div>}
      </form>
  );
}
