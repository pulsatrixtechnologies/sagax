// The one-time code a sign-in site emails (upstream #5291): when a site has
// no authenticator app the login carries, its code arrives by mail. The bot's
// fill_credential reads it from the mailbox the person bound to the login, so
// nobody copies it and the bot never sees it.
//
// This is the one reader of those codes, shared by the browser fill
// (server/vault/credential-vault.ts fillResolverFor) and the computer fill
// (server/computer/computer-credential-fill.ts): each builds it once with
// mailCodesFor and passes it in. The vault calls it only for a login whose
// item has a mailbox bound and no code of its own; without a reader nothing
// reads mail.
import { itemIdFromHandle } from "../../shared/credential-vault.ts";

/** Reads the codes a mailbox holds for one login: newest first, empty when
 * the mailbox has no message from that sender yet. The handle names the
 * login, so one reader serves every login. The handle arrives as the fill
 * request carries it (unknown), the same way itemIdFromHandle reads it. */
export type MailCodeReader = (handle: unknown) => Promise<string[]>;

/** The code reader of one fill resolver: only a login whose item has a
 * mailbox bound reaches mail, so an item without one never reads any, and
 * without a reader nothing reads mail at all. */
export function mailCodesFor(
  read: MailCodeReader | undefined,
  itemOf: (itemId: string) => { hasMail: boolean } | null,
): MailCodeReader | undefined {
  if (!read) return undefined;
  return async (handle) => {
    const id = itemIdFromHandle(handle);
    return id && itemOf(id)?.hasMail ? read(handle) : [];
  };
}
