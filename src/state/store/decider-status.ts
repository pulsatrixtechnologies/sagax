/** The decision model as `GET /api/config` reports it: switches and whether
 * a key is on file. The key itself never comes back. `enabled` is the switch
 * as it takes effect (off while no key is saved). `included`: Cloud Pro's
 * decisions, no key saved. */
export interface DeciderStatus {
  /** #8129: `local` while an announced local decision model is the chosen
   * source (`source`). */
  provider: "jev" | "local";
  /** The local decision models announced now, each by its announced name
   * and the server that announces it (an empty name: this computer's own
   * server). Absent while none is announced and Jev is the source: no
   * Source row is drawn. */
  sources?: Array<{ id: string; model: string; server: string }>;
  /** The chosen local model, kept by name while it is no longer announced. */
  source?: { id: string; model: string };
  configured: boolean;
  included?: boolean;
  enabled: boolean;
  jobs: { roomRouting: boolean; taskClass?: boolean };
}
