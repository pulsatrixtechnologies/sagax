import { externalOpenUrl } from "../../electron/app-permissions.mjs";

// The handful of outward links the app offers from the profile menu and the
// About dialog. They are collected here so "where does Help go?" has one
// answer rather than one per call site.
export const APP_NAME = "Sagax";
/** The full brand, sibling of Pulsatrix Perspicax: the About dialog. */
export const APP_FULL_NAME = "Pulsatrix Sagax";
export const APP_REPOSITORY = "https://github.com/pulsatrixtechnologies/sagax";
/** Help, docs, and the licenses all open this repository. */
export const DOCS_URL = `${APP_REPOSITORY}/tree/main/docs`;
export const HELP_CENTER_URL = DOCS_URL;
export const APPROVAL_LEVELS_URL = `${APP_REPOSITORY}/blob/main/docs/approval-levels.md`;
/** No upstream Pro offer: the original project's site is never linked. */
export const PRO_URL = "";
/** No upstream plans page either. */
export const PRICING_URL = "";
/** LICENSING.md: the map of which part is under which license, linking the texts. */
export const LICENSE_URL = `${APP_REPOSITORY}/blob/main/LICENSING.md`;

/**
 * About footer license line. Single constants so the UI follows the license
 * files on this tree (LICENSING.md, #6262, #7955): everything Pulsatrix
 * wrote is under the PolyForm Noncommercial License 1.0.0 (LICENSE) with the
 * Pulsatrix Additional Permission and the app store distribution condition;
 * the code that comes from the original project keeps the Apache License
 * 2.0, and third-party components keep their own licenses.
 * The locale strings and the iOS About mirror this line.
 */
export const APP_LICENSE_ID = "PolyForm Noncommercial License 1.0.0" as const;
export const APP_ORIGINAL_CODE_LICENSE_ID = "Apache License 2.0" as const;
/** English About copyright line; locales may translate around these ids. */
export const APP_LICENSE_FOOTER_EN =
  `© 2026 Pulsatrix Technologies inc. Sagax is source available under the ${APP_LICENSE_ID} with Pulsatrix terms. Code from the original project keeps the ${APP_ORIGINAL_CODE_LICENSE_ID}, and third-party components keep their own licenses. Store distribution of Sagax or derivatives requires prior written permission.`;

/** The installed desktop release. Browser and development pages use their build version. */
export function desktopAppVersion(): string {
  return (typeof window !== "undefined" && window.ogb?.desktopAppVersion) || appVersion();
}

/** Fork version Vite inlined from package.json forkVersion. "dev" outside the bundler. */
export function appVersion(): string {
  return typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
}

/** Official upstream release this fork is based on. Stays on that line. */
export function baseVersion(): string {
  return typeof __BASE_VERSION__ === "string" ? __BASE_VERSION__ : "dev";
}

/** The day this build was made (YYYY-MM-DD), or null outside the bundler. */
export function buildDate(): string | null {
  return typeof __BUILD_DATE__ === "string" && /^\d{4}-\d{2}-\d{2}$/.test(__BUILD_DATE__) ? __BUILD_DATE__ : null;
}

const PLATFORM_NAMES: Record<string, string> = {
  darwin: "macOS",
  win32: "Windows",
  linux: "Linux",
};

/** "macOS", "Windows", "Linux" — or nothing at all in the browser, where the
 * host OS is not ours to claim. */
export function platformLabel(platform?: string): string | null {
  return (platform && PLATFORM_NAMES[platform]) ?? null;
}

/** A link the server hands the page, kept only when it is a web address: an
 * address with another scheme (`javascript:`, `data:`, an app's own scheme)
 * could run in this page or start something else than the page it names. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Hands a link to the default browser through the preload bridge, falling
 * back to a new tab when the app runs in a plain browser. A bridge the main
 * process refuses for this page (desktopUiOnly) used to end in a silent
 * rejection behind `void`, so the button did nothing: the refusal is logged
 * and the window's own link path (setWindowOpenHandler: the default browser,
 * web links only) takes over. When that fails too, the caller gets an error
 * to show. */
export async function openExternalLink(url: string): Promise<void> {
  if (window.ogb?.openExternal) {
    try {
      await window.ogb.openExternal(url);
      return;
    } catch (error) {
      console.warn("desktop:open-external refused the link; trying the window's link path", error);
    }
  }
  if (!url.trim()) return;
  let destination: string;
  try {
    // Resolve local paths first. Keep raw mail and phone input for the desktop
    // policy so URL parsing cannot strip forbidden control characters.
    const resolved = new URL(url, window.location?.href);
    destination = externalOpenUrl(["http:", "https:"].includes(resolved.protocol) ? resolved.href : url);
  } catch {
    return;
  }
  try {
    window.open(destination, "_blank", "noopener,noreferrer");
  } catch (error) {
    console.warn("The link could not be opened", error);
    throw new Error(`The link could not be opened: ${url}`, { cause: error });
  }
}
