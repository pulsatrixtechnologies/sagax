import type { LocaleKey } from "@/locales";
import { canonicalPageTargetId } from "../../shared/page-targets";

// Literal catalog keys for the built-in publish targets, so the unread-key
// scans (which cannot follow a template) see that these strings are read.
const PAGE_TARGET_KEYS: Record<string, { name: LocaleKey; description: LocaleKey }> = {
  sagax_page: { name: "pageTarget.sagax_page.name", description: "pageTarget.sagax_page.description" },
  claude_artifact: { name: "pageTarget.claude_artifact.name", description: "pageTarget.claude_artifact.description" },
};

/** Catalog keys of a publish target, or null for a target the catalog does
 * not name. A card from before Sagax had one destination may still carry the
 * former second id: it reads as the Sagax page it now is (D-20261209-036). */
export function pageTargetKeys(id: string): { name: LocaleKey; description: LocaleKey } | null {
  const key = canonicalPageTargetId(id);
  return Object.hasOwn(PAGE_TARGET_KEYS, key) ? PAGE_TARGET_KEYS[key]! : null;
}
