import type {
  ApiKey,
  ApiKeyCreated,
  BudgetCategory,
  BudgetLine,
  BudgetSummaryRow,
  CalendarBundle,
  CalendarEventDetail,
  CalendarShare,
  CalendarShareList,
  CommunicationChannel,
  CommunicationMessage,
  CommunicationPayloadTemplate,
  DashboardCatalog,
  DashboardResponse,
  DashboardScope,
  DashboardWidgetCreatePayload,
  DashboardWidgetDTO,
  O365Connection,
  ScheduledBlock,
  DocEntry,
  DocEntryKind,
  DocAttachment,
  DocPage,
  DocPageSection,
  DocSpace,
  DocThemeColors,
  DocumentationBundle,
  GlobalTaskStats,
  Incident,
  IncidentComment,
  IncidentDetail,
  Invitation,
  LoginResponse,
  Me,
  Notification,
  Organisation,
  OrganisationBranding,
  PasswordResetToken,
  PermissionCapabilityKey,
  PermissionProfile,
  Project,
  ProjectMembership,
  ProjectHistoryEntry,
  ProjectUserStats,
  ProjectVersion,
  PublicDocs,
  SpecSection,
  Task,
  TaskType,
  TaskTypeIcon,
  TaskTypeList,
  TaskComment,
  TaskDetail,
  TaskInsights,
  Team,
  TeamMembershipRole,
  User,
  WorkingHoursDay,
  WorkingHoursSchedule,
  EvaluationAnswerValue,
  EvaluationCatalog,
  EvaluationClientResponse,
  EvaluationQuestion,
  EvaluationQuestionInput,
  EvaluationResults,
  EvaluationSheetDetail,
  EvaluationSheetSummary,
  MyProjectSheet,
  PublicEvaluation,
  PublicNeedForm,
  SheetTeam,
} from "../types/watodo";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api/v1";

// Token d'accès JWT de la connexion réelle (voir docs/organisation-et-comptes.md
// > "Comptes et invitations" > authentification, session du 2026-08-06) —
// tenu à jour par CurrentUserContext. Le header `X-Debug-User-Id` (mécanisme
// d'identification temporaire dev, voir `apps.accounts.authentication`) n'est
// plus envoyé automatiquement par le frontend depuis le retrait du "mode
// démo" (session du 2026-09-18) — reste utilisable à la main (curl) en local,
// le backend l'ignore de toute façon dès que `DEBUG=False`.
let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

function authHeaders(): Record<string, string> {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}

// Session expirée (jeton JWT périmé, ou compte désactivé entre-temps) : un
// 401 sur une requête partie AVEC un jeton prévient `CurrentUserContext`,
// qui ramène à l'écran de connexion — plutôt que chaque écran n'affiche son
// propre "Impossible de charger…".
let sessionExpiredHandler: (() => void) | null = null;

export function onSessionExpired(handler: (() => void) | null) {
  sessionExpiredHandler = handler;
}

async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const sentWithToken = accessToken !== null;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), ...authHeaders() },
  });
  if (response.status === 401 && sentWithToken) {
    sessionExpiredHandler?.();
    throw new Error("Votre session a expiré. Reconnectez-vous.");
  }
  return response;
}

// Rend lisible un corps d'erreur DRF : soit `{detail: "..."}`, soit un
// dictionnaire d'erreurs par champ (`{password: ["..."]}`) que
// `serializer.is_valid(raise_exception=True)` renvoie — jusqu'ici masqué
// derrière le message générique "(400)".
function errorMessage(payload: unknown, path: string, status: number): string {
  const fallback = `Échec de la requête ${path} (${status})`;
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  if (typeof record.detail === "string") return record.detail;
  const parts: string[] = [];
  for (const value of Object.values(record)) {
    if (typeof value === "string") parts.push(value);
    else if (Array.isArray(value)) parts.push(...value.filter((v): v is string => typeof v === "string"));
  }
  return parts.length > 0 ? parts.join(" ") : fallback;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await authFetch(path);
  if (!response.ok) {
    throw new Error(`Échec de la requête ${path} (${response.status})`);
  }
  return response.json() as Promise<T>;
}

async function postJson<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  const response = await authFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(errorMessage(payload, path, response.status));
  }
  // Certaines actions (cancel/revoke/ignore…) renvoient 204 sans corps —
  // `.json()` sur une réponse vide lève "Unexpected end of JSON input".
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function patchJson<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  const response = await authFetch(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(errorMessage(payload, path, response.status));
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function putJson<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  const response = await authFetch(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(errorMessage(payload, path, response.status));
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

// DELETE : certains endpoints renvoient un corps (fiche archivée, espace mis
// à jour), d'autres un 204 vide — `T` peut donc être `void`.
async function deleteJson<T>(path: string): Promise<T> {
  const response = await authFetch(path, { method: "DELETE" });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(errorMessage(payload, path, response.status));
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

// Lecture publique de la documentation : jamais d'en-tête d'authentification
// (l'endpoint est `AllowAny`, et l'appelant peut n'avoir aucune session).
async function getPublicJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`);
  if (!response.ok) {
    throw new Error(`Échec de la requête ${path} (${response.status})`);
  }
  return response.json() as Promise<T>;
}

interface ProjectFilters {
  status?: string[];
  [key: string]: string | string[] | undefined;
}

export function getProjects(filters: ProjectFilters = {}): Promise<Project[]> {
  return getJson<Project[]>(`/projects/${buildQuery(filters)}`);
}

export interface ProjectCreatePayload {
  name: string;
  project_type: Project["project_type"];
  description?: string;
  deadline?: string;
  already_in_production?: boolean;
  priority?: Exclude<Project["priority"], null>;
  phase?: Exclude<Project["phase"], null>;
  cover_image?: string;
  team?: string;
  member_ids?: string[];
  [key: string]: unknown;
}

// Mise à jour partielle (onglet Administration, chef de projet) — seules les
// clés présentes changent. `null` vide un champ (échéance, priorité, phase).
export interface ProjectDetailsUpdatePayload {
  name?: string;
  description?: string;
  deadline?: string | null;
  already_in_production?: boolean;
  priority?: Project["priority"];
  phase?: Project["phase"];
  cover_image?: string;
  domain?: string;
  services?: string[];
  [key: string]: unknown;
}

// Phases personnalisées d'un projet (session du 2026-11-16) : liste complète,
// une phase absente est archivée. `id` absent = nouvelle phase.
export function saveProjectPhases(
  projectId: string,
  phases: { id?: string; name: string; due_date: string }[],
  startDate?: string | null,
): Promise<Project> {
  return putJson<Project>(
    `/projects/${projectId}/phases/`,
    startDate === undefined ? { phases } : { phases, start_date: startDate },
  );
}

// Jalons d'un projet (session du 2026-12-01) : liste complète, un jalon
// absent est archivé. `id` absent = nouveau jalon.
export function saveProjectMilestones(
  projectId: string,
  milestones: { id?: string; name: string; date: string }[],
): Promise<Project> {
  return putJson<Project>(`/projects/${projectId}/milestones/`, { milestones });
}

// Domaines et services déjà utilisés dans l'organisation (saisie assistée).
export interface ProjectCategories {
  domains: string[];
  services: string[];
}

export function getProjectCategories(): Promise<ProjectCategories> {
  return getJson<ProjectCategories>("/projects/categories/");
}

// Image d'illustration importée (session du 2026-11-03) — déjà compressée
// côté navigateur (`lib/imageCompress.ts`).
export async function uploadProjectCover(projectId: string, image: Blob): Promise<Project> {
  const body = new FormData();
  body.append("file", image, "cover.webp");
  const path = `/projects/${projectId}/cover/`;
  const response = await authFetch(path, { method: "POST", body });
  if (!response.ok) {
    throw new Error(errorMessage(await response.json().catch(() => null), path, response.status));
  }
  return response.json() as Promise<Project>;
}

// Une balise image HTML n'enverrait pas le jeton : l'image est récupérée avec
// authFetch puis exposée en URL locale, mise en cache par (projet, version).
const coverUrlCache = new Map<string, Promise<string>>();

export function getProjectCoverUrl(projectId: string, version: string): Promise<string> {
  const key = `${projectId}:${version}`;
  let pending = coverUrlCache.get(key);
  if (!pending) {
    pending = authFetch(`/projects/${projectId}/cover/`).then(async (response) => {
      if (!response.ok) throw new Error(`Image indisponible (${response.status})`);
      return URL.createObjectURL(await response.blob());
    });
    pending.catch(() => coverUrlCache.delete(key));
    coverUrlCache.set(key, pending);
  }
  return pending;
}

export function updateProjectDetails(projectId: string, payload: ProjectDetailsUpdatePayload): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/update-details/`, payload);
}

export function createProject(payload: ProjectCreatePayload): Promise<Project> {
  return postJson<Project>("/projects/", payload);
}

export function getProject(projectId: string): Promise<Project> {
  return getJson<Project>(`/projects/${projectId}/`);
}

export interface ProjectNotepadUpdatePayload {
  notepad_content: string;
  [key: string]: unknown;
}

export function updateProjectNotepad(projectId: string, payload: ProjectNotepadUpdatePayload): Promise<Project> {
  return patchJson<Project>(`/projects/${projectId}/`, payload);
}

// Cahier des charges structuré en sous-sections — voir
// docs/modeles-et-api.md > "Projets — Hub complet" > "Cahier des charges".
export function getSpecSections(projectId: string): Promise<SpecSection[]> {
  return getJson<SpecSection[]>(`/projects/${projectId}/spec-sections/`);
}

export interface SpecSectionUpdatePayload {
  is_active?: boolean;
  content?: string;
  [key: string]: unknown;
}

export function updateSpecSection(
  projectId: string,
  sectionKey: string,
  payload: SpecSectionUpdatePayload,
): Promise<SpecSection> {
  return patchJson<SpecSection>(`/projects/${projectId}/spec-sections/${sectionKey}/`, payload);
}

export interface ProjectMemberAddPayload {
  user?: string;
  email?: string;
  role?: ProjectMembership["role"];
  [key: string]: unknown;
}

export function addProjectMember(projectId: string, payload: ProjectMemberAddPayload): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/members/`, payload);
}

// Ouvre un projet individuel (lecteurs uniquement, voir ProjectPermissions
// > can_convert_to_collaborative) à d'autres rôles en le faisant passer en
// collaboratif — nécessite un groupe de rattachement, sens inverse non
// proposé (voir apps.projects.services.convert_to_collaborative).
export function convertProjectToCollaborative(projectId: string, teamId: string): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/convert-to-collaborative/`, { team: teamId });
}

export function changeProjectMemberRole(
  projectId: string,
  membershipId: string,
  role: ProjectMembership["role"],
): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/members/role/`, { membership: membershipId, role });
}

export function removeProjectMember(projectId: string, membershipId: string): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/members/remove/`, { membership: membershipId });
}

export interface ProjectInviteExternalPayload {
  email: string;
  first_name?: string;
  last_name?: string;
  [key: string]: unknown;
}

export function inviteProjectExternalMember(projectId: string, payload: ProjectInviteExternalPayload): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/members/invite/`, payload);
}

export function getTeams(): Promise<Team[]> {
  return getJson<Team[]>("/accounts/teams/");
}

export function createTeam(name: string, description?: string): Promise<Team> {
  return postJson<Team>("/accounts/teams/", description ? { name, description } : { name });
}

export function addTeamMember(teamId: string, userId: string): Promise<Team> {
  return postJson<Team>(`/accounts/teams/${teamId}/members/`, { user: userId });
}

export function removeTeamMember(teamId: string, userId: string): Promise<Team> {
  return postJson<Team>(`/accounts/teams/${teamId}/members/remove/`, { user: userId });
}

export function renameTeam(teamId: string, name: string): Promise<Team> {
  return patchJson<Team>(`/accounts/teams/${teamId}/rename/`, { name });
}

export function changeTeamMemberRole(
  teamId: string,
  membershipId: string,
  role: TeamMembershipRole,
): Promise<Team> {
  return postJson<Team>(`/accounts/teams/${teamId}/members/role/`, { membership: membershipId, role });
}

export function setOrganisationRole(userId: string, role: User["organisation_role"]): Promise<User> {
  return patchJson<User>(`/accounts/users/${userId}/organisation-role/`, { organisation_role: role });
}

// --- Profils de droits personnalisés (session du 2026-09-28) --------------
// Voir docs/organisation-et-comptes.md > "Écran Administration" > "6. Profils".

export function getPermissionProfiles(): Promise<PermissionProfile[]> {
  return getJson<PermissionProfile[]>("/accounts/permission-profiles/");
}

export function createPermissionProfile(payload: {
  name: string;
  capabilities: PermissionCapabilityKey[];
}): Promise<PermissionProfile> {
  return postJson<PermissionProfile>("/accounts/permission-profiles/", payload);
}

export function updatePermissionProfile(
  profileId: string,
  payload: Partial<{ name: string; capabilities: PermissionCapabilityKey[] }>,
): Promise<PermissionProfile> {
  return patchJson<PermissionProfile>(`/accounts/permission-profiles/${profileId}/`, payload);
}

export function archivePermissionProfile(profileId: string): Promise<void> {
  return deleteJson<void>(`/accounts/permission-profiles/${profileId}/`);
}

export function assignPermissionProfile(profileId: string, userId: string): Promise<PermissionProfile> {
  return postJson<PermissionProfile>(`/accounts/permission-profiles/${profileId}/assign/`, { user_id: userId });
}

export function unassignPermissionProfile(profileId: string, userId: string): Promise<PermissionProfile> {
  return postJson<PermissionProfile>(`/accounts/permission-profiles/${profileId}/unassign/`, { user_id: userId });
}

export function getOrganisations(): Promise<Organisation[]> {
  return getJson<Organisation[]>("/accounts/organisations/");
}

export interface OrganisationCreatePayload {
  organisation_name: string;
  admin_name: string;
  admin_email: string;
  [key: string]: unknown;
}

export function createOrganisation(payload: OrganisationCreatePayload): Promise<Organisation & { admin: User }> {
  return postJson<Organisation & { admin: User }>("/accounts/organisations/", payload);
}

export function getInvitations(): Promise<Invitation[]> {
  return getJson<Invitation[]>("/accounts/invitations/");
}

export interface InvitationCreatePayload {
  email: string;
  first_name?: string;
  last_name?: string;
  team?: string;
  [key: string]: unknown;
}

export function createInvitation(payload: InvitationCreatePayload): Promise<Invitation> {
  return postJson<Invitation>("/accounts/invitations/", payload);
}

export function resendInvitation(token: string): Promise<Invitation> {
  return postJson<Invitation>(`/accounts/invitations/${token}/resend/`, {});
}

export function getInvitationByToken(token: string): Promise<Invitation> {
  return getJson<Invitation>(`/accounts/invitations/${token}/`);
}

export function acceptInvitation(token: string, password: string): Promise<Invitation> {
  return postJson<Invitation>(`/accounts/invitations/${token}/accept/`, { password });
}

// Réinitialisation de mot de passe — voir docs/organisation-et-comptes.md >
// "Réinitialisation de mot de passe". En mode "email" (cible), la réponse
// est un message générique (pas d'énumération de comptes). En mode "lien
// direct" (phase de test, `PASSWORD_RESET_DIRECT_LINK` côté backend), la
// réponse inclut `reset_path` si un compte correspond — le frontend y
// redirige directement — ou renvoie un 404 sinon.
export function requestPasswordReset(identifier: string): Promise<{ detail: string; reset_path?: string }> {
  return postJson<{ detail: string; reset_path?: string }>("/accounts/password-reset/request/", { identifier });
}

export function getPasswordResetToken(token: string): Promise<PasswordResetToken> {
  return getJson<PasswordResetToken>(`/accounts/password-reset/${token}/`);
}

export function confirmPasswordReset(token: string, password: string): Promise<{ detail: string }> {
  return postJson<{ detail: string }>(`/accounts/password-reset/${token}/confirm/`, { password });
}

// Authentification par mot de passe — voir docs/organisation-et-comptes.md >
// "Comptes et invitations" > authentification, session du 2026-08-06.
export function login(username: string, password: string): Promise<LoginResponse> {
  return postJson<LoginResponse>("/accounts/login/", { username, password });
}

export interface SsoConfig {
  enabled: boolean;
  tenant_id: string;
  client_id: string;
}

/** Connexion Microsoft (session du 2026-11-16) : identifiants publics de
 * l'application Entra, lus à l'exécution. */
export function getSsoConfig(): Promise<SsoConfig> {
  return getJson<SsoConfig>("/accounts/sso/microsoft/config/");
}

export function loginWithMicrosoft(idToken: string): Promise<LoginResponse> {
  return postJson<LoginResponse>("/accounts/sso/microsoft/login/", { id_token: idToken });
}

export function getMe(): Promise<Me> {
  return getJson<Me>("/accounts/me/");
}

// Écran Paramètres — session du 2026-09-16. `changePassword` est distinct du
// flux « mot de passe oublié » (déconnecté, voir `requestPasswordReset`).
export function changePassword(currentPassword: string, newPassword: string): Promise<{ detail: string }> {
  return postJson<{ detail: string }>("/accounts/me/change-password/", {
    current_password: currentPassword,
    new_password: newPassword,
  });
}

export function updateNotificationPreferences(emailNotificationsEnabled: boolean): Promise<Me> {
  return patchJson<Me>("/accounts/me/notification-preferences/", {
    email_notifications_enabled: emailNotificationsEnabled,
  });
}

// Couleurs de marque de l'organisation (session du 2026-09-28, Administration
// > Marque) — lecture ouverte à tout utilisateur authentifié, écriture
// réservée à un admin d'organisation. Une chaîne vide réinitialise le champ
// concerné à l'habillage Awtodo par défaut ; un champ absent du payload
// reste inchangé.
export function getOrganisationBranding(): Promise<OrganisationBranding> {
  return getJson<OrganisationBranding>("/accounts/organisation/branding/");
}

export function updateOrganisationBranding(
  payload: Partial<{ primary_color: string; secondary_color: string }>,
): Promise<OrganisationBranding> {
  return patchJson<OrganisationBranding>("/accounts/organisation/branding/", payload);
}

// Couleur du calendrier personnel — session du 2026-09-18. Mise à jour
// partielle : `planningColor: ""` est une valeur valide, distincte
// d'`undefined`, pour revenir à l'accent thémé par défaut. Les horaires de
// travail sont gérées à part, voir `getWorkingHours`/`updateWorkingHours`
// ci-dessous (modèle hebdomadaire + exceptions, pas un simple champ).
export function updatePlanningPreferences(input: {
  planningColor?: string;
  outlookCalendarSyncEnabled?: boolean;
}): Promise<Me> {
  const body: Record<string, string | boolean> = {};
  if (input.planningColor !== undefined) body.planning_color = input.planningColor;
  if (input.outlookCalendarSyncEnabled !== undefined) {
    body.outlook_calendar_sync_enabled = input.outlookCalendarSyncEnabled;
  }
  return patchJson<Me>("/accounts/me/planning-preferences/", body);
}

// Couper/rétablir l'accès d'un compte de l'organisation — réservé à un admin
// d'organisation/plateforme (voir docs/organisation-et-comptes.md).
export function deactivateUser(userId: string): Promise<User> {
  return postJson<User>(`/accounts/users/${userId}/deactivate/`, {});
}

export function reactivateUser(userId: string): Promise<User> {
  return postJson<User>(`/accounts/users/${userId}/reactivate/`, {});
}

interface TaskFilters {
  project?: string;
  assignee?: string;
  team?: string;
  version?: string;
  status?: string[];
  [key: string]: string | string[] | undefined;
}

// Certains filtres (le statut, voir "Filtre d'état généralisé") acceptent
// plusieurs valeurs — un tableau devient autant de paramètres répétés
// (`?status=a&status=b`), ce que `MultipleChoiceFilter` côté DRF attend.
function buildQuery(filters: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item) params.append(key, item);
      }
    } else if (value) {
      params.set(key, value);
    }
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function getTasks(filters: TaskFilters = {}): Promise<Task[]> {
  return getJson<Task[]>(`/tasks/${buildQuery(filters)}`);
}

interface IncidentFilters {
  project?: string;
  status?: string[];
  assigned_to?: string;
  [key: string]: string | string[] | undefined;
}

export function getIncidents(filters: IncidentFilters = {}): Promise<Incident[]> {
  return getJson<Incident[]>(`/incidents/${buildQuery(filters)}`);
}

interface IncidentInboxFilters {
  status?: string[];
  [key: string]: string | string[] | undefined;
}

export function getIncidentsInbox(filters: IncidentInboxFilters = {}): Promise<Incident[]> {
  return getJson<Incident[]>(`/incidents/inbox/${buildQuery(filters)}`);
}

export function assignIncidentProject(incidentId: string, projectId: string): Promise<Incident> {
  return postJson<Incident>(`/incidents/${incidentId}/assign-project/`, { project: projectId });
}

export function reassignIncidentTeam(incidentId: string, teamId: string): Promise<Incident> {
  return postJson<Incident>(`/incidents/${incidentId}/reassign-team/`, { team: teamId });
}

export interface IncidentCreatePayload {
  project: string;
  title: string;
  description?: string;
  priority?: Incident["priority"];
  external_reference_id?: string;
  [key: string]: unknown;
}

export function createIncident(payload: IncidentCreatePayload): Promise<Incident> {
  return postJson<Incident>("/incidents/", payload);
}

export function startIncident(incidentId: string): Promise<Incident> {
  return postJson<Incident>(`/incidents/${incidentId}/start/`, {});
}

export function resolveIncident(
  incidentId: string,
  payload: { resolution_comment: string; time_spent: string },
): Promise<Incident> {
  return postJson<Incident>(`/incidents/${incidentId}/resolve/`, payload);
}

export function archiveIncident(incidentId: string): Promise<Incident> {
  return postJson<Incident>(`/incidents/${incidentId}/archive/`, {});
}

export function cancelIncident(incidentId: string, cancellationReason: string): Promise<Incident> {
  return postJson<Incident>(`/incidents/${incidentId}/cancel/`, { cancellation_reason: cancellationReason });
}

export function getIncident(incidentId: string): Promise<IncidentDetail> {
  return getJson<IncidentDetail>(`/incidents/${incidentId}/`);
}

export function addIncidentComment(incidentId: string, content: string): Promise<IncidentComment> {
  return postJson<IncidentComment>(`/incidents/${incidentId}/comments/`, { content });
}

export function updateIncidentDescription(incidentId: string, description: string): Promise<Incident> {
  return postJson<Incident>(`/incidents/${incidentId}/update-description/`, { description });
}

export function getUsers(): Promise<User[]> {
  return getJson<User[]>("/accounts/users/");
}

export interface TaskCreatePayload {
  /** `null` = tâche personnelle, sans projet. */
  project: string | null;
  title: string;
  task_type: Task["task_type"];
  description?: string;
  priority?: Task["priority"];
  deadline?: string;
  external_reference_id?: string;
  assignee?: string;
  estimated_hours?: string;
  [key: string]: unknown;
}

export function createTask(payload: TaskCreatePayload): Promise<Task> {
  return postJson<Task>("/tasks/", payload);
}

export function validateTask(taskId: string, assignee?: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/validate/`, assignee ? { assignee } : {});
}

export function rejectTask(taskId: string, rejectionReason: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/reject/`, { rejection_reason: rejectionReason });
}

export function cancelTask(taskId: string, cancellationReason: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/cancel/`, { cancellation_reason: cancellationReason });
}

// Fait revenir une tâche annulée dans le cycle actif (`permissions.can_reactivate`,
// réservé au chef de projet, même autorité que l'annulation).
export function reactivateTask(taskId: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/reactivate/`, {});
}

export function claimTask(taskId: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/claim/`, {});
}

export function assignTask(taskId: string, assignee: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/assign/`, { assignee });
}

export function startTask(taskId: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/start/`, {});
}

export function completeTask(taskId: string, timeSpent: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/complete/`, { time_spent: timeSpent });
}

export function renameTask(taskId: string, title: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/rename/`, { title });
}

export function getTask(taskId: string): Promise<TaskDetail> {
  return getJson<TaskDetail>(`/tasks/${taskId}/`);
}

export function addTaskComment(taskId: string, content: string): Promise<TaskComment> {
  return postJson<TaskComment>(`/tasks/${taskId}/comments/`, { content });
}

export function updateTaskDescription(taskId: string, description: string): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/update-description/`, { description });
}

export function updateTaskEstimatedHours(taskId: string, estimatedHours: string | null): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/update-estimated-hours/`, { estimated_hours: estimatedHours });
}

// Réservé au chef de projet (voir `task.permissions.can_edit_deadline`) —
// `deadline` au format "YYYY-MM-DD", ou `null` pour supprimer l'échéance.
export function updateTaskDeadline(taskId: string, deadline: string | null): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/update-deadline/`, { deadline });
}

// Classification — ouvert à tout membre du projet, même garde que le
// titre/la description (`permissions.can_edit_type`/`can_edit_priority`).
export function updateTaskType(taskId: string, taskType: Task["task_type"]): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/update-type/`, { task_type: taskType });
}

// Types de tâche personnalisables (session du 2026-10-09). `project` d'un
// projet rattaché à un groupe renvoie les types du groupe (résolu côté
// serveur).
export type TaskTypeScope = { project: string } | { team: string };

export function getTaskTypes(scope: TaskTypeScope, includeArchived = false): Promise<TaskTypeList> {
  const params = new URLSearchParams(scope as Record<string, string>);
  if (includeArchived) params.set("include_archived", "1");
  return getJson<TaskTypeList>(`/tasks/types/?${params.toString()}`);
}

export function createTaskType(scope: TaskTypeScope, label: string, icon: TaskTypeIcon): Promise<TaskType> {
  return postJson<TaskType>("/tasks/types/", { ...scope, label, icon });
}

export function updateTaskTypeDefinition(
  typeId: string,
  changes: { label?: string; icon?: TaskTypeIcon },
): Promise<TaskType> {
  return patchJson<TaskType>(`/tasks/types/${typeId}/`, changes);
}

export function archiveTaskType(typeId: string): Promise<TaskType> {
  return postJson<TaskType>(`/tasks/types/${typeId}/archive/`);
}

export function restoreTaskType(typeId: string): Promise<TaskType> {
  return postJson<TaskType>(`/tasks/types/${typeId}/restore/`);
}

export function updateTaskPriority(taskId: string, priority: Task["priority"]): Promise<Task> {
  return postJson<Task>(`/tasks/${taskId}/update-priority/`, { priority });
}

// Fiche utilisateur (écran Administration > Membres) — voir
// docs/organisation-et-comptes.md. Réservé à `organisation_role=admin`.
export function getUserAssignedTasks(userId: string): Promise<Task[]> {
  return getJson<Task[]>(`/tasks/assigned-to/${userId}/`);
}

export function closeProject(projectId: string): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/close/`, {});
}

export function reopenProject(projectId: string): Promise<Project> {
  return postJson<Project>(`/projects/${projectId}/reopen/`, {});
}

export function getProjectVersions(projectId: string): Promise<ProjectVersion[]> {
  return getJson<ProjectVersion[]>(`/projects/${projectId}/versions/`);
}

// --- Historique d'activité (session du 2026-09-29) ------------------------
// Voir docs/modeles-et-api.md > "Historique d'activité".

export function getProjectHistory(projectId: string): Promise<ProjectHistoryEntry[]> {
  return getJson<ProjectHistoryEntry[]>(`/projects/${projectId}/history/`);
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// Téléchargement direct (pas `getJson`/blob JSON) : l'export est du CSV, et
// l'endpoint exige le token d'auth déjà géré par `authHeaders()` — un simple
// lien `<a href>` vers l'URL de l'API n'enverrait pas ce header.
export async function downloadHistoryExport(): Promise<void> {
  const response = await authFetch("/projects/history/export/");
  if (!response.ok) {
    throw new Error(`Échec de l'export de l'historique (${response.status})`);
  }
  saveBlob(await response.blob(), "historique.csv");
}

export function createProjectVersion(projectId: string, label: string): Promise<ProjectVersion> {
  return postJson<ProjectVersion>(`/projects/${projectId}/versions/`, { label });
}

// Onglet Statistiques (projet + global) — voir docs/modeles-et-api.md.
export function getProjectStats(projectId: string): Promise<ProjectUserStats[]> {
  return getJson<ProjectUserStats[]>(`/tasks/project-stats/${projectId}/`);
}

export function getProjectTaskInsights(projectId: string): Promise<TaskInsights> {
  return getJson<TaskInsights>(`/tasks/project-insights/${projectId}/`);
}

export function getGlobalTaskStats(): Promise<GlobalTaskStats> {
  return getJson<GlobalTaskStats>("/tasks/global-stats/");
}

// Onglet Budgétisation — voir docs/modeles-et-api.md.
export function getBudgetLines(projectId: string): Promise<BudgetLine[]> {
  return getJson<BudgetLine[]>(`/budgeting/projects/${projectId}/lines/`);
}

export interface BudgetLineCreatePayload {
  category: BudgetCategory;
  label: string;
  quantity: number;
  unit_price: string;
  [key: string]: unknown;
}

export function addBudgetLine(projectId: string, payload: BudgetLineCreatePayload): Promise<BudgetLine> {
  return postJson<BudgetLine>(`/budgeting/projects/${projectId}/lines/`, payload);
}

export function removeBudgetLine(lineId: string): Promise<BudgetLine> {
  return postJson<BudgetLine>(`/budgeting/${lineId}/remove/`, {});
}

export function getBudgetSummary(): Promise<BudgetSummaryRow[]> {
  return getJson<BudgetSummaryRow[]>("/budgeting/summary/");
}

// Dashboard personnalisable (session du 2026-10-01) — remplace les anciens
// écrans Statistiques figés, voir docs/modeles-et-api.md >
// "Statistiques/Dashboard personnalisable".
export function getProjectDashboard(projectId: string): Promise<DashboardResponse> {
  return getJson<DashboardResponse>(`/dashboards/projects/${projectId}/`);
}

export function getGlobalDashboard(): Promise<DashboardResponse> {
  return getJson<DashboardResponse>("/dashboards/global/");
}

export function getDashboardCatalog(scope: DashboardScope, projectId?: string): Promise<DashboardCatalog> {
  const query = scope === "projet" ? buildQuery({ scope, project_id: projectId }) : buildQuery({ scope });
  return getJson<DashboardCatalog>(`/dashboards/catalog/${query}`);
}

export function createProjectDashboardWidget(
  projectId: string,
  payload: DashboardWidgetCreatePayload,
): Promise<DashboardWidgetDTO> {
  return postJson<DashboardWidgetDTO>(`/dashboards/projects/${projectId}/`, payload);
}

export function createGlobalDashboardWidget(payload: DashboardWidgetCreatePayload): Promise<DashboardWidgetDTO> {
  return postJson<DashboardWidgetDTO>("/dashboards/global/", payload);
}

export function updateDashboardWidgetPosition(
  widgetId: string,
  position: { x: number; y: number; w: number; h: number },
): Promise<{ id: string; x: number; y: number; w: number; h: number }> {
  return patchJson(`/dashboards/widgets/${widgetId}/`, position);
}

export function removeDashboardWidget(widgetId: string): Promise<void> {
  return deleteJson<void>(`/dashboards/widgets/${widgetId}/`);
}

// --- Documentation de projet ---------------------------------------------

export function getDocumentation(projectId: string): Promise<DocumentationBundle> {
  return getJson<DocumentationBundle>(`/docs/${projectId}/`);
}

export function createDocPage(
  projectId: string,
  payload: { title: string; parent_id?: string | null; content?: string; section?: DocPageSection },
): Promise<DocPage> {
  return postJson<DocPage>(`/docs/${projectId}/pages/`, payload);
}

export function updateDocPage(
  projectId: string,
  pageId: string,
  payload: { title?: string; content?: string; parent_id?: string | null; order?: number },
): Promise<DocPage> {
  return patchJson<DocPage>(`/docs/${projectId}/pages/${pageId}/`, payload);
}

export function publishDocPage(projectId: string, pageId: string): Promise<DocPage> {
  return postJson<DocPage>(`/docs/${projectId}/pages/${pageId}/publish/`);
}

export function unpublishDocPage(projectId: string, pageId: string): Promise<DocPage> {
  return postJson<DocPage>(`/docs/${projectId}/pages/${pageId}/unpublish/`);
}

export function archiveDocPage(projectId: string, pageId: string): Promise<void> {
  return deleteJson<void>(`/docs/${projectId}/pages/${pageId}/`);
}

export function createDocEntry(
  projectId: string,
  payload: { kind: DocEntryKind; title: string; description?: string },
): Promise<DocEntry> {
  return postJson<DocEntry>(`/docs/${projectId}/entries/`, payload);
}

export function updateDocEntry(
  projectId: string,
  entryId: string,
  payload: { title?: string; description?: string; order?: number; version_id?: string | null },
): Promise<DocEntry> {
  return patchJson<DocEntry>(`/docs/${projectId}/entries/${entryId}/`, payload);
}

export function publishDocEntry(projectId: string, entryId: string): Promise<DocEntry> {
  return postJson<DocEntry>(`/docs/${projectId}/entries/${entryId}/publish/`);
}

export function unpublishDocEntry(projectId: string, entryId: string): Promise<DocEntry> {
  return postJson<DocEntry>(`/docs/${projectId}/entries/${entryId}/unpublish/`);
}

export function archiveDocEntry(projectId: string, entryId: string): Promise<DocEntry> {
  return deleteJson<DocEntry>(`/docs/${projectId}/entries/${entryId}/`);
}

export function seedFeaturesFromSpec(projectId: string): Promise<{ created: DocEntry[] }> {
  return postJson<{ created: DocEntry[] }>(`/docs/${projectId}/seed-from-spec/`);
}

export function createEntryFromPending(projectId: string, pendingId: string): Promise<DocEntry> {
  return postJson<DocEntry>(`/docs/${projectId}/pending/${pendingId}/create-entry/`);
}

export function ignorePendingDocEntry(projectId: string, pendingId: string): Promise<void> {
  return postJson<void>(`/docs/${projectId}/pending/${pendingId}/ignore/`);
}

export function enablePublicDocLink(projectId: string): Promise<{ space: DocSpace }> {
  return postJson<{ space: DocSpace }>(`/docs/${projectId}/public-link/`);
}

export function rotatePublicDocLink(projectId: string): Promise<{ space: DocSpace }> {
  return postJson<{ space: DocSpace }>(`/docs/${projectId}/public-link/rotate/`);
}

export function revokePublicDocLink(projectId: string): Promise<{ space: DocSpace }> {
  return deleteJson<{ space: DocSpace }>(`/docs/${projectId}/public-link/`);
}

export function getPublicDocs(token: string): Promise<PublicDocs> {
  return getPublicJson<PublicDocs>(`/docs/public/${token}/`);
}

export function generateContributorsEntry(projectId: string): Promise<DocEntry> {
  return postJson<DocEntry>(`/docs/${projectId}/contributors/generate/`);
}

export function updateContributorsEntry(
  projectId: string,
  rows: { name: string; role: string }[],
): Promise<DocEntry> {
  return patchJson<DocEntry>(`/docs/${projectId}/contributors/`, { rows });
}

export function setDocPublicSlug(projectId: string, slug: string): Promise<{ space: DocSpace }> {
  return patchJson<{ space: DocSpace }>(`/docs/${projectId}/public-link/slug/`, { slug });
}

export function updateDocSpaceAppearance(
  projectId: string,
  payload: {
    accent_color?: string;
    header_content?: string;
    footer_content?: string;
    theme_colors?: DocThemeColors;
    show_powered_by?: boolean;
  },
): Promise<{ space: DocSpace }> {
  return patchJson<{ space: DocSpace }>(`/docs/${projectId}/appearance/`, payload);
}

// Page Swagger de l'API : endpoints publics sans compte, API complète après « Authorize ».
export function apiDocumentationUrl(): string {
  return new URL(`${API_BASE_URL}/docs-api/`, window.location.origin).href;
}

// Adresse absolue de dépôt, affichée pour configurer un outil externe.
export function docAttachmentApiUrl(projectId: string, pageId: string): string {
  return new URL(`${API_BASE_URL}/docs/${projectId}/pages/${pageId}/attachments/`, window.location.origin).href;
}

export async function uploadDocAttachment(projectId: string, pageId: string, file: File): Promise<DocAttachment> {
  const body = new FormData();
  body.append("file", file);
  const path = `/docs/${projectId}/pages/${pageId}/attachments/`;
  const response = await authFetch(path, { method: "POST", body });
  if (!response.ok) {
    throw new Error(errorMessage(await response.json().catch(() => null), path, response.status));
  }
  return response.json() as Promise<DocAttachment>;
}

export async function downloadDocAttachment(projectId: string, pageId: string, attachment: DocAttachment): Promise<void> {
  const path = `/docs/${projectId}/pages/${pageId}/attachments/${attachment.id}/`;
  const response = await authFetch(path);
  if (!response.ok) {
    throw new Error(`Échec de la requête ${path} (${response.status})`);
  }
  saveBlob(await response.blob(), attachment.filename);
}

export function archiveDocAttachment(projectId: string, pageId: string, attachmentId: string): Promise<void> {
  return deleteJson<void>(`/docs/${projectId}/pages/${pageId}/attachments/${attachmentId}/`);
}

export function publicDocAttachmentUrl(token: string, attachmentId: string): string {
  return `${API_BASE_URL}/docs/public/${token}/attachments/${attachmentId}/`;
}

export function getNotifications(): Promise<Notification[]> {
  return getJson<Notification[]>("/notifications/");
}

export function getUnreadNotificationCount(): Promise<{ count: number }> {
  return getJson<{ count: number }>("/notifications/unread-count/");
}

export function markNotificationRead(notificationId: string): Promise<Notification> {
  return postJson<Notification>(`/notifications/${notificationId}/mark-read/`);
}

export async function markAllNotificationsRead(): Promise<void> {
  const response = await authFetch("/notifications/mark-all-read/", { method: "POST" });
  if (!response.ok) {
    throw new Error(`Échec de la requête /notifications/mark-all-read/ (${response.status})`);
  }
}

// --- Planning / calendrier ---------------------------------------------
// Voir docs/modeles-et-api.md > "Module Planning". Les dates sont des chaînes
// ISO 8601 avec offset (ex. `2026-06-10T09:00:00+02:00`).

export interface CalendarQuery {
  from: string;
  to: string;
  owners?: string[];
  /** Ajoute la superposition des rendez-vous Outlook (lecture seule). */
  outlook?: boolean;
}

export function getCalendar(query: CalendarQuery): Promise<CalendarBundle> {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.outlook) params.set("outlook", "1");
  if (query.owners?.length) params.set("owners", query.owners.join(","));
  return getJson<CalendarBundle>(`/planning/calendar/?${params.toString()}`);
}

export interface EventPayload {
  title?: string;
  description?: string;
  location?: string;
  start?: string;
  end?: string;
  all_day?: boolean;
  recurrence_rule?: string;
  /** Participants ajoutés dès la création (session du 2026-09-23) — sans
   * effet côté API sur une mise à jour, `EventUpdateSerializer` ne
   * connaît pas ce champ. */
  participant_ids?: string[];
  [key: string]: unknown;
}

export function listEvents(): Promise<CalendarEventDetail[]> {
  return getJson<CalendarEventDetail[]>("/planning/events/");
}

export function getEvent(eventId: string): Promise<CalendarEventDetail> {
  return getJson<CalendarEventDetail>(`/planning/events/${eventId}/`);
}

export function createEvent(payload: EventPayload): Promise<CalendarEventDetail> {
  return postJson<CalendarEventDetail>("/planning/events/", payload);
}

export function updateEvent(eventId: string, payload: EventPayload): Promise<CalendarEventDetail> {
  return patchJson<CalendarEventDetail>(`/planning/events/${eventId}/`, payload);
}

export function cancelEvent(eventId: string): Promise<void> {
  return postJson<void>(`/planning/events/${eventId}/cancel/`, {});
}

export interface EventOccurrencePayload {
  occurrence_start: string;
  title?: string;
  description?: string;
  location?: string;
  start?: string;
  end?: string;
  all_day?: boolean;
  [key: string]: unknown;
}

/** Modifie UNE occurrence de la série, pas la série entière (session du
 * 2026-09-23) — voir apps/planning/services.py::update_event_occurrence. */
export function updateEventOccurrence(
  eventId: string,
  payload: EventOccurrencePayload,
): Promise<CalendarEventDetail> {
  return postJson<CalendarEventDetail>(`/planning/events/${eventId}/occurrences/update/`, payload);
}

export function cancelEventOccurrence(eventId: string, occurrenceStart: string): Promise<void> {
  return postJson<void>(`/planning/events/${eventId}/occurrences/cancel/`, {
    occurrence_start: occurrenceStart,
  });
}

export function addEventParticipant(eventId: string, userId: string): Promise<CalendarEventDetail> {
  return postJson<CalendarEventDetail>(`/planning/events/${eventId}/participants/`, { user: userId });
}

export function removeEventParticipant(eventId: string, participantId: string): Promise<void> {
  return deleteJson<void>(`/planning/events/${eventId}/participants/${participantId}/`);
}

export function respondToEvent(eventId: string, response: "accepte" | "refuse"): Promise<CalendarEventDetail> {
  return postJson<CalendarEventDetail>(`/planning/events/${eventId}/respond/`, { response });
}

export interface BlockPayload {
  task?: string | null;
  incident?: string | null;
  start?: string;
  end?: string;
  [key: string]: unknown;
}

export function createBlock(payload: BlockPayload): Promise<ScheduledBlock> {
  return postJson<ScheduledBlock>("/planning/blocks/", payload);
}

export function updateBlock(blockId: string, payload: BlockPayload): Promise<ScheduledBlock> {
  return patchJson<ScheduledBlock>(`/planning/blocks/${blockId}/`, payload);
}

export function cancelBlock(blockId: string): Promise<void> {
  return postJson<void>(`/planning/blocks/${blockId}/cancel/`, {});
}

export function listCalendarShares(): Promise<CalendarShareList> {
  return getJson<CalendarShareList>("/planning/shares/");
}

export function createCalendarShare(granteeId: string, canManageWorkHours = false): Promise<CalendarShare> {
  return postJson<CalendarShare>("/planning/shares/", {
    grantee: granteeId,
    can_manage_work_hours: canManageWorkHours,
  });
}

export function revokeCalendarShare(shareId: string): Promise<void> {
  return postJson<void>(`/planning/shares/${shareId}/revoke/`, {});
}

// Droit « peut gérer mes horaires » sur un partage déjà accordé — réservé au
// propriétaire (voir `apps.planning.services.update_share_permissions`).
export function updateCalendarSharePermissions(
  shareId: string,
  canManageWorkHours: boolean,
): Promise<CalendarShare> {
  return patchJson<CalendarShare>(`/planning/shares/${shareId}/permissions/`, {
    can_manage_work_hours: canManageWorkHours,
  });
}

// Horaires de travail — session du 2026-09-18. Modèle hebdomadaire récurrent
// (7 jours) + exceptions ponctuelles par semaine calendaire (`week`, lundi
// de la semaine visée). `user` optionnel : consulter/gérer les horaires
// d'un tiers qui a accordé `can_manage_work_hours` (défaut : soi-même).
export function getWorkingHours(params: { user?: string; week?: string } = {}): Promise<WorkingHoursSchedule> {
  const query = new URLSearchParams();
  if (params.user) query.set("user", params.user);
  if (params.week) query.set("week", params.week);
  const qs = query.toString();
  return getJson<WorkingHoursSchedule>(`/planning/working-hours/${qs ? `?${qs}` : ""}`);
}

export function updateWorkingHours(input: {
  days: WorkingHoursDay[];
  user?: string;
  weekStart?: string;
}): Promise<WorkingHoursSchedule> {
  const body: Record<string, unknown> = { days: input.days };
  if (input.user) body.user = input.user;
  if (input.weekStart) body.week_start = input.weekStart;
  return patchJson<WorkingHoursSchedule>("/planning/working-hours/", body);
}

export function clearWorkingHoursOverride(params: { week: string; user?: string }): Promise<WorkingHoursSchedule> {
  const query = new URLSearchParams({ week: params.week });
  if (params.user) query.set("user", params.user);
  return deleteJson<WorkingHoursSchedule>(`/planning/working-hours/?${query.toString()}`);
}

// --- Communication de projet ---------------------------------------------
// Voir docs/modeles-et-api.md > "Module Communication".

export function getO365Connection(): Promise<O365Connection> {
  return getJson<O365Connection>("/communication/o365/");
}

export function updateO365Connection(
  payload: Partial<{
    tenant_id: string;
    client_id: string;
    client_secret: string;
    is_enabled: boolean;
  }>,
): Promise<O365Connection> {
  return putJson<O365Connection>("/communication/o365/", payload);
}

// --- Clés API (intégrations, ticketing) -----------------------------------
// Voir docs/organisation-et-comptes.md > "Écran Administration" > "Clés API".

export function getApiKeys(): Promise<ApiKey[]> {
  return getJson<ApiKey[]>("/integrations/api-keys/");
}

export function generateApiKey(name: string): Promise<ApiKeyCreated> {
  return postJson<ApiKeyCreated>("/integrations/api-keys/", { name });
}

export function revokeApiKey(apiKeyId: string): Promise<ApiKey> {
  return postJson<ApiKey>(`/integrations/api-keys/${apiKeyId}/revoke/`, {});
}

export function getProjectCommunicationChannels(projectId: string): Promise<CommunicationChannel[]> {
  return getJson<CommunicationChannel[]>(`/communication/projects/${projectId}/channels/`);
}

export function createProjectCommunicationChannel(
  projectId: string,
  payload: {
    label: string;
    teams_channel_id: string;
    teams_channel_name: string;
    teams_webhook_url: string;
    scope?: "project" | "team";
    payload_template?: CommunicationPayloadTemplate;
    notify_incident_created?: boolean;
  },
): Promise<CommunicationChannel> {
  return postJson<CommunicationChannel>(`/communication/projects/${projectId}/channels/`, payload);
}

export function updateProjectCommunicationChannel(
  projectId: string,
  channelId: string,
  payload: Partial<{
    label: string;
    teams_channel_id: string;
    teams_channel_name: string;
    teams_webhook_url: string;
    payload_template: CommunicationPayloadTemplate;
    notify_incident_created: boolean;
  }>,
): Promise<CommunicationChannel> {
  return patchJson<CommunicationChannel>(
    `/communication/projects/${projectId}/channels/${channelId}/`,
    payload,
  );
}

export function archiveProjectCommunicationChannel(
  projectId: string,
  channelId: string,
): Promise<void> {
  return deleteJson<void>(`/communication/projects/${projectId}/channels/${channelId}/`);
}

export function getProjectCommunicationMessages(projectId: string): Promise<CommunicationMessage[]> {
  return getJson<CommunicationMessage[]>(`/communication/projects/${projectId}/messages/`);
}

export function composeProjectCommunicationMessage(
  projectId: string,
  payload: { subject: string; body: string; channel_ids: string[]; task_id?: string; incident_id?: string },
): Promise<CommunicationMessage> {
  return postJson<CommunicationMessage>(`/communication/projects/${projectId}/messages/`, payload);
}

// --- Feuille de route et charge (session du 2026-11-14) -------------------

export type WorkloadGranularity = "month" | "week";

export interface WorkloadProjectLine {
  id: string;
  name: string;
  /** Membre ou chef de projet d'un projet en cours sur la période. */
  engaged: boolean;
  half_days: number;
  mornings: number;
  afternoons: number;
}

export interface WorkloadCell {
  projects_count: number;
  half_days: number;
  projects: WorkloadProjectLine[];
  /** Projets que vous ne voyez pas : comptés, mais pas nommés. */
  hidden_projects: number;
  hidden_half_days: number;
}

export interface WorkloadPeriod {
  key: string;
  start: string;
  end: string;
  capacity_half_days: number;
}

export interface Workload {
  granularity: WorkloadGranularity;
  periods: WorkloadPeriod[];
  people: {
    user: { id: string; username: string; first_name: string; last_name: string };
    periods: Record<string, WorkloadCell>;
  }[];
}

export function getWorkload(params: {
  from: string;
  to: string;
  granularity: WorkloadGranularity;
  projects?: string[];
}): Promise<Workload> {
  return getJson<Workload>(
    `/planning/workload/${buildQuery({
      from: params.from,
      to: params.to,
      granularity: params.granularity,
      projects: params.projects?.length ? params.projects.join(",") : undefined,
    })}`,
  );
}

// --- Fiches projets (2026-12-07, ex-fiches d'évaluation du 2026-11-13) -----

/** Erreur d'une fiche d'évaluation : `questionId` désigne la question fautive. */
export class EvaluationApiError extends Error {
  questionId: string | null;
  status: number;

  constructor(message: string, status: number, questionId: string | null = null) {
    super(message);
    this.status = status;
    this.questionId = questionId;
  }
}

async function evaluationRequest<T>(path: string, init: RequestInit = {}, isPublic = false): Promise<T> {
  const options: RequestInit = { ...init };
  const headers = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  options.headers = headers;
  // Pages publiques : jamais d'en-tête d'authentification Awtodo.
  const response = isPublic ? await fetch(`${API_BASE_URL}${path}`, options) : await authFetch(path, options);
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const questionId = payload && typeof payload.question === "string" ? payload.question : null;
    throw new EvaluationApiError(errorMessage(payload, path, response.status), response.status, questionId);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function evaluationJson<T>(method: string, path: string, body?: Record<string, unknown>): Promise<T> {
  return evaluationRequest<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
}

export type EvaluationScope = { team: string } | { project: string };

function scopeQuery(scope: EvaluationScope): string {
  return "team" in scope ? `team=${scope.team}` : `project=${scope.project}`;
}

export function getEvaluationCatalog(scope: EvaluationScope, includeArchived = false): Promise<EvaluationCatalog> {
  return evaluationJson<EvaluationCatalog>(
    "GET",
    `/evaluations/catalog/?${scopeQuery(scope)}${includeArchived ? "&include_archived=1" : ""}`,
  );
}

export function createCatalogQuestion(scope: EvaluationScope, input: EvaluationQuestionInput): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("POST", "/evaluations/catalog/", { ...scope, ...input });
}

export function updateCatalogQuestion(id: string, changes: Partial<EvaluationQuestionInput>): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("PATCH", `/evaluations/catalog/${id}/`, changes);
}

export function archiveCatalogQuestion(id: string): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("POST", `/evaluations/catalog/${id}/archive/`);
}

export function restoreCatalogQuestion(id: string): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("POST", `/evaluations/catalog/${id}/restore/`);
}

export function moveCatalogQuestion(id: string, direction: "up" | "down"): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("POST", `/evaluations/catalog/${id}/move/`, { direction });
}

export interface SheetFilters {
  project?: string;
  team?: string;
  statuses?: string[];
  q?: string;
}

export function getEvaluationSheets(filters: SheetFilters = {}): Promise<EvaluationSheetSummary[]> {
  const params = new URLSearchParams();
  if (filters.project) params.set("project", filters.project);
  if (filters.team) params.set("team", filters.team);
  if (filters.statuses?.length) params.set("status", filters.statuses.join(","));
  if (filters.q) params.set("q", filters.q);
  const query = params.toString();
  return evaluationJson<EvaluationSheetSummary[]>("GET", `/evaluations/sheets/${query ? `?${query}` : ""}`);
}

export function getSheetTeams(): Promise<SheetTeam[]> {
  return evaluationJson<SheetTeam[]>("GET", "/evaluations/sheets/teams/");
}

export function createEvaluationSheet(
  target: { project: string } | { team: string },
  title: string,
  clientIntro = "",
): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("POST", "/evaluations/sheets/", {
    ...target,
    title,
    client_intro: clientIntro,
  });
}

export function rejectEvaluationSheet(id: string, reason: string): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("POST", `/evaluations/sheets/${id}/reject/`, { reason });
}

export function linkSheetToProject(id: string, projectId: string): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("POST", `/evaluations/sheets/${id}/link-project/`, { project: projectId });
}

export function createProjectFromSheet(id: string, name = ""): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("POST", `/evaluations/sheets/${id}/create-project/`, { name });
}

export function getEvaluationSheet(id: string): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("GET", `/evaluations/sheets/${id}/`);
}

export function updateEvaluationSheet(
  id: string,
  changes: { title?: string; client_intro?: string },
): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("PATCH", `/evaluations/sheets/${id}/`, changes);
}

export function addSheetQuestion(sheetId: string, input: EvaluationQuestionInput): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("POST", `/evaluations/sheets/${sheetId}/questions/`, { ...input });
}

export function updateSheetQuestion(
  sheetId: string,
  questionId: string,
  changes: Partial<EvaluationQuestionInput>,
): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("PATCH", `/evaluations/sheets/${sheetId}/questions/${questionId}/`, changes);
}

export function archiveSheetQuestion(sheetId: string, questionId: string): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("POST", `/evaluations/sheets/${sheetId}/questions/${questionId}/archive/`);
}

export function moveSheetQuestion(sheetId: string, questionId: string, direction: "up" | "down"): Promise<EvaluationQuestion> {
  return evaluationJson<EvaluationQuestion>("POST", `/evaluations/sheets/${sheetId}/questions/${questionId}/move/`, {
    direction,
  });
}

export function transitionEvaluationSheet(
  id: string,
  action: "advance" | "reopen" | "archive" | "rotate-link",
): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("POST", `/evaluations/sheets/${id}/${action}/`);
}

export function saveInternalEvaluation(
  id: string,
  answers: Record<string, EvaluationAnswerValue>,
): Promise<EvaluationSheetDetail> {
  return evaluationJson<EvaluationSheetDetail>("PUT", `/evaluations/sheets/${id}/internal/`, { answers });
}

export function getEvaluationResults(id: string): Promise<EvaluationResults> {
  return evaluationJson<EvaluationResults>("GET", `/evaluations/sheets/${id}/results/`);
}

export function getEvaluationResponses(id: string): Promise<EvaluationClientResponse[]> {
  return evaluationJson<EvaluationClientResponse[]>("GET", `/evaluations/sheets/${id}/responses/`);
}

/** Renvoie la liste à jour de toutes les réponses de la fiche. */
export function setEvaluationResponseStatus(
  sheetId: string,
  responseId: string,
  action: "discard" | "restore",
): Promise<EvaluationClientResponse[]> {
  return evaluationJson<EvaluationClientResponse[]>(
    "POST",
    `/evaluations/sheets/${sheetId}/responses/${responseId}/${action}/`,
  );
}

export async function downloadEvaluationExport(id: string, title: string): Promise<void> {
  const response = await authFetch(`/evaluations/sheets/${id}/export/`);
  if (!response.ok) {
    throw new Error(`Échec de l'export (${response.status})`);
  }
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  saveBlob(await response.blob(), `fiche-${slug || id}.csv`);
}

// Formulaires du métier : pas de compte Awtodo, un jeton d'identité
// Microsoft du tenant dans `X-Microsoft-Id-Token` (vérifié par le serveur).

function metierRequest<T>(idToken: string, path: string, method = "GET", body?: unknown): Promise<T> {
  return evaluationRequest<T>(
    path,
    {
      method,
      headers: { "X-Microsoft-Id-Token": idToken },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    true,
  );
}

export function getPublicNeedForm(idToken: string, teamId?: string): Promise<PublicNeedForm> {
  return metierRequest<PublicNeedForm>(idToken, `/evaluations/public/need-form/${teamId ? `?team=${teamId}` : ""}`);
}

export function submitPublicNeed(
  idToken: string,
  input: { team: string; title: string; answers: Record<string, EvaluationAnswerValue> },
): Promise<{ id: string; detail: string }> {
  return metierRequest(idToken, "/evaluations/public/need/", "POST", input);
}

export function getMyProjectSheets(idToken: string): Promise<MyProjectSheet[]> {
  return metierRequest<MyProjectSheet[]>(idToken, "/evaluations/public/mine/");
}

export function getPublicEvaluation(idToken: string, token: string): Promise<PublicEvaluation> {
  return metierRequest<PublicEvaluation>(idToken, `/evaluations/public/satisfaction/${token}/`);
}

export function submitPublicEvaluation(
  idToken: string,
  token: string,
  answers: Record<string, EvaluationAnswerValue>,
): Promise<{ detail: string }> {
  return metierRequest(idToken, `/evaluations/public/satisfaction/${token}/`, "POST", { answers });
}
