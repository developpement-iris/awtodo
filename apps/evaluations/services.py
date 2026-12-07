"""Fiches projets : droits, création (copie figée du catalogue), champs
propres à une fiche, circuit Besoin -> Développement -> Satisfaction,
rattachement à un projet et formulaires du métier (connexion Microsoft, sans
compte Awtodo)."""

import secrets
from dataclasses import dataclass

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from apps.accounts.models import Team
from apps.accounts.services import can_manage_team, is_organisation_admin
from apps.common.audit import record_event
from apps.projects.models import ProjectMembership
from apps.projects.services import ProjectPermissionError, ProjectValidationError, create_project, is_project_manager

from .answers import clean_answers
from .catalog import catalog_scope, get_catalog, seed_default_catalog, swap_position
from .definitions import (
    EvaluationPermissionError,
    EvaluationValidationError,
    clean_definition,
    definition_of,
    ensure_no_dependents,
)
from .models import PROJET_SECTIONS, Answer, ClientResponse, EvaluationSheet, InternalEvaluation, SheetQuestion

# Un champ propre à une fiche peut changer de type : il n'a encore aucune
# réponse tant que sa section est modifiable (voir `_ensure_section_open`).
_EDITABLE = {"label", "help_text", "answer_type", "options", "required", "condition_on", "condition_values"}

# Statuts où l'équipe projet travaille encore sur la fiche.
_WORKING_STATUSES = ("soumise", "en_developpement", "en_satisfaction", "cloturee")
_NEXT_STATUS = {"soumise": "en_developpement", "en_developpement": "en_satisfaction", "en_satisfaction": "cloturee"}


# --- Droits --------------------------------------------------------------
#
# Décision du 2026-12-07 : la fiche porte des notions de budget, elle n'est
# visible que des chefs de projet du groupe (chef d'au moins un projet du
# groupe), des administrateurs du groupe et des administrateurs de
# l'organisation. Pour une fiche rattachée à un projet, les chefs de ce
# projet s'y ajoutent (cas d'un projet sans groupe). Voir et traiter une
# fiche demandent les mêmes droits.


def _authenticated(user):
    return user is not None and getattr(user, "is_authenticated", False)


def is_team_project_manager(user, team):
    if not _authenticated(user):
        return False
    return ProjectMembership.objects.filter(
        project__team=team, user=user, status="active", role="chef_de_projet"
    ).exists()


def can_handle_team_sheets(user, team):
    if not _authenticated(user):
        return False
    return (
        is_organisation_admin(user, team.organisation)
        or can_manage_team(user, team)
        or is_team_project_manager(user, team)
    )


def sheet_team(sheet):
    if sheet.project_id and sheet.project.team_id:
        return sheet.project.team
    return sheet.team


def can_manage_project_sheets(user, project):
    """Fiches d'un projet (onglet Fiches du hub projet)."""
    if not _authenticated(user):
        return False
    if is_project_manager(user, project) or is_organisation_admin(user, project.organisation):
        return True
    return bool(project.team_id and can_handle_team_sheets(user, project.team))


def can_manage_sheets(user, sheet):
    if sheet.project_id and can_manage_project_sheets(user, sheet.project):
        return True
    team = sheet_team(sheet)
    return bool(team is not None and can_handle_team_sheets(user, team))


def _ensure_manage(actor, sheet):
    if not can_manage_sheets(actor, sheet):
        raise EvaluationPermissionError("Réservé aux chefs de projet et aux administrateurs du groupe.")


def handled_teams(user):
    """Groupes dont `user` peut voir les fiches (Bibliothèque)."""
    if not _authenticated(user):
        return []
    teams = Team.all_objects.filter(status="actif")
    if not getattr(user, "is_platform_admin", False):
        teams = teams.filter(organisation_id=user.organisation_id)
    return [team for team in teams.order_by("name") if can_handle_team_sheets(user, team)]


# --- Lecture -------------------------------------------------------------


def sheet_questions(sheet, section=None, sections=None):
    qs = SheetQuestion.all_objects.filter(sheet=sheet, status="active")
    if section is not None:
        qs = qs.filter(section=section)
    if sections is not None:
        qs = qs.filter(section__in=list(sections))
    return qs.order_by("section", "position", "created_at")


def public_path(sheet):
    if sheet.status == "en_satisfaction" and sheet.public_token:
        return f"/fiche/{sheet.public_token}"
    return None


def _with_counts(qs):
    return qs.select_related("project", "team", "project__team").annotate(
        response_count=Count(
            "client_responses",
            filter=Q(client_responses__status="retenue", client_responses__phase="satisfaction"),
        )
    )


def visible_sheets(user):
    if not _authenticated(user):
        return EvaluationSheet.all_objects.none()
    qs = EvaluationSheet.all_objects.all()
    if getattr(user, "is_platform_admin", False):
        return qs
    if is_organisation_admin(user):
        org = user.organisation_id
        return qs.filter(Q(team__organisation_id=org) | Q(project__organisation_id=org))
    teams = handled_teams(user)
    managed = ProjectMembership.objects.filter(user=user, status="active", role="chef_de_projet").values(
        "project_id"
    )
    return qs.filter(Q(team__in=teams) | Q(project__team__in=teams) | Q(project_id__in=managed))


def list_sheets(*, actor, project=None, team=None, statuses=None, search=None):
    """Bibliothèque. `project` : fiches d'un projet (droits du projet).
    Sinon toutes les fiches visibles, filtrées par groupe, statuts, texte."""
    if project is not None:
        if not can_manage_project_sheets(actor, project):
            raise EvaluationPermissionError("Réservé aux chefs de projet et aux administrateurs.")
        qs = EvaluationSheet.all_objects.filter(project=project)
    else:
        qs = visible_sheets(actor)
        if team is not None:
            qs = qs.filter(Q(team=team) | Q(project__team=team))
    if statuses:
        qs = qs.filter(status__in=list(statuses))
    if search:
        qs = qs.filter(Q(title__icontains=search) | Q(submitted_by_name__icontains=search))
    return _with_counts(qs).order_by("-created_at")


def get_sheet(*, actor, sheet):
    _ensure_manage(actor, sheet)
    return sheet


# --- Création / édition --------------------------------------------------


def _clean_title(title):
    title = (title or "").strip()
    if not title:
        raise EvaluationValidationError("Le titre de la fiche ne peut pas être vide.")
    return title[:200]


def _copy_catalog(sheet, scope):
    """Copie figée des champs actifs du catalogue, conditions comprises :
    modifier le catalogue ensuite ne change rien à cette fiche. Renvoie
    {id du champ du catalogue: copie}."""
    # Filet de sécurité : une portée sans champ dans une section (groupe créé
    # hors signal, projet converti…) reçoit d'abord les champs par défaut.
    seed_default_catalog(scope)
    sources = list(get_catalog(scope))
    copies = {}
    for position, source in enumerate(sources):
        copies[source.pk] = SheetQuestion.all_objects.create(
            sheet=sheet, catalog_question=source, section=source.section, label=source.label,
            help_text=source.help_text, answer_type=source.answer_type, options=list(source.options),
            required=source.required, position=position, condition_values=list(source.condition_values),
        )
    for source in sources:
        if source.condition_on_id:
            copy = copies[source.pk]
            copy.condition_on = copies.get(source.condition_on_id)
            if copy.condition_on is None:  # cible archivée entre-temps
                copy.condition_values = []
            copy.save(update_fields=["condition_on", "condition_values"])
    return copies


@transaction.atomic
def create_sheet(*, actor, title, project=None, team=None, client_intro=""):
    """Création depuis Awtodo, par l'équipe projet, sur un projet ou pour un
    groupe. La phase Besoin métier reste alors vide."""
    if (project is None) == (team is None):
        raise EvaluationValidationError("Indiquez soit un projet, soit un groupe.")
    if project is not None:
        if not can_manage_project_sheets(actor, project):
            raise EvaluationPermissionError("Réservé aux chefs de projet et aux administrateurs.")
        scope = catalog_scope(project)
        team = project.team
    else:
        if not can_handle_team_sheets(actor, team):
            raise EvaluationPermissionError("Réservé aux chefs de projet et aux administrateurs du groupe.")
        scope = team
    sheet = EvaluationSheet.all_objects.create(
        project=project, team=team, title=_clean_title(title), client_intro=(client_intro or "").strip(),
        created_by=actor,
    )
    _copy_catalog(sheet, scope)
    record_event(
        sheet, actor=actor, verb="created", description=f"Fiche projet créée : {sheet.title}",
        project=project, team=team,
    )
    return sheet


def update_sheet(*, actor, sheet, title=None, client_intro=None):
    _ensure_manage(actor, sheet)
    if sheet.status == "archivee":
        raise EvaluationValidationError("Cette fiche est archivée.")
    if title is not None:
        sheet.title = _clean_title(title)
    if client_intro is not None:
        sheet.client_intro = client_intro.strip()
    sheet.save()
    return sheet


def _ensure_section_open(sheet, section):
    """Champs propres à une fiche : modifiables tant que personne n'a pu y
    répondre. Besoin métier : rempli à l'envoi, figé. Satisfaction métier :
    jusqu'à l'ouverture du formulaire. Champs projet : tant que la fiche est
    en cours."""
    if section == "besoin_metier":
        raise EvaluationValidationError("Les champs du besoin métier sont figés une fois la fiche envoyée.")
    if section == "satisfaction_metier":
        if sheet.status not in ("soumise", "en_developpement"):
            raise EvaluationValidationError(
                "Les champs de satisfaction ne se modifient plus une fois le formulaire ouvert."
            )
        return
    if sheet.status not in ("soumise", "en_developpement", "en_satisfaction"):
        raise EvaluationValidationError("Cette fiche n'est plus en cours.")


def _ensure_custom(question):
    if question.catalog_question_id:
        raise EvaluationValidationError(
            "Champ générique : modifiez-le dans les champs du groupe, il s'appliquera aux prochaines fiches."
        )


def add_sheet_question(*, actor, sheet, section, label, answer_type, help_text="", options=None,
                       required=False, condition_on=None, condition_values=None):
    _ensure_manage(actor, sheet)
    _ensure_section_open(sheet, section)
    fields = clean_definition(
        siblings=list(sheet_questions(sheet)), current=None, section=section, label=label, help_text=help_text,
        answer_type=answer_type, options=options, required=required, condition_on=condition_on,
        condition_values=condition_values,
    )
    last = SheetQuestion.all_objects.filter(sheet=sheet, section=section).order_by("-position").first()
    return SheetQuestion.all_objects.create(sheet=sheet, position=(last.position + 1) if last else 0, **fields)


def update_sheet_question(*, actor, question, **changes):
    sheet = question.sheet
    _ensure_manage(actor, sheet)
    _ensure_section_open(sheet, question.section)
    _ensure_custom(question)
    if set(changes) - _EDITABLE:
        raise EvaluationValidationError("Champ non modifiable.")
    merged = definition_of(question)
    merged.update(changes)
    fields = clean_definition(siblings=list(sheet_questions(sheet)), current=question, **merged)
    for key, value in fields.items():
        setattr(question, key, value)
    question.save()
    return question


def archive_sheet_question(*, actor, question):
    _ensure_manage(actor, question.sheet)
    _ensure_section_open(question.sheet, question.section)
    _ensure_custom(question)
    ensure_no_dependents(question)
    question.status = "archived"
    question.save(update_fields=["status", "updated_at"])
    return question


def move_sheet_question(*, actor, question, direction):
    """Réordonner reste permis pour les champs génériques : l'ordre
    n'affecte pas les statistiques."""
    _ensure_manage(actor, question.sheet)
    _ensure_section_open(question.sheet, question.section)
    swap_position(list(sheet_questions(question.sheet, section=question.section)), question, direction)
    return question


# --- Circuit -------------------------------------------------------------


def _audit(sheet, actor, verb, description):
    record_event(sheet, actor=actor, verb=verb, description=description, project=sheet.project, team=sheet.team)


def advance_sheet(*, actor, sheet):
    """Soumise -> en développement -> en satisfaction -> clôturée. L'ouverture
    de la satisfaction crée le lien du formulaire métier."""
    _ensure_manage(actor, sheet)
    target = _NEXT_STATUS.get(sheet.status)
    if target is None:
        raise EvaluationValidationError("Cette fiche n'a pas d'étape suivante.")
    if target == "en_satisfaction":
        if not sheet_questions(sheet, section="satisfaction_metier").exists():
            raise EvaluationValidationError("Ajoutez au moins un champ de satisfaction métier avant de l'ouvrir.")
        sheet.public_token = sheet.public_token or secrets.token_urlsafe(24)
        sheet.opened_at = timezone.now()
    if target == "cloturee":
        sheet.closed_at = timezone.now()
    sheet.status = target
    sheet.save()
    _audit(sheet, actor, "field_changed", f"Fiche projet « {sheet.title} » : {sheet.get_status_display().lower()}")
    return sheet


def reopen_sheet(*, actor, sheet):
    _ensure_manage(actor, sheet)
    if sheet.status != "cloturee":
        raise EvaluationValidationError("Seule une fiche clôturée se rouvre.")
    sheet.status = "en_satisfaction"
    sheet.closed_at = None
    sheet.save()
    return sheet


def reject_sheet(*, actor, sheet, reason):
    _ensure_manage(actor, sheet)
    if sheet.status not in ("soumise", "en_developpement"):
        raise EvaluationValidationError("Seule une fiche soumise ou en développement se rejette.")
    reason = (reason or "").strip()
    if not reason:
        raise EvaluationValidationError("Indiquez le motif du rejet.")
    sheet.status = "rejetee"
    sheet.rejection_reason = reason
    sheet.save()
    _audit(sheet, actor, "field_changed", f"Fiche projet rejetée : {sheet.title}")
    return sheet


def archive_sheet(*, actor, sheet):
    _ensure_manage(actor, sheet)
    if sheet.status not in ("cloturee", "rejetee"):
        raise EvaluationValidationError("Clôturez ou rejetez la fiche avant de l'archiver.")
    sheet.status = "archivee"
    sheet.save()
    _audit(sheet, actor, "archived", f"Fiche projet archivée : {sheet.title}")
    return sheet


def rotate_sheet_link(*, actor, sheet):
    """Nouveau jeton : l'ancien lien cesse aussitôt de fonctionner."""
    _ensure_manage(actor, sheet)
    if sheet.status != "en_satisfaction":
        raise EvaluationValidationError("Le lien ne se régénère que pendant la satisfaction.")
    sheet.public_token = secrets.token_urlsafe(24)
    sheet.save(update_fields=["public_token", "updated_at"])
    return sheet


# --- Rattachement à un projet --------------------------------------------


def link_project(*, actor, sheet, project):
    """Rattache la fiche à un projet existant du même groupe."""
    _ensure_manage(actor, sheet)
    if sheet.status == "archivee":
        raise EvaluationValidationError("Cette fiche est archivée.")
    team = sheet_team(sheet)
    if team is not None and project.team_id != team.id:
        raise EvaluationValidationError("Le projet doit appartenir au groupe de la fiche.")
    if not can_manage_project_sheets(actor, project):
        raise EvaluationPermissionError("Vous devez être chef de ce projet.")
    sheet.project = project
    sheet.save(update_fields=["project", "updated_at"])
    record_event(
        sheet, actor=actor, verb="field_changed",
        description=f"Fiche projet « {sheet.title} » rattachée au projet", project=project, team=sheet.team,
    )
    return sheet


@transaction.atomic
def _format_need_value(value):
    if isinstance(value, list):
        return ", ".join(str(item) for item in value)
    return {"oui": "Oui", "non": "Non"}.get(value, str(value))


def _need_summary(sheet):
    """Description du projet créé depuis une fiche : son origine, puis le
    besoin exprimé par le métier, champ par champ (champs vides omis)."""
    origin = f"Créé depuis la fiche projet « {sheet.title} »"
    if sheet.submitted_by_name:
        origin += f", envoyée par {sheet.submitted_by_name} le {timezone.localtime(sheet.created_at):%d/%m/%Y}"
    lines = [origin + "."]
    need = (
        ClientResponse.all_objects.filter(sheet=sheet, phase="besoin", status="retenue")
        .prefetch_related("answers__question")
        .first()
    )
    if need is not None:
        answers = sorted(
            (a for a in need.answers.all() if a.value not in (None, "", [])),
            key=lambda a: (a.question.position, a.question.created_at),
        )
        if answers:
            lines.append("")
            lines.append("Besoin exprimé par le métier :")
            lines.extend(f"- {a.question.label} : {_format_need_value(a.value)}" for a in answers)
    return "\n".join(lines)


def create_project_from_sheet(*, actor, sheet, name=None):
    """Crée un projet collaboratif dans le groupe de la fiche ; l'acteur en
    devient chef de projet, la fiche y est rattachée."""
    _ensure_manage(actor, sheet)
    if sheet.project_id:
        raise EvaluationValidationError("Cette fiche est déjà rattachée à un projet.")
    if sheet.team_id is None:
        raise EvaluationValidationError("Cette fiche n'a pas de groupe.")
    if sheet.status in ("rejetee", "archivee"):
        raise EvaluationValidationError("Cette fiche n'est plus en cours.")
    try:
        project = create_project(
            actor=actor, name=_clean_title(name or sheet.title), project_type="collaboratif", team=sheet.team,
            description=_need_summary(sheet),
        )
    except ProjectPermissionError as exc:
        raise EvaluationPermissionError(str(exc)) from exc
    except ProjectValidationError as exc:
        raise EvaluationValidationError(str(exc)) from exc
    sheet.project = project
    sheet.save(update_fields=["project", "updated_at"])
    return project


# --- Partie équipe projet ------------------------------------------------


def internal_evaluation(sheet):
    return InternalEvaluation.objects.select_related("updated_by").filter(sheet=sheet).first()


def internal_answers(sheet):
    evaluation = internal_evaluation(sheet)
    if evaluation is None:
        return {}
    return {str(a.question_id): a.value for a in evaluation.answers.all()}


@transaction.atomic
def save_internal_evaluation(*, actor, sheet, answers):
    """Champs projet, toutes phases : une seule saisie par fiche, partagée,
    enregistrement partiel (aucun champ obligatoire imposé). Les réponses
    envoyées complètent les précédentes : on peut enregistrer une phase à la
    fois. Jamais supprimées : une réponse vidée garde `value=None`."""
    _ensure_manage(actor, sheet)
    if sheet.status not in _WORKING_STATUSES:
        raise EvaluationValidationError("Cette fiche n'est plus en cours.")
    questions = list(sheet_questions(sheet, sections=PROJET_SECTIONS))
    known = {str(q.id) for q in questions}
    merged = {key: value for key, value in internal_answers(sheet).items() if key in known}
    merged.update({str(key): value for key, value in (answers or {}).items()})
    cleaned = clean_answers(questions, merged, enforce_required=False)
    evaluation, _ = InternalEvaluation.objects.get_or_create(sheet=sheet, defaults={"updated_by": actor})
    evaluation.updated_by = actor
    evaluation.save()
    for question in questions:
        Answer.objects.update_or_create(
            internal_evaluation=evaluation, question=question, defaults={"value": cleaned[str(question.id)]}
        )
    return evaluation


# --- Réponses du métier --------------------------------------------------


def _set_response_status(actor, response, from_status, to_status, message):
    _ensure_manage(actor, response.sheet)
    if response.status != from_status:
        raise EvaluationValidationError(message)
    response.status = to_status
    response.save(update_fields=["status", "updated_at"])
    return response


def discard_response(*, actor, response):
    return _set_response_status(actor, response, "retenue", "ecartee", "Cette réponse est déjà écartée.")


def restore_response(*, actor, response):
    return _set_response_status(actor, response, "ecartee", "retenue", "Cette réponse n'est pas écartée.")


def list_responses(*, actor, sheet):
    """Toutes les réponses du métier (besoin et satisfaction), retenues et
    écartées, les plus récentes d'abord."""
    _ensure_manage(actor, sheet)
    responses = ClientResponse.all_objects.filter(sheet=sheet).prefetch_related("answers").order_by("-created_at")
    return [
        {
            "id": str(r.id),
            "phase": r.phase,
            "respondent_name": r.respondent_name,
            "respondent_email": r.respondent_email,
            "created_at": r.created_at,
            "updated_at": r.updated_at,
            "status": r.status,
            "answers": {str(a.question_id): a.value for a in r.answers.all()},
        }
        for r in responses
    ]


# --- Formulaires du métier (connexion Microsoft, sans compte) ------------


@dataclass(frozen=True)
class MetierIdentity:
    """Personne du tenant, d'après un jeton d'identité Microsoft vérifié. Le
    jeton lui-même n'est jamais stocké."""

    oid: str
    name: str
    email: str

    @classmethod
    def from_claims(cls, claims):
        email = (claims.get("email") or claims.get("preferred_username") or "").strip().lower()
        name = (claims.get("name") or "").strip() or email
        return cls(oid=claims["oid"], name=name[:150], email=email[:254])


class SheetClosedError(Exception):
    pass


def public_question(question):
    return {
        "id": str(question.id), "label": question.label, "help_text": question.help_text,
        "answer_type": question.answer_type, "options": question.options, "required": question.required,
        "condition_on": str(question.condition_on_id) if question.condition_on_id else None,
        "condition_values": question.condition_values,
    }


def _public_team(team_id):
    if not team_id:
        return None
    try:
        return Team.all_objects.filter(pk=team_id, status="actif").first()
    except (ValueError, ValidationError):
        return None


def public_need_form(team_id=None):
    """Groupes destinataires, et champs du besoin métier du groupe choisi."""
    teams = [{"id": str(t.id), "name": t.name} for t in Team.all_objects.filter(status="actif").order_by("name")]
    data = {"teams": teams, "questions": []}
    team = _public_team(team_id)
    if team is not None:
        seed_default_catalog(team)
        data["questions"] = [public_question(q) for q in get_catalog(team, section="besoin_metier")]
    return data


@transaction.atomic
def submit_need(*, identity, team_id, title, answers):
    """Envoi d'une fiche par le métier. Les réponses arrivent indexées par les
    champs du catalogue du groupe, recopiés dans la fiche à sa création."""
    team = _public_team(team_id)
    if team is None:
        raise EvaluationValidationError("Choisissez le groupe concerné.")
    title = _clean_title(title)
    seed_default_catalog(team)
    catalog_questions = list(get_catalog(team, section="besoin_metier"))
    cleaned = clean_answers(catalog_questions, answers or {}, enforce_required=True)
    sheet = EvaluationSheet.all_objects.create(
        team=team, title=title, submitted_by_name=identity.name, submitted_by_email=identity.email,
        submitted_by_oid=identity.oid,
    )
    copies = _copy_catalog(sheet, team)
    response = ClientResponse.all_objects.create(
        sheet=sheet, phase="besoin", respondent_name=identity.name, respondent_email=identity.email,
        respondent_oid=identity.oid,
    )
    Answer.objects.bulk_create(
        Answer(question=copies[q.pk], client_response=response, value=cleaned[str(q.id)])
        for q in catalog_questions
        if q.pk in copies
    )
    record_event(
        sheet, actor=None, verb="created", description=f"Fiche projet envoyée par {identity.name} : {title}",
        team=team, organisation=team.organisation,
    )
    return sheet


def my_sheets(identity):
    """Suivi côté métier : les fiches envoyées par cette personne."""
    sheets = (
        EvaluationSheet.all_objects.filter(submitted_by_oid=identity.oid)
        .select_related("team", "project")
        .order_by("-created_at")
    )
    return [
        {
            "id": str(sheet.id),
            "title": sheet.title,
            "status": sheet.status,
            "status_label": sheet.get_status_display(),
            "team_name": sheet.team.name if sheet.team_id else "",
            "project_name": sheet.project.name if sheet.project_id else "",
            "created_at": sheet.created_at,
            "rejection_reason": sheet.rejection_reason if sheet.status == "rejetee" else "",
            "satisfaction_path": public_path(sheet),
        }
        for sheet in sheets
    ]


def _sheet_by_token(token):
    if not token:
        return None
    return (
        EvaluationSheet.all_objects.select_related("project", "team")
        .filter(public_token=token, status__in=("en_satisfaction", "cloturee"))
        .first()
    )


def _own_satisfaction(sheet, identity):
    return (
        ClientResponse.all_objects.filter(sheet=sheet, phase="satisfaction", respondent_oid=identity.oid)
        .prefetch_related("answers")
        .first()
    )


def get_satisfaction_form(*, token, identity):
    """Seul contenu exposé : titre, intro, nom du projet (ou du groupe) et
    champs de satisfaction métier, avec la réponse déjà donnée par cette
    personne. Jamais les champs projet ni les autres réponses."""
    sheet = _sheet_by_token(token)
    if sheet is None:
        return None
    context = sheet.project.name if sheet.project_id else (sheet.team.name if sheet.team_id else "")
    if sheet.status != "en_satisfaction":
        return {"closed": True, "title": sheet.title, "project_name": context}
    own = _own_satisfaction(sheet, identity)
    return {
        "closed": False,
        "title": sheet.title,
        "client_intro": sheet.client_intro,
        "project_name": context,
        "questions": [public_question(q) for q in sheet_questions(sheet, section="satisfaction_metier")],
        "answers": {str(a.question_id): a.value for a in own.answers.all()} if own else {},
    }


@transaction.atomic
def submit_satisfaction(*, token, identity, answers):
    """Une réponse par personne : un nouvel envoi remplace le précédent.
    `None` si le lien est inconnu."""
    sheet = _sheet_by_token(token)
    if sheet is None:
        return None
    if sheet.status != "en_satisfaction":
        raise SheetClosedError("Ce formulaire n'accepte plus de réponses.")
    questions = list(sheet_questions(sheet, section="satisfaction_metier"))
    cleaned = clean_answers(questions, answers or {}, enforce_required=True)
    response = _own_satisfaction(sheet, identity)
    if response is None:
        response = ClientResponse.all_objects.create(
            sheet=sheet, phase="satisfaction", respondent_name=identity.name, respondent_email=identity.email,
            respondent_oid=identity.oid,
        )
    else:
        response.respondent_name = identity.name
        response.respondent_email = identity.email
        response.save(update_fields=["respondent_name", "respondent_email", "updated_at"])
    for question in questions:
        Answer.objects.update_or_create(
            client_response=response, question=question, defaults={"value": cleaned[str(question.id)]}
        )
    return response
