/** The model supplies a saved routine reference, never control labels or dates. */
export function routineScheduleWidgetId(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const { type, presentation, routineId } = input as Record<string, unknown>;
  return type === "Card" && presentation === "routine_schedule" && typeof routineId === "string" && /^[\w-]{1,128}$/.test(routineId)
    ? routineId : undefined;
}
