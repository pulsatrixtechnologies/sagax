// The room panel beside My profile. GroupView is not mounted while the profile
// fills the main column, so the same panel is mounted from the shell.
import { useMemo, useState } from "react";
import type { Group } from "@/state/store";
import { LeaveGroupDialog } from "../LeaveGroupDialog";
import { GroupRoomSidePanel } from "./GroupRoomSidePanel";
import { useGroupRoomModel } from "./useGroupRoomModel";

export function ProfileRoomPanel({ group: stored }: { group: Group }) {
  const group = useMemo(() => (stored.peopleDm ? { ...stored, dm: true } : stored), [stored]);
  const model = useGroupRoomModel(group);
  const [leaving, setLeaving] = useState(false);
  if (group.dm) return null;
  return (
    <>
      <LeaveGroupDialog groupId={leaving ? group.id : null} onClose={() => setLeaving(false)} />
      <GroupRoomSidePanel group={group} model={model} arriving onLeave={model.mayLeave ? () => setLeaving(true) : undefined} />
    </>
  );
}
