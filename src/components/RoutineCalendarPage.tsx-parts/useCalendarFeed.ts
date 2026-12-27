import { useCallback, useEffect, useRef, useState } from "react";
import { BOT_TASKS_EVENT } from "@/lib/bot-task-events";
import type { CalendarCall } from "@/lib/calendar-calls";
import { readableError } from "@/lib/plain-error";
import { api } from "@/state/store";
import type { CalendarWait } from "../../../shared/waits";

/** What the calendar reads from the server: the calls, and the waits and check-backs beside them. */
export function useCalendarFeed(routinesOnly: boolean, onError: (message: string) => void) {
  const [calls, setCalls] = useState<CalendarCall[]>([]);
  const [waits, setWaits] = useState<CalendarWait[]>([]);
  // Only the newest read's waits land: a slow answer never brings back a cancelled one.
  const waitRead = useRef(0);
  const loadCalls = useCallback(async (waitsOnly = false) => {
    const read = ++waitRead.current;
    try {
      const response = await api("/api/calendar-calls");
      if (!waitsOnly) setCalls(response.calls ?? []);
      if (read === waitRead.current) setWaits(response.waits ?? []);
    } catch (cause) {
      onError(readableError(cause));
    }
  }, [onError]);
  useEffect(() => {
    if (routinesOnly) return;
    void loadCalls();
    // A wait starting or ending is told as a change of the bot's task list (#9815).
    const reread = () => void loadCalls(true);
    window.addEventListener(BOT_TASKS_EVENT, reread);
    return () => window.removeEventListener(BOT_TASKS_EVENT, reread);
  }, [loadCalls, routinesOnly]);
  return { calls, setCalls, waits, loadCalls };
}
