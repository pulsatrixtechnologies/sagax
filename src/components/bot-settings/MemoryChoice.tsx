import { BookOpen, Circle, CircleCheck, Cloud, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { MEMORY_SETTINGS_IDS, MEMORY_SOURCE_IDS } from "@/lib/ui-layout/types";
import { api, ApiError, type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { UiMovableBlock, useUiCustomize, useUiZoneProps } from "../ui-customize";
import { PILL, SettingsIconTile } from "../SettingsPrimitives";
import { PaneSection } from "./PaneSection";

type Choice = { name: string | null; external: boolean; failed: boolean };

function useMemoryOrder(ids: readonly string[]) {
  const ui = useUiCustomize();
  const saved = useUiLayout();
  return orderedOf((ui.active ? ui.draft : saved).zones.botPage, ids);
}

export function MemoryBlocks({ toggle, choice, team }: { toggle: ReactNode; choice: ReactNode; team: ReactNode }) {
  const ids = useMemoryOrder(MEMORY_SETTINGS_IDS);
  const zone = useUiZoneProps("botPage");
  return (
    <div {...zone} data-memory-settings="" className="flex flex-col gap-5">
      {ids.map(id => (
        <UiMovableBlock key={id} zoneId="botPage" id={id} list={ids} nestedControls={id === "memory:choice"}
          label={t(id === "memory:toggle" ? "ui.customize.item.memory.toggle" : id === "memory:choice" ? "ui.customize.item.memory.choice" : "ui.customize.item.memory.team")}>
          {id === "memory:toggle" ? toggle : id === "memory:choice" ? choice : team}
        </UiMovableBlock>
      ))}
    </div>
  );
}

export function MemoryRows({ botName, choice, busy, choose, link }: {
  botName: string;
  choice: Choice;
  busy: boolean;
  choose: (external: boolean) => void;
  link: () => void;
}) {
  const ids = useMemoryOrder(MEMORY_SOURCE_IDS).filter(id => id !== "memory:retry" || choice.failed);
  const zone = useUiZoneProps("botPage");
  const title = t("botPanel.memory.source", { name: botName });
  if (!ids.length) return null;
  return (
    <PaneSection title={title} data-notebook="">
      <div {...zone} role="radiogroup" aria-label={title} className="-my-1 flex flex-col">
        {ids.map((id, index) => {
          const external = id === "memory:external";
          const selected = external === choice.external;
          const Icon = external ? Cloud : BookOpen;
          const label = t(external ? "ui.customize.item.memory.external" : id === "memory:retry" ? "ui.customize.item.memory.retry" : "ui.customize.item.memory.builtin");
          return (
            <UiMovableBlock key={id} zoneId="botPage" id={id} list={ids} label={label}>
              <div className={index ? "border-t border-hairline/50" : ""}>
                {id === "memory:retry" ? (
                  <div role="status" className="flex items-center gap-3 py-2 text-[13px] leading-[18px]">
                    <TriangleAlert aria-hidden size={18} className="shrink-0 text-danger" />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t("botPanel.memory.unavailable", { name: botName })}</span>
                    <button type="button" disabled={busy} className={PILL} onClick={() => choose(true)}>{label}</button>
                  </div>
                ) : external && !choice.name ? (
                  <div className="flex items-center justify-between gap-3 py-2">
                    <span className="text-[13px] text-ink-secondary">{t("botPanel.memory.unlinked")}</span>
                    <button type="button" className={PILL} onClick={link}>{t("botPanel.memory.link")}</button>
                  </div>
                ) : (
                  <button type="button" role="radio" aria-checked={selected} disabled={busy}
                    className="flex min-h-16 w-full items-center gap-3 rounded-lg py-2.5 text-left hover:bg-control/40 motion-safe:transition-colors"
                    onClick={() => { if (!selected || choice.failed) choose(external); }}>
                    <SettingsIconTile><Icon size={16} /></SettingsIconTile>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <span className="block text-[14px] font-medium leading-5 text-ink">{external ? choice.name : label}</span>
                      <span className="block text-[13px] leading-[18px] text-ink-secondary">
                        {external ? label : t("botPanel.memory.localNotes", { name: botName })}
                      </span>
                    </span>
                    {selected ? <CircleCheck aria-hidden size={20} className="shrink-0 text-accent" /> : <Circle aria-hidden size={20} className="shrink-0 text-ink-secondary" />}
                  </button>
                )}
              </div>
            </UiMovableBlock>
          );
        })}
      </div>
    </PaneSection>
  );
}

export function MemoryChoice({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = `/api/bots/${bot.id}/memory/source`;
  useEffect(() => {
    const controller = new AbortController();
    api<Choice>(path, { signal: controller.signal }).then(setChoice).catch(cause => {
      if (!controller.signal.aborted && !(cause instanceof ApiError && cause.status === 403)) setError(readableError(cause));
    });
    return () => controller.abort();
  }, [path]);
  const choose = async (external: boolean) => {
    setBusy(true);
    setError("");
    try {
      setChoice(await api<Choice>(path, { method: "PUT", body: JSON.stringify({ external }) }));
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {choice && <MemoryRows botName={bot.name} choice={choice} busy={busy} choose={choose}
        link={() => dispatch({ type: "togglePlugins", open: true, surface: "apps", botId: bot.id, focusApps: ["hindsight"] })} />}
      {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
    </>
  );
}
