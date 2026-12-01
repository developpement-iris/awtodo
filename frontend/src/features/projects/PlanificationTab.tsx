import { useState } from "react";
import { updateProjectDetails } from "../../api/client";
import { Combobox } from "../../components/Combobox";
import { useToast } from "../../context/ToastContext";
import { PROJECT_PHASE_OPTIONS } from "../../lib/badges";
import type { Project } from "../../types/watodo";
import { ProjectMilestonesEditor } from "./ProjectMilestonesEditor";
import { ProjectStateBadge } from "./ProjectStateBadge";
import { ProjectPhasesEditor } from "./ProjectPhasesEditor";
import "./PlanificationTab.css";

interface PlanificationTabProps {
  project: Project;
  onUpdated: (project: Project) => void;
}

/**
 * Onglet Planification (session du 2026-12-01), remplace l'ancien onglet
 * Planning : l'état du projet, ses phases et ses jalons, modifiables par le
 * chef de projet, en lecture pour les autres. L'état (`Project.phase` côté
 * API) est indépendant des phases.
 */
export function PlanificationTab({ project, onUpdated }: PlanificationTabProps) {
  const { showToast } = useToast();
  const canEdit = project.permissions.can_edit_details;
  const [savingState, setSavingState] = useState(false);

  async function handleStateChange(value: string) {
    setSavingState(true);
    try {
      onUpdated(await updateProjectDetails(project.id, { phase: (value || null) as Project["phase"] }));
      showToast("État enregistré.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "L'enregistrement a échoué.");
    } finally {
      setSavingState(false);
    }
  }

  return (
    <div className="planification-tab">
      <section className="planification-tab__state">
        <h3>État</h3>
        {canEdit ? (
          <div className="planification-tab__state-field">
            <Combobox
              options={[{ value: "", label: "Non défini" }, ...PROJECT_PHASE_OPTIONS]}
              value={project.phase ?? ""}
              onChange={(value) => void handleStateChange(value)}
              placeholder="Non défini"
              disabled={savingState}
            />
          </div>
        ) : project.phase ? (
          <ProjectStateBadge project={project} />
        ) : (
          <p className="planification-tab__empty">Non défini.</p>
        )}
      </section>

      <ProjectPhasesEditor project={project} onUpdated={onUpdated} readOnly={!canEdit} />
      <ProjectMilestonesEditor project={project} onUpdated={onUpdated} readOnly={!canEdit} />
    </div>
  );
}
