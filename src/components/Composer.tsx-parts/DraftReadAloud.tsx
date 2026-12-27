// #9709: hear the draft before sending it. The reader, its readiness rules and
// its player are the ones the messages use; this only points them at the
// draft. Reading never writes the draft and never sends.
import { useEffect, useSyncExternalStore } from "react";
import { Square, Volume2 } from "lucide-react";
import { currentDraftText, subscribeDraftText } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { useLocalSystemVoice } from "@/lib/render-reads";
import { speaker } from "@/lib/tts";
import { useSpeech } from "@/lib/tts/useSpeech";
import type { Bot, ConfigStatus } from "@/state/store";
import type { PlusMenuItem } from "../ComposerControls";
import { SpeakPlayer, useSpeakAction } from "../SpeakButton";

const speechId = (draftId: string) => `draft:${draftId}`;

/** The words last asked for. One reader speaks at a time, so one is enough. */
let heard = "";

/** The + menu's row, only for a draft with words and a voice that can read
 * them. While it reads, the same row stops it. */
export function useDraftReadAloudItems(draftId: string, open: boolean, voice: Bot | undefined, tts: ConfigStatus["tts"] | undefined): PlusMenuItem[] {
  const localVoice = useLocalSystemVoice();
  const text = open ? currentDraftText(draftId).trim() : "";
  const { ready, mine, toggle } = useSpeakAction({
    text, botId: voice?.id, messageId: speechId(draftId), voiceId: voice?.voice, tts: tts!, localVoice,
  });
  if (!mine && (!text || !ready)) return [];
  return [{
    id: "read-draft",
    group: "add",
    label: t(mine ? "chat.speak.stop" : "composer.plus.readDraft"),
    icon: mine ? <Square size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />,
    onSelect: () => { heard = text; toggle(); },
  }];
}

/** Why the draft could not be read, for the composer's notice band. */
export function useDraftReadError(draftId: string): boolean {
  return useSyncExternalStore(
    (changed) => speaker.subscribe(changed),
    () => speaker.state.messageId === speechId(draftId) && Boolean(speaker.state.error),
    () => false,
  );
}

/** The player, over the box while the draft is read. Leaving the draft stops
 * the voice: nothing else on screen could stop it. */
export function ComposerDraftPlayer({ draftId }: { draftId: string }) {
  const speech = useSpeech();
  const id = speechId(draftId);
  useEffect(() => {
    // A failure is about the words that were asked for: once they are edited
    // or sent, its notice goes. A reading under way is left to play.
    const dropStaleFailure = () => {
      const { messageId, error } = speaker.state;
      if (messageId === id && error && currentDraftText(draftId).trim() !== heard) speaker.stop();
    };
    const offDraft = subscribeDraftText(draftId, dropStaleFailure);
    // queued: stopping inside the speaker's own notification would reorder it
    const offSpeech = speaker.subscribe(() => queueMicrotask(dropStaleFailure));
    return () => {
      offDraft();
      offSpeech();
      if (speaker.state.messageId === id) speaker.stop();
    };
  }, [draftId, id]);
  if (speech.messageId !== id || !speech.reader) return null;
  return (
    <div data-composer-read-aloud="" className="relative z-[1] flex px-3 pb-2 [&>[data-read-aloud-player]]:mt-0">
      <SpeakPlayer messageId={id} />
    </div>
  );
}
