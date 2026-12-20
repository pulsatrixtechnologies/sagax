// What the layout changes in a conversation's shell (interface presets,
// M-20261217-036): Claude's page on the right holds the bot panel's button
// (lot D3c), and an empty conversation greets the person with the box under
// the greeting (lot D3d). Read from the layout table, the header's Customize
// zone and the home's one rule, so ChatViewShell keeps one line for them.
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useDesktopStrip } from "../DesktopCapabilities";
import { showsGreetingHome } from "@/lib/greeting-home";
import { conversationHeaderControlOrder } from "@/lib/ui-layout/conversation-header-order";
import { useConversationHeaderZone } from "./ChatViewHeader";

export function useShellLayout(view: { pageBeside: boolean; pageOpen: boolean; remoteClient: boolean; side: boolean; pageCover: boolean; emptyShown: boolean; busy: boolean }) {
  const { page, empty } = useInterfaceLayout();
  const paneHoldsPanel = !useDesktopStrip() && view.pageBeside && view.pageOpen && page.header === "tab" && !view.remoteClient;
  // the header's button, so hidden in the header's zone it is drawn in neither (D-20261127-004)
  const panelShown = conversationHeaderControlOrder(useConversationHeaderZone()).includes("botPanel");
  return {
    layoutPage: page,
    paneHoldsPanel,
    panePanel: paneHoldsPanel && panelShown,
    greetingHost: showsGreetingHome(empty, view),
  };
}
