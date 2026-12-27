/** The export page behind scripts/generate-ios-app-icons.mjs: every icon of
 * Settings > Appearance > App icon, drawn by the desktop's own picker pieces
 * (the avatar component, the plate, renderAppIcon) on the square iOS takes:
 * full bleed, no margin, no shadow, no rounded corner (iOS masks it).
 * The person's Primary Bot and an uploaded picture are not here: iOS only
 * shows icons that ship in the app. Not shipped in the app. */
import { choiceArt } from "../lib/app-icon-apply";
import { APP_ICON_CHOICES } from "../lib/app-icon-choices";
import { renderAppIcon } from "../lib/app-icon-render";
import { resetAchievementsForTests } from "../lib/achievements";
import { applySkin } from "../lib/skins";
import { NOTHING_LOCKED } from "../../shared/achievements";
import type { AppIconTemplate } from "../../shared/app-icon-template";
import "../styles.css";

const IOS_TEMPLATE: AppIconTemplate = { platform: "linux", canvas: 1024, inset: 0, body: 1024, radius: 0, shadow: null, sizes: [1024] };

applySkin("pulsatrix");
resetAchievementsForTests({ unlocks: NOTHING_LOCKED });

/** RGBA pixels as base64, so the script writes opaque RGB PNGs itself. */
function pixels(canvas: HTMLCanvasElement): string {
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let binary = "";
  for (let at = 0; at < data.length; at += 0x8000) binary += String.fromCharCode(...data.subarray(at, at + 0x8000));
  return btoa(binary);
}

Object.assign(window, {
  __iosIconChoices: APP_ICON_CHOICES.map((choice) => ({ id: choice.id, labelKey: choice.labelKey, art: choice.art })),
  __iosIcon: async (id: string, sizes: number[]) => {
    const choice = APP_ICON_CHOICES.find((row) => row.id === id)!;
    const art = await choiceArt(choice.art, []);
    if (!art) throw new Error(`no artwork for ${id}`);
    return sizes.map((size) => pixels(renderAppIcon(IOS_TEMPLATE, size, art, choice)));
  },
});
