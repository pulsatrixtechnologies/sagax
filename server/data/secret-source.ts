// The local files data_load never reads: a key, a credential store, or a
// secret the person gave for the bot's own commands (server/secret-folder.ts).
// Their content would come back to the model as rows. A file is judged by its
// name and by where it really is, so a link with an ordinary name is judged
// by what it leads to.
//
// Narrower than the attachment rule (server/bots/bot-attachment.ts) on
// purpose: a bot's own folders live under a dot folder, `tokens.csv` is a
// usage table, and the conversation logs under `.claude` and `.codex` are
// data people do ask about. The person keeps every other way to their file: a
// copy under an ordinary name loads.
import { realpathSync, statSync } from "node:fs";

import { personalSecretRelative } from "../../electron/personal-secret-paths.mjs";
import { credentialFolder, procSecretPath } from "../safety/sensitive-path.ts";
import { inSecretFolder } from "../secret-folder.ts";

/** Names that hold a key or a login wherever they sit. */
const SECRET_NAME = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|(?:credentials?|secrets?)(?:\.[a-z0-9]+)?|tokens?(?:\.(?:json|txt|ya?ml))?|\.credentials\.json|\.claude\.json|kubeconfig|.*\.(?:pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx?|keychain(?:-db)?|env))$/i;
const COMPRESSED = /\.(?:gz|zst|zstd|bz2)$/i;
/** Folders of the store list whose ordinary files are logs, not logins. */
const LOG_FOLDERS = new Set([".claude", ".codex"]);

const partsOf = (path: string) => path.split(/[\\/]+/).filter(Boolean);

/** Whether the path is, or is inside, a place that holds logins or keys. */
function inSecretPlace(path: string): boolean {
  if (inSecretFolder(path.toLowerCase()) || procSecretPath(path) || credentialFolder(path)) return true;
  const parts = partsOf(path);
  return parts.some((part, index) => !LOG_FOLDERS.has(part) && personalSecretRelative(parts.slice(index).join("/")));
}

function namesSecret(path: string): boolean {
  const parts = partsOf(path);
  const name = (parts.at(-1) ?? "").replace(COMPRESSED, "");
  return SECRET_NAME.test(name) || (/^auth\.json$/i.test(name) && parts.at(-2) === ".codex");
}

/** Whether the file at `path` (a path, or the `file:` address DuckDB also
 * reads) is one of these, or is a link to one. A folder is judged by where it
 * is, its files one by one when they are listed. A path that is not there is
 * judged as written. */
export function holdsSecret(path: string): boolean {
  const plain = path.replace(/^file:(?:\/\/(?:localhost)?(?=\/))?/i, "");
  let real = plain;
  let folder = false;
  try {
    real = realpathSync.native(plain);
    folder = statSync(real).isDirectory();
  } catch { /* not there: a pattern, or a name to judge as it is */ }
  return [plain, real].some((at) => inSecretPlace(at) || (!folder && namesSecret(at)));
}
