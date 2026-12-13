// The one colour picker: a saturation area, a hue slider, a hex field that
// also accepts rgb(), and the skin and mascot swatches. The preview draws
// the bot's own mascot in the colour (the owl when no appearance is passed),
// the name in the tone toneForSurface picks above a reply bubble, and a
// white-text chip deepened to 4.5:1.
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { activeLocale, t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { BotAvatar, type BotAvatarProps } from "@/components/Avatar";
import type { MausColor } from "@/lib/mascot";
import type { MascotSkinId } from "../../shared/mascot-skins";
import { completeMascotLook, withEngineLook, type MascotLook } from "../../shared/mascot-look";
import { FIELD } from "./SettingsPrimitives";
import {
  clamp,
  colourReadout,
  formatRatio,
  HEX_APPLY_PAUSE_MS,
  hexToHsv,
  hsvToHex,
  parseColourInput,
  type ColourReadout,
  type Hsv,
} from "@/lib/colour-parse";
import { mascotPresetGroups, SKIN_COLOUR_PRESETS, type ColourPreset } from "@/lib/colour-presets";
import "./colour-picker.css";

const HEX_PREFIX = /^#?[0-9a-f]{0,6}$/i;
const HEX_COMPLETE = /^#?[0-9a-f]{3}$|^#?[0-9a-f]{6}$/i;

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

/** The bot the preview draws. Absent, the preview is the owl in the chosen colour. */
export type ColourPreviewAppearance = {
  color: MausColor;
  mascotSkin?: MascotSkinId | null;
  mascotLook?: MascotLook | null;
};

/** The shared avatar, in the colour the picker currently holds. */
function previewBot(hex: string, appearance?: ColourPreviewAppearance): BotAvatarProps["bot"] {
  return {
    color: appearance?.color ?? "green",
    mascotSkin: appearance?.mascotSkin ?? null,
    mascotLook: withEngineLook(completeMascotLook(appearance?.mascotLook ?? { character: "owl" }), { bodyColor: hex }),
  };
}

export function ColourPicker({ value, onChange, label, previewName, appearance, surface, fieldKey, className, disabled }: {
  /** A #rrggbb colour. */
  value: string;
  onChange: (hex: string) => void;
  /** Spoken name of this colour (the field, or the free colour). */
  label: string;
  /** The words drawn on the surface, in the tone that reads. */
  previewName: string;
  /** The bot whose mascot the preview draws, in the colour being chosen. */
  appearance?: ColourPreviewAppearance;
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
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ onChange, canonicalValue });
  latest.current = { onChange, canonicalValue };

  const clearPause = () => {
    if (pauseTimer.current !== null) {
      clearTimeout(pauseTimer.current);
      pauseTimer.current = null;
    }
  };

  const commitText = (text: string) => {
    const parsed = parseColourInput(text);
    if (!parsed) return false;
    setBad(false);
    if (parsed !== latest.current.canonicalValue) latest.current.onChange(parsed);
    return true;
  };

  // A 3-digit hex is also the start of a 6-digit one, so it waits. Enter applies at once.
  const armHexPause = (text: string) => {
    clearPause();
    const trimmed = text.trim();
    if (!HEX_COMPLETE.test(trimmed)) return;
    pauseTimer.current = setTimeout(() => {
      pauseTimer.current = null;
      commitText(trimmed);
    }, HEX_APPLY_PAUSE_MS);
  };

  // A grey has no hue. Keep the hue the person last used while the hex the
  // sliders would produce is still the value they hold.
  useEffect(() => {
    setHsv((current) => {
      const produced = hsvToHex(current.h, current.s, current.v).toLowerCase();
      return produced === canonicalValue ? current : safeHsv(canonicalValue);
    });
  }, [canonicalValue]);

  useEffect(() => {
    clearPause();
    setDraft((current) => (parseColourInput(current) === canonicalValue ? current : canonicalValue));
    setBad(false);
  }, [canonicalValue]);

  useEffect(() => clearPause, []);

  const surfaceHex = surface ?? readAppSurface();
  const readout = colourReadout(canonicalValue, surfaceHex);
  const locale = activeLocale();
  const title = previewName !== label ? t("mascotPicker.color.group", { name: previewName }) : label;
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
    <div className={cn("flex flex-col gap-2", className)} data-colour-picker="" data-colour-value={canonicalValue} role="group" aria-label={title}>
      <span data-colour-heading="" className="text-[13px] font-semibold leading-[18px] text-ink">{title}</span>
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
      <div className="flex items-center gap-2">
        <span data-colour-current="" aria-hidden="true" className="size-8 shrink-0 rounded-full border-[0.5px] border-border" style={{ background: canonicalValue }} />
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
            const trimmed = text.trim();
            if (!trimmed) {
              clearPause();
              setBad(false);
              return;
            }
            // A hex waits until it is 3 or 6 digits and the person pauses, or presses Enter.
            if (HEX_PREFIX.test(trimmed)) {
              setBad(false);
              armHexPause(trimmed);
              return;
            }
            clearPause();
            const parsed = parseColourInput(text);
            if (!parsed) {
              setBad(true);
              return;
            }
            setBad(false);
            if (parsed !== canonicalValue) onChange(parsed);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            clearPause();
            if (!commitText(draft)) setBad(Boolean(draft.trim()));
          }}
          onBlur={() => {
            clearPause();
            const parsed = parseColourInput(draft);
            if (parsed) {
              setBad(false);
              if (parsed !== canonicalValue) onChange(parsed);
              setDraft(parsed);
              return;
            }
            setDraft(canonicalValue);
            setBad(false);
          }}
          className={cn(FIELD, "min-w-0 flex-1 font-mono")}
        />
      </div>
      <p id={hintId} className={cn("m-0 text-[12px] leading-4", bad ? "text-danger" : "text-ink-secondary")} aria-live="polite">{hint}</p>
      <PresetRow title={t("colourPicker.presets.skins")} presets={SKIN_COLOUR_PRESETS} current={canonicalValue} disabled={disabled} onPick={pick} />
      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] leading-4 text-ink-secondary">{t("colourPicker.presets.mascots")}</span>
        <div className="flex max-h-24 flex-col gap-1.5 overflow-y-auto">
          {MASCOT_GROUPS.map((group) => (
            <div key={group.group} className="flex flex-wrap gap-1.5" role="group" aria-label={t(group.label)}>
              {group.swatches.map((swatch) => (
                <Swatch key={swatch.id} id={swatch.id} hex={swatch.hex} name={t(swatch.label)} pressed={swatch.hex === canonicalValue} disabled={disabled} onPick={pick} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <ColourPreview name={previewName} hex={canonicalValue} appearance={appearance} surface={surfaceHex} readout={readout} locale={locale} />
    </div>
  );
}

function ColourPreview({ name, hex, appearance, surface, readout, locale }: {
  name: string;
  hex: string;
  appearance?: ColourPreviewAppearance;
  surface: string;
  readout: ColourReadout;
  locale: string;
}) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border-[0.5px] border-hairline-weak p-3.5" style={{ background: surface }} data-colour-preview="">
      <span className="text-[12px] leading-4 text-ink-secondary">{t("colourPicker.preview")}</span>
      <div className="flex items-center gap-2.5" data-colour-mascot="">
        <BotAvatar bot={previewBot(hex, appearance)} size={40} animated={false} trackPointer={false} />
        <span className="text-[14px] font-semibold leading-5 text-ink">{name}</span>
      </div>
      <div className="flex flex-col gap-1">
        <span data-colour-name="" data-colour-tone={readout.tone} className="text-[12px] font-semibold leading-4" style={{ color: readout.tone }}>{name}</span>
        <p data-colour-bubble="" className="m-0 w-fit max-w-full rounded-[18px] bg-bubble-bot px-3 py-[7px] text-[14px] leading-5 text-ink">{t("colourPicker.sample")}</p>
      </div>
      <span data-colour-chip="" data-colour-chip-value={readout.chip} className="inline-flex h-[26px] w-fit items-center rounded-full px-2.5 text-[12.5px] font-medium" style={{ background: readout.chip, color: "#ffffff" }}>{name}</span>
      <p className="m-0 text-[12px] leading-4 text-ink-secondary">{t("colourPicker.tone", { tone: readout.tone, ratio: formatRatio(readout.toneOnSurface, locale) })}</p>
      {readout.surfaceWarns && (
        <p className="m-0 text-[12px] leading-4 text-warning" data-colour-warn="">{t("colourPicker.warn", { ratio: formatRatio(readout.onSurface, locale), tone: readout.tone })}</p>
      )}
      <p className={cn("m-0 text-[12px] leading-4", readout.whiteWarns ? "text-warning" : "text-ink-secondary")} data-colour-white="" {...(readout.whiteWarns ? { "data-colour-white-warn": "" } : {})}>
        {readout.whiteWarns
          ? t("colourPicker.whiteWarn", { ratio: formatRatio(readout.whiteOn, locale), chip: readout.chip, chipRatio: formatRatio(readout.whiteOnChip, locale) })
          : t("colourPicker.whiteOk", { ratio: formatRatio(readout.whiteOn, locale) })}
      </p>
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
