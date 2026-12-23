// A request a record's window hands to a bot (Schedule me, Dispatch the
// ticket, D-20261127-007; an invoice's Send a reminder): it goes to the
// conversation the record was named in; in a room, to the person's Primary
// Bot; with neither, it is not offered (nothing would take it). One rule for
// the record window inside the app (RecordLink.tsx) and in its own desktop
// window (record-window/RecordOwnWindow.tsx), each sending through its own store.
// `messageId`: the message that names the record.
import type { useStoreOptional } from "@/state/store";
import { pressedOn } from "./pressed-message";

export function recordAskBot(store: ReturnType<typeof useStoreOptional>, draftId: string | undefined, messageId?: string): ((text: string) => void) | undefined {
  const [surface, surfaceBot, surfaceThread] = (draftId ?? "").split(":");
  const askTo = surface === "bot" && surfaceBot ? surfaceBot : store?.state.bots?.find((one) => one.chiefOfStaff && !one.hidden)?.id;
  return store && askTo ? (text: string) => store.dispatch({ type: "send", botId: askTo, text, ...(surface === "bot" && surfaceThread ? { threadId: surfaceThread } : {}), ...pressedOn(surfaceThread, messageId) }) : undefined;
}
