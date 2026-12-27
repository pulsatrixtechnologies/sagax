// The pieces the context and plan panels are drawn with (#10385): the ring,
// the bars, the parts of the window, the quiet controls.
import { ChevronDown, ChevronRight, Info, Minimize2 } from "lucide-react";
import { useId, useRef, useState, type CSSProperties } from "react";

import { CHART_PALETTE } from "@/lib/chart-palette";
import { cn } from "@/lib/cn";
import { atTime, shareText, tokensText, type ContextHalf } from "@/lib/composer-meter";
import { t } from "@/lib/i18n";
import type { MeasureTone } from "@/lib/usage-pill";
import { AnchoredPopover } from "../AnchoredPopover";
import { PART_LABEL, type BreakdownKey, type BreakdownPart } from "../dev-pods/context-breakdown";
import { useSkinScheme } from "../rich-ui";
import { PillSelect } from "../SettingsPrimitives";
import { TIP, useDisclosure } from "./MeterButton";

export const INK: Record<MeasureTone, string> = { quiet: "text-ink-secondary", warning: "text-warning", danger: "text-danger" };
export const FIGURE: Record<MeasureTone, string> = { quiet: "text-ink", warning: "text-warning", danger: "text-danger" };
export const HEADING = "text-[13px] font-medium leading-[18px] text-ink-secondary";
export const CAPTION = "text-[12px] leading-4 text-ink-secondary";
/** A small text control: its hit area is 44px on a touch screen (.meter-hit). */
export const LINK = "meter-hit rounded-md text-[13px] leading-[18px] text-ink-secondary outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-focus";

export function Ring({ percent, tone, size = 18, pending = false }: { percent: number; tone: MeasureTone; size?: number; pending?: boolean }) {
  const stroke = 2.5;
  const r = (size - stroke) / 2;
  const c = size / 2;
  const drawn = pending ? 30 : Math.min(100, percent);
  return (
    <svg data-meter-ring={drawn} width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="none" strokeWidth={stroke} aria-hidden="true"
      className={cn("shrink-0", INK[tone], pending && "motion-safe:animate-spin")}>
      <circle cx={c} cy={c} r={r} stroke="currentColor" strokeOpacity={0.3} />
      {drawn > 0 && <circle cx={c} cy={c} r={r} stroke="currentColor" strokeLinecap="round" pathLength={100} strokeDasharray={`${drawn} 100`} transform={`rotate(-90 ${c} ${c})`} className={pending ? undefined : "rolling-meter"} />}
    </svg>
  );
}

export function Bar({ percent, tone, label, height = 6, className }: { percent: number; tone: MeasureTone; label: string; height?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const scheme = useSkinScheme(ref);
  return (
    <span ref={ref} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      className={cn("block w-full overflow-hidden rounded-full bg-ink/12", className)} style={{ height }}>
      <span data-tone={tone} className="meter-fill meter-grow block h-full rounded-full" style={{ width: `${Math.min(100, percent)}%`, "--meter-blue": CHART_PALETTE[scheme][0] } as CSSProperties} />
    </span>
  );
}

/** The palette's slots in the reference's order: blue, orange, green, amber; the engine's share stays grey. */
const PART_SLOT: Record<Exclude<BreakdownKey, "engine">, number> = { messages: 0, prompt: 1, tools: 2, skills: 3, agents: 4, memory: 6 };
/** From 75% the whole bar takes the ring's colour: its parts are steps of that one colour, in the list too. */
const TONE_STEP = [1, 0.78, 0.66, 0.56, 0.47, 0.39, 0.32];
function partFill(key: BreakdownKey, index: number, tone: MeasureTone, scheme: "light" | "dark"): CSSProperties {
  if (tone !== "quiet") return { background: `var(--color-${tone})`, opacity: TONE_STEP[index] ?? 0.32 };
  return { background: key === "engine" ? "color-mix(in srgb, var(--color-ink) 48%, transparent)" : CHART_PALETTE[scheme][PART_SLOT[key]] };
}

export interface ContextReading extends ContextHalf {
  /** Estimated from the sizes the server measured; none when it sent none. */
  parts: readonly BreakdownPart[];
}

/** The window's bar: one segment per part, the rest is free; one plain fill when the parts are not known. */
export function SegmentedBar({ context, tone, height = 6 }: { context: ContextReading; tone: MeasureTone; height?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const scheme = useSkinScheme(ref);
  if (!context.parts.length) return <Bar percent={context.percent} tone={tone} label={t("model.settings.context")} height={height} />;
  return (
    <span ref={ref} role="meter" aria-label={t("model.settings.context")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, context.percent)}
      className="block w-full overflow-hidden rounded-full bg-ink/12" style={{ height }}>
      <span data-tone={tone} className="meter-grow flex h-full gap-[2px]">
        {context.parts.map((part, index) => (
          <span key={part.key} title={`${t(PART_LABEL[part.key])} · ${shareText(part.tokens, context.window)}`} className="h-full min-w-[3px] first:rounded-l-full"
            style={{ width: `${(part.tokens / context.window) * 100}%`, ...partFill(part.key, index, tone, scheme) }} />
        ))}
      </span>
    </span>
  );
}

/** Aligned by its digits: the separator keeps its own width, which some skins' tabular figures widen. */
export function Tokens({ n }: { n: number }) {
  const [whole, rest] = tokensText(n).split(/(?=[.,])/);
  return <span className="whitespace-nowrap tabular-nums">{whole}{rest && <><span className="[font-variant-numeric:normal]">{rest[0]}</span>{rest.slice(1)}</>}</span>;
}

export function PartsList({ context, tone }: { context: ContextReading; tone: MeasureTone }) {
  const ref = useRef<HTMLUListElement>(null);
  const scheme = useSkinScheme(ref);
  const free = Math.max(0, context.window - context.tokens);
  const row = "meter-rise grid grid-cols-[8px_minmax(0,1fr)_auto_3rem] items-center gap-x-2.5 py-0.5 text-[13px] leading-[18px]";
  return (
    <ul ref={ref} data-meter-parts="" className="flex flex-col">
      {context.parts.map((part, index) => (
        <li key={part.key} data-meter-part={part.key} className={row} style={{ "--i": index } as CSSProperties}>
          <span aria-hidden="true" className="size-2 rounded-[2.5px]" style={partFill(part.key, index, tone, scheme)} />
          <span className="truncate text-ink">{t(PART_LABEL[part.key])}</span>
          <span className="text-right text-ink-secondary">≈ <Tokens n={part.tokens} /></span>
          <span className="text-right tabular-nums text-ink-secondary">{shareText(part.tokens, context.window)}</span>
        </li>
      ))}
      <li data-meter-part="free" className={cn(row, context.parts.length > 0 && "mt-1.5")} style={{ "--i": context.parts.length } as CSSProperties}>
        <span aria-hidden="true" className="size-2 rounded-[2.5px] bg-ink/20" />
        <span className="truncate text-ink">{t("composer.meter.free")}</span>
        <span className="text-right text-ink-secondary"><Tokens n={free} /></span>
        <span className="text-right tabular-nums text-ink-secondary">{shareText(free, context.window)}</span>
      </li>
    </ul>
  );
}

/** One sentence of help, on hover, focus or a tap. */
export function InfoTip({ text }: { text: string }) {
  const root = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button ref={root} type="button" aria-label={t("composer.meter.help")} aria-describedby={open ? id : undefined}
        onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}
        className={cn(LINK, "inline-flex size-[18px] shrink-0 items-center justify-center rounded-full")}>
        <Info size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && <AnchoredPopover anchorRef={root} side="top" align="center" gap={6} id={id} role="tooltip" className={cn(TIP, "max-w-[260px] leading-[17px]")}>{text}</AnchoredPopover>}
    </>
  );
}

export function Chevron({ open, right = false }: { open: boolean; right?: boolean }) {
  const Icon = right ? ChevronRight : ChevronDown;
  return <Icon size={14} aria-hidden="true" className={cn("shrink-0 transition-transform duration-ui ease-out-quint", open && (right ? "rotate-90" : "rotate-180"))} />;
}

export interface CompactAction { busy: boolean; pending: boolean; run: () => void }

/** Quiet while there is room; the app's button once the conversation is nearly full. */
export function CompactNow({ action, tone, short = false }: { action: CompactAction; tone: MeasureTone; short?: boolean }) {
  const { busy, pending, run } = action;
  return (
    <button type="button" data-composer-meter-compact="" disabled={busy || pending} onClick={run}
      title={busy ? t("contextWarning.busy") : t("composer.meter.summary")}
      onKeyDown={(event) => {
        // A held key can still repeat after Tab moves focus here.
        if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
      }}
      className={cn("shrink-0 gap-1.5 whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50",
        tone === "quiet" ? cn(LINK, "inline-flex items-center") : "ui-button meter-hit -my-1.5")}>
      <Minimize2 size={14} aria-hidden="true" />
      {pending ? t("contextWarning.compacting") : t(short ? "devPods.context.compact" : "contextWarning.compactNow")}
    </button>
  );
}

export interface CompactAtSetting {
  /** The bot's own point: a share of the window (under 1) or tokens; null follows the server. */
  value: number | null;
  /** Where "Auto" folds, as a share of the window; absent when the server did not say. */
  autoAt?: number;
  onChange: (value: number | null) => void;
}

const STEPS = [0.5, 0.75, 0.9];

export function CompactAt({ setting }: { setting: CompactAtSetting }) {
  const { value, onChange } = setting;
  const label = t("composer.meter.autoCompact");
  const name = (step: number) => (step < 1 ? t("usage.limits.figure", { percent: Math.round(step * 100) }) : tokensText(step));
  const auto = [t("composer.meter.auto"), setting.autoAt === undefined ? "" : t("usage.limits.figure", { percent: setting.autoAt })].filter(Boolean).join(" · ");
  // a point set elsewhere (a token count, another share) keeps its own row
  const steps = value === null || STEPS.includes(value) ? STEPS : [...STEPS, value].sort((a, b) => a - b);
  return (
    <div data-meter-compact-at="" className="flex items-center gap-1.5">
      <span className="text-[13px] leading-[18px] text-ink">{label}</span>
      <InfoTip text={t("composer.meter.autoCompactHelp")} />
      <span className="meter-select ml-auto shrink-0">
        <PillSelect ariaLabel={label} value={value === null ? "auto" : String(value)} onChange={(next) => onChange(next === "auto" ? null : Number(next))}
          options={[{ value: "auto", label: auto }, ...steps.map((step) => ({ value: String(step), label: name(step) }))]} />
      </span>
    </div>
  );
}

export function Servers({ names }: { names: readonly string[] }) {
  const { open, shown, leaving, toggle } = useDisclosure();
  if (!names.length) return null;
  return (
    <div className="mt-2.5">
      <button data-flip="" data-meter-servers="" type="button" aria-expanded={shown} onClick={toggle} className={cn(LINK, "flex w-full items-center gap-1.5")}>
        <span className="-ml-[3px] flex w-[14px]"><Chevron open={shown} right /></span>
        <span className="flex-1 text-left text-ink">{t("composer.meter.servers")}</span>
        <span className="tabular-nums">{names.length}</span>
      </button>
      {open && <ul data-leaving={leaving ? "" : undefined} className="meter-detail pl-[18px] pt-1 text-[13px] leading-5 text-ink-secondary">{names.map((name) => <li key={name} className="wrap-anywhere">{name}</li>)}</ul>}
    </div>
  );
}

export const resetLine = (at: number | undefined) => (at === undefined ? "" : t("composer.meter.resets", { when: atTime(at) }));
