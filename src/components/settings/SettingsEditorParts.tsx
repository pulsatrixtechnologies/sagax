// Fields and pills a Settings editor draws: the text field of a group card,
// the small editor a row opens, its fields stacked or side by side, and the
// destructive action asked twice in place. SettingsPrimitives re-exports them.
import { createContext, useContext, useId, useState } from "react";
import { cn } from "@/lib/cn";
import { DANGER_PILL, PILL, useSettingsSurface } from "@/components/SettingsPrimitives";

/** A text field or text area as Settings draws them. */
export const FIELD = "min-h-[44px] w-full min-w-0 rounded-lg border-[0.5px] border-border bg-inset px-2.5 py-1.5 text-[13px] leading-[18px] text-ink placeholder:text-ink-secondary focus:border-focus focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0";

/** A field of a settings group's card: its label above, the control filling
 * the row, and at most one short grey line under it. The whole row is the
 * <label>, so a click on the words focuses the field. */
export function FieldRow({ label, hint, hintId, children, rowId }: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  /** For the field's aria-describedby. */
  hintId?: string;
  children: React.ReactNode;
  rowId?: string;
}) {
  return (
    <label data-settings-row={rowId} data-settings-rowkind="field" className="flex min-w-0 flex-col gap-1.5 px-3.5 py-2.5">
      <span className="text-[13px] leading-[18px] text-ink">{label}</span>
      {children}
      {hint && <span id={hintId} className="text-[12px] leading-4 text-ink-secondary">{hint}</span>}
    </label>
  );
}

/** A small editor a row opens ("Add a secret", "Add an item"): one compact
 * row per field, the actions at the bottom right, in a thin rounded frame
 * inside the group's card. With `onSubmit` it is a <form> (Enter submits). */
export function EditorBox({ label, actions, onSubmit, className, children, ...data }: {
  /** The editor's spoken name. */
  label: string;
  actions: React.ReactNode;
  onSubmit?: () => void;
  className?: string;
  children: React.ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const plain = useSettingsSurface() === "plain";
  const body = (
    <>
      <div className="flex flex-col py-1">{children}</div>
      <div className={cn("flex flex-wrap items-center justify-end gap-2 px-3 py-2", !plain && "border-t-[0.5px] border-border")}>{actions}</div>
    </>
  );
  // In a plain card the editor is the card's own rows: no frame inside the
  // frame (#2313), only its actions at the bottom right.
  const frame = cn("flex min-w-0 flex-col", plain ? "rounded-lg" : "rounded-lg border-[0.5px] border-border", className);
  return onSubmit
    ? <form {...data} aria-label={label} className={frame} onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>{body}</form>
    : <div {...data} role="group" aria-label={label} className={frame}>{body}</div>;
}

/** A field of an EditorBox: its label (and at most one grey line) at the
 * left, the control at the right, stacked on a narrow window. A text field
 * row is the <label>; a menu row (`menu`, a PillSelect) is a group, so a
 * click on the words does not open the menu. */
/** Fields stacked as the reference's dialogs draw them (#4094, the Vault's
 * New login): the label above, the field under it at full width, its grey
 * line under the field, 12 px between fields. Inside a dialog's body. */
const EditorStackContext = createContext(false);
/** #5988: New login uses regular-weight labels (the reference); Import/Export keep medium. */
const EditorLabelWeightContext = createContext<"medium" | "regular">("medium");
export function EditorStack({ children, labelWeight = "medium" }: { children: React.ReactNode; /** New login (#5988): regular */ labelWeight?: "medium" | "regular" }) {
  return (
    <EditorStackContext.Provider value={true}>
      <EditorLabelWeightContext.Provider value={labelWeight}>
        <div data-editor-stack="" className="flex min-w-0 flex-col gap-3">{children}</div>
      </EditorLabelWeightContext.Provider>
    </EditorStackContext.Provider>
  );
}

export function EditorField({ label, hint, menu, children }: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  menu?: boolean;
  children: React.ReactNode;
}) {
  const labelId = useId();
  const weight = useContext(EditorLabelWeightContext);
  if (useContext(EditorStackContext)) {
    const top = <span id={labelId} className={cn("text-[13px] leading-[18px] text-ink", weight === "medium" && "font-medium")}>{label}</span>;
    const under = hint ? <span className="text-[12px] leading-4 text-ink-secondary">{hint}</span> : null;
    return menu
      ? <div role="group" aria-labelledby={labelId} data-editor-field="" className="flex min-w-0 flex-col items-start gap-1">{top}{children}{under}</div>
      : <label data-editor-field="" className="flex min-w-0 flex-col gap-1">{top}<span className="flex min-w-0">{children}</span>{under}</label>;
  }
  const words = (
    <span className="min-w-0">
      <span id={labelId} className="block text-[13px] leading-[18px] text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-[12px] leading-4 text-ink-secondary">{hint}</span>}
    </span>
  );
  const grid = "grid min-w-0 grid-cols-1 items-center gap-1.5 px-3 py-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,260px)] sm:gap-4";
  return menu
    ? <div role="group" aria-labelledby={labelId} data-editor-field="" className={grid}>{words}<div className="flex min-w-0 justify-start sm:justify-end">{children}</div></div>
    : <label data-editor-field="" className={grid}>{words}<span className="flex min-w-0">{children}</span></label>;
}

/** A destructive action asked twice, in place: a grey pill with red words,
 * then, once clicked, the reference design's filled red pill that does it. Leaving the
 * pill (Tab, a click elsewhere) or Escape disarms it. */
export function ConfirmPill({ label, confirmLabel, ariaLabel, title, onConfirm, disabled, children, pillClass }: {
  label: string;
  /** The armed pill's words ("Remove for good"). */
  confirmLabel: string;
  ariaLabel?: string;
  title?: string;
  onConfirm: () => void;
  disabled?: boolean;
  /** What the unarmed pill shows instead of `label` (an icon). */
  children?: React.ReactNode;
  /** The pill of the row's other buttons (a list's grey pill): Remove is
   * drawn as they are, and only its armed words turn red. */
  pillClass?: string;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled}
      data-confirm-pill={armed ? "armed" : ""}
      aria-label={armed ? confirmLabel : ariaLabel ?? label}
      title={armed ? confirmLabel : title ?? label}
      onClick={() => {
        if (!armed) { setArmed(true); return; }
        setArmed(false);
        onConfirm();
      }}
      onBlur={() => setArmed(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && armed) { event.preventDefault(); event.stopPropagation(); setArmed(false); }
      }}
      className={pillClass
        ? cn(pillClass, armed && "text-danger")
        : armed
          ? `${DANGER_PILL} min-h-[44px] shrink-0 md:min-h-0`
          : `${PILL} shrink-0 bg-transparent text-danger enabled:hover:bg-danger/10`}
    >
      {armed ? confirmLabel : children ?? label}
    </button>
  );
}
