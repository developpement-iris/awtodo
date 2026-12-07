import { ClipboardList, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createEvaluationSheet, getEvaluationSheet, getEvaluationSheets } from "../../api/client";
import { Checkbox } from "../../components/Checkbox";
import { PromptDialog } from "../../components/PromptDialog";
import { useToast } from "../../context/ToastContext";
import type { EvaluationSheetDetail, EvaluationSheetSummary, Project } from "../../types/watodo";
import { SheetsTable } from "./SheetsTable";
import { SheetWorkspace } from "./SheetWorkspace";
import "./EvaluationsTab.css";

const CLOSED = new Set(["archivee", "rejetee"]);

interface EvaluationsTabProps {
  project: Project;
}

/** Fiches projets rattachées à ce projet (refonte du 2026-12-07 : les
 * anciennes fiches d'évaluation en sont la phase « Satisfaction »). */
export function EvaluationsTab({ project }: EvaluationsTabProps) {
  const { showToast } = useToast();
  const [sheets, setSheets] = useState<EvaluationSheetSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [openSheet, setOpenSheet] = useState<EvaluationSheetDetail | null>(null);
  const canManage = project.permissions.can_manage_evaluations;

  const reload = useCallback(() => {
    getEvaluationSheets({ project: project.id })
      .then((list) => {
        setSheets(list);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Impossible de charger les fiches."));
  }, [project.id]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function open(id: string) {
    try {
      setOpenSheet(await getEvaluationSheet(id));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Impossible d'ouvrir la fiche.");
    }
  }

  async function handleCreate(title: string) {
    setCreating(false);
    try {
      const sheet = await createEvaluationSheet({ project: project.id }, title.trim());
      showToast("Fiche créée avec les champs du groupe.");
      reload();
      setOpenSheet(sheet);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Création impossible.");
    }
  }

  if (openSheet) {
    return (
      <SheetWorkspace
        sheet={openSheet}
        onChange={(sheet) => {
          setOpenSheet(sheet);
          reload();
        }}
        onBack={() => setOpenSheet(null)}
        backLabel="Toutes les fiches du projet"
        showProjectActions={false}
      />
    );
  }

  const shown = (sheets ?? []).filter((sheet) => showClosed || !CLOSED.has(sheet.status));
  const closedCount = (sheets ?? []).filter((sheet) => CLOSED.has(sheet.status)).length;

  return (
    <div className="evaluations-tab">
      <div className="evaluations-tab__head">
        <div>
          <h3>Fiches projets</h3>
          <p>Besoin, développement et satisfaction : le métier remplit sa partie, l'équipe projet la sienne.</p>
        </div>
        {canManage && (
          <button type="button" className="evaluations-tab__new" onClick={() => setCreating(true)}>
            <Plus size={15} strokeWidth={2} aria-hidden="true" />
            Nouvelle fiche
          </button>
        )}
      </div>

      {error && <p className="evaluations-tab__muted">{error}</p>}
      {!error && sheets === null && <p className="evaluations-tab__muted">Chargement…</p>}
      {!error && sheets !== null && shown.length === 0 && (
        <div className="evaluations-tab__empty">
          <ClipboardList size={26} strokeWidth={1.5} aria-hidden="true" />
          <p>Aucune fiche rattachée à ce projet.</p>
        </div>
      )}
      {shown.length > 0 && <SheetsTable sheets={shown} onOpen={(sheet) => void open(sheet.id)} compact />}

      {closedCount > 0 && (
        <label className="evaluations-tab__toggle">
          <Checkbox checked={showClosed} onCheckedChange={setShowClosed} aria-label="Afficher les fiches rejetées et archivées" />
          <span>Afficher les fiches rejetées et archivées ({closedCount})</span>
        </label>
      )}

      {creating && (
        <PromptDialog
          title="Nouvelle fiche projet"
          label="Titre de la fiche"
          placeholder="Ex. Refonte du suivi des interventions"
          confirmLabel="Créer la fiche"
          onCancel={() => setCreating(false)}
          onConfirm={(value) => void handleCreate(value)}
        />
      )}
    </div>
  );
}
