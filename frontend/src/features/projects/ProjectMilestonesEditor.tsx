import { Diamond, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { saveProjectMilestones } from "../../api/client";
import { DatePickerField } from "../../components/DatePickerField";
import { useToast } from "../../context/ToastContext";
import type { Project } from "../../types/watodo";
import { formatProjectDate } from "./projectDisplay";
import "./ProjectPhasesEditor.css";

interface Row {
  key: string;
  id?: string;
  name: string;
  date: string;
}

let nextKey = 0;

function rowsFrom(project: Project): Row[] {
  return project.milestones.map((milestone) => ({
    key: milestone.id,
    id: milestone.id,
    name: milestone.name,
    date: milestone.date,
  }));
}

function serialize(rows: Row[]): string {
  return JSON.stringify(rows.map(({ id, name, date }) => ({ id, name, date })));
}

interface ProjectMilestonesEditorProps {
  project: Project;
  onUpdated: (project: Project) => void;
  readOnly?: boolean;
}

/**
 * Jalons du projet (session du 2026-12-01) : des dates clés nommées, saisies
 * par le chef de projet et marquées sur la feuille de route. Mêmes styles que
 * l'éditeur de phases.
 */
export function ProjectMilestonesEditor({ project, onUpdated, readOnly = false }: ProjectMilestonesEditorProps) {
  const { showToast } = useToast();
  const [rows, setRows] = useState<Row[]>(() => rowsFrom(project));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRows(rowsFrom(project));
    // Réinitialisé au changement de projet seulement, pour ne pas écraser une saisie en cours.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const dirty = serialize(rowsFrom(project)) !== serialize(rows);

  function update(key: string, changes: Partial<Row>) {
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...changes } : row)));
  }

  function addRow() {
    nextKey += 1;
    setRows((list) => [...list, { key: `new-${nextKey}`, name: "", date: "" }]);
  }

  async function handleSave() {
    if (rows.some((row) => !row.name.trim())) {
      setError("Chaque jalon doit avoir un nom.");
      return;
    }
    if (rows.some((row) => !row.date)) {
      setError("Chaque jalon doit avoir une date.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await saveProjectMilestones(
        project.id,
        rows.map((row) => ({ ...(row.id ? { id: row.id } : {}), name: row.name.trim(), date: row.date })),
      );
      onUpdated(updated);
      setRows(rowsFrom(updated));
      showToast("Jalons enregistrés.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "L'enregistrement a échoué.");
    } finally {
      setSaving(false);
    }
  }

  if (readOnly) {
    return (
      <section className="project-phases">
        <div className="project-phases__head">
          <h3>Jalons</h3>
        </div>
        {project.milestones.length === 0 ? (
          <p className="project-phases__empty">Aucun jalon.</p>
        ) : (
          <ul className="project-phases__list">
            {project.milestones.map((milestone) => (
              <li key={milestone.id} className="project-phases__readonly">
                <Diamond size={12} strokeWidth={2} aria-hidden="true" />
                <strong>{milestone.name}</strong>
                <span>{formatProjectDate(milestone.date, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section className="project-phases">
      <div className="project-phases__head">
        <h3>Jalons</h3>
      </div>
      <p className="project-phases__hint">
        Des dates clés (comité, démo, mise en production…), marquées d'un losange sur la feuille de route.
      </p>

      {rows.length === 0 ? (
        <p className="project-phases__empty">Aucun jalon pour l'instant.</p>
      ) : (
        <ol className="project-phases__list">
          {rows.map((row, index) => (
            <li key={row.key} className="project-phases__row">
              <span className="project-phases__index">
                <Diamond size={11} strokeWidth={2} aria-hidden="true" />
              </span>
              <input
                type="text"
                value={row.name}
                maxLength={80}
                placeholder="Nom du jalon (ex. Comité de pilotage)"
                aria-label={`Nom du jalon ${index + 1}`}
                onChange={(event) => update(row.key, { name: event.target.value })}
              />
              <div className="project-phases__date">
                <DatePickerField value={row.date} onChange={(value) => update(row.key, { date: value })} placeholder="Date" />
              </div>
              <span className="project-phases__period" />
              <button
                type="button"
                className="project-phases__remove"
                onClick={() => setRows((list) => list.filter((item) => item.key !== row.key))}
                aria-label={`Retirer le jalon ${row.name || index + 1}`}
                title="Retirer"
              >
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}

      <button type="button" className="project-phases__add" onClick={addRow}>
        <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
        Ajouter un jalon
      </button>

      {error && <p className="project-phases__error">{error}</p>}

      <div className="project-phases__actions">
        <button
          type="button"
          className="project-phases__cancel"
          onClick={() => setRows(rowsFrom(project))}
          disabled={!dirty || saving}
        >
          Annuler
        </button>
        <button type="button" className="project-phases__save" onClick={() => void handleSave()} disabled={!dirty || saving}>
          {saving ? "Enregistrement…" : "Enregistrer les jalons"}
        </button>
      </div>
    </section>
  );
}
