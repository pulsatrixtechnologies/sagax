// The room's side panel, moved out of GroupView so My profile can open the same
// one while the room's conversation is not the main column (M-20261207-047).
import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { Group } from "@/state/store";
import { ConversationTurnLimit } from "../ConversationTurnLimit";
import { GroupPanel, PanelSection } from "../GroupPanel";
import { DefaultResponderSelect, RoomMentionAll, RoomWorkingFolder } from "./RoomSettings";
import { GroupRoomRoster } from "./GroupRoomRoster";
import type { useGroupRoomModel } from "./useGroupRoomModel";

// M-20261208-085: hide Advanced while preserving its controls.
const SHOW_ADVANCED = false;

type Model = ReturnType<typeof useGroupRoomModel>;

export function GroupRoomSidePanel({ group, model, arriving, onLeave }: {
  group: Group;
  model: Model;
  /** False when the panel was already open as the room opened: it does not slide in. */
  arriving: boolean;
  onLeave?: () => void;
}) {
  const { remoteClient, members, ownsRoom, editable, folderEditable, canAddRosterBot, canManageRoster, manageMembersButton } = model;
  const advanced: ReactNode = remoteClient ? (canManageRoster ? manageMembersButton : null) : (
    <>
      {/* Opens the People and Bots pickers together, above: the
          inline Add rows do the same one list at a time. */}
      {canManageRoster && manageMembersButton}
      <PanelSection title={t("room.responder.aria")}>
        <DefaultResponderSelect group={group} members={members} disabled={!ownsRoom} />
      </PanelSection>
      {(group.humanIds?.length ?? 0) > 0 && (
        <PanelSection title={t("room.mentionAll.title")}>
          <RoomMentionAll group={group} disabled={!ownsRoom} />
        </PanelSection>
      )}
      <PanelSection title={t("room.turnLimit.aria")}>
        <ConversationTurnLimit group={group} />
      </PanelSection>
      <PanelSection title={t("room.folder.title")}>
        <RoomWorkingFolder group={group} disabled={!ownsRoom || !folderEditable} adminOnlyNote={ownsRoom && !folderEditable} />
      </PanelSection>
    </>
  );
  return (
    <GroupPanel
      key={`panel:${group.id}`}
      arriving={arriving}
      group={group}
      members={members}
      canEdit={editable}
      readOnlyNote={!remoteClient && !ownsRoom}
      canAddBot={canAddRosterBot}
      {...(onLeave ? { onLeave } : {})}
      roster={<GroupRoomRoster group={group} members={members} model={model} />}
      advanced={advanced}
      showAdvanced={SHOW_ADVANCED}
    />
  );
}
