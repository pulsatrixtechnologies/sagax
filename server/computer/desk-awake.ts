/** A bot opts in by setting this to true. Absent and every other value keep
 * the 10 minute stop. The choice is the bot's own, not an admin gate. */
export function botDeskStaysAwake(bot: { keepDesktopRunning?: unknown } | null | undefined): boolean {
  return bot?.keepDesktopRunning === true;
}

/** Only that bot's own desk. A shared desk, a pool seat, a missing bot,
 * and a bot that did not opt in still stop. */
export function targetDeskStaysAwake(
  target: { botId?: string } | null | undefined,
  lookup: (botId: string) => { keepDesktopRunning?: unknown } | null | undefined,
): boolean {
  if (!target?.botId) return false;
  return botDeskStaysAwake(lookup(target.botId));
}

/** Read again after the status call. A flip while that call is in flight
 * wins: opting in does not stop, and turning it off lets the stop happen. */
export async function stopIdleDesk(input: {
  staysAwake: () => boolean;
  status: () => Promise<{ container?: string; managed?: boolean }>;
  stop: () => Promise<void>;
}): Promise<"kept" | "stopped" | "idle"> {
  const status = await input.status();
  if (input.staysAwake()) return "kept";
  if (status.container === "running" && status.managed) {
    await input.stop();
    return "stopped";
  }
  return "idle";
}

/** The saved choice is a boolean. Anything else is refused and not stored. */
export function keepDesktopRunningPatch(value: unknown): { ok: true; value: boolean } | { ok: false; error: string } {
  if (typeof value !== "boolean") return { ok: false, error: "keepDesktopRunning must be true or false" };
  return { ok: true, value };
}
