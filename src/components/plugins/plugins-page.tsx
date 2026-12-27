// Whether the Plugins panel is drawn as a page of the main column (the Claude
// layout's `toolPages`, #10941) or as the window it is everywhere else. Only
// the shell's own view can be a page: a profile opens the window over itself.
import { createContext, useContext, type ReactNode } from "react";
import { useInterfaceLayout } from "@/lib/interface-layout";

const AsPage = createContext(false);
export const usePluginsAsPage = () => useContext(AsPage);

export function PluginsMainView({ children }: { children: ReactNode }) {
  return <AsPage value={useInterfaceLayout().toolPages === true}>{children}</AsPage>;
}
