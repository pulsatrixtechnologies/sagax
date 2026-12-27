// A layout's own list of places and its More menu (interface presets, lot D1
// of M-20261217-036, #8300): Claude's column (lot D3a) and the Dots rail and
// list (lot D5a) draw it. Every row comes from the places registry
// (src/lib/places.ts) and is drawn by the sidebar's own place rows
// (SidebarPlaces) and popover menu: nothing here is a second copy of a place.
// The list is the Customize zone `places`: the person moves and hides its
// rows, and a hidden one waits under More.
import { Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { openExternalLink } from "@/lib/app-links";
import { SAGAX_MOBILE_URL } from "@/lib/account-menu";
import { openCommandPalette } from "@/lib/command-palette-open";
import { t } from "@/lib/i18n";
import type { InterfaceLayout } from "@/lib/interface-layout";
import { layOutPlaces, openPlace, type Place, type PlaceContext, type PlaceHandlers, type PlaceView } from "@/lib/places";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { ownProfileShown } from "@/state/store/reduce-profile";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { SidebarPlaces, placeRowClass, type SidebarPlace } from "./SidebarPlaces";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { UiMovable, useUiCustomize } from "./ui-customize";

/** Where the app runs, for the places that show only somewhere. */
export const PLACE_CONTEXT: PlaceContext = { mobileUrl: SAGAX_MOBILE_URL };

/** A place as a row of a menu (the More menu, the account menu): its own
 * key, name, icon and tour anchor; the host says what lights it and what it does. */
export function placeMenuItem(place: Place, row: Pick<SidebarMenuItem, "onSelect" | "active">): SidebarMenuItem {
  const Icon = place.icon;
  return { key: place.id, label: t(place.label), icon: <Icon size={18} />, ...(place.tourId ? { tourId: place.tourId } : {}), ...row };
}

/** The store, the palette and links, for a place opened from a list or a menu. */
export function usePlaceHandlers(onCompose: () => void = () => {}): PlaceHandlers {
  const dispatch = useStoreDispatch();
  return { dispatch, compose: onCompose, palette: openCommandPalette, link: (url) => void openExternalLink(url) };
}

/** A place row as an item of the Customize zone `places`; a row that is not a
 * place (the Dots layout's Conversations) is drawn as it is. */
export function movablePlace(ids: readonly string[], className: string) {
  return (row: SidebarPlace, node: ReactNode) => ids.includes(row.key)
    ? <UiMovable zoneId="places" id={row.key} label={row.label} list={ids} className={className}>{node}</UiMovable>
    : node;
}

export function PlacesList({ left, onCompose, iconOnly = false, lead, omit = [], onNavigate }: {
  left: InterfaceLayout["left"];
  onCompose: () => void;
  iconOnly?: boolean;
  /** A row before the places, which the zone does not order or hide. */
  lead?: SidebarPlace;
  /** Places the host draws with its own controls: neither listed nor under More. */
  omit?: readonly string[];
  /** Told after any row is chosen (the phone drawer closes). */
  onNavigate?: () => void;
}) {
  const handlers = usePlaceHandlers(onCompose);
  const view = useStoreSelector((state): PlaceView => ({ activeView: state.activeView, ownProfile: ownProfileShown(state) }), shallowEqual);
  const customize = useUiCustomize();
  const stored = useUiLayout();
  const zone = customize.active ? customize.draft.zones.places : stored.zones.places;
  const laid = layOutPlaces(left, zone, PLACE_CONTEXT);
  const list = laid.list.filter((place) => !omit.includes(place.id));
  const more = laid.more.filter((place) => !omit.includes(place.id));
  if (!lead && list.length === 0 && more.length === 0) return null;
  const open = (place: Place) => () => { openPlace(place, handlers, PLACE_CONTEXT); onNavigate?.(); };
  const placeRows: SidebarPlace[] = list.map((place) => ({
    key: place.id,
    label: t(place.label),
    icon: place.icon,
    active: place.active?.(view) ?? false,
    ...(place.tourId ? { tourId: place.tourId } : {}),
    onSelect: open(place),
  }));
  const rows = lead ? [{ ...lead, onSelect: () => { lead.onSelect(); onNavigate?.(); } }, ...placeRows] : placeRows;
  const movable = movablePlace(list.map((place) => place.id), "block w-full");
  return (
    <nav aria-label={t("ui.customize.zone.places")} data-places-list={left} className="flex w-full flex-col gap-0.5">
      <SidebarPlaces places={rows} iconOnly={iconOnly} divider={false} wrap={movable} />
      {more.length > 0 && (
        <SidebarPopoverMenu
          ariaLabel={t("chat.more")}
          placement="below-start"
          items={more.map((place) => placeMenuItem(place, { active: place.active?.(view) ?? false, onSelect: open(place) }))}
          renderTrigger={({ open: shown }) => (
            <span data-places-more="" className={placeRowClass(shown, iconOnly)}>
              <Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
              {!iconOnly && <span className="min-w-0 flex-1 truncate text-[13px] leading-5">{t("chat.more")}</span>}
            </span>
          )}
        />
      )}
    </nav>
  );
}
