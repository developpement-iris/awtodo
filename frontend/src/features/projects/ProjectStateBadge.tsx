import { Flag } from "lucide-react";
import { StatusBadge } from "../../components/StatusBadge";
import { projectPhaseIcon } from "../../lib/badges";
import type { Project } from "../../types/watodo";

/** Pastille de l'état du projet (À l'étude, En écriture, Développement,
 * Livraison — `phase` côté API), choisi à la main, indépendant des phases
 * personnalisées depuis le 2026-12-01. */
export function ProjectStateBadge({ project }: { project: Pick<Project, "phase" | "phase_display"> }) {
  if (!project.phase) return null;
  return (
    <StatusBadge label={project.phase_display ?? project.phase} tone="neutral" icon={projectPhaseIcon(project.phase)} />
  );
}

/** Pastille de la phase personnalisée en cours (session du 2026-11-16). */
export function ProjectCurrentPhaseBadge({ project }: { project: Pick<Project, "current_phase"> }) {
  if (!project.current_phase) return null;
  return <StatusBadge label={project.current_phase.name} tone="neutral" icon={Flag} />;
}
