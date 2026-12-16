/** The decision model as `GET /api/config` reports it: switches and whether
 * a key is on file. The key itself never comes back. `enabled` is the switch
 * as it takes effect (off while no key is saved). `included`: Cloud Pro's
 * decisions, no key saved. */
/** What names one announced local decision model: its provider, its
 * announced name and, for a computer's server, that server's stable id
 * (`endpoint`, never an address). Two servers may announce the same name. */
export interface DeciderSourceChoice { id: string; model: string; endpoint?: string }

/** Whether two of them name the same model of the same server. */
export function sameDeciderSource(a: DeciderSourceChoice, b?: DeciderSourceChoice): boolean {
  return a.id === b?.id && a.model === b.model && (a.endpoint ?? "") === (b.endpoint ?? "");
}

export interface DeciderStatus {
  /** #8129: `local` while an announced local decision model is the chosen
   * source (`source`). */
  provider: "jev" | "local";
  /** The local decision models announced now, each by its announced name
   * and the server that announces it (an empty name: this computer's own
   * server). Absent while none is announced and Jev is the source: no
   * Source row is drawn. */
  sources?: Array<DeciderSourceChoice & { server: string }>;
  /** The chosen local model, kept by name while it is no longer announced. */
  source?: DeciderSourceChoice;
  configured: boolean;
  included?: boolean;
  enabled: boolean;
  jobs: { roomRouting: boolean; taskClass?: boolean };
}
