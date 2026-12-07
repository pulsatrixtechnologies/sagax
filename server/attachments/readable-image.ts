// A stored image a person names for others to see: a card's banner or
// animated avatar (my profile v2, lot 2), and the same rule a bot's or a
// group's picture needs (#6675). The person must already read the file:
// naming an attachment out of a conversation they do not see must never make
// it a picture everyone who sees the card, the bot or the group reads.
import { basename } from "node:path";

import { botAvatarUrlSchema } from "../../shared/bot-avatar.ts";
import { attachmentExists } from "./attachments.ts";

/** Profile URLs are app-owned references, not merely strings with a trusted
 * prefix. Resolve them before persistence so every accepted avatar can be
 * fetched immediately and a deleted/guessed attachment id cannot become a
 * dangling profile reference. */
export const storedAvatarExists = (avatarUrl: string): boolean =>
  attachmentExists(avatarUrl.slice("/api/attachments/".length));

/** Who may read which stored image. */
export interface ImageReach {
  /** The server holds this image. */
  stored(url: string): boolean;
  /** This person may read it now, through anything that uses it. */
  reads(person: string, url: string): boolean;
}

/** Null when `url` is a stored image `person` already reads; else what is
 * wrong with it, in words a person or a bot can act on. */
export function readableImageRefusal(url: string, person: string, reach: ImageReach): string | null {
  if (!botAvatarUrlSchema.safeParse(url).success) return "must be a stored PNG, JPEG, GIF, or WebP image";
  if (!reach.stored(url)) return "must reference an existing stored image";
  if (!reach.reads(person, url)) return "must be an image you can already open (upload it again)";
  return null;
}

/** The server's ImageReach. On an organization server a stored file reads as
 * attachmentSeenBy decides (its uploader, and whoever sees what uses it); on
 * a personal server every file is its one person's. */
export function serverImageReach(host: () => { privateThreads(): boolean; attachmentSeenBy(name: string, viewerId: string): boolean }): ImageReach {
  return {
    stored: storedAvatarExists,
    reads: (person, url) => !host().privateThreads() || host().attachmentSeenBy(basename(url), person),
  };
}
