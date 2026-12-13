import { z } from "zod";

export const MAX_TIMER_SECONDS = 86400;

export const timerActions = (reason: z.ZodOptional<z.ZodString>) => [
  z.object({ action: z.literal("start_timer"), reason, durationSeconds: z.number().int().positive().max(MAX_TIMER_SECONDS), label: z.string().trim().min(1).max(80).optional() }).strict(),
  z.object({ action: z.literal("cancel_timer"), reason, timerId: z.string().uuid() }).strict(),
] as const;

export function isTimerAction(action: unknown): action is "start_timer" | "cancel_timer" {
  return action === "start_timer" || action === "cancel_timer";
}

const timerResult = z.object({
  timerId: z.string().uuid(),
  status: z.enum(["scheduled", "countdown", "paused", "alerting", "inactive", "cancelled"]),
});

export function checkTimerResult(args: Record<string, unknown>, raw: unknown) {
  const parsed = timerResult.safeParse(raw);
  if (parsed.success) {
    const { timerId, status } = parsed.data;
    const matches = args.action === "cancel_timer"
      ? timerId.toLowerCase() === String(args.timerId).toLowerCase() && (status === "cancelled" || status === "inactive")
      : status !== "cancelled";
    if (matches) return { ok: true as const, result: parsed.data };
  }
  return { ok: false as const, error: "The phone did not confirm the timer status." };
}
