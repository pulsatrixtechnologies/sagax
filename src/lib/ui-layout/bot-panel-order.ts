// The bot panel's two zones (M-20261203-037): its Activity sections and the
// round buttons at its top right, in the person's order and without the ones
// they hid. Also the one-step moves and the resets that the Customize mode and
// Settings > Appearance share, so both entry points run the same rule.
import { moveInZone, nudgeInZone, setComposerSide } from "./draft";
import { fillMissingAtDefault, orderedOf } from "./ordered-of";
import { defaultUiLayout } from "./preference";
import { defaultZoneOrder } from "./registry";
import type { BotPanelButtonId, BotPanelSectionId, UiLayoutV1, ZoneId, ZoneLayout } from "./types";
import { BOT_PANEL_BUTTON_IDS, BOT_PANEL_SECTION_IDS, COMPOSER_BAR_KNOWN_IDS } from "./types";

/** The Activity sections still shown, top to bottom. */
export function botPanelSectionOrder(zone: ZoneLayout): BotPanelSectionId[] {
  return orderedOf(zone, BOT_PANEL_SECTION_IDS) as BotPanelSectionId[];
}

/** The head buttons still shown, left to right. */
export function botPanelButtonOrder(zone: ZoneLayout): BotPanelButtonId[] {
  return orderedOf(zone, BOT_PANEL_BUTTON_IDS) as BotPanelButtonId[];
}

/** One step up (-1) or down (+1) among the shown items of one list of a zone
 * (a zone may hold several lists, as the bot page holds its tabs, its cards
 * and the panel's tabs): the item takes the place of its shown neighbour in
 * that list, whatever of another list sits between them. */
export function stepInList(layout: UiLayoutV1, zoneId: ZoneId, id: string, delta: -1 | 1, list: readonly string[]): UiLayoutV1 {
  const zone = layout.zones[zoneId];
  const shown = zone.order.filter((entry) => list.includes(entry));
  const at = shown.indexOf(id);
  const neighbour = at < 0 ? undefined : shown[at + delta];
  if (!neighbour) return layout;
  return moveInZone(layout, zoneId, id, zone.order.indexOf(neighbour));
}

/** One step in the message bar, read as one line with the message field in
 * it: the last button left of the field steps over to the right, the first
 * on the right steps over to the left, the others swap with a neighbour.
 * An id outside `drawn` is stepped over, so every press moves the button. */
export function stepComposerItem(layout: UiLayoutV1, id: string, delta: -1 | 1, drawn: readonly string[] = COMPOSER_BAR_KNOWN_IDS): UiLayoutV1 {
  const line = ({ zones: { composerBar: zone } }: UiLayoutV1) => [zone.order.slice(0, zone.left ?? 0), zone.order.slice(zone.left ?? 0)]
    .map((side) => side.filter((entry) => drawn.includes(entry)).join()).join("|");
  let next = stepComposerOnce(layout, id, delta);
  while (next !== layout && line(next) === line(layout)) {
    const further = stepComposerOnce(next, id, delta);
    if (further === next) break;
    next = further;
  }
  return next;
}

function stepComposerOnce(layout: UiLayoutV1, id: string, delta: -1 | 1): UiLayoutV1 {
  const zone = layout.zones.composerBar;
  const from = zone.order.indexOf(id);
  if (from < 0) return layout;
  const left = zone.left ?? 0;
  if (delta === 1 && from === left - 1) return setComposerSide(layout, id, "right");
  if (delta === -1 && from === left) return setComposerSide(layout, id, "left");
  return nudgeInZone(layout, "composerBar", id, delta);
}

/** A zone back to its default order, everything shown. The message bar keeps
 * where the usage pill sits: that place has its own row in Settings. */
export function resetZone(layout: UiLayoutV1, zoneId: ZoneId): UiLayoutV1 {
  const fresh = defaultUiLayout().zones[zoneId];
  const bar = layout.zones.composerBar;
  // the reset says the context's place goes on purpose, from a copy that
  // predates it as well (#10518 C)
  const kept = zoneId === "composerBar" ? { usagePlacement: bar.usagePlacement ?? "inBar", contextKept: null, ...(bar.ringPins ? { ringPins: null } : {}) } : {};
  return { ...layout, zones: { ...layout.zones, [zoneId]: { ...layout.zones[zoneId], ...fresh, ...kept } } };
}

/** One list of a zone back to its default places, shown again; the zone's
 * other lists stay as the person left them. */
export function resetList(layout: UiLayoutV1, zoneId: ZoneId, list: readonly string[]): UiLayoutV1 {
  const zone = layout.zones[zoneId];
  const hidden = zone.hidden.filter((id) => !list.includes(id));
  const rest = zone.order.filter((id) => !list.includes(id));
  const order = fillMissingAtDefault(rest, hidden, defaultZoneOrder(zoneId));
  return { ...layout, zones: { ...layout.zones, [zoneId]: { ...zone, order, hidden } } };
}
