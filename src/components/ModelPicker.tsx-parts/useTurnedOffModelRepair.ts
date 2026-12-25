// A turned-off pick is repaired when the menu opens, as the server repairs
// it (applyModelSwitches): Auto, starting on the same engine when it can; a
// thread with its own model goes back to the bot's. The menu says so.
import { useEffect, useState, type Dispatch } from "react";
import type { Action, Bot, InstanceInfo, ModelSelection } from "@/state/store";
import { t } from "@/lib/i18n";
import { modelLabel, modelSelectionForPick, saveViewerChoice } from "./helpers";

/** The line the menu shows after a repair, or null when nothing moved. */
export function useTurnedOffModelRepair(opts: {
  menu: boolean;
  locked: boolean;
  excluded: boolean;
  selectedOff: boolean;
  follows: boolean | undefined;
  botModelOff: boolean;
  replacement: ModelSelection | undefined;
  selectable: readonly InstanceInfo[];
  onChoose: ((pick: { instanceId?: string; model: string }) => void) | undefined;
  viewerLocal: boolean;
  dispatch: Dispatch<Action>;
  bot: Bot;
  threadId: string | undefined;
  savedSelection: ModelSelection;
  active: InstanceInfo | undefined;
  profile: Bot;
}): string | null {
  const {
    menu, locked, excluded, selectedOff, follows, botModelOff, replacement, selectable,
    onChoose, viewerLocal, dispatch, bot, threadId, savedSelection, active, profile,
  } = opts;
  const [movedLine, setMovedLine] = useState<string | null>(null);
  const [repaired] = useState(() => ({ key: null as string | null }));
  const replacementInstance = selectable.find((instance) => instance.instanceId === replacement?.instanceId);
  const replacementModel = replacement?.model;
  useEffect(() => {
    if (!menu) {
      repaired.key = null;
      setMovedLine(null);
      return;
    }
    const key = `${savedSelection.instanceId}/${savedSelection.model}`;
    if (locked || !excluded || repaired.key === key) return;
    const own = !onChoose && !viewerLocal;
    const toBot = own && follows === false && !botModelOff;
    if (own && bot.busy) return;
    if (!toBot && (!replacementInstance || !replacementModel)) return;
    repaired.key = key;
    // only a model that was turned off is called that (not one this picker refuses)
    const said = (line: "auto" | "autoViewer" | "follow" | "picked", next = "") => {
      if (selectedOff) setMovedLine(t(`model.turnedOff.${line}`, { model: modelLabel(active, savedSelection.model), next }));
    };
    if (toBot) {
      dispatch({ type: "setModel", botId: bot.id, threadId: threadId ?? bot.threadId, selection: profile.modelSelection });
      said("follow");
    } else if (onChoose) {
      onChoose({ instanceId: replacementInstance!.instanceId, model: replacementModel! });
      said("picked", modelLabel(replacementInstance, replacementModel!));
    } else if (viewerLocal) {
      saveViewerChoice(dispatch, bot.id, { mode: "auto", model: null });
      said("autoViewer");
    } else {
      dispatch({
        type: "setModel", botId: bot.id, threadId: threadId ?? bot.threadId, updateBotDefault: true,
        selection: { ...modelSelectionForPick(savedSelection, replacementInstance!, replacementModel!), auto: true },
      });
      said("auto");
    }
  }, [menu, locked, excluded, selectedOff, follows, botModelOff, replacementInstance, replacementModel, onChoose, viewerLocal, dispatch, bot.id, bot.busy, bot.threadId, threadId, savedSelection, active, profile.modelSelection, repaired]);
  return movedLine;
}
