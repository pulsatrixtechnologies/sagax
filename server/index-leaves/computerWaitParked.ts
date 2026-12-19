// ComputerWaitParked. Pure move from server/index.ts.

/** The computer wait ceiling fired (ADR-2, #1651). The turn parks — settled
 * with a registered resume — instead of failing; the carried resource names
 * the seat the resume must wait to free. */
export class ComputerWaitParked extends Error {
  readonly resource: string;
  /** The parked turn's generation: the drain distinguishes the turn's own
   * settle window (keep, retry later) from a newer turn that superseded it
   * (delete). */
  readonly generation: string;
  constructor(message: string, resource: string, generation: string) {
    super(message);
    this.resource = resource;
    this.generation = generation;
  }
}
