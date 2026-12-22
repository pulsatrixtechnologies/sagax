import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";
import { useStoreSelector } from "@/state/store-selector";

/** The main bot of the work review sheet (#8717) and the tasks view: the
 * person's Primary Bot, else the conversation's bot. */
export function useLayoutMainBot() {
  return useStoreSelector((state) => {
    const viewer = viewerActorId(state.config);
    return state.bots.find((candidate) => isViewersPrimaryBot(candidate, viewer)) ?? state.bots.find((candidate) => candidate.id === state.selectedId);
  });
}
