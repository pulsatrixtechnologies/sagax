import { useLayoutEffect, useRef } from "react";
import type { Bot } from "@/state/store";

// The engine is keyed by bot for the lifetime of the call. Reading a hit
// from a different task must never feed that task's messages to the speaker.
export function useCallConversation(selected: Bot): Bot {
  const origin = useRef(selected);
  const here = selected.threadId === origin.current.threadId;
  useLayoutEffect(() => {
    if (here) origin.current = selected;
  }, [here, selected]);
  return here ? selected : origin.current;
}
