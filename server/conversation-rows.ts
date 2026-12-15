// The conversation rows beside the JSON (plan: conversations in a database,
// lot 2): the store's own wiring of the rows module, so server/index.ts gains
// no lines for it (it sits at its size ceiling). The store holds this object
// and every save goes through the gateway every save already calls
// (ConversationRowsGateway); the rows keep their own state.
//
// The first start (begin) and the files' exit flushes are adopted here, at
// construction. The rebuild runs in slices after the server listens:
// startStore(), which the server calls once when it listens.
import { ConversationRegistry, type RegistryGroup } from "./conversation-registry.ts";
import type { BotRecord } from "./store-records.ts";

/** What the rows need of the store: its folder, its two lists and its files'
 * flush. A shape of its own, so this module never imports the store. */
export type RowsSource = {
  readonly dataDir: string;
  readonly bots: readonly BotRecord[];
  readonly groups: readonly RegistryGroup[];
  flushSavedFiles(): void;
};

export class ConversationRowsBesideJson {
  private readonly store: RowsSource;
  readonly rows: ConversationRegistry;

  constructor(store: RowsSource) {
    this.store = store;
    this.rows = new ConversationRegistry(store.dataDir);
    this.rows.adoptFlush(() => { store.flushSavedFiles(); });
    void this.rows.beginStore();
  }

  /** After the server listens: rebuild the rows in slices, so startup is not
   * held. A failure of either throws nothing: the JSON is the source. */
  startStore(): Promise<void> {
    return this.rows.rebuildStore(this.store.bots, this.store.groups);
  }
}