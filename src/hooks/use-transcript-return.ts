// Returning to a chat after opening one of its pages: the transcript viewport
// registers where the reader was (window, scroll, follow) and re-takes that
// place when the reader comes back (#7036). Moved out of
// use-transcript-viewport.ts unchanged (function-size guard, #7050).
import { useLayoutEffect, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import { moveReadingPlace } from "@/lib/reading-place";
import { registerTranscriptPosition, type TranscriptPosition } from "@/lib/transcript-position";

export type TranscriptWindowState = { key: string; start: number; end: number | null };

export function useTranscriptReturn({
  scrollRef,
  transcriptKey,
  transcriptWindow,
  setTranscriptWindow,
  followRef,
  setBottomFollow,
  previousScrollTop,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  transcriptKey: string;
  transcriptWindow: TranscriptWindowState;
  setTranscriptWindow: Dispatch<SetStateAction<TranscriptWindowState>>;
  followRef: MutableRefObject<boolean>;
  setBottomFollow: (next: boolean) => void;
  previousScrollTop: MutableRefObject<number>;
}) {
  const [returnPosition, setReturnPosition] = useState<TranscriptPosition | null>(null);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    return registerTranscriptPosition(element, {
      capture: () => ({ ...transcriptWindow, top: element.scrollTop, following: followRef.current }),
      restore: (position) => {
        if (position.key !== transcriptKey) return false;
        setBottomFollow(position.following);
        setTranscriptWindow({ key: transcriptKey, start: position.start, end: position.end });
        setReturnPosition(position);
        return true;
      },
    });
  }, [transcriptKey, transcriptWindow, setBottomFollow]);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || returnPosition?.key !== transcriptKey) return;
    moveReadingPlace(element, returnPosition.top);
    previousScrollTop.current = element.scrollTop;
    setReturnPosition(null);
  }, [returnPosition, transcriptKey]);
}
