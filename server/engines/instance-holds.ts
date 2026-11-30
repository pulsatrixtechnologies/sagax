// The engine instances no turn starts on and no picker offers while
// something changes them (`providerInstancesChanging` in server/index.ts):
// Settings writing an account (PATCH /api/instances/:id), a provider reload
// (server/index-leaves/reloadProviders.ts), Settings' Install, the Company
// connection changing, and the tested-version pass replacing an engine's files
// (server/engines/engine-tested-update.ts, #5699).
//
// #5699 review 2, point 7: each of those holders added an id and deleted it
// in its own `finally`, so whichever finished first freed the instance for
// every other one: a Settings write during the pass's npm run let a turn start
// on files npm was still replacing. Each hold is now counted: an instance is
// held while any holder still holds it, and each holder releases only its own.
// The surface is a Set's (add, delete, has, size, iteration), so every holder
// and reader keeps its code.
export class HeldInstances implements Iterable<string> {
  private readonly holds = new Map<string, number>();

  /** One more hold on `instanceId`. */
  add(instanceId: string): this {
    this.holds.set(instanceId, (this.holds.get(instanceId) ?? 0) + 1);
    return this;
  }

  /** One hold fewer on `instanceId`; false when it held nothing. */
  delete(instanceId: string): boolean {
    const count = this.holds.get(instanceId);
    if (!count) return false;
    if (count <= 1) this.holds.delete(instanceId);
    else this.holds.set(instanceId, count - 1);
    return true;
  }

  /** True while any holder still holds `instanceId`. */
  has(instanceId: string): boolean {
    return this.holds.has(instanceId);
  }

  /** How many holds `instanceId` has, whoever took them (the tested-version
   * pass tells its own from Settings' with it, #5699 review 3, point 5). */
  holders(instanceId: string): number {
    return this.holds.get(instanceId) ?? 0;
  }

  /** How many instances are held, whatever the number of holders. */
  get size(): number {
    return this.holds.size;
  }

  [Symbol.iterator](): IterableIterator<string> {
    return this.holds.keys();
  }

  keys(): IterableIterator<string> {
    return this.holds.keys();
  }

  values(): IterableIterator<string> {
    return this.holds.keys();
  }
}
