import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import {
  addSheetQuestion,
  archiveSheetQuestion,
  getEvaluationSheet,
  moveSheetQuestion,
  updateEvaluationSheet,
  updateSheetQuestion,
} from "../../api/client";
import { InlineEditableText } from "../../components/InlineEditableText";
import { InlineEditableTextarea } from "../../components/InlineEditableTextarea";
import { useToast } from "../../context/ToastContext";
import type { EvaluationAnswerValue, EvaluationQuestion, EvaluationSection, EvaluationSheetDetail } from "../../types/watodo";
import { AnswerField } from "./AnswerField";
import { SECTION_LABELS, SECTIONS } from "./answerFormat";
import { QuestionSectionList } from "./QuestionSectionList";
import { visibleQuestionIds } from "./visibility";

const WORKING = new Set(["soumise", "en_developpement", "en_satisfaction"]);

/** Même règle que le serveur (`_ensure_section_open`) : un champ propre à
 * la fiche se modifie tant que personne n'a pu y répondre. */
function sectionOpen(sheet: EvaluationSheetDetail, section: EvaluationSection): boolean {
  if (section === "besoin_metier") return false;
  if (section === "satisfaction_metier") return sheet.status === "soumise" || sheet.status === "en_developpement";
  return WORKING.has(sheet.status);
}

interface SheetEditorProps {
  sheet: EvaluationSheetDetail;
  onChange: (sheet: EvaluationSheetDetail) => void;
}

/** Titre, message d'accueil et champs de la fiche (copie figée des champs du
 * groupe, plus des champs propres à cette fiche). */
export function SheetEditor({ sheet, onChange }: SheetEditorProps) {
  const { showToast } = useToast();
  const [preview, setPreview] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, EvaluationAnswerValue>>({});
  const canManage = sheet.permissions.can_manage;
  const editable = canManage && sheet.status !== "archivee";
  const active = sheet.questions.filter((question) => question.status === "active");
  const satisfactionQuestions = active.filter((question) => question.section === "satisfaction_metier");

  async function refresh() {
    onChange(await getEvaluationSheet(sheet.id));
  }

  async function save(changes: { title?: string; client_intro?: string }) {
    try {
      onChange(await updateEvaluationSheet(sheet.id, changes));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Enregistrement impossible.");
    }
  }

  async function act(action: () => Promise<unknown>) {
    try {
      await action();
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Action impossible.");
    }
  }

  const previewVisible = visibleQuestionIds(satisfactionQuestions, previewAnswers);

  return (
    <div className="sheet-editor">
      <div className="sheet-editor__fields">
        <label className="sheet-editor__field">
          <span>Titre</span>
          <InlineEditableText
            value={sheet.title}
            onSave={(title) => void save({ title })}
            ariaLabel="Titre de la fiche"
            disabled={!editable}
          />
        </label>
        <div className="sheet-editor__field">
          <span>Message d'accueil du formulaire de satisfaction</span>
          <InlineEditableTextarea
            value={sheet.client_intro}
            onSave={(client_intro) => void save({ client_intro })}
            ariaLabel="Message d'accueil du formulaire de satisfaction"
            disabled={!editable}
            rows={3}
            placeholder="Ex. Merci de prendre 2 minutes pour nous dire comment s'est passé le projet."
            emptyLabel="Aucun message d'accueil."
          />
        </div>
      </div>

      {SECTIONS.map((section) => {
        const open = canManage && sectionOpen(sheet, section);
        return (
          <QuestionSectionList
            key={section}
            section={section}
            title={SECTION_LABELS[section]}
            questions={active.filter((question) => question.section === section)}
            all={active}
            editable={(question: EvaluationQuestion) => open && !question.is_generic}
            canAdd={open}
            canReorder={open}
            onCreate={async (input) => {
              await addSheetQuestion(sheet.id, input);
              await refresh();
              showToast("Champ ajouté à la fiche.");
            }}
            onUpdate={async (question, input) => {
              const { section: _section, ...changes } = input;
              void _section;
              await updateSheetQuestion(sheet.id, question.id, changes);
              await refresh();
            }}
            onArchive={(question) => act(() => archiveSheetQuestion(sheet.id, question.id))}
            onMove={(question, direction) => act(() => moveSheetQuestion(sheet.id, question.id, direction))}
            emptyLabel={
              section === "satisfaction_metier"
                ? "Ajoutez au moins un champ avant d'ouvrir la satisfaction."
                : "Aucun champ."
            }
          />
        );
      })}
      {canManage && (
        <p className="sheet-editor__hint">
          Les champs « Générique » viennent du groupe : ils ne se modifient pas ici, pour que les statistiques restent
          comparables d'une fiche à l'autre.
        </p>
      )}

      {satisfactionQuestions.length > 0 && (
        <section className="sheet-editor__preview">
          <button
            type="button"
            className="sheet-editor__preview-toggle"
            onClick={() => setPreview((value) => !value)}
            aria-expanded={preview}
          >
            {preview ? <EyeOff size={14} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={14} strokeWidth={1.75} aria-hidden="true" />}
            {preview ? "Masquer l'aperçu" : "Aperçu du formulaire de satisfaction"}
          </button>
          {preview && (
            <div className="sheet-editor__preview-body">
              <p className="sheet-editor__hint">Aperçu : rien n'est enregistré.</p>
              {satisfactionQuestions
                .filter((question) => previewVisible.has(question.id))
                .map((question) => (
                  <AnswerField
                    key={question.id}
                    question={question}
                    value={previewAnswers[question.id]}
                    onChange={(value) => setPreviewAnswers((current) => ({ ...current, [question.id]: value }))}
                  />
                ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
