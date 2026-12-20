// Draws the icon an installed app's entry gets (#6603): the app's letter on
// its plate through the system template, one PNG per platform size, as data
// URLs the desktop app checks and writes into the entry (electron/
// app-launchers.mjs and the Windows and Linux launchers). The same path the
// Appearance icon takes (src/lib/app-icon-apply.tsx): no second image path.
// Null where the drawing is not possible; the entry then keeps the
// application's icon, as before.
import { appIconTargets } from "./app-icon-choices";
import { APP_LETTER_ICON_FILL, appLetterIconArtwork, appLetterIconLetter, appLetterIconPlate } from "../../shared/app-letter-icon";
import { renderAppIcon } from "./app-icon-render";

/** The PNGs of one installed app's entry icon: [{ size, png data URL }] at
 * the platform's own sizes, or null. Pure per input; writes no file. */
export function drawAppEntryIconImages({ appId, title, platform }: { appId: string; title: string; platform: string }): Array<{ size: number; png: string }> | null {
  try {
    const { template, sizes } = appIconTargets(platform);
    const art = appLetterIconArtwork(appLetterIconLetter(title), template);
    if (!art) return null;
    const background = appLetterIconPlate(appId);
    return sizes.map((size) => ({ size, png: renderAppIcon(template, size, art, { background, fit: "contain" as const, fill: APP_LETTER_ICON_FILL }).toDataURL("image/png") }));
  } catch {
    return null;
  }
}