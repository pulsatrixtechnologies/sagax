// The floating mascot's native right-click menu (floating-bot-window.mjs): its
// template from the snapshot's items, and where it opens.
const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const clampNumber = (value, low, high) => Math.min(Math.max(value, low), high);

/**
 * The native menu's template for the snapshot's items: separators, checks,
 * greyed items and one level of submenus. `choose` gets the item's id.
 * `pointKey` is the key that starts pointing now: shown on its row, never
 * taken here (the Quick bar holds it).
 */
export function menuTemplate(items, choose, pointKey = null) {
  return items.map((item) => {
    if (item.type === "separator") return { type: "separator" };
    if (item.items) return { label: item.label, ...(item.enabled === false ? { enabled: false } : {}), submenu: menuTemplate(item.items, choose) };
    return {
      label: item.label,
      ...(item.id === "point" && pointKey ? { accelerator: pointKey, registerAccelerator: false } : {}),
      ...(typeof item.checked === "boolean" ? { type: "checkbox", checked: item.checked } : {}),
      ...(item.enabled === false ? { enabled: false } : {}),
      click: () => choose(item.id),
    };
  });
}

/**
 * Where the mascot's native menu opens, for Menu.popup (window coordinates,
 * DIP): exactly at the click, which the page reports in CSS pixels (times the
 * page's zoom to get DIP; the display's scale factor is the OS's business),
 * kept inside the work area of the display under it (or the nearest one), so
 * it never opens under the menu bar or the Dock or off a screen.
 */
export function menuPopupPoint(click, zoom, bounds, areas) {
  const factor = isFiniteNumber(zoom) && zoom > 0 ? zoom : 1;
  const sx = bounds.x + (isFiniteNumber(click?.x) ? click.x : 0) * factor;
  const sy = bounds.y + (isFiniteNumber(click?.y) ? click.y : 0) * factor;
  const distance = (area) => Math.hypot(sx - clampNumber(sx, area.x, area.x + area.width - 1), sy - clampNumber(sy, area.y, area.y + area.height - 1));
  const area = (areas ?? []).reduce((best, candidate) => (!best || distance(candidate) < distance(best) ? candidate : best), null);
  const x = area ? clampNumber(sx, area.x, area.x + area.width - 1) : sx;
  const y = area ? clampNumber(sy, area.y, area.y + area.height - 1) : sy;
  return { x: Math.round(x - bounds.x), y: Math.round(y - bounds.y) };
}
