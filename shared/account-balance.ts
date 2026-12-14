interface BalanceWindow {
  available: boolean;
  remainingPercent: number | null;
  resetsAt: string | null;
}

/** A turn must fit both windows. Never infer a full window after reset. */
export function accountBalance(row: {
  ok: boolean;
  staleSince?: string;
  fiveHour?: BalanceWindow;
  weekly?: BalanceWindow;
}, now = Date.now()): number | null {
  if (!row.ok || row.staleSince) return null;
  const readings = [row.fiveHour, row.weekly].flatMap(window => {
    if (!window?.available || (window.resetsAt && Date.parse(window.resetsAt) <= now)) return [];
    const left = window.remainingPercent;
    return left !== null && Number.isFinite(left) && left >= 0 && left <= 100 ? [left] : [];
  });
  return readings.length ? Math.min(...readings) : null;
}
