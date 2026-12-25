import { useEffect, useState } from "react";
import { shallowEqual, useStoreSelector } from "@/state/store-selector";
import { isViewersPrimaryBot } from "./primary-bot";
import { viewerActorId } from "./viewer";
import { menuBarIconChoice } from "./desktop-shell-preferences";
import { coverageBounds, silhouetteCoverage } from "./tray-silhouette";
import type { IconArt } from "./app-icon-render";
import type { Bot } from "@/state/store";

export function primaryPortrait(bots: readonly Bot[], viewer: string) {
  const bot = bots.find(candidate => isViewersPrimaryBot(candidate, viewer));
  if (!bot) return;
  const { id, name, color, mascotSkin, mascotLook, avatarUrl, avatarCrop } = bot;
  return { id, name, color, mascotSkin, mascotLook, avatarUrl, avatarCrop };
}

type Portrait = NonNullable<ReturnType<typeof primaryPortrait>>;

const SIZE = 36; // 18 points at 2x
const WORK = SIZE * 8;

/** The mascot's own shape at the icon's full height, black on nothing: the
 * shell turns it into a template image, so there is no plate and no disc. */
function drawSilhouette(art: IconArt) {
  const work = document.createElement("canvas");
  work.width = work.height = WORK;
  const drawing = work.getContext("2d", { willReadFrequently: true });
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d");
  if (!drawing || !context) return;
  const fit = WORK / Math.max(art.width, art.height);
  drawing.drawImage(art.image, (WORK - art.width * fit) / 2, (WORK - art.height * fit) / 2, art.width * fit, art.height * fit);
  const pixels = drawing.getImageData(0, 0, WORK, WORK);
  const coverage = silhouetteCoverage(pixels.data, WORK, WORK);
  const box = coverageBounds(coverage, WORK, WORK);
  if (!box) return;
  pixels.data.fill(0);
  coverage.forEach((alpha, i) => { pixels.data[i * 4 + 3] = alpha; });
  drawing.putImageData(pixels, 0, 0);
  // one pixel (half a point) of room, as the system's own menu bar icons keep
  const scale = (SIZE - 2) / Math.max(box.width, box.height);
  const width = box.width * scale;
  const height = box.height * scale;
  context.imageSmoothingQuality = "high";
  context.drawImage(work, box.x, box.y, box.width, box.height, (SIZE - width) / 2, (SIZE - height) / 2, width, height);
  return canvas.toDataURL();
}

export async function drawTrayFace(bot: Portrait, platform = window.ogb?.platform) {
  const { stagedArt } = await import("./app-icon-apply");
  const avatar = await stagedArt(bot, 36);
  const picture = bot.avatarUrl && bot.avatarCrop && bot.avatarCrop !== "mascot";
  if (avatar && !picture && platform === "darwin") return drawSilhouette(avatar);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 36;
  const context = canvas.getContext("2d");
  if (!context || !avatar) return;
  context.beginPath();
  context.arc(18, 18, 18, 0, 2 * Math.PI);
  context.clip();
  // The owl is a full portrait even at small sizes. Frame its head above
  // the shoulders. Other small characters already render as busts.
  const owl = !picture && (bot.mascotLook?.character ?? "owl") === "owl";
  const size = picture ? 36 : owl ? 64 : 48;
  const scale = size / Math.min(avatar.width, avatar.height);
  const width = avatar.width * scale;
  const height = avatar.height * scale;
  context.drawImage(avatar.image, 18 - width / 2, 18 - height * (owl ? 0.33 : 0.5), width, height);
  return canvas.toDataURL();
}

export function useTrayFace() {
  const enabled = menuBarIconChoice.use() === "bot" && Boolean(window.ogb?.usageTray);
  const portrait = useStoreSelector(state => enabled
    ? primaryPortrait(state.bots, viewerActorId(state.config)) : undefined, shallowEqual);
  const [face, setFace] = useState<{ portrait: Portrait; image?: string }>();
  useEffect(() => {
    if (!portrait) return;
    let cancelled = false;
    void drawTrayFace(portrait).then(image => {
      if (!cancelled) setFace({ portrait, image });
    }).catch(() => { /* The shell keeps the app icon. */ });
    return () => { cancelled = true; };
  }, [portrait]);
  return face?.portrait === portrait ? face?.image : undefined;
}
