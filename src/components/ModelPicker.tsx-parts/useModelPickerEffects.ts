// Focus, keyboard and refresh effects for ModelPicker (#1383).
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { refreshLocalModelsOnOpen, runsLoopbackModels } from "@/lib/local-models";
import { reloadMyEngines } from "@/lib/perspicax-org";
import { api, type InstanceInfo } from "@/state/store";
import { COMPOSER_MODEL_EVENT, FOCUSABLE, type ComposerModelChip } from "./helpers";

/** A press that must not close the model menu: in the menu, its chip or its
 * anchor, or in a level of the mode menu's cascade, which floats on the page
 * outside the menu's own box (#5338, ModeMenuLevel.tsx). */
export function pressInsideModelMenu(target: Node | null, roots: ReadonlyArray<{ contains(node: Node | null): boolean } | null | undefined>): boolean {
  if (roots.some((root) => root?.contains(target))) return true;
  const element = target && "closest" in target ? target as Element : target?.parentElement;
  return Boolean(element?.closest("[data-mode-level]"));
}

export function useModelPickerEffects(opts: {
  anyOpen: boolean;
  orgMode: boolean;
  refreshInstances: () => Promise<unknown>;
  refreshInstanceModels: (instanceId: string) => Promise<unknown>;
  displayedInstanceId: string | undefined;
  railDriverKind: InstanceInfo["driverKind"] | undefined;
  railNeedsSetup: boolean;
  botBusy: boolean;
  /** Close the menu only when the model itself is locked (busy with no reasoning). */
  locked?: boolean;
  windowOnly: boolean;
  open: boolean;
  menu: boolean;
  setMenu: (open: boolean) => void;
  setOpen: (open: boolean) => void;
  closeWindow: () => void;
  closeMenu: (refocus?: boolean) => void;
  dialogRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  anchorRef: RefObject<HTMLElement | null>;
  headless: boolean;
  fallbackAnchor?: () => HTMLElement | null;
  inComposer: boolean;
  botId: string;
  toggleMenu: (anchor?: HTMLElement | null, onDone?: () => void) => void;
  onChip?: (chip: ComposerModelChip | null) => void;
  composerLabel: string;
  composerTitle: string;
  ultracodeChip: boolean;
  menuShownOpen: boolean;
}): void {
  const {
    anyOpen, orgMode, refreshInstances, refreshInstanceModels, displayedInstanceId,
    railDriverKind, railNeedsSetup, botBusy, locked = false, windowOnly, open, menu, setMenu, setOpen,
    closeWindow, closeMenu, dialogRef, menuRef, triggerRef, anchorRef, headless,
    fallbackAnchor, inComposer, botId, toggleMenu, onChip, composerLabel, composerTitle,
    ultracodeChip, menuShownOpen,
  } = opts;

  const refreshingRef = useRef(false);
  const refreshLocalInstances = useCallback(() => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    void refreshInstances()
      .catch(() => {
        // Keep the last known catalog when the app is temporarily offline.
      })
      .finally(() => {
        refreshingRef.current = false;
      });
  }, [refreshInstances]);

  useEffect(() => {
    if (!anyOpen) return;
    refreshLocalInstances();
    if (orgMode) void reloadMyEngines();
  }, [anyOpen, orgMode, refreshLocalInstances]);

  // Opening the picker looks for local models again (a server started after
  // launch), at most once per LOCAL_REFRESH_FRESH_MS. Solo probes this
  // machine through the engine's catalog; an organization server asks this
  // desktop app to probe the person's own computer.
  useEffect(() => {
    if (!anyOpen || !displayedInstanceId) return;
    if (orgMode) {
      const bridgeRefresh = window.ogb?.serverMode?.refreshLocalModels;
      if (!bridgeRefresh) return;
      void refreshLocalModelsOnOpen({ key: "desktop", orgMode: true, bridgeRefresh, reload: async () => { await refreshInstances(); } });
      return;
    }
    if (railNeedsSetup || !runsLoopbackModels(railDriverKind)) return;
    void refreshLocalModelsOnOpen({ key: displayedInstanceId, orgMode: false, refreshModels: async () => { await refreshInstanceModels(displayedInstanceId); } });
  }, [anyOpen, displayedInstanceId, orgMode, railDriverKind, railNeedsSetup, refreshInstances, refreshInstanceModels]);

  // A person's own model servers (Settings > Account > Connected accounts, pi only) answer the
  // menu too: opening it asks the servers whose list is too old, so a model
  // added on one of them shows up without testing the server by hand (#5929).
  // The same 10 s window as the other local rows, and the rows of a server
  // that is asleep stay as they were.
  useEffect(() => {
    if (!anyOpen || railDriverKind !== "piAgent") return;
    void refreshLocalModelsOnOpen({
      key: "own-pi-servers",
      orgMode: false,
      refreshModels: async () => {
        await api("/api/me/pi-model-servers/refresh", { method: "POST" });
        await refreshInstances();
      },
    });
  }, [anyOpen, railDriverKind, refreshInstances]);

  useEffect(() => {
    // Reasoning may change while the bot works; only a locked model closes the menu.
    if (!locked) return;
    setMenu(false);
    if (!windowOnly) setOpen(false);
  }, [locked, windowOnly, setMenu, setOpen]);

  const closeWindowRef = useRef(closeWindow);
  closeWindowRef.current = closeWindow;
  // Escape closes the window. The window closes on its backdrop and keeps
  // Tab inside itself.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      // A child dialog (the provider switch confirmation) owns its keys.
      if (event.defaultPrevented || document.querySelector('[role="alertdialog"]')) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeWindowRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const current = document.activeElement;
      if (event.shiftKey && (current === first || !dialog.contains(current))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !dialog.contains(current))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, dialogRef]);

  // The window takes focus when it opens and gives it back to the chip (the
  // composer's + when headless: its menu closed when the window opened).
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current ?? (headless ? fallbackAnchor?.() as HTMLButtonElement | null | undefined : null);
    const dialog = dialogRef.current;
    const start = dialog?.querySelector<HTMLElement>('[data-model-provider-column] [aria-pressed="true"]') ?? dialog;
    start?.focus();
    return () => {
      if (trigger?.isConnected && !trigger.disabled) trigger.focus();
    };
  }, [open, dialogRef, triggerRef, headless, fallbackAnchor]);

  // The menu: a click outside or a resize closes it; Escape anywhere in it
  // closes it and gives the focus back to the chip.
  useEffect(() => {
    if (!menu) return;
    const outside = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (pressInsideModelMenu(target, [menuRef.current, triggerRef.current, anchorRef.current])) return;
      setMenu(false);
    };
    const resize = () => setMenu(false);
    document.addEventListener("mousedown", outside);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("resize", resize);
    };
  }, [menu, menuRef, triggerRef, anchorRef, setMenu]);

  // the desktop mascot's model chip: the app comes forward and this chip's menu opens
  const toggleRef = useRef(toggleMenu);
  toggleRef.current = toggleMenu;
  useEffect(() => {
    if (!inComposer) return;
    const onModel = (event: Event) => {
      if ((event as CustomEvent<{ botId?: string }>).detail?.botId === botId) toggleRef.current(null);
    };
    window.addEventListener(COMPOSER_MODEL_EVENT, onModel);
    return () => window.removeEventListener(COMPOSER_MODEL_EVENT, onModel);
  }, [inComposer, botId]);

  useEffect(() => {
    onChip?.({ label: composerLabel, title: composerTitle, busy: Boolean(botBusy), ultracode: ultracodeChip, open: menuShownOpen });
  }, [onChip, composerLabel, composerTitle, botBusy, ultracodeChip, menuShownOpen]);
  // another thread or a group: the + menu's row never shows the last bot's model
  useEffect(() => () => onChip?.(null), [onChip]);
  // headless: an Escape with the focus outside the open menu (tabbed away)
  // still closes it first; the + menu's own Escape waits for its row
  useEffect(() => {
    if (!headless || !menu) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (menuRef.current?.contains(document.activeElement)) return;
      event.preventDefault();
      closeMenu(true);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  });
}
