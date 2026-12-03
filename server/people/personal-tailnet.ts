// Is this person's Tailscale network up right now, for their own MCP servers?
// The answer comes from that person's own sealed store
// (server/bots/bot-tailscale.ts, `principals/<pid>/bot-tailscale.enc`) and
// from nobody else's: never a node shared by the server, never another
// person's tailnet, and no computer is woken to answer. A person who never
// connected, who is waiting for an admin, or whose store this launch cannot
// open reads as not connected, so their tailnet servers stay unmounted rather
// than reaching a place that is not theirs.
import { BotTailscaleService, botTailscaleScope } from "../bots/bot-tailscale.ts";

export interface PersonalTailnetInput {
  /** The data dir the person's own store lives in (`DATA_DIR`). */
  dataDir: string;
  /** An organization server: the answer is per person. Without one, the
   * install's own person is the only person there is. */
  organization: boolean;
  /** The turn's person, never an id taken from what a server saved. */
  principalId: string | null | undefined;
}

const services = new Map<string, BotTailscaleService>();

function tailscale(dataDir: string): BotTailscaleService {
  let found = services.get(dataDir);
  if (!found) {
    found = new BotTailscaleService(dataDir);
    services.set(dataDir, found);
  }
  return found;
}

export function personalTailnetConnected(input: PersonalTailnetInput): boolean {
  if (!input.dataDir) return false;
  const scope = botTailscaleScope(input.organization, input.principalId);
  if (!scope) return false;
  try {
    return tailscale(input.dataDir).tailnetState(scope).connected;
  } catch {
    // No vault key this launch, or a store that will not open: the person's
    // tailnet servers are not mounted, and their own page says why.
    return false;
  }
}
