// The org chart's prop types on their own (#6451): TeamMapMobile and
// TeamMapWorld import them, and importing them from TeamMapOrgChart.tsx
// (which renders both of them) closed two import cycles.
import type { Bot } from "@/state/store";
import type { TeamMapPair, TeamMapSection } from "@/lib/team-map";

export interface TeamMapOrgChartProps {
  sections: TeamMapSection<Bot>[];
  pairs: TeamMapPair[];
  canManage: boolean;
  leadId: string | null;
  onMove: (bot: Bot, destination: string) => Promise<boolean | void>;
  onInstructions: (key: string, label: string) => void;
  onMemory?: (key: string, label: string) => void;
  editingSection?: string;
  onEditTeam: (section: string, rename?: boolean) => void;
  onDeleteTeam: (section: string) => void;
  onComputer?: (bot: Bot) => void;
  onTeamComputer?: (sectionKey: string) => void;
  teamComputers?: Record<string, { name: string; state?: string }>;
}