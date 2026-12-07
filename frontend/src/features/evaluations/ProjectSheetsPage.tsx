import { ClipboardList, ExternalLink, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createEvaluationSheet, getEvaluationSheet, getEvaluationSheets, getSheetTeams } from "../../api/client";
import { Combobox } from "../../components/Combobox";
import { PromptDialog } from "../../components/PromptDialog";
import { SearchInput } from "../../components/SearchInput";
import { SectionSidebar } from "../../components/SectionSidebar";
import { StatusFilterDropdown } from "../../components/StatusFilterDropdown";
import { useToast } from "../../context/ToastContext";
import type { EvaluationSheetDetail, EvaluationSheetStatus, EvaluationSheetSummary, SheetTeam } from "../../types/watodo";
import { SHEET_STATUS } from "./answerFormat";
import { CatalogEditor } from "./CatalogEditor";
import { SheetsTable } from "./SheetsTable";
import { SheetWorkspace } from "./SheetWorkspace";
import "../administration/AdministrationPage.css";
import "./EvaluationsTab.css";

type Section = "library" | "fields";

const STATUS_OPTIONS = (Object.keys(SHEET_STATUS) as EvaluationSheetStatus[]).map((status) => ({
  value: status,
  label: SHEET_STATUS[status].label,
  defaultChecked: status !== "archivee" && status !== "rejetee",
}));

/** Menu « Fiches projets » (session du 2026-12-07) : la bibliothèque des
 * fiches des groupes suivis, et les champs de chaque groupe. Réservé aux
 * chefs de projet des groupes et aux administrateurs (notions de budget). */
interface ProjectSheetsPageProps {
  onOpenProject: (projectId: string) => void;
}

export function ProjectSheetsPage({ onOpenProject }: ProjectSheetsPageProps) {
  const { showToast } = useToast();
  const [section, setSection] = useState<Section>("library");
  const [teams, setTeams] = useState<SheetTeam[] | null>(null);
  const [sheets, setSheets] = useState<EvaluationSheetSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Set<string>>(
    () => new Set(STATUS_OPTIONS.filter((option) => option.defaultChecked).map((option) => option.value)),
  );
  const [teamFilter, setTeamFilter] = useState("");
  const [search, setSearch] = useState("");
  const [fieldsTeam, setFieldsTeam] = useState("");
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  const [openSheet, setOpenSheet] = useState<EvaluationSheetDetail | null>(null);

  const reload = useCallback(() => {
    getEvaluationSheets()
      .then((list) => {
        setSheets(list);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Impossible de charger les fiches."));
  }, []);

  useEffect(() => {
    reload();
    getSheetTeams()
      .then((list) => {
        setTeams(list);
        const managed = list.find((team) => team.can_manage_catalog) ?? list[0];
        if (managed) setFieldsTeam(managed.id);
      })
      .catch(() => setTeams([]));
  }, [reload]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (sheets ?? []).filter(
      (sheet) =>
        statuses.has(sheet.status) &&
        (!teamFilter || sheet.team === teamFilter) &&
        (!needle ||
          sheet.title.toLowerCase().includes(needle) ||
          sheet.submitted_by_name.toLowerCase().includes(needle) ||
          sheet.project_name.toLowerCase().includes(needle)),
    );
  }, [sheets, statuses, teamFilter, search]);

  async function open(id: string) {
    try {
      setOpenSheet(await getEvaluationSheet(id));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Impossible d'ouvrir la fiche.");
    }
  }

  async function handleCreate(teamId: string, title: string) {
    setCreatingFor(null);
    try {
      const sheet = await createEvaluationSheet({ team: teamId }, title);
      showToast("Fiche créée avec les champs du groupe.");
      reload();
      setOpenSheet(sheet);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Création impossible.");
    }
  }

  if (teams !== null && teams.length === 0) {
    return (
      <p className="administration-page__message">
        Les fiches projets sont réservées aux chefs de projet d'un groupe et aux administrateurs.
      </p>
    );
  }

  const teamOptions = (teams ?? []).map((team) => ({ value: team.id, label: team.name }));
  const formUrl = `${window.location.origin}/fiche`;

  return (
    <div className="administration-page">
      <div className="administration-page__body">
        <SectionSidebar
          items={[
            { id: "library", label: "Bibliothèque" },
            { id: "fields", label: "Champs" },
          ]}
          activeId={section}
          onSelect={(id) => {
            setSection(id);
            setOpenSheet(null);
          }}
          ariaLabel="Fiches projets"
        />
        <div className="administration-page__panel">
          {section === "library" && openSheet && (
            <SheetWorkspace
              sheet={openSheet}
              onChange={(sheet) => {
                setOpenSheet(sheet);
                reload();
              }}
              onBack={() => setOpenSheet(null)}
              backLabel="Bibliothèque"
              onOpenProject={onOpenProject}
            />
          )}

          {section === "library" && !openSheet && (
            <div className="evaluations-tab">
              <div className="evaluations-tab__head">
                <div>
                  <h3>Bibliothèque</h3>
                  <p>
                    Le métier envoie ses fiches depuis{" "}
                    <a href="/fiche" target="_blank" rel="noreferrer">
                      {formUrl} <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
                    </a>
                    , avec son compte Répar'stores. Chaque fiche arrive dans le groupe choisi.
                  </p>
                </div>
                {teamOptions.length === 1 ? (
                  <button type="button" className="evaluations-tab__new" onClick={() => setCreatingFor(teamOptions[0].value)}>
                    <Plus size={15} strokeWidth={2} aria-hidden="true" />
                    Nouvelle fiche
                  </button>
                ) : (
                  teamOptions.length > 1 && (
                    <div className="sheets-page__group-picker">
                      <Combobox
                        options={teamOptions}
                        value=""
                        onChange={(value) => value && setCreatingFor(value)}
                        placeholder="+ Nouvelle fiche pour…"
                        panelWidth="auto"
                      />
                    </div>
                  )
                )}
              </div>

              <div className="sheets-page__toolbar">
                <SearchInput value={search} onChange={setSearch} placeholder="Titre, émetteur ou projet" aria-label="Rechercher une fiche" />
                <StatusFilterDropdown options={STATUS_OPTIONS} selected={statuses} onChange={setStatuses} />
                {teamOptions.length > 1 && (
                  <div className="sheets-page__group-picker">
                    <Combobox options={teamOptions} value={teamFilter} onChange={setTeamFilter} placeholder="Tous les groupes" />
                  </div>
                )}
              </div>

              {error && <p className="evaluations-tab__muted">{error}</p>}
              {!error && sheets === null && <p className="evaluations-tab__muted">Chargement…</p>}
              {!error && sheets !== null && shown.length === 0 && (
                <div className="evaluations-tab__empty">
                  <ClipboardList size={26} strokeWidth={1.5} aria-hidden="true" />
                  <p>{sheets.length === 0 ? "Aucune fiche pour l'instant." : "Aucune fiche ne correspond aux filtres."}</p>
                </div>
              )}
              {shown.length > 0 && <SheetsTable sheets={shown} onOpen={(sheet) => void open(sheet.id)} onOpenProject={onOpenProject} />}
            </div>
          )}

          {section === "fields" && (
            <div className="evaluations-tab">
              <div className="evaluations-tab__head">
                <div>
                  <h3>Champs</h3>
                  <p>
                    Champs proposés dans chaque nouvelle fiche du groupe, par phase. Le métier ne voit que les siens.
                  </p>
                </div>
                {teamOptions.length > 1 && (
                  <div className="sheets-page__group-picker">
                    <Combobox options={teamOptions} value={fieldsTeam} onChange={setFieldsTeam} clearable={false} />
                  </div>
                )}
              </div>
              {fieldsTeam && <CatalogEditor key={fieldsTeam} scope={{ team: fieldsTeam }} />}
            </div>
          )}
        </div>
      </div>

      {creatingFor && (
        <PromptDialog
          title="Nouvelle fiche projet"
          label={`Titre de la fiche, groupe ${teams?.find((team) => team.id === creatingFor)?.name ?? ""}`}
          placeholder="Ex. Refonte du suivi des interventions"
          confirmLabel="Créer la fiche"
          onCancel={() => setCreatingFor(null)}
          onConfirm={(title) => void handleCreate(creatingFor, title)}
        />
      )}
    </div>
  );
}
