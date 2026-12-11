// The organization's pages policy as published-pages.json keeps it and as it
// reads (server/pages/published-pages.ts `policy()`).
//
// [M-20261210-018] "Sagax pages can be public" is an organization admin's
// setting. [D-20261210-031] On an organization server only the Perspicax
// console writes it; the Sagax app shows the switch read-only. A one-person
// server keeps the switch.
// [D-20261210-027] On an organization server it is off until an admin turns
// it on, existing organizations included: what the file held before that
// decision (an index without a policy, or a `linkSharing: true` written only
// because reader comments were turned off) never reads as on. Only a choice
// an admin saved since, marked `linkSharingChosen`, does. [D-20261210-028]
// Off keeps every page and its link: the reading link answers "no longer
// available" to a reader who is not signed in, and works again once on.
// A one-person server keeps its default: on.
import { DEFAULT_PAGES_POLICY, type PagesPolicy } from "../../shared/published-pages.ts";

/** What the index keeps: only what was set, never a default. */
export interface StoredPagesPolicy {
  linkSharing?: boolean;
  readerComments?: boolean;
  /** An admin chose `linkSharing` since [D-20261210-027]. */
  linkSharingChosen?: true;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The stored policy of an index (absent: nothing set). A value that is
 * not a boolean is left out, as before. */
export function storedPagesPolicy(raw: unknown): StoredPagesPolicy {
  if (!isRecord(raw)) return {};
  return {
    ...(typeof raw.linkSharing === "boolean" ? { linkSharing: raw.linkSharing } : {}),
    ...(typeof raw.readerComments === "boolean" ? { readerComments: raw.readerComments } : {}),
    ...(raw.linkSharingChosen === true ? { linkSharingChosen: true as const } : {}),
  };
}

/** The policy in force. `organization`: a server whose people sign in with
 * Perspicax, where public links stay off until an admin turned them on. */
export function pagesPolicyOf(stored: StoredPagesPolicy, organization: boolean): PagesPolicy {
  return {
    linkSharing: organization ? stored.linkSharingChosen === true && stored.linkSharing === true : stored.linkSharing ?? DEFAULT_PAGES_POLICY.linkSharing,
    readerComments: stored.readerComments ?? DEFAULT_PAGES_POLICY.readerComments,
  };
}

/** The stored policy after an admin's change: a link-sharing choice is
 * marked as chosen, so it holds on an organization server. */
export function storedPagesPolicyAfter(stored: StoredPagesPolicy, change: Partial<PagesPolicy>): StoredPagesPolicy {
  return {
    ...stored,
    ...(typeof change.linkSharing === "boolean" ? { linkSharing: change.linkSharing, linkSharingChosen: true as const } : {}),
    ...(typeof change.readerComments === "boolean" ? { readerComments: change.readerComments } : {}),
  };
}

/** The `policy` key of the index: absent when nothing was set. */
export function keptPagesPolicy(stored: StoredPagesPolicy): { policy?: StoredPagesPolicy } {
  return Object.keys(stored).length ? { policy: stored } : {};
}

/** [M-20261210-018] The console's Politiques (`POST settings`
 * `pagesLinkSharing`) writes the pages policy. On an organization server it
 * is the only writer [D-20261210-031]: the app's `PUT /api/admin/pages/policy`
 * refuses `linkSharing` there. `audit` runs only when the value changed. */
export function savePagesLinkSharing(pages: { policy(): PagesPolicy; setPolicy(change: Partial<PagesPolicy>): PagesPolicy }, allowed: boolean, audit: (before: boolean, after: boolean) => void): void {
  const before = pages.policy().linkSharing;
  const after = pages.setPolicy({ linkSharing: allowed }).linkSharing;
  if (before !== after) audit(before, after);
}
