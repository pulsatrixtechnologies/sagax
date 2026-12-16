// The local decision models this installation can pick as its source
// (#8129): what its local model servers announce, read from the one provider
// list like images and voice (server/media/provider-sources.ts, wired in
// server/index-leaves/imageProviders.ts). The decision model is a setting of
// the whole installation, so the sources are the installation's: the model
// servers declared on it and, on a solo installation, this computer's. In an
// organization a member's computer or own server never counts.
//
// The resolver is registered once at startup, because the decider's status
// is read from the config alone in many places. With none registered (a
// test, an older wiring) nothing is announced and Jev is the only source.
import type { AppConfig } from "../config.ts";

export interface DeciderLocalSource {
  /** The provider's id in the provider list. */
  id: string;
  /** The model's announced name: what the menu shows and the request names. */
  model: string;
  /** The name of the server that announces it; empty for this computer's
   * server when it was given no name. */
  server: string;
  baseUrl: string;
  /** Absent for a server that takes none. For this computer it is a grant
   * of the local model proxy, issued when it is first read. */
  key?: string;
  /** The key is such a grant: kept for the next decisions, not issued again
   * on every one. */
  grant?: boolean;
}

/** `list`: only name the sources (Settings); no key is read or issued. */
export type DeciderSourceResolver = (list: boolean) => DeciderLocalSource[];

let resolver: DeciderSourceResolver | null = null;

export function setDeciderLocalSources(next: DeciderSourceResolver | null): void {
  resolver = next;
  grants.clear();
}

/** What is announced right now. Never throws: a failing resolver announces
 * nothing, and the usual rule decides. */
export function deciderLocalSources(list = true): DeciderLocalSource[] {
  try {
    return resolver?.(list) ?? [];
  } catch {
    return [];
  }
}

type Choice = NonNullable<NonNullable<AppConfig["decider"]>["source"]>;

/** The chosen source among those announced now, or null when it is gone. */
export function chosenLocalSource(choice: Choice | undefined, list = true): DeciderLocalSource | null {
  if (!choice?.id || !choice.model) return null;
  return deciderLocalSources(list).find((source) => source.id === choice.id && source.model === choice.model) ?? null;
}

/** A proxy grant lives an hour past its last use; one read again within
 * half of that is still good. */
const GRANT_REUSE_MS = 30 * 60 * 1000;
const grants = new Map<string, { key: string; used: number }>();

/** The key a call sends: the server's own, or this computer's grant, the
 * same one from a decision to the next. */
export function deciderSourceKey(source: DeciderLocalSource, now = Date.now()): string {
  if (!source.grant) return source.key ?? "";
  const held = grants.get(source.baseUrl);
  if (held && now - held.used < GRANT_REUSE_MS) {
    held.used = now;
    return held.key;
  }
  const key = source.key ?? "";
  if (key) grants.set(source.baseUrl, { key, used: now });
  return key;
}

/** A refused grant is not sent again: the next decision gets a new one. */
export function forgetDeciderSourceKey(source: DeciderLocalSource): void {
  grants.delete(source.baseUrl);
}
