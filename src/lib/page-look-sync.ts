// The person's look, sent to the server for their published pages
// (2026-10-29, src/lib/page-look.ts): a reading link of their page draws its
// bar and its frame in their Sagax theme. The tokens are read the way the
// browser resolves them (a probe element wearing the skin, as the picker's
// live miniatures do), for the light and the dark sibling of the skin worn,
// with its color, intensity and texture; the server keeps known tokens with
// safe values only. Sent when the app starts and whenever the skin or the
// bot-accent choice changes, only when it changed.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useBotAccentEnabled } from "./bot-accent";
import { autoPairs, tintsBySkin } from "./skin-families";
import { PAGE_LOOK_TOKENS, sanitizeLookTokens, type PageLook, type PageLookTokens } from "./page-look";
import { encodeSkinTokens, skinTokensFit, themeRevision } from "./page-theme";
import type { WidgetTheme } from "./widget-kit";
import { observeContentTheme } from "./content-theme-observer";
import { WIDGET_TOKEN_FAMILIES } from "./widget-tokens.generated";

const { spacing, radius, typography, identity, motion } = WIDGET_TOKEN_FAMILIES;
const SHARED_TOKENS = [...spacing, ...radius, ...typography] as const;

function readTokens(doc: Document, element: Element, names: readonly string[]): PageLookTokens {
  const style = doc.defaultView?.getComputedStyle(element);
  return sanitizeLookTokens(Object.fromEntries(names.map((name) => [name, style?.getPropertyValue(name).trim() ?? ""])));
}

/** The tokens of one skin as the browser resolves them, from a hidden probe
 * that wears it (and the tint, intensity and texture the person chose). */
export function probeLookTokens(doc: Document, skin: string, extra: { tint?: string; depth?: string; texture?: string }): PageLookTokens {
  const probe = doc.createElement("div");
  probe.dataset.skin = skin;
  const theme = doc.documentElement.dataset.theme;
  if (theme) probe.dataset.theme = theme;
  if (extra.tint) probe.dataset.skinTint = extra.tint;
  if (extra.depth) probe.dataset.skinDepth = extra.depth;
  if (extra.texture) probe.dataset.skinTexture = extra.texture;
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none";
  doc.body.appendChild(probe);
  try {
    return readTokens(doc, probe, PAGE_LOOK_TOKENS);
  } finally {
    probe.remove();
  }
}

/** The person's look now: their skin's light and dark siblings (one only
 * for a skin with a single scheme, such as Hibou 98), and the bot accent. */
export function currentPageLook(doc: Document, botAccent: boolean): PageLook | null {
  const root = doc.documentElement.dataset;
  const worn = root.skin;
  if (!worn) return null;
  const pair = autoPairs()[worn];
  const tints = tintsBySkin();
  const extra = (skin: string) => ({
    ...(root.skinTint && tints[skin]?.includes(root.skinTint as never) ? { tint: root.skinTint } : {}),
    ...(root.skinDepth ? { depth: root.skinDepth } : {}),
    ...(root.skinTexture ? { texture: root.skinTexture } : {}),
  });
  const look: PageLook = { skin: worn, ...(botAccent ? { botAccent: true } : {}) };
  const shared = readTokens(doc, doc.documentElement, SHARED_TOKENS);
  // A palette or motion scale set explicitly on the root belongs to both
  // schemes. Keep each sibling's own defaults for the other entries.
  const inline = doc.documentElement.style;
  const overrides = readTokens(doc, doc.documentElement, [...identity, ...motion].filter((name) => inline.getPropertyValue(name)));
  const active = readTokens(doc, doc.documentElement, PAGE_LOOK_TOKENS);
  // High contrast is local to this device. Preserve the underlying skin
  // colors for other readers and the contrast override in the preview URL.
  if (root.contrast === "high") {
    for (const name of WIDGET_TOKEN_FAMILIES.color) delete active[name];
  }
  const read = (skin: string) => ({
    ...probeLookTokens(doc, skin, extra(skin)),
    ...shared,
    ...overrides,
    ...(skin === worn ? active : {}),
  });
  if (pair) {
    look.light = read(pair[0]);
    look.dark = read(pair[1]);
  } else {
    const own = read(worn);
    look[own["--code-color-scheme"] === "dark" ? "dark" : "light"] = own;
  }
  return look;
}

let lastSent = "";
let refused = false;

/** The revisions of the looks this window's server has answered it keeps. */
const kept = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** The `s=` value of a page drawn here (src/lib/page-theme.ts). It names the
 * look the server keeps when it has it. Otherwise it carries the values, and
 * a page already drawn from a complete address stays as it is; one whose
 * theme did not fit is asked again once the server has the rest. */
export function usePageSkin(theme: WidgetTheme): string {
  const { tokens } = theme;
  const revision = useMemo(() => themeRevision(tokens), [tokens]);
  const complete = useMemo(() => skinTokensFit(tokens), [tokens]);
  const known = useSyncExternalStore(subscribe, () => !complete && kept.has(revision), () => false);
  return useMemo(() => encodeSkinTokens(tokens, known || kept.has(revision) ? revision : undefined), [tokens, revision, known]);
}

/** Send the look when it differs from the last one sent. */
export async function sendPageLook(look: PageLook | null, put: (body: string) => Promise<Response>): Promise<void> {
  if (!look || refused) return;
  const body = JSON.stringify(look);
  if (body === lastSent) return;
  lastSent = body;
  try {
    const answer = await put(body);
    // not a person of this server (a bot's shell, a paired device): stop asking
    if (answer.status === 403 || answer.status === 404) refused = true;
    else if (!answer.ok) lastSent = "";
    else {
      // Only the current pair is guaranteed by this write. Older revisions
      // may have been evicted, including by another device.
      kept.clear();
      for (const tokens of [look.light, look.dark]) if (tokens) kept.add(themeRevision(tokens));
      for (const listener of listeners) listener();
    }
  } catch {
    lastSent = "";
  }
}

function putLook(body: string): Promise<Response> {
  return fetch("/api/pages/look", { method: "PUT", headers: { "content-type": "application/json" }, body });
}

/** Keeps the server's copy of the person's look current. */
export function usePageLookSync(enabled: boolean): void {
  const botAccent = useBotAccentEnabled();
  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void sendPageLook(currentPageLook(document, botAccent), putLook), delay);
    };
    schedule(1500);
    const stop = observeContentTheme(document, () => schedule(1000));
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [enabled, botAccent]);
}

/** For the tests: forget what was sent. */
export function resetPageLookSync(): void {
  lastSent = "";
  refused = false;
  kept.clear();
}
