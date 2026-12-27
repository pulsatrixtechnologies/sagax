// The two "Always allow" answers of a pending approval card, split out of
// PendingApproval.tsx unchanged: same words, same classes, same clicks.
import { useState } from "react";
import { api, type Bot, type Message } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { parseRecipientEntry } from "../../../shared/allowed-recipients";
import { customRuleError } from "../bot-settings/CustomRulesCard";

/** "Toujours permettre" on a send card: the recipients join this bot's
 * allowed list, then this request is allowed once. The list screen is not
 * redrawn here. */
export function AlwaysAllowRecipients({ bot, keys, className, onStart, onSaved, onFailed }: {
  bot: Pick<Bot, "id" | "name" | "allowedRecipients">;
  keys: string[];
  className: string;
  onStart?: () => boolean;
  onSaved: () => void;
  onFailed?: () => void;
}) {
  const dispatch = useStoreDispatch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bots = useStoreSelector(state => state?.bots) ?? [];
  const names = keys.map((key) => {
    const entry = parseRecipientEntry(key);
    if (!entry) return key;
    if (entry.kind !== "bot") return entry.value;
    return bots.find((candidate) => candidate.id === entry.value)?.name ?? t("botPanel.recipients.deletedBot");
  }).join(", ");
  return (
    <>
      <button
        type="button"
        disabled={busy}
        title={t("approval.recipients.alwaysHint", { names })}
        className={cn(className, "disabled:opacity-40")}
        data-always-allow=""
        data-always-allow-recipient=""
        onClick={() => {
          if (onStart?.() === false) return;
          const current = bot.allowedRecipients ?? [];
          const next = [...current];
          for (const key of keys) if (!next.includes(key)) next.push(key);
          if (next.length === current.length) {
            onSaved();
            return;
          }
          setBusy(true);
          setError(null);
          void api<{ bot: Bot }>(`/api/bots/${encodeURIComponent(bot.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ allowedRecipients: next }),
          })
            .then((response) => {
              dispatch({ type: "botPatched", bot: response.bot });
              onSaved();
            })
            .catch((failure: unknown) => { onFailed?.(); setError(readableError(failure)); })
            .finally(() => setBusy(false));
        }}
      >
        {t("approval.action.alwaysAllow")}
      </button>
      {error && <div role="alert" className="order-last w-full basis-full text-[12px] text-danger">{error}</div>}
    </>
  );
}

/** "Always allow" for a card whose rule is the person's own words (a custom
 * rule the server proposed, 2026-10-16): one click saves it for this bot,
 * as proposed, then answers this request. No editor on the card
 * (2026-10-20): the rule can be changed in Settings > Security. */
export function AlwaysAllowCandidate({ candidate, bot, threadId, requestId, className, onStart, onSaved, onFailed }: {
  candidate: NonNullable<NonNullable<Message["card"]>["customRuleCandidate"]>;
  bot: Pick<Bot, "id" | "name" | "allowedRecipients">;
  threadId: string;
  requestId: string;
  className: string;
  onStart?: () => boolean;
  onSaved: () => void;
  onFailed?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        title={t("customRules.alwaysAllowThisHint", { name: bot.name })}
        className={cn(className, "disabled:opacity-40")}
        data-always-allow=""
        onClick={() => {
          if (onStart?.() === false) return;
          setBusy(true);
          setError(null);
          void api("/api/custom-rules", {
            method: "POST",
            body: JSON.stringify({ when: candidate.when, behavior: "allow", botId: bot.id, riskScope: candidate.risks, fromCard: { threadId, requestId } }),
          })
            .then(() => onSaved())
            .catch((failure: unknown) => { onFailed?.(); setError(customRuleError(failure)); })
            .finally(() => setBusy(false));
        }}
      >
        {t("approval.action.alwaysAllow")}
      </button>
      {error && <div role="alert" className="order-last w-full basis-full text-[12px] text-danger">{error}</div>}
    </>
  );
}