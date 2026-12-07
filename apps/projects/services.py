import contextvars
from datetime import timedelta
import unicodedata
from contextlib import contextmanager

from django.db.models import Q
from django.utils import timezone

from apps.accounts.models import TeamMembership, User
from apps.accounts.services import can_manage_team, is_organisation_admin
from apps.common.audit import get_project_audit_log, record_changes, record_event
from apps.common.models import AuditLogEntry
from apps.common.permissions import check_permission

from .models import (
    Project,
    ProjectCoverUpload,
    ProjectMembership,
    ProjectMilestone,
    ProjectPhase,
    ProjectVersion,
    SpecSection,
)


# --- Cache d'appartenances pour la sérialisation d'une liste --------------
# Le bloc `permissions` renvoyé sur chaque ligne d'une liste (projets, tâches,
# incidents) est calculé par ~10 fonctions de garde qui appellent toutes
# `is_project_member/contributor/manager` — soit ~10 `SELECT EXISTS` par ligne
# si on n'y prend pas garde (mesuré : ~1000 requêtes pour 100 tâches).
#
# `prefetched_project_roles(user, project_ids)` résout en UNE requête les
# rôles de `user` sur tous les projets d'une page, et les trois helpers
# ci-dessous consultent ce cache pendant le bloc. **En dehors de ce bloc,
# comportement strictement inchangé** : le chemin "un seul objet" (détail,
# ré-sérialisation après mutation, fonctions de garde des actions) requête
# comme avant, aucune signature ne change.
_ROLES_CACHE: contextvars.ContextVar = contextvars.ContextVar("project_roles_cache", default=None)


def project_roles_for(user, project_ids):
    """`{project_id: frozenset(rôles actifs de `user`)}` en une seule requête.
    Un projet absent du dict = aucune appartenance active."""
    if user is None or not getattr(user, "is_authenticated", False):
        return {}
    acc: dict = {}
    for pid, role in ProjectMembership.objects.filter(
        user=user, project_id__in=list(project_ids), status="active"
    ).values_list("project_id", "role"):
        acc.setdefault(pid, set()).add(role)
    return {pid: frozenset(roles) for pid, roles in acc.items()}


@contextmanager
def prefetched_project_roles(user, project_ids):
    """À enrouler autour de la sérialisation d'une liste (voir les `list()`
    des viewsets). Hors de ce bloc, `_cached_roles` renvoie `None` et les
    helpers requêtent normalement."""
    token = _ROLES_CACHE.set((getattr(user, "id", None), project_roles_for(user, project_ids)))
    try:
        yield
    finally:
        _ROLES_CACHE.reset(token)


def _cached_roles(user, project):
    """Rôles de `user` sur `project` si un cache est actif ET concerne le bon
    utilisateur, sinon `None` (→ requête)."""
    cached = _ROLES_CACHE.get()
    if cached is None:
        return None
    cached_user_id, roles_map = cached
    if cached_user_id != getattr(user, "id", None):
        return None
    return roles_map.get(project.id, frozenset())


class ProjectPermissionError(Exception):
    """L'acteur n'a pas le droit d'effectuer cette action."""


class ProjectValidationError(Exception):
    """Les données fournies ne permettent pas de créer le projet."""


_PROJECT_EXCEPTIONS = (ProjectPermissionError, ProjectValidationError)


def _check(fn, *args):
    return check_permission(fn, *args, catch=_PROJECT_EXCEPTIONS)


def _require_actor(actor):
    if actor is None or not getattr(actor, "is_authenticated", False):
        raise ProjectPermissionError("Utilisateur non identifié.")


def accessible_projects(user):
    """Projets visibles par `user` — voir CLAUDE.md > "Scoping des listes par
    appartenance". Un utilisateur ne voit que les projets où il a une
    `ProjectMembership` active ; `is_platform_admin` voit tout (y compris
    `organisation_role=admin`, qui ne bénéficie d'aucune exception).

    **Inclut les membres `lecteur`** (session du 2026-09-10) : un lecteur voit
    le projet, son détail et ses tâches. Pour le scoping des écrans dont un
    lecteur est exclu (budget, incidents, planning, documentation, stats
    globales), utiliser `contributor_projects` ci-dessous, pas cette fonction.

    Statut-agnostique délibérément (`all_objects`, pas `.active()`) : un
    projet clôturé reste consultable (voir docs/modeles-et-api.md > "Clôture
    de projet") — c'est `ProjectFilterSet`/`ProjectViewSet` qui décide quels
    statuts apparaissent dans la liste par défaut (voir "Filtre d'état
    généralisé"), pas la portée par appartenance elle-même."""
    if user is None or not getattr(user, "is_authenticated", False):
        return Project.all_objects.none()
    if getattr(user, "is_platform_admin", False):
        return Project.all_objects.all()
    return Project.all_objects.filter(memberships__user=user, memberships__status="active").distinct()


def contributor_projects(user):
    """Comme `accessible_projects`, mais **exclut les appartenances `lecteur`**
    — portée des écrans qu'un lecteur ne voit pas (budget, incidents,
    planning, documentation, statistiques globales). Un `is_platform_admin`
    voit toujours tout."""
    if user is None or not getattr(user, "is_authenticated", False):
        return Project.all_objects.none()
    if getattr(user, "is_platform_admin", False):
        return Project.all_objects.all()
    return Project.all_objects.filter(
        memberships__user=user,
        memberships__status="active",
        memberships__role__in=ProjectMembership.CONTRIBUTOR_ROLES,
    ).distinct()


def is_project_member(user, project):
    """Toute appartenance active, `lecteur` compris — pour le scoping des
    listes/détails (voir CLAUDE.md > "Scoping des listes par appartenance").
    Pour savoir si l'utilisateur peut *agir* sur le projet, utiliser
    `is_project_contributor`."""
    if user is None or not getattr(user, "is_authenticated", False):
        return False
    roles = _cached_roles(user, project)
    if roles is not None:
        return len(roles) > 0
    return ProjectMembership.objects.filter(project=project, user=user, status="active").exists()


def is_project_contributor(user, project):
    """Appartenance active avec un rôle qui peut agir (`chef_de_projet` ou
    `membre`, pas `lecteur`) — base de toutes les fonctions de garde en
    écriture. Aussi importée telle quelle par `apps.tasks`/`apps.incidents`
    (autorisées à dépendre de `apps.projects`)."""
    if user is None or not getattr(user, "is_authenticated", False):
        return False
    roles = _cached_roles(user, project)
    if roles is not None:
        return bool(roles & ProjectMembership.CONTRIBUTOR_ROLES)
    return ProjectMembership.objects.filter(
        project=project, user=user, status="active", role__in=ProjectMembership.CONTRIBUTOR_ROLES
    ).exists()


def is_project_manager(user, project):
    """Version publique de la règle "chef de projet de ce projet", sans lever
    d'exception — pour les apps qui ont le droit d'importer `apps.projects`
    (`tasks`, `budgeting`, plus bas dans la hiérarchie de dépendances) et ont
    besoin de la même règle sans dupliquer la requête `ProjectMembership`."""
    if user is None or not getattr(user, "is_authenticated", False):
        return False
    roles = _cached_roles(user, project)
    if roles is not None:
        return "chef_de_projet" in roles
    return ProjectMembership.objects.filter(
        project=project, user=user, status="active", role="chef_de_projet"
    ).exists()


def _require_member(actor, project):
    """Toute appartenance active — `lecteur` compris. À réserver aux actions
    de pure lecture qu'un lecteur a le droit de faire (lire le cahier des
    charges). Toute action en écriture passe par `_require_contributor`."""
    _require_actor(actor)
    if not is_project_member(actor, project):
        raise ProjectPermissionError("Seul un membre du projet peut effectuer cette action.")


def _require_contributor(actor, project):
    _require_actor(actor)
    if not is_project_contributor(actor, project):
        raise ProjectPermissionError("Seul un membre du projet (hors lecture seule) peut effectuer cette action.")


def _require_manager(actor, project):
    _require_actor(actor)
    if not is_project_manager(actor, project):
        raise ProjectPermissionError("Seul un chef de projet de ce projet peut effectuer cette action.")


# --- Fonctions de garde ---------------------------------------------------
# Même pattern que `apps.tasks.services`/`apps.incidents.services` : seule
# source de vérité pour chaque règle, réutilisée par l'action réelle et par
# le flag `can_*` correspondant (voir `get_project_permissions`).


def _ensure_can_edit_notes(actor, project):
    _require_contributor(actor, project)


def _ensure_can_edit_details(actor, project):
    _require_manager(actor, project)


def _ensure_can_manage_members(actor, project):
    _require_manager(actor, project)


def _ensure_can_close(actor, project):
    _require_manager(actor, project)
    if project.status != "actif":
        raise ProjectValidationError("Seul un projet actif peut être clôturé.")


def _ensure_can_reopen(actor, project):
    _require_manager(actor, project)
    if project.status != "cloture":
        raise ProjectValidationError("Seul un projet clôturé peut être réouvert.")


def _ensure_can_create_version(actor, project):
    _require_manager(actor, project)


def _ensure_can_manage_budget(actor, project):
    _require_manager(actor, project)


def _ensure_can_edit_documentation(actor, project):
    _require_manager(actor, project)


def _ensure_can_manage_project_communication(actor, project):
    # Configuration des canaux de communication (adresses mail, canaux Teams,
    # connexion Office 365) — réservée au chef de projet. Voir apps.communication.
    _require_manager(actor, project)


def _ensure_can_send_project_communication(actor, project):
    # Rédiger et envoyer une communication — ouvert à tout contributeur
    # (chef de projet ou membre), pas aux lecteurs.
    _require_contributor(actor, project)


def _ensure_can_manage_team_communication(actor, project):
    # Canaux de communication au niveau du GROUPE (session du 2026-10-07,
    # retour direct : "configurer des canaux teams dans les groupes, qui
    # redescendront dans les projets") — ouvert à tout chef de projet d'UN
    # projet du groupe, pas réservé à celui de `project` précisément ni à
    # l'"administrateur du groupe" (mécanisme différent, TeamMembership.role) :
    # la config redescend vers tous les projets du groupe, n'importe lequel
    # de leurs chefs de projet doit donc pouvoir la gérer.
    _require_actor(actor)
    if project.team_id is None:
        raise ProjectValidationError("Ce projet n'appartient à aucun groupe.")
    if not ProjectMembership.objects.filter(
        project__team_id=project.team_id, user=actor, status="active", role="chef_de_projet"
    ).exists():
        raise ProjectPermissionError(
            "Seul un chef de projet d'un projet de ce groupe peut configurer sa communication."
        )


def can_edit_spec(user, project):
    return _check(_ensure_can_edit_notes, user, project)


def can_edit_notepad(user, project):
    return _check(_ensure_can_edit_notes, user, project)


def can_manage_members(user, project):
    return _check(_ensure_can_manage_members, user, project)


def can_edit_details(user, project):
    return _check(_ensure_can_edit_details, user, project)


def can_convert_to_collaborative(user, project):
    # Même garde que `can_manage_members` (chef de projet) + n'a de sens que
    # sur un projet encore individuel — pas de fonction de garde dédiée, la
    # condition est triviale et ne lève jamais d'exception à traduire.
    return project.project_type == "individuel" and can_manage_members(user, project)


def can_close(user, project):
    return _check(_ensure_can_close, user, project)


def can_reopen(user, project):
    return _check(_ensure_can_reopen, user, project)


def can_create_version(user, project):
    return _check(_ensure_can_create_version, user, project)


def can_manage_budget(user, project):
    return _check(_ensure_can_manage_budget, user, project)


def can_edit_documentation(user, project):
    return _check(_ensure_can_edit_documentation, user, project)


def can_manage_project_communication(user, project):
    return _check(_ensure_can_manage_project_communication, user, project)


def can_send_project_communication(user, project):
    return _check(_ensure_can_send_project_communication, user, project)


def can_manage_team_communication(user, project):
    return _check(_ensure_can_manage_team_communication, user, project)


def _can_handle_project_sheets(user, project):
    if is_project_manager(user, project) or is_organisation_admin(user, project.organisation):
        return True
    if not project.team_id or not getattr(user, "is_authenticated", False):
        return False
    return can_manage_team(user, project.team) or ProjectMembership.objects.filter(
        project__team_id=project.team_id, user=user, status="active", role="chef_de_projet"
    ).exists()


def get_project_permissions(user, project):
    return {
        # `false` pour un membre `lecteur` : le frontend s'en sert pour masquer
        # entièrement les onglets Budget/Incidents/Planning/Statistiques et
        # toutes les affordances de création/édition (voir
        # docs/organisation-et-comptes.md > "Rôle Lecteur").
        "can_contribute": is_project_contributor(user, project),
        "can_edit_spec": can_edit_spec(user, project),
        "can_edit_notepad": can_edit_notepad(user, project),
        "can_manage_members": can_manage_members(user, project),
        "can_edit_details": can_edit_details(user, project),
        "can_convert_to_collaborative": can_convert_to_collaborative(user, project),
        "can_close": can_close(user, project),
        "can_reopen": can_reopen(user, project),
        "can_create_version": can_create_version(user, project),
        "can_manage_budget": can_manage_budget(user, project),
        "can_edit_documentation": can_edit_documentation(user, project),
        "can_manage_project_communication": can_manage_project_communication(user, project),
        "can_send_project_communication": can_send_project_communication(user, project),
        "can_manage_team_communication": can_manage_team_communication(user, project),
        # Historique d'activité (session du 2026-09-29) — réservé au chef de
        # projet, comme demandé explicitement (pas les membres/lecteurs).
        "can_view_history": is_project_manager(user, project),
        # Fiches projets (2026-12-07, ex-évaluations) : chefs de ce projet,
        # chefs de projet du groupe, admins du groupe et de l'organisation.
        # Miroir de `apps.evaluations.services.can_manage_project_sheets`,
        # dupliqué à dessein : `projects` ne doit pas importer `evaluations`.
        "can_manage_evaluations": _can_handle_project_sheets(user, project),
        "can_view_evaluations": _can_handle_project_sheets(user, project),
    }


def close_project(*, actor, project):
    _ensure_can_close(actor, project)
    project.status = "cloture"
    project.save(update_fields=["status"])
    record_event(project, actor=actor, verb="field_changed", description="Projet clôturé", project=project)
    return project


def reopen_project(*, actor, project):
    _ensure_can_reopen(actor, project)
    project.status = "actif"
    project.save(update_fields=["status"])
    record_event(project, actor=actor, verb="field_changed", description="Projet réouvert", project=project)
    return project


def get_current_version(project):
    """Utilisé par `apps.tasks.services.create_task` pour attribuer
    automatiquement la version courante à toute nouvelle tâche — jamais
    choisie manuellement (voir docs/modeles-et-api.md > "ProjectVersion")."""
    return ProjectVersion.objects.filter(project=project, is_current=True).first()


def create_project_version(*, actor, project, label):
    """Créer une version la fait automatiquement devenir la courante — pas de
    toggle séparé, les deux actions n'en font qu'une (voir docs/modeles-et-api.md)."""
    _ensure_can_create_version(actor, project)
    if not label or not label.strip():
        raise ProjectValidationError("Le libellé de la version est obligatoire.")

    ProjectVersion.objects.filter(project=project, is_current=True).update(is_current=False)
    version = ProjectVersion.objects.create(project=project, label=label.strip(), is_current=True, created_by=actor)
    record_event(
        version, actor=actor, verb="created", description=f"Version « {version.label} » créée", project=project
    )
    return version


def create_project(
    *,
    actor,
    name,
    project_type,
    description="",
    deadline=None,
    priority=None,
    team=None,
    member_ids=None,
    already_in_production=False,
    phase=None,
    cover_image="",
):
    _require_actor(actor)

    if already_in_production and deadline is not None:
        raise ProjectValidationError(
            "Un projet déjà en production n'a pas de date d'échéance — l'un ou l'autre, pas les deux."
        )

    if project_type == "collaboratif":
        if team is None:
            raise ProjectValidationError("Un projet collaboratif doit être rattaché à un groupe.")
        if not TeamMembership.objects.filter(team=team, user=actor).exists():
            raise ProjectPermissionError("Vous devez être membre du groupe pour y rattacher un projet.")
    elif team is not None:
        raise ProjectValidationError("Un projet individuel ne peut pas être rattaché à un groupe.")

    if member_ids and project_type != "collaboratif":
        raise ProjectValidationError("La sélection de membres n'est possible que pour un projet collaboratif.")

    # `member_ids` arrive déjà résolu en instances `User` par le serializer
    # (PrimaryKeyRelatedField), pas en UUIDs bruts.
    members_to_add = []
    if member_ids:
        team_member_user_ids = set(
            TeamMembership.objects.filter(team=team, user__in=member_ids).values_list("user_id", flat=True)
        )
        for user in member_ids:
            if user.id not in team_member_user_ids:
                raise ProjectValidationError(
                    f"{user.username} n'est pas membre actif du groupe rattaché au projet."
                )
            if user.id != actor.id:
                members_to_add.append(user)

    project = Project.objects.create(
        name=name,
        description=description,
        project_type=project_type,
        deadline=deadline,
        already_in_production=already_in_production,
        priority=priority,
        phase=phase,
        cover_image=cover_image,
        team=team,
        organisation=actor.organisation,
    )
    ProjectMembership.objects.create(project=project, user=actor, role="chef_de_projet")
    for user in members_to_add:
        ProjectMembership.objects.create(project=project, user=user, role="membre")
    # Invariant à maintenir partout : un projet a toujours une version
    # courante, pour que `create_task` puisse toujours en trouver une (voir
    # `get_current_version`) — pas seulement les projets nés avant ce chantier
    # (backfillés par migration), aussi ceux créés à partir de maintenant.
    ProjectVersion.objects.create(project=project, label="v1", is_current=True, created_by=actor)
    record_event(
        project, actor=actor, verb="created", description=f"Projet créé : « {project.name} »", project=project
    )
    return project


EDITABLE_DETAIL_FIELDS = (
    "name",
    "description",
    "deadline",
    "already_in_production",
    "priority",
    "phase",
    "cover_image",
    "domain",
    "services",
)

MAX_CATEGORY_LENGTH = 80
MAX_PROJECT_SERVICES = 10


def _category_key(value):
    """Clé de comparaison d'une catégorie : sans casse ni accents, espaces
    réduits — « Pôle  planning » et « pole planning » sont la même valeur."""
    decomposed = unicodedata.normalize("NFKD", value)
    without_accents = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(without_accents.casefold().split())


def _clean_category(value):
    cleaned = " ".join(str(value or "").split())
    if len(cleaned) > MAX_CATEGORY_LENGTH:
        raise ProjectValidationError(f"« {cleaned[:30]}… » dépasse {MAX_CATEGORY_LENGTH} caractères.")
    return cleaned


def _existing_categories(organisation, *, exclude_project=None):
    """Domaines et services déjà utilisés dans l'organisation, toutes
    orthographes confondues — un seul aller-retour en base."""
    rows = Project.objects.filter(organisation=organisation)
    if exclude_project is not None:
        rows = rows.exclude(pk=exclude_project.pk)
    domains, services = [], []
    for domain, project_services in rows.values_list("domain", "services"):
        if domain:
            domains.append(domain)
        services.extend(item for item in (project_services or []) if isinstance(item, str) and item)
    return domains, services


def _canonical(value, known):
    """Orthographe déjà en place dans l'organisation si elle existe (la
    première rencontrée), sinon la valeur saisie."""
    key = _category_key(value)
    for candidate in known:
        if _category_key(candidate) == key:
            return candidate
    return value


def _distinct_sorted(values):
    seen = {}
    for value in values:
        seen.setdefault(_category_key(value), value)
    return sorted(seen.values(), key=_category_key)


def get_project_categories(*, actor):
    """Suggestions pour la saisie assistée du domaine et des services
    (session du 2026-11-14) : valeurs déjà utilisées dans l'organisation de
    l'acteur, dédoublonnées sans tenir compte de la casse ni des accents."""
    domains, services = _existing_categories(actor.organisation)
    return {"domains": _distinct_sorted(domains), "services": _distinct_sorted(services)}


def update_project_details(*, actor, project, **changes):
    """Modification des informations d'un projet déjà créé (session du
    2026-11-03), depuis l'onglet Administration — chef de projet uniquement.
    Mise à jour partielle : seules les clés fournies changent. Le type et le
    groupe ne sont pas ici (`convert_to_collaborative`), ni le statut
    actif/clôturé (`close_project`/`reopen_project`)."""
    _ensure_can_edit_details(actor, project)

    unknown = set(changes) - set(EDITABLE_DETAIL_FIELDS)
    if unknown:
        raise ProjectValidationError(f"Champ(s) non modifiable(s) : {', '.join(sorted(unknown))}.")

    if "name" in changes:
        name = (changes["name"] or "").strip()
        if not name:
            raise ProjectValidationError("Le nom du projet est obligatoire.")
        changes["name"] = name

    if "domain" in changes or "services" in changes:
        known_domains, known_services = _existing_categories(project.organisation, exclude_project=project)
        if "domain" in changes:
            domain = _clean_category(changes["domain"])
            changes["domain"] = _canonical(domain, known_domains) if domain else ""
        if "services" in changes:
            cleaned, seen = [], set()
            for raw in changes["services"] or []:
                service = _clean_category(raw)
                if not service or _category_key(service) in seen:
                    continue
                seen.add(_category_key(service))
                cleaned.append(_canonical(service, known_services))
            if len(cleaned) > MAX_PROJECT_SERVICES:
                raise ProjectValidationError(f"{MAX_PROJECT_SERVICES} services au maximum par projet.")
            changes["services"] = cleaned

    if changes.get("cover_image") == "upload" and not ProjectCoverUpload.objects.filter(project=project).exists():
        raise ProjectValidationError("Aucune image importée pour ce projet.")

    already_in_production = changes.get("already_in_production", project.already_in_production)
    deadline = changes.get("deadline", project.deadline)
    if already_in_production and deadline is not None:
        if "already_in_production" in changes and "deadline" not in changes:
            # Cocher "déjà en production" retire l'échéance existante.
            changes["deadline"] = None
        else:
            raise ProjectValidationError(
                "Un projet déjà en production n'a pas de date d'échéance — l'un ou l'autre, pas les deux."
            )

    with record_changes(project, actor=actor, project=project):
        for field, value in changes.items():
            setattr(project, field, value)
        if changes:
            project.save(update_fields=list(changes))
    return project


MAX_COVER_UPLOAD_BYTES = 300 * 1024

# Format reconnu aux premiers octets, jamais d'après le type annoncé par le
# client — et c'est ce type-là qui est renvoyé à la lecture.
_IMAGE_SIGNATURES = (
    (bytes.fromhex("89504e470d0a1a0a"), "image/png"),
    (bytes.fromhex("ffd8ff"), "image/jpeg"),
)


def _detect_image_type(data):
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    for signature, content_type in _IMAGE_SIGNATURES:
        if data.startswith(signature):
            return content_type
    return None


def upload_project_cover(*, actor, project, data):
    """Importe (ou remplace) l'image d'illustration d'un projet — chef de
    projet uniquement, même garde que les autres informations du projet."""
    _ensure_can_edit_details(actor, project)
    if not data:
        raise ProjectValidationError("Aucune image reçue.")
    if len(data) > MAX_COVER_UPLOAD_BYTES:
        raise ProjectValidationError(
            f"Image trop lourde ({len(data) // 1024} Ko) — {MAX_COVER_UPLOAD_BYTES // 1024} Ko maximum."
        )
    content_type = _detect_image_type(data)
    if content_type is None:
        raise ProjectValidationError("Format non reconnu — WebP, JPEG ou PNG uniquement.")

    ProjectCoverUpload.objects.update_or_create(
        project=project,
        defaults={"data": data, "content_type": content_type, "size": len(data), "uploaded_by": actor},
    )
    with record_changes(project, actor=actor, project=project):
        project.cover_image = "upload"
        project.cover_updated_at = timezone.now()
        project.save(update_fields=["cover_image", "cover_updated_at"])
    return project


def get_project_cover(*, actor, project):
    _require_member(actor, project)
    upload = ProjectCoverUpload.objects.filter(project=project).first()
    if upload is None or project.cover_image != "upload":
        return None
    return upload


def _ensure_not_last_manager(project, exclude_membership):
    """Empêche qu'un projet se retrouve sans aucun chef de projet actif (voir
    CLAUDE.md > "Onglet Administration sur le hub projet")."""
    other_managers = ProjectMembership.objects.filter(project=project, role="chef_de_projet").exclude(
        pk=exclude_membership.pk
    )
    if not other_managers.exists():
        raise ProjectValidationError("Le projet doit toujours avoir au moins un chef de projet actif.")


def _ensure_role_allowed_for_project_type(project, role):
    """Un projet **individuel** ne peut accueillir personne d'autre que son
    chef de projet (le créateur) en dehors de lecteurs — session du
    2026-09-11, remontée directe : rien n'empêchait jusque-là d'y ajouter un
    membre/chef de projet, ce qui rendait l'auto-assignation des tâches au
    créateur ambiguë (voir `apps.tasks.services.create_task`). Pour ouvrir le
    projet à d'autres rôles, il faut d'abord le faire passer en collaboratif
    (`convert_to_collaborative`, ci-dessous)."""
    if project.project_type == "individuel" and role != "lecteur":
        raise ProjectValidationError(
            "Un projet individuel ne peut accueillir que des lecteurs — "
            "passez-le en collaboratif (onglet Administration) pour ajouter un membre ou un chef de projet."
        )


def add_project_member(*, actor, project, user=None, email=None, role="membre"):
    """Réservé aux chefs de projet de ce projet précis. Deux cas couverts ici
    (voir CLAUDE.md > "Onglet Administration sur le hub projet") : membre du
    groupe (le cas le plus simple, `user` déjà résolu côté frontend) ou membre
    existant de la même organisation trouvé par email, même hors du groupe.
    Le 3ᵉ cas (invitation d'une personne sans compte) est traité par
    `apps.accounts.services.create_invitation`, pas ici — hors périmètre de
    cette fonction, qui ne gère que des comptes déjà existants."""
    _ensure_can_manage_members(actor, project)
    _ensure_role_allowed_for_project_type(project, role)

    if user is None:
        try:
            user = User.objects.get(email__iexact=email, organisation=project.organisation)
        except User.DoesNotExist:
            raise ProjectValidationError(
                "Aucun compte existant avec cet email dans votre organisation. "
                "Utilisez l'invitation pour un compte externe."
            )
    elif user.organisation_id != project.organisation_id:
        raise ProjectValidationError("Cet utilisateur n'appartient pas à la même organisation que le projet.")

    # `get_or_create` sur `(project, user, role)` : sans ce garde-fou, ajouter
    # quelqu'un déjà membre avec un rôle différent (ex. `lecteur` sur un
    # `membre`) créerait une 2ᵉ ligne d'appartenance active — incohérent.
    # Changer le rôle passe par `change_project_member_role`, pas par un
    # nouvel ajout.
    existing = ProjectMembership.objects.filter(project=project, user=user, status="active").first()
    if existing is not None:
        if existing.role == role:
            return existing
        raise ProjectValidationError(
            "Cette personne est déjà membre du projet — modifiez son rôle plutôt que de l'ajouter à nouveau."
        )

    membership = ProjectMembership.objects.create(project=project, user=user, role=role)
    record_event(
        membership,
        actor=actor,
        verb="member_added",
        description=f"{user.username} ajouté au projet ({dict(ProjectMembership.ROLE_CHOICES).get(role, role)})",
        project=project,
    )
    return membership


def change_project_member_role(*, actor, membership, role):
    _ensure_can_manage_members(actor, membership.project)
    valid_roles = {choice for choice, _ in ProjectMembership.ROLE_CHOICES}
    if role not in valid_roles:
        raise ProjectValidationError("Rôle de projet invalide.")

    if membership.role == "chef_de_projet" and role != "chef_de_projet":
        _ensure_not_last_manager(membership.project, exclude_membership=membership)
    if role != membership.role:
        # On ne bloque que les changements de rôle réels : garder le chef de
        # projet historique tel quel (role == membership.role) doit rester
        # possible même si un éventuel re-parcours de ce formulaire soumet la
        # même valeur — seule une promotion/rétrogradation est concernée.
        _ensure_role_allowed_for_project_type(membership.project, role)

    with record_changes(membership, actor=actor, project=membership.project):
        membership.role = role
        membership.save(update_fields=["role"])
    return membership


def remove_project_member(*, actor, membership):
    _ensure_can_manage_members(actor, membership.project)
    if membership.role == "chef_de_projet":
        _ensure_not_last_manager(membership.project, exclude_membership=membership)

    membership.status = "removed"
    membership.save(update_fields=["status"])
    record_event(
        membership,
        actor=actor,
        verb="member_removed",
        description=f"{membership.user.username} retiré du projet",
        project=membership.project,
    )
    return membership


def convert_to_collaborative(*, actor, project, team):
    """Fait passer un projet **individuel** en **collaboratif** (session du
    2026-09-11) — seul sens supporté : un projet individuel ne peut accueillir
    que des lecteurs (`_ensure_role_allowed_for_project_type`), passer en
    collaboratif est la façon d'y ajouter un membre ou un chef de projet. Le
    sens inverse (collaboratif → individuel) n'est pas proposé : il faudrait
    décider quoi faire des memberships existants (rétrograder tout le monde en
    lecteur ? les retirer ?), non tranché — voir CLAUDE.md."""
    _require_manager(actor, project)
    if project.project_type != "individuel":
        raise ProjectValidationError("Ce projet est déjà collaboratif.")
    if team is None:
        raise ProjectValidationError("Un projet collaboratif doit être rattaché à un groupe.")
    if not TeamMembership.objects.filter(team=team, user=actor).exists():
        raise ProjectPermissionError("Vous devez être membre du groupe pour y rattacher le projet.")

    project.project_type = "collaboratif"
    project.team = team
    project.save(update_fields=["project_type", "team"])
    record_event(
        project, actor=actor, verb="field_changed", description="Converti en projet collaboratif", project=project
    )
    return project


def update_project_notepad(*, actor, project, notepad_content):
    """Édition libre du bloc-notes par tout membre du projet. Le cahier des
    charges, lui, est structuré en sous-sections — voir `get_spec_sections`/
    `update_spec_section` ci-dessous, pas ce champ."""
    _ensure_can_edit_notes(actor, project)

    project.notepad_content = notepad_content
    project.notepad_updated_at = timezone.now()
    project.save(update_fields=["notepad_content", "notepad_updated_at"])
    return project


def _spec_section_payload(section_key, section):
    label = dict(SpecSection.SECTION_CHOICES)[section_key]
    return {
        "section_key": section_key,
        "label": label,
        "is_active": section.is_active if section else False,
        "content": section.content if section else "",
        "updated_at": section.updated_at if section else None,
    }


def get_spec_sections(*, actor, project):
    """Onglet "Cahier des charges" du hub projet (voir CLAUDE.md > "Projets
    — Hub complet") — les 12 sous-sections fixes, avec leur état
    coché/décoché et leur contenu s'ils ont déjà été touchés (sinon
    synthétisées à `is_active=False`/`content=""`, sans créer de ligne en
    base pour une simple lecture)."""
    _require_member(actor, project)
    existing = {section.section_key: section for section in SpecSection.objects.filter(project=project)}
    return [_spec_section_payload(key, existing.get(key)) for key, _ in SpecSection.SECTION_CHOICES]


def update_spec_section(*, actor, project, section_key, is_active=None, content=None):
    """Coche/décoche une sous-section (`is_active`) et/ou modifie son
    contenu — mêmes droits que le reste du cahier des charges (tout membre
    du projet). La ligne est créée à la demande (`get_or_create`) : pas de
    pré-création des 12 sections à la création du projet."""
    _ensure_can_edit_notes(actor, project)

    valid_keys = {key for key, _ in SpecSection.SECTION_CHOICES}
    if section_key not in valid_keys:
        raise ProjectValidationError("Section de cahier des charges invalide.")

    section, _created = SpecSection.objects.get_or_create(project=project, section_key=section_key)
    if is_active is not None:
        section.is_active = is_active
    if content is not None:
        section.content = content
    section.save()
    return _spec_section_payload(section_key, section)


# --- Historique d'activité (session du 2026-09-29) ------------------------
# Voir docs/modeles-et-api.md > "Historique d'activité" pour le détail du
# modèle de scoping. Vit ici (pas dans apps.common, qui ne doit dépendre
# d'aucune autre app) parce que la logique d'accès a besoin de `Team`/
# `ProjectMembership`/`is_organisation_admin`.


def get_project_history(*, actor, project):
    """Historique complet d'un projet — réservé au chef de projet, comme
    demandé explicitement (pas les membres/lecteurs, contrairement aux
    autres onglets "contributeur"). Requête de base dans
    `apps.common.audit.get_project_audit_log` (indexée sur `project`,
    aucun recoupement de plusieurs types d'entités à la lecture)."""
    _require_manager(actor, project)
    return get_project_audit_log(project).order_by("-created_at")


def _teams_managed_by(actor):
    """Groupes de l'organisation de `actor` qu'il administre — créateur,
    ou promu `role="administrateur"` sur ce groupe précis (même définition
    que `apps.accounts.services._is_team_manager`, portée organisation/
    plateforme exclue ici : ce cas passe par la branche admin d'organisation
    de `get_scoped_history`, pas la peine de la dupliquer)."""
    ids = set(
        TeamMembership.objects.filter(
            user=actor, status="active", role="administrateur", team__organisation=actor.organisation
        ).values_list("team_id", flat=True)
    )
    ids.update(actor.created_teams.filter(organisation=actor.organisation).values_list("id", flat=True))
    return ids


def get_scoped_history(*, actor):
    """Historique global exportable, scopé selon le rang de `actor` (session
    du 2026-09-29, remontée directe — voir CLAUDE.md > "Roadmap macro") :

    - **Admin d'organisation ou de plateforme** : tout l'historique de
      l'organisation.
    - **Administrateur d'un groupe** (sans être admin d'organisation) :
      l'historique des projets rattachés à ce groupe (`Project.team`) et des
      incidents de ce groupe (`team` est dénormalisé directement sur la
      ligne d'audit — couvre aussi les incidents de la boîte de réception,
      jamais rattachés à un projet).
    - **Tout le monde d'autre** : ses propres actions, plus l'historique
      complet des projets dont il est chef de projet.

    Priorité descendante — un admin d'organisation qui est aussi chef de
    projet ou admin de groupe voit tout via la première branche, les autres
    ne s'appliquent pas en plus."""
    base = AuditLogEntry.objects.filter(organisation=actor.organisation)

    if is_organisation_admin(actor, actor.organisation):
        scoped = base
    else:
        managed_team_ids = _teams_managed_by(actor)
        if managed_team_ids:
            scoped = base.filter(Q(team_id__in=managed_team_ids) | Q(project__team_id__in=managed_team_ids))
        else:
            managed_project_ids = set(
                ProjectMembership.objects.filter(
                    user=actor, status="active", role="chef_de_projet"
                ).values_list("project_id", flat=True)
            )
            scoped = base.filter(Q(actor=actor) | Q(project_id__in=managed_project_ids))

    # Tâches personnelles (session du 2026-10-19) : privées à leur
    # propriétaire, y compris face à un admin d'organisation — seules ses
    # propres lignes restent dans son export.
    scoped = scoped.exclude(Q(is_private=True) & ~Q(actor=actor))

    return scoped.select_related("actor", "project", "team").order_by("-created_at")


# --- Phases personnalisées du projet (session du 2026-11-16) ---------------

MAX_PROJECT_PHASES = 20
MAX_PHASE_NAME_LENGTH = 80


def active_phases(project):
    """Phases actives dans l'ordre de leurs échéances. Lit le préchargement
    `_active_phases` de la liste des projets quand il existe."""
    if hasattr(project, "_active_phases"):
        return list(project._active_phases)
    return list(ProjectPhase.objects.filter(project=project).order_by("due_date", "created_at"))


def project_start_date(project):
    """Début du projet : `start_date` saisi, sinon le jour de sa création."""
    if project.start_date:
        return project.start_date
    return timezone.localtime(project.created_at).date() if project.created_at else None


def phase_periods(project, phases=None):
    """`[{id, name, start_date, due_date}]` : chaque phase commence le
    lendemain de l'échéance de la précédente, la première au début du projet
    (ou à sa propre échéance si ce début est plus tardif)."""
    phases = active_phases(project) if phases is None else phases
    created = project_start_date(project)
    periods = []
    previous_due = None
    for phase in phases:
        start = previous_due + timedelta(days=1) if previous_due else (created or phase.due_date)
        if start > phase.due_date:
            start = phase.due_date
        periods.append({"id": str(phase.id), "name": phase.name, "start_date": start, "due_date": phase.due_date})
        previous_due = phase.due_date
    return periods


def current_phase(project, phases=None, today=None):
    """Phase dont la période contient aujourd'hui ; après la dernière
    échéance, la dernière phase reste affichée (le projet n'en a pas d'autre)."""
    periods = phase_periods(project, phases)
    if not periods:
        return None
    today = today or timezone.localdate()
    for period in periods:
        if period["start_date"] <= today <= period["due_date"]:
            return period
    return periods[-1] if today > periods[-1]["due_date"] else periods[0]


_UNSET = object()


def save_project_phases(*, actor, project, phases, start_date=_UNSET):
    """Remplace la liste des phases par celle saisie dans Planification
    (chef de projet). `phases` : `[{id?, name, due_date}]`. Une phase connue
    est mise à jour, une nouvelle créée, une absente archivée (jamais
    supprimée). Les phases sont rangées par échéance ; deux phases ne
    peuvent pas avoir la même échéance. `start_date` (facultatif) : début de
    la première phase ; `None` revient à la date de création, absent ne
    change rien."""
    _ensure_can_edit_details(actor, project)
    if len(phases) > MAX_PROJECT_PHASES:
        raise ProjectValidationError(f"{MAX_PROJECT_PHASES} phases au maximum.")

    cleaned = []
    for raw in phases:
        name = " ".join(str(raw.get("name") or "").split())
        if not name:
            raise ProjectValidationError("Chaque phase doit avoir un nom.")
        if len(name) > MAX_PHASE_NAME_LENGTH:
            raise ProjectValidationError(f"« {name[:30]}… » dépasse {MAX_PHASE_NAME_LENGTH} caractères.")
        due_date = raw.get("due_date")
        if due_date is None:
            raise ProjectValidationError(f"La phase « {name} » n'a pas d'échéance.")
        cleaned.append({"id": str(raw["id"]) if raw.get("id") else None, "name": name, "due_date": due_date})

    dates = [item["due_date"] for item in cleaned]
    if len(set(dates)) != len(dates):
        raise ProjectValidationError("Deux phases ne peuvent pas avoir la même échéance.")

    if start_date is not _UNSET and start_date is not None and dates and start_date > min(dates):
        raise ProjectValidationError("Le début de la première phase doit précéder son échéance.")

    existing = {str(phase.id): phase for phase in ProjectPhase.objects.filter(project=project)}
    unknown = [item["id"] for item in cleaned if item["id"] and item["id"] not in existing]
    if unknown:
        raise ProjectValidationError("Phase inconnue pour ce projet.")

    kept = set()
    for item in cleaned:
        phase = existing.get(item["id"]) if item["id"] else None
        if phase is None:
            phase = ProjectPhase.objects.create(project=project, name=item["name"], due_date=item["due_date"])
        elif phase.name != item["name"] or phase.due_date != item["due_date"]:
            phase.name = item["name"]
            phase.due_date = item["due_date"]
            phase.save(update_fields=["name", "due_date", "updated_at"])
        kept.add(str(phase.id))
    for phase_id, phase in existing.items():
        if phase_id not in kept:
            phase.status = "archived"
            phase.save(update_fields=["status", "updated_at"])

    if start_date is not _UNSET and start_date != project.start_date:
        project.start_date = start_date
        project.save(update_fields=["start_date", "updated_at"])

    summary = ", ".join(f"{item['name']} ({item['due_date']:%d/%m/%Y})" for item in sorted(cleaned, key=lambda i: i["due_date"]))
    start = project_start_date(project)
    record_event(
        project,
        actor=actor,
        verb="phases_updated",
        description=f"Phases du projet (début le {start:%d/%m/%Y}) : {summary or 'aucune'}" if start else f"Phases du projet : {summary or 'aucune'}",
        project=project,
    )
    return active_phases(project)


# --- Jalons du projet (session du 2026-12-01) -------------------------------

MAX_PROJECT_MILESTONES = 30
MAX_MILESTONE_NAME_LENGTH = 80


def active_milestones(project):
    """Jalons actifs par date. Lit le préchargement `_active_milestones` de la
    liste des projets quand il existe."""
    if hasattr(project, "_active_milestones"):
        return list(project._active_milestones)
    return list(ProjectMilestone.objects.filter(project=project).order_by("date", "created_at"))


def save_project_milestones(*, actor, project, milestones):
    """Remplace la liste des jalons (chef de projet), même principe que les
    phases : `[{id?, name, date}]`, un jalon absent est archivé (jamais
    supprimé). Deux jalons peuvent tomber le même jour."""
    _ensure_can_edit_details(actor, project)
    if len(milestones) > MAX_PROJECT_MILESTONES:
        raise ProjectValidationError(f"{MAX_PROJECT_MILESTONES} jalons au maximum.")

    cleaned = []
    for raw in milestones:
        name = " ".join(str(raw.get("name") or "").split())
        if not name:
            raise ProjectValidationError("Chaque jalon doit avoir un nom.")
        if len(name) > MAX_MILESTONE_NAME_LENGTH:
            raise ProjectValidationError(f"« {name[:30]}… » dépasse {MAX_MILESTONE_NAME_LENGTH} caractères.")
        date = raw.get("date")
        if date is None:
            raise ProjectValidationError(f"Le jalon « {name} » n'a pas de date.")
        cleaned.append({"id": str(raw["id"]) if raw.get("id") else None, "name": name, "date": date})

    existing = {str(milestone.id): milestone for milestone in ProjectMilestone.objects.filter(project=project)}
    if any(item["id"] and item["id"] not in existing for item in cleaned):
        raise ProjectValidationError("Jalon inconnu pour ce projet.")

    kept = set()
    for item in cleaned:
        milestone = existing.get(item["id"]) if item["id"] else None
        if milestone is None:
            milestone = ProjectMilestone.objects.create(project=project, name=item["name"], date=item["date"])
        elif milestone.name != item["name"] or milestone.date != item["date"]:
            milestone.name = item["name"]
            milestone.date = item["date"]
            milestone.save(update_fields=["name", "date", "updated_at"])
        kept.add(str(milestone.id))
    for milestone_id, milestone in existing.items():
        if milestone_id not in kept:
            milestone.status = "archived"
            milestone.save(update_fields=["status", "updated_at"])

    summary = ", ".join(f"{item['name']} ({item['date']:%d/%m/%Y})" for item in sorted(cleaned, key=lambda i: i["date"]))
    record_event(
        project,
        actor=actor,
        verb="milestones_updated",
        description=f"Jalons du projet : {summary or 'aucun'}",
        project=project,
    )
    return active_milestones(project)
