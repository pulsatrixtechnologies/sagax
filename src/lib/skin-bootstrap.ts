// First-paint skin: the same rules as readSkin() in skins.ts, without touching
// the DOM. index.html runs equivalent logic inline before the module bundle
// loads (skin-families.test.ts keeps its ids and Auto pairs equal).
// skinIdFromStored is the stored id alone; the inline script adds Auto.

import { autoPairs, DEFAULT_FAMILIES, legacyPairs, SKIN_MODE_KEY, SKIN_VARIANTS_KEY, tintsBySkin } from "./skin-families";
import { DEFAULT_SKIN, SKIN_DEPTH_KEY, SKIN_IDS, SKIN_TEXTURE_KEY, SKIN_TINT_KEY, type SkinId } from "./skins";
import { SKIN_TEXTURES } from "./skin-families";

const BOOTSTRAP_IDS: readonly string[] = SKIN_IDS;

export function skinIdFromStored(stored: string | null | undefined): SkinId {
  if (stored && BOOTSTRAP_IDS.includes(stored)) return stored as SkinId;
  return DEFAULT_SKIN;
}

const SCRIPT_UNSAFE: Record<string, string> = {
  "<": "\\u003C",
  ">": "\\u003E",
  "/": "\\u002F",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

/** JSON literal safe to embed in an inline <script> (single pass over JSON.stringify's output). */
export function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>/\u2028\u2029]/g, (c) => SCRIPT_UNSAFE[c] ?? c);
}

/** Inline script for index.html: sets document.documentElement.dataset.skin,
 * and dataset.skinTint when the stored tint is one the skin's family has (a
 * custom tint, `custom-duo:...`, by its kind: custom-colours.ts lays its colours).
 * A legacy skin (skin-families.ts LEGACY_SKINS) is worn as its base and colour.
 * A phone-only skin (PHONE_SKINS) is a choice too: its stand-in keeps its scheme.
 * A default nobody chose is worn as today's, in the system's scheme or the
 * mode a bot named (isUnchosenDefault, defaultSkin).
 * Under Auto (`omb-skin-mode` "auto", skin-families.ts) a skin with a light
 * and a dark sibling is swapped for the one the system's scheme asks for. */
export function skinBootstrapInlineScript(): string {
  const ids = scriptSafeJson([...BOOTSTRAP_IDS]);
  const fallback = scriptSafeJson(DEFAULT_SKIN);
  const pairs = scriptSafeJson(autoPairs());
  const legacy = scriptSafeJson(legacyPairs());
  const tints = scriptSafeJson(tintsBySkin());
  const modeKey = scriptSafeJson(SKIN_MODE_KEY);
  const tintKey = scriptSafeJson(SKIN_TINT_KEY);
  const depthKey = scriptSafeJson(SKIN_DEPTH_KEY);
  const textureKey = scriptSafeJson(SKIN_TEXTURE_KEY);
  const defaults = scriptSafeJson(DEFAULT_FAMILIES);
  const variantsKey = scriptSafeJson(SKIN_VARIANTS_KEY);
  const textures = scriptSafeJson(SKIN_TEXTURES.filter((texture) => texture !== "none"));
  return `(function(){var SKINS=${ids},PAIRS=${pairs},LEGACY=${legacy},TINTS=${tints},D=${defaults},X=${textures},d=${fallback},s,m,t,p,x,v,c;try{s=localStorage.getItem("omb-skin");m=localStorage.getItem(${modeKey});t=localStorage.getItem(${tintKey});p=localStorage.getItem(${depthKey});x=localStorage.getItem(${textureKey});v=JSON.parse(localStorage.getItem(${variantsKey})||"{}")}catch(e){}if(LEGACY[s]){t=LEGACY[s][1];s=LEGACY[s][0];c=1}var n=SKINS.indexOf(s)<0,k=false;if(m!=="auto"&&!t&&!c&&(n||(D[s]&&!(v&&v[D[s]])))){s=d;m=m==="light"||m==="dark"?m:"auto"}else{s=n?d:s;m=m==="auto"?m:""}if(m&&PAIRS[s]){try{k=m==="auto"?matchMedia("(prefers-color-scheme: dark)").matches:m==="dark"}catch(e){}s=PAIRS[s][k?1:0]}document.documentElement.dataset.skin=s;var r=document.documentElement.dataset,q=t?String(t).split(":")[0]:t;if(q&&TINTS[s]&&TINTS[s].indexOf(q)>=0)r.skinTint=q;if(p==="full")r.skinDepth=p;if(X.indexOf(x)>=0)r.skinTexture=x})();`;
}
