// The working-folder rule of a server of one person, for unit tests: any
// existing folder (server/people/working-folder.ts).
import { createWorkingFolderRule } from "../people/working-folder.ts";

export const anyWorkingFolder = createWorkingFolderRule({
  organization: () => false,
  sessionPrincipal: () => undefined,
  effectiveBotOwner: () => "",
  memberOwnedInOrg: () => false,
  isOrgAdmin: () => false,
  memberFolderRoots: () => [],
  bot: () => null,
  botByThread: () => null,
  taskByThread: () => null,
  turnSpeaker: () => undefined,
});
