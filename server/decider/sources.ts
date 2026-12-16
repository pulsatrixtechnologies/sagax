// The local decision models this installation can pick as its source
// (#8129): what its local model servers announce, read from the one provider
// list like images and voice (server/media/provider-sources.ts, wired in
// server/index-leaves/imageProviders.ts). The decision model is a setting of
// the whole installation, so the sources are the installation's: the model
// servers declared on it and, on a solo installation, this computer's and
// those of a computer another person shares with the owner. In an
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
  /** A computer's source: the stable id of the server that announces the
   * model, which the choice keeps, because every computer's source has the
   * same provider id. It is the local model proxy's host id
   * (`injectHostId`: a hash of the person and the server's id in their
   * settings), never an address. Absent for a declared model server, whose
   * provider id already names it. */
  endpoint?: string;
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
  held = null;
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

/** Whether an announced source is the one a choice names: the same provider,
 * model name and announcing server. Two servers that announce the same model
 * name are two sources. */
export function sameDeciderSource(source: Pick<DeciderLocalSource, "id" | "model" | "endpoint">, choice: Choice): boolean {
  return source.id === choice.id && source.model === choice.model && (source.endpoint ?? "") === (choice.endpoint ?? "");
}

/** The chosen source among those announced now, or null when it is gone.
 * Never another server that announces the same model name: then nothing is
 * asked and the usual rule decides. */
export function chosenLocalSource(choice: Choice | undefined, list = true): DeciderLocalSource | null {
  if (!choice?.id || !choice.model) return null;
  return deciderLocalSources(list).find((source) => sameDeciderSource(source, choice)) ?? null;
}

/** A proxy grant lives an hour past its last use; one read again within
 * half of that is still good. */
const GRANT_REUSE_MS = 30 * 60 * 1000;
/** The one grant kept: the chosen source's. */
let held: { baseUrl: string; key: string; used: number } | null = null;

/** Keep a grant only for the source chosen now: when the choice changes (to
 * another source, to Jev, or to a source that is gone) the key kept for the
 * previous one leaves memory. */
export function keepDeciderSourceKey(source: DeciderLocalSource | null): void {
  if (held && (!source?.grant || held.baseUrl !== source.baseUrl)) held = null;
}

/** The key a call sends: the server's own, or this computer's grant, the
 * same one from a decision to the next. */
export function deciderSourceKey(source: DeciderLocalSource, now = Date.now()): string {
  keepDeciderSourceKey(source);
  if (!source.grant) return source.key ?? "";
  if (held && now - held.used < GRANT_REUSE_MS) {
    held.used = now;
    return held.key;
  }
  const key = source.key ?? "";
  held = key ? { baseUrl: source.baseUrl, key, used: now } : null;
  return key;
}

/** A refused grant is not sent again: the next decision gets a new one. */
export function forgetDeciderSourceKey(source: DeciderLocalSource): void {
  if (held?.baseUrl === source.baseUrl) held = null;
}
