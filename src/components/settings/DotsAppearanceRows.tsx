// Settings > Appearance > Accessibility while the Dots theme is worn (#8718):
// the contrast and text size rows follow that app's published controls, in
// place of the two rows every other theme shows. Contrast is a menu apart
// from light and dark (System, Medium, Increased); text size is minus, plus
// and Reset. Both write the person's own accessibility keys
// (accessibility-preferences.ts), so a bot and the person's other devices
// read the same choice.
import { Minus, Plus } from "lucide-react";
import { contrastChoice, textSizeChoice } from "@/lib/accessibility-preferences";
import { DOTS_CONTRAST_CHOICES, DOTS_TEXT_SIZES, stepDotsTextSize } from "@/lib/dots-appearance";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { CompactRow, PILL, PillSelect } from "../SettingsPrimitives";

const STEP = cn(PILL, "w-[30px] shrink-0");
// The settings window's .ui-button rule sets 14px of inline padding and
// outranks a utility, which leaves a 30px step 2px for its glyph. Inline
// padding keeps the 14px mark at full size.
const STEP_BOX = { paddingInline: 0, flexShrink: 0 } as const;
const STEP_ICON = { width: 14, height: 14, flexShrink: 0 } as const;

export function DotsContrastRow() {
  const contrast = contrastChoice.use();
  return (
    <CompactRow label={t("settings.a11y.contrast.title")} rowId="highContrast">
      <PillSelect
        value={contrast}
        ariaLabel={t("settings.a11y.contrast.title")}
        onChange={(next) => contrastChoice.set(next)}
        options={DOTS_CONTRAST_CHOICES.map((id) => ({ value: id, label: t(`settings.dots.contrast.${id}`) }))}
      />
    </CompactRow>
  );
}

export function DotsTextSizeRow() {
  const size = textSizeChoice.use();
  const label = size === "small" ? t("settings.dots.textSize.small") : t(`settings.a11y.textSize.${size}`);
  return (
    <CompactRow label={t("settings.a11y.textSize.title")} rowId="textSize">
      <button type="button" className={STEP} style={STEP_BOX} data-text-size-step="smaller" aria-label={t("settings.dots.textSize.smaller")} title={t("settings.dots.textSize.smaller")} disabled={size === DOTS_TEXT_SIZES[0]} onClick={() => textSizeChoice.set(stepDotsTextSize(size, -1))}>
        <Minus size={14} style={STEP_ICON} aria-hidden="true" />
      </button>
      <span data-text-size-value={size} aria-live="polite" className="min-w-[72px] text-center text-[13px] leading-[18px] text-ink-secondary">{label}</span>
      <button type="button" className={STEP} style={STEP_BOX} data-text-size-step="larger" aria-label={t("settings.dots.textSize.larger")} title={t("settings.dots.textSize.larger")} disabled={size === DOTS_TEXT_SIZES[DOTS_TEXT_SIZES.length - 1]} onClick={() => textSizeChoice.set(stepDotsTextSize(size, 1))}>
        <Plus size={14} style={STEP_ICON} aria-hidden="true" />
      </button>
      <button type="button" className={PILL} data-text-size-step="reset" disabled={size === "default"} onClick={() => textSizeChoice.set("default")}>
        {t("settings.dots.textSize.reset")}
      </button>
    </CompactRow>
  );
}
