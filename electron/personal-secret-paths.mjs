// Credential stores and the places that run code by themselves, relative to
// a person's home. One list. The desktop refuses every entry
// (personalSecretPaths). A home file link refuses the credential stores
// only (personalSecretRelative): a start-up place holds no credentials, so
// the person's own file there still opens [D-20261211-007]. A leading-dot
// entry is also refused as a hidden path. The app's own data folder is on
// the list when that folder is not a dot folder.
//
// Lives under electron/ so the packaged desktop ships it (electron-builder
// files: electron/** only). Never import a .ts path from the main process.
import path from "node:path";

import { LEGACY_USER_DATA_FOLDER, USER_DATA_FOLDER } from "./user-data-location.mjs";

const PERSONAL_SECRETS = [
  ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".netrc", ".git-credentials", ".npmrc", ".pypirc",
  ".claude", ".claude.json", ".codex", ".mozilla", ".local/share/keyrings", ".local/bin",
  ".config/gh", ".config/gcloud", ".config/op", ".config/git", ".config/fish", ".config/autostart", ".config/systemd",
  ".config/google-chrome", ".config/chromium", ".config/BraveSoftware", ".config/microsoft-edge",
  "Library/Keychains", "Library/Cookies", "Library/LaunchAgents", "Library/Safari",
  "Library/Application Support/Google/Chrome", "Library/Application Support/Chromium",
  "Library/Application Support/BraveSoftware", "Library/Application Support/Microsoft Edge",
  "Library/Application Support/Firefox", "Library/Application Support/Arc",
  `Library/Application Support/${USER_DATA_FOLDER}`,
  `Library/Application Support/${LEGACY_USER_DATA_FOLDER}`,
  `AppData/Roaming/${USER_DATA_FOLDER}`,
  `AppData/Roaming/${LEGACY_USER_DATA_FOLDER}`,
];

/** Entries of PERSONAL_SECRETS that start code and hold no credentials
 * (login items, shell configuration, ~/.local/bin). The desktop refuses
 * them with the rest of the list. A home file link does not. */
const STARTUP_PLACES = new Set([
  ".local/bin",
  ".config/fish",
  ".config/autostart",
  ".config/systemd",
  "Library/LaunchAgents",
]);

/** What the desktop says when a path is inside one of these stores. */
export const PROTECTED_PATH_REFUSAL = "Desktop credentials and sharing settings cannot be accessed through a shared folder";

export function personalSecretPaths(home) {
  return typeof home === "string" && home ? PERSONAL_SECRETS.map((entry) => path.join(home, ...entry.split("/"))) : [];
}

/** Whether a path already resolved under the home lies in a credential
 * store. `relative` is the canonical path relative to the canonical home,
 * with either separator. A `..` segment is not a store: the caller refuses
 * it as a path that leaves the root. A start-up place is not a store. */
export function personalSecretRelative(relative) {
  if (typeof relative !== "string" || !relative) return false;
  const parts = relative.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => part === "." || part === "..")) return false;
  const flat = parts.join("/");
  return PERSONAL_SECRETS.some((entry) => !STARTUP_PLACES.has(entry) && (flat === entry || flat.startsWith(`${entry}/`)));
}
