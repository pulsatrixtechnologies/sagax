// The light model menu (M-20261216-012, lot L4b; mockup E5 A, chosen
// D-20261216-038): one column, one level. The four modes, the favorites
// (five at most) and the model in use, "More models" opening the cascade
// the day's menu opens (ModelPanel's providers level, anchored on this
// row), and the effort as segmented buttons under the last hairline, the
// one effort rule of src/lib/effort-pick.ts. Every choice closes the menu:
// two clicks from the chip to a level sent. Off, this component IS
// ModeMenu, unchanged. M-20261130-015: every row comes from `sections`
// alone, no provider list of its own.
import type { ReactNode } from "react";
import { Check, ChevronRight, Star } from "lucide-react";

import { t } from "@/lib/i18n";
import { effortLabel } from "@/lib/effort-label";
import { effortSend } from "@/lib/effort-pick";
import { isUltracodeEffort } from "../../shared/ultracode-effort";
import type { ModelMenuRow, ModelMenuSection } from "@/lib/model-menu";
import type { ReasoningRow } from "../../shared/mode-menu";
import type { EffortLevel } from "../../shared/wire";
import { MENU_SEPARATOR, ModeMenu, type ModeMenuProps } from "./ModeMenu";
import { SegmentedChoice } from "./SegmentedChoice";

export interface LightModelMenuProps extends ModeMenuProps {
  light: boolean;
  /** The one list every row comes from (M-20261130-015). */
  sections: readonly ModelMenuSection[];
  onPickRow: (row: ModelMenuRow) => void;
  /** Opens the cascade the day's menu opens (its providers level). */
  onMoreModels: () => void;
  moreOpen?: boolean;
  autoOn?: boolean;
  /** The segmented effort bar; `row` is what effortRow/effort-pick gives. */
  effortBar?: { mode: string | null; modelDefault?: EffortLevel; row: ReasoningRow; onPick: (level: EffortLevel | undefined) => void; onClose?: () => void };
  variantRow?: ReactNode;
  /** The models alone, without the four modes over them: a layout whose
   * box control chooses a model (src/lib/interface-layout.ts, #8701). */
  modelsOnly?: boolean;
}

/** Five favorites at most, then the model in use when it is not one of them. */
export function lightFavoriteRows(sections: readonly ModelMenuSection[], autoOn: boolean | undefined): ModelMenuRow[] {
  const favorites = (sections.find((section) => section.key === "favorites")?.rows ?? []).slice(0, 5);
  const inUse = autoOn ? undefined : sections.flatMap((section) => section.rows).find((row) => row.current && row.kind === "model");
  return inUse && !favorites.some((row) => row.key === inUse.key) ? [...favorites, inUse] : favorites;
}

const LABEL_SLOT = "min-w-0 flex-1 truncate text-right text-[12px] text-popover-ink-secondary";

export function LightModelMenu(props: LightModelMenuProps) {
  const { light, sections, onPickRow, onMoreModels, moreOpen, autoOn, effortBar, variantRow, modelsOnly, ...menu } = props;
  if (!light) return <ModeMenu {...menu} />;
  const favorites = lightFavoriteRows(sections, autoOn);
  const providers = sections.filter((section) => section.label && section.key !== "top" && section.key !== "favorites" && section.rows.length > 0);
  // the provider a row lives under: never the favorites section's own heading
  const providerLabelOf = (row: ModelMenuRow) => sections.find((section) => section.key !== "favorites" && section.label && section.rows.some((candidate) => candidate.key === row.key))?.label;
  // without the modes, the keyboard still lands on a row: the model in use, else the first one
  const leads = Boolean(modelsOnly) && !favorites.some((row) => row.current);
  const rowShape = "group flex h-9 items-center gap-1 rounded-lg hover:bg-popover-hover focus-within:bg-popover-hover";
  const buttonShape = "flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pl-2 text-left text-[13px] text-popover-ink outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50";
  return (
    <>
      {/* the four modes, ModeMenu itself, its tooltip and hold rules intact */}
      {!modelsOnly && <ModeMenu current={menu.current} resolutions={menu.resolutions} disabled={menu.disabled} onPick={menu.onPick} onModeRest={menu.onModeRest} />}
      {!modelsOnly && <div role="separator" data-mode-separator="" className={MENU_SEPARATOR} />}
      {favorites.map((row, index) => (
        <div key={row.key} className={rowShape}>
          <button type="button" role="radio" aria-checked={row.current} disabled={menu.disabled || Boolean(row.unavailable)}
            data-mode-favorite={row.key} data-model-panel-row={row.key} data-model-option={row.modelId}
            title={row.unavailable ?? [row.title ?? row.label, providerLabelOf(row)].filter(Boolean).join(" · ")}
            tabIndex={row.current || (leads && index === 0) ? 0 : -1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPickRow(row)}
            className={buttonShape}>
            <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center text-popover-ink-secondary"><Star size={14} strokeWidth={1.75} /></span>
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
            {providerLabelOf(row) && <span data-mode-favorite-provider="" className={LABEL_SLOT}>{providerLabelOf(row)}</span>}
            <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center">{row.current && <Check size={14} className="text-popover-accent" />}</span>
          </button>
        </div>
      ))}
      {providers.length > 0 && (
        <div className={rowShape}>
          <button type="button" aria-haspopup="menu" aria-expanded={moreOpen}
            data-mode-row="more" data-light-more-models="" data-model-panel-row="mode:more"
            tabIndex={leads && favorites.length === 0 ? 0 : -1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onMoreModels}
            className={buttonShape}>
            <span className="min-w-0 flex-1 truncate">{t("model.auto.rail")}</span>
            <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center"><ChevronRight size={14} className="text-popover-ink-secondary" /></span>
          </button>
        </div>
      )}
      {effortBar?.row.shown && (
        <div data-model-light-effort="" className="shrink-0 border-t border-popover-hairline px-3.5 pb-2 pt-2">
          <div className="flex items-baseline justify-between gap-3 pb-2">
            <span className="shrink-0 text-[12px] leading-4 text-popover-ink-secondary">{t("model.effort")}</span>
            <span className="min-w-0 truncate text-[12px] leading-4 text-popover-ink-secondary">
              {effortBar.row.disabled || effortBar.row.value ? effortLabel((effortBar.row.value ?? "") as EffortLevel) : effortBar.modelDefault ? effortLabel(effortBar.modelDefault) : t("model.defaultTag")}
            </span>
          </div>
          {variantRow ?? (effortBar.row.disabled ? (
            // a mode that imposes its level: a line of text, never greyed buttons
            <p data-model-light-effort-imposed="" data-mode-reasoning-imposed="" className="text-[12px] leading-5 text-popover-ink-secondary">
              {t("model.mode.effort.imposed")}
            </p>
          ) : (
            <SegmentedChoice<EffortLevel | "default"> label={t("model.effort.aria")} fill
              value={(effortBar.row.value as EffortLevel | undefined) ?? (effortBar.row.choices.includes(null) && effortBar.mode !== "auto" ? "default" : undefined)}
              onPick={(key) => {
                const level = key === "default" ? null : key;
                const on = (level ?? undefined) === (effortBar.row.value as EffortLevel | undefined);
                effortBar.onPick(effortSend({ mode: effortBar.mode, modelDefault: effortBar.modelDefault }, level, on));
                effortBar.onClose?.();
              }}
              options={effortBar.row.choices.map((choice) => {
                const level = choice === null ? undefined : (choice as EffortLevel);
                const refused = choice !== null && choice === effortBar.row.unavailable;
                return {
                  value: (choice ?? "default") as EffortLevel | "default",
                  disabled: refused,
                  title: refused ? t("acceptedChoices.unavailable") : level === undefined ? t("model.effort.defaultTitle") : isUltracodeEffort(level) ? t("model.effort.ultracodeHint") : t("model.effort.levelTitle", { level: effortLabel(level) }),
                  data: { "data-model-effort-choice": choice ?? "default", ...(refused ? { "data-choice-unavailable": "" } : {}) },
                  label: <span className={level !== undefined && isUltracodeEffort(level) ? "ultracode-effort-option" : undefined}>{level === undefined ? t("model.defaultTag") : effortLabel(level)}</span>,
                };
              })} />
          ))}
        </div>
      )}
    </>
  );
}
