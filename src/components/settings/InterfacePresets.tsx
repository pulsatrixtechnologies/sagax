import { SettingBadge, useSettingChanged } from "./SettingsNews";
// Settings > Appearance > Presets (M-20261217-036, lot P1): one tile per
// preset, drawn with the app's own parts, never an image: the skin block
// styles the miniature through its `data-skin` (as SkinPicker's Miniature),
// the skeleton is the layout's shape from src/lib/interface-layout.ts. The
// worn preset carries the check; once a setting moved the screen says Custom
// and a tile click asks first. The row sizes each tile by its own label: a
// tile is never narrower than its label on one line, and the spare width of
// the row is shared equally, so no label wraps or clamps and every tile
// stands the same height (#8539). Applying writes through applyInterfacePreset,
// which never touches what a bot does. The Layout row under the tiles takes
// the layout alone.
import { Check } from "lucide-react";
import { applyInterfacePreset, INTERFACE_PRESETS, INTERFACE_PRESET_IDS, useWornInterfacePreset, wornInterfacePreset, type InterfacePresetId } from "@/lib/interface-presets";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice, layoutOfferedOn, type InterfaceLayoutId } from "@/lib/interface-layout";
import { useSidebarViewport } from "@/lib/sidebar-preferences";
import { defaultVariant, findFamily, placeOfSkin, variantSkin } from "@/lib/skin-families";
import { readSkin, readSkinTint, type SkinId } from "@/lib/skins";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useConfirm } from "../ConfirmProvider";
import { CompactRow, PillSelect, SettingsGroup } from "../SettingsPrimitives";

/** The preset's theme family in the worn colour scheme. */
function presetSkin(id: InterfacePresetId): SkinId {
  const family = findFamily(INTERFACE_PRESETS[id].theme);
  if (!family) return "pulsatrix";
  const scheme = placeOfSkin(readSkin(), readSkinTint()).scheme;
  return variantSkin(defaultVariant(family, scheme, null), scheme);
}

/** The layout's window at about 1/14 scale: its left, its head, its composer. */
function PresetMiniature({ id }: { id: InterfacePresetId }) {
  const layout = INTERFACE_LAYOUTS[INTERFACE_PRESETS[id].layout];
  return (
    <div
      data-skin={presetSkin(id)}
      aria-hidden="true"
      className="flex h-[72px] w-full overflow-hidden rounded-lg bg-app ring-1 ring-hairline/60"
    >
      {layout.left === "bots" && (
        <div className="flex w-[28px] shrink-0 flex-col gap-[3px] border-r border-hairline bg-panel p-[4px]">
          {layout.pinnedAs === "grid" ? (
            <span className="grid grid-cols-2 gap-[3px]">
              <span className="h-[9px] rounded-sm bg-accent/70" /><span className="h-[9px] rounded-sm bg-raised" />
              <span className="h-[9px] rounded-sm bg-raised" /><span className="h-[9px] rounded-sm bg-raised" />
            </span>
          ) : (
            <>
              <span className="h-[11px] rounded-sm bg-accent/70" />
              <span className="h-[3px] w-[85%] rounded-full bg-ink-secondary/30" />
              <span className="h-[3px] w-[70%] rounded-full bg-ink-secondary/30" />
              <span className="h-[3px] w-[78%] rounded-full bg-ink-secondary/30" />
            </>
          )}
        </div>
      )}
      {layout.left === "places" && (
        <div className="flex w-[30px] shrink-0 flex-col gap-[3px] border-r border-hairline bg-panel p-[4px]">
          <span className="h-[4px] w-[60%] rounded-full bg-ink/50" />
          <span className="h-[3px] w-[85%] rounded-full bg-ink-secondary/30" />
          <span className="h-[3px] w-[70%] rounded-full bg-ink-secondary/30" />
          <span className="h-[3px] w-[80%] rounded-full bg-ink-secondary/30" />
          <span className="mt-auto h-[4px] w-[65%] rounded-full bg-ink-secondary/40" />
        </div>
      )}
      {layout.left === "rail" && (
        <>
          <div className="flex w-[9px] shrink-0 flex-col items-center gap-[3px] bg-panel pt-[5px]">
            <span className="size-[5px] rounded-full bg-accent" />
            <span className="size-[5px] rounded-full bg-ink-secondary/40" />
            <span className="size-[5px] rounded-full bg-ink-secondary/40" />
          </div>
          <div className="flex w-[20px] shrink-0 flex-col gap-[3px] border-r border-hairline bg-panel p-[3px]">
            <span className="h-[3px] w-[80%] rounded-full bg-ink-secondary/30" />
            <span className="h-[3px] w-[65%] rounded-full bg-ink-secondary/30" />
            <span className="h-[3px] w-[72%] rounded-full bg-ink-secondary/30" />
          </div>
        </>
      )}
      <div className={cn("flex min-w-0 flex-1 flex-col gap-[4px] p-[6px]", layout.column === "centered" && "mx-[10%] border-x border-hairline")}>
        {layout.top === "pill" && <span className="mx-auto h-[6px] w-[26px] rounded-full bg-raised ring-1 ring-hairline" />}
        {layout.top === "breadcrumb" && <span className="h-[3px] w-[45%] rounded-full bg-ink-secondary/40" />}
        {layout.top === "rounds" && (
          <span className="mx-auto flex gap-[4px]">
            <span className="size-[7px] rounded-full bg-raised ring-1 ring-hairline" />
            <span className="size-[7px] rounded-full bg-accent" />
            <span className="size-[7px] rounded-full bg-raised ring-1 ring-hairline" />
          </span>
        )}
        {layout.top === "threadHead" && (
          <span className="flex items-center gap-[3px]">
            <span className="size-[8px] rounded-full bg-accent" />
            <span className="h-[4px] w-[18px] rounded-full bg-raised ring-1 ring-hairline" />
          </span>
        )}
        <span className="h-[12px] w-[58%] self-end rounded-md bg-bubble-user" />
        <div className="flex w-[88%] flex-col gap-[3px] rounded-md bg-card p-[4px]">
          <span className="h-[2px] w-full rounded-full bg-ink/45" />
          <span className="h-[2px] w-[70%] rounded-full bg-ink/45" />
        </div>
        {layout.composer.row === "inline" ? (
          <span className="mt-auto flex h-[11px] items-center gap-[3px] rounded-full bg-inset px-[4px] ring-1 ring-hairline">
            <span className="size-[5px] rounded-full bg-ink-secondary/40" />
            <span className="h-[2px] flex-1 rounded-full bg-ink-secondary/25" />
            <span className="size-[6px] rounded-full bg-accent" />
          </span>
        ) : (
          <span className="mt-auto h-[11px] rounded-full bg-inset ring-1 ring-hairline" />
        )}
        {layout.under === "tabs" && (
          <span className="flex justify-center gap-[6px]">
            <span className="h-[3px] w-[16px] rounded-full bg-accent/70" />
            <span className="h-[3px] w-[16px] rounded-full bg-ink-secondary/30" />
            <span className="h-[3px] w-[16px] rounded-full bg-ink-secondary/30" />
          </span>
        )}
      </div>
    </div>
  );
}

const presetName = (id: InterfacePresetId) => t(`settings.presets.${id}`);

/** Settings > Appearance > Presets: the five tiles, the check, Custom, and
 * the Layout row under them. */
export function InterfacePresets() {
  const changed = useSettingChanged();
  const worn = useWornInterfacePreset();
  const confirm = useConfirm();
  const layout = interfaceLayoutChoice.use();
  const viewport = useSidebarViewport();
  // A phone-only preset (D-20261219-001, #8729) keeps no tile and no row
  // option on a desktop window; a person already wearing it sees the default
  // layout here and keeps it on the phone (D-20261219-005).
  const offered = INTERFACE_PRESET_IDS.filter((id) => layoutOfferedOn(INTERFACE_PRESETS[id].layout, viewport));
  const rowLayout = layoutOfferedOn(layout, viewport) ? layout : "sagax";
  const apply = (id: InterfacePresetId) => {
    const run = () => { applyInterfacePreset(id); changed("interfacePresets"); };
    if (wornInterfacePreset() !== "customized") { run(); return; }
    void confirm({
      title: t("settings.presets.confirmTitle"),
      body: t("settings.presets.confirmBody"),
      confirmLabel: t("settings.presets.confirmApply"),
    }).then((ok) => { if (ok) run(); });
  };
  return (
    <SettingsGroup title={t("settings.presets.title")} groupId="interfacePresets" accessory={<SettingBadge id="interfacePresets" />}>
      <div
        data-settings-row="interfacePresets"
        data-settings-keywords={t("settings.presets.keywords")}
        className="flex flex-wrap gap-2 px-3.5 pb-2"
      >
        {offered.map((id) => (
          <button
            key={id}
            type="button"
            data-preset-tile={id}
            data-preset-worn={worn === id ? "" : undefined}
            aria-label={presetName(id)}
            aria-pressed={worn === id}
            onClick={() => apply(id)}
            className={cn(
              "flex min-w-max flex-1 cursor-pointer flex-col gap-1.5 rounded-[10px] p-1.5 text-left transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none",
              worn === id && "bg-selected",
            )}
          >
            <PresetMiniature id={id} />
            <span className="flex min-h-[36px] min-w-0 items-start gap-1.5 px-0.5 text-[13px] leading-[18px] text-ink">
              <span className="min-w-0 line-clamp-2">{presetName(id)}</span>
              {worn === id && <Check size={13} aria-hidden="true" className="ml-auto shrink-0 text-accent-text" />}
            </span>
          </button>
        ))}
      </div>
      <div data-presets-note="" className="px-3.5 pb-2.5 pt-1 text-[12px] leading-[16px] text-ink-secondary">
        {worn === "customized" ? (
          <span data-presets-custom="">
            <span className="font-medium text-ink">{t("settings.presets.custom")}</span>
            {" · "}
            {t("settings.presets.customLine")}
          </span>
        ) : t("settings.presets.intro")}
      </div>
      <CompactRow label={t("settings.presets.layout.title")} rowId="interfaceLayout" keywords={t("settings.presets.keywords")}>
        <PillSelect<InterfaceLayoutId>
          value={rowLayout}
          ariaLabel={t("settings.presets.layout.chooseAria")}
          onChange={(next) => { interfaceLayoutChoice.set(next); changed("interfacePresets"); }}
          options={offered.map((id) => ({ value: INTERFACE_PRESETS[id].layout, label: presetName(id) }))}
        />
      </CompactRow>
    </SettingsGroup>
  );
}