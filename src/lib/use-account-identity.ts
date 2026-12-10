// What the usage table needs to tell two sign-ins of one account apart from two
// accounts (shared/account-identity.ts): the address each instance reports and,
// on an organization server, the sign-in it shares.
import { useMemo } from "react";

import type { RowIdentity } from "@/lib/plan-usage";
import { useMyEngines, usePerspicaxOrg } from "@/lib/perspicax-org";
import { useStoreSelector } from "@/state/store-selector";

export function useAccountIdentity(): RowIdentity {
  const instances = useStoreSelector((current) => current.instances);
  const mine = useMyEngines();
  const orgMode = usePerspicaxOrg() !== null;
  return useMemo<RowIdentity>(() => {
    const shares = new Map(mine?.map((engine) => [engine.instanceId, engine.sharesSignInWith]));
    const emails = new Map(instances?.map((instance) => [instance.instanceId, instance.snapshot?.account?.email]));
    return { orgMode, of: (instanceId) => ({ email: emails.get(instanceId), sharesSignInWith: shares.get(instanceId) }) };
  }, [instances, mine, orgMode]);
}
