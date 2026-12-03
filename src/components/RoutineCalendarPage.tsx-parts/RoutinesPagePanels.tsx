// What the Routines page opens beside or over itself (moved out of
// RoutinesPageView.tsx so the page and its look inside My profile share it,
// #6181): the quick create popover, the editor of a new or copied routine or
// call, a call's details, and a routine's own page, the last three in the
// right detail panel (2026-11-01, no modals).
import type { ComponentType } from "react";

import { DetailPanel } from "@/components/DetailPanel";
import { RoutinePanelPage } from "@/components/bot-settings/RoutinePanelPage";
import { t } from "@/lib/i18n";
import type { Routine } from "@/lib/routines";
import type { EventSeed } from "./types";
import type { RoutinesPageModel } from "./useRoutinesPage";

/** Sibling pieces still declared in RoutineCalendarPage.tsx; passed in so no part imports the parent. */
export type RoutinesPanelsChrome = {
  QuickComposer: ComponentType<any>;
  EventEditor: ComponentType<any>;
  EventDetails: ComponentType<any>;
};

export function RoutinesPagePanels({ m, chrome }: { m: RoutinesPageModel; chrome: RoutinesPanelsChrome }) {
  const { QuickComposer, EventEditor, EventDetails } = chrome;
  const { onOpenRoom, state, dispatch, routinesOnly, setCalls, quick, setQuick, editor, setEditor, setSelected, visibleBots, loadCalls, liveSelected, duplicateRoutine, openRun, upsertCall } = m;
  return (
    <>
    {quick && <QuickComposer seed={quick} bots={visibleBots} routinesOnly={routinesOnly} onClose={() => setQuick(null)} onMore={(seed: EventSeed) => { setQuick(null); setSelected(null); setEditor(seed); }} onSavedRoutine={(routine: Routine) => dispatch({ type: "routinePatched", routine })} onSavedCall={upsertCall} />}
    {/* 2026-11-01 (no modals): new/copy editors and calendar calls share
        the right detail panel. An existing routine opens the same
        RoutinePanelPage as the bot chat (D-20261127-005). */}
    {editor && (
      <DetailPanel bare label={editor.routine || editor.call ? t("routineCalendar.editEventAria") : t("routineCalendar.createEventAria")} onClose={() => setEditor(null)} data-calendar-editor-panel="">
        <EventEditor key={`${editor.kind}:${editor.routine?.id ?? editor.call?.id ?? editor.copyOf?.id ?? "new"}`} seed={editor} bots={visibleBots} routinesOnly={routinesOnly} presentation="panel" onClose={() => setEditor(null)} onDismiss={() => { setEditor(null); setSelected(null); }} onDeleted={() => { setEditor(null); setSelected(null); }} onDuplicate={duplicateRoutine} onSavedCall={upsertCall} />
      </DetailPanel>
    )}
    {!editor && liveSelected?.kind === "call" && (
      <EventDetails
        key={`call:${liveSelected.id}`}
        item={liveSelected}
        bots={state.bots}
        onClose={() => setSelected(null)}
        onEdit={() => {
          setEditor({
            kind: "call",
            at: liveSelected.at,
            durationMinutes: liveSelected.call.durationMinutes,
            botIds: liveSelected.call.botIds,
            call: liveSelected.call,
          });
        }}
        onCallChanged={(id?: string) => { if (id) setCalls((current) => current.filter((call) => call.id !== id)); else void loadCalls(); }}
        onOpenRoom={onOpenRoom}
      />
    )}
    {!editor && liveSelected?.kind === "routine" && liveSelected.routine && (
      <DetailPanel bare label={t("routineCalendar.eventDetails")} onClose={() => setSelected(null)} data-routine-panel-page="">
        <RoutinePanelPage
          key={liveSelected.routine.id}
          routine={liveSelected.routine}
          bot={state.bots.find((bot) => bot.id === liveSelected.routine!.botId)}
          bots={state.bots}
          runs={state.routineRuns}
          lockedBotId={liveSelected.routine.botId}
          onOpenRun={openRun}
          onBack={() => setSelected(null)}
          onDismiss={() => setSelected(null)}
          onDeleted={() => setSelected(null)}
          onDuplicate={duplicateRoutine}
        />
      </DetailPanel>
    )}
    </>
  );
}
