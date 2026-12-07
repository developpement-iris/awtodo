import { useEffect, useState } from "react";
import { EvaluationApiError, saveInternalEvaluation } from "../../api/client";
import { useToast } from "../../context/ToastContext";
import type { EvaluationAnswerValue, EvaluationQuestion, EvaluationSheetDetail } from "../../types/watodo";
import { AnswerField } from "./AnswerField";
import { PHASES, formatAnswer } from "./answerFormat";
import { visibleQuestionIds } from "./visibility";

const DATE_TIME = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });
const CLOSED = new Set(["rejetee", "archivee"]);

function ReadOnlyAnswers({
  questions,
  answers,
}: {
  questions: EvaluationQuestion[];
  answers: Record<string, EvaluationAnswerValue>;
}) {
  const visible = visibleQuestionIds(questions, answers);
  return (
    <dl className="sheet-phases__read">
      {questions
        .filter((question) => visible.has(question.id))
        .map((question) => (
          <div key={question.id}>
            <dt>{question.label}</dt>
            <dd>{formatAnswer(answers[question.id], question)}</dd>
          </div>
        ))}
    </dl>
  );
}

interface InternalEvaluationFormProps {
  sheet: EvaluationSheetDetail;
  onChange: (sheet: EvaluationSheetDetail) => void;
  onGoToSatisfaction: () => void;
}

/** La fiche, phase par phase : ce que le métier a rempli (lecture seule),
 * puis les champs de l'équipe projet (une seule saisie partagée, sans champ
 * obligatoire, enregistrable au fil de l'eau). */
export function InternalEvaluationForm({ sheet, onChange, onGoToSatisfaction }: InternalEvaluationFormProps) {
  const { showToast } = useToast();
  const [answers, setAnswers] = useState<Record<string, EvaluationAnswerValue>>(sheet.internal.answers);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ id: string | null; message: string } | null>(null);

  useEffect(() => {
    setAnswers(sheet.internal.answers);
  }, [sheet.id, sheet.internal.answers]);

  const active = sheet.questions.filter((question) => question.status === "active");
  const canEdit = sheet.permissions.can_manage && !CLOSED.has(sheet.status);
  const dirty = JSON.stringify(answers) !== JSON.stringify(sheet.internal.answers);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      onChange(await saveInternalEvaluation(sheet.id, answers));
      showToast("Fiche enregistrée.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Enregistrement impossible.";
      setError({ id: err instanceof EvaluationApiError ? err.questionId : null, message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="sheet-phases">
      {sheet.status === "rejetee" && (
        <p className="sheet-phases__rejected">
          <strong>Fiche rejetée.</strong> {sheet.rejection_reason}
        </p>
      )}
      {sheet.internal.updated_at && (
        <p className="evaluations-tab__muted">
          Champs projet mis à jour par {sheet.internal.updated_by ?? "l'équipe projet"} le{" "}
          {DATE_TIME.format(new Date(sheet.internal.updated_at))}.
        </p>
      )}

      {PHASES.map((phase) => {
        const metierQuestions = phase.metier ? active.filter((q) => q.section === phase.metier) : [];
        const projetQuestions = active.filter((q) => q.section === phase.projet);
        const projetVisible = visibleQuestionIds(projetQuestions, answers);
        return (
          <section key={phase.id} className="sheet-phases__phase">
            <h4>{phase.label}</h4>

            {phase.id === "besoin" && metierQuestions.length > 0 && (
              <div className="sheet-phases__block">
                <h5>Exprimé par le métier</h5>
                {sheet.need ? (
                  <>
                    <p className="evaluations-tab__muted">
                      {sheet.need.respondent_name}
                      {sheet.need.respondent_email && ` · ${sheet.need.respondent_email}`} ·{" "}
                      {DATE_TIME.format(new Date(sheet.need.created_at))}
                    </p>
                    <ReadOnlyAnswers questions={metierQuestions} answers={sheet.need.answers} />
                  </>
                ) : (
                  <p className="evaluations-tab__muted">Fiche créée dans Awtodo : pas de besoin envoyé par le métier.</p>
                )}
              </div>
            )}

            {phase.id === "satisfaction" && metierQuestions.length > 0 && (
              <div className="sheet-phases__block">
                <h5>Réponses du métier</h5>
                <p className="evaluations-tab__muted">
                  {sheet.response_count === 0
                    ? "Aucune réponse pour l'instant."
                    : `${sheet.response_count} réponse${sheet.response_count > 1 ? "s" : ""}.`}{" "}
                  <button type="button" className="sheet-results__link" onClick={onGoToSatisfaction}>
                    Voir les résultats
                  </button>
                </p>
              </div>
            )}

            <div className="sheet-phases__block">
              <h5>Équipe projet</h5>
              {projetQuestions.length === 0 ? (
                <p className="evaluations-tab__muted">Aucun champ.</p>
              ) : canEdit ? (
                projetQuestions
                  .filter((question) => projetVisible.has(question.id))
                  .map((question) => (
                    <AnswerField
                      key={question.id}
                      question={{ ...question, required: false }}
                      value={answers[question.id]}
                      onChange={(value) => setAnswers((current) => ({ ...current, [question.id]: value }))}
                      error={error?.id === question.id ? error.message : undefined}
                    />
                  ))
              ) : (
                <ReadOnlyAnswers questions={projetQuestions} answers={sheet.internal.answers} />
              )}
            </div>
          </section>
        );
      })}

      {error && !error.id && <p className="internal-form__error">{error.message}</p>}

      {canEdit && (
        <div className="internal-form__actions sheet-phases__save">
          <span className="evaluations-tab__muted">Aucun champ n'est obligatoire : enregistrez au fil de l'eau.</span>
          <button type="button" className="sheet-editor__primary" onClick={() => void handleSave()} disabled={saving || !dirty}>
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      )}
    </div>
  );
}
