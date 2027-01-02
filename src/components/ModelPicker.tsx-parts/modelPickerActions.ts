import { pageZoom } from "@/lib/popover-placement";
import type { MutableRefObject, RefObject } from "react";
import { isDesktopModelId, localRowUnavailable } from "@/lib/local-models";
import { batchModelActions } from "@/lib/batch-bot-model";
import type { Bot, InstanceInfo, ModelSelection, useStore } from "@/state/store";
import type { EffortLevel } from "../../../shared/wire";
import { modeOfSelection, selectionForMode, type ModelMode } from "../../../shared/model-mode";
import { MENU_WIDTH as BASE_MENU_WIDTH, modelSelectionForPick, saveViewerChoice } from "./helpers";
import { windowOnlyMenuPlace } from "./ModelPickerMenu";

type Store = ReturnType<typeof useStore>;

/** The height the five modes, the Effort row and the moved line take together. */
const MENU_ROOM_NEEDED = 340;

export interface ModelPickerActionsCtx {
  /** The latest state, read when a handler runs (#3624: the picker does not
   * subscribe to every bot). */
  getState: () => Pick<Store["state"], "bots">;
  dispatch: Store["dispatch"];
  bot: Bot;
  choose?: { onPick: (pick: { instanceId?: string; model: string }) => void };
  threadId?: string;
  alsoApplyTo?: readonly string[];
  viewerLocal: boolean;
  selection: ModelSelection;
  autoOn: boolean;
  busyUpdatesBotDefault: boolean;
  notAllowed: (instance: InstanceInfo) => boolean;
  closeAll: () => void;
  /** After a pick that changed this bot's model or mode: a layout whose box
   * opens a new conversation on a model change gives it (#8701). */
  afterChange?: () => void;
}

/** The pick / effort / auto handlers of ModelPicker (plain closures, no hooks). */
export function makeModelPickerActions(ctx: ModelPickerActionsCtx) {
  const { getState, dispatch, bot, choose, threadId, alsoApplyTo, viewerLocal, selection, busyUpdatesBotDefault, notAllowed, closeAll, afterChange } = ctx;
  const applyToOthers = (next: ModelSelection) => {
    if (!alsoApplyTo?.length) return;
    const others = alsoApplyTo.flatMap((id) => {
      if (id === bot.id) return [];
      const candidate = getState().bots.find((item) => item.id === id);
      return candidate ? [{ id: candidate.id, threadId: candidate.threadId, busy: candidate.busy }] : [];
    });
    for (const action of batchModelActions(others, next)) dispatch(action);
  };

  const pick = (instance: InstanceInfo, model: string, keepOpen = false, pinAccount = false) => {
    if (choose) {
      if (instance.policy || notAllowed(instance)) return;
      choose.onPick({ instanceId: instance.instanceId, model });
      closeAll();
      return;
    }
    if ((bot.busy && !alsoApplyTo?.length) || instance.policy || notAllowed(instance)) return;
    const localRow = instance.models.options.find((option) => option.id === model && (option.local || isDesktopModelId(option.id)));
    if (localRow && localRowUnavailable(instance.driverKind, model, localRow.anthropic)) return;
    if (viewerLocal && !alsoApplyTo?.length) {
      // A model picked by hand replaces a mode this person had chosen.
      saveViewerChoice(dispatch, bot.id, { model: { instanceId: instance.instanceId, model }, mode: null });
      if (!keepOpen) closeAll();
      // the same rule as the shared pick below: the same model again, with
      // no mode to replace, changes nothing
      const changed = instance.instanceId !== selection.instanceId || model !== selection.model || modeOfSelection(selection) !== null;
      if (changed) afterChange?.();
      return;
    }
    const picked = modelSelectionForPick(selection, instance, model);
    // #5014: the Account line's choice stays; any other pick leaves it to the strategy
    const next: ModelSelection = pinAccount ? { ...picked, accountPinned: true } : picked;
    if (!bot.busy && !viewerLocal) {
      dispatch({
        type: "setModel",
        botId: bot.id,
        threadId: threadId ?? bot.threadId,
        updateBotDefault: true,
        selection: next,
      });
    }
    applyToOthers(next);
    if (!keepOpen) closeAll();
    // another model, or a model picked over Auto or a mode: the same model again changes nothing
    const moved = next.instanceId !== selection.instanceId || next.model !== selection.model || modeOfSelection(selection) !== null;
    if (!bot.busy && moved) afterChange?.();
  };

  const setEffort = (effort: EffortLevel | undefined) => {
    if (viewerLocal && !alsoApplyTo?.length) {
      saveViewerChoice(dispatch, bot.id, { effort: effort ?? null });
      return;
    }
    const { variant: _variant, ...rest } = selection;
    const next = { ...rest, ...(effort ? { effort } : { effort: undefined }) };
    if (!viewerLocal) {
      const updateBotDefault = bot.busy ? busyUpdatesBotDefault : Boolean(threadId);
      dispatch({ type: "setModel", botId: bot.id, threadId, ...(updateBotDefault ? { updateBotDefault: true } : {}), selection: next });
    }
    applyToOthers(next);
  };

  const chooseAuto = () => {
    if ((bot.busy && !alsoApplyTo?.length) || (viewerLocal && !alsoApplyTo?.length)) return;
    closeAll();
    // plain Auto, not one of the composer modes (#4900), which also ride the Auto flag
    const plainAuto = modeOfSelection(selection) === "auto";
    if (plainAuto && !alsoApplyTo?.length) return;
    const next = selectionForMode(selection, "auto");
    if (!bot.busy && !viewerLocal && !plainAuto) {
      dispatch({
        type: "setModel",
        botId: bot.id,
        threadId: threadId ?? bot.threadId,
        updateBotDefault: true,
        selection: next,
      });
    }
    applyToOthers(next);
    if (!bot.busy && !plainAuto) afterChange?.();
  };

  /** A mode. Like a model pick it writes the bot's choice for every thread,
   * and the same choice on the other bots named with it. On a shared bot it
   * stores this person's mode, not the owner's. */
  const chooseMode = (mode: ModelMode) => {
    if (choose) return;
    if (bot.busy && !alsoApplyTo?.length) return;
    const same = modeOfSelection(selection) === mode;
    if (same && !alsoApplyTo?.length && !viewerLocal) {
      closeAll();
      return;
    }
    closeAll();
    const next = selectionForMode(selection, mode);
    if (viewerLocal && !alsoApplyTo?.length) {
      saveViewerChoice(dispatch, bot.id, { mode, model: null });
      if (!same) afterChange?.();
      return;
    }
    if (!bot.busy && !viewerLocal && !same) {
      dispatch({
        type: "setModel",
        botId: bot.id,
        threadId: threadId ?? bot.threadId,
        updateBotDefault: true,
        selection: next,
      });
    }
    applyToOthers(next);
    if (!bot.busy && !same) afterChange?.();
  };

  const setAutoOptimize = (autoOptimize: "intelligence" | "balance" | "cost") => {
    if ((bot.busy && !alsoApplyTo?.length) || (viewerLocal && !alsoApplyTo?.length)) return;
    // Optimize belongs to plain Auto: choosing it leaves a composer mode (#4900)
    const next = { ...selectionForMode(selection, "auto"), autoOptimize };
    if (!bot.busy && !viewerLocal) {
      dispatch({
        type: "setModel",
        botId: bot.id,
        threadId: threadId ?? bot.threadId,
        updateBotDefault: true,
        selection: next,
      });
    }
    applyToOthers(next);
  };
  return { pick, setEffort, chooseAuto, chooseMode, setAutoOptimize };
}

export interface MenuToggleCtx {
  locked: boolean;
  menu: boolean;
  closeMenu: () => void;
  anchorRef: MutableRefObject<HTMLElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  setMenuDoneCall: (call: { call: () => void } | null) => void;
  setMenuAt: (at: { left?: number; right?: number; top?: number; bottom?: number } | null) => void;
  setMenu: (open: boolean) => void;
  headless: boolean;
  windowOnly: boolean;
  fallbackAnchor?: () => HTMLElement | null;
  /** The width of the menu that opens (the chat bar's mode menu is narrower than the model menu). */
  width?: number;
}

/** Opens or closes the model menu and places it next to its anchor. */
export function makeToggleMenu(ctx: MenuToggleCtx) {
  const { locked, menu, closeMenu, anchorRef, triggerRef, setMenuDoneCall, setMenuAt, setMenu, headless, windowOnly, fallbackAnchor } = ctx;
  return (anchor: HTMLElement | null = null, onDone?: () => void) => {
    if (locked) return;
    if (menu) {
      closeMenu();
      return;
    }
    const MENU_WIDTH = ctx.width ?? BASE_MENU_WIDTH;
    anchorRef.current = anchor;
    setMenuDoneCall(onDone ? { call: onDone } : null);
    const box = anchor ? (anchor.closest<HTMLElement>('[role="menu"]') ?? anchor) : null;
    // The menu's offsets are CSS pixels inside the page's zoom; the
    // rectangles and the window are not.
    const from = anchor ?? (headless ? fallbackAnchor?.() : triggerRef.current);
    const zoom = from ? pageZoom(from) : 1;
    const local = (r: DOMRect) => ({ left: r.left / zoom, right: r.right / zoom, top: r.top / zoom, bottom: r.bottom / zoom });
    const rect = from ? local(from.getBoundingClientRect()) : undefined;
    const view = { width: window.innerWidth / zoom, height: window.innerHeight / zoom };
    if (rect && typeof window.innerWidth === "number") {
      if (anchor && box) {
        // #5422: open beside the + menu at the row's top, never at the window's top left
        const menuBox = local(box.getBoundingClientRect());
        const left = Math.max(8, Math.min(menuBox.right + 6, view.width - MENU_WIDTH - 8));
        const top = Math.max(8, Math.min(rect.top, view.height - 120));
        // Near the bottom, grow upward beside the row so all modes can fit.
        if (rect.top > view.height / 2) {
          setMenuAt({ left, bottom: Math.max(8, view.height - rect.bottom) });
        } else {
          setMenuAt({ left, top });
        }
      } else if (windowOnly) {
        setMenuAt(windowOnlyMenuPlace());
      } else if (headless) {
        setMenuAt({ left: Math.max(8, Math.min(rect?.left ?? 24, view.width - MENU_WIDTH - 8)), bottom: Math.max(8, view.height - (rect?.top ?? 80) + 6) });
      } else {
        const right = Math.max(8, Math.min(view.width - rect.right, view.width - MENU_WIDTH - 8));
        // A chip near the top (bot settings) has too little room above for the
        // modes and the line saying what changed: open under it instead.
        const above = rect.top - 14;
        if (above < MENU_ROOM_NEEDED && view.height - rect.bottom - 14 > above) setMenuAt({ right, top: rect.bottom + 6 });
        else setMenuAt({ right, bottom: view.height - rect.top + 6 });
      }
    } else if (windowOnly) {
      setMenuAt(windowOnlyMenuPlace());
    } else setMenuAt(null);
    setMenu(true);
  };
}
