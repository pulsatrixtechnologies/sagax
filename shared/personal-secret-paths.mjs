// Credential stores relative to a person's home. One list, read by the
// desktop (electron/shared-computer-access.mjs personalSecretPaths) and by a
// home file link (server/messages/message-file.ts). A leading-dot entry is
// also refused as a hidden path. The other entries are stores whose names
// are ordinary (keychains, cookies, browser profiles) plus the app's own
// data folder when that folder is not a dot folder.
import path from "node:path";

import { LEGACY_USER_DATA_FOLDER, USER_DATA_FOLDER } from "../electron/user-data-location.mjs";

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

/** What the desktop says when a path is inside one of these stores. */
export const PROTECTED_PATH_REFUSAL = "Desktop credentials and sharing settings cannot be accessed through a shared folder";

export function personalSecretPaths(home) {
  return typeof home === "string" && home ? PERSONAL_SECRETS.map((entry) => path.join(home, ...entry.split("/"))) : [];
}

/** Whether a path already resolved under the home lies in one of these
 * stores. `relative` is the canonical path relative to the canonical home,
 * with either separator. A `..` segment is not a store: the caller refuses
 * it as a path that leaves the root. */
export function personalSecretRelative(relative) {
  if (typeof relative !== "string" || !relative) return false;
  const parts = relative.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => part === "." || part === "..")) return false;
  const flat = parts.join("/");
  return PERSONAL_SECRETS.some((entry) => flat === entry || flat.startsWith(`${entry}/`));
}
