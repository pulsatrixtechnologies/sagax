// UPS-1-12 (#9709): hear the draft before sending it. The seat is the same
// reader the messages already use (SpeakButton/SpeakPlayer, one speaker for
// the window), scoped to the draft's own message id. Listening reads text:
// it never touches the draft store and never sends.
import { useSyncExternalStore } from "react";
import { currentDraftText, subscribeDraftText } from "@/lib/drafts";
import { useLocalSystemVoice } from "@/lib/render-reads";
import type { Bot, ConfigStatus } from "@/state/store";
import { SpeakButton, SpeakPlayer } from "../SpeakButton";

/** The reader tracks one thing by message id; a draft wears its own, never a
 * message's, so reading a draft and reading a reply cannot overlap by id. */
export function draftReadAloudId(draftId: string): string {
  return `draft-read:${draftId}`;
}

type Props = {
  draftId: string;
  bot?: Bot;
  config?: ConfigStatus;
};

/** The draft's own words, as the field reads them: the seat subscribes to the
 * draft the way the field does, since the box around it does not re-render
 * on every keystroke. */
function useDraftText(draftId: string): string {
  return useSyncExternalStore(
    (notify) => subscribeDraftText(draftId, notify),
    () => currentDraftText(draftId),
    () => "",
  );
}

/** The read-aloud button in the message bar: hidden while the draft is
 * empty, since there is then nothing to hear. */
export function ComposerReadAloud({ draftId, bot, config }: Props) {
  const localVoice = useLocalSystemVoice();
  const text = useDraftText(draftId);
  if (!text.trim()) return null;
  return (
    <span data-composer-read-aloud="" className="inline-flex shrink-0 items-center">
      <SpeakButton
        text={text}
        botId={bot?.id}
        messageId={draftReadAloudId(draftId)}
        voiceId={bot?.voice}
        tts={config?.tts}
        localVoice={localVoice}
      />
    </span>
  );
}

/** The player under the box while the draft is being read; nothing when the
 * reader is on another message. */
export function ComposerReadAloudPlayer({ draftId }: { draftId: string }) {
  return <SpeakPlayer messageId={draftReadAloudId(draftId)} />;
}