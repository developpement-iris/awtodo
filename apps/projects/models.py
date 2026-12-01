from django.conf import settings
from django.db import models

from apps.accounts.models import default_organisation_id
from apps.common.choices import PRIORITY_CHOICES
from apps.common.models import StatusLifecycleModel, TimeStampedModel, UUIDModel


class Project(UUIDModel, TimeStampedModel, StatusLifecycleModel):
    TYPE_CHOICES = [
        ("individuel", "Individuel"),
        ("collaboratif", "Collaboratif"),
    ]
    STATUS_CHOICES = [
        ("actif", "Actif"),
        ("cloture", "Clôturé"),
    ]
    ACTIVE_STATUSES = frozenset({"actif"})
    # Phase d'avancement (session du 2026-11-03) — axe distinct de `status`
    # (cycle de vie actif/clôturé, qui porte la règle "aucune suppression
    # physique") : un projet actif peut être à n'importe quelle phase. Choix
    # libre, aucune transition imposée. `null` = non renseignée (projets
    # existants, ou création sans choix).
    PHASE_CHOICES = [
        ("a_l_etude", "À l'étude"),
        ("en_ecriture", "En écriture"),
        ("developpement", "Développement"),
        ("livraison", "Livraison"),
    ]

    # Image d'illustration (session du 2026-11-03) — choisie dans une
    # bibliothèque d'images livrée avec le frontend (`frontend/public/covers/`),
    # en attendant un vrai stockage de fichiers (bloqué avant l'infra AWS).
    # Seule la clé est stockée ; vide = couverture générée (monogramme).
    # Ajouter une image = déposer le fichier + ajouter sa clé ici et dans
    # `frontend/src/lib/projectCovers.ts`.
    COVER_IMAGE_CHOICES = [
        ("refonte-site-web", "Site web"),
        ("application-mobile", "Application mobile"),
        ("identite-de-marque", "Identité de marque"),
        ("campagne-lancement", "Campagne"),
        ("portail-client", "Portail client"),
        ("dashboard-analytics", "Tableau de bord"),
        # Image importée par le chef de projet (`ProjectCoverUpload`) — posée
        # uniquement par `upload_project_cover`, jamais choisie directement.
        ("upload", "Image importée"),
    ]

    name = models.CharField(max_length=200)
    cover_image = models.CharField(max_length=40, choices=COVER_IMAGE_CHOICES, blank=True, default="")
    description = models.TextField(blank=True, default="")
    project_type = models.CharField(max_length=20, choices=TYPE_CHOICES, default="collaboratif")
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="actif")
    phase = models.CharField(max_length=20, choices=PHASE_CHOICES, null=True, blank=True)
    deadline = models.DateField(null=True, blank=True)
    # Début réel du projet (session du 2026-12-01) : début de la première
    # phase et de la barre sur la feuille de route. Vide = date de création.
    start_date = models.DateField(null=True, blank=True)
    # "Déjà en production" : le projet suit quelque chose de déjà en ligne
    # (maintenance / évolutions), il n'a pas de date de livraison cible.
    # Incompatible avec `deadline` (validé dans `create_project` et
    # `update_project_details`).
    already_in_production = models.BooleanField(default=False)
    priority = models.CharField(max_length=20, choices=PRIORITY_CHOICES, null=True, blank=True)
    # Catégorisation pour la feuille de route (session du 2026-11-14) — saisie
    # assistée par le chef de projet : il choisit une valeur déjà utilisée
    # dans l'organisation ou en crée une. Pas de table de référence : la
    # liste se construit au fil des projets (voir `get_project_categories`),
    # les quasi-doublons (casse, accents) sont ramenés à l'orthographe déjà
    # en place par `update_project_details`.
    domain = models.CharField(max_length=80, blank=True, default="")
    services = models.JSONField(default=list, blank=True)
    team = models.ForeignKey(
        "accounts.Team", null=True, blank=True, on_delete=models.PROTECT, related_name="projects"
    )
    organisation = models.ForeignKey(
        "accounts.Organisation", on_delete=models.PROTECT, related_name="projects", default=default_organisation_id
    )

    # Bloc-notes : markdown, texte entièrement libre, aucune structure
    # imposée (voir CLAUDE.md > "Projets — Hub complet"). Pas d'historique de
    # versions — le contenu s'écrase à l'édition. Le cahier des charges, lui,
    # est structuré en sous-sections — voir `SpecSection` ci-dessous.
    notepad_content = models.TextField(blank=True, default="")
    notepad_updated_at = models.DateTimeField(null=True, blank=True)
    # Horodatage de la dernière image importée : sert de clé de cache au
    # frontend (l'image elle-même n'est jamais dans la liste des projets).
    cover_updated_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        default_manager_name = "all_objects"
        base_manager_name = "all_objects"

    def __str__(self):
        return self.name


class SpecSection(UUIDModel, TimeStampedModel):
    """Sous-section du "cahier des charges" d'un projet (voir CLAUDE.md >
    "Projets — Hub complet"). Liste fixe de 12 clés (choices Django, pas de
    taxonomie personnalisable par projet — cohérent avec la philosophie v1
    "choices figées plutôt que sur-ingénierie"). `is_active` = cochée dans le
    "sommaire" affiché à gauche de l'onglet ; décocher une section ne vide
    pas son `content` (l'utilisateur peut la re-cocher plus tard sans perdre
    ce qu'il avait écrit).

    Pas de `StatusLifecycleModel` ici : ce n'est pas une entité métier avec
    un cycle de vie propre (comme une tâche ou un incident), juste une
    subdivision structurelle de `Project` — une ligne par
    (project, section_key), créée à la demande (`get_or_create`) et jamais
    supprimée en pratique, cohérent avec la règle transverse "aucune
    suppression physique" sans le formalisme complet du soft-delete."""

    SECTION_CHOICES = [
        ("contexte", "Contexte"),
        ("objectifs", "Objectifs"),
        ("besoin", "Besoin"),
        ("perimetre", "Périmètre"),
        ("exigences_fonctionnelles", "Exigences fonctionnelles"),
        ("exigences_techniques", "Exigences techniques"),
        ("contraintes", "Contraintes"),
        ("livrables", "Livrables"),
        ("planning", "Planning"),
        ("budget", "Budget"),
        ("organisation", "Organisation"),
        ("annexes", "Annexes"),
    ]

    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="spec_sections")
    section_key = models.CharField(max_length=40, choices=SECTION_CHOICES)
    is_active = models.BooleanField(default=False)
    content = models.TextField(blank=True, default="")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["project", "section_key"], name="uniq_project_spec_section"),
        ]

    def __str__(self):
        return f"{self.project} — {self.get_section_key_display()}"


class ProjectCoverUpload(UUIDModel, TimeStampedModel):
    """Image d'illustration importée pour un projet (session du 2026-11-03),
    stockée en base faute de stockage de fichiers avant l'infra AWS (même
    principe que les images des pages de documentation). Le navigateur la
    compresse avant envoi (WebP ~960px), plafond serveur
    `MAX_COVER_UPLOAD_BYTES`. Une seule ligne par projet, **écrasée** à
    chaque nouvel import (jamais supprimée) : revenir à une image de la
    bibliothèque ne fait que changer `Project.cover_image`. Table séparée
    pour que les octets ne soient jamais chargés avec la liste des projets."""

    project = models.OneToOneField(Project, on_delete=models.PROTECT, related_name="cover_upload")
    data = models.BinaryField()
    content_type = models.CharField(max_length=40)
    size = models.PositiveIntegerField()
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    def __str__(self):
        return f"Couverture de {self.project}"


class ProjectVersion(UUIDModel, TimeStampedModel):
    """Voir docs/modeles-et-api.md > "ProjectVersion". Une seule version
    courante à la fois par projet (`is_current`) — pas de statut actif/terminal
    à gérer ici, une version n'est jamais "terminée", juste remplacée comme
    courante par la suivante. Pas de `StatusLifecycleModel` : aucune version
    n'est jamais supprimée ni archivée, cohérent avec la règle transverse."""

    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="versions")
    label = models.CharField(max_length=100)
    is_current = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_project_versions",
    )

    class Meta:
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["project"],
                condition=models.Q(is_current=True),
                name="uniq_current_version_per_project",
            ),
        ]


class ProjectPhase(UUIDModel, TimeStampedModel, StatusLifecycleModel):
    """Phase personnalisée d'un projet (session du 2026-11-16), saisie par le
    chef de projet dans l'onglet Administration et dessinée sur le Gantt.

    Seule l'échéance est saisie : une phase commence le lendemain de l'échéance
    de la précédente, la première au début du projet (`Project.start_date`, ou
    sa création à défaut ; calculé, jamais stocké). Les phases se suivent donc sans se chevaucher, dans l'ordre de
    leurs échéances. La « phase actuelle » d'un projet est celle dont la
    période contient aujourd'hui ; `Project.phase` (4 valeurs fixes) ne sert
    plus qu'aux projets sans phase. Retirer une phase l'archive."""

    STATUS_CHOICES = [("active", "Active"), ("archived", "Archivée")]
    ACTIVE_STATUSES = frozenset({"active"})

    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="phases")
    name = models.CharField(max_length=80)
    due_date = models.DateField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="active")

    class Meta:
        default_manager_name = "all_objects"
        base_manager_name = "all_objects"
        ordering = ["due_date", "created_at"]

    def __str__(self):
        return f"{self.project} — {self.name}"


class ProjectMilestone(UUIDModel, TimeStampedModel, StatusLifecycleModel):
    """Jalon d'un projet (session du 2026-12-01) : une date clé nommée, saisie
    par le chef de projet dans l'onglet Planification et marquée sur la
    feuille de route. Retirer un jalon l'archive."""

    STATUS_CHOICES = [("active", "Actif"), ("archived", "Archivé")]
    ACTIVE_STATUSES = frozenset({"active"})

    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="milestones")
    name = models.CharField(max_length=80)
    date = models.DateField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="active")

    class Meta:
        default_manager_name = "all_objects"
        base_manager_name = "all_objects"
        ordering = ["date", "created_at"]

    def __str__(self):
        return f"{self.project} — {self.name}"


class ProjectMembership(UUIDModel, TimeStampedModel, StatusLifecycleModel):
    ROLE_CHOICES = [
        ("chef_de_projet", "Chef de projet"),
        ("membre", "Membre"),
        # Lecture seule (session du 2026-09-10) : voit le projet, ses tâches et
        # son cahier des charges / bloc-notes, ne peut rien créer/modifier/
        # commenter/actionner et n'a accès ni au budget, ni aux incidents, ni
        # au planning, ni aux statistiques. Voir docs/organisation-et-comptes.md
        # > "Rôle Lecteur".
        ("lecteur", "Lecteur"),
    ]
    # Rôles qui peuvent agir sur le projet (exclut `lecteur`) — source de
    # vérité unique, utilisée par `apps.projects.services` (contributor_projects,
    # is_project_contributor) et réexportée aux apps qui en dépendent.
    CONTRIBUTOR_ROLES = frozenset({"chef_de_projet", "membre"})
    STATUS_CHOICES = [
        ("active", "Active"),
        ("removed", "Retirée"),
    ]
    ACTIVE_STATUSES = frozenset({"active"})

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="project_memberships"
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="active")

    class Meta:
        default_manager_name = "all_objects"
        base_manager_name = "all_objects"
        constraints = [
            models.UniqueConstraint(
                fields=["project", "user", "role"],
                condition=models.Q(status="active"),
                name="uniq_active_project_user_role",
            ),
        ]

    def __str__(self):
        return f"{self.user} — {self.project} ({self.role})"
