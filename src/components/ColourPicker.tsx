// The one colour picker: a saturation area, a hue slider, a hex field that
// also accepts rgb(), and the skin and mascot swatches. The name under the
// area is painted with toneForSurface so it stays readable, and a line warns
// when the colour itself is under 4.5:1 on the surface.
import { useEffect, useId, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { activeLocale, t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { FIELD } from "./SettingsPrimitives";
import {
  clamp,
  colourReadout,
  formatRatio,
  hexToHsv,
  hsvToHex,
  parseColourInput,
  type Hsv,
} from "@/lib/colour-parse";
import { mascotPresetGroups, SKIN_COLOUR_PRESETS, type ColourPreset } from "@/lib/colour-presets";
import "./colour-picker.css";

const APP_SURFACE = "#121212";
const MASCOT_GROUPS = mascotPresetGroups();

function readAppSurface(): string {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return APP_SURFACE;
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--color-app").trim();
    return parseColourInput(raw) ?? APP_SURFACE;
  } catch {
    return APP_SURFACE;
  }
}

function safeHsv(hex: string): Hsv {
  try {
    return hexToHsv(hex);
  } catch {
    return { h: 0, s: 0, v: 0 };
  }
}

function roundUnit(n: number): number {
  return Math.round(clamp(n, 0, 1) * 1000) / 1000;
}

function wrapHue(h: number): number {
  return ((h % 360) + 360) % 360;
}

export function ColourPicker({ value, onChange, label, previewName, surface, fieldKey, className, disabled }: {
  /** A #rrggbb colour. */
  value: string;
  onChange: (hex: string) => void;
  /** Spoken name of this colour (the field, or the free colour). */
  label: string;
  /** The words drawn on the surface, in the tone that reads. */
  previewName: string;
  /** The surface the name sits on. Defaults to the app ground. */
  surface?: string;
  /** When set, the hex field keeps the custom editor's data attributes. */
  fieldKey?: string;
  className?: string;
  disabled?: boolean;
}) {
  const hexId = useId();
  const hintId = useId();
  const canonicalValue = parseColourInput(value) ?? "#000000";
  const [hsv, setHsv] = useState<Hsv>(() => safeHsv(canonicalValue));
  const [draft, setDraft] = useState(canonicalValue);
  const [bad, setBad] = useState(false);

  // A grey has no hue. Keep the hue the person last used while the hex the
  // sliders would produce is still the value they hold.
  useEffect(() => {
    setHsv((current) => {
      const produced = hsvToHex(current.h, current.s, current.v).toLowerCase();
      return produced === canonicalValue ? current : safeHsv(canonicalValue);
    });
  }, [canonicalValue]);

  useEffect(() => {
    setDraft((current) => (parseColourInput(current) === canonicalValue ? current : canonicalValue));
    setBad(false);
  }, [canonicalValue]);

  const surfaceHex = surface ?? readAppSurface();
  const readout = colourReadout(canonicalValue, surfaceHex);
  const locale = activeLocale();
  const commit = (next: Hsv) => {
    const rounded = { h: wrapHue(next.h), s: roundUnit(next.s), v: roundUnit(next.v) };
    setHsv(rounded);
    const hex = hsvToHex(rounded.h, rounded.s, rounded.v);
    if (hex.toLowerCase() !== canonicalValue) onChange(hex);
  };

  const place = (event: ReactPointerEvent<HTMLElement>, mode: "sv" | "hue") => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (mode === "sv") {
      commit({
        h: hsv.h,
        s: clamp((event.clientX - rect.left) / rect.width, 0, 1),
        v: clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1),
      });
      return;
    }
    commit({ h: clamp((event.clientX - rect.left) / rect.width, 0, 1) * 360, s: hsv.s, v: hsv.v });
  };

  const onPointerDown = (mode: "sv" | "hue") => (event: ReactPointerEvent<HTMLElement>) => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* the area still tracks the pointer */ }
    place(event, mode);
  };

  const onPointerMove = (mode: "sv" | "hue") => (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.currentTarget;
    if (typeof target.hasPointerCapture === "function" && !target.hasPointerCapture(event.pointerId)) return;
    place(event, mode);
  };

  const onSvKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (disabled) return;
    const step = event.shiftKey ? 0.1 : 0.02;
    let { s, v } = hsv;
    if (event.key === "ArrowRight") s += step;
    else if (event.key === "ArrowLeft") s -= step;
    else if (event.key === "ArrowUp") v += step;
    else if (event.key === "ArrowDown") v -= step;
    else return;
    event.preventDefault();
    event.stopPropagation();
    commit({ h: hsv.h, s, v });
  };

  const onHueKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (disabled) return;
    const step = event.shiftKey ? 15 : 3;
    let h = hsv.h;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") h += step;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") h -= step;
    else return;
    event.preventDefault();
    event.stopPropagation();
    commit({ h, s: hsv.s, v: hsv.v });
  };

  const pick = (hex: string) => {
    if (!disabled && hex.toLowerCase() !== canonicalValue) onChange(hex.toLowerCase());
  };

  const parsedDraft = parseColourInput(draft);
  const hint = bad
    ? t("colourPicker.bad")
    : parsedDraft && /rgb/i.test(draft)
      ? t("colourPicker.read", { hex: parsedDraft })
      : t("colourPicker.hint");
  const saturation = Math.round(hsv.s * 100);
  const brightness = Math.round(hsv.v * 100);

  return (
    <div className={cn("flex flex-col gap-2", className)} data-colour-picker="" data-colour-value={canonicalValue} role="group" aria-label={label}>
      <span className="text-[13px] leading-[18px] text-ink">{label}</span>
      <div
        className="colour-sv"
        data-colour-sv=""
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={t("colourPicker.saturation")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={saturation}
        aria-valuetext={t("colourPicker.valuetext", { saturation, brightness })}
        style={{ "--colour-h": hsv.h } as CSSProperties}
        onPointerDown={onPointerDown("sv")}
        onPointerMove={onPointerMove("sv")}
        onKeyDown={onSvKey}
      >
        <span className="colour-thumb" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
      </div>
      <div
        className="colour-hue"
        data-colour-hue=""
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-orientation="horizontal"
        aria-label={t("colourPicker.hue")}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h) % 360}
        onPointerDown={onPointerDown("hue")}
        onPointerMove={onPointerMove("hue")}
        onKeyDown={onHueKey}
      >
        <span className="colour-thumb" style={{ left: `${(wrapHue(hsv.h) / 360) * 100}%` }} />
      </div>
      <input
        id={hexId}
        type="text"
        value={draft}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-label={t("settings.skin.custom.hex", { name: label })}
        aria-invalid={bad || undefined}
        aria-describedby={hintId}
        disabled={disabled}
        {...(fieldKey ? { "data-custom-hex": fieldKey, "data-custom-colour": fieldKey } : {})}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          if (!text.trim()) {
            setBad(false);
            return;
          }
          const parsed = parseColourInput(text);
          if (!parsed) {
            setBad(true);
            return;
          }
          setBad(false);
          if (parsed !== canonicalValue) onChange(parsed);
        }}
        onBlur={() => {
          const parsed = parseColourInput(draft);
          setDraft(parsed ?? canonicalValue);
          setBad(false);
        }}
        className={cn(FIELD, "font-mono")}
      />
      <p id={hintId} className={cn("m-0 text-[12px] leading-4", bad ? "text-danger" : "text-ink-secondary")} aria-live="polite">{hint}</p>
      <PresetRow title={t("colourPicker.presets.skins")} presets={SKIN_COLOUR_PRESETS} current={canonicalValue} disabled={disabled} onPick={pick} />
      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] leading-4 text-ink-secondary">{t("colourPicker.presets.mascots")}</span>
        <div className="flex max-h-24 flex-col gap-1.5 overflow-y-auto">
          {MASCOT_GROUPS.map((group) => (
            <div key={group.group} className="flex flex-wrap gap-1.5" role="group" aria-label={t(group.label)}>
              {group.swatches.map((swatch) => (
                <Swatch key={swatch.id} id={swatch.id} hex={swatch.hex} name={swatch.label ? t(swatch.label) : swatch.name} pressed={swatch.hex === canonicalValue} disabled={disabled} onPick={pick} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[12px] leading-4 text-ink-secondary">{t("colourPicker.preview")}</span>
        <div className="rounded-lg px-3 py-2" style={{ background: surfaceHex }}>
          <span data-colour-name="" data-colour-tone={readout.tone} className="text-[14px] font-medium leading-5" style={{ color: readout.tone }}>{previewName}</span>
        </div>
        <p className="m-0 text-[12px] leading-4 text-ink-secondary">{t("colourPicker.tone", { tone: readout.tone, ratio: formatRatio(readout.toneOnSurface, locale) })}</p>
        {readout.surfaceWarns && (
          <p className="m-0 text-[12px] leading-4 text-warning" data-colour-warn="">{t("colourPicker.warn", { ratio: formatRatio(readout.onSurface, locale), tone: readout.tone })}</p>
        )}
        <p className={cn("m-0 text-[12px] leading-4", readout.whiteWarns ? "text-warning" : "text-ink-secondary")} data-colour-white="" {...(readout.whiteWarns ? { "data-colour-white-warn": "" } : {})}>
          {t(readout.whiteWarns ? "colourPicker.whiteWarn" : "colourPicker.whiteOk", { ratio: formatRatio(readout.whiteOn, locale) })}
        </p>
      </div>
    </div>
  );
}

function PresetRow({ title, presets, current, disabled, onPick }: {
  title: string;
  presets: readonly ColourPreset[];
  current: string;
  disabled?: boolean;
  onPick: (hex: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12px] leading-4 text-ink-secondary">{title}</span>
      <div className="flex flex-wrap gap-1.5">
        {presets.map((preset) => (
          <Swatch key={preset.id} id={preset.id} hex={preset.hex} name={t(preset.label)} pressed={preset.hex === current} disabled={disabled} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

function Swatch({ id, hex, name, pressed, disabled, onPick }: {
  id: string;
  hex: string;
  name: string;
  pressed: boolean;
  disabled?: boolean;
  onPick: (hex: string) => void;
}) {
  return (
    <button
      type="button"
      data-colour-preset={id}
      aria-label={name}
      title={name}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => onPick(hex)}
      className="size-[22px] shrink-0 rounded-full border-[0.5px] border-border"
      style={{ background: hex }}
    />
  );
}
