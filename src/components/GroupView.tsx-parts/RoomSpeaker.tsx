// A room's bot line, under its author (ClusterLabel). In a layout that puts
// the speaker beside the bubble (`roomSpeaker`, Grok Bot, #9901), the run is
// set in from a gutter that holds the mascot next to the first bubble, the
// name above it; elsewhere the label draws as before.
import type { ReactNode } from "react";

import { useInterfaceLayout } from "@/lib/interface-layout";
import { normalizeState } from "@/lib/mascot";
import type { Bot } from "@/state/store";
import { BotAvatar } from "../Avatar";
import { ClusterLabel } from "../ClusterLabel";

export function RoomSpeaker({ bot, name, color, cluster, children }: {
  bot?: Bot;
  name: string;
  color: string;
  /** the first line of this bot's run */
  cluster: boolean;
  children: ReactNode;
}) {
  const beside = useInterfaceLayout().roomSpeaker === "beside";
  const label = cluster && <ClusterLabel bot={bot} name={name} color={color} nameOnly={beside} />;
  if (!beside) return <>{label}{children}</>;
  const botColor = (bot?.color ?? color) as Bot["color"];
  return (
    // gap-3 is the chat column's own, so the run keeps its rhythm
    <div data-room-speaker="beside" className="relative flex min-w-0 flex-col gap-3 ps-9">
      {cluster && (
        // level with the first bubble: under the label (mt-3 + 16px - 6px) and one gap
        <span data-speaker-mascot="" aria-hidden="true" className="absolute start-0 top-[37px] flex size-7 items-center justify-center">
          <BotAvatar
            bot={bot ?? { name, color: botColor }}
            state={normalizeState(bot?.mascotExpression) ?? "happy"}
            size={28}
            motion="none"
            motionKey={0}
            animated={false}
          />
        </span>
      )}
      {label}
      {children}
    </div>
  );
}
