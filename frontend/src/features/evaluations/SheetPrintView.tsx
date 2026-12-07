import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { EvaluationAnswerValue, EvaluationClientResponse, EvaluationQuestion, EvaluationSheetDetail } from "../../types/watodo";
import { PHASES, formatAnswer } from "./answerFormat";
import { visibleQuestionIds } from "./visibility";
import "./SheetPrintView.css";

const DATE_TIME = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });

interface SheetPrintViewProps {
  sheet: EvaluationSheetDetail;
  /** Réponses de satisfaction à imprimer : une page chacune, après la fiche. */
  responses: EvaluationClientResponse[];
  onDone: () => void;
}

function AnswerList({ questions, answers }: { questions: EvaluationQuestion[]; answers: Record<string, EvaluationAnswerValue> }) {
  const visible = visibleQuestionIds(questions, answers);
  const shown = questions.filter((question) => visible.has(question.id));
  if (shown.length === 0) return <p className="evaluation-print__meta">Aucun champ.</p>;
  return (
    <dl>
      {shown.map((question) => (
        <div key={question.id}>
          <dt>{question.label}</dt>
          <dd>{formatAnswer(answers[question.id], question)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Export PDF par l'impression du navigateur : la fiche (besoin,
 * développement, satisfaction projet), puis une page par réponse de
 * satisfaction du métier. Monté le temps d'imprimer. */
export function SheetPrintView({ sheet, responses, onDone }: SheetPrintViewProps) {
  const active = sheet.questions.filter((question) => question.status === "active");
  const satisfactionQuestions = active.filter((question) => question.section === "satisfaction_metier");
  const context = [sheet.team_name, sheet.project_name].filter(Boolean).join(" · ");

  useEffect(() => {
    const previousTitle = document.title;
    // Le nom de fichier proposé par le navigateur vient du titre de la page.
    document.title = `Fiche projet – ${sheet.title}`;
    document.body.classList.add("is-printing-evaluation");
    const finish = () => {
      document.title = previousTitle;
      document.body.classList.remove("is-printing-evaluation");
      onDone();
    };
    window.addEventListener("afterprint", finish, { once: true });
    const frame = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", finish);
      document.title = previousTitle;
      document.body.classList.remove("is-printing-evaluation");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const header = (subtitle: string) => (
    <header>
      {context && <p className="evaluation-print__project">{context}</p>}
      <h2>{sheet.title}</h2>
      <p className="evaluation-print__meta">{subtitle}</p>
    </header>
  );

  const emitter = sheet.submitted_by_name
    ? `Émise par ${sheet.submitted_by_name} le ${DATE_TIME.format(new Date(sheet.created_at))}`
    : `Créée dans Awtodo le ${DATE_TIME.format(new Date(sheet.created_at))}`;

  return createPortal(
    <div className="evaluation-print" aria-hidden="true">
      <article className="evaluation-print__page">
        {header(`${sheet.status_label} · ${emitter}`)}
        {sheet.status === "rejetee" && sheet.rejection_reason && (
          <p className="evaluation-print__meta">Motif du rejet : {sheet.rejection_reason}</p>
        )}
        {PHASES.map((phase) => (
          <section key={phase.id}>
            <h3>{phase.label}</h3>
            {phase.id === "besoin" && (
              <>
                <h4>Exprimé par le métier</h4>
                {sheet.need ? (
                  <AnswerList
                    questions={active.filter((question) => question.section === "besoin_metier")}
                    answers={sheet.need.answers}
                  />
                ) : (
                  <p className="evaluation-print__meta">Pas de besoin envoyé par le métier.</p>
                )}
              </>
            )}
            {phase.id === "satisfaction" && (
              <p className="evaluation-print__meta">
                {sheet.response_count} réponse{sheet.response_count > 1 ? "s" : ""} du métier
                {responses.length > 0 ? ", détaillées dans les pages suivantes." : "."}
              </p>
            )}
            <h4>Équipe projet</h4>
            <AnswerList
              questions={active.filter((question) => question.section === phase.projet)}
              answers={sheet.internal.answers}
            />
          </section>
        ))}
      </article>
      {responses.map((response) => (
        <article key={response.id} className="evaluation-print__page">
          {header(`Satisfaction de ${response.respondent_name} · ${DATE_TIME.format(new Date(response.updated_at))}`)}
          <section>
            <AnswerList questions={satisfactionQuestions} answers={response.answers} />
          </section>
        </article>
      ))}
    </div>,
    document.body,
  );
}
