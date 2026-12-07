import { ArrowLeft, Check, Copy, FolderOpen, FolderPlus, Link2, Printer, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import {
  createProjectFromSheet,
  getEvaluationResponses,
  getEvaluationSheet,
  getProjects,
  linkSheetToProject,
  rejectEvaluationSheet,
  transitionEvaluationSheet,
} from "../../api/client";
import { Combobox } from "../../components/Combobox";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { PromptDialog } from "../../components/PromptDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { useToast } from "../../context/ToastContext";
import type { EvaluationClientResponse, EvaluationSheetDetail, Project } from "../../types/watodo";
import { InternalEvaluationForm } from "./InternalEvaluationForm";
import { PHASES, SHEET_STATUS, reachedPhaseIndex } from "./answerFormat";
import { SheetEditor } from "./SheetEditor";
import { SheetPrintView } from "./SheetPrintView";
import { SheetResults } from "./SheetResults";

type SubTab = "fiche" | "champs" | "satisfaction";

const DATE = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

const ADVANCE: Partial<Record<EvaluationSheetDetail["status"], { label: string; confirm: string }>> = {
  soumise: {
    label: "Prendre en charge",
    confirm: "La fiche passe en développement. L'équipe projet complète le besoin et renseigne le développement.",
  },
  en_developpement: {
    label: "Passer en satisfaction",
    confirm:
      "Le formulaire de satisfaction s'ouvre au métier, par un lien réservé aux comptes Répar'stores. Ses champs ne se modifient plus ensuite.",
  },
  en_satisfaction: {
    label: "Clôturer",
    confirm: "Le métier ne pourra plus répondre. La fiche reste rouvrable.",
  },
};

interface SheetWorkspaceProps {
  sheet: EvaluationSheetDetail;
  onChange: (sheet: EvaluationSheetDetail) => void;
  onBack: () => void;
  backLabel: string;
  /** Faux dans le hub d'un projet : le projet est déjà connu. */
  showProjectActions?: boolean;
  /** Ouvre le projet rattaché à la fiche. */
  onOpenProject?: (projectId: string) => void;
}

/** Une fiche projet : étapes, actions du circuit et ses trois vues. */
export function SheetWorkspace({
  sheet,
  onChange,
  onBack,
  backLabel,
  showProjectActions = true,
  onOpenProject,
}: SheetWorkspaceProps) {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<SubTab>("fiche");
  const [confirming, setConfirming] = useState<"advance" | "reopen" | "archive" | "rotate-link" | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [linking, setLinking] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [printing, setPrinting] = useState<EvaluationClientResponse[] | null>(null);
  const [copied, setCopied] = useState(false);

  const status = SHEET_STATUS[sheet.status];
  const canManage = sheet.permissions.can_manage;
  const reached = reachedPhaseIndex(sheet.status);
  const advance = ADVANCE[sheet.status];
  const publicUrl = sheet.public_path ? `${window.location.origin}${sheet.public_path}` : null;
  const live = sheet.status !== "rejetee" && sheet.status !== "archivee";

  useEffect(() => {
    setSubTab("fiche");
  }, [sheet.id]);

  async function run(action: () => Promise<EvaluationSheetDetail>, success: string) {
    try {
      onChange(await action());
      showToast(success);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Action impossible.");
    }
  }

  async function confirmAction() {
    const action = confirming;
    setConfirming(null);
    if (!action) return;
    const messages = {
      advance: "Fiche passée à l'étape suivante.",
      reopen: "Fiche rouverte.",
      archive: "Fiche archivée.",
      "rotate-link": "Nouveau lien généré : l'ancien ne fonctionne plus.",
    };
    await run(() => transitionEvaluationSheet(sheet.id, action), messages[action]);
  }

  async function handlePrint() {
    try {
      const responses = await getEvaluationResponses(sheet.id);
      setPrinting(responses.filter((response) => response.phase === "satisfaction" && response.status === "retenue"));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Export impossible.");
    }
  }

  async function copyLink() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      showToast("Copie impossible : sélectionnez le lien à la main.");
    }
  }

  const confirmTexts = {
    advance: { title: advance?.label ?? "", message: advance?.confirm ?? "" },
    reopen: { title: "Rouvrir la satisfaction ?", message: "Le métier pourra de nouveau répondre par le lien." },
    archive: { title: "Archiver la fiche ?", message: "Elle sort de la bibliothèque par défaut ; un filtre permet de la retrouver." },
    "rotate-link": {
      title: "Régénérer le lien ?",
      message: "L'ancien lien cessera de fonctionner. Les réponses déjà reçues sont conservées.",
    },
  };

  return (
    <div className="evaluations-tab sheet-workspace">
      <button type="button" className="evaluations-tab__back" onClick={onBack}>
        <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
        {backLabel}
      </button>

      <header className="sheet-workspace__head">
        <div className="sheet-workspace__title">
          <div className="evaluations-tab__sheet-head">
            <h3>{sheet.title}</h3>
            <StatusBadge label={status.label} tone={status.tone} />
          </div>
          {sheet.project && onOpenProject && (
            <button type="button" className="sheet-workspace__project" onClick={() => onOpenProject(sheet.project as string)}>
              <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
              Projet {sheet.project_name}
            </button>
          )}
          <p className="evaluations-tab__muted">
            {[
              sheet.team_name && `Groupe ${sheet.team_name}`,
              sheet.project_name
                ? onOpenProject
                  ? null
                  : `Projet ${sheet.project_name}`
                : showProjectActions
                  ? "Aucun projet rattaché"
                  : null,
              sheet.submitted_by_name
                ? `Émise par ${sheet.submitted_by_name}${sheet.submitted_by_email ? ` (${sheet.submitted_by_email})` : ""} le ${DATE.format(new Date(sheet.created_at))}`
                : `Créée dans Awtodo le ${DATE.format(new Date(sheet.created_at))}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="sheet-workspace__actions">
          {canManage && advance && (
            <button type="button" className="sheet-editor__primary" onClick={() => setConfirming("advance")}>
              {advance.label}
            </button>
          )}
          {canManage && (sheet.status === "soumise" || sheet.status === "en_developpement") && (
            <button type="button" onClick={() => setRejecting(true)}>
              Rejeter
            </button>
          )}
          {canManage && sheet.status === "cloturee" && (
            <button type="button" onClick={() => setConfirming("reopen")}>
              Rouvrir
            </button>
          )}
          {canManage && (sheet.status === "cloturee" || sheet.status === "rejetee") && (
            <button type="button" onClick={() => setConfirming("archive")}>
              Archiver
            </button>
          )}
          <button type="button" onClick={() => void handlePrint()}>
            <Printer size={14} strokeWidth={1.75} aria-hidden="true" />
            PDF
          </button>
        </div>
      </header>

      <ol className="sheet-workspace__steps" aria-label="Étapes de la fiche">
        {PHASES.map((phase, index) => {
          const state =
            sheet.status === "rejetee"
              ? index === 0
                ? "is-current"
                : ""
              : index < reached || sheet.status === "cloturee" || sheet.status === "archivee"
                ? "is-done"
                : index === reached
                  ? "is-current"
                  : "";
          return (
            <li key={phase.id} className={state}>
              <span className="sheet-workspace__step-dot" aria-hidden="true">
                {state === "is-done" ? <Check size={12} strokeWidth={2.5} /> : index + 1}
              </span>
              {phase.label}
            </li>
          );
        })}
      </ol>

      {sheet.status === "rejetee" && (
        <p className="sheet-phases__rejected">
          <strong>Fiche rejetée.</strong> {sheet.rejection_reason}
        </p>
      )}

      {showProjectActions && canManage && live && !sheet.project && sheet.team && (
        <div className="sheet-workspace__notice">
          <span>Cette fiche n'est rattachée à aucun projet.</span>
          <button type="button" onClick={() => setLinking(true)}>
            <Link2 size={14} strokeWidth={1.75} aria-hidden="true" />
            Rattacher à un projet
          </button>
          <button type="button" onClick={() => setCreatingProject(true)}>
            <FolderPlus size={14} strokeWidth={1.75} aria-hidden="true" />
            Créer le projet
          </button>
        </div>
      )}

      {publicUrl && (
        <div className="sheet-workspace__notice">
          <span>Formulaire de satisfaction, réservé aux comptes Répar'stores :</span>
          <code className="sheet-workspace__link">{publicUrl}</code>
          <button type="button" onClick={() => void copyLink()}>
            {copied ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
            {copied ? "Copié" : "Copier"}
          </button>
          {canManage && (
            <button type="button" onClick={() => setConfirming("rotate-link")}>
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />
              Régénérer
            </button>
          )}
        </div>
      )}

      <div className="evaluations-tab__subtabs" role="tablist" aria-label="Vues de la fiche">
        {(
          [
            ["fiche", "Fiche"],
            ["champs", "Champs"],
            ["satisfaction", `Satisfaction (${sheet.response_count})`],
          ] as [SubTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={subTab === id}
            className={subTab === id ? "is-active" : undefined}
            onClick={() => setSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === "fiche" && (
        <InternalEvaluationForm sheet={sheet} onChange={onChange} onGoToSatisfaction={() => setSubTab("satisfaction")} />
      )}
      {subTab === "champs" && <SheetEditor sheet={sheet} onChange={onChange} />}
      {subTab === "satisfaction" && (
        <SheetResults
          sheet={sheet}
          onChanged={() => void getEvaluationSheet(sheet.id).then(onChange)}
          onGoToInternal={() => setSubTab("fiche")}
        />
      )}

      {confirming && (
        <ConfirmDialog
          title={confirmTexts[confirming].title}
          message={confirmTexts[confirming].message}
          confirmLabel="Confirmer"
          danger={confirming === "rotate-link"}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void confirmAction()}
        />
      )}
      {rejecting && (
        <PromptDialog
          title="Rejeter la fiche"
          label="Motif, visible par la personne qui l'a envoyée"
          placeholder="Ex. Besoin déjà couvert par l'outil X"
          confirmLabel="Rejeter"
          onCancel={() => setRejecting(false)}
          onConfirm={(reason) => {
            setRejecting(false);
            void run(() => rejectEvaluationSheet(sheet.id, reason), "Fiche rejetée.");
          }}
        />
      )}
      {creatingProject && (
        <PromptDialog
          title="Créer le projet"
          label="Nom du projet, dans le groupe de la fiche. Le besoin du métier est repris dans sa description."
          initialValue={sheet.title}
          confirmLabel="Créer"
          onCancel={() => setCreatingProject(false)}
          onConfirm={(name) => {
            setCreatingProject(false);
            void run(() => createProjectFromSheet(sheet.id, name), "Projet créé et rattaché à la fiche.");
          }}
        />
      )}
      {linking && sheet.team && (
        <LinkProjectDialog
          teamId={sheet.team}
          onCancel={() => setLinking(false)}
          onConfirm={(projectId) => {
            setLinking(false);
            void run(() => linkSheetToProject(sheet.id, projectId), "Fiche rattachée au projet.");
          }}
        />
      )}
      {printing && <SheetPrintView sheet={sheet} responses={printing} onDone={() => setPrinting(null)} />}
    </div>
  );
}

function LinkProjectDialog({
  teamId,
  onCancel,
  onConfirm,
}: {
  teamId: string;
  onCancel: () => void;
  onConfirm: (projectId: string) => void;
}) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [value, setValue] = useState("");

  useEffect(() => {
    getProjects()
      .then((list) =>
        setProjects(list.filter((project) => project.team === teamId && project.permissions.can_manage_evaluations)),
      )
      .catch(() => setProjects([]));
  }, [teamId]);

  return (
    <div className="prompt-dialog__overlay" onClick={onCancel}>
      <div className="prompt-dialog" onClick={(event) => event.stopPropagation()}>
        <h2 className="prompt-dialog__title">Rattacher à un projet</h2>
        {projects === null ? (
          <p className="evaluations-tab__muted">Chargement…</p>
        ) : projects.length === 0 ? (
          <p className="evaluations-tab__muted">
            Aucun projet du groupe dont vous êtes chef de projet. Créez plutôt le projet depuis la fiche.
          </p>
        ) : (
          <Combobox
            options={projects.map((project) => ({ value: project.id, label: project.name }))}
            value={value}
            onChange={setValue}
            placeholder="Choisir un projet"
            clearable={false}
          />
        )}
        <div className="prompt-dialog__actions">
          <button type="button" className="prompt-dialog__cancel" onClick={onCancel}>
            Annuler
          </button>
          <button type="button" className="prompt-dialog__confirm" disabled={!value} onClick={() => onConfirm(value)}>
            Rattacher
          </button>
        </div>
      </div>
    </div>
  );
}
