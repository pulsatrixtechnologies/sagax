// The one live region a conversation has. Visually hidden; it speaks when a
// turn finishes, fails or needs approval (see lib/transcript-announcer).
import { useEffect, useRef, useState } from "react";
import {
  announcerBaseline,
  nextAnnouncement,
  type AnnouncerMemory,
  type TranscriptSnapshot,
} from "@/lib/transcript-announcer";

export function TranscriptAnnouncer({ threadKey, snapshot }: { threadKey: string; snapshot: TranscriptSnapshot }) {
  const [said, setSaid] = useState({ text: "", count: 0 });
  const memory = useRef<{ key: string; memory: AnnouncerMemory } | null>(null);
  useEffect(() => {
    // A thread switch starts over: what is already on screen is not news.
    if (memory.current?.key !== threadKey) {
      memory.current = { key: threadKey, memory: announcerBaseline(snapshot) };
      setSaid((previous) => previous.text ? { text: "", count: previous.count } : previous);
      return;
    }
    const next = nextAnnouncement(snapshot, memory.current.memory);
    memory.current.memory = next.memory;
    if (next.text) setSaid((previous) => ({ text: next.text!, count: previous.count + 1 }));
  }, [threadKey, snapshot]);
  return (
    <p role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="transcript-announcer">
      {/* keyed so the same words twice in a row are still a change to announce */}
      {said.text && <span key={said.count}>{said.text}</span>}
    </p>
  );
}
