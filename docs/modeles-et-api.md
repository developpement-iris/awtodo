# Awtodo — Modèles fonctionnels & API

Détail des modèles de données et des endpoints. Référencé depuis CLAUDE.md — lire seulement les sections pertinentes à la tâche en cours, pas le fichier entier par défaut.

## Modèles fonctionnels clés (première ébauche)

### Project
- Nom, description, type (`individuel` / `collaboratif`)
- **Statut : `actif` / `clôturé` (implémenté — session du 06/08/2026).** Remplace le placeholder `actif`/`archivé` jamais construit côté UI jusqu'ici — `clôturé` est le terme métier retenu (action délibérée d'un chef de projet marquant le projet comme terminé), pas un renommage cosmétique. Toujours aucune suppression physique : un projet clôturé reste consultable, avec ses tâches/versions/historique intacts.
- Catégorisation : deadline et/ou priorité pour la roadmap
- **`already_in_production`** (booléen, défaut `False`, choisi à la création — session du 2026-09-10) : le projet suit quelque chose de déjà en ligne (maintenance/évolutions), **pas de date de livraison cible**. Incompatible avec `deadline` (`create_project` rejette les deux à la fois). Modifiable après coup depuis l'onglet Administration (session du 2026-11-03, voir `update-details` plus bas) ; cocher la case efface une échéance existante.
- **`cover_image`** (session du 2026-11-03) : clé d'une image de la bibliothèque livrée avec le frontend (`COVER_IMAGE_CHOICES` : `refonte-site-web`, `application-mobile`, `identite-de-marque`, `campagne-lancement`, `portail-client`, `dashboard-analytics`), vide par défaut = couverture à initiales. Réglable à la création et via `update-details`. Pas d'upload (aucun stockage de fichiers avant l'infra AWS).
- **Image importée** (session du 2026-11-03, suite) : `cover_image = "upload"` + modèle `ProjectCoverUpload` (OneToOne, `data` binaire, `content_type`, `size`, `uploaded_by`) — **stockée en base Postgres** faute de stockage de fichiers avant AWS (Render = disque éphémère ; Supabase Storage aurait demandé `django-storages`/`boto3`, interdits). Le navigateur compresse avant envoi (`lib/imageCompress.ts` : WebP, 960×640 max, ≤ 200 Ko visé, ~25–80 Ko en pratique) ; plafond serveur `MAX_COVER_UPLOAD_BYTES` = 300 Ko, refusé avant lecture. Format détecté **aux octets** (WebP/JPEG/PNG), jamais d'après le type annoncé ; renvoyé tel quel avec `X-Content-Type-Options: nosniff`. Une ligne par projet, **écrasée** à chaque import (jamais supprimée) ; revenir à la bibliothèque ne change que `cover_image` (l'image reste resélectionnable). `Project.cover_updated_at` = clé de cache côté front ; les octets ne sont **jamais** chargés avec la liste. Endpoints : `GET /api/v1/projects/{id}/cover/` (membre du projet, 404 sans image active) et `POST` multipart `file` (chef de projet, `can_edit_details`). Le front lit l'image via `authFetch` → URL locale en cache (`getProjectCoverUrl`), une balise `<img>` n'envoyant pas le jeton. « upload » refusé en choix direct à la création, accepté dans `update-details` seulement si une image existe. Ordre de grandeur : 200 projets illustrés ≈ 12 Mo sur 500 Mo de base gratuite Supabase — à couper si saturation (décision utilisateur).
- **`phase`** (session du 2026-11-03) : phase d'avancement — `a_l_etude` (À l'étude) / `en_ecriture` (En écriture) / `developpement` (Développement) / `livraison` (Livraison), nullable (= non renseignée, valeur des projets existants). **Axe distinct de `status`** (actif/clôturé, cycle de vie soumis à la règle « aucune suppression physique ») : choix libre, aucune transition imposée, sans lien avec la clôture. Réglable à la création et dans l'onglet Administration. Affichée en badge **neutre + icône** (pas de tone dédié, pour ne pas ouvrir un nouvel axe de couleur — `lib/badges.ts::projectPhaseIcon`).
- **`team`** (FK vers `Team`/Groupe) : obligatoire si `collaboratif`, interdit (null) si `individuel` — voir section "Groupes"

### ProjectMembership
- Utilisateur × Projet × Rôle
- Rôles possibles : `chef_de_projet`, `membre`, `lecteur` (lecture seule — session du 2026-09-10, voir `docs/organisation-et-comptes.md` > "Rôle Lecteur")
- **Sur un projet `individuel` (session du 2026-09-11) : `lecteur` est le seul rôle attribuable** au-delà du chef de projet (le créateur) — voir `docs/organisation-et-comptes.md` > "Restriction de rôle sur un projet individuel + conversion en collaboratif"
- **Un projet peut avoir plusieurs chefs de projet simultanément**
- **Contrainte (projets collaboratifs uniquement) :** l'utilisateur doit déjà être membre du `Team`/Groupe attribué au projet — voir section "Groupes"

### ProjectVersion (implémenté — session du 06/08/2026)

**Statut : implémenté.** Un projet peut avoir plusieurs versions (ex. "v1.0", "Sprint 3" — libellé libre, pas de format imposé). Une tâche s'attribue toujours à la **version courante** du projet au moment de sa création.

- `project` (FK), `label` (texte libre), `is_current` (booléen), `created_at`, `created_by` (FK `User`).
- **Une seule version courante à la fois par projet.** Créer une nouvelle version la fait automatiquement devenir la courante (bascule la précédente) — pas de toggle manuel séparé, l'action "créer une version" et "en faire la courante" sont la même action.
- **Création réservée aux chefs de projet** du projet concerné.
- **Migration de données :** chaque `Project` existant reçoit une version initiale (`label="v1"`, `is_current=True`) créée automatiquement, et toutes ses `Task` existantes y sont rattachées rétroactivement.
- **Sélecteur de version** dans l'onglet Tâches (Kanban et Roadmap partagent le même sélecteur) : la version courante est affichée par défaut ; consulter une version passée est possible mais **informationnel** — la création de nouvelles tâches cible toujours la version courante, quelle que soit la version actuellement affichée à l'écran (évite la confusion "je crée une tâche en regardant une vieille version").
- **Jamais de suppression de version** — cohérent avec la règle transverse.

### Task
- Projet parent — **optionnel depuis le 2026-10-19** (voir "Tâches personnelles" ci-dessous)
- **Version du projet** (FK `ProjectVersion`, voir ci-dessus) — attribuée automatiquement à la version courante du projet au moment de la création, jamais choisie manuellement.
- Titre, description
- **Type** *(historique — personnalisable depuis le 2026-10-09, voir "Types de tâche personnalisables" ci-dessous)* : `CORRECTION` / `AJOUT` / `ÉVOLUTION` / `TEST` (ajouté session du 2026-09-10)

### Tâches personnelles — sans projet (session du 2026-10-19)

Demande directe : « pouvoir créer des tâches qui n'appartiennent à aucun projet ». Cadrage via `AskUserQuestion` : **tâche perso privée**, **types par défaut**, **jamais rattachée à un projet ensuite**.

- `Task.project` et `Task.version` deviennent nullables ; nouveau `Task.owner` (FK `User`, renseigné **uniquement** pour une tâche personnelle — une tâche de projet relève toujours des rôles `ProjectMembership`). Migration `tasks.0012_personal_tasks`.
- **Création** : `POST /api/v1/tasks/` sans `project` (ou `project: null`). `create_task` délègue à `_create_personal_task` : `owner = assignee = créateur`, statut directement `assignee` (pas de validation). Un `assignee` différent du créateur → 400. Un compte de service (clé API) doit toujours fournir un projet → 400.
- **Types** : seulement les 4 types par défaut (`DEFAULT_TASK_TYPES`), non personnalisables — `_ensure_valid_task_type(None, key)` / `resolve_task_type(None, key)`.
- **Permissions** : le propriétaire tient à la fois le rôle de membre et celui de chef de projet (`_require_task_member` / `_require_task_manager` / `_is_task_manager` aiguillent selon `task.project_id`) — renommer, éditer, échéance, type/priorité, démarrer, clôturer, annuler/réactiver, commenter. **Personne d'autre**, aucun flag `can_*` vrai pour un tiers. `assign` toujours refusé (pas d'autre personne à qui la confier) ; `validate`/`reject`/`claim` inatteignables par construction (statut jamais `en_attente_validation`/`disponible`).
- **Visibilité** : `TaskViewSet.get_queryset` = tâches des projets accessibles **+** tâches personnelles de l'utilisateur lui-même ; jamais celles des autres (404 en détail). Nouveau filtre `?personal=true`. Exclues de la fiche « charge de travail » d'un membre vue par un admin (`get_assigned_tasks_for_admin`).
- **Hors projet, donc naturellement absentes** : statistiques projet/globales et Dashboard (filtrés par projet), file « À documenter » (garde explicite dans `apps.documentation.signals`), historique d'un projet.
- **Export d'historique** (retour direct, même session) : les lignes d'audit d'une tâche personnelle sont marquées `AuditLogEntry.is_private` (nouveau champ, migration `common.0003`, posé via `record_changes`/`record_event(private=True)`) et `get_scoped_history` les exclut **sauf pour leur propre auteur** — un admin d'organisation ne les voit plus. Drapeau générique dans `apps.common` plutôt qu'un filtre sur `Task` : `apps.projects` (où vit l'export) ne peut pas importer `apps.tasks`.
- **Planning** : planifiable comme toute tâche assignée (`_ensure_can_schedule` ne vérifie l'appartenance au projet que s'il y en a un) ; groupe « Tâches personnelles » en tête du panneau « À planifier ».
- **Frontend** : bouton « Nouvelle tâche » sur l'écran Tâches global (`TasksListPage`), le sélecteur de projet propose « Aucun — tâche personnelle » (par défaut) ; colonne Projet = « Personnelle ». Constructeur de payload partagé `features/tasks/taskCreatePayload.ts` (aussi utilisé par le Kanban). `useTaskTypes(PERSONAL_SCOPE)` renvoie les types par défaut sans requête.

### Types de tâche personnalisables (session du 2026-10-09)

Demande directe : « un groupe développement utiliserait des tâches "développement"/"déploiement"… tandis qu'un autre groupe "réflexion"/"étude" ». Lève le point "Personnalisation avancée des statuts/types" de "Hors périmètre v1" (CLAUDE.md), **pour le type seulement** — statuts et priorités restent figés.

- **Modèle `apps.tasks.models.TaskType`** (`StatusLifecycleModel`, `active`/`archived`) : `key` (figée à la création, slug du libellé, dédoublonnée `_2`, `_3`…), `label` (renommable, unique par portée sans tenir compte de la casse), `icon` (liste courte de 14 clés, `TaskType.ICON_CHOICES`, **pas de couleur** — une couleur = un axe), `position`.
- **Portée** : `team` (types partagés par tous les projets du groupe) **ou** `project` (projet sans groupe, typiquement individuel) — exactement l'un des deux, garanti par le service. `task_type_scope(project)` = `project.team` s'il existe, sinon le projet.
- **`Task.task_type` reste une clé texte** (plus de `choices`), pas une FK : l'API ouverte reste rétrocompatible (QWEASE/Power Automate envoient toujours `"correction"`). Validée à la création et au changement de type contre les types **actifs** de la portée (`_ensure_valid_task_type`, 400 sinon).
- **Types par défaut** : `correction`/`ajout`/`evolution`/`test` créés pour chaque nouveau groupe et chaque nouveau projet sans groupe (`apps/tasks/receivers.py`, `post_save` de `Team`/`Project`) ; migration `tasks.0011` les a créés pour l'existant — les tâches déjà en base n'ont pas bougé.
- **Archivage** : un type archivé n'est plus proposé mais les tâches qui le portent gardent leur libellé/icône. Le dernier type actif d'une portée ne s'archive pas. Restauration possible.
- **Conversion individuel → collaboratif** : le projet passe sur les types du groupe ; ses anciennes tâches gardent leur clé — libellé résolu depuis le groupe, sinon depuis les anciens types propres au projet (toujours en base, consultés en repli), sinon les valeurs par défaut, sinon la clé brute. Ces anciens types ne sont plus proposés à la création : à recréer dans le groupe (même libellé = même clé, les anciennes tâches s'y raccrochent). Le frontend vide son cache de types après la conversion (`invalidateTaskTypes`).
- **Droits** : groupe → administrateur du groupe (`can_manage_team`) **et** capacité `manage_task_types` d'un profil de droits (demande explicite : « administrateur de groupe mais on conditionnera ça à un droit ») ; un admin d'organisation/de plateforme passe toujours. Projet sans groupe → son chef de projet. Lecture : membres du groupe / du projet.
- **Sérialisation** : `TaskSerializer.task_type_display` et nouveau `task_type_icon` résolus par `resolve_task_type` avec un cache dans le contexte du serializer (une requête par portée distincte dans une liste, pas une par tâche).
- **Statistiques** : `type_breakdown` est désormais indexé par **libellé** (agrégé sur les portées), plus par clé, et ne liste que les types effectivement présents.
- **API** (`/api/v1/tasks/types/`, enregistré avant la route de détail des tâches) :
  - `GET ?project=<id>` ou `?team=<id>` (+ `include_archived=1`) → `{scope: {kind, id, name}, can_manage, types: [...]}` — un `project` rattaché à un groupe renvoie les types du groupe.
  - `POST` `{project|team, label, icon}` · `PATCH /{id}/` `{label?, icon?}` · `POST /{id}/archive/` · `POST /{id}/restore/`.
- **Frontend** : `components/TaskTypesEditor.tsx` (liste éditable, sélecteur d'icône, archivés repliés), monté dans Administration > Groupes (replié par défaut dans chaque carte) et dans l'onglet Administration d'un projet sans groupe. `hooks/useTaskTypes.ts` (cache par projet, vidé par l'éditeur) alimente les sélecteurs de type de `TaskCreateDialog`/`TaskAccordion`/`TaskDrawer` ; `TypeBadge` prend l'`icon` renvoyée par l'API au lieu d'une table figée.
- **Priorité** : niveau configurable (basse/moyenne/haute/critique — à affiner)
- Deadline optionnelle
- Assigné à (utilisateur)
- **Temps passé** : champ numérique simple, saisi manuellement à la clôture de la tâche (pas de pointage par session en v1)
- **Origine** : création manuelle (chef de projet ou membre) ou création automatique via API (ticketing)
- Référence externe (ID du ticket d'origine si applicable)
- **Statut** — voir cycle de vie détaillé ci-dessous

### Cycle de vie du statut d'une tâche

Trois flux de création possibles, chacun aboutissant à un statut initial différent :

| Créateur | Action | Statut résultant |
|---|---|---|
| Chef de projet | Crée + attribue directement à un membre | `assignée` |
| Chef de projet | Crée sans attribuer | `disponible` |
| Membre / développeur | Crée une tâche | `en_attente_validation` |
| N'importe qui | Crée une tâche sur un projet **`individuel`** sans assigné explicite (session du 2026-09-10) | `assignée` au créateur — une seule personne travaille sur un projet individuel, toute tâche lui revient. Un assigné fourni explicitement via l'API est respecté ; le reste des règles ci-dessus s'applique ensuite (le créateur d'un projet individuel est chef de projet). |

Transitions :

```
en_attente_validation
   ↓ validation par un chef de projet     ↓ rejet par un chef de projet
disponible / assignée                     rejetée  (conservée, jamais supprimée, motif de rejet à prévoir)
   ↓ (auto-attribution libre par un membre, OU attribution directe par un chef)
assignée
   ↓
en_cours
   ↓ (le membre marque la tâche comme faite)
archivée  (jamais supprimée — historique permanent, base des statistiques)
```

Points importants sur ce cycle :
- La pool `disponible` est **auto-assignable librement par n'importe quel membre du projet**, sans validation supplémentaire (la validation a déjà eu lieu, ou la tâche vient directement d'un chef de projet).
- La validation d'une tâche en `en_attente_validation` doit permettre au chef de projet soit de simplement valider (→ `disponible`), soit de valider ET assigner en une seule action (→ `assignée`).
- Le rejet aboutit toujours à un statut terminal `rejetée`, jamais à une suppression.

### Incident

**Entité séparée du modèle `Task`**, pas un simple type de tâche. Remonté par un utilisateur ou constaté par un développeur après mise en production. Généralement prioritaire sur les tâches d'évolution.

- **Rattachement (implémenté — session du 07/08/2026, assoupli le 2026-09-25) : `project` et/ou `team`, jamais aucun des deux.** Les deux champs sont nullable en base (`null=True, blank=True`) — la règle est service-layer (`create_incident`, `apps/incidents/services.py`), pas une contrainte DB, cohérent avec le pattern déjà en place pour `create_project`. **Assoupli le 2026-09-25** : la règle initiale exigeait un XOR strict ("jamais les deux"), ce qui rejetait à tort un appel qui connaît légitimement les deux à la fois (retour direct en testant le flow ticketing/QWEASE réel : "on peut connaître le groupe ET le projet"). Recevoir les deux n'est plus une erreur — `team` est alors silencieusement ignoré (mis à `None` avant création), `project` prime, cohérent avec le fait qu'un projet collaboratif connaît déjà son groupe via `Project.team`. Aucune vérification de cohérence entre le `team` envoyé et `project.team` (choix délibéré, pas un oubli — voir le service). Motivation d'origine inchangée : l'outil de ticketing externe peut créer un incident sans connaître de projet Awtodo précis, en renseignant seulement le groupe (obligatoire côté outil externe, pas dans le modèle Awtodo) — voir "Boîte de réception des incidents non-affectés" ci-dessous.
- Titre, description
- Priorité
- Statut : `signalé` → `en_cours` → `résolu` → `archivé` (jamais supprimé)
- **`assigned_to`** (implémenté — session du 11/08/2026) : `User` nullable, `on_delete=PROTECT`. N'existait pas avant cette session (voir "Différence volontaire avec les tâches" ci-dessous, nuancée depuis) — sert uniquement de prérequis au changement de priorité, ne restreint aucune des transitions de statut existantes (`start`/`resolve`/`archive` restent ouvertes à tout membre du groupe, inchangé).
- **Écran dédié séparé des tâches** côté frontend — ne pas mélanger les deux dans les mêmes vues/listes, même si le modèle de données peut partager des composants communs (mixins de statut, etc.)
- **`resolution_comment` / `time_spent`** (implémenté — session du 2026-09-14) : `TextField` blank / `DecimalField` nullable (`max_digits=6, decimal_places=2`, mêmes bornes que `Task.time_spent`). Renseignés **obligatoirement** à la résolution (`POST .../resolve/`), capturés dans un petit pop-up frontend (`ResolveIncidentDialog`, même patron que `CompleteDialog` côté tâches) plutôt qu'un commentaire de plus dans le fil (`IncidentComment`, qui reste pour la discussion libre) — affichés ensuite sur l'incident une fois résolu (`IncidentAccordion`). Journalisés dans l'audit log comme tout champ modifié par `record_changes` (3 entrées par résolution : `status`, `resolution_comment`, `time_spent`).

#### Boîte de réception des incidents non-affectés (implémenté — session du 07/08/2026)

Un incident créé avec `team` seul (`project=None`) n'apparaît **jamais** dans la liste "par projet" (`GET /api/v1/incidents/`, scopée par `accessible_projects` — `project__in=...` exclut naturellement les lignes `project=NULL`). Il est visible uniquement via un nouvel endpoint dédié :

- `GET /api/v1/incidents/inbox/` — incidents `project=NULL` dont le `team` fait partie des groupes accessibles à l'acteur (`accessible_inbox_teams`, `apps/incidents/services.py` : admin plateforme voit tout, sinon uniquement les groupes où l'appartenance `TeamMembership` est active — même logique que `accessible_projects`, côté groupe). Réutilise `IncidentFilterSet` pour affiner (ex. `?status=signale`), mais **exclut toujours les statuts terminaux (`annulé`/`archivé`) en amont, indépendamment de ce filtre** (`status__in=Incident.ACTIVE_STATUSES` posé directement sur le queryset — session du 2026-09-25, retour direct : "je peux pas juste mettre une règle sur la boîte de réception qui filtre les statuts annulé ?"). Contrairement à la liste principale (`list()`), où consulter l'historique via un statut explicite reste légitime, un incident non-affecté n'a de sens à figurer dans la boîte de réception que tant qu'il reste à trier — même `?status=annule` explicite ne le fait plus réapparaître. Corrige un bug remonté juste avant (un incident annulé restait affiché après l'action, retiré côté frontend mais pas exclu côté backend par défaut) sans dépendre de la synchronisation du filtre de statut envoyé par le front.
- `POST /api/v1/incidents/{id}/assign-project/` (body `{"project": "<uuid>"}`) — réassigne un incident non-affecté vers un projet : `incident.team` repassé à `None`, `incident.project` renseigné. Autorisation à deux niveaux : membre du groupe source de l'incident (403 sinon), **et** membre du projet de destination (403 sinon — même règle d'appartenance que partout ailleurs dans cette app, `_is_member_via_project` : pour un projet collaboratif, l'appartenance au groupe du projet suffit, pas besoin d'une `ProjectMembership` individuelle). 400 si l'incident avait déjà un projet. Une fois réassigné, l'incident quitte définitivement la boîte de réception (pas de chemin retour — non demandé).
- Nouveau flag `can_assign_project` dans `permissions` (voir "Permissions API — flags calculés" ci-dessous) : vrai seulement pour un incident `team`-only dont l'acteur est membre du groupe. Le flag ne vérifie pas l'appartenance au projet de *destination* (inconnue à ce stade) — c'est la transition elle-même qui la vérifie à la soumission.
- Frontend : section "Boîte de réception" sur l'écran Incidents global (jamais dans l'onglet Incidents d'un projet), visible seulement si l'utilisateur appartient à au moins un groupe et que la boîte n'est pas vide ; colonne "Groupe" (résolue via `team_name`, `SerializerMethodField`) à la place de "Projet". Réassignation depuis le drawer de détail (`IncidentDrawer`) : sélecteur de projet + bouton "Rattacher au projet", sur le même schéma que l'attribution de tâche (`TaskDrawer`, session du 06/08/2026).
- Le formulaire de création manuelle "Signaler un incident" (`IncidentCreateDialog`) reste **project-only**, délibérément — pas de choix de groupe ajouté côté UI. La contrainte de groupe ne s'applique qu'au flux ticketing externe à venir (toujours pas branché, app `integrations`).
- Résout la tension documentée dans "Scoping des listes par appartenance" ci-dessous : les fonctions de garde de `apps/incidents/services.py` (`_ensure_can_start`/`resolve`/`archive`/`comment`/`assign_project`) prennent désormais l'**incident** (`_require_member(actor, incident)`), pas son projet — l'autorisation suit `incident.team` s'il est renseigné, sinon `incident.project` (avec le fallback groupe existant pour les projets collaboratifs). `IncidentViewSet.get_queryset()` distingue `list` (scoping projet uniquement, inchangé) des actions de détail (`retrieve`/`start`/`resolve`/`archive`/`comments`/`assign-project`, qui résolvent aussi les incidents non-affectés pour un membre autorisé de leur groupe — sinon `self.get_object()` 404 systématiquement sur tout incident de la boîte de réception).

**`POST /api/v1/incidents/{id}/reassign-team/` (implémenté — session du 2026-09-25)** : demande directe en testant le flow Power Automate/QWEASE (voir "Synchronisation Outlook" plus haut pour un autre exemple de ce genre de test réel) — "il faut pouvoir changer d'équipe à un incident, au cas où il arriverait dans la mauvaise équipe" (mauvais mappage côté intégration ticketing, ex. `CustomField` mal renseigné). Body `{"team": "<uuid>"}`. Reste dans une boîte de réception (`project` inchangé, `None`), change seulement `team` — distinct de `assign-project`, qui en sort définitivement. Nouvelle garde `_ensure_can_reassign_team` : `_require_member` sur le groupe **source** (même niveau d'autorité que le reste du cycle de vie d'un incident non-affecté — n'importe quel membre, pas réservé à un administrateur), plus une vérification d'appartenance au groupe de **destination** dans `reassign_incident_team` elle-même (même patron à deux niveaux que `assign_incident_to_project`). 400 si l'incident a déjà un projet (n'est plus dans une boîte de réception). Nouveau flag `permissions.can_reassign_team`. Frontend : bloc symétrique au rattachement de projet dans `IncidentAccordion.tsx` (sélecteur de groupe + bouton "Déplacer vers ce groupe"), nouvelle liste `teams` chargée par `IncidentsPage` (`getTeams()`, seulement hors projet scopé).

### BudgetEntry (évolution future — non développée en v1)

Le modèle (temps passé × coût horaire) doit rester prévu structurellement dans le schéma dès le départ, sans être implémenté fonctionnellement en v1.

## API — endpoints de transition de statut (tâches)

**Statut : acté. Complète le cycle de vie déjà documenté dans "Cycle de vie du statut d'une tâche" (section Modèles fonctionnels) — chaque transition devient un endpoint dédié, pas une simple mise à jour de champ.**

| Endpoint | Rôle requis | Effet |
|---|---|---|
| `POST /api/v1/tasks/` | membre du projet | crée la tâche, statut initial déterminé par le rôle du créateur (chef de projet avec assigné → `assignée` ; chef de projet sans assigné → `disponible` ; membre → `en_attente_validation`) |
| `POST /api/v1/tasks/{id}/validate/` | chef de projet | `en_attente_validation` → `disponible` (ou `assignée` si un assigné est fourni dans le body) |
| `POST /api/v1/tasks/{id}/reject/` | chef de projet | `en_attente_validation` → `rejetée`, motif obligatoire |
| `POST /api/v1/tasks/{id}/claim/` | membre du projet | `disponible` → `assignée` (auto-attribution ; échoue si la tâche n'est pas en `disponible`) |
| `POST /api/v1/tasks/{id}/assign/` | chef de projet | attribution manuelle à un membre, peu importe le statut de départ (`disponible` ou réassignation) |
| `POST /api/v1/tasks/{id}/start/` | assigné actuel | `assignée` → `en_cours` |
| `POST /api/v1/tasks/{id}/complete/` | assigné actuel **ou** chef de projet | `en_cours` → `archivée`, avec saisie du temps passé |
| `POST /api/v1/tasks/{id}/rename/` | membre du projet | modifie le titre |
| `POST /api/v1/tasks/{id}/update-description/` (session du 08/08/2026) | membre du projet | modifie la description — même garde que `rename` (`_ensure_can_rename`, flag `can_edit_description` = `can_rename`), vide autorisé |
| `POST /api/v1/tasks/{id}/update-estimated-hours/` | membre du projet | modifie/efface le temps estimé |
| `POST /api/v1/tasks/{id}/update-deadline/` (session du 2026-09-22) | **chef de projet uniquement** | modifie/supprime l'échéance |
| `POST /api/v1/tasks/{id}/cancel/` (session du 2026-09-24) | **chef de projet uniquement** | `disponible`/`assignée`/`en_cours` → `annulée`, motif obligatoire |
| `POST /api/v1/tasks/{id}/reactivate/` (session du 2026-10-08) | **chef de projet uniquement** | `annulée` → `assignée` (si un assigné est déjà renseigné) ou `disponible` sinon — `cancellation_reason` n'est pas effacé, reste l'historique |
| `POST /api/v1/tasks/{id}/update-type/` (session du 2026-10-08) | membre du projet | modifie le type (`correction`/`ajout`/`évolution`/`test`) — même garde que `rename` |
| `POST /api/v1/tasks/{id}/update-priority/` (session du 2026-10-08) | membre du projet | modifie la priorité — même garde que `rename` |

**Règle d'implémentation :** chaque transition est une fonction dans `services.py` (règle déjà actée plus haut dans ce fichier), qui centralise le contrôle de rôle et la validation du statut de départ. Pas de logique de transition dupliquée dans les vues DRF — la vue appelle le service, rien de plus.

**Correction — clôture par un chef de projet (session du 2026-08-06)** : remontée client, `complete_task`/`_ensure_can_complete` réservait la clôture au seul assigné actuel, empêchant un chef de projet de clôturer une tâche qu'il n'avait pas assignée à lui-même. `_ensure_can_complete` autorise désormais l'assigné actuel **ou** un chef de projet du projet (`_is_manager`) — `start` reste, lui, réservé au seul assigné (pas demandé, portée volontairement limitée à `complete`). La réattribution d'une tâche déjà assignée (`assign`, ligne ci-dessus) fonctionnait déjà correctement (`_ensure_can_assign` accepte `disponible` et `assignée` comme statuts de départ) — vérifié, pas de correctif nécessaire sur ce point. Le flag `can_complete` (une seule source de vérité, voir "Permissions API — flags calculés") reflète le changement automatiquement ; aucune modification frontend requise, `TaskDrawer`/`isDropAllowed` lisaient déjà `task.permissions.can_complete` plutôt que de recalculer "assigné == utilisateur courant".

**Correction — interface d'attribution manquante côté frontend (session du 2026-08-06)** : suite au correctif ci-dessus, remontée client complémentaire — l'endpoint `assign` (déjà fonctionnel côté backend, y compris pour réattribuer une tâche déjà assignée) n'avait **aucune interface** côté frontend : ni pour la première attribution manuelle par un chef de projet, ni pour la réattribution. `TaskDrawer` gagne une section "Attribution" : affichage de l'assigné actuel (ou "Non assignée"), et — visible uniquement si `task.permissions.can_assign` est vrai — un sélecteur de membre + bouton "Assigner"/"Réattribuer" (le libellé du bouton dépend de la présence d'un assigné actuel), désactivé si aucune sélection ou si la sélection correspond déjà à l'assigné en cours. `handleAssign` ajouté à `useTaskTransitions` (hook partagé, voir "Vue Roadmap" > précisions) et branché dans les trois consommateurs de `TaskDrawer` (`KanbanBoard`, `RoadmapView`, `TasksListPage`) — chacun fournit sa propre liste `assignableUsers`, scopée aux membres du projet concerné (voir correction suivante, même principe de scoping).

**Correction — liste d'assignation non filtrée par membres du projet (session du 2026-08-06)** : remontée client, `TaskCreateDialog` (formulaire de création de tâche) affichait **tous les utilisateurs de la plateforme** dans le champ "Assigné à", pas seulement les membres du projet concerné — `KanbanBoard` lui passait la liste globale issue de `useCurrentUser()` (utilisée par ailleurs pour le sélecteur de démo utilisateur, pas pertinente ici). Corrigé : `KanbanBoard`/`RoadmapView` dérivent désormais une liste `projectMembers = project.members.map(m => m.user)` (déjà disponible sur l'objet `Project`, aucun nouvel appel API) et la passent à la place — même liste réutilisée pour `assignableUsers` de `TaskDrawer` (correction ci-dessus). Pour `TasksListPage` (vue transverse multi-projets), la liste est recalculée par tâche à l'ouverture du tiroir, à partir du projet correspondant dans `projects` (déjà chargé pour l'affichage de la colonne "Projet").

**Référence externe (ticket) sur `POST /api/v1/tasks/` :** ce champ est **facultatif**. Une tâche créée manuellement (par un chef de projet ou un membre, via le front) n'a pas de référence externe — c'est un cas normal, pas une donnée manquante. Seules les tâches créées automatiquement via l'API ticketing renseignent ce champ.

**`POST /api/v1/tasks/{id}/rename/` (ajouté le 2026-08-04, édition inline) :** ce n'est pas une transition de statut — modifie uniquement le titre, à n'importe quel statut. Rôle requis : membre du projet (pas réservé à l'assigné, un correctif de titre n'a pas besoin d'être gardé aussi étroitement qu'une transition de cycle de vie).

**`POST /api/v1/tasks/{id}/update-deadline/` (implémenté — session du 2026-09-22) :** demande directe, "pouvoir changer/supprimer une date d'échéance sur une tâche, droit propre au rôle chef de projet" — à la différence du titre/description/temps estimé (`_ensure_can_rename`, tout membre du projet), la nouvelle fonction de garde `_ensure_can_edit_deadline` appelle `_require_manager` (même garde que `validate`/`reject`/`assign`) : réservé au chef de projet **de ce projet précis**. `deadline` accepte une chaîne `"YYYY-MM-DD"`, `null`/absent/chaîne vide pour supprimer l'échéance (parsing et validation faits dans le service, pas de serializer dédié — même convention que `update-estimated-hours`), ou une date invalide → 400. Nouveau flag `permissions.can_edit_deadline`. **Frontend** : `TaskAccordion.tsx` (partagé par `TasksListPage`/`TaskCardDialog`) et `TaskDrawer.tsx` (Kanban/Roadmap) gagnent tous deux une section "Échéance" — `DatePickerField` + bouton "Effacer" (le composant n'a pas de clear intégré) si `can_edit_deadline`, sinon texte en lecture seule. `apps/tasks/tests/test_deadline.py` (8 tests, service + API).

**`POST /api/v1/tasks/{id}/cancel/` (implémenté — session du 2026-09-24) :** demande directe, "il faut intégrer la possibilité d'annuler une tâche ou un incident" — investigation préalable a montré qu'aucun des deux modèles n'avait de vraie voie d'abandon depuis un état actif : `rejetée` (`reject_task`) ne s'applique qu'à `en_attente_validation` (refus avant même de démarrer), et `archivée` est en réalité la clôture réussie (posée par `complete_task`, pas une fonction d'archivage distincte). Nouveau statut terminal `annulée` (hors `ACTIVE_STATUSES`, comme `rejetée`/`archivée`), nouveau champ `Task.cancellation_reason` (même patron que `rejection_reason`). Nouvelle garde `_ensure_can_cancel` : même autorité que le rejet (`_require_manager` — chef de projet du projet concerné), applicable uniquement depuis `disponible`/`assignée`/`en_cours` (`en_attente_validation` reste couverte par le rejet, pas de chevauchement des deux transitions). Motif obligatoire, comme pour `reject`. Nouveau flag `permissions.can_cancel`. **Frontend** : nouveau composant partagé `components/CancelDialog.tsx` (copie du patron `RejectDialog.tsx`, généralisé sur un simple titre puisque réutilisé par les tâches et les incidents) ; bouton "Annuler" ajouté partout où "Rejeter" existait déjà côté tâches (`TaskCard` du Kanban, `TaskDrawer`, `TaskAccordion`) et branché dans `useTaskTransitions` (hook partagé par `KanbanBoard`/`RoadmapView`/`TasksListPage`/`TaskCardDialog`). Une tâche annulée n'émet aucun signal (`task_completed`/`task_assigned`) — n'entre donc jamais dans la file "à documenter" de `apps.documentation`, contrairement à une clôture réussie.

**`POST /api/v1/tasks/{id}/reactivate/` + `update-type`/`update-priority` (implémentés — session du 2026-10-08) :** demande directe, "réactiver une tâche qui a été annulée" + "changer le type de tâche ainsi que sa priorité". **Réactivation** : nouvelle garde `_ensure_can_reactivate` (même autorité que `_ensure_can_cancel`, chef de projet — "revenir sur une décision de gestion reste une décision de gestion"), applicable uniquement depuis `annulée`. Statut de retour calculé comme à la création (`assignée` si un assigné est déjà renseigné sur la tâche, sinon `disponible`) — `cancellation_reason` n'est volontairement pas effacé, reste l'historique de la précédente annulation (même logique que `rejection_reason`, jamais nettoyé). Nouveau flag `permissions.can_reactivate`. **Type/priorité** : ouverts à tout membre du projet (`_ensure_can_rename`, même garde que titre/description — pas de raison de les traiter plus strictement), validation de la valeur contre les `choices` du modèle (400 si invalide). Nouveaux flags `permissions.can_edit_type`/`can_edit_priority` (calculés via `can_rename_task`, pas de nouvelle fonction de garde dédiée — même pattern que `can_edit_description`). **Frontend** : `TaskAccordion.tsx`/`TaskDrawer.tsx` — bouton "Réactiver" à côté d'"Annuler" ; les badges type/priorité de l'en-tête deviennent un `Combobox` compact (appliqué immédiatement au changement, pas de bouton "Enregistrer" séparé) quand `can_edit_type`/`can_edit_priority` est vrai, sinon badge en lecture seule comme avant. Branché dans `useTaskTransitions` (hook partagé) et dans les quatre composants consommateurs de `TaskAccordion`/`TaskDrawer` (`TasksListPage`, `TaskCardDialog`, `KanbanBoard`, `RoadmapView`). 878 tests backend (19 nouveaux), tous verts ; `tsc`/`build`/`lint` OK.

**`GET /api/v1/tasks/assigned-to/{user_id}/` (implémenté — session du 06/08/2026) :** contourne délibérément le scoping par appartenance habituel — voir docs/organisation-et-comptes.md > "Membres (organisation)" pour le contexte produit (fiche utilisateur de l'écran Administration). Réservé à `organisation_role=admin`, uniquement pour un utilisateur de sa propre organisation (`apps.tasks.services.get_assigned_tasks_for_admin`, même pattern "fonction de garde" que le reste). Renvoie uniquement les tâches actives (`Task.objects.active()`) assignées à l'utilisateur — volontairement une vue de **charge de travail courante**, pas un historique complet (les tâches archivées n'y figurent pas). Route enregistrée via `@action(detail=False, methods=["get"], url_path="assigned-to/(?P<user_id>[^/.]+)")` sur `TaskViewSet` plutôt qu'un endpoint séparé dans `apps.accounts` : `apps.accounts` ne peut pas importer `apps.tasks` (hiérarchie de dépendances), alors que `apps.tasks` a déjà le droit d'importer `apps.accounts.models.User`.

## ⚠️ Mécanisme d'identification temporaire (dev uniquement — SSO pas encore implémenté)

Le SSO/gestion de comptes est volontairement mis en dernier dans la roadmap — la logique métier est construite et testée avant l'authentification réelle. Pour permettre de tester les endpoints de transition de statut (qui dépendent du rôle de l'acteur) sans attendre le SSO :

- Un header custom **`X-Debug-User-Id`**, lu par une authentication class DRF dédiée, permet de simuler "je suis cet utilisateur" en environnement de dev.
- **Cette authentication class doit être strictement conditionnée à `DEBUG=True`** (ou équivalent variable d'environnement dev) — jamais active en staging/production. À vérifier explicitement dans les tests (un test doit confirmer que le header est ignoré si `DEBUG=False`).
- Le rôle (chef de projet / membre) continue d'être déduit normalement via `ProjectMembership` une fois l'utilisateur identifié par ce header — toute la logique de permission par rôle déjà conçue reste valable telle quelle. Seul le mécanisme d'identification de l'utilisateur changera quand le vrai SSO sera implémenté (remplacement du header par le token JWT/OIDC réel), pas la logique de permissions elle-même.
- Le sélecteur "Aucun utilisateur" déjà présent dans la topbar du front (`UserMenu`) sert de point d'entrée pour choisir quel utilisateur de test simuler via ce header. **Depuis l'ajout du login réel (session du 2026-08-06, voir "Authentification par mot de passe"), la connexion est devenue la porte d'entrée obligatoire du site** (`App.tsx` : tant qu'aucun `currentUser` n'existe — ni connexion réelle, ni sélection démo — seul l'écran de connexion s'affiche, plus de navigation "en observateur" sans identité). Le même sélecteur "mode démo" est donc désormais dupliqué sur `LoginPage.tsx` (liste inline plutôt que menu déroulant, rendu différent, logique identique) pour rester atteignable dès ce premier écran — sinon un testeur n'ayant pas encore de compte réel n'aurait plus aucun moyen d'entrer dans l'app. Choisir un utilisateur ici (ex. un compte `is_platform_admin=True` pour tester avec tous les droits) appelle `setCurrentUserId`, exactement comme depuis `UserMenu`.
- **Ce mécanisme est temporaire par nature** — à retirer explicitement (pas juste désactiver) une fois le SSO réel implémenté. Ne pas le laisser traîner dans le code par la suite.

**⚠️ Piège CORS à connaître (trouvé et corrigé le 2026-08-04) :** `django-cors-headers` n'autorise par défaut qu'un jeu standard de headers — `X-Debug-User-Id` n'en fait pas partie. Comme ce header est attaché à **toutes** les requêtes du front dès qu'un utilisateur de démo est sélectionné (persisté en `localStorage`), sans `CORS_ALLOW_HEADERS` explicite dans `config/settings/dev.py`, le preflight CORS du navigateur rejette silencieusement absolument tout — projets, tâches, incidents ne chargent plus, création impossible. **`curl` ne révèle jamais ce genre de panne** (il n'est pas soumis à CORS) : un diagnostic doit simuler un vrai preflight (`curl -X OPTIONS` avec `Origin`/`Access-Control-Request-Headers`) pour le voir. Fix : `CORS_ALLOW_HEADERS = [*default_headers, "x-debug-user-id"]` dans `dev.py`.

## API — création de projets

**Statut : acté. Résout le point d'architecture laissé ouvert sur "qui devient chef de projet à la création".**

| Endpoint | Rôle requis | Effet |
|---|---|---|
| `POST /api/v1/projects/` | tout utilisateur authentifié | crée le projet (nom, description, type `individuel`/`collaboratif`, `deadline`/`priority` optionnels, `already_in_production` optionnel — exclusif de `deadline`) ; **le créateur devient automatiquement `chef_de_projet`** via une `ProjectMembership` créée dans le même service — jamais de projet sans au moins un chef de projet |
| `POST /api/v1/projects/{id}/update-details/` (session du 2026-11-03) | chef de projet (flag `permissions.can_edit_details`) | mise à jour **partielle** de `name`/`description`/`deadline`/`already_in_production`/`priority`/`phase`/`cover_image` (seules les clés présentes changent, `null` vide un champ) — `update_project_details`, chaque changement journalisé (`record_changes`, onglet Historique). Nom vide refusé, `deadline` + `already_in_production` refusés ensemble. Type et groupe restent sur `convert-to-collaborative`, statut sur `close`/`reopen`. Frontend : bloc « Informations du projet » en tête de l'onglet Administration (`ProjectDetailsForm.tsx`, n'envoie que le diff) |
| `POST /api/v1/projects/{id}/convert-to-collaborative/` (session du 2026-09-11) | chef de projet | body `{"team": "<uuid>"}` — fait passer un projet `individuel` en `collaboratif` (voir `docs/organisation-et-comptes.md`), sens inverse non proposé |

**Règle d'implémentation :** comme pour les tâches, la logique (création du projet + création de la `ProjectMembership` du créateur) est une seule fonction dans `services.py` (`apps/projects/services.py`), pas répartie entre serializer et vue.

**Scope volontairement restreint :** cette passe couvre uniquement la création. L'ajout d'autres membres à un projet collaboratif (endpoint `POST /api/v1/projects/{id}/members/`, réservé aux chefs de projet) est le chantier suivant — sans lui, un projet collaboratif reste mono-utilisateur en pratique, mais on préfère ne pas mélanger les deux sujets dans une même passe.

## API — clôture de projet et versions (implémenté — session du 06/08/2026)

| Endpoint | Rôle requis | Effet |
|---|---|---|
| `POST /api/v1/projects/{id}/close/` | chef de projet du projet | `status` → `clôturé` |
| `POST /api/v1/projects/{id}/reopen/` | chef de projet du projet | `status` → `actif` (réouverture possible, pas un aller simple) |
| `POST /api/v1/projects/{id}/versions/` | chef de projet du projet | crée une `ProjectVersion`, devient automatiquement la version courante |
| `GET /api/v1/projects/{id}/versions/` | membre du projet | liste les versions (pour le sélecteur) |

**Liste des projets :** filtre par défaut sur `status=actif`, filtrable pour inclure aussi `clôturé` — voir "Filtre d'état généralisé" ci-dessous, même pattern que pour tâches/incidents.

**Précisions actées à l'implémentation :**
- **Valeur DB renommée `archive` → `cloture`** (pas juste le libellé) : l'ancien statut `archivé` de `Project` n'avait jamais été construit côté UI (aucune transition ne l'atteignait), donc pas de vraie donnée en jeu — migration de données défensive (`apps/projects/migrations/0010_rename_archive_to_cloture.py`) au cas où une ligne de seed/test l'utilisait, suivie de l'`AlterField` sur les `choices`.
- **`_ensure_can_close`/`_ensure_can_reopen`** (`apps/projects/services.py`) suivent le même pattern "fonction de garde" que le reste du projet (voir "Permissions API — flags calculés") — `close_project`/`reopen_project` les appellent et laissent l'exception remonter, `can_close`/`can_reopen` (nouveaux flags `permissions`) les appellent via `check_permission`.
- **`ProjectVersion`** : `created_by` nullable — nécessaire pour la migration de données de rétro-compatibilité (`apps/tasks/migrations/0004_backfill_project_versions.py`, qui crée la version "v1" de chaque projet existant sans acteur réel disponible). Un `UniqueConstraint` sur `(project, is_current=True)` garantit qu'il n'existe jamais deux versions courantes simultanées pour un même projet — `create_project_version` bascule l'ancienne à `is_current=False` avant de créer la nouvelle.
- **Invariant maintenu à deux endroits** : `apps.projects.services.create_project` crée désormais la version initiale "v1" automatiquement (pas seulement la migration de données pour les projets déjà existants) — sans ça, tout projet créé après cette passe n'aurait aucune version courante et `create_task` échouerait. **Limite assumée** : un `Project` créé en contournant ce service (ex. `Project.objects.create(...)` direct en shell/admin) n'a pas de version — non couvert par un signal (le projet préfère éviter les signaux pour de la logique métier, voir règle d'architecture n°1), vérifié manuellement lors du test E2E de cette session.
- **`apps.tasks.services.create_task`** attribue `version=get_current_version(project)` — jamais de paramètre `version` exposé côté `TaskCreateSerializer`/API, cohérent avec "jamais choisie manuellement".
- **`Task.version_label`** (`SerializerMethodField` sur `TaskSerializer`, via `source="version.label"`) : évite au frontend de résoudre la version par id pour un simple affichage.
- **`GET .../versions/` et `POST .../versions/`** cohabitent sur la même `@action(detail=True, methods=["get", "post"])` (`ProjectViewSet.versions`) plutôt que deux actions séparées — même URL, méthode HTTP différente, cohérent avec le tableau ci-dessus.

## Filtre d'état généralisé (implémenté — session du 06/08/2026)

**Statut : implémenté, remplace toute logique de filtre d'état ad hoc écrite précédemment.** Les entités en statut terminal/historique (archivé, rejeté, clôturé) ne doivent **jamais apparaître par défaut** dans une liste ou un tableau — mais doivent rester **retrouvables** via un filtre explicite, pas supprimées de la vue de façon définitive.

**Pattern UI unique, réutilisé partout :** une combobox multi-sélection "Afficher" avec une case à cocher par statut, état par défaut = seuls les statuts "actifs" cochés.

| Entité | Statuts visibles par défaut | Statuts masqués par défaut (filtrables) |
|---|---|---|
| Task | `en_attente_validation`, `disponible`, `assignée`, `en_cours` | `archivée`, `rejetée` |
| Incident | `signalé`, `en_cours`, `résolu` | `archivé` |
| Project | `actif` | `clôturé` |

**Conséquence sur le Kanban :** les colonnes correspondant à des statuts masqués par défaut (`archivée`, `rejetée`) ne s'affichent que si l'utilisateur les active via le filtre — pas de colonne vide en permanence comme c'était le cas jusqu'ici pour "Archivée".

**Précisions actées à l'implémentation :**
- **`apps.common.filters.DefaultActiveStatusFilterMixin`** : seule source de vérité pour la règle "absent → statuts actifs, présent → respecté tel quel", réutilisée par `TaskFilterSet`/`IncidentFilterSet`/`ProjectFilterSet` (chacun ne fournit que son propre `active_statuses`). Implémentée en surchargeant `filter_queryset()`, **pas** via un `method=` sur le filtre `status` lui-même — piège découvert en cours de route : django-filter court-circuite un filtre `method=` dès que la valeur reçue est "vide" au sens de ses `EMPTY_VALUES` (`[]` pour un `MultipleChoiceFilter` sur un paramètre absent en fait partie), donc la méthode n'était **jamais appelée** dans le cas justement le plus important (absence du paramètre) — testé et confirmé en écrivant `apps/projects/tests/test_scoping.py::ProjectStatusFilterApiTests` avant de comprendre la cause exacte.
- **Bascule de queryset de base `.active()` → `all_objects`** dans `get_queryset()` des trois `ViewSet` (`Task`/`Incident`/`Project`) : nécessaire pour que le filtre puisse jamais renvoyer un statut terminal — sinon `status=archivee` resterait sans effet, la restriction `.active()` du manager par défaut les ayant déjà exclus en amont du filtre.
- **`ListOnlyFilterMixin`** (`apps/common/views.py`) : DRF applique `filterset_class` à `list()` **et** à `get_object()` (`GenericAPIView.get_object()` appelle `self.filter_queryset(...)` avant de résoudre le lookup) — sans ce mixin, le filtre par défaut empêcherait `retrieve()`/toute action détail (ex. `reopen` sur un projet `cloture`, dont le statut n'est justement pas dans le sous-ensemble actif par défaut) d'atteindre l'objet. Le filtrage par statut ne s'applique donc qu'à `self.action == "list"`.
- **Conséquence positive non demandée** : `accessible_projects()` (voir "Scoping des listes par appartenance") est devenue statut-agnostique dans la foulée de ce chantier — un projet clôturé reste consultable/accessible par appartenance, c'est uniquement `ProjectFilterSet` qui décide de l'inclure ou non dans la liste par défaut. Testé (`ProjectStatusFilterApiTests`, `AccessibleProjectsServiceTests.test_platform_admin_sees_active_and_closed_projects`) et vérifié en conditions réelles (`curl` sur serveur dev).
- **Kanban — colonne `rejetee` ajoutée** (`frontend/src/lib/taskTransitions.ts::KANBAN_COLUMNS`, 6 statuts désormais) : elle n'existait pas du tout auparavant (une tâche rejetée disparaissait simplement de l'écran). Comme les deux colonnes masquées par défaut (`archivee`/`rejetee`) ne s'affichent plus en permanence, la 5ᵉ colonne "Archivée" ajoutée lors d'une passe précédente uniquement comme cible de drop toujours vide n'a plus cette justification — elle se comporte maintenant comme une vraie colonne (peut lister des tâches réelles) quand l'utilisateur l'active.
- **Conséquence assumée sur le drag-and-drop** : la transition `en_cours → archivée` (glisser-déposer ouvrant le dialog de clôture) n'a plus de colonne cible visible tant que "Archivée" n'est pas cochée dans le filtre (masquée par défaut) — le bouton explicite "Clôturer" du drawer/de la carte reste la voie normale par défaut, cohérent avec "les colonnes de statuts masqués par défaut ne doivent plus s'afficher tant que l'utilisateur ne les active pas".
- **Roadmap non concernée par la combobox** : `RoadmapView` excluait déjà les tâches archivées/rejetées par construction (comportement documenté plus haut dans ce fichier, antérieur à ce chantier) — pas de filtre "Afficher" ajouté là, le comportement par défaut correspond déjà à ce que demande ce chantier.
- Tests dédiés : `apps/tasks/tests/test_status_filter.py`, `apps/incidents/tests/test_status_filter.py`, `apps/projects/tests/test_scoping.py::ProjectStatusFilterApiTests` (défaut masqué, filtre explicite, détail toujours atteignable).

## Correction — emplacement du Kanban (confusion de portée)

**Erreur de cadrage dans une passe précédente, corrigée ici :** le Kanban avec glisser-déposer doit vivre sur la **vue détail d'un projet** (accessible en cliquant sur un projet depuis l'écran Projets), scopé aux tâches de ce projet uniquement. L'écran **"Tâches" global** (accessible depuis la sidebar, toutes les tâches tous projets confondus) **reste une liste simple**, sans Kanban ni drag-and-drop — juste un tableau, avec le filtre décrit ci-dessous (section Groupes).

## Correction — périmètre du drag-and-drop dans le Kanban

**Constat :** un utilisateur a pu glisser une carte vers une colonne où il n'a pas la permission d'agir, découvrant l'erreur seulement après le drop ("Seul un membre du projet peut effectuer cette action"). Plus largement, le drag-and-drop n'est un bon pattern que pour une transition qui (a) ne nécessite aucune information supplémentaire et (b) a un acteur non ambigu. En reprenant les 7 transitions du cycle de vie des tâches sous cet angle :

| Transition | Info requise | Drag pertinent ? |
|---|---|---|
| `disponible → assignée` (claim/assign) | qui ? (soi-même ou un membre choisi) | Non — ambigu |
| `assignée → en_cours` (start) | aucune, l'acteur est déjà l'assigné | **Oui** |
| `en_cours → archivée` (complete) | temps passé | Partiel — le drag peut déclencher l'ouverture du dialog de saisie du temps, pas une complétion directe |
| `en_attente_validation → disponible/assignée` (validate) | valider seul, ou valider + assigner à qui ? | Non — ambigu |
| `→ rejetée` (reject) | motif obligatoire | Non — dialog nécessaire de toute façon |

**Décision actée :** le drag-and-drop du Kanban ne doit permettre que **`assignée → en_cours`** en glisser-déposer direct, et peut déclencher l'ouverture du dialog existant pour `en_cours → archivée` (le drop ouvre le dialog de saisie du temps, ne complète pas seul). **Toutes les autres transitions passent par des boutons d'action explicites** sur la carte ou dans le drawer de détail (déjà existants pour la plupart), pas par un glisser-déposer vers une colonne. Les colonnes qui ne correspondent à aucune transition valide en drag pour l'utilisateur courant doivent visuellement l'indiquer (zone de dépôt désactivée/grisée), plutôt que d'accepter le drop puis d'échouer après coup.

**Statut : implémenté (session du 2026-08-04).** Précisions actées à l'implémentation :
- Le Kanban n'avait que 4 colonnes (`en_attente_validation`/`disponible`/`assignee`/`en_cours`) — pas de colonne `archivée`, donc pas de cible de drop possible pour `en_cours → archivée`. Une 5ᵉ colonne "Archivée" a été ajoutée spécifiquement comme zone de dépôt (elle reste toujours vide visuellement : `TaskViewSet.queryset` utilise `Task.objects.active()`, qui exclut déjà les tâches archivées de la réponse API — la colonne existe uniquement pour recevoir le drop, pas pour lister quoi que ce soit).
- `claim`/`assign`/`validate`/`reject` ont été retirées de `DRAG_ACTIONS` (`frontend/src/lib/taskTransitions.ts`) — vérifié qu'aucune n'était perdue : toutes ont déjà un bouton explicite dans `TaskDrawer` (Valider/Rejeter/M'attribuer/Démarrer/Clôturer), donc rien à ajouter côté chantier 2.2.
- Grisage pendant un drag : `useDroppable({ disabled })` de `@dnd-kit/core` désactive nativement la colonne comme cible (le drop n'est pas juste refusé après coup, il n'est jamais accepté) — calculé via `isDropAllowed(task, toStatus)`, qui lit directement `task.permissions.can_start`/`can_complete` (pas de recalcul de rôle côté frontend, voir "Permissions API — flags calculés"). `can_start` reste vrai uniquement pour l'assigné actuel ; `can_complete` est vrai pour l'assigné actuel **ou** un chef de projet du projet (voir correctif du 2026-08-06 ci-dessus) — la colonne "Archivée" du Kanban est donc "droppable" pour un chef de projet même sur une tâche assignée à quelqu'un d'autre, automatiquement, sans changement de code frontend.

## API — endpoints Incidents

**Statut : acté. Complète le cycle de vie déjà documenté (section Modèles fonctionnels, `Incident`), actuellement en lecture seule côté backend.**

| Endpoint | Rôle requis | Effet |
|---|---|---|
| `POST /api/v1/incidents/` | membre du groupe attribué au projet **ou** du groupe direct (`team`, incident non-affecté — voir "Boîte de réception" ci-dessus) | crée l'incident, statut initial `signalé`. **Peut aussi être créé automatiquement via l'intégration ticketing** (voir note ci-dessous) — dans ce cas, pas de contrainte de groupe, l'appel vient du service account ticketing, pas d'un utilisateur. |
| `POST /api/v1/incidents/{id}/start/` | n'importe quel membre du groupe | `signalé` → `en_cours` ; si l'incident n'a pas d'assigné, il est attribué à l'acteur (session du 2026-10-13 — sinon il n'apparaissait dans le panneau « À planifier » du planning de personne, ce panneau ne listant que les incidents attribués) |
| `POST /api/v1/incidents/{id}/resolve/` (session du 2026-09-14 : body devenu obligatoire) | n'importe quel membre du groupe | `en_cours` → `résolu`, body `{"resolution_comment": "...", "time_spent": "1.50"}` — les deux obligatoires, même patron que `complete_task` (clôture d'une tâche) |
| `POST /api/v1/incidents/{id}/archive/` | n'importe quel membre du groupe | `résolu` → `archivé` (jamais supprimé) |
| `GET /api/v1/incidents/inbox/` (session du 07/08/2026) | membre du groupe | liste les incidents non-affectés (`project=NULL`) du/des groupe(s) de l'acteur |
| `POST /api/v1/incidents/{id}/assign-project/` (session du 07/08/2026) | membre du groupe source **et** du projet de destination | rattache un incident non-affecté à un projet, `team` repassé à `NULL` |
| `POST /api/v1/incidents/{id}/update-description/` (session du 08/08/2026) | membre du groupe concerné | modifie la description — même garde que `comments` (`_ensure_can_comment`, flag `can_edit_description`), vide autorisé |
| `POST /api/v1/incidents/{id}/claim/` (session du 11/08/2026) | n'importe quel membre du groupe | s'auto-assigne l'incident (`assigned_to = acteur`) — se réassigner à un autre membre écrase simplement l'assigné précédent, pas de restriction "déjà pris" |
| `POST /api/v1/incidents/{id}/update-priority/` (session du 11/08/2026), body `{"priority": "..."}` | **l'assigné actuel de l'incident**, ou un **administrateur du groupe concerné** (même définition que `apps.accounts.services.can_manage_team` : créateur du groupe, admin d'organisation ou de plateforme — pour un incident sur un projet individuel sans groupe, le chef de projet de ce projet joue ce rôle à la place) | modifie `priority` |
| `POST /api/v1/incidents/{id}/cancel/` (session du 2026-09-24), body `{"cancellation_reason": "..."}` | n'importe quel membre du groupe | `signalé`/`en_cours` → `annulé`, motif obligatoire |

**Différence volontaire avec les tâches :** pas de notion d'assigné individuel ni de restriction "seul l'acteur assigné peut agir" — n'importe quel membre du groupe du projet peut faire avancer le **statut** d'un incident, à n'importe quelle étape. Plus permissif que le cycle de vie des tâches, assumé : la priorité sur un incident est la rapidité de traitement collectif, pas la traçabilité d'un acteur unique. **Nuancé depuis le 11/08/2026** : `assigned_to` existe désormais, mais seulement comme prérequis du changement de **priorité** (`claim` + `update-priority` ci-dessus) — le reste du cycle de vie (`start`/`resolve`/`archive`/commentaires/description) reste ouvert à tout membre du groupe, inchangé.

**Note — la création manuelle reste secondaire :** l'usage primaire attendu est la création automatique via l'intégration ticketing (un ticket créé côté ticketing → un incident créé sur Awtodo, même logique que pour les tâches). La création manuelle par un membre du groupe existe et doit être supportée, mais ce n'est pas le flux principal — ne pas sur-optimiser l'UI de création manuelle au détriment du flux API.

**Conséquence sur l'intégration ticketing :** le endpoint/webhook d'entrée ticketing (voir section "API / Intégration ticketing") doit pouvoir créer soit une `Task`, soit un `Incident`, selon le type du ticket d'origine — pas seulement des tâches comme décrit initialement. À préciser plus finement quand ce chantier sera lancé.

**Auteur du signalement (session du 2026-09-10, scaffolding communication) :** `Incident.author_name` / `Incident.author_email` (texte libre, vides par défaut) — destinés à être renseignés par l'intégration ticketing à la création (`POST /api/v1/incidents/` accepte les deux champs, `create_incident` les accepte et les stocke). Objectif : tenir la personne à l'origine du ticket informée par mail une fois `apps.communication` câblé (voir plus bas) — pas encore le cas dans cette passe. Le formulaire manuel "Signaler un incident" ne les renseigne jamais (la personne qui signale est un utilisateur Awtodo connu). Nouveau signal `apps.incidents.signals.incident_created` (kwargs `incident`, `actor`), émis en fin de `create_incident` — point d'accroche pour la notification automatique, pas encore consommé activement (voir `apps.communication.signals`).

**`POST /api/v1/incidents/{id}/cancel/` (implémenté — session du 2026-09-24) :** même demande que côté tâches (voir "API — endpoints de transition de statut (tâches)" > `cancel`), même investigation préalable : `archive` (`_ensure_can_archive`) exige `status == "résolu"`, donc aucune voie n'existait pour abandonner un incident `signalé`/`en_cours` qui s'avère invalide, doublon ou sans suite à donner — le seul choix était de le laisser traîner. Nouveau statut terminal `annulé` (hors `ACTIVE_STATUSES`), nouveau champ `Incident.cancellation_reason`. Nouvelle garde `_ensure_can_cancel` : même niveau d'autorité que le reste du cycle de vie (`_require_member`, pas réservé à un administrateur du groupe comme `update-priority`) — cohérent avec la "différence volontaire avec les tâches" ci-dessus (n'importe quel membre du groupe fait avancer le statut). Applicable uniquement depuis `signalé`/`en_cours` — un incident déjà `résolu` se clôture via `archive`, pas via une annulation. Motif obligatoire. Nouveau flag `permissions.can_cancel`. **Frontend** : bouton "Annuler" ajouté à la ligne de `IncidentsPage` (liste principale et boîte de réception) et à `IncidentAccordion`, réutilise `components/CancelDialog.tsx` (voir ci-dessus, partagé avec les tâches).

**Simulation en dev du service account ticketing (session du 11/08/2026) :** `User.is_service_account` (nouveau champ, `apps/accounts/models.py`) marque un compte technique. `IncidentViewSet.create` (`apps/incidents/views.py`) passe `actor=None` à `create_incident` quand `request.user.is_service_account` est vrai — déclenche exactement le même contournement de la contrainte de groupe que le futur appel système réel (voir `apps.incidents.services.create_incident`), au lieu d'être seulement un chemin mort inatteignable via HTTP. Utilisateur de seed dédié : `api.ticketing` (`apps/accounts/management/commands/seed_demo_users.py`, `SERVICE_ACCOUNT_USERS`) — à utiliser via `X-Debug-User-Id` pour tester la création automatique sans avoir besoin d'appartenir au groupe/projet visé. **Reste un mécanisme dev uniquement** (même portée que `X-Debug-User-Id` en général, voir "Mécanisme d'identification temporaire" ci-dessus) — pas une vraie clé API de service account, ce chantier restant hors périmètre (voir CLAUDE.md > "Stack technique" > Auth).

## Vue détail d'un incident + commentaires

**Statut : implémenté (session du 2026-08-04).** Fait sortir "commentaires" du hors-périmètre, mais uniquement pour les incidents — pas pour les tâches, qui restent hors-périmètre pour l'instant. Même logique de scope étroit que le reste du projet : ne pas généraliser aux tâches sans validation explicite.

**Précisions actées à l'implémentation :**
- `IncidentComment` n'hérite pas de `StatusLifecycleModel` — sans édition ni suppression possibles (pas d'endpoint pour ça), il n'y a jamais d'état "terminal" à distinguer d'un état "actif" : la règle "aucune suppression physique" est respectée par construction (aucun code ne supprime jamais une ligne), pas besoin du pattern manager actif/historique.
- `GET /api/v1/incidents/{id}/` utilise un serializer dédié (`IncidentDetailSerializer`, hérite de `IncidentSerializer` + `comments` imbriqués) — la liste (`GET /api/v1/incidents/`) continue d'utiliser le serializer sans commentaires, pour ne pas alourdir chaque ligne de la liste avec ses commentaires.
- `POST /api/v1/incidents/{id}/comments/` réutilise la même règle de permission que les transitions de statut (`_require_member` — membre du groupe du projet, ou du groupe direct pour un incident non-affecté depuis la session du 07/08/2026), 403 sinon.

### Contenu de la vue détail

**Révisé — session du 08/08/2026 : accordéon sous la ligne, plus un drawer latéral.** Clic sur un incident dans la liste → la ligne se déplie (`IncidentAccordion`, remplace l'ancien `IncidentDrawer`), même contenu, rendu en accordéon vertical dans le tableau plutôt qu'en overlay `position:fixed`. Affiche :
- Titre (reste dans la ligne du tableau, pas dans l'accordéon), description complète — **modifiable en inline** depuis cette session (`update-description`, voir tableau d'endpoints ci-dessus), clic direct sur le texte pour éditer
- Statut (badge), priorité, projet parent
- Date de création (`created_at`, déjà existant) + affichage du délai écoulé en relatif ("il y a 4h", "depuis 2 jours") — calculé côté front à partir de `created_at`, pas de nouveau champ backend nécessaire
- Les boutons d'action contextuels (Démarrer/Résoudre/Archiver) déjà présents sur la liste doivent être accessibles depuis l'accordéon — libre de garder aussi une action rapide sur la ligne de la liste en plus, tant que l'accordéon les propose également
- Zone de commentaires (liste + ajout)

Même conversion côté tâches (`TaskAccordion` remplace `TaskDrawer` **uniquement** dans l'écran "Tâches" — `TaskDrawer` reste utilisé tel quel par le Kanban et la Roadmap d'un projet, contextes en cartes où un drawer latéral reste pertinent, pas de raison de les convertir).

### Liste des incidents — affichage et tri

Le délai écoulé (relatif, même calcul que dans le drawer) doit aussi être **visible directement dans la liste** (nouvelle colonne), pas seulement dans le drawer de détail. La liste doit être **triable** sur deux colonnes :
- **Délai** : du plus récent au plus ancien (et l'inverse)
- **Priorité** : basse → critique (et l'inverse)

Tri géré côté front (les données sont déjà toutes chargées dans la liste, pas besoin d'un paramètre de tri côté API pour l'instant).

### Modèle `IncidentComment`

Nouveau modèle dans `apps/incidents` :
- `incident` (FK vers `Incident`)
- `author` (FK vers `User`)
- `content` (texte)
- `created_at`
- **Pas d'édition ni de suppression de commentaire en v1** — cohérent avec la règle transverse "aucune suppression physique" ; un commentaire posté est permanent.

### Endpoints

| Endpoint | Rôle requis | Effet |
|---|---|---|
| `GET /api/v1/incidents/{id}/` | membre du groupe du projet | détail complet de l'incident, avec les commentaires inclus (serializer imbriqué) |
| `POST /api/v1/incidents/{id}/comments/` | membre du groupe du projet | ajoute un commentaire |

## API / Intégration ticketing

**Flux principal :** création de ticket dans l'outil externe → création automatique de tâche Awtodo via API.

- Le **projet cible est choisi côté ticketing** au moment de la création du ticket.
- Si le ticket est catégorisé "autre" (ou pas de projet précisé) → la tâche atterrit dans une **boîte de réception par défaut** (à modéliser comme un projet système dédié), à trier manuellement ensuite par un chef de projet.
- Référence externe (ID du ticket) conservée sur la tâche Awtodo pour permettre un lien bidirectionnel futur (ex : notifier le ticketing quand la tâche est archivée).
- Toute création de tâche via API suit le **même cycle de vie de statut** que les tâches créées manuellement (à définir précisément quel flux s'applique par défaut — probablement équivalent à une création "chef de projet sans attribution" → `disponible`, à confirmer).

## Statistiques (implémenté — session du 2026-08-05, soir)

**Statut : implémenté.** Deux écrans distincts, portée différente : un onglet "Statistiques" par projet (hub projet, voir section dédiée plus bas) et un écran "Statistiques" global accessible depuis la sidebar.

### Onglet Statistiques (par projet)

- **Cards "stats projet"** : `tasks_total`/`tasks_done` — champs déjà exposés sur `ProjectSerializer` (calculés depuis avant ce chantier, voir "Roadmap"/`Project`), réutilisés tels quels côté frontend, aucun nouvel endpoint nécessaire pour cette partie.
- **Tableau "stats par membre"** : `GET /api/v1/tasks/project-stats/{project_id}/` (`apps.tasks.services.get_project_user_stats`) — `tasks_done` (statut `archivee`), `tasks_in_progress` (statut `en_cours`), `hours_spent` (`Sum(time_spent)` sur les tâches archivées de l'utilisateur, agrégation via `Task.all_objects` — le manager par défaut `.active()` exclurait justement les tâches archivées dont ce calcul a besoin).
  - **Permission (acté dans la demande) :** chef de projet → une ligne par membre actif du projet ; membre simple → une seule ligne, la sienne. Gardé par `_require_member` (403 si non-membre) ; la restriction "une seule ligne" n'est pas un filtre de statut caché côté frontend, c'est le service qui ne renvoie que `[actor]` si l'acteur n'est pas chef de projet — même principe que les autres flags calculés (une seule source de vérité côté `services.py`).

### Écran Statistiques (global, sidebar)

- `GET /api/v1/tasks/global-stats/` (`apps.tasks.services.get_global_task_stats`) — `projects_total`/`projects_active`/`projects_closed` + `tasks_done`/`tasks_in_progress`, sur **`contributor_projects(actor)`** (session du 2026-09-10 — un projet où l'acteur n'a qu'un droit de lecture n'entre pas dans ses stats globales, comme l'onglet Statistiques d'un projet lui est masqué).
- **Budgets** : `GET /api/v1/budgeting/summary/` (voir section "Budgétisation" ci-dessous) — restreint aux projets où l'acteur est `chef_de_projet`, conforme à la demande ("accès aux budgets des projets sur lesquels l'user est chef de projet").
- **Visibilité (actée à l'origine, confirmée à l'implémentation) :** les statistiques globales sont visibles par tout utilisateur authentifié (scopées à `accessible_projects`, pas une vue "admin"). Les statistiques d'un projet donné sont visibles par tout membre de ce projet ; le tableau par membre distingue seulement la **largeur** des données (tous les membres vs soi-même), pas l'accès à l'écran.

**Précisions actées à l'implémentation :**
- `Task.ACTIVE_STATUSES` exclut `archivee`/`rejetee` — toute agrégation de stats a besoin des tâches archivées (`tasks_done`, `hours_spent`) et doit donc utiliser `Task.all_objects`, jamais `Task.objects` (déjà noté ailleurs dans ce fichier pour d'autres besoins similaires, reconfirmé ici car c'est une source d'erreur silencieuse facile — un `Task.objects.filter(status="archivee")` renvoie toujours une liste vide).
- Logique d'agrégation placée dans `apps.tasks.services` (pas `apps.projects`) : `apps.tasks` a le droit d'importer `apps.projects.services.accessible_projects`, l'inverse serait interdit par la hiérarchie des apps — même raisonnement déjà utilisé pour la fiche utilisateur (`assigned_to`).
- Tableau "par membre" : composant `StatsTab.tsx`, tableau trié (colonnes Réalisées/En cours/Heures passées, cliquables), avatar initiales — même pattern que le sélecteur d'utilisateur (`UserMenu`).

### Widgets étendus (implémenté — session du 2026-08-05, soir bis)

**Statut : implémenté.** Remontée client directe : l'écran Statistiques (projet et global) manquait de graphiques/widgets pour un usage "gestionnaire de projets" — délais, heures passées, respect des échéances, personnes sollicitées. Ces quatre axes sont désormais calculés côté backend et affichés en widgets sur les **deux** écrans (onglet projet et écran global), pas seulement l'un des deux.

- **`apps.tasks.services._task_insights(tasks_qs)`** : fonction factorisée (portée = un projet pour `get_project_task_insights`, ou tous les projets accessibles pour `get_global_task_stats`), calcule :
  - `hours_total` : somme de `time_spent` sur les tâches archivées de la portée.
  - `avg_lead_time_days` : délai moyen de traitement (jours entre `created_at` et `updated_at` des tâches archivées) — `null` si aucune tâche terminée. **Pas de champ `completed_at` dédié** : `updated_at` (`auto_now`) au moment où `complete_task` passe le statut à `archivee` sert de date de complétion, une tâche archivée n'étant plus modifiée ensuite dans les flux existants — proxy fiable, sans migration supplémentaire.
  - `tasks_on_time`/`tasks_late` : respect des échéances, sur les tâches archivées **ayant une deadline** (tâches sans deadline exclues, même logique que la Roadmap) — comparaison `updated_at__date__lte=F("deadline")`.
  - `contributors_count` : nombre d'assignés distincts (non-null) sur la portée, tous statuts confondus — "personnes sollicitées".
  - `priority_breakdown` : comptage par valeur de `PRIORITY_CHOICES`, tous statuts confondus.
- **Endpoints** : `GET /api/v1/tasks/project-insights/{project_id}/` (nouveau, même garde `_require_member` que `project-stats`) ; `GET /api/v1/tasks/global-stats/` étendu avec ces mêmes champs (`GlobalTaskStatsSerializer` hérite désormais de `TaskInsightsSerializer` plutôt que de dupliquer les champs).
- **Widgets frontend** (composants partagés, réutilisés par `StatsTab.tsx` et `GlobalStatsPage.tsx`) :
  - `components/StatCard.tsx` : card KPI (icône/valeur/libellé) — extrait en composant partagé à ce chantier (auparavant dupliqué en CSS entre les deux écrans ; avec l'ajout de 3 cards supplémentaires par écran, la duplication serait devenue trop coûteuse à maintenir en double).
  - `components/DeadlineComplianceWidget.tsx` : `DonutChart` 2 parts (à temps/en retard) + légende + taux — couleurs `--tone-positive-text`/`--priority-critique-text`, réutilisation directe des deux teintes "sain"/"danger" déjà actées (pas de nouvelle teinte introduite pour ce widget, cohérent avec la règle "une couleur = un seul axe de sens").
  - `components/PriorityBreakdownWidget.tsx` : liste de barres horizontales, une par priorité, couleurs `--priority-{basse,moyenne,haute,critique}-text` (mêmes tokens que les badges de priorité).

### Graphique en barres + refonte visuelle des cards (implémenté — session du 2026-08-05, soir ter)

**Statut : implémenté.** Nouveau retour client, toujours sur le même écran : encore trop peu de graphiques, pas assez "visuel" pour un usage KPI rapide. Référence demandée : `ui.watermelon.sh` (components + dashboard exemple) — **inaccessible dans cet environnement** (403 sur le fetcher, et le site est de toute façon une SPA 100% rendue en JS, sans contenu exploitable via une requête HTTP simple ; confirmé y compris avec un user-agent de navigateur via `curl` — seule la coquille HTML vide est servie). Plutôt que d'inventer un rendu attribué à Watermelon UI sans l'avoir vu (règle du projet : jamais de faux "inspiré de X"), l'utilisateur a fourni une capture d'écran d'un autre dashboard générique (sidebar marine, cards KPI, barres, camembert central, courbe) comme référence structurelle — traduite dans les tokens Awtodo existants (palette cyan/violet-galaxie, pas de nouvelle couleur, pas de dégradé décoratif — cohérent avec les interdits déjà actés de la passe "montée en qualité visuelle").

- **`apps.tasks.services._completion_trend(done_qs, weeks=8)`** (nouveau, `COMPLETION_TREND_WEEKS = 8`) : nombre de tâches terminées par semaine sur une fenêtre glissante de 8 semaines (dont la semaine en cours), regroupement via `TruncWeek("updated_at")`. **Semaines sans tâche terminée incluses à 0** (liste toujours de longueur fixe `weeks`, construite par itération sur les semaines attendues puis lookup dans les comptages réels) — l'axe temporel doit rester continu, pas seulement les semaines où il s'est passé quelque chose. Champ `completion_trend` ajouté à `_task_insights` (donc disponible sur `project-insights` et `global-stats`), sérialisé via `CompletionTrendPointSerializer` (`week_start`, `count`).
- **`components/BarChart.tsx`** : graphique en barres fait main (divs + `height` en %, pas de SVG ni de dépendance graphique) — même choix que `DonutChart`/`ProgressBar`/Roadmap. Une valeur au-dessus de chaque barre (pas de tooltip interactif : toujours visible, plus simple, cohérent avec un outil interne sans besoin d'interaction complexe), libellé de semaine en dessous (`JJ/MM` du lundi de la semaine).
- **`components/CompletionTrendWidget.tsx`** : carte wrapper (titre + icône, même gabarit que les deux autres widgets) autour de `BarChart`, alimentée par `insights.completion_trend`.
- **`components/StatCard.tsx` — refonte du gabarit** : libellé (petit, majuscules) + badge icône circulaire en haut, grande valeur en gras en dessous (au lieu de l'ancien agencement icône-à-gauche/valeur-à-droite) — lecture "chiffre héros" plus proche de la référence fournie, toujours sur les mêmes tokens (`--tone-neutral-bg/text`, `--tone-positive-bg/text`, `--font-display`).
- **`components/DonutChart.tsx` — prop `emphasis` (nouvelle, optionnelle, défaut `false`)** : agrandit le chiffre central (26px au lieu de 17px) pour les donuts "héros" (ex. taux de respect des échéances, `size` porté à 130) sans changer le rendu par défaut utilisé en Budgétisation (deux petits donuts de légende, `emphasis` non activée là).
- **Disposition** : les trois widgets (`CompletionTrendWidget`, `DeadlineComplianceWidget`, `PriorityBreakdownWidget`) partagent une même rangée `flex-wrap`, le graphique en barres prenant deux fois plus de largeur relative (`flex: 2 1 380px` contre `flex: 1 1 260px`) — reproduit la hiérarchie "grand graphique + petits widgets à côté" de la référence sans dupliquer sa palette.

## Budgétisation — onglet par projet (implémenté — session du 2026-08-05, soir)

**Statut : implémenté. Précise le point laissé ouvert dans CLAUDE.md ("Budgétisation fonctionnelle complète" en hors périmètre v1) : ce chantier couvre un calculateur simple OPEX/CAPEX par projet, pas une refonte du modèle `BudgetEntry` (temps passé × coût horaire, toujours non implémenté fonctionnellement — voir ce modèle plus bas).**

### Modèle `BudgetLine` (`apps/budgeting`)

Nouveau modèle, distinct de `BudgetEntry` (qui reste un placeholder non branché) — hérite de `StatusLifecycleModel` (voir la règle transverse "aucune suppression physique" en tête de ce fichier, y compris le piège `default_manager_name`/`base_manager_name` sur chaque modèle concret) :
- `project` (FK), `category` (`opex`/`capex`), `label`, `quantity` (**entier**, `PositiveIntegerField` — voir précision ci-dessous), `unit_price` (Decimal), `created_by`, `status` (`active`/`removed`).
- `amount` : propriété calculée (`quantity × unit_price`), pas un champ stocké — recalculée à chaque lecture, jamais désynchronisée.
- **Retrait d'une ligne = `status="removed"`**, jamais un `DELETE` — cohérent avec la règle transverse.

**Correction — quantité en unités entières (implémenté — session du 2026-08-05, soir bis).** Remontée client : `quantity` acceptait des décimales (`DecimalField`), ce qui n'a pas de sens pour une ligne de budget ("3 licences", "2 serveurs" — jamais "2,5 licences"). `unit_price`, lui, reste en Decimal (le prix, contrairement à la quantité, a un sens fractionnaire). Double validation, cohérente avec le reste du projet (une seule règle, appliquée aux deux points d'entrée) :
- **Modèle** : `quantity = models.PositiveIntegerField(default=1)` (migration `0003_alter_budgetline_quantity`).
- **Frontier HTTP** : `BudgetLineCreateSerializer.quantity = serializers.IntegerField(min_value=1)` — rejette "2.5" avec un 400 avant même d'atteindre le service.
- **Service** (`add_budget_line`, appelé aussi directement par les tests, hors DRF) : conversion via `Decimal` puis vérification `quantity == quantity.to_integral_value()` avant `int(quantity)` — détecte proprement une valeur fractionnaire plutôt que de la tronquer silencieusement via un `int()` direct.
- **Frontend** : `<input type="number" min="1" step="1">` sur le champ quantité (distinct du champ prix unitaire, resté `step="0.01"`), `onChange` filtre en plus les caractères non numériques (`replace(/[^0-9]/g, "")`) — défense en profondeur, pas une confiance aveugle dans l'attribut HTML `step`. `BudgetLine.quantity` et `BudgetLineCreatePayload.quantity` sont typés `number` côté frontend (`IntegerField` sérialise en nombre JSON, pas en chaîne Decimal comme `unit_price`/`amount`).

### Endpoints

| Endpoint | Rôle requis | Effet |
|---|---|---|
| `GET /api/v1/budgeting/projects/{project_id}/lines/` | membre du projet | liste les lignes actives du projet (toutes catégories) |
| `POST /api/v1/budgeting/projects/{project_id}/lines/` | chef de projet | crée une ligne (`category`, `label`, `quantity`, `unit_price`) |
| `POST /api/v1/budgeting/{id}/remove/` | chef de projet | `status` → `removed` |
| `GET /api/v1/budgeting/summary/` | tout utilisateur authentifié | totaux OPEX/CAPEX des projets où l'acteur est `chef_de_projet` (voir écran Statistiques global ci-dessus) |

**Permissions :** `can_view_budget` (membre du projet) / `can_manage_budget` (chef de projet de ce projet précis) — même pattern "fonction de garde" que le reste de l'app (`_ensure_can_view_budget`/`_ensure_can_manage_budget` dans `apps.budgeting.services`, réutilisant `apps.projects.services.is_project_member`/`is_project_manager` plutôt que de dupliquer la requête `ProjectMembership` — `apps.budgeting` a le droit d'importer `apps.projects`, sens de dépendance autorisé). `can_manage_budget` est aussi exposé dans `Project.permissions` (flag calculé, même mécanisme que les autres — voir "Permissions API — flags calculés").

### Frontend — onglet "Budgétisation" (hub projet)

- Deux sections (OPEX/CAPEX), chacune avec : une carte "camembert" (donut + légende texte, part en % par ligne) et une carte tableau éditable (libellé/quantité/prix unitaire/montant calculé, ligne d'ajout inline, bouton de retrait) — **édition (ajout/retrait) masquée, pas grisée, si `can_manage_budget` est faux** (même règle que les autres actions gardées par flag), consultation ouverte à tout membre.
- **`DonutChart`** (`frontend/src/components/DonutChart.tsx`) : SVG fait main (pas de dépendance de graphique ajoutée — même choix que la Roadmap/`ProgressBar`), anneau avec espacement entre parts et bouts arrondis, libellé au centre. Design informé par une consultation réelle (WebFetch) du composant `PieChart`/`PieCenter` de Bklit UI (`padAngle`/`cornerRadius`/`innerRadius`) — reproduit à la main, pas copié.
- **Accessibilité (recherche `ui-ux-pro-max`, domaine `chart`) :** un camembert échoue au WCAG pour les daltoniens (couleur seule) — une **légende texte + pourcentage** accompagne systématiquement chaque donut, jamais le graphique seul. Au-delà de 5 lignes, les lignes restantes sont agrégées dans une part "Autres (N)" pour le graphique uniquement — le tableau complet, lui, reste intégral.
- **Couleurs des parts :** rampe monochrome sur `--color-accent` (`color-mix` à plusieurs opacités, + `--tone-neutral-text` pour "Autres") plutôt qu'une palette arc-en-ciel arbitraire — ce graphique porte un seul axe (part de budget par ligne), pas de collision avec la palette sémantique priorité/statut/type déjà figée dans `docs/charte-graphique.md`, mais pas de raison non plus d'improviser de nouvelles teintes globales pour un seul widget.

### Widgets d'ensemble (implémenté — session du 08/08/2026)

Référence de design : composants réels **Watermelon UI** `widget-5` (évolution dans le temps) et `widget-4` (répartition en camembert), tous deux basés sur `recharts` dans le composant source — **non repris** : Awtodo a déjà ses propres graphiques faits main (`DonutChart`, `BarChart`, voir ci-dessus), ajouter `recharts` juste pour ces deux widgets aurait introduit une deuxième façon de faire des graphiques dans le même projet, pour un gain nul. Seuls la composition visuelle (carte + en-tête + gros chiffre + graphique) et le principe (évolution dans le temps / répartition en camembert) sont repris.

- **`BudgetTrendWidget`** (+ nouveau composant générique `AreaChart`, `frontend/src/components/`) : montant total engagé (OPEX + CAPEX confondues) affiché en évolution cumulative, point par point dans l'ordre chronologique réel des lignes (`BudgetLine.created_at`), pas un découpage 7j/14j/30j comme le composant source — une ligne budgétaire est un événement ponctuel et irrégulier, ce découpage n'aurait pas eu de sens sur ces données. `AreaChart` : SVG fait main (aire remplie sous une ligne, dégradé de remplissage — affordance de donnée standard, pas un fond décoratif interdit par la charte), même logique que `BarChart`/`DonutChart`.
- **Répartition OPEX/CAPEX** : réutilise directement `DonutChart` existant (pas de nouveau composant) avec deux parts (total OPEX, total CAPEX) — différent des deux donuts déjà existants par catégorie (qui détaillent la composition *interne* de chacune, ligne par ligne) : celui-ci montre l'équilibre entre les deux catégories elles-mêmes. Placé dans une nouvelle rangée `budgeting-tab__overview` en tête de l'onglet Budgétisation, au-dessus des deux sections détaillées.

## Scoping des listes par appartenance (nouveau — acté, priorité pour cette passe)

**Statut : implémenté (session du 2026-08-05).** Remonté par Claude Code lors du chantier comptes externes : `GET /api/v1/projects/` ne filtrait par appartenance pour personne, interne ou externe.

**Règle générale :** un utilisateur ne voit (liste **et** détail) que les projets où il a une `ProjectMembership` active, et par extension les tâches/incidents de ces projets. `is_platform_admin` voit tout (visibilité administrative transverse, cohérent avec son rang) ; `organisation_role=admin` **ne** voit **pas** automatiquement tous les projets de son organisation — seulement ceux dont il est membre, comme tout le monde (pas d'exception ici, garde le modèle simple).

- `GET /api/v1/projects/` : filtré aux projets où l'utilisateur courant a une `ProjectMembership` de statut `active`.
- `GET /api/v1/tasks/` et `GET /api/v1/incidents/` : scoping vérifié/audité pour confirmer qu'ils héritent bien de cette même restriction (les filtres "Mes tâches"/"Tâches de mon groupe" existants doivent rester scopés aux projets accessibles, pas élargis par erreur).
- **Détail (`retrieve`) d'un projet/tâche/incident individuel** : si l'utilisateur n'a pas de `ProjectMembership` active sur le projet concerné, retourne **404** (pas 403) — ne pas révéler l'existence de l'objet à quelqu'un qui n'y a pas accès.
- Conséquence naturelle : les comptes `externe` (voir section "Comptes et invitations") héritent de cette même règle sans logique dédiée — ils n'ont par construction de `ProjectMembership` que sur leur(s) projet(s) d'invitation.

**Précisions actées à l'implémentation :**
- **`apps.projects.services.accessible_projects(user)`** : fonction unique (`Project.all_objects.none()` pour un utilisateur anonyme, `Project.all_objects.all()` pour `is_platform_admin`, sinon `Project.all_objects.filter(memberships__user=user, memberships__status="active").distinct()`) — seule source de vérité pour la portée, réutilisée telle quelle par `ProjectViewSet.get_queryset()` et `TaskViewSet.get_queryset()`. `apps.tasks`/`apps.incidents` important `apps.projects.services` : sens de dépendance autorisé (voir hiérarchie des apps).
- **`contributor_projects(user)` (session du 2026-09-10)** : même chose mais **exclut** les appartenances `lecteur` (`memberships__role__in={"chef_de_projet","membre"}`). Portée des écrans dont un lecteur est écarté : `IncidentViewSet`, `BudgetLineViewSet`, `DocSpaceViewSet`, planning, et les statistiques globales. Voir `docs/organisation-et-comptes.md` > "Rôle Lecteur" pour le détail de la séparation *voir* / *contribuer* et les helpers `is_project_member` (toute appartenance) vs `is_project_contributor` (base des gardes en écriture).
- **404 obtenu "gratuitement"** : en scopant `get_queryset()` plutôt qu'en ajoutant une vérification explicite dans `retrieve()`, le comportement DRF standard de `get_object()` (404 si l'objet ne fait pas partie du queryset filtré) donne directement le bon code — pas de logique à dupliquer entre liste et détail. Conséquence non demandée mais cohérente : les actions (`validate`/`claim`/`start`/...), qui appellent toutes `self.get_object()`, renvoient elles aussi 404 pour un non-membre plutôt que 403 (avant, elles renvoyaient 403 via `TaskPermissionError`) — ne cache pas moins d'information qu'avant, juste plus tôt dans le pipeline.
- **Tension notée précédemment, non résolue en tant que telle mais devenue sans objet pour les incidents non-affectés (session du 07/08/2026)** : l'autorisation d'action sur un incident *rattaché à un projet* (`_is_member_via_project`, voir "Boîte de réception des incidents non-affectés" ci-dessus) reste basée sur le `Team` du projet (plus large qu'une `ProjectMembership`), alors que le scoping de liste/détail reste strictement basé sur `ProjectMembership`. Ce cas limite existait déjà et n'a pas été retouché ici (portée hors de cette passe). Ce qui a changé : un incident peut désormais être rattaché **directement** à un groupe (`incident.team`, sans passer par un projet) — pour ce cas-là, autorisation et scoping (`accessible_inbox_teams`) suivent tous les deux la même `TeamMembership`, donc aucun écart équivalent ne s'y introduit. En pratique, les flux d'ajout de membre (onglet Administration du projet, sélection à la création) créent systématiquement une `ProjectMembership`, donc l'écart résiduel (incidents *rattachés à un projet*) ne se manifeste que si quelqu'un est ajouté à un `Team` après coup sans jamais passer par l'onglet Administration du projet.
- Tests dédiés : `apps/projects/tests/test_scoping.py` (liste/détail projet+tâche+incident, `is_platform_admin`, `organisation_role=admin` sans exception, compte `externe`, utilisateur anonyme) et vérification directe de `accessible_projects()` hors HTTP.

### Cache d'appartenances à portée requête (passe perfo, session du 2026-09-10 suite)

Le bloc `permissions` de chaque ligne (voir section suivante) fait appel à `is_project_member` / `is_project_contributor` / `is_project_manager` / `is_active_team_member`, qui font chacun un `SELECT EXISTS` d'appartenance. Sur une liste, ça donne un N+1 franc (`GET /tasks/` mesuré à 1058 requêtes pour 96 lignes).

- **`prefetched_project_roles(user, project_ids)`** (`apps/projects/services.py`) et **`prefetched_team_memberships(user, team_ids)`** (`apps/accounts/services.py`) : deux `@contextmanager`. À l'entrée, ils résolvent **en une requête** tous les rôles/appartenances de `user` sur les ids passés, et posent le résultat dans un `contextvars.ContextVar`. Les helpers `is_project_*` / `is_active_team_member` lisent ce cache s'il est présent **et** concerne le bon utilisateur, sinon retombent sur leur `.exists()` habituel.
- Chaque `list()` de viewset (`ProjectViewSet`, `TaskViewSet`, `IncidentViewSet` + son `inbox`) matérialise la page puis enroule la sérialisation dans le(s) contexte(s). **Hors `list` (détail, `@action`, usage service), rien ne change** — pas de `ContextVar` posé, requêtes normales.
- Complément `select_related` / `Prefetch(to_attr=...)` pour les autres `SerializerMethodField` (`get_members`, `get_current_version_id`, `UserSerializer.get_teams` via `assignee__team_memberships` / `user__team_memberships`) — **appliqués uniquement quand `self.action == "list"`** dans `get_queryset()` : une `@action` qui `get_object()` puis mute puis re-sérialise la même instance verrait sinon un `prefetch_related` figé d'avant la mutation (bug rencontré et corrigé sur `members`).
- Résultat : `GET /projects/` 158 → 6, `GET /tasks/` 1058 → 4, `GET /incidents/` 290 → 4, constant quel que soit le volume. Garde-fou anti-régression : `apps/projects/tests/test_list_performance.py` (budget de requêtes plafonné sur un jeu volumineux).

## Permissions API — flags calculés (acté — "conditionnement d'action aux droits")

**Statut : implémenté (session du 2026-08-05), complément naturel du scoping ci-dessus — le scoping dit qui voit quoi, ce chantier dit qui peut cliquer quoi.**

Le backend expose, dans les réponses API des ressources concernées (tâches, incidents, projets), un objet `permissions` avec des booléens précalculés pour l'utilisateur courant (ex. `can_validate`, `can_reject`, `can_claim`, `can_assign`, `can_start`, `can_complete`, `can_edit_spec`, `can_edit_notepad`, `can_comment`). **Le front ne doit jamais recalculer une règle de rôle/statut lui-même** — il lit uniquement ces flags. Une seule source de vérité (les fonctions de `services.py`, qui déterminent déjà ces règles pour valider les actions), pas de logique dupliquée côté JS.

**Comportement UI :** un bouton d'action dont le flag correspondant est `false` est **complètement masqué**, pas grisé — pas de "avant/après" trompeur (l'utilisateur ne doit jamais voir une action qu'il n'a pas le droit de faire).

**Exception assumée — Kanban :** cette règle de masquage s'applique aux boutons d'action individuels, pas aux colonnes du Kanban (zone structurelle du tableau, pas un bouton isolé — la masquer changerait la mise en page selon qui regarde). Pour le Kanban, la règle déjà actée reste : zone de dépôt **grisée/désactivée** si le drop n'y est pas autorisé (voir section "Correction — périmètre du drag-and-drop dans le Kanban"), pas masquée.

**Précisions actées à l'implémentation :**
- **Pattern "fonction de garde" par app** (`apps/tasks/services.py`, `apps/incidents/services.py`, `apps/projects/services.py`) : chaque règle existe une seule fois, sous la forme `_ensure_can_X(actor, obj)` qui lève l'exception appropriée (permission ou validation) si l'action n'est pas possible. La transition réelle (`validate_task`, `start_incident`, `update_project_notes`...) appelle cette garde et laisse l'exception remonter (403/400 côté vue) ; le flag correspondant (`can_validate_task`, `can_start_incident`...) appelle la **même** garde via `apps.common.permissions.check_permission(fn, *args, catch=(...))`, qui l'exécute et convertit une exception en `False`. Aucune condition de rôle/statut n'existe à deux endroits.
- **`get_task_permissions`/`get_incident_permissions`/`get_project_permissions`** : agrègent les flags d'un objet en un seul dict, appelées par un `SerializerMethodField("permissions")` sur `TaskSerializer`/`IncidentSerializer`/`ProjectSerializer`. Nécessite que `request` soit dans le contexte du serializer — les vues ont été changées de `TaskSerializer(obj).data` à `self.get_serializer(obj).data` partout (y compris dans les `@action` de transition) pour que `self.get_serializer_context()` (qui inclut `request`) soit systématiquement propagé.
- **Flags projet retenus** : `can_edit_spec`, `can_edit_notepad` (même garde sous-jacente `_ensure_can_edit_notes`, réutilisée par `update_spec_section` et `update_project_notepad` respectivement — deux actions distinctes côté frontend, `SpecTab`/`NotesTab`) et `can_manage_members` (garde déjà existante `_require_manager`, utilisée par `ProjectAdminTab` pour remplacer son ancien calcul client `project.members.some(...)`). `can_rename` ajouté côté tâches (action existante, gardée cohérente avec le reste même si non listée nommément dans la demande).
- **Frontend — recalculs remplacés par une lecture de `permissions`** : `TaskDrawer` (Valider/Rejeter/M'attribuer/Démarrer/Clôturer), `TaskCard`/`TasksListPage` (édition inline du titre via `can_rename`), `IncidentDrawer`/`IncidentsPage` (Démarrer/Résoudre/Archiver, zone de commentaire masquée si `can_comment` est faux), `NotesTab` (bouton "Modifier" masqué si `can_edit_spec`/`can_edit_notepad` est faux), `ProjectAdminTab` (`isManager` devient une lecture directe de `project.permissions.can_manage_members`). Seule exception : `lib/taskTransitions.ts::isDropAllowed`, qui lit désormais `task.permissions.can_start`/`can_complete` au lieu de recalculer `task.assignee?.id === currentUser.id` — la logique de calcul a donc, elle aussi, migré vers les flags, seul le traitement visuel (grisé, pas masqué) reste l'exception actée pour le Kanban.

## Projets — Hub complet (Cahier des charges / Bloc-notes / Roadmap / Maintenance)

**Statut : acté, révision élargie.** Le "détail projet" n'est pas qu'une liste de tâches — c'est le hub de tout le cycle de vie d'un projet. Workflow cible explicite : (1) définir le projet et ses besoins via un cahier des charges → (2) prendre des notes utiles en continu → (3) créer des tâches pour suivre le déroulement et construire une roadmap → (4) suivre la maintenance du projet (incidents).

**Vue détail projet, 7 onglets au total** (4 décrits ci-dessous + Administration, voir `docs/organisation-et-comptes.md` > "Onglet Administration sur le hub projet" + Statistiques/Budgétisation, voir sections dédiées plus haut dans ce fichier) :

### 1. Cahier des charges — structuré en sous-sections (implémenté — session du 2026-08-05, nuit)

**Statut : implémenté. Remplace l'ancien champ `spec_content` (texte libre unique), retiré du modèle `Project`** — remontée client : le cahier des charges doit être composé de sous-parties non obligatoires, l'utilisateur choisissant lesquelles activer.

- **Modèle `SpecSection`** (`apps/projects/models.py`) : une ligne par `(project, section_key)`, `section_key` en **12 valeurs fixes** (choices Django, pas de taxonomie personnalisable par projet — cohérent avec la philosophie v1) : `contexte`, `objectifs`, `besoin`, `perimetre`, `exigences_fonctionnelles`, `exigences_techniques`, `contraintes`, `livrables`, `planning`, `budget`, `organisation`, `annexes`. Champs `is_active` (cochée dans le "sommaire") et `content` (markdown libre). Créée à la demande (`get_or_create`), jamais pré-créée pour les 12 sections à la création du projet.
- **Pas de `StatusLifecycleModel`** : ce n'est pas une entité métier avec un cycle de vie (comme une tâche/un incident), juste une subdivision structurelle de `Project` — **décocher une section ne vide pas son `content`** (l'utilisateur peut la recocher plus tard sans perdre ce qu'il avait écrit), donc rien à "supprimer" au sens de la règle transverse.
- **Endpoints** : `GET /api/v1/projects/{id}/spec-sections/` (tout membre — renvoie toujours les 12 sections, synthétisées à `is_active=False`/`content=""` si jamais touchées, sans créer de ligne pour une simple lecture) ; `PATCH /api/v1/projects/{id}/spec-sections/{section_key}/` (tout membre, mêmes droits que le reste du cahier des charges — `is_active` et/ou `content`, au moins un des deux requis).
- **Frontend (`SpecTab.tsx`) — accordéon plutôt qu'un sommaire à cocher (révisé — session du 2026-09-21).** Retour direct : "plutôt que cocher sur les cases à déplier, ce serait mieux d'avoir un accordéon". Déplier/replier une section **est** désormais l'action d'inclusion — ouvrir une section vide l'ajoute au cahier des charges (`is_active=true`), la replier l'en retire, remplaçant la case à cocher du sommaire deux colonnes précédent. Pour un chef de projet (`can_edit_spec`), les 12 sections sont listées dans un `Accordion` **contrôlé** (`value`=sections actives, `onValueChange` déclenche `PATCH .../spec-sections/{key}/` avec `is_active`) — chaque section ouverte contient son contenu (même pattern lecture/édition que le bloc-notes : `MarkdownView` en lecture, `<textarea>` + Enregistrer/Annuler en édition, bouton "Modifier" en haut de la section). Pour un non-éditeur, seules les sections déjà actives sont listées, dans un `Accordion` **non contrôlé** (déplier/replier reste possible pour lire, sans aucun appel réseau ni effet sur `is_active` — la case à cocher désactivée-mais-visible de l'ancienne version n'a plus d'équivalent, un lecteur ne peut simplement pas faire apparaître une section vide).
- **`components/Accordion.tsx`** (nouveau, générique) : idée reprise d'un snippet Base UI fourni, réécrite aux conventions du repo (pas de Tailwind, pas de `@/components/base-ui/*`, pas de Radix) — composition `Accordion`/`AccordionItem`/`AccordionTrigger`/`AccordionContent`, anim `motion` (hauteur), mode contrôlé ou non contrôlé (`value`/`onValueChange` optionnels). Réutilisé aussi par le panneau "À planifier" du planning (voir plus bas dans ce fichier).

### 2. Bloc-notes
- Champ `notepad_content` sur `Project` (markdown, texte libre) + `notepad_updated_at`, via `PATCH /api/v1/projects/{id}/` (`ProjectNotepadUpdateSerializer`/`update_project_notepad` — anciennement `update_project_notes`, renommé après le retrait de `spec_content` de ce même endpoint).
- Édition libre par tout membre du projet.
- Rendu markdown en lecture, édition en texte brut (pas d'éditeur WYSIWYG en v1). Pas d'historique de versions — le contenu s'écrase à l'édition. (Le cahier des charges, structuré en sous-sections depuis la passe ci-dessus, ne partage plus cet endpoint.)

### 3. Tâches — deux vues
- **Vue Kanban** (déjà existante) : exécution par statut, glisser-déposer.
- **Vue Roadmap** (frise temporelle, style Gantt simplifié) : **chantier séparé, pas dans la prochaine passe** — voir note d'implémentation ci-dessous. Chaque tâche ayant une deadline est représentée par un segment allant de sa date de création à sa deadline sur un axe temporel. Les tâches sans deadline sont listées à part, hors frise (pas de segment sans date de fin connue).

### Spécification détaillée — Vue Roadmap (Passe B)

**Direction visuelle validée sur maquette** (`maquette-roadmap-hub-projet.html`) : segments en pilule arrondie (pas de rectangles pleins), couleur = priorité (réutilise la rampe déjà actée), longueur = durée réelle (création → deadline) — priorité et durée sont deux axes volontairement découplés, ne jamais faire varier la longueur d'un segment selon sa priorité. Ligne "Aujourd'hui" en accent. Élévation au survol des segments (cohérent avec le principe acté plus haut).

**Correction — lisibilité et présentation.** La Roadmap doit être présentée **dans une carte dédiée**, avec un **fond légèrement plus clair que le fond de page** (surface distincte, pas la même teinte que l'arrière-plan général — cohérent avec le traitement "carte" déjà utilisé ailleurs dans l'app), et un **grillage aligné sur l'axe temporel** (lignes verticales fines au niveau de chaque graduation mensuelle/hebdomadaire, pas seulement le libellé de mois flottant sans repère visuel) pour que la position d'un segment dans le temps se lise d'un coup d'œil, pas seulement par calcul mental depuis les libellés.

**Statut : implémenté (session du 2026-08-05).** Le grillage (`.roadmap__gridline` sur la ligne d'axe, `.roadmap__row-gridline` répété sur chaque ligne de tâche, mêmes positions `left: {gridline.position}%` que les libellés de graduation) existait déjà dans `RoadmapView.tsx`/`.css` avant cette passe — seule la carte dédiée manquait. Ajoutée en enveloppant la légende + la zone scrollable de la frise dans un nouveau conteneur `.roadmap__card` (`background: var(--color-surface)`, `border: 1px solid var(--color-border)`, `border-radius: var(--radius-md)`, `padding: var(--space-5)`) — même token de surface que `.project-card`, pas une teinte propre à la Roadmap. La liste "Sans échéance" reste hors de la carte (élément distinct, pas une "carte imbriquée").

**Comportements actés :**
- **Fenêtre temporelle : auto-ajustée**, calculée dynamiquement sur les dates réelles des tâches du projet (min `created_at` → max `deadline`, sur les tâches actives avec deadline uniquement). Pas de fenêtre fixe.
- **Tâches archivées exclues de la roadmap** — seules les tâches actives (non archivées, non rejetées) avec une deadline apparaissent sur la frise.
- **Retard (deadline passée, tâche toujours active) : traitement gradué selon la priorité**, pas un indicateur uniforme :
  - Priorité `critique` ou `haute` + en retard → icône d'alerte visible sur le segment, en plus de sa couleur de priorité habituelle
  - Priorité `moyenne` ou `basse` + en retard → aucun traitement spécial, la couleur de priorité suffit
- **Rendu** : positionnement CSS pur (pas de librairie de Gantt tierce), cohérent avec le reste du projet.
- **Granularité des graduations temporelles** : mensuelle si l'étendue calculée dépasse ~2 mois, hebdomadaire sinon.
- **Tri des lignes** : par deadline croissante.
- **Clic sur un segment** : ouvre le même drawer de détail que le Kanban, pas une nouvelle interface.
- **Responsive** : scroll horizontal sous une certaine largeur d'écran, pas de repli en liste simple.
- Les deux vues sont accessibles depuis l'onglet "Tâches" (bascule Kanban/Roadmap, pas deux onglets séparés).

### 4. Incidents (renommé depuis "Maintenance" — session du 07/08/2026)
- Reprend les incidents du projet (liste + drawer de détail + commentaires, une fois ce chantier fait) directement dans le hub — pas besoin d'aller sur l'écran Incidents global et de filtrer par projet manuellement.
- Aucune nouvelle logique métier ici : c'est un réemploi contextualisé des composants Incidents déjà prévus (`IncidentsPage` avec `scopedProject`).
- Seul le libellé de l'onglet a changé ("Maintenance" → "Incidents", `ProjectDetailView.tsx`) — l'identifiant interne (`Tab = "maintenance"`) n'a pas été renommé, la fonctionnalité était déjà en place avant ce renommage.

**Séquencement (deux passes, pas une seule) — statut : les deux passes sont implémentées (session du 2026-08-04, faites à la suite l'une de l'autre dans la même session sur demande explicite) :**
- **Passe A** : cahier des charges + bloc-notes (champs + édition), structure en 4 onglets avec Kanban existant dans "Tâches" et onglet "Maintenance" (incidents scopés au projet, en réutilisant le détail incident/commentaires construit dans la même passe).
- **Passe B** : vue Roadmap/Gantt simplifié dans l'onglet Tâches.

**Précisions actées à l'implémentation (Passe A) — ⚠️ `spec_content` superseded, voir "1. Cahier des charges" plus haut (session du 2026-08-05, nuit) :**
- `spec_content`/`notepad_content` : édition en texte brut dans un `<textarea>`, rendu markdown en lecture via un petit composant maison (`frontend/src/components/MarkdownView.tsx`) — pas de dépendance ajoutée (`marked`, `react-markdown`...). Sous-ensemble volontairement restreint : titres `#`/`##`/`###`, **gras**, *italique*, `code`, liens `[texte](url)`, listes à puces/numérotées, paragraphes. Génère des éléments React directement (pas de `dangerouslySetInnerHTML`) — aucune surface XSS à traiter même si le contenu est écrit par n'importe quel membre du projet. **Le rendu markdown (`MarkdownView`) reste valable tel quel pour les sous-sections du cahier des charges** — seul le stockage en un champ unique `spec_content` a été remplacé par `SpecSection`.
- `PATCH /api/v1/projects/{id}/` : à l'origine un seul serializer (`ProjectNotesUpdateSerializer`, `spec_content`/`notepad_content` optionnels) — **`spec_content` retiré de cet endpoint**, qui ne gère plus que `notepad_content` (`ProjectNotepadUpdateSerializer`/`update_project_notepad`, champ désormais requis). Permission inchangée : `_require_member` (n'importe quel membre du projet, pas réservé au chef de projet — cohérent avec "édition libre par tout membre").
- Onglet Maintenance : `IncidentsPage` a gagné une prop `scopedProject?: Project` plutôt qu'un nouveau composant — quand fournie, verrouille le filtre projet, masque le sélecteur de projet et la colonne "Projet" de la liste (redondante une fois scopée). Aucune nouvelle logique métier, conforme au principe de réemploi contextualisé.

**Précisions actées à l'implémentation (Passe B — Roadmap) :**
- Longueur minimale de segment (`min-width` CSS + plancher de 1.5% en largeur calculée) pour qu'une tâche à échéance très proche de sa création reste cliquable/visible — n'affecte pas le calcul de position, seulement un plancher visuel pour les cas limites (durée quasi nulle).
- Composant auto-suffisant (`RoadmapView.tsx`) sur le même modèle que `KanbanBoard`/`TasksListPage` : fetch de tâches, hook `useTaskTransitions`, `TaskDrawer` + `RejectDialog`/`CompleteDialog` propres — pas d'état partagé avec le Kanban au-delà du composant `TaskDrawer` réutilisé, cohérent avec le pattern déjà en place où chaque vue liste est autonome plutôt que de forcer un state manager commun.

## Corrections UI — constatées sur captures d'écran (session du 04/08/2026, post-passe hub/roadmap)

**Statut : implémenté (session du 2026-08-04, soir).**

### 1. Dimensionnement du drawer de détail (tâche/incident)

Le drawer apparaît actuellement comme une **carte flottante** — coins arrondis, ne couvre pas toute la hauteur de l'écran (espace visible au-dessus et en dessous), scrollbar interne visible dans un espace réduit. Donne une impression de "petite fenêtre bizarre", pas d'un vrai panneau latéral. À corriger :
- Position fixe ancrée au bord droit, hauteur = 100% du viewport (`top: 0`, `bottom: 0`), sans marge au-dessus ni en dessous.
- Pas de coin arrondi sur les bords qui touchent l'écran (haut, bas, droite) — un arrondi flottant n'a pas de sens pour un panneau ancré au bord.
- Backdrop qui assombrit le reste de l'écran pendant que le drawer est ouvert (à vérifier si pas déjà présent).
- Le contenu (description/historique/commentaires) défile naturellement dans la hauteur disponible du panneau, pas dans une sous-boîte visuellement contrainte.
- S'applique au composant partagé par tâches et incidents (`TaskDrawer` et son équivalent incident).

### 2. Dialog de création de projet — contenu qui déborde du viewport

Le formulaire déborde par le haut : le titre du dialog et le champ "Nom du projet" ne sont pas visibles, coupés au-dessus de la fenêtre. Problème de centrage/hauteur du dialog, pas de scroll interne correctement géré. À corriger :
- Le dialog doit être centré verticalement OU plafonné à une hauteur maximale du viewport (ex. `max-height: 90vh`) avec son propre scroll interne si le formulaire dépasse cette hauteur — jamais de contenu qui déborde au-dessus de `y: 0`.
- Vérifier si le même bug affecte les dialogs de création de tâche/incident (probablement un composant de dialog partagé) — corriger à la source plutôt que dialog par dialog si c'est le cas.

### 3. Visibilité de la Roadmap

Les segments de la frise sont peu contrastés (remplissage sombre proche de la couleur de fond), rendant la priorité difficile à distinguer d'un coup d'œil ; les graduations mensuelles sont trop discrètes pour être lisibles confortablement. À corriger :
- Renforcer le contraste des segments : fond teinté clair + bordure/texte dans la couleur de priorité pleine (cohérent avec le traitement des badges de priorité ailleurs dans l'app), pas un aplat sombre uni.
- Ajouter une légende de couleurs de priorité sur la vue Roadmap (comme sur la maquette de référence `maquette-roadmap-hub-projet.html`).
- Renforcer la lisibilité des graduations temporelles (contraste et/ou taille du texte des libellés de mois/semaines).

**Précisions actées à l'implémentation :**
- **Cause racine du drawer/dialog "flottant" (1 et 2, même origine) :** `.view-transition` (transition de page ajoutée plus tôt cette session — voir "Transitions et profondeur visuelle") anime `transform: translateY(...)`. Avec `animation-fill-mode: both`, un `transform` non-`none` reste appliqué en continu, même `translateY(0)` en fin d'animation — et par la spec CSS, tout ancêtre avec un `transform` non-`none` devient le containing block des descendants en `position: fixed`, au lieu du viewport. Le drawer/dialog, rendus comme descendants de `.view-transition`, étaient donc positionnés relativement à cette zone de contenu paddée (pas edge-to-edge, pas pleine hauteur) au lieu du viewport — exactement le symptôme "petite fenêtre flottante". Corrigé en retirant le `transform` de l'animation (fondu seul — CLAUDE.md autorisait déjà "fondu **et/ou** léger déplacement"), ce qui règle le bug pour **tous** les overlays `position: fixed` de l'app d'un coup, pas seulement le drawer et le dialog de projet.
- **Bug distinct sur les dialogs de création (2) :** `.xxx-create-dialog` est un flex item dans un overlay centré (`display: flex; align-items: center`) avec `max-height` + `overflow-y: auto`. Un flex item a par défaut `min-height: auto` (= hauteur intrinsèque du contenu), qui **prime sur `max-height`** quand le contenu est plus haut que le viewport — `overflow-y: auto` n'engageait donc jamais, et l'excédent débordait au-dessus de `y: 0` sous l'effet du centrage. Trouvé en le vérifiant dans les trois dialogs de création (projet/tâche/incident, même pattern dupliqué) — corrigé par un `min-height: 0` sur chacun. Vérifié via `npm run build` + relecture du raisonnement CSS (pas de rendu navigateur possible dans cet environnement — à confirmer visuellement).
- **Roadmap :** fond des segments passé à `color-mix(in srgb, var(--priority-X-text) 22%, transparent)` (teinte translucide de la couleur "text", vive dans les deux thèmes) + bordure 1.5px pleine dans la même couleur — remplace l'ancien `background: var(--priority-X-bg)`, qui est sombre en mode sombre (pensé pour du texte sur badge, pas un remplissage de grande surface) et se fondait dans le fond de page. Légende ajoutée au-dessus de la frise (4 pastilles, même traitement couleur que les segments). Graduations : couleur passée de `--color-text-muted` à `--color-text`, poids 600, taille 11px→12px.

## Documentation de projet (implémenté — session du 2026-09-03, étoffé le 2026-09-23, le 2026-10-06)

App `apps/documentation/` (label `documentation`). Onglet « Documentation » du hub projet, **visible uniquement pour un chef de projet** (`permissions.can_edit_documentation`, ajouté à `get_project_permissions`). Objectif : de la **documentation utilisateur** du produit, hébergée dans Awtodo et partageable en lecture publique.

### Documentation de l'API — Swagger (session du 2026-11-05)

Page `GET /api/v1/docs-api/`, schéma `GET /api/v1/schema/`, lien depuis Administration > Intégrations. **Schéma filtré selon l'appelant** (`SERVE_PUBLIC=False`) : sans authentification, seuls les endpoints publics (connexion, invitations, documentation publique…) et le bouton « Authorize » sont visibles ; l'API complète apparaît après saisie d'une clé API (`Api-Key awt_…`) ou d'un jeton. Une clé invalide reçoit un 401. Un schéma entièrement protégé rendrait « Authorize » inaccessible, d'où ce choix.

- **CSP** : `config/api_docs.py::ApiDocsView` est la seule page autorisée à charger le CDN de Swagger UI (`cdn.jsdelivr.net`, version figée), sans `unsafe-inline` pour les scripts. Le reste du site garde le CSP strict d'`apps.common.middleware`.
- **Description des opérations** : chaque app décrit ses actions dans son `schema.py`, appliqué aux vues par décorateur (helpers dans `apps/common/schema.py`). Tout nouvel endpoint doit y être déclaré, sinon il hérite du serializer de l'entité. Contrat vérifié par `apps/integrations/tests/test_openapi.py`.
- **Limite** : les réponses des modules Planning, Documentation et Dashboards sont des objets génériques (dicts assemblés par les services) ; leurs corps de requête sont, eux, détaillés.

### Améliorations du 2026-11-05 — pièces jointes par API, couleurs par zone, bandeaux

Cadrage via `AskUserQuestion`.

- **Pièces jointes du « Support d'utilisation ».** Nouveau modèle `DocAttachment` (`page`, `filename`, `content_type`, `size`, `data`, `uploaded_by`, statut `active`/`archive`, jamais supprimé physiquement), stocké **en base** faute de stockage de fichiers avant AWS. **5 Mo par fichier**, pages actives de la section `support` uniquement. Les listes passent par `.defer("data")` : les octets ne sont lus qu'au téléchargement.
  - **Formats** (`services._ATTACHMENT_FORMATS`, liste blanche par extension) : PDF, PNG, JPEG, GIF, WebP, Word, Excel, PowerPoint, ZIP, TXT, CSV, MD. La signature des octets doit correspondre à l'extension ; pour le texte, seule l'absence d'octet nul est contrôlée. Le type annoncé par le client est ignoré. HTML et SVG sont refusés (script embarqué possible), et tout fichier est servi en `Content-Disposition: attachment` avec `nosniff`.
  - **Droits** : chef de projet, ou **clé API de l'organisation du projet** (`automation_projects`, `_is_org_service_account`). Une clé API n'a accès qu'à ces endpoints et à la personnalisation (`GET`/`PATCH .../appearance/`), pas au reste de la documentation (404). Sa réponse `space` contient le jeton du lien public. Dépôt et retrait journalisés dans l'historique du projet.
  - **Connecteur MCP** : ne peut pas déposer de fichier (il n'envoie que du JSON, l'endpoint attend du multipart).
  - **Public** : fichier accessible seulement si la page est publiée, le lien actif et la pièce non retirée.
  - **Pas de quota par projet** : chaque fichier compte sur les 500 Mo de Supabase. À migrer vers S3 avec l'infra AWS.
- **Couleurs par zone de la page publique.** `DocSpace.theme_colors` (`{zone: "#RRGGBB"}`, zones `background`/`content`/`sidebar`/`tabs`/`header`/`footer`, plus `<zone>_text` pour la couleur du texte de chaque zone, calculée selon le fond si absente), fusionné zone par zone (`""` rétablit la valeur par défaut). `accent_color` est désormais validé (`#RRGGBB`). Une couleur choisie s'impose quel que soit le thème clair/sombre du visiteur ; une zone vide suit le thème. Voir `docs/charte-graphique.md`.
- **Bandeaux d'en-tête et de pied de page.** `header_content`/`footer_content` sont désormais du Markdown, rendus en bandeaux pleine largeur **persistants** : en-tête, onglets et pied de page restent visibles, seuls le sommaire et le contenu défilent (auparavant du texte brut dans la barre latérale). Hauteur d'un bandeau plafonnée à 30 % de l'écran (20 % sur mobile). `DocSpace.show_powered_by` (défaut vrai) masque la mention « Documentation propulsée par Awtodo », qui passe dans le pied de page.
- **Correctif — images Markdown.** `MarkdownView` n'affichait pas les images (`![x](…)` donnait « ! » suivi d'un lien), y compris celles insérées dans les pages depuis le 2026-09-23. Elles s'affichent maintenant partout où ce composant est utilisé, à condition d'être embarquées (`data:image/`, bouton « Insérer une image ») : le CSP du site (`img-src 'self' data:`) bloque toute image externe, une image en `http(s)` est donc rendue comme un lien.

### Améliorations du 2026-10-06

Trois demandes directes groupées dans une même session.

- **Fiche « Contributeurs » personnalisable à la main.** `DocEntry.contributor_rows` (nouveau `JSONField` nullable, `[{"name": str, "role": str}]`) — présence/absence du champ, pas un booléen séparé, qui discrimine "personnalisée" vs "auto-générée" (`description` reste le Markdown rendu dans les deux cas, pour ne rien casser côté affichage/export existant). `PATCH .../contributors/` (`update_contributors_entry`, réservé au chef de projet comme `generate_contributors_entry`) remplace la liste et régénère `description` à partir des lignes fournies. **Régénérer écrase** une liste personnalisée (décision actée avec l'utilisateur : "Écraser avec confirmation" — la confirmation elle-même est un `window.confirm` côté `DocumentationTab.tsx`, pas une étape serveur) : `generate_contributors_entry` remet systématiquement `contributor_rows=None`. Page publique : la fiche s'affiche en liste structurée nom/rôle (`EntrySection`, `PublicDocsPage.tsx`) quand `contributor_rows` est renseigné, sinon comme avant (Markdown).
- **Deux arbres de pages — Documentation / Support d'utilisation.** Nouveau `DocPage.section` (`"documentation"` | `"support"`, défaut `"documentation"` — aucune migration de données nécessaire, tout le contenu existant reste dans l'arbre "documentation"). Un parent et son enfant doivent être dans la **même section** (gardé dans `create_page`/`update_page`, sinon `DocsValidationError`) — pas de contrainte DB, même doctrine que la limite de profondeur à 2 niveaux. `get_documentation_bundle` renvoie désormais `pages` **et** `support_pages` (deux arbres indépendants, même forme) ; même chose côté public (`get_public_docs` → `pages`/`support_pages`). Sur la page publique (`PublicDocsPage.tsx`), deux onglets de premier niveau **« Documentation »** / **« Support d'utilisation »**, stylés à l'identique de la barre `BinderTabs` interne (classes `.binder-tabs`/`.binder-tab` réutilisées directement, pas le composant — couplé à la navigation interne `ViewName`) : "Documentation" regroupe tout l'existant (pages, fonctionnalités, résolutions, contributeurs), "Support d'utilisation" n'affiche que son propre arbre de pages pour l'instant. **Richesse différée explicitement par l'utilisateur** (pièces jointes, génération de page en Markdown) — voir CLAUDE.md > "Reste à faire".
- **Incidents résolus — remontée automatique, sans passer par la file "à documenter".** Contrairement aux tâches (`task_completed` → `PendingDocEntry`, étape manuelle de conversion inchangée — "Incidents seulement" explicitement demandé), un incident résolu crée désormais directement une fiche `kind="resolution"` en statut `brouillon` (`create_resolution_entry_from_incident`, appelée depuis `_on_incident_resolved` à la place de l'ancien `PendingDocEntry.objects.get_or_create(...)`). La « main sur l'affichage » demandée par l'utilisateur est le mécanisme `DocEntry.status` déjà existant (`brouillon`/`publie`/`archive`) — rien de nouveau à ce niveau, publier/dépublier suffit. Idempotent par construction (`DocEntry.all_objects.filter(space=..., kind="resolution", source_incident=incident).exists()` avant création) : un second envoi du signal (ou un rejeu) ne crée pas de doublon. Migration `0003_page_sections_and_contributor_rows` inclut une étape de données (`RunPython`) qui convertit toute `PendingDocEntry(kind="resolution", status="en_attente")` laissée en plan au moment de la migration en fiche brouillon équivalente, pour ne pas perdre d'incidents déjà résolus avant ce changement.

### Améliorations du 2026-09-23 (retours groupés, après une revue de l'onglet)

- **Horodatage.** `DocPage`/`DocEntry` exposent désormais `created_at`/`updated_at` dans leurs dicts (`TimeStampedModel` les portait déjà, seul l'exposé manquait) — affiché dans `DocumentationTab.tsx` (date de dernière modification d'une page, date de création d'une fiche) et sur la page publique (date sous chaque fiche).
- **Versionning des fiches.** `DocEntry.version` (FK nullable vers `projects.ProjectVersion`, `on_delete=SET_NULL`) — "faire remonter des fiches pour le versionning : ajout de la V1, ajout de la V2". Renseigné automatiquement à la version de la tâche source quand une fiche vient de la file "à documenter" (`create_entry_from_pending`, `pending.task.version` — un incident n'a pas de version, `None` dans ce cas). Modifiable à la main sinon (`update_entry(version=...)`, sentinelle `_UNSET` : `None` explicite détache la fiche de toute version, absent = inchangé). Exposé côté public (`version_label`) et affiché en badge sur les fiches publiées.
- **Recherche.** Pas de nouvel endpoint — un filtre texte 100 % frontend (`DocumentationTab.tsx`, sur `title`/`content` ou `title`/`description`) suffit au volume de contenu par projet ; le bundle est déjà chargé intégralement en un seul appel.
- **Images dans les pages.** Pas de stockage de fichiers disponible (S3/boto3 explicitement bloqué tant que l'infra AWS n'est pas détaillée, voir CLAUDE.md > Stack technique) — tranché avec l'utilisateur : les images sont encodées en base64 et embarquées directement dans le Markdown (`![alt](data:image/...;base64,...)`), zéro dépendance/infra supplémentaire, plafonnées à ~1,5 Mo côté frontend pour limiter le gonflement de la page. Purement frontend, `DocPage.content` est déjà un `TextField` sans limite de taille pratique.
- **Notifications au chef de projet.** Nouveau verb `Notification.verb = "doc_entry_pending"` — envoyé à **chaque** chef de projet actif du projet (un projet collaboratif peut en avoir plusieurs) dès qu'une ligne est réellement créée dans la file "à documenter" (`apps.documentation.signals`, `apps.notifications.services.notify_doc_entry_pending` — réutilise les FK `task`/`incident` déjà existantes sur `Notification`, pas de nouveau champ). `apps.documentation` importe directement `apps.notifications` (plus bas dans la hiérarchie de dépendances, sens autorisé).
- **Fiche « Contributeurs au projet ».** Nouvelle valeur `DocEntry.kind = "contributeurs"` — une seule fiche par espace (`get_or_create` sur `(space, kind)`), régénérée à la demande (`generate_contributors_entry`, `POST .../contributors/generate/`) : c'est un instantané de l'équipe active au moment de l'appel (liste par rôle, chef de projet/membre/lecteur), pas un journal — aucune notion de "à documenter" pour ce kind.
- **Personnalisation de la page publique.** Nouveaux champs `DocSpace.accent_color`/`header_content`/`footer_content` (`update_space_appearance`, `PATCH .../appearance/`) — **s'applique uniquement à la page publique**, l'écran d'édition dans Awtodo garde l'habillage standard. Couleur appliquée en overridant le jeton CSS `--color-accent` sur le conteneur racine de `PublicDocsPage` (cascade pure, pas de nouvelle classe par couleur).
- **URL personnalisée du lien public.** Décision explicite avec l'utilisateur : le token reste la seule source de non-devinabilité — `DocSpace.custom_slug` n'est qu'un **préfixe cosmétique lisible** embarqué dans `public_token` lui-même (`_generate_token(slug)` → `f"{slug}-{secrets.token_urlsafe(24)}"`), jamais une clé de recherche séparée. `set_public_slug` (`PATCH .../public-link/slug/`) régénère `public_token` s'il existe déjà (même principe qu'une rotation — l'ancien lien cesse de fonctionner), sinon se contente de mémoriser le slug pour la prochaine activation.

### Modèles

- **`DocSpace`** — un par projet (`OneToOneField(Project)`, `related_name="doc_space"`). Créé à la demande (`get_or_create`) au premier accès. Pas de `StatusLifecycleModel` (suit le projet). Champs : `is_public` (bool), `public_token` (`CharField(64)`, `unique`, `null` tant que jamais activé). Révoquer = `public_token=None` + `is_public=False`. Régénérer = nouveau token (`secrets.token_urlsafe(32)`).
- **`DocPage`** — page Markdown arborescente. `StatusLifecycleModel` (`brouillon` / `publie` / `archive` ; `ACTIVE_STATUSES = {brouillon, publie}`). `space` FK, `parent` self-FK **limité à 2 niveaux** (garde `create_page`/`update_page` : refuse un parent qui a lui-même un parent, refuse de re-parenter une page ayant des enfants), `title`, `slug` (unique par espace hors archivées, contrainte partielle), `content`, `order`, `section` (`documentation` | `support`, défaut `documentation` — session du 2026-10-06, un parent et son enfant doivent être dans la même section). « Supprimer » = `status="archive"` ; les enfants directs sont remontés au parent de la page archivée.
- **`DocEntry`** — fiche structurée, un seul modèle pour les trois kinds via `kind` (`fonctionnalite` | `resolution` | `contributeurs`). `StatusLifecycleModel` même cycle. `space` FK, `title`, `description` (Markdown), `order`, `source` (`manuelle` | `tache` | `incident` | `cahier_des_charges`), `source_task` / `source_incident` (FK nullables `SET_NULL`), `contributor_rows` (`JSONField` nullable, session du 2026-10-06 — non-null uniquement sur la fiche "contributeurs" personnalisée à la main).
- **`PendingDocEntry`** — file « À documenter ». `StatusLifecycleModel` (`en_attente` / `traitee` / `ignoree`). `space` FK, `kind`, `task` **ou** `incident` (`OneToOneField` nullables, `CheckConstraint` « exactement un des deux »), `entry` FK (renseignée quand `traitee`).

Les trois modèles `StatusLifecycleModel` déclarent `default_manager_name = base_manager_name = "all_objects"` dans leur `Meta` (piège Django documenté dans `CLAUDE.md`). Régression couverte par `apps/documentation/tests/test_models.py`.

### File « À documenter » — alimentation automatique

Deux signaux Django **nouveaux**, consommés par `apps/documentation/signals.py` (jamais d'import inverse — règle de dépendances) :

- **`apps.tasks.signals.task_completed`** (kwargs `task`, `actor`) — émis en fin de `complete_task`. Le récepteur crée une `PendingDocEntry(kind="fonctionnalite")` dès que le projet a déjà un `DocSpace`, **quel que soit le type** de la tâche (depuis le 2026-10-09 — avant, seulement `ajout`/`evolution` ; filtre retiré avec la personnalisation des types par groupe, le chef de projet ignore ce qui ne mérite pas de fiche).
`get_or_create(task=…)` → idempotent.

**Incidents : plus de file "à documenter" depuis le 2026-10-06.** `apps.incidents.signals.incident_resolved` (kwargs `incident`, `actor`) déclenche désormais directement `create_resolution_entry_from_incident` (`DocEntry(kind="resolution", status="brouillon", source="incident")`), sans `PendingDocEntry` intermédiaire — "une main sur l'affichage" via le statut `brouillon`/`publie` déjà existant de la fiche, pas via une file de curation séparée. Idempotent par vérification explicite (`DocEntry.all_objects.filter(space=..., kind="resolution", source_incident=incident).exists()`) avant création.

### API — endpoints authentifiés (`/api/v1/docs/`, chef de projet)

`DocSpaceViewSet` (`GenericViewSet`, `lookup_field="project_id"` = UUID du projet). `DocsPermissionError` → 403, `DocsValidationError` → 400 (via `handle_exception`).

| Méthode / chemin | Effet |
|---|---|
| `GET /api/v1/docs/{project_id}/` | agrégat : `{ space, pages (arbre "documentation"), support_pages (arbre "support", session 2026-10-06), features, resolutions, contributors, pending_features, pending_resolutions }` |
| `POST .../pages/` | crée une page (`title`, `parent_id?`, `content?`, `section?` — `documentation` par défaut, session 2026-10-06) |
| `PATCH .../pages/{page_id}/` | `title?`, `content?`, `parent_id?` (absent = inchangé, `null` = racine — rejeté si l'enfant et le nouveau parent ne sont pas dans la même `section`), `order?` |
| `POST .../pages/{page_id}/publish/` · `/unpublish/` | bascule `status` |
| `DELETE .../pages/{page_id}/` | archive (204) |
| `POST .../entries/` | crée une fiche (`kind`, `title`, `description?`) |
| `PATCH .../entries/{entry_id}/` · `POST .../publish/` · `/unpublish/` · `DELETE` | comme les pages (DELETE renvoie la fiche archivée) |
| `POST .../seed-from-spec/` | une fiche brouillon `kind=fonctionnalite` par bloc de la section `exigences_fonctionnelles` du cahier des charges (dé-doublonnage sur le titre ; 400 si section vide) |
| `POST .../pending/{pending_id}/create-entry/` | crée une fiche pré-remplie (titre + description de la tâche/incident), passe le pending à `traitee` |
| `POST .../pending/{pending_id}/ignore/` | pending → `ignoree` (204) |
| `POST .../public-link/` · `POST .../public-link/rotate/` · `DELETE .../public-link/` | active / régénère / révoque le lien public — renvoie `{ space }` |
| `PATCH .../public-link/slug/` | change le préfixe lisible du lien (`slug`), régénère `public_token` si un lien est déjà actif — session du 2026-09-23 |
| `GET .../appearance/` · `PATCH .../appearance/` | lit · modifie la personnalisation de la page publique (`accent_color?`, `theme_colors?`, `header_content?`, `footer_content?`, `show_powered_by?`) — **membre ou clé API** en lecture, **chef de projet ou clé API** en écriture, toute modification journalisée (`appearance_updated`) |
| `GET .../support-pages/` | pages du support et leurs pièces jointes, sans le contenu — **chef de projet/membre ou clé API** |
| `POST .../pages/{page_id}/attachments/` | dépose une pièce jointe (multipart, champ `file`, 5 Mo max) — **chef de projet ou clé API** |
| `GET .../pages/{page_id}/attachments/{attachment_id}/` · `DELETE` | télécharge · retire (statut `archive`, 204) — **membre ou clé API** en lecture, **chef de projet ou clé API** en retrait |
| `POST .../contributors/generate/` | (re)génère la fiche unique "Contributeurs au projet" — remet `contributor_rows` à `null` (écrase une personnalisation manuelle) |
| `PATCH .../contributors/` | remplace la liste personnalisée (`rows: [{name, role}]`) — session du 2026-10-06 |

### API — endpoint public (`AllowAny`, sans authentification)

`GET /api/v1/docs/public/{token}/` → `{ project_name, pages (arbre "documentation", publiées seulement), support_pages (arbre "support", publiées seulement), features, resolutions, contributors }`. `404` si token vide, inconnu, ou `is_public=False`. **Seul le contenu `status="publie"` est exposé** ; une page publiée dont le parent ne l'est pas est remontée à la racine. Aucune donnée de gestion (tâches, membres, budget, incidents) n'est jamais renvoyée. Voir `CLAUDE.md` > Stack technique > Auth pour l'exception au garde-fou « connexion obligatoire ».

`GET /api/v1/docs/public/{token}/attachments/{attachment_id}/` (`AllowAny`) télécharge une pièce jointe d'une page publiée du support ; `404` dans tous les autres cas. Le JSON public expose aussi `theme_colors`, `show_powered_by` et, sur chaque page, `attachments` (sans les octets).

Toute la logique est dans `apps/documentation/services.py` (y compris la mise en forme des dicts de réponse) ; les vues ne font que router et traduire les exceptions.


## Module Planning / Calendrier (implémenté — session du 2026-09-09)

Nouvelle app `apps/planning/` (label `planning`) — dépend de `common`/`accounts`/`projects`/`tasks`/`incidents`, rien ne dépend d'elle. Trois volets : calendrier personnel, planning de projet, partage entre calendriers. Nouvelle dépendance : `python-dateutil` (moteur RRULE, backend uniquement).

### Décisions cadrées

- **Récurrence** : moteur RRULE iCal complet via `dateutil.rrule.rrulestr`, stockée en chaîne `recurrence_rule` (valeur seule, sans préfixe `RRULE:`). **Édition à la série entière uniquement** — pas d'occurrence isolée (pas d'EXDATE / RECURRENCE-ID). Annuler = toute la série passe `annule`.
- **Planifier une tâche/incident ne change jamais son statut** — le créneau (`ScheduledBlock`) est une donnée d'agenda découplée du cycle de vie. `time_spent` reste saisi manuellement à la clôture.
- **Pas de lien public non authentifié** vers un calendrier — le partage est de compte à compte (éviterait une 2ᵉ exception au garde-fou « connexion obligatoire »).
- **Le partage n'est lié à aucun groupe ni type de compte** (précisé session du 2026-09-10) : `owner` peut partager son calendrier avec **n'importe quel** utilisateur du site — membre d'un autre groupe, ou compte `externe` invité sur un projet — la seule règle est `owner != grantee`. Le sélecteur du `SharePanel` (frontend) liste donc tous les comptes hors soi-même et hors partages déjà accordés, sans filtrer sur `account_type` ni sur l'appartenance de groupe. Conséquence assumée : un invité externe scopé à un seul projet peut recevoir la vue lecture seule du calendrier personnel de celui qui le lui partage — c'est un geste explicite de l'`owner`, révocable des deux côtés.
- **Fuseau unique** `Europe/Paris` (déjà `USE_TZ=True`). Datetimes stockés aware ; API en ISO 8601 avec offset. L'expansion des occurrences se fait en heure locale pour que l'heure d'horloge reste stable de part et d'autre des changements d'heure été/hiver.

### Mixin `RecurringEventModel` (abstrait, `apps/planning/models.py`)

`start`, `end` (`DateTimeField`), `all_day` (`BooleanField`), `recurrence_rule` (`TextField`, vide = ponctuel). Utilisé par `CalendarEvent` et `ProjectPlanningEntry`.

### Modèles

Tous héritent de `StatusLifecycleModel` avec le `Meta` (`default_manager_name` / `base_manager_name = "all_objects"`) obligatoire (piège Django, voir CLAUDE.md) — régression couverte par `apps/planning/tests/test_models.py`.

| Modèle | Rôle | Statuts (`ACTIVE_STATUSES`) |
|---|---|---|
| `CalendarEvent` | Événement du calendrier personnel (`owner` = organisateur). Récurrent. | `confirme` / `annule` (`{confirme}`) |
| `EventParticipant` | Invitation d'un utilisateur à un `CalendarEvent`. `response` ∈ `invite`/`accepte`/`refuse`. `UniqueConstraint(event, user)` sur les actifs. | `active` / `removed` (`{active}`) |
| `ScheduledBlock` | Créneau posé sur une tâche **ou** un incident assigné à `owner`. `CheckConstraint` « exactement un des deux ». Pas de récurrence. | `planifie` / `annule` (`{planifie}`) |
| `ProjectPlanningEntry` | Entrée du planning partagé d'un projet. `kind` ∈ `jalon`/`phase`/`reunion`/`autre`. `assignee` optionnel (si renseigné, l'entrée apparaît aussi sur le calendrier perso de cette personne). Récurrent. | `confirme` / `annule` (`{confirme}`) |
| `CalendarShare` | Partage lecture seule de `owner` vers `grantee`. `UniqueConstraint(owner, grantee)` sur les actifs, `CheckConstraint` `owner != grantee`. | `active` / `revoked` (`{active}`) |

### Service central — `expand_occurrences(sources, window_start, window_end)`

Développe une liste d'objets récurrents en occurrences concrètes chevauchant la fenêtre. Ponctuel → 0 ou 1 ; série → bornée par la fenêtre **et** par `MAX_OCCURRENCES = 366`. Pure fonction testée à part (`apps/planning/tests/test_recurrence.py` : FREQ DAILY/WEEKLY/MONTHLY/YEARLY, INTERVAL, BYDAY, UNTIL, COUNT, fenêtre partielle, DST mars/octobre, RRULE invalide → ignorée). Toute la mise en forme des dicts de réponse vit dans `services.py` (règle CLAUDE.md n°1) ; les vues traduisent seulement les exceptions (`PlanningPermissionError` → 403, `PlanningValidationError` → 400, via `handle_exception`).

### Gardes de permission

| Action | Garde |
|---|---|
| Créer/modifier/annuler un `CalendarEvent`, gérer ses participants | `actor == event.owner` |
| Répondre à une invitation | `actor == participant.user` |
| Créer/déplacer/annuler un `ScheduledBlock` | `actor == owner` **et** la tâche/incident lui est assignée **et** `is_project_member` |
| Créer/modifier/annuler un `ProjectPlanningEntry` | `is_project_manager(actor, project)` |
| Voir le planning d'un projet | `is_project_member(actor, project)` |
| Créer un `CalendarShare` | `actor == owner` |
| Révoquer un `CalendarShare` | `actor == owner` **ou** `actor == grantee` |

Scoping : `get_queryset()` filtre toujours par `owner` / participation / `project__in=accessible_projects(...)` — accès non autorisé ⇒ 404 « gratuit ». Nouveau flag projet `can_manage_project_planning` ajouté à `apps.projects.services.get_project_permissions` (garde `_ensure_can_manage_project_planning` = `_require_manager`).

### API — `/api/v1/planning/`

| Méthode / chemin | Effet |
|---|---|
| `GET /planning/calendar/?from=<ISO>&to=<ISO>&owners=<uuid,…>&projects=<uuid,…>` | agrégat calendrier de l'utilisateur : `{ events, blocks, project_entries, shared }`, occurrences expansées. `from`/`to` requis (400 sinon), fenêtre ≤ `MAX_WINDOW_DAYS = 92` jours. Chaque entrée de `shared` (un `CalendarShare` actif dont je suis `grantee`) porte `{ owner, share_id, occurrences, blocks }` : `occurrences` = les événements de l'`owner` (lecture seule), `blocks` = ses créneaux tâches/incidents dans la fenêtre (session du 2026-09-10 — le partage donne à voir tout l'agenda de l'`owner`, pas seulement ses rendez-vous ; côté frontend ces créneaux sont non déplaçables et n'ouvrent pas le dialogue d'édition) |
| `GET/POST /planning/events/` | liste des séries dont l'utilisateur est owner ou participant actif / création (`title`, `start`, `end`, `all_day?`, `description?`, `location?`, `recurrence_rule?`, `participant_ids?` — voir "Participants dès la création" ci-dessous) |
| `GET/PATCH /planning/events/{id}/` | détail (+ `participants`, `audit_log`) / modification de la série (owner) |
| `POST /planning/events/{id}/cancel/` | série → `annule` (owner) |
| `POST /planning/events/{id}/occurrences/update/` · `.../occurrences/cancel/` | modifie/annule UNE occurrence (`occurrence_start` en body), sans toucher au reste de la série — session du 2026-09-23, voir "Synchronisation Outlook" > "Occurrence unique" |
| `POST /planning/events/{id}/participants/` · `DELETE .../participants/{pid}/` | ajoute (→ signal `event_participant_invited`) / retire un participant (owner) |
| `POST /planning/events/{id}/respond/` | `{response: accepte\|refuse}` (le participant) |
| `POST /planning/blocks/` · `PATCH /planning/blocks/{id}/` · `POST /planning/blocks/{id}/cancel/` | crée `{task\|incident, start, end}` / déplace-redimensionne `{start?, end?}` / annule |
| `GET/POST /planning/projects/{project_id}/entries/?from=&to=` | entrées expansées du projet (membre) / création (chef de projet) |
| `PATCH /planning/projects/{project_id}/entries/{entry_id}/` · `POST .../cancel/` | modifie / annule (chef de projet) |
| `GET /planning/workload/?from=<date>&to=<date>&granularity=month\|week&projects=<uuid,…>` | charge par personne et par période, ≤ 370 jours — voir "Feuille de route — catégories et charge par personne" ci-dessous |
| `GET /planning/shares/` | `{granted, received}` de l'utilisateur |
| `POST /planning/shares/` · `POST /planning/shares/{id}/revoke/` | `{grantee}` / révoque (owner ou grantee) |

### Signal + notification

`apps.planning.signals.event_participant_invited` (kwargs `event`, `participant`, `actor`), émis par `add_participant`. Consommé par `apps/notifications/` : nouveau verbe `event_invited`, FK nullable `Notification.event` (`planning.CalendarEvent`, PROTECT), `notify_event_invited` (skip si le participant est l'acteur).

### Frontend

Section « Planning » de premier niveau (`BinderTabs`, icône `CalendarDays`) + onglet « Planning » du hub projet (**visible pour tous les membres**, édition réservée aux chefs de projet). Calendrier **fait main** (`frontend/src/features/planning/` : `WeekGrid`, `MonthGrid`, positionnement CSS pur, `@dnd-kit/core` déjà présent pour glisser-déposer et redimensionner) — aucune librairie de calendrier ajoutée, cohérent avec la charte. `RecurrenceEditor` produit une RRULE (sous-ensemble courant) ; `recurrence.ts` la décrit en français. Glisser une tâche du panneau « À planifier » sur la grille crée un `ScheduledBlock` — une même tâche peut recevoir **plusieurs créneaux** (aucune contrainte d'unicité), un compteur l'indique dans le panneau. Un créneau se modifie en l'étirant par la poignée basse ou via `BlockDialog` (début/fin, retrait). Panneau **« Calendriers » façon Outlook** : « Mon calendrier » + une entrée par personne qui partage avec moi, chacune avec case de visibilité et couleur d'identité (palette fixe de 6 teintes sobres, toujours doublée du nom du propriétaire). Les événements d'un calendrier partagé s'affichent dans sa couleur. `EventDialog`/`BlockDialog` gèrent l'édition ; `SharePanel` gère les partages. 448 → 491 tests backend, tous verts.

### Feuille de route — catégories et charge par personne (session du 2026-11-14)

Demande directe : compléter la vue roadmap de l'écran Projets, sans refondre Awtodo (la maquette « Bibliothèque projets » de l'utilisateur a servi de source d'idées, pas de cahier des charges). Cadrage validé point par point avec l'utilisateur avant tout code.

**Catégories du projet.** `Project.domain` (texte, 80 caractères, `""` par défaut) et `Project.services` (liste JSON de textes, 10 au plus), migration `projects.0016`. Saisis par le **chef de projet** via `POST /projects/{id}/update-details/` (journalisés ; une liste s'affiche « A, B » dans l'historique). **Pas de table de référence** : la liste se construit au fil des projets. `GET /projects/categories/` renvoie `{domains, services}`, les valeurs déjà utilisées dans l'organisation de l'acteur, dédoublonnées sans casse ni accents. À l'écriture, un quasi-doublon (« logistique » face à « Logistique ») prend l'orthographe déjà en place (`_category_key` / `_canonical` dans `apps/projects/services.py`, miroir `frontend/src/lib/categoryKey.ts`).

**Onglet Planification : état, phases, jalons (session du 2026-12-01).** L'onglet « Planning » du projet est **retiré** et remplacé par **« Planification »** (`PlanificationTab.tsx`, visible des contributeurs, modifiable par le chef de projet — `can_edit_details`, en lecture pour les autres). Il regroupe, sortis de l'onglet Administration : (1) l'**état** du projet, nouveau nom à l'écran de `Project.phase` (4 valeurs fixes, API inchangée), enregistré dès le choix par `update-details` ; **l'état est désormais indépendant des phases** : il ne s'efface plus derrière la phase en cours, c'est lui qu'affichent les pastilles, la liste des tâches, la synthèse et le filtre de l'écran Projets, le filtre et le regroupement de la feuille de route ; la phase en cours n'apparaît plus qu'à côté, en tête du projet, dans Planification et sur le Gantt ; (2) les **phases** (ci-dessous) ; (3) les **jalons** : nouveau modèle `ProjectMilestone` (`name`, `date`, migration `projects.0018`, 30 au plus, plusieurs le même jour possibles), `PUT /projects/{id}/milestones/` (liste complète `[{id?, name, date}]`, un jalon absent est **archivé**, journalisé `verb=milestones_updated`), exposés en `milestones` sur `ProjectSerializer` (préchargés en liste). Sur la feuille de route, un jalon est un **losange** accent au jour du jalon, à l'écran (`gantt__milestone`, infobulle) et dans l'export PDF (losange + nom, entrée « Jalon » dans la légende) ; la vue globale s'étend aux jalons.

**Retrait du planning projet.** Plus aucun endpoint `/planning/projects/…`, plus de `project_entries` dans `GET /planning/calendar/` (ni de paramètre `projects`), plus de flag `can_manage_project_planning`, et la charge (`GET /planning/workload/`) ne compte plus que les créneaux sur tâches/incidents. `ProjectPlanningEntry` et ses copies Outlook restent en base (jamais supprimés). La commande **`manage.py retire_project_planning`**, à lancer une fois à la main, annule les entrées encore actives en émettant `project_planning_entry_cancelled`, ce qui retire les copies des agendas Outlook des assignés qui avaient activé la synchro (une copie d'une personne ayant désactivé sa synchro depuis reste dans son agenda).

**Phases du projet sur le Gantt** (remplace le 2026-11-16 l'affichage des phases et jalons du planning, et l'endpoint `GET /planning/roadmap/`, retiré). Le chef de projet saisit dans l'onglet **Administration** (**Planification** depuis le 2026-12-01) une liste de phases personnalisées : un nom et une **échéance** par phase (`ProjectPhase`, migration `projects.0017`, 20 phases au plus, deux phases ne partagent pas la même échéance). Une phase commence le lendemain de l'échéance de la précédente, la première à la création du projet : seules les échéances sont stockées, les débuts sont calculés (`phase_periods`). **Début du projet (2026-12-01)** : nouveau `Project.start_date` (facultatif, migration `projects.0019`), saisi dans l'éditeur de phases (« Début du projet », vide = date de création) et envoyé par le même `PUT …/phases/` (`start_date`, absent = inchangé, `null` = retour à la date de création, refusé s'il dépasse la première échéance). Il sert de début à la première phase, à la barre du projet sur la feuille de route et au calcul de la charge par personne ; lecture seule sur `ProjectSerializer`. `PUT /projects/{id}/phases/` (chef de projet) prend la liste complète `[{id?, name, due_date}]` : une phase connue est mise à jour, une nouvelle créée, une absente **archivée** ; l'enregistrement est journalisé (`verb=phases_updated`). `ProjectSerializer` expose `phases` (`[{id, name, start_date, due_date}]`, préchargées en liste) et `current_phase` : la phase dont la période contient aujourd'hui, la dernière une fois toutes les échéances passées. ~~**La phase actuelle remplace `Project.phase`**~~ (plus vrai depuis le 2026-12-01 : l'état est indépendant, voir ci-dessus) (4 valeurs fixes) partout où elle s'affiche (pastilles, liste des tâches, filtre et regroupement de la feuille de route) dès qu'un projet a des phases ; le champ fixe reste le repli des projets sans phase. Sur le Gantt, la durée de vie du projet devient un trait et chaque phase un bloc nommé, la phase en cours bordée plus épais ; un projet sans échéance mais avec des phases est placé jusqu'à sa dernière échéance. Limite connue : la synthèse par phase en tête de l'écran Projets et son filtre restent sur les 4 valeurs fixes.

**Charge par personne** (`apps/planning/workload.py` pour le calcul pur, `get_workload` dans `apps/planning/services.py`). Deux indicateurs par personne et par période (mois ou semaine ISO) :
- `projects_count` : projets dont la personne est **membre ou chef de projet** (jamais lecteur) et qui sont **en cours** sur la période, c'est-à-dire entre leur création et leur échéance. Sans échéance ou déjà en production, le projet n'a pas de fin. Un projet actif en retard reste en cours jusqu'à aujourd'hui. Un projet clôturé s'arrête à son échéance, ou à défaut à sa dernière modification.
- `half_days` : **demi-journées réellement planifiées**, temps effectif et non durée du projet. Deux sources : les entrées à horaires du planning projet dont la personne est assignée, récurrences dépliées, et les créneaux (`ScheduledBlock`) posés sur une tâche ou un incident d'un projet. Les entrées « journée entière » ne comptent pas. Le découpage se fait en heure de Paris : le matin finit à 13 h, l'après-midi commence à 13 h. Une demi-journée compte une seule fois par personne et par projet ; le total par personne compte les demi-journées distinctes.
- **Visibilité** (décision de l'utilisateur) : chacun voit sa propre charge, un chef de projet celle des contributeurs des projets qu'il dirige, un admin d'organisation toute l'organisation. Le détail ne nomme que les projets visibles par l'acteur ; les autres sont comptés dans `hidden_projects` / `hidden_half_days`.
- Repère de capacité : `capacity_half_days` = 2 × jours ouvrés de la période (jours fériés non déduits), qui sert seulement à l'intensité de couleur.
- `projects=<uuid,…>` restreint le calcul aux projets filtrés dans la feuille de route.

**Frontend.** `ProjectsRoadmap.tsx` : bascule « Calendrier / Charge », filtres partagés par les deux vues (domaine, service, groupe, phase, priorité, personne), regroupement du Gantt par domaine, service, groupe ou phase (un projet à plusieurs services apparaît dans chacun). Le regroupement est mémorisé par appareil. `ProjectsWorkload.tsx` : tableau personnes × périodes (6 mois ou 8 semaines, navigation d'une période). Chaque case donne les demi-journées et le nombre de projets ; un clic détaille par projet (après-midi, matinées). Saisie assistée : nouveau composant partagé `components/CategoryInput.tsx`, branché dans le bloc « Informations du projet » de l'onglet Administration.

## Fiches projets (sessions du 2026-11-13 et du 2026-11-15, refondues le 2026-12-07)

App `apps/evaluations` (libellé « Fiches » à l'écran ; dépend de `common`, `accounts`, `projects` ; seule `dashboards` en dépend). Une **fiche projet** est envoyée par le **métier** à un **groupe**, puis remplie par l'**équipe projet**. Elle passe par trois phases : **Besoin** (rempli par le métier, complété par le projet), **Développement** (projet), **Satisfaction** (métier, et projet notamment quand un prestataire a réalisé le travail). Les anciennes fiches d'évaluation (2026-11-13) en sont la phase Satisfaction.

### Modèles

| Modèle | Rôle |
|---|---|
| `CatalogQuestion` | Champ générique d'un groupe (`team`) **ou** d'un projet sans groupe (`project`). `section` parmi `besoin_metier`, `besoin_projet`, `developpement`, `satisfaction_metier`, `satisfaction_projet` : la section dit à la fois la phase et qui remplit (un champ = un remplisseur). Statut `active` / `archived`. |
| `EvaluationSheet` | Fiche d'un groupe (`team`), rattachée ou non à un projet (`project`, nullable). Statuts `soumise` → `en_developpement` → `en_satisfaction` ⇄ `cloturee` → `archivee` ; `soumise`/`en_developpement` → `rejetee` (`rejection_reason` obligatoire) → `archivee`. Émetteur métier : `submitted_by_name`/`_email`/`_oid` (vides pour une fiche créée dans Awtodo). `public_token` : lien de satisfaction, régénérable. |
| `SheetQuestion` | Copie figée d'un champ dans une fiche. `catalog_question` renseigné = champ générique (non modifiable depuis la fiche, sert aux statistiques). |
| `ClientResponse` | Réponse du métier : `phase` `besoin` (une par fiche, à l'envoi) ou `satisfaction` (une par personne, identifiée par `respondent_oid`, remplacée si elle répond de nouveau). `retenue` / `ecartee`. |
| `InternalEvaluation` | Réponses de l'équipe projet, toutes phases, une seule par fiche (`updated_by`). |
| `Answer` | Valeur (JSON), rattachée à une réponse métier **ou** à la partie projet. Jamais supprimée. |

Types de réponse inchangés : `note_5`, `nps_10`, `oui_non`, `choix_unique`, `choix_multiple`, `texte_court`, `texte_long`.

### Règles

- **Visibilité (décision du 2026-12-07, notions de budget)** : une fiche est vue et gérée par les **chefs de projet d'au moins un projet du groupe**, les **administrateurs du groupe** (`can_manage_team`) et les **administrateurs d'organisation** ; une fiche rattachée à un projet l'est aussi par les chefs de ce projet. `services.can_handle_team_sheets`, `visible_sheets`, `handled_teams`. Flags projet `can_manage_evaluations` / `can_view_evaluations` alignés.
- **Champs** : par groupe (ou projet sans groupe), gérés par les administrateurs du groupe. Copiés et figés dans chaque fiche à sa création. Un champ propre à la fiche se modifie tant que personne n'a pu y répondre : `besoin_metier` jamais (déjà rempli à l'envoi), `satisfaction_metier` jusqu'au passage en satisfaction, les sections projet tant que la fiche est en cours (`_ensure_section_open`).
- **Satisfaction** : passer en satisfaction exige au moins un champ `satisfaction_metier`. Le lien `/fiche/<token>` n'est exposé (`public_path`) que pendant `en_satisfaction`.
- **Projet** : `link-project` exige un projet du même groupe dont l'acteur est chef ; `create-project` crée un projet collaboratif dans le groupe de la fiche (`projects.services.create_project`), l'acteur en chef de projet, avec en description l'origine de la fiche et le besoin du métier champ par champ (`_need_summary`, champs vides omis). Le projet est cliquable depuis la fiche et depuis la colonne Projet de la bibliothèque ; depuis le projet, ses fiches sont dans l'onglet « Fiches ».
- **Connecteur MCP** : les fiches se lisent et se gèrent par `evaluations/sheets/` avec les droits de la personne connectée ; les formulaires du métier (`evaluations/public/`) sont refusés au connecteur (jeton Microsoft requis, sans objet). Les instructions du serveur MCP décrivent le domaine `evaluations` (fiches projets).
- **Migration `0003_project_sheets`** : convertit les données existantes (`client` → `satisfaction_metier`, `interne` → `satisfaction_projet` ; `brouillon`/`ouverte`/`close` → `en_developpement`/`en_satisfaction`/`cloturee` ; `team` recopié du projet) et amorce, section par section, les champs par défaut manquants (`defaults.py`, `catalog.seed_default_catalog`, idempotent). `0002` est neutralisée (l'ancien amorçage aurait figé l'ancien catalogue sur une base neuve).

### API — `/api/v1/evaluations/` (authentifiée)

| Méthode / chemin | Effet |
|---|---|
| `GET /catalog/?team=<id>\|project=<id>` · `POST /catalog/` · `PATCH /catalog/{id}/` · `POST …/archive/\|restore/\|move/` | champs génériques |
| `GET /sheets/?project=&team=&status=a,b&q=` | bibliothèque (fiches visibles), filtres groupe/projet/états/texte |
| `GET /sheets/teams/` | groupes dont l'utilisateur suit les fiches `[{id, name, can_manage_catalog}]` (affiche le menu) |
| `POST /sheets/` `{project\|team, title, client_intro}` · `GET\|PATCH /sheets/{id}/` | création, détail (`questions`, `need`, `internal`, `permissions`) |
| `POST /sheets/{id}/advance/\|reopen/\|archive/\|rotate-link/` · `POST …/reject/ {reason}` | circuit |
| `POST /sheets/{id}/link-project/ {project}` · `POST …/create-project/ {name}` | rattachement à un projet |
| `PUT /sheets/{id}/internal/ {answers}` | réponses projet, fusionnées avec les précédentes (saisie phase par phase) |
| `GET /sheets/{id}/results/` | `{response_count, client, besoin, interne}` (`client` = synthèse de la satisfaction métier) |
| `GET /sheets/{id}/responses/` · `POST …/responses/{rid}/discard/\|restore/` | réponses du métier (besoin et satisfaction, avec `phase`, email) |
| `GET /sheets/{id}/export/` | CSV : fiche, statut, émetteur, besoin, champs projet, puis une ligne par satisfaction retenue |

### API — formulaires du métier (sans compte Awtodo)

Chaque appel porte `X-Microsoft-Id-Token` (jeton d'identité du tenant, obtenu par MSAL) ; 401 sinon. Aucune authentification DRF ni session ; voir CLAUDE.md > Auth (2ᵉ exception).

| Méthode / chemin | Effet |
|---|---|
| `GET /public/need-form/?team=<id>` | groupes ; avec `team`, champs `besoin_metier` du groupe |
| `POST /public/need/ {team, title, answers}` | crée une fiche `soumise` (429 au-delà de 10 envois/heure par jeton) |
| `GET /public/mine/` | fiches envoyées par la personne : état, motif de rejet, lien de satisfaction |
| `GET\|POST /public/satisfaction/<token>/ {answers}` | formulaire de satisfaction (avec la réponse déjà donnée) ; 404 lien inconnu, 410 fiche close |

### Statistiques

Deux widgets du dashboard, inchangés sur le fond : **Fiches projets — satisfaction (champs génériques)** et **Réponses de satisfaction reçues**. Seules les sections de satisfaction s'agrègent ; les réponses de besoin sont exclues.

### Frontend

- Onglet principal **Fiches projets** (`ProjectSheetsPage`, visible si `GET /sheets/teams/` n'est pas vide) : **Bibliothèque** (recherche, états, groupe, nouvelle fiche par groupe) et **Champs** (`CatalogEditor` du groupe choisi).
- Onglet **Fiches** du hub projet (`EvaluationsTab`).
- `SheetWorkspace` : étapes, actions du circuit, rattachement/création de projet, lien de satisfaction, PDF (`SheetPrintView` : la fiche puis une page par réponse de satisfaction), sous-onglets Fiche (`InternalEvaluationForm`), Champs (`SheetEditor`), Satisfaction (`SheetResults`).
- Page publique `PublicSheetPage` sur `/fiche` (Nouvelle fiche / Mes fiches) et `/fiche/<token>` (satisfaction), détectée dans `App.tsx` avant la garde de connexion. Connexion MSAL par redirection avec retour sur `/fiche` (`microsoftAuth.ts` : `startMetierLogin`, `getMetierIdToken`) : cette URL doit être déclarée dans l'application Entra (`https://awtodo.reparstores.com/fiche`, `http://localhost:5173/fiche`).

## Module Communication (scaffolding le 2026-09-10, câblage réel Teams le 2026-09-28 — canal mail abandonné)

**Statut : canaux Teams réellement câblés (Power Automate), canal email abandonné.** Nouvelle app `apps/communication/`, label `communication` — dépend de `common`/`accounts`/`projects`/`incidents`, rien ne dépend d'elle.

### Décision — mail abandonné, sécurité avant tout (session du 2026-09-28)

En préparant le câblage réel, discussion sur le mécanisme d'envoi mail via Microsoft Graph : en permission d'**application** (`Mail.Send` app-only, même flux `client_credentials` que la synchro Outlook), l'app peut par défaut envoyer **au nom de n'importe quelle boîte du tenant** — Graph ne borne pas ça par utilisateur. La seule mitigation correcte est une `ApplicationAccessPolicy` Exchange Online (admin tenant, hors du code), et elle **doit porter sur une App Registration Azure AD dédiée**, distincte de celle de la synchro calendrier — cette dernière a besoin d'un périmètre large (tous les utilisateurs ayant activé leur opt-in), qu'une politique restrictive casserait si elle partageait le même `client_id`.

Face à ce risque et à l'absence de plus-value réelle (Outlook natif suffit pour envoyer un mail), **décision explicite de l'utilisateur : le canal email est abandonné**, pas seulement différé. `CommunicationChannel.channel_type`/`.email` et `O365Connection.sender_mailbox` sont retirés du modèle (migration `0002`, pas de suppression physique de données métier concernée — champs de configuration jamais utilisés en production). `O365Connection` reste utilisé exclusivement par la synchro Outlook du planning (`apps.planning`).

### Note de transport — Teams uniquement

Poster un message de canal Teams en app-only (`POST /teams/{id}/channels/{id}/messages`) est une « Protected API » Microsoft (accès soumis à validation) et les anciens connecteurs entrants (Incoming Webhooks) sont en cours de retrait — la voie retenue est un flow **Power Automate** déclenché par requête HTTP (« Quand une requête HTTP est reçue » → « Publier un message dans un canal »). Awtodo POST un JSON sur l'URL du flow ; zéro app registration Teams, zéro consentement admin dédié, zéro exposition tenant-wide comparable au risque Graph app-only ci-dessus.

`CommunicationChannel` porte `teams_channel_id` **et** `teams_channel_name` en plus de `teams_webhook_url` — transmis dans le payload envoyé au flow, pour router avec certitude vers le bon canal Teams même si plusieurs canaux Awtodo partagent la même URL de déclenchement (un seul flow qui poste dynamiquement selon l'ID reçu, plutôt qu'un flow par canal).

### Modèles

| Modèle | Portée | Champs clés |
|---|---|---|
| `O365Connection` | **Organisation** (`OneToOneField`) — synchro Outlook uniquement depuis l'abandon du mail | `tenant_id`, `client_id`, `client_secret` (stocké tel quel pour l'instant), `is_enabled`, propriété `is_configured` |
| `CommunicationChannel` | Projet (`StatusLifecycleModel`, `active`/`archived`) | `label`, `teams_channel_id`, `teams_channel_name`, `teams_webhook_url`, `payload_template` (JSON, gabarit de payload — voir plus bas), `notify_incident_created` (notification auto — non câblée) |
| `CommunicationMessage` | Projet (append-only, pas de `StatusLifecycleModel` : jamais édité ni archivé) | `subject`, `body`, `trigger` (`manuel`/`incident_cree`), `task`/`incident` (FK nullables, jointes optionnellement à l'envoi manuel), `created_by`, `channels` (M2M via `CommunicationDelivery`), `status` (`en_attente`/`envoye`/`echec` — résume l'ensemble des envois), `sent_at` |
| `CommunicationDelivery` | Message × canal (`message`, `channel`, `UniqueConstraint`) | `status`, `response_detail` (réponse brute du flow PA, tronquée), `responded_at` — un envoi à plusieurs canaux peut réussir sur l'un et échouer sur l'autre, d'où une ligne de résultat par canal plutôt qu'un statut global unique |

`Incident.author_name` / `Incident.author_email` (voir "API — endpoints Incidents" ci-dessus) restent alimentés par le ticketing mais ne déclenchent plus de mail automatique (canal abandonné).

### Permissions

Inchangées : deux flags dans `apps.projects.services.get_project_permissions` (`apps/communication` importe les prédicats `is_project_manager`/`is_project_contributor`, pas les fonctions de garde, cohérent avec `apps.documentation`/`apps.planning`) :

| Action | Rôle requis |
|---|---|
| `can_manage_project_communication` (créer/modifier/archiver un canal) | chef de projet |
| `can_send_project_communication` (rédiger et envoyer un message) | tout contributeur (chef de projet ou membre) — jamais un lecteur |
| Modifier `O365Connection` | admin d'organisation ou admin de plateforme (`apps.accounts.services.is_organisation_admin`) |
| Lire `O365Connection` | tout utilisateur authentifié de l'organisation |

Un lecteur n'a **aucun accès** à l'onglet Communication — même portée que Incidents/Planning/Budget/Statistiques.

### API — `/api/v1/communication/`

| Méthode / chemin | Effet |
|---|---|
| `GET/PUT /communication/o365/` | connexion Office 365 de l'organisation courante (synchro Outlook) — `client_secret` en écriture seule, `has_client_secret` en lecture |
| `GET/POST /communication/projects/{project_id}/channels/` | liste des canaux Teams actifs / création (chef de projet) |
| `PATCH/DELETE /communication/projects/{project_id}/channels/{channel_id}/` | modification / archivage (`DELETE` → `status="archived"`) |
| `GET/POST /communication/projects/{project_id}/messages/` | historique (avec `deliveries` par canal) / rédaction + **envoi réel** vers chaque canal Teams sélectionné |

### Envoi réel (session du 2026-09-28)

`apps.communication.services.compose_message` crée le `CommunicationMessage` + une `CommunicationDelivery` par canal ciblé (statut `en_attente`), puis planifie `apps.communication.tasks.send_communication_message` via `transaction.on_commit` (jamais d'appel synchrone dans le flux HTTP — `CELERY_TASK_ALWAYS_EAGER=True` en l'absence de broker Redis, même limite déjà actée pour la synchro Outlook). La tâche POST un payload JSON vers `teams_webhook_url` de chaque canal :

```json
{
  "subject": "...", "body": "...", "project": "Nom du projet",
  "sender_name": "Prénom Nom", "trigger": "manuel", "sent_at": "2026-…",
  "channel_id": "19:…@thread.tacv2", "channel_name": "#suivi-projet"
}
```

Un canal en échec n'empêche pas l'envoi aux autres (boucle indépendante, `CommunicationDelivery` par canal) — `CommunicationMessage.status` passe à `envoye` seulement si **tous** les canaux ont réussi, `echec` sinon. La réponse brute du flow (statut HTTP + corps tronqué à 2000 caractères, ou message d'exception réseau) est stockée dans `response_detail` et affichée telle quelle côté frontend.

### Gabarit de payload personnalisable par canal (session du 2026-09-28)

Demande directe : « j'aimerais choisir ce payload » plutôt que le format fixe ci-dessus. `CommunicationChannel.payload_template` (JSONField, objet plat `{clé: valeur}`, vide par défaut) remplace alors entièrement le payload envoyé à ce canal — résolu par `apps/communication/payload.py::render_payload_for_channel` :

- Une valeur de la forme `"{{espace.champ}}"` est résolue contre un contexte de champs connus (`AVAILABLE_FIELDS`) : `message` (subject/body/trigger/created_at/sent_at), `project` (name/id), `sender` (username/first_name/last_name/email/display_name), `channel` (id/name/label), `task`/`incident` (title/description/status/priority/… — vides si aucune tâche/incident n'est joint au message).
- Toute autre valeur est envoyée **littéralement** — un "custom attribute" que l'admin définit librement pour sa propre automatisation côté flow PA, jamais interprété par Awtodo.
- Un champ demandé mais absent du contexte (ex. `{{task.title}}` sans tâche jointe) est résolu en chaîne vide, jamais une erreur serveur.
- **Volontairement pas un moteur de templating générique** (Jinja2/`eval`) : seule cette liste blanche de champs peut être injectée, ce qui exclut toute exécution de code côté serveur — un choix de sécurité explicite, pas une limitation technique de départ.
- Gabarit vide = `DEFAULT_TEMPLATE`, qui reproduit exactement le payload fixe de la section précédente (rétrocompatible avec les canaux déjà configurés).

**Joindre une tâche/un incident à l'envoi manuel** : `CommunicationMessage` gagne un `task` FK (optionnel, symétrique à `incident` qui existait déjà pour le futur déclenchement auto) — `compose_message(task_id=..., incident_id=...)` valide que l'entité jointe appartient bien au même projet. Rend ses champs disponibles au gabarit (`{{task.priority}}`, `{{incident.author_email}}`…) ; l'historique interne (`CommunicationMessage.subject`/`.body`), lui, reste toujours le texte réel saisi — non personnalisable, contrairement au payload envoyé au flow.

Frontend : éditeur de gabarit replié par défaut (`communication-tab__disclosure`) dans le formulaire d'ajout de canal — lignes clé/valeur libres + un bouton "+ champ" (`Combobox`) qui insère `{{espace.champ}}` dans la valeur au point courant. Le formulaire de rédaction gagne deux sélecteurs optionnels (tâche/incident du projet).

**Bug corrigé — `teams_webhook_url` trop court pour une URL Power Platform réelle (session du 2026-10-06).** Remonté directement en configurant un premier flow réel : `POST .../channels/` renvoyait un 500 non géré. Cause : `CommunicationChannel.teams_webhook_url` était un `URLField` sans `max_length` explicite — défaut Django de 200 caractères, trop court pour une URL de déclenchement Power Platform signée (SAS), qui dépasse couramment 300-400 caractères avec ses paramètres `sv=`/`sig=`. Le serializer DRF (`URLField` sans `max_length` non plus) ne bloquait rien côté validation ; l'erreur n'apparaissait qu'à l'INSERT, et seulement sur Postgres (le déployé) — SQLite (dev local) n'impose pas la longueur de colonne, donc invisible en test avant cette session. Corrigé : `max_length=1000` sur le champ modèle (migration `0004`) **et** sur les deux serializers (create/update), pour une vraie erreur 400 si jamais dépassé plutôt que de dépendre silencieusement de la contrainte DB. 853 tests backend (1 nouveau, régression explicite sur une URL de 280+ caractères), tous verts.

**Canaux au niveau groupe, hérités par les projets (session du 2026-10-07).** Retour direct : "il serait plus intéressant de configurer des canaux teams dans les GROUPES, qui eux redescendront dans les projets... je dois recréer mes canaux projet par projet, pas très pratique". Cadrage posé via `AskUserQuestion` avant implémentation (changement de modèle) : (1) **hybride** — un canal peut être rattaché à un groupe (hérité par tous ses projets) **ou** à un seul projet (les deux coexistent, pas un remplacement) ; (2) la gestion d'un canal groupe est ouverte à **tout chef de projet d'UN projet du groupe**, pas réservée à l'administrateur du groupe (mécanisme différent, `TeamMembership.role`) ni au chef de projet du projet précis dont on ouvre l'onglet ; (3) les projets individuels (sans groupe) gardent leur configuration par projet inchangée, aucune notion de groupe à qui hériter.

`CommunicationChannel.project` devient nullable, nouveau `CommunicationChannel.team` (FK `accounts.Team`, nullable) — **exactement l'un des deux**, jamais les deux, validé en service-layer (`create_channel`), pas en contrainte DB (même doctrine que `Incident.project`/`.team`). `list_channels(project)` renvoie l'union : les canaux propres au projet **et**, si `project.team_id`, ceux du groupe — un projet individuel n'a que les siens. `compose_message` résout les destinataires sur la même union, donc un canal groupe est sélectionnable à l'envoi depuis n'importe quel projet du groupe. Nouvelle garde `apps.projects.services._ensure_can_manage_team_communication(actor, project)` (+ `can_manage_team_communication`, ajoutée à `get_project_permissions`) : vérifie que l'acteur est chef de projet d'**au moins un** projet dont `project__team_id == project.team_id` — pas restreint à `project` lui-même. `_ensure_can_manage_channel(actor, channel)` (dans `apps.communication.services`) choisit la bonne garde selon `channel.team_id`/`channel.project_id` pour `update_channel`/`archive_channel`. Vue : `channel_detail` retrouve un canal par son id en filtrant sur `Q(project=project) | Q(team_id=project.team_id)` (le second terme seulement si `project.team_id` existe, sinon `Q(team=None)` matcherait n'importe quel canal orphelin) — un canal groupe reste ainsi gérable depuis l'onglet Communication de **n'importe lequel** des projets du groupe, pas seulement celui où il a été créé.

API : `POST .../channels/` gagne `scope` (`"project"` par défaut, ou `"team"`) ; `CommunicationChannelSerializer` expose `scope` (calculé, `"team"` si `team_id`, sinon `"project"`) pour que le frontend regroupe l'affichage. Frontend (`CommunicationTab.tsx`) : deux listes distinctes "Canaux du groupe"/"Canaux du projet", sélecteur de portée dans le formulaire d'ajout (affiché seulement si l'acteur détient les deux droits — sinon la portée est imposée silencieusement selon celui qu'il a). 867 tests backend (7 nouveaux, `TeamScopedChannelApiTests`), tous verts.

**Correctif — tâches/incidents clôturés invisibles dans les sélecteurs "liée"/"lié" de la rédaction (retour direct, même session).** `getTasks`/`getIncidents` appelés sans `status` explicite dans `CommunicationTab.tsx` — `DefaultActiveStatusFilterMixin` (voir `apps/common/filters.py`) restreint alors silencieusement aux statuts actifs dès que le paramètre est absent de la requête. Or joindre une tâche/un incident à une communication a justement souvent un sens **après** sa clôture (« fonctionnalité X livrée », « incident Y résolu »). Corrigé en passant la liste complète des statuts possibles en paramètre — purement frontend, aucun changement backend. Voir `docs/charte-graphique.md` si une passe similaire est faite ailleurs : tout sélecteur "lié à..." doit explicitement demander tous les statuts, pas seulement les actifs par défaut.

**Précisions frontend (session du 2026-10-06, en configurant un premier flow réel).** Deux retours directs : (1) le champ `teams_channel_id` fonctionne aussi bien pour un **canal d'équipe** que pour une **conversation de groupe** (`teams_channel_id` est un `CharField` libre côté `CommunicationChannel`, jamais validé contre un format précis — transmis tel quel dans le payload, la distinction canal/conversation n'a aucun effet côté Awtodo) ; libellé du champ renommé « ID du canal ou de la conversation Teams », avec un indice sous le champ expliquant comment le récupérer dans Teams (clic droit > « Obtenir le lien », l'ID est le segment `19:…` de l'URL copiée). (2) Libellé « URL du flux Power Automate » renommé « URL de l'automation » (terme jugé plus clair). Nouveau panneau d'aide à droite du formulaire d'ajout de canal (`communication-tab__payload-example`, visible pour un chef de projet) : reproduit à titre d'exemple le JSON exact envoyé par défaut (miroir illustratif de `DEFAULT_TEMPLATE`, à garder synchronisé côté frontend si le gabarit par défaut change côté backend) — sert de référence directe pour configurer l'action « Analyser JSON » du flow Power Automate. Purement frontend, aucun changement de modèle/API.

### Signal d'accroche (toujours inerte)

`apps.incidents.signals.incident_created` (kwargs `incident`, `actor`), émis en fin de `create_incident`. Récepteur `apps.communication.signals.notify_channels_on_incident_created` toujours **volontairement inerte** — cette passe n'a câblé que l'envoi manuel (`compose_message`). Une prochaine passe pourra réutiliser exactement le même mécanisme (`CommunicationDelivery` + `send_communication_message`) pour la notification automatique à la création d'un incident.

### Frontend

Onglet « Communication » du hub projet (`frontend/src/features/communication/CommunicationTab.tsx`), réservé aux contributeurs. Le bloc « Connexion Office 365 » a été retiré de cet onglet (mail abandonné, `O365Connection` n'est plus pertinent ici — reste géré depuis `Administration > Intégrations` pour la synchro Outlook). Deux blocs restants : (1) canaux Teams du projet — liste + formulaire d'ajout (chef de projet) avec `teams_channel_id`/`teams_channel_name`/`teams_webhook_url` + éditeur de gabarit de payload replié par défaut ; (2) rédaction (contributeurs, sélection des destinataires via une liste de switches, tâche/incident optionnels à joindre) + historique des messages, chaque message affichant désormais le **détail par canal** (`StatusBadge` par `CommunicationDelivery`, réponse d'erreur visible en cas d'échec). Toast de résultat affiché immédiatement après « Envoyer » (succès, échec avec la liste des canaux en cause, ou enregistré si aucun envoi n'a encore de résultat). `apps.communication` dépend désormais aussi de `apps.tasks` (résolution des champs `{{task.*}}` du gabarit), en plus de `common`/`accounts`/`projects`/`incidents`. 775 tests backend, tous verts ; `tsc`/`build`/`lint` OK.

**Limite v1 levée (session du 2026-09-21)** : le panneau « À planifier » liste désormais aussi les **incidents**, pas seulement les tâches — voir « Planning — panneau "À planifier" : tâches et incidents » plus bas. `Incident.assigned_to` était en réalité déjà exposé par `IncidentSerializer`, seul le filtre de requête `assigned_to` manquait côté `IncidentFilterSet`.

## Administrateur de groupe, coupure d'accès, Paramètres (session du 2026-09-18)

Voir `docs/organisation-et-comptes.md` pour le détail produit de ces trois chantiers (« Rôle "administrateur de groupe" », « Coupure d'accès à l'organisation », « Écran Paramètres »). Référence API/modèles ici.

**Modèles :**
- `TeamMembership.role` (`membre`/`administrateur`, défaut `membre`).
- `User.account_status` gagne une 3ᵉ valeur `desactive` (en plus de `pending`/`active`).
- `User.email_notifications_enabled` (booléen, défaut `True`).

### API — `/api/v1/accounts/`

| Méthode / chemin | Effet |
|---|---|
| `POST /teams/{id}/members/role/` | `{"membership": "<id>", "role": "membre"\|"administrateur"}` — réservé à un administrateur du groupe |
| `POST /users/{id}/deactivate/` | coupe l'accès (`account_status="desactive"` + `is_active=False`) — réservé à `is_organisation_admin`, refuse l'auto-désactivation |
| `POST /users/{id}/reactivate/` | rétablit l'accès — réservé à `is_organisation_admin` |
| `POST /me/change-password/` | `{"current_password", "new_password"}` — `AccountValidationError` (400) si le mot de passe actuel est faux ou le nouveau invalide (`AUTH_PASSWORD_VALIDATORS`) |
| `PATCH /me/notification-preferences/` | `{"email_notifications_enabled": bool}` — renvoie `MeSerializer` |
| `GET /me/` | renvoie désormais `MeSerializer` (ajoute `email_notifications_enabled` à `UserSerializer`, **scopé à ce endpoint et aux deux ci-dessus** — jamais sur `UserSerializer` de base, imbriqué et visible par d'autres utilisateurs) |

`TeamSerializer` gagne `memberships` (`TeamMembership[]`, avec `role`/`role_display`) **en plus** de `members` (`User[]`, inchangé) — deux vues du même roster, `memberships` réservée à la gestion des rôles (`GroupsSection`), `members` conservée pour ses 3 consommateurs existants (`ProjectAdminTab`, `ProjectCreateDialog`, `GroupsSection` elle-même pour le picker d'ajout).

### Notifications — correctif

`create_task` (`apps/tasks/services.py`) émet désormais `task_assigned` quand la tâche est créée avec un `assignee` explicite (≠ créateur) — avant cette passe, seules `assign_task`/`validate_task` le faisaient, une tâche créée directement avec un assigné ne notifiait donc personne. Les 4 verbes existants (`task_assigned`/`task_commented`/`incident_commented`/`event_invited`) restent inchangés, aucun nouveau type ajouté. `send_notification_email` respecte désormais `User.email_notifications_enabled` (en plus du garde-fou déjà existant "pas d'email si le destinataire n'en a pas").

### Planning — couleur du calendrier personnel

**Statut : implémenté (session du 2026-09-18).** `User.planning_color` (`CharField(7)`, blank, validé `^#[0-9A-Fa-f]{6}$` ou vide — vide = repli sur l'accent thémé, comportement inchangé pour qui n'a jamais rien réglé), exposé sur `UserSerializer` de base (pas seulement `MeSerializer` — pas une donnée privée, contrairement à `email_notifications_enabled` : un calendrier partagé pourrait un jour afficher la couleur choisie par son propriétaire, `CalendarUser` allégé d'`apps.planning` ne l'expose pas encore, seul l'usage "ma propre vue" est câblé). `PATCH /api/v1/accounts/me/planning-preferences/` (`{"planning_color": "#RRGGBB" | ""}`). Palette restreinte à 6 teintes sobres (`PLANNING_PALETTE`, `features/planning/types.ts`, partagée avec la rotation des calendriers partagés) plutôt qu'un `<input type="color">` natif — impossible à styler pour respecter la charte, risque de couleurs criardes hors palette.

### Planning — horaires de travail (modèle hebdomadaire, exceptions, délégation)

**Statut : implémenté, remplace une première version plus simple de la même session (un seul horaire pour toute la semaine, `User.work_hours_start/end`) — retours directs successifs : "on doit pouvoir modifier jour par jour", "on doit pouvoir le faire semaine par semaine", "on doit pouvoir donner le droit à quelqu'un de le faire lorsqu'on fait partage".** Les champs `User.work_hours_start/end` sont retirés (migration `accounts.0016`) ; le concept déménage entièrement dans `apps.planning` (`apps.planning` dépend déjà de `apps.accounts`, jamais l'inverse — cohérent avec la règle de dépendances entre apps).

**Modèles (`apps/planning/models.py`)** :
- `WorkingHoursDay` : une ligne par (`user`, `weekday` 0=lundi..6=dimanche) — `enabled`, `start`, `end` (`TimeField`, défaut `09:00`/`18:00`). Les 7 lignes d'un utilisateur sont créées à la demande (`get_or_create` paresseux, lundi-vendredi actifs par défaut) plutôt que via un signal `post_save` sur `User`, pour ne pas coupler `apps.accounts` à `apps.planning`.
- `WorkingHoursWeekOverride` (`user`, `week_start` = lundi de la semaine) + `WorkingHoursOverrideDay` (même forme que `WorkingHoursDay`, `FK` vers l'override) : exception ponctuelle pour une semaine calendaire précise, prime sur le modèle de base quand elle existe. Supprimée par une vraie suppression (pas un statut) quand l'utilisateur retire l'exception — ce ne sont pas des entités métier à historiser, même raisonnement que `User.planning_color` (champ overwritable sans cycle de vie).
- `CalendarShare.can_manage_work_hours` (booléen, défaut `False`) : droit additionnel sur un partage déjà existant — le bénéficiaire peut alors modifier les horaires du propriétaire, pas seulement voir son calendrier.

**Permissions (`apps/planning/services.py`)** : `_ensure_can_view_working_hours` (soi-même, ou n'importe quel partage actif) / `_ensure_can_manage_working_hours` (soi-même, ou un partage actif avec `can_manage_work_hours=True`). Les horaires ne sont donc jamais visibles/modifiables par un inconnu, contrairement à `planning_color`.

### API — `/api/v1/planning/`

| Méthode / chemin | Effet |
|---|---|
| `GET /working-hours/?user=<id>&week=<YYYY-MM-DD>` | `user` optionnel (défaut soi-même, sinon requiert un partage `can_manage_work_hours`) ; `week` optionnel (lundi visé) — si une exception existe pour cette semaine elle prime, sinon repli sur le modèle de base (`is_override` dans la réponse) |
| `PATCH /working-hours/` | `{"days": [{"weekday", "enabled", "start", "end"}, …], "user"?, "week_start"?}` — sans `week_start` : modifie le modèle de base ; avec : crée/met à jour l'exception de cette semaine |
| `DELETE /working-hours/?week=<date>&user=<id>` | retire l'exception de cette semaine (retour au modèle de base) |
| `POST /shares/` | gagne `can_manage_work_hours` (bool, défaut `False`) dans le body de création |
| `PATCH /shares/{id}/permissions/` | `{"can_manage_work_hours": bool}` — réservé au propriétaire du partage (`owner`), pas au bénéficiaire |

**Frontend** : `PlanningPreferencesDialog.tsx` (bouton "Mon planning" sur l'écran Planning) — un sélecteur de personne (`Combobox`, visible seulement si des partages délégués existent) pour éditer ses propres horaires ou ceux d'un tiers délégué ; un bascule "Toutes les semaines" / "Cette semaine seulement" (`scope`) ; 7 lignes jour × case à cocher (travaillé/non) + deux `<input type="time">`. `SharePanel.tsx` gagne une case "Peut aussi gérer mes horaires de travail" à la création d'un partage, et un toggle par ligne pour les partages déjà accordés. `WeekGrid.tsx` reçoit les 7 jours de la semaine affichée (refetchés à chaque changement de semaine, `PlanningPage`) et grise (`.week-grid__offhours`, visuel seulement — ne bloque ni la création ni le glisser-déposer) soit la colonne entière (jour non travaillé), soit les bandes avant/après la plage réglée, par jour de la grille.

**Tests** : `apps/planning/tests/test_working_hours.py` (modèle de base, exceptions, délégation, permissions — service + API), 15 tests.

### Planning — accès à une tâche/incident depuis un créneau

`BlockDialog.tsx` affiche un lien "Ouvrir la tâche"/"Ouvrir l'incident" quand le créneau cliqué (`ScheduledBlock`) est rattaché à l'un ou l'autre.

**Incident** : aucun nouvel endpoint, réutilise la navigation `onNavigate(view, {incidentId})` déjà câblée pour le clic sur une notification (`Topbar.tsx`) — quitte le planning pour l'écran Incidents.

**Tâche — carte extensible plutôt qu'une navigation (session du 2026-09-21, remplace la version précédente de la même session).** Deux retours directs successifs : (1) le lien ouvrait bien l'écran Tâches mais n'affichait jamais la ligne ciblée — corrigé une première fois (`focusTaskId` force désormais tous les statuts au lieu du filtre par défaut, le scroll attend que la ligne existe réellement dans le DOM au lieu d'un délai fixe, même correctif appliqué à `focusIncidentId`/`IncidentsPage`) ; (2) puis demande explicite de ne pas naviguer du tout — "étendre la card avec les infos de la tâche", mêmes informations et actions (Valider/Rejeter/M'attribuer/Démarrer/Clôturer) que sur la ligne dépliée de l'écran Tâches. Nouveau `TaskCardDialog.tsx` (`features/tasks/`) : charge la tâche complète (`getTask`, `TaskDetail` — le `block.task` nested n'a que 6 champs, insuffisant pour `TaskAccordion`) et les membres du projet (`getProject`, pour le sélecteur de réattribution) au montage, puis monte **directement le composant `TaskAccordion` existant** (celui de `TasksListPage`, aucune duplication de logique) dans une carte centrée plutôt que sous une ligne de tableau — réutilise aussi tel quel `useTaskTransitions`/`CompleteDialog`/`RejectDialog`. `PlanningPage` ouvre cette carte (`dialog.kind === "task"`) au lieu d'appeler `onNavigate` ; `onChanged` (déclenché après toute transition réussie) fait rafraîchir le planning (créneaux, tâches à planifier) sans que la carte ait besoin de connaître ces listes.

### Planning — panneau "À planifier" : tâches et incidents, en accordéon (session du 2026-09-21)

**Statut : implémenté.** Retour direct : le panneau ne listait que les tâches assignées — "j'aimerais qu'il y ait tâches ET incidents", présentés dans un accordéon (deux sections dépliables) plutôt qu'une liste brute, chacun restant glissable sur le calendrier.

- **`IncidentFilterSet` gagne `assigned_to`** (`apps/incidents/filters.py`, simple ajout à `Meta.fields` — django-filter génère l'égalité automatiquement pour un FK). Le champ `assigned_to`/`assigned_to_name` était en réalité **déjà exposé** par `IncidentSerializer` depuis la session du 2026-08-11 (bis) ; seul le paramètre de requête manquait, d'où la limite v1 notée plus haut dans ce fichier. `GET /api/v1/incidents/?assigned_to=<id>&status=signale,en_cours`.
- **Frontend** : nouveau composant générique `components/Accordion.tsx` (+ `Accordion`/`AccordionItem`/`AccordionTrigger`/`AccordionContent`) — idée reprise d'un snippet Base UI fourni, réécrite aux conventions du repo (pas de Tailwind, pas de `@/components/base-ui/*`, pas de Radix), anim `motion` (déjà une dépendance, même patron que `TaskAccordion`). `PlanningPage` : `UnscheduledTask` généralisé en `UnscheduledItem` (union `{kind:"task"}` / `{kind:"incident"}`), deux `AccordionItem` ("Tâches"/"Incidents", ouverts par défaut, avec un compteur), le glisser-déposer distingue les deux via `data.kind` sur l'événement dnd-kit (`createBlock({task: …})` vs `createBlock({incident: …})` — le backend et `ScheduledBlock` supportaient déjà les deux, seul le panneau ne proposait que les tâches).
- Incidents « à planifier » = assignés à l'utilisateur courant et encore ouverts (`signale`/`en_cours`) — même logique que les tâches (`assignee`/`en_cours`), pas de statut "résolu"/"archivé" dans la liste.
- **Tests** : `apps/incidents/tests/test_api.py::IncidentLifecycleApiTests::test_list_filters_by_assigned_to`.

### Planning — regroupement par projet des tâches "À planifier" (session du 2026-10-08)

**Statut : implémenté, tâches uniquement (pas les incidents, pas demandé).** Retour direct : "sur les tâches disponibles, possible de faire un regroupement par projet ? ce serait plus simple en termes de tailles pour s'y retrouver". Nouveau `TaskSerializer.project_name` (`CharField(source="project.name")`, lecture seule) — aucun N+1 introduit, `select_related("project")` déjà présent sur les querysets de liste. Frontend : `PlanningPage.tsx::groupTasksByProject` (regroupe `tasks` par `project`, trie les groupes par nom de projet) ; la section "Tâches" de l'accordéon "À planifier" contient désormais un **sous-accordéon imbriqué**, un `AccordionItem` par projet (réutilise directement `components/Accordion.tsx`, qui supporte la composition imbriquée sans changement — chaque `<Accordion>` crée son propre contexte React), replié par défaut, avec un compteur de tâches par projet (même pastille que le compteur "Tâches"/"Incidents" de premier niveau). Cliquer un projet déroule/replie sa liste, chaque tâche individuelle reste glissable sur le calendrier exactement comme avant (aucun changement du comportement dnd-kit). 879 tests backend (1 nouveau), tous verts ; `tsc`/`build`/`lint` OK.

## Synchronisation Outlook (session du 2026-09-22)

**Statut : câblage réel en place, temps réel** (mis à jour le même jour — le tenant Azure AD s'est révélé disponible immédiatement, plus besoin d'attendre un déploiement pour ce point précis). Sens de synchronisation tranché avec l'utilisateur : **Awtodo → Outlook uniquement** (création/modification/suppression), jamais l'inverse — pas de synchro bidirectionnelle, donc pas de résolution de conflit à modéliser. "Temps réel" = déclenché immédiatement à chaque création/modification/suppression, jamais un export manuel ni un batch.

- **`CalendarEvent.outlook_event_id`** (`apps/planning/models.py`, `CharField` blank) : id de l'événement côté Graph une fois créé là-bas.
- **`User.outlook_calendar_sync_enabled`** (`apps/accounts/models.py`, booléen, défaut `False`) : opt-in personnel — champ scalaire simple, reste dans `apps.accounts` comme `planning_color`. Exposé via `MeSerializer`, modifiable via `PATCH /api/v1/accounts/me/planning-preferences/` (`outlook_calendar_sync_enabled`, même endpoint que `planning_color`, mise à jour partielle indépendante).
- **Trois signaux** (`apps/planning/signals.py`) : `calendar_event_created`/`calendar_event_updated`/`calendar_event_cancelled`, émis par `create_event`/`update_event`/`cancel_event` (`apps/planning/services.py`). Un récepteur **par signal** (connaît l'action Graph à effectuer — POST/PATCH/DELETE) planifie une tâche Celery via `transaction.on_commit(...)` — jamais d'appel synchrone dans le flux de la requête HTTP (règle d'architecture #2 du `CLAUDE.md`).
- **`apps/planning/tasks.py::sync_calendar_event_to_outlook`** (tâche `@shared_task`) : vérifie l'opt-in (`owner.outlook_calendar_sync_enabled`), l'`O365Connection` de l'organisation (`is_enabled` + `tenant_id`/`client_id`/`client_secret` renseignés — un seul jeu d'identifiants Graph par organisation, dédié à cette synchro depuis l'abandon du canal mail de `apps.communication`, voir "Module Communication" ci-dessus), puis appelle Microsoft Graph (`apps/planning/graph_client.py`, authentification `msal` en client-credentials, permission d'**application** `Calendars.ReadWrite` — pas de consentement par utilisateur). Cible `POST/PATCH/DELETE /users/{owner.email}/events` — **l'email Awtodo de l'utilisateur doit correspondre à son UPN Microsoft** (confirmé par l'utilisateur pour ce tenant ; pas de nouveau champ de mapping ajouté, `User.azure_oid` — réservé au futur SSO — reste inutilisé ici). N'échoue jamais bruyamment : toute erreur (`GraphSyncError`) est journalisée puis avalée, un incident de synchro Outlook ne doit jamais faire échouer l'action Awtodo qui l'a déclenchée.
- **Backfill à l'activation.** Remonté directement : "ça synchronise pas mes événements déjà existants ?" — en effet, les signaux `calendar_event_*` ne se redéclenchent jamais pour l'historique, donc sans backfill seuls les événements créés *après* avoir coché la synchro apparaîtraient côté Outlook. Nouveau signal `apps.accounts.signals.outlook_calendar_sync_enabled_activated`, émis par `update_planning_preferences` **seulement** sur une bascule `False → True` (pas à chaque enregistrement, pas sur `True → True` ni `True → False`) — respecte la règle de dépendances (`accounts` est plus bas que `planning`, c'est `apps.planning.signals` qui écoute, jamais l'inverse). Le récepteur planifie `apps/planning/tasks.py::backfill_user_outlook_sync(user_id)` (après commit, même pattern que les 3 tâches de synchro) : parcourt les `CalendarEvent` actifs (`status="confirme"`) de l'utilisateur sans `outlook_event_id` et appelle `sync_calendar_event_to_outlook(event_id, "created")` pour chacun — y compris les événements récurrents, le tri traduisible/non traduisible étant géré par la tâche unitaire elle-même (voir ci-dessus). **Rattrapage ponctuel uniquement** : un utilisateur qui avait déjà activé la synchro avant ce correctif doit décocher/recocher la case pour déclencher le backfill sur ses événements déjà existants.
- **Événements récurrents — traduits vers Graph (revu le même jour, un vrai tenant étant devenu disponible pour tester).** Graph n'accepte pas une chaîne RRULE : il attend un objet structuré `{pattern, range}`. `apps/planning/graph_client.py::build_graph_recurrence(event)` traduit le sous-ensemble RRULE que l'éditeur front peut réellement produire (`frontend/src/features/planning/recurrence.ts` — `FREQ` daily/weekly/monthly/yearly, `INTERVAL`, `BYDAY` sur weekly seulement, fin par `UNTIL` ou `COUNT`) :
  - `FREQ=DAILY` → `pattern.type="daily"`
  - `FREQ=WEEKLY` → `pattern.type="weekly"`, `daysOfWeek` = `BYDAY` traduit (`MO`→`monday`…) ou, si absent, le jour de semaine de `event.start`
  - `FREQ=MONTHLY` → `pattern.type="absoluteMonthly"`, `dayOfMonth` = jour de `event.start`
  - `FREQ=YEARLY` → `pattern.type="absoluteYearly"`, `dayOfMonth`/`month` = ceux de `event.start`
  - `UNTIL` → `range.type="endDate"` ; `COUNT` → `range.type="numbered"` ; ni l'un ni l'autre → `range.type="noEnd"`

  **Le backend accepte une RRULE plus riche que ce que l'éditeur produit** (déjà noté ailleurs, `_validate_recurrence_rule` ne restreint pas au sous-ensemble front) — une règle passée directement par l'API avec une construction non couverte (ex. `BYMONTHDAY`, fréquence infra-journalière déjà refusée à la création) fait renvoyer `None` par `build_graph_recurrence` : la tâche l'ignore et journalise plutôt que d'envoyer un motif approximatif à Outlook, même comportement défensif qu'avant, juste un périmètre plus large de cas réellement synchronisés. **Toute la série se synchronise comme un seul événement Graph**, jamais occurrence par occurrence — cohérent avec la règle déjà actée ("l'édition ne porte jamais sur une occurrence isolée", pas d'EXDATE/RECURRENCE-ID). Testé unitairement (`apps/planning/tests/test_graph_recurrence.py`, la fonction pure sans DB) ; **pas encore vérifié contre une vraie boîte Outlook** — à confirmer par l'utilisateur au premier événement récurrent réellement synchronisé.
- **Celery — pas de broker Redis provisionné.** Nouveau `config/celery.py` (app Celery standard, autodiscover) + réglages dans `config/settings/base.py` : `CELERY_TASK_ALWAYS_EAGER=True` par défaut (env `CELERY_TASK_ALWAYS_EAGER`) — la tâche s'exécute immédiatement dans le même processus, sans broker, mais reste écrite comme une vraie tâche Celery asynchrone (`.delay(...)`), prête à basculer en réellement async dès qu'un Redis sera provisionné (juste repasser le réglage à `False` + renseigner `CELERY_BROKER_URL` + lancer `celery -A config worker`, aucun changement de code métier). Nouvelles dépendances `msal`/`requests` (`requirements/base.txt`).
- **Frontend** : case "Synchroniser mon calendrier vers Outlook" dans `PlanningPreferencesDialog.tsx` (panneau "Mon planning"), à côté de la couleur de calendrier — texte précisant la limite sur les événements récurrents et le prérequis de connexion Office 365 côté organisation.
- **Configuration de `O365Connection` centralisée dans Administration > Intégrations** (`tenant_id`/`client_id`/`client_secret`/`is_enabled`, `frontend/src/features/administration/IntegrationsSection.tsx`, visible si `is_platform_admin` ou `organisation_role === "admin"`). **`sender_mailbox` retiré du modèle (session du 2026-09-28)** avec l'abandon complet du canal email de `apps.communication` (voir "Module Communication" ci-dessus) — `O365Connection` ne sert plus qu'à la synchro Outlook, un seul jeu d'identifiants Graph par organisation, plus aucun champ lié à un envoi de mail.
- **Créneaux de tâche/incident synchronisés (session du 2026-09-23) — un seul destinataire, pas de partage.** Remonté directement : "il faut aussi synchroniser les tâches planifiées (titre = nom de la tâche)". `ScheduledBlock.outlook_event_id` (scalaire, comme `CalendarEvent.outlook_event_id`) — un créneau n'a qu'un seul destinataire possible, son `owner` : une tâche/un incident n'a qu'un assigné, aucune notion de partage (`Task.assignee` est un FK unique, pas de `EventParticipant` équivalent pour `ScheduledBlock`). **Point explicitement corrigé après une première implémentation erronée** : une première passe avait fait suivre les créneaux vers chaque bénéficiaire d'un `CalendarShare` (partage de calendrier) du propriétaire — l'utilisateur a corrigé directement : *"si j'ai un calendrier partagé : PAS DE SYNCHRO OUTLOOK DE TOUT MON CALENDRIER !!!"*. Le partage de calendrier (`CalendarShare`) reste et restera un pur overlay de lecture **dans Awtodo uniquement**, sans aucun effet sur Outlook, pour quiconque.
  - **Trois signaux** `scheduled_block_created`/`updated`/`cancelled` (`apps/planning/signals.py`), émis par `create_block`/`update_block`/`cancel_block`, un récepteur par signal qui planifie `apps/planning/tasks.py::sync_scheduled_block_to_outlook(block_id, action)` après commit — structure identique à `sync_calendar_event_to_outlook` (même opt-in requis sur le propriétaire, mêmes garde-fous, même gestion d'erreurs avalées).
  - **Titre Outlook = titre de la tâche ou de l'incident planifié** (`apps/planning/graph_client.py::_block_payload`, pas de description/lieu/récurrence — le modèle `ScheduledBlock` n'en a pas).
  - **Backfill** couvre les créneaux du propriétaire sans `outlook_event_id` (`backfill_user_outlook_sync`), même logique que les événements personnels.

- **Événement partagé avec un ou plusieurs participants — synchronisé sur l'Outlook de chacun (session du 2026-09-23).** Cadré précisément avec l'utilisateur, deux mécanismes de partage bien distincts dans Awtodo et deux comportements Outlook différents : partager **tout son calendrier** (`CalendarShare`) ne synchronise **jamais rien** ; partager **un événement précis** (`EventParticipant`, inviter quelqu'un à un `CalendarEvent`) synchronise cet événement sur l'Outlook du participant — s'il a lui-même activé son opt-in (l'invitation ne contourne pas ce contrôle individuel, cohérent avec le reste de la synchro).
  - **Participants dès la création, pas seulement après coup** (retour direct : "possible de faire en sorte qu'on puisse ajouter un participant dès la création d'un évènement ?"). `create_event` accepte un `participant_ids` optionnel (`EventCreateSerializer.participant_ids`, liste d'ids utilisateur) — après création de l'événement, appelle `add_participant` un par un pour chacun. Aucune logique de synchro dupliquée : chaque ajout déclenche exactement le même signal `event_participant_invited` qu'un ajout après coup, donc la même tâche `sync_event_participant_to_outlook`. L'organisateur présent dans `participant_ids` (ex. sélection malencontreuse côté UI) est silencieusement ignoré plutôt que de faire échouer toute la création. Frontend : `EventDialog.tsx` gagne un bloc "Participants" identique à celui du mode édition, mais opérant sur une liste locale (`pendingParticipantIds`) tant que l'événement n'existe pas encore — envoyée dans le payload de création uniquement (`EventUpdateSerializer` ne connaît pas ce champ, aucun risque de l'envoyer par erreur sur une modification).
  - **Nouveau modèle `EventParticipantOutlookSync`** (`event`, `user`, `outlook_event_id`, `UniqueConstraint(event, user)`) : un id Graph **par participant**, distinct de `CalendarEvent.outlook_event_id` qui ne couvre que la copie de l'organisateur.
  - **Nouveau signal `event_participant_removed`** (`apps/planning/signals.py`), émis par `remove_participant` (n'émettait encore aucun signal) — symétrique à `event_participant_invited` (déjà existant, consommé par `apps.notifications`).
  - **Quatre tâches** (`apps/planning/tasks.py`) : `sync_event_participant_to_outlook(event_id, user_id, action)` synchronise **la copie d'un seul participant** — déclenchée par `event_participant_invited` (`action="created"`) et `event_participant_removed` (`action="cancelled"`, supprime uniquement *sa* copie, pas l'événement des autres) ; `sync_event_to_all_participants_outlook(event_id, action)` fait suivre un changement de **contenu** de l'organisateur (renommage, déplacement, annulation) vers la copie de **chaque participant actif** — déclenchée par `calendar_event_updated`/`calendar_event_cancelled` (et `calendar_event_created`, sans effet à la création puisqu'il ne peut pas encore y avoir de participant). Chaque participant est traité indépendamment : l'échec Graph pour l'un n'empêche pas la synchro des autres.
  - **Backfill étendu** : `backfill_user_outlook_sync` couvre aussi les événements auxquels l'utilisateur qui active son opt-in est déjà invité en tant que participant (`EventParticipant.objects.filter(user_id=...)`), et fait suivre le fan-out participants pour les événements dont il est lui-même l'organisateur.
  - **Limite assumée, documentée dans le code** : même limite que pour les créneaux avant leur simplification — pas de rattrapage rétroactif si un partage d'événement change alors que le participant n'a pas encore activé son opt-in au moment de l'invitation ; c'est justement à ça que sert le backfill à l'activation.

- **Occurrence unique d'une série modifiée/supprimée sans toucher au reste (session du 2026-09-23) — RECURRENCE-ID.** Retour direct, inversant une décision actée à la conception du module Planning ("l'édition ne porte jamais sur une occurrence isolée") : *"actuellement, si on modifie une des récurrences, ça modifie TOUTE la série. il ne faut pas ça. [...] si on modifie un évènement de la série, ça ne doit modifier que l'évènement (pareil pour la suppression). ça suit avec la synchro O365 évidemment."*
  - **Nouveau modèle `CalendarEventOccurrenceOverride`** (`event`, `original_start`, `is_cancelled`, plus une copie complète des champs éditables — `title`/`description`/`location`/`start`/`end`/`all_day`). `original_start` est la clé stable qui identifie "quelle occurrence" (l'heure qu'elle aurait eue sans override, calculée depuis la RRULE d'origine — équivalent du RECURRENCE-ID iCal) ; ne bouge jamais même si `start` est déplacé par l'override. **Simplification assumée** : une occurrence overridée devient entièrement indépendante du modèle (copie complète à la création de la ligne, pas un diff partiel par champ) — un futur renommage de la série n'affecte plus une occurrence déjà overridée. Plus simple à raisonner et à synchroniser qu'un héritage de champs partiel ; assumé comme un compromis correct pour ce périmètre. Jamais supprimée physiquement — `is_cancelled` plutôt qu'un retrait de la ligne.
  - **Nouvelles fonctions de service** `update_event_occurrence`/`cancel_event_occurrence` (`apps/planning/services.py`) : valident que `occurrence_start` correspond bien à une occurrence réelle de la RRULE (`rrulestr(...).between(occ, occ, inc=True)`) avant de créer/retrouver la ligne d'override. `update_event`/`cancel_event` existants restent la façon d'agir sur **toute** la série, inchangés.
  - **`expand_occurrences` (fonction pure, inchangée) + nouveau post-traitement `_merge_calendar_event_occurrence_overrides`** : appliqué aux deux points de `get_calendar` qui listent des `CalendarEvent` (les miens, et ceux d'un calendrier partagé) — une occurrence annulée disparaît de la liste, une occurrence modifiée prend les valeurs de son override. **Pas appliqué à `ProjectPlanningEntry`** (planning de projet), hors périmètre de cette demande. `_event_occurrence_dict` gagne `is_overridden` (distinct de `is_recurring`, qui reste vrai pour toute la série).
  - **API** : `POST /planning/events/{id}/occurrences/update/` (body : `occurrence_start` + champs à changer) et `POST /planning/events/{id}/occurrences/cancel/` (body : `occurrence_start`) — `occurrence_start` en body plutôt qu'en URL pour éviter l'encodage d'un datetime dans un chemin.
  - **Synchronisation Outlook — "ça suit avec la synchro O365 évidemment".** Graph modélise nativement une occurrence isolée : chaque instance d'une série a son propre id, distinct de celui du modèle, résolu via `GET /events/{master}/instances` (nouveau `apps/planning/graph_client.py::_resolve_instance_id`, comparaison par instance la plus proche de `occurrence_start` plutôt qu'une correspondance exacte de chaîne — Graph renvoie ses horodatages dans le fuseau UTC par défaut, une correspondance exacte serait fragile). PATCHer/DELETEer cet id d'instance (`upsert_graph_occurrence`/`delete_graph_occurrence`) plutôt que celui du modèle ne touche que cette occurrence. **Nouveau modèle `EventOccurrenceOutlookSync`** (`override`, `user`, `outlook_event_id`) : un id Graph par (occurrence, destinataire) — chaque destinataire (organisateur + participants) a sa propre copie de la série, donc sa propre instance Graph pour "la même" occurrence logique. Trois nouvelles tâches (`sync_event_occurrence_to_outlook` pour l'organisateur, `sync_event_occurrence_for_participant_outlook` pour un participant précis, `sync_event_occurrence_to_all_participants_outlook` en fan-out) — ne font rien si la série elle-même (ou la copie du destinataire visé) n'est pas encore synchronisée, rien à cibler. **⚠️ Best-effort, non vérifié contre un vrai tenant Outlook** — même disclaimer que la traduction de récurrence : à confirmer par l'utilisateur au premier usage réel, la logique de résolution d'instance pourrait nécessiter un ajustement.
  - **Frontend** : nouveau `EventOccurrenceDialog.tsx` (formulaire simplifié — pas de récurrence, pas de participants, ces deux-là restant au niveau de la série). Cliquer une occurrence d'une série récurrente (`WeekGrid`/`MonthGrid` → `PlanningPage.handleItemClick`) affiche d'abord un choix de portée ("Cette occurrence uniquement" / "Toute la série") avant d'ouvrir le bon dialogue — un événement ponctuel garde le comportement direct existant.

- **Tests** : `apps/planning/tests/test_outlook_sync_signals.py` (signaux d'événements libres, de créneaux, de participants et d'occurrences uniques, récepteurs qui planifient la tâche sans jamais lever, backfill planifié une seule fois à l'activation) ; `apps/planning/tests/test_outlook_sync_tasks.py` (tâche d'événement libre côté organisateur) ; `apps/planning/tests/test_outlook_sync_block_tasks.py` (tâche de créneau, propriétaire seul) ; `apps/planning/tests/test_outlook_sync_participant_tasks.py` (copie participant : opt-in propre au participant indépendant de celui de l'organisateur, mise à jour, retrait, isolation des erreurs par participant dans le fan-out, backfill des événements où l'utilisateur est invité) ; `apps/planning/tests/test_outlook_sync_occurrence_tasks.py` (nouveau — copie d'occurrence : série pas encore synchronisée = rien à cibler, mise à jour une fois synchronisée, annulation, erreur Graph avalée, copie participant utilisant sa propre série, fan-out) ; `apps/planning/tests/test_graph_recurrence.py` (traduction RRULE → Graph, fonction pure) ; `apps/planning/tests/test_api.py` (occurrence unique via l'API — modification n'affecte pas la série, annulation ne retire que cette occurrence, rejet sur événement non récurrent ou date hors série) ; `apps/accounts/tests/test_account_access.py::PlanningPreferenceServiceTests` (cas pour `outlook_calendar_sync_enabled` + émission du signal seulement sur `False → True`).

### Requêtes Microsoft Graph exactes (`apps/planning/graph_client.py`)

**Authentification** — une acquisition de token par appel (pas de cache de token entre appels dans cette passe, `msal` s'occupe de son propre cache interne côté process) :

```
ConfidentialClientApplication(
    client_id=connection.client_id,
    client_credential=connection.client_secret,
    authority=f"https://login.microsoftonline.com/{connection.tenant_id}",
).acquire_token_for_client(scopes=["https://graph.microsoft.com/.default"])
```

`.default` = toutes les permissions d'application déjà consenties par l'admin (ici juste `Calendars.ReadWrite`) — pas de scope explicite à lister à la main. Le token obtenu est renvoyé en en-tête `Authorization: Bearer <token>` sur chaque appel ci-dessous.

**Base URL** : `https://graph.microsoft.com/v1.0`

| Signal / action | Requête | Condition |
|---|---|---|
| `calendar_event_created` (`event.outlook_event_id` vide) | `POST /users/{owner.email}/events` | — |
| `calendar_event_updated` (`event.outlook_event_id` déjà renseigné) | `PATCH /users/{owner.email}/events/{outlook_event_id}` | — |
| `calendar_event_updated` (pas encore d'`outlook_event_id`, ex. créé pendant une panne Graph) | `POST /users/{owner.email}/events` | traité comme une création tardive |
| `calendar_event_cancelled` | `DELETE /users/{owner.email}/events/{outlook_event_id}` | seulement si `outlook_event_id` non vide ; `404` traité comme un succès (déjà supprimé côté Outlook) |

`{owner.email}` fait office d'UPN Microsoft (confirmé identique à l'email Awtodo pour ce tenant — voir plus haut).

**Corps de la requête** (identique pour `POST`/`PATCH`, construit par `_event_payload`) :

```json
{
  "subject": "<event.title>",
  "body": { "contentType": "text", "content": "<event.description>" },
  "start": { "dateTime": "<event.start.isoformat()>", "timeZone": "Europe/Paris" },
  "end": { "dateTime": "<event.end.isoformat()>", "timeZone": "Europe/Paris" },
  "isAllDay": "<event.all_day>",
  "location": { "displayName": "<event.location>" }
}
```

`location` omis du corps si `event.location` est vide (pas de clé envoyée plutôt qu'une chaîne vide). `recurrence` ajouté si `event.recurrence_rule` est traduisible (voir ci-dessus, `build_graph_recurrence`) — exemple pour `FREQ=WEEKLY;BYDAY=MO,WE` démarrant un vendredi :

```json
"recurrence": {
  "pattern": { "type": "weekly", "interval": 1, "daysOfWeek": ["monday", "wednesday"] },
  "range": { "type": "noEnd", "startDate": "2026-10-02" }
}
```

**Gestion des réponses** : tout `status_code >= 400` lève `GraphSyncError` (message + 300 premiers caractères du corps de réponse, journalisés par la tâche puis avalés) — sauf `404` sur le `DELETE`, traité comme neutre. L'id Graph retourné par le `POST` (`response.json()["id"]`) est stocké dans `CalendarEvent.outlook_event_id` via un `.update()` ciblé (pas un `.save()` complet, pour ne pas re-déclencher de signal).

**Timeout** : 10 secondes par appel (`requests`, pas de retry applicatif dans cette passe — une tâche Celery qui échoue silencieusement plutôt que de bloquer ou de re-tenter indéfiniment).

**Créneaux de tâche/incident (`ScheduledBlock`, session du 2026-09-23)** — mêmes fonctions HTTP génériques (`_post_event`/`_patch_event`/`delete_graph_event`, extraites pour être partagées), payload différent (`_block_payload`, pas de `body`/`location`/`recurrence`, le modèle n'en a pas). **Un seul destinataire possible**, `block.owner.email` — pas de partage pour les créneaux (voir plus haut) :

| Signal / action | Requête |
|---|---|
| `scheduled_block_created` (pas d'id Graph) | `POST /users/{owner.email}/events` |
| `scheduled_block_updated` (id Graph déjà présent) | `PATCH /users/{owner.email}/events/{outlook_event_id}` |
| `scheduled_block_cancelled` | `DELETE /users/{owner.email}/events/{outlook_event_id}`, seulement si un id existait |

```json
{
  "subject": "<block.task.title ou block.incident.title>",
  "start": { "dateTime": "<block.start.isoformat()>", "timeZone": "Europe/Paris" },
  "end": { "dateTime": "<block.end.isoformat()>", "timeZone": "Europe/Paris" }
}
```

**Copie d'un participant invité (`EventParticipant`, session du 2026-09-23)** — réutilise `_event_payload`/`create_graph_event`/`update_graph_event`/`delete_graph_event` tels quels (même contenu que la copie de l'organisateur), seul `{upn}` change :

| Signal / action | Requête | `{upn}` |
|---|---|---|
| `event_participant_invited` (pas d'id Graph pour ce participant) | `POST /users/{upn}/events` | email du participant |
| `calendar_event_updated`/`calendar_event_created` fan-out (id déjà présent) | `PATCH /users/{upn}/events/{outlook_event_id}` | email de chaque participant actif |
| `event_participant_removed` ou `calendar_event_cancelled` fan-out | `DELETE /users/{upn}/events/{outlook_event_id}` | idem, seulement si un id existait |

**Occurrence unique d'une série (`CalendarEventOccurrenceOverride`, session du 2026-09-23)** — ⚠️ best-effort, non vérifié contre un vrai tenant. `{master}` = `outlook_event_id` du modèle (organisateur) ou de la copie du destinataire (participant) :

| Étape | Requête |
|---|---|
| Résolution de l'instance (avant tout PATCH/DELETE) | `GET /users/{upn}/events/{master}/instances?startDateTime=...&endDateTime=...` (fenêtre ±2h autour de `occurrence_start`, en UTC ; instance la plus proche retenue, pas de correspondance exacte de chaîne) |
| `calendar_event_occurrence_updated` (instance résolue) | `PATCH /users/{upn}/events/{instance_id}` avec `{subject, body, start, end, isAllDay, location?}` tirés de l'override — pas de `recurrence` (ça ne concerne que le modèle) |
| `calendar_event_occurrence_cancelled` | `DELETE /users/{upn}/events/{instance_id}` |

Aucun appel si le modèle (ou la copie du destinataire visé) n'a pas encore d'`outlook_event_id` — rien à cibler côté Graph. L'id d'instance résolu est mis en cache dans `EventOccurrenceOutlookSync.outlook_event_id` pour éviter de re-résoudre à chaque appel.

L'id Graph retourné est stocké dans `BlockOutlookSync.outlook_event_id` (une ligne par `(block, destinataire)`), pas sur `ScheduledBlock` lui-même.

### Rendez-vous Outlook en lecture seule sur le planning (session du 2026-11-03)

Seul flux Outlook → Awtodo, **affichage uniquement** : pour ne pas planifier une tâche sur un créneau déjà pris. La sync bilatérale complète a été écartée : abonnements Graph à renouveler tous les ~3 jours (pas de planificateur sans Redis), boucles d'écho, conflits avec les droits Awtodo (organisateur seul, chef de projet seul), traduction inverse des récurrences.

- `GET /planning/calendar/?…&outlook=1` ajoute `outlook: { status, items }` à la réponse. `status` vaut `ok`, `disabled` (opt-in `outlook_calendar_sync_enabled` désactivé ou `O365Connection` incomplète) ou `error` (Graph en échec ou délai dépassé, le reste du planning s'affiche normalement). `items` = `[{ id, title, start, end, all_day }]`. Sans `outlook=1`, la clé est absente et aucun appel Graph n'est fait (l'onglet Planning d'un projet ne la demande pas).
- `GET /users/{upn}/calendarView` (`Prefer: outlook.timezone="UTC"`, `$select` minimal, 5 pages de 200 au plus, délai 3 s), `graph_client.list_graph_busy_slots`. Les créneaux `showAs=free` et les annulés sont ignorés.
- **Rien n'est stocké, rien n'est mis en cache.** Outlook est relu à chaque chargement du planning, dans la limite du délai de 3 s. Le cache de 120 s d'origine a été retiré le 2026-11-16 : un RDV supprimé ou déplacé dans Outlook restait affiché jusqu'à 2 min, et de façon incohérente d'un rechargement à l'autre (cache en mémoire propre à chaque processus gunicorn).
- **Les copies poussées par Awtodo sont masquées** : tout id (ou `seriesMasterId`) présent dans `CalendarEvent`/`ScheduledBlock.outlook_event_id` ou dans les tables `*OutlookSync` de l'utilisateur n'est pas renvoyé, sinon ce serait un doublon.
- **Visible par soi seul**, jamais diffusé par un `CalendarShare` (décision utilisateur).
- Exception actée à la règle n°2 de CLAUDE.md (pas d'appel externe synchrone dans le flux HTTP). Justification : c'est une lecture, avec un délai court et un cache, et un échec n'empêche jamais l'affichage du planning.
- Frontend : `kind: "outlook"` (`outlookToItem`), non modifiable (pas de glisser-déposer, clic → toast), hachures neutres. Entrée « Mes RDV Outlook » masquable dans la liste des calendriers, affichée seulement si `status !== "disabled"`.

### Plusieurs assignés sur une entrée de planning projet + synchro Outlook (session du 2026-10-05)

**Statut : implémenté.** Deux demandes directes liées : (1) pouvoir assigner une entrée du planning d'un **projet** à plusieurs personnes (cases à cocher) ; (2) corriger le fait que ces entrées, qui se superposent déjà en lecture sur le planning personnel de tout membre du projet (`get_calendar`), ne se synchronisaient **jamais** sur Outlook — contrairement aux autres types d'événements du module. Diagnostic : ce n'était pas un bug de câblage mais un trou complet — aucun signal, aucune tâche Celery, aucun modèle de synchro n'existait pour `ProjectPlanningEntry`.

**Plusieurs assignés** : `ProjectPlanningEntry.assignee` (FK unique) remplacé par `assignees` (`ManyToManyField`, migration `planning.0007` avec étape `RunPython` qui recopie l'ancien assigné unique dans le nouveau M2M avant de retirer le champ — pas de perte de données sur les entrées existantes). Pas de table de jonction avec statut/réponse comme `EventParticipant` — une entrée de planning n'a pas de notion d'accepter/refuser, un simple M2M suffit. `create_project_entry`/`update_project_entry` prennent désormais `assignees` (liste), chaque membre doit appartenir au projet (`_ensure_assignees_are_members`). Frontend (`ProjectEntryDialog.tsx`) : le sélecteur unique devient une liste de cases à cocher (même gabarit que la sélection de membres à la création d'un projet, `ProjectCreateDialog.tsx`).

**Synchro Outlook — portée actée avec l'utilisateur (`AskUserQuestion`)** : seuls les assignés explicitement cochés reçoivent une copie Outlook, **pas tout le projet** — bien que tout membre voie déjà l'entrée sur son planning personnel en lecture (superposition `get_calendar`), répliquer ça sur l'Outlook de tout le monde aurait rempli des agendas de gens non directement concernés. Même principe que `EventParticipant` : personne ne reçoit rien sur son Outlook sans y être explicitement associé, et toujours soumis à l'opt-in individuel (`outlook_calendar_sync_enabled`) du destinataire, jamais de celui de l'acteur qui modifie l'entrée.

Nouveau modèle `ProjectPlanningEntryOutlookSync` (`entry`, `user`, `outlook_event_id` — un id Graph par paire, comme `EventParticipantOutlookSync`) : une `ProjectPlanningEntry` n'a pas de "propriétaire" unique (elle appartient au projet, pas à une personne), donc pas de copie "organisateur" séparée comme pour un `CalendarEvent`, seulement des copies par assigné. Nouveaux signaux (`apps.planning.signals`) : `project_planning_entry_assignee_added`/`_removed` (un ajout/retrait individuel, synchro ciblée) et `project_planning_entry_updated`/`_cancelled` (changement de contenu, fan-out vers tous les assignés déjà en place — `sync_project_entry_to_all_assignees_outlook`, même principe que `sync_event_to_all_participants_outlook`). Nouvelles fonctions `graph_client.py::create_graph_project_entry_event`/`update_graph_project_entry_event` (payload sans `location`, le modèle n'en a pas ; récurrence traduite comme pour un `CalendarEvent`). `backfill_user_outlook_sync` étendu avec un 4ᵉ volet : les entrées où l'utilisateur est déjà assigné au moment de l'activation de sa synchro.

**Garde-fou** : un retrait d'assigné (`update_project_entry` avec une nouvelle liste n'incluant plus quelqu'un) supprime sa copie Outlook (`delete_graph_event`) et vide `outlook_event_id` — jamais une suppression physique de la ligne `ProjectPlanningEntryOutlookSync` elle-même. 840 tests backend (14 nouveaux : `test_project_entry_assignees.py` + `test_outlook_sync_project_entry_tasks.py`), tous verts ; `tsc`/`build`/`lint` OK.

## Historique d'activité (implémenté — session du 2026-09-29)

Demande directe en deux volets : (1) un historique **par projet**, accessible au chef de projet, couvrant toute action touchant une entité du projet ; (2) un historique **global exportable**, scopé selon le rang de l'utilisateur (soi-même/ses projets dirigés, son groupe, ou toute l'organisation pour un admin). Étend le mécanisme d'audit existant (`AuditLogEntry`, jusque-là un diff de champ générique utilisé uniquement dans le détail d'une tâche/d'un incident) plutôt que d'en créer un second.

### Modèle — dénormalisation pour l'optimisation

`AuditLogEntry` (`apps/common/models.py`) gagne trois colonnes, **résolues et écrites par l'appelant au moment de la création de la ligne**, jamais recalculées à la lecture depuis `content_object` :

- `organisation` (FK, obligatoire) — déduite de `actor.organisation` si non fournie explicitement ; doit être fournie explicitement quand `actor=None` (action système, ex. incident créé par le compte de service ticketing).
- `project` (FK, nullable) — présente pour toute entité rattachée à un projet.
- `team` (FK, nullable) — présente pour toute entité rattachée à un groupe sans projet (ex. un incident encore en boîte de réception).
- Trois index composés (`project`+`created_at`, `team`+`created_at`, `organisation`+`created_at`), plus l'index déjà existant sur `actor`+`created_at`.

C'est ce qui rend "l'historique d'un projet" et les exports scopés (organisation/groupe/soi) des **requêtes indexées simples** plutôt qu'un recoupement de plusieurs types d'entités à chaque consultation (Task, Incident, ProjectMembership, BudgetLine... auraient sinon dû être requêtées séparément puis fusionnées côté application à chaque affichage) — c'est le point d'optimisation explicitement demandé.

`actor` devient nullable (une action système doit pouvoir être journalisée). `verb` (nouveau, défaut `"field_changed"`) distingue un diff de champ classique d'un événement discret (`created`, `commented`, `member_added`, `member_removed`, `removed`, `sent`, `archived`...) — pour ces derniers, `field_name` reste vide et `new_value` porte une description lisible ("Tâche créée : « ... »").

### Deux fonctions dans `apps/common/audit.py`

- `record_changes(instance, *, actor, project=None, team=None, organisation=None)` — signature étendue de la fonction déjà existante (rétrocompatible : les appels qui ne passent pas `project`/`team` continuent de fonctionner à l'identique, seul `organisation` se déduit automatiquement de l'acteur).
- `record_event(instance, *, actor, verb, description, project=None, team=None, organisation=None)` — nouvelle, pour les événements discrets (création, commentaire, ajout/retrait de membre, ligne de budget...).
- `get_project_audit_log(project)` / `get_audit_log(instance)` — requêtes de base, sans contrôle de permission (fait par l'appelant).

**La logique d'accès scopé (`get_project_history`/`get_scoped_history`) vit dans `apps/projects/services.py`, pas dans `apps.common`** — `apps/common` ne doit aucune dépendance vers les autres apps (CLAUDE.md), et cette logique a besoin de `Team`/`ProjectMembership`/`is_organisation_admin`.

### Portée instrumentée dans cette passe

Toute action a été journalisée sur les entités les plus clairement rattachées à un projet — pas exhaustif au sens littéral, deux catégories volontairement laissées de côté (voir "Limites assumées" plus bas) :

| App | Événements journalisés |
|---|---|
| `tasks` | Création, tous les diffs de champ déjà existants (statut, assignation, renommage...), commentaires |
| `incidents` | Création, tous les diffs de champ déjà existants, rattachement à un projet/groupe (contexte = la **destination**, pas l'origine — sinon la transition n'apparaîtrait jamais dans l'historique du projet qui vient d'hériter de l'incident), commentaires |
| `projects` | Création/clôture/réouverture/conversion en collaboratif d'un projet, création de version, ajout/retrait/changement de rôle d'un membre |
| `budgeting` | Ajout/retrait d'une ligne de budget |
| `communication` | Création/archivage d'un canal Teams, envoi d'une communication |
| `documentation` | Création d'une page ou d'une fiche (pas les éditions de contenu — voir limites) |
| `planning` | Création/modification d'une entrée de planning **projet** (`ProjectPlanningEntry`) uniquement — le calendrier personnel (`CalendarEvent`/`ScheduledBlock`) reste hors périmètre, voir limites |

### API

| Méthode / chemin | Effet |
|---|---|
| `GET /api/v1/projects/{id}/history/` | Historique complet du projet — réservé au chef de projet (`get_project_history`, 403 sinon). Nouveau flag `permissions.can_view_history`. |
| `GET /api/v1/projects/history/export/` | Export CSV de l'historique **scopé** à l'utilisateur courant (`get_scoped_history`) — aucun paramètre, la portée dépend uniquement de son rang. |

### Logique d'accès à l'export global (`get_scoped_history`)

Priorité descendante — un admin d'organisation qui est aussi chef de projet ou admin de groupe voit tout via la première branche :

1. **Admin d'organisation ou de plateforme** (`is_organisation_admin`) : tout l'historique de l'organisation.
2. **Administrateur d'un groupe** (créateur du groupe, ou promu `role="administrateur"` — même définition que `apps.accounts.services._is_team_manager`, la portée organisation/plateforme du cas 1 étant déjà couverte) : l'historique des projets rattachés à ce groupe (`Project.team`) **et** des incidents de ce groupe, y compris ceux encore en boîte de réception (`team` dénormalisé directement sur la ligne, pas seulement accessible via `project`).
3. **Tout le monde d'autre** : ses propres actions (`actor=soi`), plus l'historique complet des projets dont il est chef de projet.

### Frontend

- Nouvel onglet **Historique** du hub projet (`frontend/src/features/projects/HistoryTab.tsx`), visible uniquement si `permissions.can_view_history` — liste chronologique (type d'entité, action, description, auteur, date).
- Export global : bouton "Exporter mon historique" dans la carte de compte (`UserMenu.tsx`, toujours visible, accessible à tout utilisateur authentifié — la portée de ce qu'il contient dépend de son rang côté serveur, pas d'un choix côté écran). Téléchargement direct du CSV via `downloadHistoryExport()` (`api/client.ts`) — un `fetch` authentifié suivi d'un blob, pas un simple lien `<a href>` (qui n'enverrait pas le header `Authorization`).
- `frontend/src/lib/auditFieldLabels.ts` étoffé : `auditVerbLabel`/`auditEntityLabel` en plus de `auditFieldLabel` déjà existant, mêmes conventions (fallback sur la valeur brute si absente du dictionnaire).

### Limites assumées, pas cadrées avec l'utilisateur dans cette passe

- **Éditions de texte libre non journalisées** (bloc-notes de projet, cahier des charges, contenu d'une page/fiche de documentation) — seule la **création** de ces objets l'est. Journaliser chaque sauvegarde d'un champ texte libre editable en continu produirait des diffs volumineux et bruyants (le texte entier avant/après) pour un intérêt limité — écarté par cohérence avec la préoccupation d'optimisation soulevée par l'utilisateur, pas explicitement tranché avec lui.
- **Calendrier personnel hors périmètre** (`CalendarEvent`, `ScheduledBlock`, horaires de travail, partage de calendrier) — ce sont des données personnelles, pas des "entités qui touchent au projet" au sens de la demande, même quand un créneau est posé sur une tâche/un incident.
- **Profils de droits, clés API, connexion O365, couleurs de marque** : actions d'administration d'organisation, pas rattachées à un projet — capturables plus tard sous `team=None, project=None` si le besoin se confirme (déjà supporté par le modèle), pas fait dans cette passe.

## Statistiques/Dashboard personnalisable (implémenté — session du 2026-10-01)

**Statut : implémenté.** Remplace les anciens écrans Statistiques figés (onglet projet + écran global, sessions du 05/08/2026 et suivantes) par deux **canevas vierges** où chaque utilisateur compose son propre tableau de bord — widgets ajoutés/retirés/redimensionnés/réordonnés librement, disposition **propre à chaque utilisateur** (pas partagée par projet, pour suivre la personne d'un poste à l'autre — persistée côté backend, pas en `localStorage` comme `useColumnPreferences`).

### Modèle (`apps/dashboards`, nouvelle app — dépend de `common`/`projects`/`tasks`/`incidents`/`budgeting`/`documentation`)

Un seul modèle `DashboardWidget` (pas deux modèles jumeaux "défaut"/"personnalisé" — la position de grille/la portée/la visibilité sont des attributs communs, deux modèles obligeraient une requête UNION pour charger tout un dashboard). Champs clés : `owner`, `scope` (`projet`/`global`), `project` (nullable si `scope=global`), `widget_type` (`defaut`/`personnalise`), `metric_key`, `config` (JSON, widgets personnalisés), `visibility` (`individuel`/`groupe`), `x`/`y`/`w`/`h` (grille `react-grid-layout`, unités colonnes/lignes), `status` (`active`/`removed`, règle "aucune suppression physique").

### Deux types de widgets

1. **Par défaut** : catalogue de métriques déjà calculables (`apps/dashboards/catalog.py::DEFAULT_METRICS`), piochées sans configuration. Réutilise les fonctions de stats existantes (`_task_insights`, `get_project_user_stats`, `get_budget_summary_for_manager`...) et ajoute 7 nouveaux calculs qui n'existaient pas encore :
   - **Incidents** (`apps/incidents/services.py` — app qui n'avait **aucune** fonction de stats jusque-là) : `get_project_incident_insights`/`get_global_incident_stats` (MTTR, répartition statut/priorité, taux d'annulation).
   - **Tâches** (`apps/tasks/services.py::_task_insights`, étendue) : `cancellation_rate`, `backlog_age_buckets` (0-7j/8-14j/+14j), `active_tasks_by_assignee` (charge actuelle, pas seulement historique), `type_breakdown`.
   - **Documentation** (`apps/documentation/services.py::get_pending_doc_count`) : taille de la file "à documenter".
   - **Activité récente** : réutilise `apps.projects.services.get_project_history`/`get_scoped_history` (historique d'activité, session du 2026-09-29), tronqué aux 20 dernières entrées.
2. **Personnalisés** : constructeur générique **X/Y à choix contraints** — source (`tasks`/`incidents`/`budget`), agrégation (`count`/`sum`/`avg`), champ, regroupement (semaine/statut/priorité/type/assigné/catégorie). **Jamais de formule libre ni d'`eval`/templating côté serveur** — même doctrine de sécurité que `apps.communication.payload.AVAILABLE_FIELDS` : dictionnaires fixes (`_SOURCE_BASE_QS`/`_GROUP_BY_FIELD_PER_SOURCE`/`_AGG_FUNCS`) indexés par une valeur déjà validée contre le catalogue, jamais un `getattr` construit depuis une chaîne utilisateur brute. `validate_custom_config` revalide à la création **et** à chaque recalcul (le catalogue a pu changer entre-temps — un widget devenu invalide est marqué `restricted`, pas une 500). Point technique : `BudgetLine.amount` est une **propriété Python** (`quantity × unit_price`), pas un champ DB — le moteur l'annote via `ExpressionWrapper` avant d'agréger, jamais une référence directe.

### Visibilité "individuel" vs "groupe"

Certaines métriques/certains regroupements révèlent des données sur **d'autres personnes** (ex. répartition de charge par assigné, table par membre) — taguées `groupe`, réservées :
- **Portée projet** : chef de projet uniquement (`is_project_manager`).
- **Portée globale** : pas de "chef de projet" unique à cette échelle — un acteur peut poser un widget "groupe" global s'il dirige au moins un projet ou est admin d'organisation/plateforme, mais les données sont **automatiquement filtrées** aux seuls projets qu'il dirige réellement (`_group_scope_project_ids`, aligné sur `get_budget_summary_for_manager` — **pas d'extension aux admins de groupe**, décision explicite, contrairement à la cascade plus large de `get_scoped_history`).
- **Défense en profondeur** : la visibilité est revérifiée à chaque calcul (pas seulement à la création) — un widget "groupe" dont le propriétaire a perdu son rôle de chef de projet depuis devient `{"restricted": true}` au lieu de planter le reste du dashboard.
- **Garde-fou anti-contournement** : un widget personnalisé avec `group_by="assigné"` est **toujours** forcé en `groupe`, quelle que soit la visibilité demandée à la création — sinon un simple membre pourrait déclarer son propre widget "individuel" tout en affichant la répartition de charge de toute l'équipe.

### Endpoints (`/api/v1/dashboards/`)

| Méthode | Chemin | Rôle |
|---|---|---|
| `GET`/`POST` | `/projects/{id}/` | Dashboard complet du projet (disposition + données calculées, un seul appel) / création de widget |
| `GET`/`POST` | `/global/` | Idem, portée globale |
| `PATCH`/`DELETE` | `/widgets/{id}/` | Position (debounced côté frontend) / retrait (`status=removed`) — `owner=request.user` dans le queryset, 404 sur le widget d'un autre utilisateur, pas 403 |
| `GET` | `/catalog/?scope=...&project_id=...` | Catalogue filtré selon les droits de l'acteur sur cette portée |

**Optimisation N+1** : `get_dashboard` enveloppe le calcul de tous les widgets dans `prefetched_project_roles` (cache déjà existant, `apps.projects.services`) et précalcule `_group_scope_project_ids` **une seule fois** pour tout le dashboard (pas une fois par widget "groupe") — un dashboard à N widgets "groupe" ne coûte pas N vérifications de permission.

### Frontend (`frontend/src/features/dashboards/`)

- `DashboardGrid.tsx` : wrapper **`react-grid-layout`** (première dépendance de "moteur de grille" du projet — écart assumé avec la convention "tout fait main", confirmé par l'utilisateur ; `@dnd-kit/core` déjà présent ne couvre que le drag simple, pas le redimensionnement/réordonnancement libre). `onLayoutChange` **debounced (~500ms)** — la lib appelle ce callback à chaque pixel de glisser, jamais un PATCH par appel.
- `WidgetRenderer.tsx` : rendu générique piloté par `render_hint`, réutilise **tel quel** `StatCard`/`DonutChart`/`BarChart`/`AreaChart` (aucune nouvelle lib de graphique) — généralise le seam déjà présent dans les anciens widgets fixes (`PriorityBreakdownWidget` etc., **supprimés** dans cette passe, plus aucun appelant).
- `AddWidgetPanel.tsx` : bibliothèque de widgets par défaut + constructeur personnalisé en cascade (Combobox source → champ → agrégation → regroupement), même gabarit que l'éditeur de gabarit de payload Teams (`CommunicationTab.tsx`).
- Catalogue chargé depuis `GET /dashboards/catalog/` (pas dupliqué en dur côté frontend) — a une dimension de permission (métriques "groupe" filtrées selon l'acteur) qu'un fichier TS statique ne peut pas exprimer sans dupliquer la logique serveur.
- `StatsTab.tsx`/`GlobalStatsPage.tsx` : réduits à un wrapper fin (toolbar + `DashboardGrid` + `AddWidgetPanel`).

### Limites assumées

- Constructeur personnalisé à un seul niveau d'agrégation (pas de moyenne-de-sommes-par-groupe) — suffisant pour construire librement n'importe quelle métrique "X par Y" demandée, pas pour des ratios à deux niveaux.
- Pas de validation de taille de grille (un widget peut être redimensionné à une taille illisible) — non demandé, pas bloquant pour une v1 personnelle.
- Vérification UI réelle non faite en environnement de développement (pas d'accès navigateur) — `tsc`/`build`/`lint` et les tests backend (820 tests, tous verts) couvrent la logique, pas le rendu visuel.

## Serveur MCP — connecteur Claude (session du 2026-11-02)

Nouvelle app `apps/mcp` (label `awtodo_mcp`, dépend de tout via l'API, rien ne dépend d'elle — même position qu'`integrations`). Permet d'ajouter Awtodo comme **connecteur personnalisé dans claude.ai** (web/mobile) : Claude agit **au nom de la personne connectée, avec exactement ses droits**.

**Cadrage (`AskUserQuestion`)** : client claude.ai (donc serveur distant + OAuth, pas de serveur local Claude Desktop) ; portée « tout ce que l'API permet » ; code dans une app Django.

### Transport
- `POST /mcp` — JSON-RPC MCP, transport « Streamable HTTP » **sans état**, réponses JSON directes (pas de SSE, `GET`/`DELETE` → 405). Méthodes : `initialize`, `ping`, `tools/list`, `tools/call` ; les notifications répondent 202. Versions de protocole acceptées : 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05.
- **Protocole écrit à la main** (`apps/mcp/protocol.py`), pas le SDK Python `mcp` : celui-ci est bâti sur ASGI/Starlette alors qu'Awtodo tourne en WSGI (gunicorn).

### Outils (4, génériques)
| Outil | Rôle |
|---|---|
| `awtodo_whoami` | `GET accounts/me/` |
| `awtodo_list_endpoints` | catalogue dérivé du schéma OpenAPI drf-spectacular (`catalog.py`, calculé une fois par processus) — par domaine (`area`) ou mot-clé (`search`) |
| `awtodo_api_read` | `GET` sur `/api/v1/<path>` (annoté `readOnlyHint`) |
| `awtodo_api_write` | `POST/PUT/PATCH/DELETE` (annoté `destructiveHint`) — claude.ai peut demander confirmation pour celui-ci seulement |

Un outil par endpoint (~170) aurait noyé Claude. **Exécution en interne** (`dispatch.py`) : l'appel est résolu par `django.urls.resolve` et passe par la **vraie vue DRF** (`APIRequestFactory` + `force_authenticate`) — scoping, permissions par objet, serializers, services et signaux s'appliquent tels quels, aucune règle dupliquée. Réponse tronquée au-delà de 60 000 caractères (invite à filtrer). **Endpoints refusés** (`DENIED_PREFIXES`) : `accounts/login/`, `accounts/me/change-password/`, `accounts/password-reset/`, `integrations/api-keys/` (une clé en clair finirait dans l'historique de la conversation).

### OAuth 2.1 — django-oauth-toolkit 3.4.1 (nouvelle dépendance)
- Métadonnées : `/.well-known/oauth-protected-resource/mcp` (RFC 9728) et `/.well-known/oauth-authorization-server` (RFC 8414). Un `401` sur `/mcp` renvoie `WWW-Authenticate: Bearer resource_metadata="…"`.
- Endpoints : `/o/authorize/`, `/o/token/`, `/o/revoke_token/`, `/o/register/` (enregistrement dynamique RFC 7591), `/o/register/<client_id>/` (RFC 7592, **GET/DELETE seulement**).
- **Enregistrement dynamique ouvert sans compte mais limité** aux URL de retour de `MCP_OAUTH_ALLOWED_REDIRECT_URIS` (défaut : `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback` ; surchargeable par variable d'env) — `AllowlistedRedirectDCRPermission`. Sinon n'importe qui pourrait enregistrer un client pointant chez lui et récupérer un code d'autorisation via un lien envoyé à un collègue. Le PUT RFC 7592 est retiré pour la même raison.
- PKCE obligatoire, S256 uniquement ; grant types `authorization_code` + `refresh_token` ; scope unique `mcp` ; jeton d'accès 1 h, refresh 30 jours (rotation).
- **Connexion** : page Django `/o/login/` (`LOGIN_URL`), identifiant + mot de passe via `authenticate_user` — le frontend React s'authentifie en JWT, mais l'écran d'autorisation du toolkit attend une session Django. Session limitée à 15 min. Comptes de service refusés.
  - **Connexion Microsoft (session du 2026-11-20)** : bouton « Se connecter avec Microsoft » sur la même page, affiché seulement si le SSO est configuré. `GET /o/sso/microsoft/` redirige vers Entra (flux `id_token` + `response_mode=form_post`, même application Entra que le SSO de l'application, **plateforme Web** avec l'URI `https://awtodo.reparstores.com/o/sso/microsoft/callback/` et « Jetons d'ID » cochée — aucun secret). `POST /o/sso/microsoft/callback/` vérifie le jeton (`verify_microsoft_id_token` + `nonce`), résout le compte par `login_with_microsoft` (mêmes règles : créé d'office, lié par email, désactivé refusé), ouvre la session Django et reprend l'écran de consentement. Microsoft renvoie le jeton par un POST venu de son domaine, sans le cookie de session (SameSite=Lax) : la page de retour et le nonce voyagent **signés** dans `state` (10 min), et un cookie `mcp_sso_nonce` (SameSite=None) lie le parcours au navigateur qui l'a lancé. La connexion par mot de passe reste disponible.
- **Consentement** : gabarit `oauth2_provider/authorize.html` remplacé (`apps/mcp/templates/`), CSP de la page élargie à `form-action` claude.ai/claude.com (Chrome applique `form-action` à la redirection qui suit l'envoi du formulaire ; la CSP globale s'arrête à `'self'`).
- Un compte désactivé (`account_status != "active"` ou `is_active=False`) perd l'accès immédiatement, même avec un jeton encore valide.
- Les tables du toolkit (applications, jetons) ne suivent pas la règle « aucune suppression physique » : ce ne sont pas des entités métier, le toolkit supprime les jetons expirés/révoqués.

### Dépendances
`django-oauth-toolkit==3.4.1` ; `jwcrypto==1.5.6` et `cryptography>=44,<46` épinglés — `jwcrypto>=1.6` exige `cryptography>=49`, incompatible avec `msal` (synchro Outlook, `<46`).

### Ajouter le connecteur dans claude.ai
Paramètres → Connecteurs → Ajouter un connecteur personnalisé → URL `https://<domaine-awtodo>/mcp` (ex. `https://awtodo.onrender.com/mcp`). claude.ai s'enregistre seul, ouvre la page de connexion Awtodo puis l'écran de consentement. Nécessite un déploiement HTTPS joignable depuis Internet (Render actuel), pas un `localhost`.
