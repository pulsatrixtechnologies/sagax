// What this computer keeps of the bot, offline (#6579): its soul, its
// rules, the memory head, its skills and its model, with the date the
// copy was saved and its hash. Read-only: the copy follows the bot, the
// server refreshes it on the read (server/routes/bot-offline-brief.ts).
// A server without the route yet (an older one) stays quiet, like the
// background brief card.
import { useCallback, useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import { routeMissingOnServer } from "@/lib/server-route";
import { readableError } from "@/lib/plain-error";
import { PANE_CARD, PaneSection } from "./PaneSection";
import { useBotEditor } from "./BotEditorContext";

interface OfflineBriefFacts {
  soul?: string;
  rules?: string;
  memory?: string;
  skills?: string[];
  model?: string | null;
}

interface StoredOfflineBrief {
  savedAt: number;
  hash: string;
  brief: OfflineBriefFacts;
}

/** One label/value row of the card. */
function BriefRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1">
      <span className="text-[12.5px] text-ink-secondary">{label}</span>
      <span className={mono ? "truncate font-mono text-[12px] text-ink" : "truncate text-[13px] text-ink"} title={value}>{value}</span>
    </div>
  );
}

export function offlineBriefLines(stored: StoredOfflineBrief | null): Array<[string, string]> {
  if (!stored) return [];
  const brief = stored.brief;
  const carried = brief.soul?.trim() ? t("botSettings.offlineBrief.carried") : t("botSettings.offlineBrief.none");
  const rules = brief.rules?.trim() ? t("botSettings.offlineBrief.carried") : t("botSettings.offlineBrief.none");
  const memoryLines = brief.memory?.split("\n").filter((line) => line.trim()).length ?? 0;
  const memory = memoryLines ? t("botSettings.offlineBrief.memoryLines", { count: String(memoryLines) }) : t("botSettings.offlineBrief.none");
  return [
    [t("botSettings.offlineBrief.soul"), carried],
    [t("botSettings.offlineBrief.rules"), rules],
    [t("botSettings.offlineBrief.memory"), memory],
    [t("botSettings.offlineBrief.skills"), brief.skills?.length ? brief.skills.join(", ") : t("botSettings.offlineBrief.none")],
    [t("botSettings.offlineBrief.model"), brief.model ?? t("botSettings.offlineBrief.none")],
    [t("botSettings.offlineBrief.saved"), new Date(stored.savedAt).toLocaleString()],
    [t("botSettings.offlineBrief.hash"), stored.hash],
  ];
}

export function OfflineBriefCard({ botId }: { botId: string }) {
  const { request: api } = useBotEditor();
  const [stored, setStored] = useState<StoredOfflineBrief | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    try {
      setStored(await api(`/api/bots/${botId}/offline-brief`) as StoredOfflineBrief);
      setError(null);
      setMissing(false);
    } catch (err) {
      if (routeMissingOnServer(err)) { setMissing(true); return; }
      setError(readableError(err));
    }
  }, [api, botId]);

  useEffect(() => { void load(); }, [load]);

  if (missing) return null;
  const lines = offlineBriefLines(stored);
  return (
    <PaneSection title={t("botSettings.offlineBrief.title")}>
      <div className={PANE_CARD}>
        {error && <p className="py-1 text-[12.5px] text-ink-secondary">{error}</p>}
        {!error && !stored && <p className="py-1 text-[12.5px] text-ink-secondary">{t("botPanel.loading")}</p>}
        {lines.map(([label, value], index) => (
          <BriefRow key={label} label={label} value={value} mono={index === lines.length - 1} />
        ))}
      </div>
    </PaneSection>
  );
}
