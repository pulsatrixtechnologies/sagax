// The one-time code a sign-in site emails (upstream #5291). When a login has
// no code of its own (no seed, no 1Password code), the site may email one:
// the bot's fill_credential then takes it from the person's mail, only from
// the sender the person bound to the login (its mailFrom), so nobody copies
// it and the bot never sees it.
//
// The vault (server/vault/credential-vault.ts resolveForFill) asks for it
// last, after the login's seed and its 1Password code, through the reader
// the caller hands the browser fill (fillResolverFor) or the computer fill
// (server/computer/computer-credential-fill.ts); without a reader nothing
// reads mail. A code counts only when it came from that sender after this
// bot's sign-in with the login started, within MAIL_CODE_WINDOW_MS; any
// other code is refused and the sign-in waits for the person. Only the code
// leaves the reader: no subject, body or other message, and nothing of the
// mail is kept or logged here. The code is then typed and redacted like a
// seed's code.

/** One code the reader found: the code, the address of the sender of its
 * message, and when the message arrived (epoch ms). */
export interface MailCode {
  code: string;
  from: string;
  receivedAt: number;
}

/** What the vault asks a reader: the login (its fill handle), when this
 * sign-in started (epoch ms), and the address of the sender bound to the
 * login (lower case). The reader returns the codes of that sender's messages
 * that arrived since then; the vault checks each one again (pickMailCode). */
export interface MailCodeRequest {
  handle: unknown;
  since: number;
  from: string;
}

export type MailCodeReader = (request: MailCodeRequest) => Promise<MailCode[]>;

/** How long after a sign-in starts its emailed code may arrive. */
export const MAIL_CODE_WINDOW_MS = 10 * 60_000;

const CODE = /^[A-Za-z0-9]{4,12}$/;
const SENDER = /^([^\s<>]+@|[^<>]*<)?[^\s<>@]+@[^\s<>@.]+(\.[^\s<>@.]+)+>?$/u;

/** The fields of a login this module reads: the sender bound to it, and the
 * last fill of the login (when, by which bot). */
export interface MailCodeLogin {
  mailFrom?: string;
  lastUsedAt?: number;
  lastUsedBy?: string;
}

/** The address of a sender as stored ("Name <address>" or a bare address),
 * lower case. */
export function mailSenderAddress(sender: string): string {
  const match = /<([^<>]+)>/.exec(sender);
  return (match ? match[1]! : sender).trim().toLowerCase();
}

/** The sender the person typed for a login, checked: an address, or a name
 * and an address. Null (or "") clears it; an object when it is refused. */
export function parseMailSender(raw: unknown): string | null | { error: string } {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") return { error: "The mail sender must be text." };
  if (raw.length > 512) return { error: "The mail sender is too long." };
  const sender = raw.trim();
  if (!sender) return null;
  if (!SENDER.test(sender)) return { error: "The mail sender must be an address, or a name and an address." };
  return sender;
}

/** When this bot's sign-in with the login started: its last fill of the
 * login (the user name or the password), if that is still within the window.
 * Null when this bot did not start a sign-in with it lately. */
export function signInStart(login: MailCodeLogin, botId: string, now: number): number | null {
  const at = login.lastUsedAt;
  if (login.lastUsedBy !== botId || typeof at !== "number" || at > now || now - at > MAIL_CODE_WINDOW_MS) return null;
  return at;
}

/** The newest code from the sender that arrived after the sign-in started
 * and within the window; null when none fits (an older code, another
 * sender, a later or malformed one). */
export function pickMailCode(codes: readonly MailCode[], since: number, from: string, now: number): string | null {
  if (!Array.isArray(codes)) return null;
  const until = Math.min(now, since + MAIL_CODE_WINDOW_MS);
  let best: MailCode | null = null;
  for (const row of codes) {
    if (!row || typeof row.code !== "string" || !CODE.test(row.code)) continue;
    if (typeof row.from !== "string" || mailSenderAddress(row.from) !== from) continue;
    if (typeof row.receivedAt !== "number" || row.receivedAt < since || row.receivedAt > until) continue;
    if (!best || row.receivedAt > best.receivedAt) best = row;
  }
  return best ? best.code : null;
}

/** The code the login's sender emailed for this bot's sign-in, or null (the
 * sign-in then waits for the person). The clock is read again after the
 * reader answers, for a code that arrived while it read. Never throws: a
 * reader that fails reads as no code. */
export async function mailCodeFor(read: MailCodeReader, login: MailCodeLogin, request: { handle: unknown; botId: string }, clock: () => number): Promise<string | null> {
  if (!login.mailFrom) return null;
  const since = signInStart(login, request.botId, clock());
  if (since === null) return null;
  const from = mailSenderAddress(login.mailFrom);
  try {
    const codes = await read({ handle: request.handle, since, from });
    return pickMailCode(codes, since, from, clock());
  } catch {
    return null;
  }
}

/** The end of a login's "no one-time code" refusal: only a login with a
 * sender bound says that no code came from it. */
export function mailCodeMissing(login: MailCodeLogin): string {
  return login.mailFrom ? ", and no code came by mail from its sender for this sign-in" : "";
}
