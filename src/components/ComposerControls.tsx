// The composer's round controls, measured on the reference design's prompt bar (0.71,
// re-measured for #4152): 28 px circles 8 px apart, 16 px glyphs, a quiet "secondary" circle (+, mic) and a filled
// call to action (Voice, or Send once something is typed) whose glyphs
// cross-fade (opacity and scale .5 -> 1, 200 ms, ease-out-quint).
// While dictating, the mic and the CTA give way to a pill: a 10 px stop
// square, the timer (14/22, tabular) and an 18 x 13 px level meter, then a
// Send arrow. The + opens a menu above it, aligned on its start edge (its
// end edge when the + sits right of the field), flipped or shifted to stay
// inside the window and the message box's shell (#8289).
// A voice note (+ > Record a voice note) takes the same seat: cancel, a red
// dot, the timer and a 24 bar waveform, then Send.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, AudioLines, Brain, Check, ChevronRight, Clock, Loader2, Mic, Paperclip, Plus, Square, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { formatDictationTime } from "@/lib/composer-dictation";
import { focusFirstMenuItem, moveMenuFocus } from "@/lib/menu-keys";
import { CTA_CIRCLE, CTA_DEFAULT, CTA_TONED, ctaStyle, type BotCtaColors } from "@/lib/voice-cta";
import type { PlacementBounds } from "@/lib/anchored-placement";
import { AnchoredPopover } from "./AnchoredPopover";
import { useMenuMotion } from "./MenuMotion";
import { COMPOSER_POPOVER_RISE, MENU_FIT_ROW, MENU_SURFACE, MenuDivider, MenuGlyph, menuRow } from "./menu-look";
import type { ComposerModelChip, ComposerModelMenuControl } from "./ModelPicker";
import { composerModelLabel, pickerSelection } from "./ModelPicker.tsx-parts/helpers";
import { chatBarChipLabel, shownMode } from "@/lib/model-mode";
import { ultracodeFromSelection } from "@/lib/ultracode-chrome";
import { useStoreSelector } from "@/state/store-selector";
import type { Bot, InstanceInfo } from "@/state/store";

/** #5422: the + menu's Model row says what the chip says (mode under Auto,
 * or the model picked by hand), never only the base model name. */
export function foldedModelRowLabel(instances: readonly InstanceInfo[], selection: Bot["modelSelection"]): string {
  const mode = shownMode(selection);
  if (mode && selection.auto === true) {
    const active = instances.find((instance) => instance.instanceId === selection.instanceId);
    return chatBarChipLabel(mode, pickerSelection(active, selection).effort);
  }
  return composerModelLabel(instances, selection);
}

/** The quiet circle, the reference's (#4152): its secondary fill, a 0.5 px
 * inner hairline in its faint tertiary border (never the field border's
 * stronger line), the glyph in tertiary ink, brightening on hover. The inks
 * are the message bar's own (styles.css, `--composer-control-*`). */
export const SECONDARY_CIRCLE = cn(
  CTA_CIRCLE,
  "bg-[var(--composer-control-fill)] text-[var(--composer-control-ink)] shadow-[inset_0_0_0_0.5px_var(--composer-control-ring)] hover:bg-[var(--composer-control-fill-hover)] hover:text-ink disabled:cursor-not-allowed disabled:opacity-40",
);
/** The quiet circle's glyph: 16 px, the reference's glyph box. */
export const SECONDARY_GLYPH = 16;

/** The reference design's glyph cross-fade. */
const GLYPH = "absolute inset-0 m-auto transition-[opacity,transform] duration-moderate ease-out-quint motion-reduce:transition-none";
const glyphShown = (shown: boolean) => (shown ? "opacity-100 scale-100" : "opacity-0 scale-50");
/** The seat's fade: no transform once shown, so the Voice button's popover is not trapped in a stacking context. */
const seatShown = (shown: boolean) => (shown ? "opacity-100" : "opacity-0 scale-50");

/** The "Teach a task" mark: a ring and a dot, in the danger red (a recording). */
export function RecordMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" width={16} height={16} viewBox="0 0 16 16" fill="none" className={cn("shrink-0 text-danger", className)}>
      <circle cx="8" cy="8" r="5.6" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="8" cy="8" r="2.9" fill="currentColor" />
    </svg>
  );
}

export interface PlusMenuItem {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Rows of one group sit together; a hairline separates the groups. */
  group?: "add" | "modes";
  /** A mode: a checkbox row, checked while it is on. */
  checked?: boolean;
  /** What else reaches it (`/goal`), at the row's end. */
  hint?: string;
}

/** The + at the start of the composer and its menu, in groups (the reference design's
 * composer actions, Cursor's grouped menus): add (Attach files, Teach a
 * task), modes (Goal, Setup), then the conversation's own settings as rows
 * that open beside it (`rows`, rendered by their owners: the model and the
 * approval level). */
/** The composer's width under which the capsule folds its model chip away
 * (#4093): the reference keeps no model picker in a narrow capsule; the + menu's
 * Model row reaches the same menu there. One place, read by the chip and the
 * row: 35rem (560px, the reference header's own narrow break). Tailwind
 * container classes are full literals. */
/** Shown only while the capsule is narrow (the + menu's folded rows). */
export const COMPOSER_NARROW_ONLY = "hidden @max-[35rem]/composer:contents";
/** Hidden while the capsule is narrow (the chip the + menu then holds). */
export const COMPOSER_WIDE_ONLY = "contents @max-[35rem]/composer:hidden";
/** On the bar's own wrapper of that chip: an empty wrapper would keep its gap,
 * enough to push a phone's one-line bar onto two rows (#10143). */
export const COMPOSER_FOLDED_SLOT = "@max-[35rem]/composer:hidden";
/** Always drawn (the + menu's folded rows) when the layout keeps the model
 * chip out of the bar (#8501): the row is the model's only entry then, and
 * must never fold away with the capsule's width, as the Dots
 * preset and a chip the person hid from the bar leave it nowhere else. */
export const COMPOSER_ROWS_ALWAYS = "contents";

/** The message box's shell clips its overflow on x (chatComposerShellClass):
 * the + menu, kept in the composer, stays inside its sides (#8289). */
/** A menu kept in the composer dock (z-3) paints at the dock's layer. While
 * that menu is open the dock rises above what is drawn over the transcript,
 * so the rows stay reachable. */
export const COMPOSER_DOCK_MENU_Z = 30;

export function setComposerDockMenuLayer(from: HTMLElement | null, open: boolean): void {
  const dock = from?.closest<HTMLElement>("[data-composer-dock]");
  if (!dock) return;
  if (open) dock.style.zIndex = String(COMPOSER_DOCK_MENU_Z);
  else if (dock.style.zIndex === String(COMPOSER_DOCK_MENU_Z)) dock.style.zIndex = "";
}

function composerShellBounds(anchor: HTMLElement): PlacementBounds | null {
  const shell = anchor.closest<HTMLElement>("[data-composer-shell]");
  if (!shell) return null;
  const box = shell.getBoundingClientRect();
  return { left: box.left, right: box.right, top: 0, bottom: window.innerHeight };
}

export function ComposerPlusMenu({
  items,
  rows,
  rowsClassName = "contents",
  disabled = false,
  initialOpen = false,
  onOpenChange,
  align = "start",
}: {
  items: PlusMenuItem[];
  /** Rows that own a menu of their own; each gets `close` to call once picked. */
  rows?: (close: () => void) => ReactNode;
  /** Where the rows (and the hairline above them) show: always, or only in
   * a narrow capsule (`COMPOSER_NARROW_ONLY`, #4093). */
  rowsClassName?: string;
  disabled?: boolean;
  /** Tests and the gallery: render with the menu open. */
  initialOpen?: boolean;
  /** The +'s edge the menu lines up with: its end when the + sits right
   * of the field (Customize), so the menu does not run past the bar. */
  align?: "start" | "end";
  /** The menu opened or closed (the model menu beside it closes with it). */
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  const openChange = useRef(onOpenChange);
  openChange.current = onOpenChange;
  // Before paint: a row the owner adds as the menu opens is there in its first frame.
  useLayoutEffect(() => {
    openChange.current?.(open);
  }, [open]);
  const motion = useMenuMotion(open);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = wrapperRef.current;
    setComposerDockMenuLayer(node, motion.shown);
    return () => setComposerDockMenuLayer(node, false);
  }, [motion.shown]);
  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      // the model menu is portalled beside this one: a click in it stays in
      if (event.target instanceof Element && event.target.closest("[data-model-menu]")) return;
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // a row's own menu is open: its Escape closes it first
      if (menuRef.current?.querySelector('[aria-expanded="true"]')) return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  useEffect(() => {
    if (!open || initialOpen) return;
    const frame = requestAnimationFrame(() => focusFirstMenuItem(menuRef.current));
    return () => cancelAnimationFrame(frame);
  }, [open, initialOpen]);

  return (
    <div ref={wrapperRef} className="relative flex items-center">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("composer.plus.aria")}
        title={t("composer.plus.aria")}
        disabled={disabled}
        data-composer-plus=""
        // where focus goes back when the draft's player closes (#9709)
        data-read-aloud-trigger=""
        data-tour="composer-plus"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={SECONDARY_CIRCLE}
      >
        <Plus size={SECONDARY_GLYPH} strokeWidth={2} aria-hidden="true" />
      </button>
      {motion.shown && (
        // #8289: placed like the app's other popovers (above the +, flipped or
        // shifted inside the window), but kept in the composer: its rows fold
        // by the capsule's container query (COMPOSER_NARROW_ONLY).
        <AnchoredPopover
          inPlace
          anchorRef={triggerRef}
          popoverRef={menuRef}
          side="top"
          align={align}
          gap={COMPOSER_POPOVER_RISE}
          maxHeight={typeof window === "undefined" ? undefined : Math.floor(window.innerHeight * 0.7)}
          bounds={composerShellBounds}
          role="menu"
          aria-label={t("composer.plus.aria")}
          data-composer-plus-menu=""
          onKeyDown={(event) => {
            if (moveMenuFocus(event.currentTarget, event.key, document.activeElement)) event.preventDefault();
          }}
          className={cn(
            "z-40 overflow-y-auto",
            MENU_SURFACE,
            MENU_FIT_ROW,
            motion.className,
          )}
          {...motion.exitProps}
        >
          {items.map((item, index) => {
            const startsGroup = index > 0 && (items[index - 1]!.group ?? "add") !== (item.group ?? "add");
            const mode = item.checked !== undefined;
            return (
              <div key={item.id} className="contents">
                {startsGroup && <MenuDivider />}
                <button
                  type="button"
                  role={mode ? "menuitemcheckbox" : "menuitem"}
                  aria-checked={mode ? item.checked : undefined}
                  disabled={item.disabled}
                  data-composer-plus-item={item.id}
                  data-composer-plus-group={item.group ?? "add"}
                  onClick={() => {
                    close();
                    item.onSelect();
                  }}
                  className={cn(menuRow(), "focus-visible:outline-none disabled:cursor-not-allowed")}
                >
                  <MenuGlyph>{item.icon}</MenuGlyph>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="shrink-0 font-mono text-[11px] text-ink-tertiary">{item.hint}</span>}
                  {mode && (
                    <Check size={14} aria-hidden="true" className={cn("shrink-0 text-accent", !item.checked && "invisible")} />
                  )}
                </button>
              </div>
            );
          })}
          {rows && (() => {
            const content = rows(() => close(true));
            return content ? (
              <div data-composer-plus-rows="" className={rowsClassName}>
                <MenuDivider />
                {content}
              </div>
            ) : null;
          })()}
        </AnchoredPopover>
      )}
    </div>
  );
}

/** The + menu's Model row (2026-10-18): the model in use at its end,
 * the model menu (search, Auto, the bot's model, favorites, Provider ›,
 * Effort, Edit…) beside it. Shown while the capsule is too narrow for its
 * model chip (#4093), so the model stays one click away at every width. */
export function ComposerModelRow({ chip, onOpen }: {
  chip: ComposerModelChip;
  /** Opens (or closes) the model menu beside this row. */
  onOpen: (row: HTMLElement) => void;
}) {
  const rowRef = useRef<HTMLButtonElement>(null);
  const toggle = () => {
    if (rowRef.current && !chip.busy) onOpen(rowRef.current);
  };
  return (
    <button
      ref={rowRef}
      type="button"
      role="menuitem"
      aria-haspopup="dialog"
      aria-expanded={chip.open}
      aria-label={t("composer.plus.modelAria", { model: chip.label })}
      title={chip.title}
      disabled={chip.busy}
      data-composer-plus-row="model"
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" && !chip.open) { event.preventDefault(); toggle(); }
      }}
      className={cn(menuRow(), "focus-visible:outline-none aria-expanded:bg-menu-active disabled:cursor-not-allowed")}
    >
      <MenuGlyph><Brain size={16} aria-hidden="true" /></MenuGlyph>
      <span className="min-w-0 flex-1 truncate">{t("composer.plus.model")}</span>
      {/* #5422: use the room the + menu has; the whole label stays in the title */}
      <span data-composer-model-value title={chip.title ?? chip.label} className={cn("min-w-0 max-w-[min(100%,14rem)] shrink truncate text-ink-tertiary", chip.ultracode && "ultracode-effort-chip")}>{chip.label}</span>
      <ChevronRight size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
    </button>
  );
}

/** The Model row of a narrow capsule (#4093): the bot's model, and the chip's
 * own menu (`modelMenu`, the folded chip still serves it) beside the row. */
export function ComposerFoldedModelRow({ bot, modelMenu, close }: {
  bot: Bot;
  modelMenu: { current: ComposerModelMenuControl | null };
  /** Closes the + menu once a pick or Edit… closes the model menu. */
  close: () => void;
}) {
  const instances = useStoreSelector((state) => state.instances);
  const [open, setOpen] = useState(false);
  const label = foldedModelRowLabel(instances, bot.modelSelection);
  return (
    <ComposerModelRow
      // a running turn: the model menu itself says what can change (BusyModelMenu)
      chip={{ label, title: label, busy: false, ultracode: ultracodeFromSelection(bot.modelSelection), open }}
      onOpen={(row) => {
        setOpen((value) => !value);
        modelMenu.current?.toggle(row, () => { setOpen(false); close(); });
      }}
    />
  );
}

/** Attach files: the menu's first row. */
export const ATTACH_ICON = <Paperclip size={16} aria-hidden="true" />;

/** The grey mic: dictation into the field. Without an engine it says so and opens the Keys card. */
export function ComposerMicButton({ onClick, onPress, onRelease, hidden = false, needsSetup = false, engine = null, shortcut }: {
  onClick: () => void;
  /** Pointer down / up: hold to dictate (the composer decides tap or hold). */
  onPress?: () => void;
  onRelease?: () => void;
  /** Folded away (width 0) while the dictation pill shows. */
  hidden?: boolean;
  needsSetup?: boolean;
  /** which ears dictate: the Mac's own only when no xAI key serves, and
   * the button says so (lib/composer-dictation) */
  engine?: "native" | "xai" | null;
  /** "⌘D" or "Ctrl+D". */
  shortcut: string;
}) {
  const label = needsSetup ? t("composer.dictation.needsKey") : engine === "native" ? t("composer.dictation.startApple") : t("composer.dictation.start");
  const holdHint = t("composer.dictation.holdHint", { shortcut });
  const hint = engine === "native" ? [holdHint, t("composer.dictation.appleFallback")].join(" · ") : holdHint;
  return (
    // The slot's width snaps (an animated width would re-wrap the draft on
    // every frame); the button itself fades and scales in, compositor only.
    // #10232: the clip that folds the slot to zero also cropped the focus
    // outline to four corner marks, so it applies only while folded away.
    <span className={cn("flex shrink-0", hidden ? "overflow-hidden -me-2 w-0" : "w-7")}>
      <button
        type="button"
        onClick={onClick}
        onPointerDown={(event) => { if (event.button === 0) onPress?.(); }}
        onPointerUp={onRelease}
        onPointerCancel={onRelease}
        aria-label={label}
        title={needsSetup ? label : hint}
        data-composer-mic={needsSetup ? "setup" : engine ?? ""}
        tabIndex={hidden ? -1 : undefined}
        aria-hidden={hidden || undefined}
        className={cn(SECONDARY_CIRCLE, "transition-[color,background-color,opacity,scale] duration-moderate ease-out-quint active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100", hidden && "invisible scale-50 opacity-0")}
      >
        <Mic size={SECONDARY_GLYPH} strokeWidth={2} aria-hidden="true" />
      </button>
    </span>
  );
}

/** Send, in the CTA's place once something is typed. */
export function ComposerSendButton({ onClick, disabled, tone, queued, label, title }: {
  onClick: () => void;
  disabled: boolean;
  tone?: BotCtaColors | null;
  /** The turn is busy and the message will wait: a clock on the quiet circle. */
  queued: boolean;
  label: string;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title}
      data-composer-send=""
      style={queued ? undefined : ctaStyle(tone)}
      className={cn(
        queued ? SECONDARY_CIRCLE : cn(CTA_CIRCLE, tone ? CTA_TONED : CTA_DEFAULT),
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      <Clock size={15} aria-hidden="true" className={cn(GLYPH, glyphShown(queued))} />
      <ArrowUp size={16} strokeWidth={2.5} aria-hidden="true" className={cn(GLYPH, glyphShown(!queued))} />
    </button>
  );
}

/** The CTA seat: the voice button, and Send beside it once something is
 * typed. The voice button (its face and its arrow, M-20261125-072) stays in
 * the box and usable with a draft, as the mic did before it joined this seat
 * (M-20261125-071: dictation still adds to a draft; #5372 review). The seat
 * snaps (an animated width would re-wrap the draft on every frame); Send
 * fades and scales in, compositor only. */
export function ComposerCtaSeat({ send, voice, typed }: { send: ReactNode; voice: ReactNode; typed: boolean }) {
  return (
    <span className="relative flex h-7 min-w-7 shrink-0 items-center justify-end" data-composer-cta={typed ? "send" : "voice"}>
      <span className="flex items-center">{voice}</span>
      <span inert={!typed} className={cn("flex size-7 items-center justify-center transition-[opacity,transform] duration-moderate ease-out-quint motion-reduce:transition-none", seatShown(typed), typed ? "ml-2" : "pointer-events-none absolute inset-y-0 right-0")}>{send}</span>
    </span>
  );
}

/** A level bar's height (3..13 px) as a share of the meter's 13 px. */
export function levelBarScale(level: number): number {
  return Math.round(3 + Math.max(0, Math.min(1, level)) * 10) / 13;
}

/** The level meter: five 2 px bars, 2 px apart, 3..13 px tall, in the secondary ink. */
export function LevelMeter({ levels }: { levels: number[] }) {
  return (
    <span aria-hidden="true" className="flex h-[13px] w-[18px] shrink-0 items-center gap-[2px]" data-dictation-levels="">
      {levels.map((level, index) => (
        <span
          key={index}
          // full height, scaled: the meter moves on the compositor, never by layout
          className="h-[13px] w-[2px] rounded-full bg-ink-secondary transition-transform duration-instant motion-reduce:transition-none"
          style={{ transform: `scaleY(${levelBarScale(level)})` }}
        />
      ))}
    </span>
  );
}

/** The dictation pill: stop square, timer and levels (click stops, Escape discards), then Send. */
export function DictationChip({ seconds, levels, processing, onStop, onCancel, onSend, sendTone }: {
  seconds: number;
  levels: number[];
  processing: boolean;
  onStop: () => void;
  onCancel: () => void;
  onSend: () => void;
  sendTone?: BotCtaColors | null;
}) {
  const stopRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // The mic disappears on press. Keep Escape available without moving
    // focus out of the editor when dictation started with its shortcut.
    const stop = stopRef.current;
    if (stop && stop.ownerDocument.activeElement === stop.ownerDocument.body) stop.focus({ preventScroll: true });
  }, [processing]);
  // Permission can arrive while search owns focus. Once it closes, the
  // removed microphone cannot receive focus back, so Escape lands on body.
  useEffect(() => {
    const doc = stopRef.current?.ownerDocument;
    if (!doc || processing) return;
    const cancelFromBody = (event: KeyboardEvent) => {
      if (event.target !== doc.body || event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onCancel();
    };
    doc.addEventListener("keydown", cancelFromBody);
    return () => doc.removeEventListener("keydown", cancelFromBody);
  }, [processing, onCancel]);
  const time = formatDictationTime(seconds);
  if (processing) {
    return (
      <span role="status" aria-label={t("composer.dictation.processing")} title={t("composer.dictation.processing")} className={cn(CTA_CIRCLE, "text-ink-secondary")} data-dictation-chip="processing">
        <Loader2 size={18} className="animate-spin" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-2" data-dictation-chip="recording">
      <button
        ref={stopRef}
        type="button"
        onClick={onStop}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        aria-label={t("composer.dictation.stopAria", { time })}
        title={t("composer.dictation.stopHint")}
        // #11695: the mic's circle opens into this capsule, which gives under the press
        className="animate-dictation-open rtl:[--dictation-side:-1] box-border inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-ink/[0.06] py-1 pe-2.5 ps-2.5 text-ink transition-[color,background-color,scale] duration-micro active:scale-[0.97] motion-reduce:active:scale-100 hover:bg-ink/[0.1] focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span aria-hidden="true" className="animate-dictation-glyph size-2.5 shrink-0 rounded-[2px] bg-ink" />
        <span aria-hidden="true" className="animate-card-fade-in flex shrink-0 items-center gap-1.5">
          <span className="text-[14px] leading-[22px] tracking-[-0.15px] tabular-nums">{time}</span>
          <LevelMeter levels={levels} />
        </span>
      </button>
      <ComposerSendButton onClick={onSend} disabled={false} tone={sendTone} queued={false} label={t("composer.send.message")} title={t("composer.send.message")} />
    </span>
  );
}

/** Record a voice note: a row of the + menu. */
export const VOICE_NOTE_ICON = <AudioLines size={16} aria-hidden="true" />;

/** The voice note's waveform: 2 px bars, 2 px apart, 3..16 px tall, in the danger red. */
export function VoiceNoteWaveform({ bars, preview }: { bars: number[]; preview?: boolean }) {
  return (
    <span aria-hidden="true" className={preview ? "flex min-w-0 flex-1 items-center justify-between" : "flex h-4 shrink-0 items-center gap-[2px]"} data-voice-note-waveform="">
      {bars.map((level, index) => (
        <span
          key={index}
          // full height, scaled: the waveform moves on the compositor, never by layout
          className={preview ? "h-7 w-0.5 rounded-full bg-accent" : "h-4 w-[2px] rounded-full bg-danger/80 transition-transform duration-instant motion-reduce:transition-none"}
          style={{ transform: `scaleY(${Math.round(3 + Math.max(0, Math.min(1, level)) * 13) / 16})` }}
        />
      ))}
    </span>
  );
}

/** The voice note pill: cancel, a recording dot, the timer and the waveform,
 * then Send (Escape cancels). While the clip uploads, a spinner. */
export function VoiceNoteChip({ review, seconds, bars, sending, onCancel, onSend, sendTone }: {
  review?: boolean;
  seconds: number;
  bars: number[];
  sending: boolean;
  onCancel: () => void;
  onSend: () => void;
  sendTone?: BotCtaColors | null;
}) {
  const time = formatDictationTime(seconds);
  const sendRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!sending) sendRef.current?.focus();
  }, [sending]);
  if (sending) {
    return (
      <span role="status" aria-label={t("composer.voiceNote.sending")} title={t("composer.voiceNote.sending")} className={cn(CTA_CIRCLE, "text-ink-secondary")} data-voice-note-chip="sending">
        <Loader2 size={18} className="animate-spin" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      className="flex shrink-0 items-center gap-2"
      data-voice-note-chip="recording"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <button
        type="button"
        onClick={onCancel}
        aria-label={t("composer.voiceNote.cancel")}
        title={t("composer.voiceNote.cancelHint")}
        className={cn(SECONDARY_CIRCLE, review && "size-11")}
        data-voice-note-cancel=""
      >
        <X size={SECONDARY_GLYPH} strokeWidth={2} aria-hidden="true" />
      </button>
      <span
        role="timer"
        aria-label={t("composer.voiceNote.recordingAria", { time })}
        className="box-border inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-ink/[0.06] py-1 pe-2.5 ps-2.5 text-ink"
      >
        <span aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-danger motion-reduce:animate-none" />
        <span aria-hidden="true" className="shrink-0 text-[14px] leading-[22px] tracking-[-0.15px] tabular-nums">{time}</span>
        <VoiceNoteWaveform bars={bars} />
      </span>
      <button
        ref={sendRef}
        type="button"
        onClick={onSend}
        aria-label={t(review ? "chat.stop" : "composer.voiceNote.send")}
        title={t(review ? "chat.stop" : "composer.voiceNote.send")}
        data-voice-note-send=""
        style={ctaStyle(sendTone)}
        className={cn(CTA_CIRCLE, sendTone ? CTA_TONED : CTA_DEFAULT, review && "size-11")}
      >
        {review ? <Square size={14} fill="currentColor" /> : <ArrowUp size={16} strokeWidth={2.5} aria-hidden="true" />}
      </button>
    </span>
  );
}
