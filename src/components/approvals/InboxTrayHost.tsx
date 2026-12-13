// [D-20261212-052] The Inbox tray's place in the shell: mounted once, it
// draws the tray while it is open and through its close (the shared menu
// motion keeps it mounted that long, inert). The tray's own code is a chunk
// fetched on request, as the Inbox screen's was (lazy-screens.tsx).
import { useInboxTrayOpen } from "@/lib/inbox-tray";
import { InboxTray } from "../lazy-screens";
import { useHeldMenuMotion } from "../MenuMotion";

export function InboxTrayHost() {
  const request = useInboxTrayOpen();
  const motion = useHeldMenuMotion(request);
  if (!motion.shown || !motion.value) return null;
  return <InboxTray request={motion.value} open={request !== null} motion={motion} />;
}
