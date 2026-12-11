// A time the person types ("930", "9 h 30", "21.30", "9h37", "midi", "9pm").
// The list is every quarter-hour, the nearest quarter marked, and a time off
// the quarter stays as typed. The value is "HH:mm" or empty. The text follows
// the app language. The list's place and the label come from the shared time module.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Clock } from "lucide-react";
import { MENU_BOX } from "@/components/menu-look";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import {
  clockValue,
  formatTimeOfDay,
  highlightedIndex,
  minutesOfClock,
  parseTimeOfDay,
  timeChoices,
  useTimeList,
  type TimeChoice,
} from "@/lib/time-of-day";

export type TimeFieldChrome = "field" | "plain" | "bare";

const FIELD = "relative inline-flex h-8 w-32 items-center gap-1.5 rounded-lg border border-border bg-ink/[0.03] px-2.5 text-ink transition-colors duration-micro ease-standard focus-within:border-focus";
const PLAIN = "relative inline-flex h-8 w-32 items-center gap-1.5 rounded-lg bg-inset px-2.5 text-ink transition-shadow duration-micro ease-standard focus-within:ring-2 focus-within:ring-focus";
const BARE = "relative inline-flex h-7 w-[5.75rem] items-center text-ink";

function shownText(value: string): string {
  if (!value) return "";
  const minutes = minutesOfClock(value);
  return minutes === undefined ? value : formatTimeOfDay(minutes);
}

function TimeOption({
  choice,
  index,
  selected,
  listId,
  onTake,
  onPoint,
}: {
  choice: TimeChoice;
  index: number;
  selected: boolean;
  listId: string;
  onTake: (minutes: number) => void;
  onPoint: (index: number) => void;
}) {
  const mark = choice.typed ? "typed" : choice.nearest ? "nearest" : choice.current ? "current" : undefined;
  const markText = choice.typed ? t("timeField.typed") : choice.nearest ? t("timeField.nearest") : choice.current ? t("timeField.current") : undefined;
  return (
    <div
      id={`${listId}-o${index}`}
      role="option"
      aria-selected={selected}
      data-index={index}
      data-minutes={choice.minutes}
      data-mark={mark}
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => onPoint(index)}
      onClick={() => onTake(choice.minutes)}
      className={cn(
        "flex h-8 cursor-pointer items-center gap-2 rounded-[10px] px-2 text-[13px] leading-5 tabular-nums text-ink",
        selected && "bg-menu-active",
        choice.nearest && "shadow-[inset_2px_0_0_var(--color-accent)]",
        choice.current && "font-medium text-accent-text",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{formatTimeOfDay(choice.minutes)}</span>
      {markText && <span className="shrink-0 text-[11px] text-ink-tertiary">{markText}</span>}
    </div>
  );
}

export function TimeField({
  value,
  onChange,
  ariaLabel,
  ariaInvalid = false,
  ariaRequired = false,
  ariaDescribedBy,
  disabled = false,
  id,
  className,
  chrome = "field",
  ...data
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  ariaInvalid?: boolean;
  ariaRequired?: boolean;
  ariaDescribedBy?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  chrome?: TimeFieldChrome;
} & Record<`data-${string}`, string | boolean | undefined>) {
  const listId = useId();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const [text, setText] = useState(() => shownText(value));
  const [open, setOpen] = useState(false);
  const [bad, setBad] = useState(false);
  const [hint, setHint] = useState("");
  const [typed, setTyped] = useState<number | null>(null);
  const [hi, setHi] = useState(0);
  const [navigated, setNavigated] = useState(false);
  const current = minutesOfClock(value);
  const choices = useMemo(() => timeChoices(current, typed), [current, typed]);
  const active = Math.max(0, Math.min(choices.length - 1, hi));
  const showing = open && !disabled;
  const place = useTimeList(showing, input, list, choices.length, active, "field");

  useEffect(() => {
    if (focused.current) return;
    setText(shownText(value));
  }, [value]);

  const commit = (minutes: number | null) => {
    const next = minutes === null ? "" : clockValue(minutes);
    setText(minutes === null ? "" : formatTimeOfDay(minutes));
    setOpen(false);
    setNavigated(false);
    setBad(false);
    setHint("");
    setTyped(null);
    if (next !== value) onChange(next);
  };

  const reveal = (parsed: number | null | undefined) => {
    if (disabled) return;
    setNavigated(false);
    if (parsed === undefined) {
      setBad(true);
      setHint(t("timeField.unrecognized"));
      setOpen(true);
      return;
    }
    setBad(false);
    if (parsed === null) {
      setHint("");
      setTyped(null);
      setOpen(true);
      return;
    }
    setTyped(parsed);
    setHi(highlightedIndex(current, parsed));
    setHint(t("timeField.resolved", { time: formatTimeOfDay(parsed) }));
    setOpen(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const start = showing ? active : highlightedIndex(current, typed);
      const next = start + (event.key === "ArrowDown" ? 1 : -1);
      setHi(Math.max(0, Math.min(choices.length - 1, next)));
      setNavigated(true);
      setOpen(true);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const parsed = showing && navigated ? choices[active]?.minutes : parseTimeOfDay(text);
      if (parsed !== undefined) commit(parsed);
      return;
    }
    if (event.key === "Escape" && showing) {
      event.preventDefault();
      event.stopPropagation();
      setText(shownText(value));
      setOpen(false);
      setBad(false);
      setHint("");
      setTyped(null);
    }
  };

  const described = [ariaDescribedBy, hint ? hintId : undefined].filter(Boolean).join(" ") || undefined;
  const danger = ariaInvalid || bad;
  return (
    <span data-time-field="" className="relative inline-flex flex-col">
      <span className={cn(chrome === "plain" ? PLAIN : chrome === "bare" ? BARE : FIELD, danger && (chrome === "field" ? "border-danger/70" : "ring-1 ring-danger/70"), className)}>
        {chrome !== "bare" && <Clock aria-hidden="true" size={14} className="shrink-0 text-ink-secondary" />}
        <input
          ref={input}
          id={id}
          {...data}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-autocomplete="list"
          aria-expanded={showing}
          aria-controls={showing ? listId : undefined}
          aria-activedescendant={showing ? `${listId}-o${active}` : undefined}
          aria-invalid={danger || undefined}
          aria-required={ariaRequired || undefined}
          aria-describedby={described}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={text}
          data-value={value}
          onFocus={(event) => {
            focused.current = true;
            if (disabled) return;
            event.currentTarget.select();
            setTyped(null);
            setNavigated(false);
            setHi(highlightedIndex(current, null));
            setBad(false);
            setHint("");
            setOpen(true);
          }}
          onBlur={() => {
            focused.current = false;
            const parsed = parseTimeOfDay(text);
            if (parsed === undefined) {
              setText(shownText(value));
              setOpen(false);
              setBad(false);
              setHint("");
              setTyped(null);
              return;
            }
            commit(parsed);
          }}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            reveal(parseTimeOfDay(next));
          }}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-[13px] leading-[18px] tabular-nums text-ink outline-none disabled:opacity-50"
        />
      </span>
      <span id={hintId} aria-live="polite" className={cn("text-[11px] leading-4", hint ? cn("mt-0.5 whitespace-nowrap", bad ? "text-danger" : "text-accent-text") : "sr-only")}>{hint}</span>
      {showing && typeof document !== "undefined" && createPortal(
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          onMouseDown={(event) => event.preventDefault()}
          style={{ position: "fixed", ...place, visibility: place ? undefined : "hidden" }}
          className={cn(MENU_BOX, "z-[80] overflow-y-auto overscroll-contain p-1.5 origin-top-left transition-[opacity,transform] duration-ui ease-out-quint starting:scale-[0.98] starting:-translate-y-1 starting:opacity-0")}
        >
          {choices.map((choice, index) => (
            <TimeOption key={`${choice.minutes}-${choice.typed ? "t" : "q"}`} choice={choice} index={index} selected={index === active} listId={listId} onTake={commit} onPoint={(at) => { setHi(at); setNavigated(false); }} />
          ))}
        </div>,
        document.body,
      )}
    </span>
  );
}
