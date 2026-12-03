export interface PerspicaxRelayAnswer {
  status: number;
  /** A JSON body, absent for 202. */
  body?: unknown;
  /** The bridge emits notifications/tools/list_changed before this body. */
  toolsChanged?: true;
}
