// M-20261210-026: a bot's file link on the reader's own computer
// (server/messages/computer-files.ts). The host says which computer the link
// may open on: the server's own home folder on a solo server, the person's
// connected desktop on an organization server. The host state lives here;
// server/index.ts builds it with its singletons (README rule 1).
import type { DesktopBridges } from "../desktop/desktop-bridge.ts";
import type { ComputerFilesHost } from "../messages/computer-files.ts";

export interface ComputerFilesHostDeps {
  /** An organization server: every member's work on one machine. */
  organization: boolean;
  /** This server's own home folder. */
  home: () => string;
  /** The person of this server's computer (a solo server). */
  computerPerson: () => string;
  /** The person a bot conversation belongs to; null for a room. */
  threadPerson: (threadId: string) => string | null;
  /** The person's connected computers. */
  desktopBridges: DesktopBridges;
}

/** The server's ComputerFilesHost: the same host computerFilesFor reads. */
export function createComputerFilesHost(deps: ComputerFilesHostDeps): ComputerFilesHost {
  return {
    organization: deps.organization, home: deps.home, computerPerson: deps.computerPerson, threadPerson: deps.threadPerson,
    desktop: (person) => deps.desktopBridges.current(person),
    request: (person, operation, desktopId) => deps.desktopBridges.request(person, operation, () => true, undefined, desktopId),
  };
}