// Fault injection for the room dispatch e2e suite (#10558). The verification
// launcher imports this prelude only when SAGAX_TEST_DISPATCH_SETUP_FAULTS=1
// reaches it, so no other environment is affected. Two one-shot faults, each
// armed by a marker file in the fixture home that the fault consumes:
// "dispatch-fault-sendturn-sync" makes the FIRST adapter.sendTurn call throw
// synchronously; "dispatch-fault-failure-row" makes the first failed-turn
// activity row throw when it is appended. Together they prove a dispatch
// failure still releases the room even when the failure row cannot be saved.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { ProviderRegistry } from "../harness/registry.ts";
import { Store } from "../store.ts";

const armed = (name) => {
  const path = join(process.env.HOME ?? "", name);
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
};

const seen = new WeakSet();
const get = ProviderRegistry.prototype.get;
ProviderRegistry.prototype.get = function (id) {
  const live = get.call(this, id);
  if (live && id === "claude" && !seen.has(live.adapter)) {
    const adapter = live.adapter;
    seen.add(adapter);
    const send = adapter.sendTurn.bind(adapter);
    adapter.sendTurn = (input) => {
      if (armed("dispatch-fault-sendturn-sync")) throw new Error("test fault: the dispatch setup throws synchronously");
      return send(input);
    };
  }
  return live;
};

const append = Store.prototype.appendMessage;
Store.prototype.appendMessage = function (...args) {
  const message = args[1];
  if (message?.kind === "activity" && message?.tool?.ok === false && armed("dispatch-fault-failure-row")) {
    throw new Error("test fault: the failure row append throws");
  }
  return append.apply(this, args);
};