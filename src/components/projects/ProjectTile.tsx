import type { BotProject } from "@/state/store";
import { FolderIcon } from "../BotProjects";

// Projects store an emoji, with the folder as its fallback. The surrounding
// neutral ground separates full-colour emoji from the preset accent.
export function ProjectTile({ project, size, flat }: { project: BotProject; size: number; flat: boolean }) {
  const color = project.emoji ? "var(--color-sidebar-ink)" : "var(--color-accent)";
  const tint = (amount: number) => `color-mix(in srgb, ${color} ${amount}%, transparent)`;
  return (
    <span aria-hidden="true" data-project-tile={project.id}
      className="inline-flex shrink-0 items-center justify-center text-sidebar-ink"
      style={{
        width: size, height: size, borderRadius: Math.round(size * 0.28),
        ...(flat ? { backgroundColor: tint(18) } : {
          backgroundImage: `linear-gradient(150deg, ${tint(38)}, ${tint(14)})`,
          boxShadow: `inset 0 0 0 0.5px ${tint(45)}`,
        }),
      }}>
      <FolderIcon emoji={project.emoji} size={Math.round(size * (project.emoji ? 0.625 : 0.5))} />
    </span>
  );
}
