export type OrganisationRole = "admin" | "chef_de_projet" | "membre";

export interface User {
  id: string;
  username: string;
  first_name: string;
  last_name: string;
  email: string;
  teams: string[];
  organisation: string;
  organisation_role: OrganisationRole;
  organisation_role_display: string;
  is_platform_admin: boolean;
  account_type: "interne" | "externe";
  account_type_display: string;
  account_status: "pending" | "active" | "desactive";
  account_status_display: string;
  /** Vide = pas de choix, repli sur l'accent thémé (frontend). */
  planning_color: string;
}

// `User` + préférences strictement personnelles — renvoyé uniquement par
// `/accounts/me/` et les deux endpoints de l'écran Paramètres (jamais nested
// ailleurs, voir `MeSerializer` côté backend : pas la peine de le savoir
// pour un autre utilisateur).
export interface Me extends User {
  email_notifications_enabled: boolean;
  /** Synchronisation Outlook, sens unique Awtodo → Outlook (session du
   * 2026-09-22/23) — câblée réellement (événements, participants,
   * créneaux, occurrences uniques). */
  outlook_calendar_sync_enabled: boolean;
  /** Capacités effectives via profils de droits personnalisés (session du
   * 2026-09-28) — additives à `organisation_role`/`is_platform_admin`, pas
   * un remplacement. Combiner avec `isOrgAdmin` pour la visibilité d'un
   * écran d'administration (ex. `isOrgAdmin || capabilities.includes("manage_integrations")`). */
  capabilities: PermissionCapabilityKey[];
}

// Profils de droits personnalisés, portée organisation (session du
// 2026-09-28) — couche additive aux rôles existants (organisation_role,
// ProjectMembership, TeamMembership), jamais un remplacement. Seul un admin
// d'organisation peut créer/modifier/assigner un profil.
export type PermissionCapabilityKey =
  | "manage_members"
  | "manage_groups"
  | "manage_invitations"
  | "manage_branding"
  | "manage_integrations"
  | "manage_task_types";

export interface PermissionProfile {
  id: string;
  name: string;
  capabilities: PermissionCapabilityKey[];
  status: "active" | "archived";
  assigned_users: { id: string; username: string; first_name: string; last_name: string }[];
}

// Couleurs de marque de l'organisation (session du 2026-09-28, Administration
// > Marque) — remplace l'ancienne préférence d'accent par utilisateur. Vide =
// habillage Awtodo par défaut. Voir frontend/src/theme/brandColors.ts.
export interface OrganisationBranding {
  brand_primary_color: string;
  brand_secondary_color: string;
}

// Connexion par mot de passe — voir docs/organisation-et-comptes.md >
// "Comptes et invitations" > authentification, session du 2026-08-06.
// `user` est en réalité un `Me` (LoginView renvoie `MeSerializer(user).data`,
// même chose que `GET /accounts/me/`) — typé comme tel depuis la session du
// 2026-09-23.
export interface LoginResponse {
  access: string;
  refresh: string;
  user: Me;
}

export interface Invitation {
  id: string;
  email: string;
  user: User;
  organisation: string;
  organisation_name: string;
  team: string | null;
  project: string | null;
  invited_by: User;
  token: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  status_display: string;
  created_at: string;
  accepted_at: string | null;
}

export interface PasswordResetToken {
  id: string;
  status: "pending" | "used" | "expired";
  status_display: string;
  is_expired: boolean;
}

export interface Organisation {
  id: string;
  name: string;
  created_at: string;
}

export type TeamMembershipRole = "membre" | "administrateur";

export interface TeamMembership {
  id: string;
  user: User;
  role: TeamMembershipRole;
  role_display: string;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  organisation: string;
  created_by: string | null;
  // Liste plate — utilisée pour peupler des sélecteurs ailleurs (création de
  // projet, admin d'un projet). Pour le rôle par membre, voir `memberships`.
  members: User[];
  memberships: TeamMembership[];
  // Créateur du groupe, admin d'organisation/de plateforme, OU un membre
  // promu `role="administrateur"` sur CE groupe (session du 2026-09-16) —
  // voir docs/organisation-et-comptes.md > "Groupes" > administration.
  can_manage: boolean;
}

export type ProjectRole = "chef_de_projet" | "membre" | "lecteur";

export interface ProjectMembership {
  id: string;
  user: User;
  role: ProjectRole;
  role_display: string;
}

// Voir CLAUDE.md > "Permissions API — flags calculés" : une seule source de
// vérité pour ces règles (apps/*/services.py côté backend) — le frontend ne
// recalcule jamais lui-même une condition de rôle/statut, il lit ces flags.
export interface ProjectPermissions {
  // `false` pour un membre `lecteur` — le frontend s'en sert pour masquer les
  // onglets Budget/Incidents/Planning/Statistiques et toutes les affordances
  // de création/édition.
  can_contribute: boolean;
  can_edit_spec: boolean;
  can_edit_notepad: boolean;
  can_manage_members: boolean;
  // Modifier nom/description/échéance/priorité/phase (onglet Administration).
  can_edit_details: boolean;
  can_convert_to_collaborative: boolean;
  can_close: boolean;
  can_reopen: boolean;
  can_create_version: boolean;
  can_manage_budget: boolean;
  can_edit_documentation: boolean;
  can_manage_project_communication: boolean;
  can_send_project_communication: boolean;
  // Canaux au niveau groupe (session du 2026-10-07) — vrai si l'acteur est
  // chef de projet d'UN projet du groupe (pas forcément de celui-ci), faux
  // si le projet n'a pas de groupe (individuel).
  can_manage_team_communication: boolean;
  // Historique d'activité (session du 2026-09-29) — réservé au chef de
  // projet, pas les membres/lecteurs.
  can_view_history: boolean;
  // Fiches d'évaluation (session du 2026-11-13) : gestion par le chef de
  // projet, consultation aussi par les admins du groupe et de l'organisation.
  can_manage_evaluations: boolean;
  can_view_evaluations: boolean;
}

// --- Communication de projet (onglet hub) --------------------------------
// Voir docs/modeles-et-api.md > "Module Communication". Canaux Teams
// uniquement (mail abandonné, session du 2026-09-28) — envoi réel via un
// flow Power Automate déclenché sur `teams_webhook_url`.

export interface O365Connection {
  tenant_id: string;
  client_id: string;
  has_client_secret: boolean;
  is_enabled: boolean;
  is_configured: boolean;
}

// Clé API machine-à-machine (session du 2026-09-25, voir apps.integrations)
// — la valeur en clair (`key`) n'existe que sur la réponse de génération,
// jamais dans un listing.
export interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
}

export interface ApiKeyCreated extends ApiKey {
  key: string;
}

// Gabarit de payload personnalisable (session du 2026-09-28) — objet plat
// {clé: "{{espace.champ}}" | valeur littérale}, résolu côté backend
// (apps.communication.payload). Vide = payload par défaut.
export type CommunicationPayloadTemplate = Record<string, string | number | boolean>;

export interface CommunicationChannel {
  id: string;
  // "team" = hérité du groupe (visible par tous ses projets, session du
  // 2026-10-07) ; "project" = propre à ce seul projet.
  scope: "team" | "project";
  label: string;
  teams_channel_id: string;
  teams_channel_name: string;
  teams_webhook_url: string;
  payload_template: CommunicationPayloadTemplate;
  notify_incident_created: boolean;
  status: "active" | "archived";
}

export interface CommunicationDelivery {
  id: string;
  channel: string;
  channel_label: string;
  status: "en_attente" | "envoye" | "echec";
  status_display: string;
  response_detail: string;
  responded_at: string | null;
}

export interface CommunicationMessage {
  id: string;
  subject: string;
  body: string;
  trigger: "manuel" | "incident_cree";
  trigger_display: string;
  status: "en_attente" | "envoye" | "echec";
  status_display: string;
  created_by: User | null;
  deliveries: CommunicationDelivery[];
  task: string | null;
  task_title: string | null;
  incident: string | null;
  incident_title: string | null;
  created_at: string;
  sent_at: string | null;
}

// --- Documentation de projet (onglet hub + page publique) -----------------
// Voir docs/modeles-et-api.md > "Documentation de projet".

export type DocStatus = "brouillon" | "publie" | "archive";
export type DocEntryKind = "fonctionnalite" | "resolution";
// Deux arbres de pages distincts sur la page publique (session du
// 2026-10-06) — voir DocPage.SECTION_CHOICES côté backend.
export type DocPageSection = "documentation" | "support";

// Pièces jointes des pages "Support d'utilisation" (session du 2026-11-05).
export interface DocAttachment {
  id: string;
  filename: string;
  content_type: string;
  size: number;
  created_at: string;
}

export type DocThemeZone = "background" | "content" | "sidebar" | "tabs" | "header" | "footer";
// `<zone>` : fond, `<zone>_text` : texte (absent = calculé selon le fond).
export type DocThemeColors = Partial<Record<DocThemeZone | `${DocThemeZone}_text`, string>>;

export interface DocPage {
  id: string;
  parent_id: string | null;
  title: string;
  slug: string;
  content: string;
  order: number;
  section: DocPageSection;
  status: DocStatus;
  status_display: string;
  created_at: string;
  updated_at: string;
  attachments: DocAttachment[];
  children: DocPage[];
}

// "contributeurs" : fiche unique auto-générée (session du 2026-09-23), pas
// une file "à documenter" comme les deux autres — voir DocumentationTab.
export type DocEntryFullKind = DocEntryKind | "contributeurs";

export interface ContributorRow {
  name: string;
  role: string;
}

export interface DocEntry {
  id: string;
  kind: DocEntryFullKind;
  title: string;
  description: string;
  order: number;
  source: string;
  source_task_id: string | null;
  source_incident_id: string | null;
  version_id: string | null;
  version_label: string | null;
  status: DocStatus;
  status_display: string;
  created_at: string;
  updated_at: string;
  // Non-null uniquement sur la fiche "contributeurs" personnalisée à la
  // main (session du 2026-10-06) — null = contenu auto-généré (`description`
  // tient alors le Markdown rendu).
  contributor_rows: ContributorRow[] | null;
}

export interface PendingDocEntry {
  id: string;
  kind: DocEntryKind;
  source_label: string;
  source_title: string;
  created_at: string;
}

export interface DocSpace {
  id: string;
  is_public: boolean;
  public_token: string | null;
  public_url: string | null;
  custom_slug: string;
  accent_color: string;
  header_content: string;
  footer_content: string;
  theme_colors: DocThemeColors;
  show_powered_by: boolean;
}

export interface DocumentationBundle {
  space: DocSpace;
  pages: DocPage[];
  // Arbre "Support d'utilisation" (session du 2026-10-06), indépendant de
  // `pages` ("Documentation") — même forme, même composant de page côté UI.
  support_pages: DocPage[];
  features: DocEntry[];
  resolutions: DocEntry[];
  contributors: DocEntry[];
  pending_features: PendingDocEntry[];
  pending_resolutions: PendingDocEntry[];
}

export interface PublicDocsNode {
  id: string;
  title: string;
  slug: string;
  content: string;
  attachments: DocAttachment[];
  children: PublicDocsNode[];
}

export interface PublicDocsEntry {
  id: string;
  title: string;
  description: string;
  created_at: string;
  version_label: string | null;
  contributor_rows: ContributorRow[] | null;
}

export interface PublicDocs {
  project_name: string;
  pages: PublicDocsNode[];
  support_pages: PublicDocsNode[];
  features: PublicDocsEntry[];
  resolutions: PublicDocsEntry[];
  contributors: PublicDocsEntry[];
  accent_color: string;
  header_content: string;
  footer_content: string;
  theme_colors: DocThemeColors;
  show_powered_by: boolean;
}

export type ProjectStatus = "actif" | "cloture";

export type ProjectPhase = "a_l_etude" | "en_ecriture" | "developpement" | "livraison";

export interface Project {
  id: string;
  name: string;
  description: string;
  project_type: "individuel" | "collaboratif";
  project_type_display: string;
  status: ProjectStatus;
  status_display: string;
  // Phase d'avancement, distincte du statut actif/clôturé (session du 2026-11-03).
  phase: ProjectPhase | null;
  phase_display: string | null;
  // Catégorisation pour la feuille de route (session du 2026-11-14), "" / [] = non renseigné.
  domain: string;
  services: string[];
  // Clé d'image de la bibliothèque (`lib/projectCovers.ts`), "" = monogramme.
  cover_image: string;
  // Version de l'image importée (`cover_image === "upload"`), clé de cache.
  cover_updated_at: string | null;
  deadline: string | null;
  // Début réel du projet et de sa première phase (session du 2026-12-01), `null` = date de création.
  start_date: string | null;
  already_in_production: boolean;
  priority: "basse" | "moyenne" | "haute" | "critique" | null;
  priority_display: string | null;
  team: string | null;
  team_name: string | null;
  tasks_total: number;
  tasks_done: number;
  notepad_content: string;
  notepad_updated_at: string | null;
  members: ProjectMembership[];
  permissions: ProjectPermissions;
  current_version_id: string | null;
  // Phases personnalisées (session du 2026-11-16) : début calculé, échéance saisie.
  phases: ProjectPhasePeriod[];
  current_phase: ProjectPhasePeriod | null;
  /** Jalons (dates clés), par date (session du 2026-12-01). */
  milestones: ProjectMilestone[];
  created_at: string;
}

export interface ProjectMilestone {
  id: string;
  name: string;
  date: string;
}

export interface ProjectPhasePeriod {
  id: string;
  name: string;
  start_date: string;
  due_date: string;
}

// Cahier des charges — voir docs/modeles-et-api.md > "Projets — Hub complet"
// > "Cahier des charges" : 12 sous-sections fixes, `is_active` = cochée dans
// le sommaire, toujours renvoyées même si jamais éditées (content: "").
export type SpecSectionKey =
  | "contexte"
  | "objectifs"
  | "besoin"
  | "perimetre"
  | "exigences_fonctionnelles"
  | "exigences_techniques"
  | "contraintes"
  | "livrables"
  | "planning"
  | "budget"
  | "organisation"
  | "annexes";

export interface SpecSection {
  section_key: SpecSectionKey;
  label: string;
  is_active: boolean;
  content: string;
  updated_at: string | null;
}

// Voir docs/modeles-et-api.md > "ProjectVersion".
export interface ProjectVersion {
  id: string;
  project: string;
  label: string;
  is_current: boolean;
  created_at: string;
  created_by: User | null;
}

export interface TaskPermissions {
  can_rename: boolean;
  can_edit_description: boolean;
  can_edit_deadline: boolean;
  can_edit_type: boolean;
  can_edit_priority: boolean;
  can_comment: boolean;
  can_validate: boolean;
  can_reject: boolean;
  can_cancel: boolean;
  can_reactivate: boolean;
  can_claim: boolean;
  can_assign: boolean;
  can_start: boolean;
  can_complete: boolean;
}

export interface Task {
  id: string;
  /** `null` = tâche personnelle (session du 2026-10-19) : privée à son
   * créateur, assignée à lui, types par défaut uniquement. */
  project: string | null;
  project_name: string | null;
  version: string | null;
  version_label: string | null;
  title: string;
  description: string;
  /** Clé d'un `TaskType` de la portée du projet (groupe, sinon projet) —
   * personnalisable depuis le 2026-10-09, plus une liste figée. */
  task_type: string;
  task_type_display: string;
  task_type_icon: TaskTypeIcon;
  priority: "basse" | "moyenne" | "haute" | "critique";
  priority_display: string;
  deadline: string | null;
  assignee: User | null;
  time_spent: string | null;
  estimated_hours: string | null;
  origin: "manuelle" | "api";
  external_reference_id: string | null;
  status: "en_attente_validation" | "disponible" | "assignee" | "en_cours" | "rejetee" | "archivee" | "annulee";
  status_display: string;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
  permissions: TaskPermissions;
}

// Types de tâche personnalisables (session du 2026-10-09) — portée groupe,
// ou projet sans groupe. Miroir de `apps.tasks.models.TaskType.ICON_CHOICES`.
export type TaskTypeIcon =
  | "wrench"
  | "circle_plus"
  | "trending_up"
  | "flask"
  | "rocket"
  | "code"
  | "lightbulb"
  | "book"
  | "search"
  | "bug"
  | "file"
  | "users"
  | "shield"
  | "tag";

export interface TaskType {
  id: string;
  key: string;
  label: string;
  icon: TaskTypeIcon;
  status: "active" | "archived";
  position: number;
}

export interface TaskTypeList {
  scope: { kind: "team" | "project"; id: string; name: string };
  can_manage: boolean;
  types: TaskType[];
}

export interface TaskComment {
  id: string;
  author: User;
  content: string;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor: User | null;
  verb: string;
  field_name: string;
  old_value: string;
  new_value: string;
  created_at: string;
}

// Vue enrichie de l'historique d'un projet (session du 2026-09-29) — voir
// docs/modeles-et-api.md > "Historique d'activité".
export interface ProjectHistoryEntry extends AuditLogEntry {
  entity_type: string;
  project: string | null;
  project_name: string | null;
  team_name: string | null;
}

export interface TaskDetail extends Task {
  comments: TaskComment[];
  audit_log: AuditLogEntry[];
}

export interface IncidentPermissions {
  can_start: boolean;
  can_resolve: boolean;
  can_archive: boolean;
  can_cancel: boolean;
  can_comment: boolean;
  can_assign_project: boolean;
  can_reassign_team: boolean;
  can_edit_description: boolean;
}

export interface Incident {
  id: string;
  project: string | null;
  team: string | null;
  team_name: string | null;
  title: string;
  description: string;
  priority: "basse" | "moyenne" | "haute" | "critique";
  priority_display: string;
  status: "signale" | "en_cours" | "resolu" | "archive" | "annule";
  status_display: string;
  external_reference_id: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  /** Auteur du signalement transmis par l'outil de ticketing (vide sinon). */
  author_name: string;
  author_email: string;
  /** Renseignés à la résolution (pop-up), vides tant que l'incident n'est
   * pas passé par "resolu" — même patron que `Task.time_spent`. */
  resolution_comment: string;
  cancellation_reason: string;
  time_spent: string | null;
  created_at: string;
  permissions: IncidentPermissions;
}

export interface IncidentComment {
  id: string;
  author: User;
  content: string;
  created_at: string;
}

export interface IncidentDetail extends Incident {
  comments: IncidentComment[];
  audit_log: AuditLogEntry[];
}

// Voir docs/modeles-et-api.md > "Statistiques".
export interface ProjectUserStats {
  user: User;
  tasks_done: number;
  tasks_in_progress: number;
  hours_spent: string;
}

export interface CompletionTrendPoint {
  week_start: string;
  count: number;
}

// Widgets étendus (délais/heures/échéances/personnes sollicitées/tendance
// hebdomadaire) — sortie de `apps.tasks.services._task_insights`, partagée
// par l'onglet projet (`TaskInsights`) et l'écran global (`GlobalTaskStats`,
// qui l'étend).
export interface TaskInsights {
  hours_total: string;
  estimated_hours_total: string;
  avg_lead_time_days: number | null;
  tasks_on_time: number;
  tasks_late: number;
  tasks_over_estimate: number;
  tasks_under_estimate: number;
  contributors_count: number;
  priority_breakdown: Record<string, number>;
  completion_trend: CompletionTrendPoint[];
}

export interface GlobalTaskStats extends TaskInsights {
  projects_total: number;
  projects_active: number;
  projects_closed: number;
  tasks_done: number;
  tasks_in_progress: number;
}

// Voir docs/modeles-et-api.md > "Budgétisation".
export type BudgetCategory = "opex" | "capex";

export interface BudgetLine {
  id: string;
  project: string;
  category: BudgetCategory;
  category_display: string;
  label: string;
  quantity: number;
  unit_price: string;
  amount: string;
  created_at: string;
  created_by: User | null;
}

export interface BudgetSummaryRow {
  project_id: string;
  project_name: string;
  opex_total: string;
  capex_total: string;
}

// Dashboard personnalisable (session du 2026-10-01) — remplace les anciens
// écrans Statistiques figés. Voir docs/modeles-et-api.md >
// "Statistiques/Dashboard personnalisable" et apps/dashboards/catalog.py
// (source de vérité du catalogue, ce fichier n'en garde qu'une copie des
// formes de réponse, pas les règles de permission).
export type DashboardScope = "projet" | "global";
export type DashboardWidgetType = "defaut" | "personnalise";
export type DashboardVisibility = "individuel" | "groupe";
export type DashboardRenderHint = "stat_card" | "donut" | "bar" | "area" | "table" | "feed";
export type DashboardAggregation = "count" | "sum" | "avg";

export interface CustomWidgetConfig {
  source: string;
  aggregation: DashboardAggregation;
  field: string | null;
  group_by: string;
}

// Les trois formes possibles de `data`, distinguées par `type` — contrat
// unique qu'un widget soit "par défaut" ou "personnalisé" (voir
// apps.dashboards.services._normalize_default_data/compute_custom_widget).
export interface DashboardScalarData {
  type: "scalar";
  value: number;
  restricted?: undefined;
}
export interface DashboardSeriesData {
  type: "series";
  data: { label: string; value: number }[];
  restricted?: undefined;
}
export interface DashboardTableData {
  type: "table";
  rows: Record<string, string | number>[];
  restricted?: undefined;
}
export interface DashboardFeedData {
  type: "feed";
  items: { created_at: string; actor: string; verb: string; description: string }[];
  restricted?: undefined;
}
export interface DashboardRestrictedData {
  restricted: true;
  reason?: string;
}
export type DashboardWidgetData =
  | DashboardScalarData
  | DashboardSeriesData
  | DashboardTableData
  | DashboardFeedData
  | DashboardRestrictedData;

export interface DashboardWidgetDTO {
  id: string;
  widget_type: DashboardWidgetType;
  metric_key: string;
  config: CustomWidgetConfig | null;
  visibility: DashboardVisibility;
  title: string;
  render_hint: DashboardRenderHint;
  x: number;
  y: number;
  w: number;
  h: number;
  data: DashboardWidgetData;
}

export interface DashboardResponse {
  widgets: DashboardWidgetDTO[];
}

export interface DashboardWidgetCreatePayload {
  widget_type: DashboardWidgetType;
  metric_key?: string;
  config?: CustomWidgetConfig | Record<string, never>;
  visibility?: DashboardVisibility;
  title?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  [key: string]: unknown;
}

export interface DashboardDefaultMetricInfo {
  label: string;
  visibility: DashboardVisibility;
  render_hint: DashboardRenderHint;
}

export interface DashboardCustomSourceInfo {
  label: string;
  scope: DashboardScope[];
  aggregatable_fields: Record<string, string>;
  group_by: Record<string, string>;
}

export interface DashboardCatalog {
  default_metrics: Record<string, DashboardDefaultMetricInfo>;
  custom_sources: Record<string, DashboardCustomSourceInfo>;
  aggregations: Record<DashboardAggregation, string>;
  can_add_group_widgets: boolean;
}

export interface Notification {
  id: string;
  verb: "task_assigned" | "task_commented" | "incident_commented" | "event_invited";
  message: string;
  task: string | null;
  incident: string | null;
  event: string | null;
  is_read: boolean;
  created_at: string;
}

// --- Planning / calendrier -----------------------------------------------
// Voir docs/modeles-et-api.md > "Module Planning".

export interface CalendarUser {
  id: string;
  username: string;
  first_name: string;
  last_name: string;
}

export interface EventParticipant {
  id: string;
  user: CalendarUser;
  response: "invite" | "accepte" | "refuse";
  response_display: string;
}

export interface CalendarEventPermissions {
  can_edit: boolean;
  can_manage_participants: boolean;
}

/** Occurrence concrète d'un événement (une série récurrente en produit
 * plusieurs sur une fenêtre donnée). */
export interface CalendarEventOccurrence {
  type: "event";
  id: string;
  occurrence_start: string;
  start: string;
  end: string;
  all_day: boolean;
  title: string;
  description: string;
  location: string;
  status: "confirme" | "annule";
  recurrence_rule: string;
  is_recurring: boolean;
  /** Cette occurrence précise a été modifiée individuellement (session du
   * 2026-09-23, RECURRENCE-ID) — distinct de `is_recurring`, qui reste vrai
   * pour toutes les occurrences de la série. */
  is_overridden: boolean;
  owner: CalendarUser;
  is_owner: boolean;
  read_only: boolean;
  participants: EventParticipant[];
  my_response: "invite" | "accepte" | "refuse" | null;
  permissions: CalendarEventPermissions;
}

export interface CalendarEventDetail {
  id: string;
  title: string;
  description: string;
  location: string;
  start: string;
  end: string;
  all_day: boolean;
  recurrence_rule: string;
  is_recurring: boolean;
  status: "confirme" | "annule";
  status_display: string;
  owner: CalendarUser;
  is_owner: boolean;
  participants: EventParticipant[];
  permissions: CalendarEventPermissions;
  audit_log: {
    field_name: string;
    old_value: string;
    new_value: string;
    actor: CalendarUser | null;
    created_at: string;
  }[];
}

export interface ScheduledBlock {
  type: "block";
  id: string;
  start: string;
  end: string;
  status: "planifie" | "annule";
  title: string;
  task: {
    id: string;
    title: string;
    status: string;
    status_display: string;
    priority: string;
    project_id: string;
    project_name: string;
  } | null;
  incident: {
    id: string;
    title: string;
    status: string;
    status_display: string;
    priority: string;
    project_id: string | null;
  } | null;
}

export interface CalendarBundle {
  window_start: string;
  window_end: string;
  events: CalendarEventOccurrence[];
  blocks: ScheduledBlock[];
  shared: {
    owner: CalendarUser;
    share_id: string;
    occurrences: CalendarEventOccurrence[];
    blocks: ScheduledBlock[];
  }[];
  /** Rendez-vous Outlook de l'utilisateur, lecture seule — présent seulement
   * si demandé (`outlook: true`). `disabled` = synchro non activée. */
  outlook?: { status: "ok" | "disabled" | "error"; items: OutlookBusySlot[] };
}

export interface OutlookBusySlot {
  id: string;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
}

export interface CalendarShare {
  id: string;
  owner: CalendarUser;
  grantee: CalendarUser;
  /** Droit additionnel, optionnel : le bénéficiaire peut modifier les
   * horaires de travail du propriétaire (voir docs/organisation-et-comptes.md
   * > "Personnalisation du planning" > délégation). */
  can_manage_work_hours: boolean;
  created_at: string;
}

export interface CalendarShareList {
  granted: CalendarShare[];
  received: CalendarShare[];
}

// Horaires de travail — session du 2026-09-18. Modèle hebdomadaire récurrent
// (7 jours) + exceptions ponctuelles par semaine calendaire. Voir
// docs/organisation-et-comptes.md > "Personnalisation du planning".
export interface WorkingHoursDay {
  weekday: number; // 0 = lundi .. 6 = dimanche
  weekday_display: string;
  enabled: boolean;
  /** Format "HH:MM". */
  start: string;
  end: string;
}

export interface WorkingHoursSchedule {
  is_override: boolean;
  /** Lundi de la semaine visée, "YYYY-MM-DD" — présent seulement si demandé. */
  week_start: string | null;
  days: WorkingHoursDay[];
}

// --- Fiches projets (2026-12-07, ex-fiches d'évaluation du 2026-11-13) ----
// Voir docs/modeles-et-api.md > "Fiches projets". Une section combine la
// phase (besoin, développement, satisfaction) et qui la remplit.

export type EvaluationSection =
  | "besoin_metier"
  | "besoin_projet"
  | "developpement"
  | "satisfaction_metier"
  | "satisfaction_projet";
export type EvaluationAnswerType =
  | "note_5"
  | "nps_10"
  | "oui_non"
  | "choix_unique"
  | "choix_multiple"
  | "texte_court"
  | "texte_long";
export type EvaluationAnswerValue = number | string | string[] | null;

export interface EvaluationQuestion {
  id: string;
  section: EvaluationSection;
  label: string;
  help_text: string;
  answer_type: EvaluationAnswerType;
  options: string[];
  required: boolean;
  position: number;
  condition_on: string | null;
  condition_values: string[];
  status: "active" | "archived";
  /** Questions de fiche seulement : copie d'une question du catalogue. */
  is_generic?: boolean;
}

export interface EvaluationQuestionInput {
  section: EvaluationSection;
  label: string;
  help_text?: string;
  answer_type: EvaluationAnswerType;
  options?: string[];
  required?: boolean;
  condition_on?: string | null;
  condition_values?: string[];
}

export type EvaluationSheetStatus =
  | "soumise"
  | "en_developpement"
  | "en_satisfaction"
  | "cloturee"
  | "rejetee"
  | "archivee";

export interface EvaluationSheetSummary {
  id: string;
  project: string | null;
  project_name: string;
  team: string | null;
  team_name: string;
  title: string;
  client_intro: string;
  status: EvaluationSheetStatus;
  status_label: string;
  rejection_reason: string;
  submitted_by_name: string;
  submitted_by_email: string;
  created_at: string;
  updated_at: string;
  opened_at: string | null;
  closed_at: string | null;
  response_count: number;
  public_path: string | null;
}

export interface EvaluationSheetDetail extends EvaluationSheetSummary {
  questions: EvaluationQuestion[];
  /** Besoin exprimé par le métier à l'envoi ; `null` pour une fiche créée dans Awtodo. */
  need: {
    respondent_name: string;
    respondent_email: string;
    created_at: string;
    answers: Record<string, EvaluationAnswerValue>;
  } | null;
  internal: {
    answers: Record<string, EvaluationAnswerValue>;
    updated_at: string | null;
    updated_by: string | null;
  };
  permissions: { can_manage: boolean };
}

export type EvaluationSummary =
  | { kind: "note"; count: number; average: number | null; distribution: Record<string, number> }
  | {
      kind: "nps";
      count: number;
      score: number | null;
      promoters: number;
      passives: number;
      detractors: number;
      distribution: Record<string, number>;
    }
  | { kind: "yes_no"; count: number; yes: number; no: number; yes_rate: number | null }
  | { kind: "choices"; count: number; counts: Record<string, number> }
  | { kind: "text"; count: number; values: string[] };

export interface EvaluationResults {
  response_count: number;
  client: { question_id: string; summary: EvaluationSummary }[];
  besoin: { question_id: string; value: EvaluationAnswerValue }[];
  interne: { question_id: string; value: EvaluationAnswerValue }[];
}

export interface EvaluationClientResponse {
  id: string;
  phase: "besoin" | "satisfaction";
  respondent_name: string;
  respondent_email: string;
  created_at: string;
  updated_at: string;
  status: "retenue" | "ecartee";
  answers: Record<string, EvaluationAnswerValue>;
}

export interface EvaluationCatalog {
  scope: { kind: "team" | "project"; id: string; name: string };
  can_manage: boolean;
  questions: EvaluationQuestion[];
}

/** Formulaire de satisfaction du métier. `answers` : sa réponse déjà donnée. */
export interface PublicEvaluation {
  closed: boolean;
  title: string;
  project_name: string;
  client_intro?: string;
  questions?: EvaluationQuestion[];
  answers?: Record<string, EvaluationAnswerValue>;
}

export interface PublicNeedForm {
  teams: { id: string; name: string }[];
  questions: EvaluationQuestion[];
}

export interface MyProjectSheet {
  id: string;
  title: string;
  status: EvaluationSheetStatus;
  status_label: string;
  team_name: string;
  project_name: string;
  created_at: string;
  rejection_reason: string;
  satisfaction_path: string | null;
}

export interface SheetTeam {
  id: string;
  name: string;
  can_manage_catalog: boolean;
}
