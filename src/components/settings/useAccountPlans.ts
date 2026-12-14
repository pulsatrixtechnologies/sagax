import { useContext, useSyncExternalStore } from "react";
import { PlanReports } from "@/state/plan-reports";

const empty = new Map<string, string>();
const snapshot = () => empty;
const subscribe = () => () => {};

// Providers only observes reports loaded by the app's usage readers.
export function useAccountPlans(): ReadonlyMap<string, string> {
  const reports = useContext(PlanReports);
  return useSyncExternalStore(reports?.subscribe ?? subscribe, reports?.snapshot ?? snapshot, snapshot);
}

const noBalances = new Map<string, number>();
const balanceSnapshot = () => noBalances;

export function useAccountBalances(): ReadonlyMap<string, number> {
  const reports = useContext(PlanReports);
  return useSyncExternalStore(reports?.subscribe ?? subscribe, reports?.balances ?? balanceSnapshot, balanceSnapshot);
}
