// A group's own picture (M-20261207-033, #6664). It is stored the way a bot's
// picture is: an image in the attachment store (POST /api/attachments), named
// by its `/api/attachments/<name>` URL on the group's `avatarUrl`, set and
// removed with PATCH /api/groups/:id { avatarUrl: url | null }.
//
// Who may set it is who may rename the group: `avatarUrl` rides with `name`
// in the owner rule (OWNER_ONLY_GROUP_FIELDS), in the fields a client session
// may patch (CLIENT_GROUP_PATCH_FIELDS) and in a Cloud home's opener rule.
// Who reads the image is who sees the group (attachmentSeenBy and
// VisibleSet.attachment). A conversation between two people reads as the
// other person and a bot pair as its bots: neither takes a picture.
import { botAvatarUrlSchema, type GroupPicture } from "../../shared/bot-avatar.ts";

const refused = (message: string) => Object.assign(new Error(message), { status: 400 });

/** The `avatarUrl` a PATCH stores: the stored image it names, or undefined
 * when it removes the picture (null or ""). Throws a 400 for a bot pair, a
 * conversation between two people, a URL outside the attachment store, an
 * image this server does not hold, or, when `reads` is given, an image that
 * person cannot open. */
export function checkedGroupPicture(
  group: { dm?: boolean; peopleDm?: boolean },
  value: unknown,
  stored: (url: string) => boolean,
  reads?: (url: string) => boolean,
): string | undefined {
  if (group.dm || group.peopleDm) throw refused("only a group can have its own picture");
  if (value === null || value === "") return undefined;
  const url = botAvatarUrlSchema.safeParse(value);
  if (!url.success) throw refused("avatarUrl must be a stored PNG, JPEG, GIF, or WebP image");
  if (!stored(url.data)) throw refused("avatarUrl must reference an existing stored image");
  if (reads && !reads(url.data)) throw refused("avatarUrl must be an image you can already open (upload it again)");
  return url.data;
}

/** Whether a patch changes the group's picture (a removal of none is no change). */
export function changesGroupPicture(group: GroupPicture, value: unknown): boolean {
  return (value || null) !== (group.avatarUrl || null);
}

/** Whether `url` is the picture of a group `sees` is true for, and whether
 * any group uses it at all (a hidden one makes the file referenced). */
export function groupPictureUse(
  groups: Iterable<GroupPicture & { id: string }>,
  url: string,
  sees: (group: GroupPicture & { id: string }) => boolean,
): { seen: boolean; referenced: boolean } {
  let referenced = false;
  for (const group of groups) {
    if (group.avatarUrl !== url) continue;
    if (sees(group)) return { seen: true, referenced: true };
    referenced = true;
  }
  return { seen: false, referenced };
}
