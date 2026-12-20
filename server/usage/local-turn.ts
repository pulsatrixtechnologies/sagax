// #8886: whether a settled turn ran on a local model, the one question both
// price paths ask before charging anything (server/models/model-prices.ts
// ledgerCost for the estimate, server/usage/prices.ts billableFor for the
// sell price). Local inference runs on the person's own computer or on a
// server beside this one: it costs them nothing, so those turns count their
// tokens and carry no charge, whatever a price list says.
import { isComputerRowId } from "../../shared/local-model-engines.ts";
import { isPiLocalModel } from "../models/pi-local-model.ts";

/** True for a model served by a loopback server or by the person's own
 * computer: a `host::model` row on any engine, or a pi model named after a
 * local host (`ollama/<model>`). A cloud provider that merely shares a name
 * part is not one. */
export function isLocalTurn(turn: { driverKind: string; model: string }): boolean {
  return isComputerRowId(turn.model) || isPiLocalModel(turn.driverKind, turn.model);
}