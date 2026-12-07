import { StatusBadge } from "../../components/StatusBadge";
import type { EvaluationSheetSummary } from "../../types/watodo";
import { SHEET_STATUS } from "./answerFormat";

const DATE = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });

interface SheetsTableProps {
  sheets: EvaluationSheetSummary[];
  onOpen: (sheet: EvaluationSheetSummary) => void;
  /** Ouvre le projet rattaché (bibliothèque). */
  onOpenProject?: (projectId: string) => void;
  /** Masque les colonnes Groupe/Projet dans le hub d'un projet. */
  compact?: boolean;
}

export function SheetsTable({ sheets, onOpen, onOpenProject, compact = false }: SheetsTableProps) {
  return (
    <div className="evaluations-tab__scroll">
      <table className="evaluations-tab__table">
        <thead>
          <tr>
            <th scope="col">Fiche</th>
            <th scope="col">État</th>
            {!compact && <th scope="col">Groupe</th>}
            {!compact && <th scope="col">Projet</th>}
            <th scope="col">Émise par</th>
            <th scope="col">Mise à jour</th>
            <th scope="col">Satisfaction</th>
          </tr>
        </thead>
        <tbody>
          {sheets.map((sheet) => {
            const status = SHEET_STATUS[sheet.status];
            return (
              <tr key={sheet.id}>
                <th scope="row">
                  <button type="button" onClick={() => onOpen(sheet)}>
                    {sheet.title}
                  </button>
                </th>
                <td>
                  <StatusBadge label={status.label} tone={status.tone} />
                </td>
                {!compact && <td>{sheet.team_name || "—"}</td>}
                {!compact && (
                  <td>
                    {sheet.project && onOpenProject ? (
                      <button type="button" className="sheets-table__project" onClick={() => onOpenProject(sheet.project as string)}>
                        {sheet.project_name}
                      </button>
                    ) : (
                      sheet.project_name || "—"
                    )}
                  </td>
                )}
                <td>{sheet.submitted_by_name || "Awtodo"}</td>
                <td>{DATE.format(new Date(sheet.updated_at))}</td>
                <td className="evaluations-tab__count">{sheet.response_count}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
