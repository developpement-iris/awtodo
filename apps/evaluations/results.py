"""Résultats d'une fiche projet : synthèse par champ, export CSV et
agrégats pour les statistiques. Lecture seule, aucun contrôle de droits ici :
les appelants (vues, dashboard) vérifient l'accès avant."""

from collections import Counter
from types import SimpleNamespace

from .models import PROJET_SECTIONS, SECTION_CHOICES, Answer, ClientResponse, InternalEvaluation, SheetQuestion

SECTION_LABELS = dict(SECTION_CHOICES)


def summarize(question, values):
    """Synthèse des réponses à une question, selon son type (voir le plan :
    note, nps, yes_no, choices, text). Les valeurs `None` sont ignorées."""
    values = [v for v in values if v is not None]
    count = len(values)
    kind = question.answer_type
    if kind == "note_5":
        return {
            "kind": "note",
            "count": count,
            "average": round(sum(values) / count, 2) if count else None,
            "distribution": {str(n): values.count(n) for n in range(1, 6)},
        }
    if kind == "nps_10":
        promoters = sum(1 for v in values if v >= 9)
        detractors = sum(1 for v in values if v <= 6)
        return {
            "kind": "nps",
            "count": count,
            "score": round(100 * (promoters - detractors) / count) if count else None,
            "promoters": promoters,
            "passives": count - promoters - detractors,
            "detractors": detractors,
            "distribution": {str(n): values.count(n) for n in range(0, 11)},
        }
    if kind == "oui_non":
        yes = values.count("oui")
        return {"kind": "yes_no", "count": count, "yes": yes, "no": count - yes, "yes_rate": yes / count if count else None}
    if kind in ("choix_unique", "choix_multiple"):
        counter = Counter()
        for value in values:
            counter.update(value if isinstance(value, list) else [value])
        return {"kind": "choices", "count": count, "counts": {o: counter.get(o, 0) for o in question.options}}
    return {"kind": "text", "count": count, "values": values}


def format_value(question, value):
    if value is None:
        return ""
    if isinstance(value, list):
        return " | ".join(str(item) for item in value)
    return str(value)


def _active_questions(sheet, sections):
    return list(
        SheetQuestion.all_objects.filter(sheet=sheet, section__in=list(sections), status="active")
        .order_by("section", "position", "created_at")
    )


def _kept_responses(sheet, phase):
    return list(
        ClientResponse.all_objects.filter(sheet=sheet, status="retenue", phase=phase)
        .prefetch_related("answers")
        .order_by("created_at")
    )


def _internal_values(sheet):
    internal = InternalEvaluation.objects.filter(sheet=sheet).first()
    return {a.question_id: a.value for a in internal.answers.all()} if internal else {}


def sheet_results(sheet):
    """`client` : synthèse des réponses de satisfaction métier ; `besoin` :
    réponses du besoin métier (une seule en général) ; `interne` : champs
    projet, toutes phases."""
    responses = _kept_responses(sheet, "satisfaction")
    by_question = {}
    for response in responses:
        for answer in response.answers.all():
            by_question.setdefault(answer.question_id, []).append(answer.value)
    need = _kept_responses(sheet, "besoin")
    need_values = {a.question_id: a.value for a in need[0].answers.all()} if need else {}
    internal_values = _internal_values(sheet)
    return {
        "response_count": len(responses),
        "client": [
            {"question_id": str(q.id), "summary": summarize(q, by_question.get(q.id, []))}
            for q in _active_questions(sheet, ["satisfaction_metier"])
        ],
        "besoin": [
            {"question_id": str(q.id), "value": need_values.get(q.id)}
            for q in _active_questions(sheet, ["besoin_metier"])
        ],
        "interne": [
            {"question_id": str(q.id), "value": internal_values.get(q.id)}
            for q in _active_questions(sheet, PROJET_SECTIONS)
        ],
    }


def export_csv_rows(sheet):
    """Une ligne par réponse de satisfaction retenue, précédée du besoin
    métier et suivie des champs projet (identiques sur chaque ligne). Sans
    réponse de satisfaction, une ligne porte quand même le reste."""
    need_questions = _active_questions(sheet, ["besoin_metier"])
    client_questions = _active_questions(sheet, ["satisfaction_metier"])
    internal_questions = _active_questions(sheet, PROJET_SECTIONS)
    need = _kept_responses(sheet, "besoin")
    need_values = {a.question_id: a.value for a in need[0].answers.all()} if need else {}
    need_cells = [format_value(q, need_values.get(q.id)) for q in need_questions]
    internal_values = _internal_values(sheet)
    internal_cells = [format_value(q, internal_values.get(q.id)) for q in internal_questions]
    header = (
        ["Fiche", "Statut", "Émetteur"]
        + [f"Besoin — {q.label}" for q in need_questions]
        + [f"{SECTION_LABELS[q.section]} — {q.label}" for q in internal_questions]
        + ["Date de satisfaction", "Répondant"]
        + [f"Satisfaction — {q.label}" for q in client_questions]
    )
    head = [sheet.title, sheet.get_status_display(), sheet.submitted_by_name] + need_cells + internal_cells
    rows = []
    for response in _kept_responses(sheet, "satisfaction"):
        values = {a.question_id: a.value for a in response.answers.all()}
        rows.append(
            head
            + [response.updated_at.strftime("%Y-%m-%d %H:%M"), response.respondent_name]
            + [format_value(q, values.get(q.id)) for q in client_questions]
        )
    if not rows:
        rows.append(head + ["", ""] + [""] * len(client_questions))
    return header, rows


# --- Statistiques (tâche 7) ------------------------------------------------


def _format_result(answer_type, values):
    summary = summarize(SimpleNamespace(answer_type=answer_type, options=[]), values)
    if summary["count"] == 0:
        return "—"
    if answer_type == "note_5":
        return f"{summary['average']:.1f} / 5".replace(".", ",")
    if answer_type == "nps_10":
        return f"NPS {summary['score']:+d}"
    return f"{round(summary['yes_rate'] * 100)} % oui"


def evaluation_insights(project_ids):
    """Agrégats par question générique du catalogue. Un catalogue appartient à
    un seul groupe (ou projet sans groupe) : une ligne ne mélange jamais deux
    groupes. Seules les notes, NPS et oui/non s'agrègent."""
    answers = (
        Answer.objects.filter(
            question__sheet__project_id__in=list(project_ids),
            question__catalog_question__isnull=False,
            question__answer_type__in=("note_5", "nps_10", "oui_non"),
            question__section__in=("satisfaction_metier", "satisfaction_projet"),
        )
        .exclude(value=None)
        .exclude(client_response__status="ecartee")
        .exclude(client_response__phase="besoin")
        .select_related("question__catalog_question__team", "question__catalog_question__project")
    )
    grouped = {}
    for answer in answers:
        if answer.value is None:  # JSON null sous Postgres
            continue
        source = answer.question.catalog_question
        grouped.setdefault(source, []).append(answer.value)
    rows = [
        {
            "groupe": source.team.name if source.team_id else source.project.name,
            "partie": SECTION_LABELS[source.section],
            "question": source.label,
            "resultat": _format_result(source.answer_type, values),
            "reponses": len(values),
        }
        for source, values in grouped.items()
    ]
    rows.sort(key=lambda r: (r["groupe"], r["partie"], r["question"]))
    response_count = ClientResponse.all_objects.filter(
        sheet__project_id__in=list(project_ids), status="retenue", phase="satisfaction"
    ).count()
    return {"generic_rows": rows, "response_count": response_count}
