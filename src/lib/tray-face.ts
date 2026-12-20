import { useEffect, useState } from "react";
import { shallowEqual, useStoreSelector } from "@/state/store-selector";
import { isViewersPrimaryBot } from "./primary-bot";
import { viewerActorId } from "./viewer";
import { menuBarIconChoice } from "./desktop-shell-preferences";
import type { Bot } from "@/state/store";

export function primaryPortrait(bots: readonly Bot[], viewer: string) {
  const bot = bots.find(candidate => isViewersPrimaryBot(candidate, viewer));
  if (!bot) return;
  const { id, name, color, mascotSkin, mascotLook, avatarUrl, avatarCrop } = bot;
  return { id, name, color, mascotSkin, mascotLook, avatarUrl, avatarCrop };
}

type Portrait = NonNullable<ReturnType<typeof primaryPortrait>>;

export async function drawTrayFace(bot: Portrait) {
  const { stagedArt } = await import("./app-icon-apply");
  const avatar = await stagedArt(bot, 36);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 36;
  const context = canvas.getContext("2d");
  if (!context || !avatar) return;
  context.beginPath();
  context.arc(18, 18, 18, 0, 2 * Math.PI);
  context.clip();
  // The owl is a full portrait even at small sizes. Frame its head above
  // the shoulders. Other small characters already render as busts.
  const picture = bot.avatarUrl && bot.avatarCrop && bot.avatarCrop !== "mascot";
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
