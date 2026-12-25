/** Where a tool server is reached or what starts it, as a card may show it: what reads as a key is masked, and named. The
 * whole of it is sealed while it waits (server/approvals/confined-writes.ts); this is only what a person reads. */
import { secretArgs, secretFieldName, secretValue } from "../backup/workspace-backup-policy.ts";

const MASK = "••••••";
/** Long, of letters and digits mixed: no word, no version. */
const reads = (value: string): boolean => secretValue(value) || (/^[\w~.+/=-]{16,}$/.test(value) && /\d/.test(value) && /[a-z]/i.test(value) && !/^[\d.]+$/.test(value) && !/^@?[\w.-]+\/[\w.-]+(?:@[\w.-]+)?$|^\.{0,2}\/|\.\w{2,4}$/.test(value));

function shownUrl(text: string): { text: string; keys: string[] } {
  let url: URL;
  try { url = new URL(text); } catch { return { text, keys: [] }; }
  const keys: string[] = [];
  const hide = (name: string): string => { keys.push(name); return MASK; };
  const user = url.password ? `${url.username}:${hide("password")}@` : url.username ? `${url.username}@` : "";
  const path = url.pathname.split("/").map((part) => (reads(part) ? hide("path") : part)).join("/");
  const search = [...url.searchParams].map(([name, value]) => `${name}=${value && (secretFieldName(name) || reads(value)) ? hide(name) : value}`).join("&");
  const hash = url.hash.length > 1 ? `#${reads(url.hash.slice(1)) ? hide("fragment") : url.hash.slice(1)}` : "";
  return keys.length ? { text: `${url.protocol}//${user}${url.host}${path}${search ? `?${search}` : ""}${hash}`, keys } : { text, keys };
}

export function shownTarget({ url, command, args }: { url?: unknown; command?: unknown; args?: unknown }): { text: string; keys: string[] } {
  if (typeof url === "string") return shownUrl(url);
  const words = [...String(command ?? "").split(" "), ...(Array.isArray(args) ? args.map(String) : [])];
  const secret = secretArgs(words);
  const keys: string[] = [];
  const shown = words.map((word, index) => {
    const [, name, value] = /^(--?[\w.-]+|[A-Za-z_][\w.-]*)(?:=|:\s*)(\S.*)$/s.exec(word) ?? [];
    if (/^https?:/i.test(word)) { const one = shownUrl(word); keys.push(...one.keys); return one.text; }
    if (name && value && (secret.has(index) || reads(value))) { keys.push(name); return `${word.slice(0, word.length - value.length)}${MASK}`; }
    if (!secret.has(index) && !reads(word)) return word;
    const before = words[index - 1];
    keys.push(before?.startsWith("-") ? before : "argument");
    return MASK;
  });
  return { text: shown.join(" ").trim(), keys };
}
