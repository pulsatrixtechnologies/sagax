import { useEffect } from "react";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { activeChords } from "@/lib/layout-chords";
import { handleLiveCallKey, liveCallShortcut, onLiveStreamConnected, onServerCall } from "@/lib/live-call-media";
import { useStoreSelector } from "@/state/store-selector";

/** Feeds the harness's call state and the event stream's health to the
 * app-wide media module, and listens for the Live call chords (mute, hang
 * up) anywhere in the window. Renders nothing. */
export function LiveCallHost() {
  const liveCall = useStoreSelector((state) => state.liveCall);
  const connected = useStoreSelector((state) => state.connected);
  useEffect(() => onServerCall(liveCall), [liveCall]);
  useEffect(() => onLiveStreamConnected(connected), [connected]);
  useEffect(() => {
    const isMac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      // a layout whose Cmd/Ctrl+Shift+M opens Connections: Mute keeps its button (#8697)
      if (activeChords() !== "sagax" && liveCallShortcut(event, isMac) === "mute") return;
      if (handleLiveCallKey(event, isMac)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
