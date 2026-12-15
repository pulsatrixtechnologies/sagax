// The one-time code a sign-in site emails (upstream #5291): when a site has
// no authenticator app the login carries, its code arrives by mail. The bot's
// fill_credential reads it from the sender the person bound to the login, so
// nobody copies it and the bot never sees it.
//
// This is the one reader of those codes, shared by the browser fill
// (server/vault/credential-vault.ts fillResolverFor) and the computer fill
// (server/computer/computer-credential-fill.ts): each builds it once with
// mailCodesFor and passes it in. The vault calls it only for a login whose
// item has a sender bound and no code of its own, after its own code (a seed,
// or 1Password) failed; without a reader nothing reads mail. The sender
// validation (validateSenderInput) and the listing's mail flag (hasMailOf)
// live here too: the vault file keeps its frozen size.
import { itemIdFromHandle } from "../../shared/credential-vault.ts";
import { CredentialVaultError } from "./credential-vault.ts";

/** What the vault asks a reader for: the fill's handle (the login), when the sign-in
 * started, and the sender bound to the login. Only a code that sender sent, after that
 * start and within a short window, is this sign-in's code. */
export type MailRequest = { handle: unknown; since: number; from: string };

/** Reads the codes one sign-in may use, newest first: empty when the sender
 * has sent nothing yet that fits. The handle names the login, so one reader
 * serves every login. */
export type MailCodeReader = (request: MailRequest) => Promise<string[]>;

/** The listing's mail flag: a login shows whether a sender is bound, never the sender. */
export function mailOf(item: { mailFrom?: string }): { hasMail: boolean } {
  return { hasMail: Boolean(item.mailFrom) };
}

/** What a "no value saved" message names for a field: a one-time code refusal names
 * its sender only when the login has one. */
export function missingFieldText(field: string, mailFrom?: string): string {
  return field === "totp" ? (mailFrom ? "one-time code (no code of its own, and none from its sender)" : "one-time code") : field;
}

/** The address part of a stored sender ("Name <address>" or a bare address), lower-cased:
 * what a reader matches a message's From against. */
export function mailSenderFrom(stored: string): string {
  const match = /<([^<>]+)>/.exec(stored);
  return (match ? match[1] : stored).trim().toLowerCase();
}

/** Sets or clears a login's emailed-code sender. A non-empty value must be an address,
 * or a name and an address; null or "" clears it. */
export function setLoginSender(item: { mailFrom?: string }, value: unknown): void {
  const sender = validateSenderInput(value);
  if (sender) item.mailFrom = sender;
  else delete item.mailFrom;
}

function validateSenderInput(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new CredentialVaultError("The mail sender must be text", "invalid_field");
  if (value.length > 512) throw new CredentialVaultError("The mail sender is too long", "invalid_field");
  const sender = value.trim();
  if (!sender) return null;
  if (!/^([^\s<>]+@|[^<>]*<)?[^\s<>@]+@[^\s<>@.]+(\.[^\s<>@.]+)+>?$/u.test(sender)) {
    throw new CredentialVaultError("The mail sender must be an address or a name and an address", "invalid_mail");
  }
  return sender;
}

/** The code reader of one fill resolver: only a login whose item has a sender bound
 * reaches mail, so an item without one never reads any, and without a reader nothing
 * reads mail at all. */
export function mailCodesFor(
  read: MailCodeReader | undefined,
  itemOf: (itemId: string) => { hasMail: boolean } | null,
): MailCodeReader | undefined {
  if (!read) return undefined;
  return async (request) => {
    const id = itemIdFromHandle(request.handle);
    return id && itemOf(id)?.hasMail ? read(request) : [];
  };
}

/** Builds the mail reader of one fill resolver, from a reader that may be absent. */
export function senderBoundReader(
  read: MailCodeReader | undefined,
  vault: { item(principalId: string, itemId: string): { hasMail: boolean } | null },
  principalId: string,
  teamPrincipalId: string,
): MailCodeReader | undefined {
  return mailCodesFor(read, (id) => vault.item(principalId, id) ?? vault.item(teamPrincipalId, id));
}