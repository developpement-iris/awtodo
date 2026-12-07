import { CheckCircle2, LogOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EvaluationApiError,
  getMyProjectSheets,
  getPublicEvaluation,
  getPublicNeedForm,
  submitPublicEvaluation,
  submitPublicNeed,
} from "../../api/client";
import { Combobox } from "../../components/Combobox";
import type { EvaluationAnswerValue, EvaluationQuestion, MyProjectSheet, PublicEvaluation, PublicNeedForm } from "../../types/watodo";
import { getMetierIdToken, metierLogout, startMetierLogin } from "../auth/microsoftAuth";
import { AnswerField } from "./AnswerField";
import { SHEET_STATUS, isEmptyAnswer } from "./answerFormat";
import { visibleQuestionIds } from "./visibility";
import { StatusBadge } from "../../components/StatusBadge";
import "./PublicEvaluationPage.css";

type Auth =
  | { kind: "checking" }
  | { kind: "signed-out" }
  | { kind: "unavailable" }
  | { kind: "signed-in"; idToken: string; name: string };

const DATE = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

function useAnswerForm(questions: EvaluationQuestion[], initial: Record<string, EvaluationAnswerValue> = {}) {
  const [answers, setAnswers] = useState<Record<string, EvaluationAnswerValue>>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const visible = visibleQuestionIds(questions, answers);

  function validate(): string[] {
    const next: Record<string, string> = {};
    for (const question of questions) {
      if (question.required && visible.has(question.id) && isEmptyAnswer(answers[question.id])) {
        next[question.id] = "Ce champ est obligatoire.";
      }
    }
    setErrors(next);
    return Object.keys(next);
  }

  /** Un champ masqué garde sa saisie à l'écran, mais n'est pas envoyé. */
  function payload() {
    return Object.fromEntries(Object.entries(answers).filter(([id, value]) => visible.has(id) && !isEmptyAnswer(value)));
  }

  const fields = questions
    .filter((question) => visible.has(question.id))
    .map((question) => (
      <AnswerField
        key={question.id}
        question={question}
        value={answers[question.id]}
        error={errors[question.id]}
        onChange={(value) => {
          setAnswers((current) => ({ ...current, [question.id]: value }));
          if (errors[question.id]) {
            setErrors((current) => {
              const next = { ...current };
              delete next[question.id];
              return next;
            });
          }
        }}
      />
    ));

  return { answers, setAnswers, errors, setErrors, validate, payload, fields };
}

function focusField(form: HTMLFormElement | null, id: string | undefined) {
  if (!id) return;
  requestAnimationFrame(() => {
    const target = form?.querySelector<HTMLElement>(`[data-question-id="${id}"]`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.querySelector<HTMLElement>("input, textarea, button")?.focus();
  });
}

function submitErrorMessage(err: unknown): string {
  if (err instanceof EvaluationApiError) {
    if (err.status === 429) return "Trop d'envois depuis votre compte, réessayez dans une heure.";
    return err.message;
  }
  return "L'envoi a échoué. Vérifiez votre connexion et réessayez.";
}

interface PublicSheetPageProps {
  /** Jeton d'un formulaire de satisfaction ; `null` pour `/fiche`. */
  token: string | null;
}

/** Formulaires du métier pour les fiches projets (session du 2026-12-07).
 * Pas de compte Awtodo : la connexion Microsoft du tenant sert seulement à
 * écarter les robots et à savoir qui envoie. */
export function PublicSheetPage({ token }: PublicSheetPageProps) {
  const [auth, setAuth] = useState<Auth>({ kind: "checking" });

  useEffect(() => {
    let cancelled = false;
    getMetierIdToken()
      .then(async (session) => {
        if (cancelled) return;
        if (session) setAuth({ kind: "signed-in", ...session });
        else setAuth({ kind: "signed-out" });
      })
      .catch(() => {
        if (!cancelled) setAuth({ kind: "signed-out" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function signIn() {
    const started = await startMetierLogin();
    if (!started) setAuth({ kind: "unavailable" });
  }

  const expired = useCallback(() => setAuth({ kind: "signed-out" }), []);

  return (
    <div className="public-evaluation">
      <main className="public-evaluation__column">
        {auth.kind === "checking" && <p className="public-evaluation__muted">Chargement…</p>}
        {auth.kind === "unavailable" && (
          <div className="public-evaluation__notice">
            <h1>Connexion indisponible</h1>
            <p>La connexion Microsoft n'est pas configurée. Contactez l'équipe Awtodo.</p>
          </div>
        )}
        {auth.kind === "signed-out" && (
          <div className="public-evaluation__notice">
            <h1>{token ? "Votre avis sur le projet" : "Fiches projets"}</h1>
            <p>
              Connectez-vous avec votre compte Répar'stores pour continuer. Votre nom et votre email sont enregistrés
              avec votre réponse ; aucun compte Awtodo n'est créé.
            </p>
            <button type="button" className="public-evaluation__submit" onClick={() => void signIn()}>
              Se connecter avec Microsoft
            </button>
          </div>
        )}
        {auth.kind === "signed-in" && (
          <>
            <div className="public-sheet__who">
              <span>Connecté : {auth.name || "compte Microsoft"}</span>
              <button
                type="button"
                onClick={() => {
                  void metierLogout().then(() => setAuth({ kind: "signed-out" }));
                }}
              >
                <LogOut size={13} strokeWidth={1.75} aria-hidden="true" />
                Changer de compte
              </button>
            </div>
            {token ? (
              <SatisfactionForm idToken={auth.idToken} token={token} onExpired={expired} />
            ) : (
              <MetierHome idToken={auth.idToken} onExpired={expired} />
            )}
          </>
        )}
      </main>
      <footer className="public-evaluation__footer">Awtodo · Répar'stores</footer>
    </div>
  );
}

function SatisfactionForm({ idToken, token, onExpired }: { idToken: string; token: string; onExpired: () => void }) {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "invalid" }
    | { kind: "closed"; title: string }
    | { kind: "error" }
    | { kind: "form"; evaluation: PublicEvaluation }
    | { kind: "done"; message: string }
  >({ kind: "loading" });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const questions = useMemo(() => (state.kind === "form" ? state.evaluation.questions ?? [] : []), [state]);
  const form = useAnswerForm(questions);
  const { setAnswers } = form;

  useEffect(() => {
    let cancelled = false;
    getPublicEvaluation(idToken, token)
      .then((evaluation) => {
        if (cancelled) return;
        document.title = evaluation.title;
        if (evaluation.closed) setState({ kind: "closed", title: evaluation.title });
        else {
          setAnswers(evaluation.answers ?? {});
          setState({ kind: "form", evaluation });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof EvaluationApiError && err.status === 401) onExpired();
        else if (err instanceof EvaluationApiError && err.status === 404) setState({ kind: "invalid" });
        else setState({ kind: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [idToken, token, onExpired, setAnswers]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (state.kind !== "form") return;
    setSubmitError(null);
    const invalid = form.validate();
    if (invalid.length > 0) return focusField(formRef.current, invalid[0]);
    setSubmitting(true);
    try {
      const result = await submitPublicEvaluation(idToken, token, form.payload());
      setState({ kind: "done", message: result.detail });
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof EvaluationApiError && err.status === 401) onExpired();
      else if (err instanceof EvaluationApiError && err.status === 410) setState({ kind: "closed", title: state.evaluation.title });
      else if (err instanceof EvaluationApiError && err.questionId) {
        form.setErrors({ [err.questionId]: err.message });
        focusField(formRef.current, err.questionId);
      } else setSubmitError(submitErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (state.kind === "loading") return <p className="public-evaluation__muted">Chargement du formulaire…</p>;
  if (state.kind === "invalid")
    return (
      <div className="public-evaluation__notice">
        <h1>Lien invalide</h1>
        <p>Ce lien n'est pas ou plus valide. Demandez un nouveau lien à l'équipe projet.</p>
      </div>
    );
  if (state.kind === "error")
    return (
      <div className="public-evaluation__notice">
        <h1>Formulaire indisponible</h1>
        <p>Le formulaire ne peut pas être chargé pour le moment. Réessayez plus tard.</p>
      </div>
    );
  if (state.kind === "closed")
    return (
      <div className="public-evaluation__notice">
        <h1>{state.title}</h1>
        <p>Ce formulaire est clos. Merci de votre intérêt.</p>
      </div>
    );
  if (state.kind === "done")
    return (
      <div className="public-evaluation__notice public-evaluation__notice--done">
        <CheckCircle2 size={32} strokeWidth={1.75} aria-hidden="true" />
        <h1>Merci</h1>
        <p>{state.message}</p>
        <p className="public-evaluation__muted">Vous pouvez revenir sur ce lien pour modifier votre réponse.</p>
      </div>
    );

  const hasAnswered = Object.keys(state.evaluation.answers ?? {}).length > 0;
  return (
    <>
      <header className="public-evaluation__header">
        {state.evaluation.project_name && <p className="public-evaluation__project">{state.evaluation.project_name}</p>}
        <h1>{state.evaluation.title}</h1>
        {state.evaluation.client_intro && <p className="public-evaluation__intro">{state.evaluation.client_intro}</p>}
        {hasAnswered && (
          <p className="public-evaluation__muted">Vous avez déjà répondu : votre nouvel envoi remplacera le précédent.</p>
        )}
      </header>
      <form ref={formRef} className="public-evaluation__form" onSubmit={handleSubmit} noValidate>
        {form.fields}
        {submitError && (
          <p className="public-evaluation__submit-error" role="alert">
            {submitError}
          </p>
        )}
        <button type="submit" className="public-evaluation__submit" disabled={submitting}>
          {submitting ? "Envoi en cours…" : "Envoyer mes réponses"}
        </button>
      </form>
    </>
  );
}

function MetierHome({ idToken, onExpired }: { idToken: string; onExpired: () => void }) {
  const [tab, setTab] = useState<"new" | "mine">("new");
  return (
    <>
      <header className="public-evaluation__header">
        <p className="public-evaluation__project">Répar'stores</p>
        <h1>Fiches projets</h1>
        <p className="public-evaluation__intro">
          Décrivez votre besoin : la fiche arrive au groupe choisi, qui la prend en charge et vous tient informé ici.
        </p>
      </header>
      <div className="public-sheet__tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "new"} className={tab === "new" ? "is-active" : undefined} onClick={() => setTab("new")}>
          Nouvelle fiche
        </button>
        <button type="button" role="tab" aria-selected={tab === "mine"} className={tab === "mine" ? "is-active" : undefined} onClick={() => setTab("mine")}>
          Mes fiches
        </button>
      </div>
      {tab === "new" ? (
        <NeedForm idToken={idToken} onExpired={onExpired} onSent={() => setTab("mine")} />
      ) : (
        <MySheets idToken={idToken} onExpired={onExpired} />
      )}
    </>
  );
}

function NeedForm({ idToken, onExpired, onSent }: { idToken: string; onExpired: () => void; onSent: () => void }) {
  const [form, setForm] = useState<PublicNeedForm | null>(null);
  const [team, setTeam] = useState("");
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const questions = useMemo(() => form?.questions ?? [], [form]);
  const answers = useAnswerForm(questions);
  const { setAnswers } = answers;

  useEffect(() => {
    let cancelled = false;
    getPublicNeedForm(idToken, team || undefined)
      .then((next) => {
        if (cancelled) return;
        setForm(next);
        setAnswers({});
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof EvaluationApiError && err.status === 401) onExpired();
        else setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [idToken, team, onExpired, setAnswers]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    const missingTitle = !title.trim();
    setTitleError(missingTitle ? "Donnez un titre à votre fiche." : null);
    const invalid = answers.validate();
    if (missingTitle) {
      formRef.current?.querySelector<HTMLElement>("#sheet-title")?.focus();
      return;
    }
    if (invalid.length > 0) return focusField(formRef.current, invalid[0]);
    setSubmitting(true);
    try {
      const result = await submitPublicNeed(idToken, { team, title: title.trim(), answers: answers.payload() });
      setSent(result.detail);
      setTitle("");
      setAnswers({});
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof EvaluationApiError && err.status === 401) onExpired();
      else if (err instanceof EvaluationApiError && err.questionId) {
        answers.setErrors({ [err.questionId]: err.message });
        focusField(formRef.current, err.questionId);
      } else setSubmitError(submitErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) return <p className="public-evaluation__muted">Le formulaire ne peut pas être chargé. Réessayez plus tard.</p>;
  if (!form) return <p className="public-evaluation__muted">Chargement…</p>;
  if (sent)
    return (
      <div className="public-evaluation__notice public-evaluation__notice--done">
        <CheckCircle2 size={32} strokeWidth={1.75} aria-hidden="true" />
        <h1>Fiche envoyée</h1>
        <p>{sent}</p>
        <div className="public-sheet__actions">
          <button type="button" className="public-evaluation__submit" onClick={onSent}>
            Suivre mes fiches
          </button>
          <button type="button" className="public-sheet__secondary" onClick={() => setSent(null)}>
            Envoyer une autre fiche
          </button>
        </div>
      </div>
    );

  return (
    <form ref={formRef} className="public-evaluation__form" onSubmit={handleSubmit} noValidate>
      <div className="public-evaluation__name">
        <label htmlFor="sheet-team">
          Groupe destinataire <span aria-label="obligatoire">*</span>
        </label>
        <Combobox
          id="sheet-team"
          options={form.teams.map((item) => ({ value: item.id, label: item.name }))}
          value={team}
          onChange={setTeam}
          placeholder="Choisir le groupe"
          clearable={false}
        />
      </div>
      {team && (
        <>
          <div className={`public-evaluation__name${titleError ? " has-error" : ""}`}>
            <label htmlFor="sheet-title">
              Titre de la fiche <span aria-label="obligatoire">*</span>
            </label>
            <input
              id="sheet-title"
              type="text"
              value={title}
              maxLength={200}
              aria-invalid={Boolean(titleError)}
              onChange={(event) => setTitle(event.target.value)}
            />
            {titleError && <span role="alert">{titleError}</span>}
          </div>
          {answers.fields}
          {submitError && (
            <p className="public-evaluation__submit-error" role="alert">
              {submitError}
            </p>
          )}
          <button type="submit" className="public-evaluation__submit" disabled={submitting}>
            {submitting ? "Envoi en cours…" : "Envoyer la fiche"}
          </button>
        </>
      )}
    </form>
  );
}

function MySheets({ idToken, onExpired }: { idToken: string; onExpired: () => void }) {
  const [sheets, setSheets] = useState<MyProjectSheet[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMyProjectSheets(idToken)
      .then((list) => {
        if (!cancelled) setSheets(list);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof EvaluationApiError && err.status === 401) onExpired();
        else setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [idToken, onExpired]);

  if (error) return <p className="public-evaluation__muted">Vos fiches ne peuvent pas être chargées. Réessayez plus tard.</p>;
  if (!sheets) return <p className="public-evaluation__muted">Chargement…</p>;
  if (sheets.length === 0) return <p className="public-evaluation__muted">Vous n'avez envoyé aucune fiche.</p>;

  return (
    <ul className="public-sheet__list">
      {sheets.map((sheet) => {
        const status = SHEET_STATUS[sheet.status];
        return (
          <li key={sheet.id}>
            <div className="public-sheet__row">
              <strong>{sheet.title}</strong>
              <StatusBadge label={status.label} tone={status.tone} />
            </div>
            <p className="public-evaluation__muted">
              {[sheet.team_name, sheet.project_name && `projet ${sheet.project_name}`, `envoyée le ${DATE.format(new Date(sheet.created_at))}`]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {sheet.status === "rejetee" && sheet.rejection_reason && (
              <p className="public-sheet__reason">Motif : {sheet.rejection_reason}</p>
            )}
            {sheet.satisfaction_path && (
              <a className="public-sheet__link" href={sheet.satisfaction_path}>
                Donner mon avis sur le projet
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
