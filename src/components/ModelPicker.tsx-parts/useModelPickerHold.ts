// The composer's account hold for ModelPicker (#1383, extracted so the
// component stays under the 400-line function guard). [M-20261207-077]
// A refused account stays listed, gray: the mode menu says why it is held and
// refuses its pick, the chat bar's chip keeps the reason under its words, and
// while the hold is on the composer publishes a gate
// (src/lib/account-hold-ui.ts) so a send opens the mode menu instead of
// queueing a turn the held account cannot run.
import { useEffect, useRef } from "react";
import { t } from "@/lib/i18n";
import { needsSignIn } from "@/lib/engine-sign-in";
import { accountHoldKey, publishAccountHold } from "@/lib/account-hold-ui";
import { accountHoldReasonKey, holdForModel, runsOnNoAccount, type AccountHoldKind } from "../../../shared/account-hold";
import type { InstanceInfo, ModelSelection } from "@/state/store";
import type { ModelMode } from "../../../shared/model-mode";
import type { AutoModelPreview } from "../../../shared/auto-model";

/** Which account the current selection runs on is held, or undefined. The
 * mode's own hold wins, Auto's pick included; otherwise a pinned model's
 * account hold, or an installed account missing its sign-in (disconnected).
 * A model on a computer is only listed under its engine: that engine's
 * account never holds it, signed in or not. [M-20261210-005] */
export function modelPickerHoldKind(input: {
  autoOn: boolean;
  modeNow: ModelMode | null | undefined;
  autoStatus: AutoModelPreview | null | undefined;
  selection: Pick<ModelSelection, "instanceId" | "model">;
  pinnedInstance: InstanceInfo | undefined;
}): AccountHoldKind | undefined {
  const { autoOn, modeNow, autoStatus, selection, pinnedInstance } = input;
  const modeHeld = modeNow ? autoStatus?.modes?.[modeNow]?.held?.kind : undefined;
  if (modeHeld) return modeHeld;
  if (autoOn) return undefined;
  const held = holdForModel(autoStatus?.holds ?? [], selection.instanceId, selection.model)?.kind;
  if (held) return held;
  const local = pinnedInstance?.models.options.find((option) => option.id === selection.model)?.local;
  return needsSignIn(pinnedInstance) && !runsOnNoAccount(selection.model, local) ? "disconnected" : undefined;
}

/** The hold's one line, in the page's words, or undefined with no hold. */
export function heldReasonLine(kind: AccountHoldKind | undefined): string | undefined {
  return kind ? t(accountHoldReasonKey(kind)) : undefined;
}

/** Publishes this conversation's hold gate so a send can open the menu.
 * Outside the composer and in pick-only mode it publishes nothing. */
export function useModelPickerHold(opts: {
  inComposer: boolean;
  /** Pick-only mode publishes nothing, like a surface that is not a chat. */
  choose: unknown;
  botId: string;
  threadId: string | undefined;
  heldKind: AccountHoldKind | undefined;
  /** The current menu state; an open menu is not opened again. */
  menuOpen: boolean;
  toggleMenu: (anchor?: HTMLElement | null, onDone?: () => void) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}): void {
  const { inComposer, choose, botId, threadId, heldKind, menuOpen, toggleMenu, triggerRef } = opts;
  const openHeldMenu = useRef<() => void>(() => {});
  openHeldMenu.current = () => {
    if (!menuOpen && triggerRef.current) toggleMenu(triggerRef.current);
  };
  useEffect(() => {
    if (!inComposer || choose) return;
    const key = accountHoldKey(botId, threadId);
    if (!heldKind) {
      publishAccountHold(key, null);
      return;
    }
    publishAccountHold(key, { held: true, open: () => openHeldMenu.current() });
    return () => publishAccountHold(key, null);
  }, [heldKind, inComposer, choose, botId, threadId]);
}