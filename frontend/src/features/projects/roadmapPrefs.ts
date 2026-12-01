import { categoryKey } from "../../lib/categoryKey";
import type { Project } from "../../types/watodo";
import { projectStateLabel } from "./projectDisplay";

/**
 * Réglages personnels de la feuille de route (session du 2026-12-01) :
 * filtres à choix multiples, projets masqués, options d'affichage. Gardés
 * dans le navigateur (`localStorage`), propres à chaque poste.
 */

export const INDIVIDUAL_TEAM = "__individuel__";
export const NONE = "__aucun__";

export type GroupBy = "none" | "domain" | "service" | "team" | "phase";
export const GROUP_BY_VALUES: readonly GroupBy[] = ["none", "domain", "service", "team", "phase"];

/** Filtres : une liste vide laisse tout passer, sinon un projet doit
 * correspondre à au moins une valeur cochée (et à chaque filtre renseigné). */
export interface RoadmapFilters {
  states: string[];
  priorities: string[];
  teams: string[];
  domains: string[];
  services: string[];
  people: string[];
}

export type FilterKey = keyof RoadmapFilters;

export interface RoadmapPrefs {
  filters: RoadmapFilters;
  /** Projets décochés un par un, jamais affichés tant qu'ils y restent. */
  hiddenProjects: string[];
  groupBy: GroupBy;
  compact: boolean;
  showPhases: boolean;
  showMilestones: boolean;
}

export const EMPTY_FILTERS: RoadmapFilters = {
  states: [],
  priorities: [],
  teams: [],
  domains: [],
  services: [],
  people: [],
};

export const DEFAULT_PREFS: RoadmapPrefs = {
  filters: EMPTY_FILTERS,
  hiddenProjects: [],
  groupBy: "none",
  compact: false,
  showPhases: true,
  showMilestones: true,
};

const STORAGE_KEY = "awtodo:projects-roadmap-prefs";
const LEGACY_GROUP_KEY = "awtodo:projects-gantt-group";

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function readPrefs(): RoadmapPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<RoadmapPrefs> & { filters?: Partial<RoadmapFilters> };
      const filters: Partial<RoadmapFilters> = saved.filters ?? {};
      return {
        filters: {
          states: strings(filters.states),
          priorities: strings(filters.priorities),
          teams: strings(filters.teams),
          domains: strings(filters.domains),
          services: strings(filters.services),
          people: strings(filters.people),
        },
        hiddenProjects: strings(saved.hiddenProjects),
        groupBy: GROUP_BY_VALUES.includes(saved.groupBy as GroupBy) ? (saved.groupBy as GroupBy) : "none",
        compact: saved.compact === true,
        showPhases: saved.showPhases !== false,
        showMilestones: saved.showMilestones !== false,
      };
    }
    // Regroupement mémorisé avant ces réglages.
    const legacy = window.localStorage.getItem(LEGACY_GROUP_KEY);
    if (legacy && GROUP_BY_VALUES.includes(legacy as GroupBy)) return { ...DEFAULT_PREFS, groupBy: legacy as GroupBy };
  } catch {
    // ignore — réglages par défaut.
  }
  return DEFAULT_PREFS;
}

export function storePrefs(prefs: RoadmapPrefs) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore — les réglages ne persisteront pas au rechargement.
  }
}

/** Personnes qui travaillent sur le projet : membres et chefs de projet, jamais les lecteurs. */
export function contributors(project: Project) {
  return project.members.filter((membership) => membership.role !== "lecteur");
}

/** Clé de l'état d'un projet, `NONE` sans état. */
export function stateKey(project: Project): string {
  const label = projectStateLabel(project);
  return label ? categoryKey(label) : NONE;
}

function anyOf(selected: string[], values: string[]): boolean {
  return selected.length === 0 || values.some((value) => selected.includes(value));
}

export function matchesFilters(project: Project, filters: RoadmapFilters): boolean {
  return (
    anyOf(filters.states, [stateKey(project)]) &&
    anyOf(filters.priorities, [project.priority ?? NONE]) &&
    anyOf(filters.teams, [project.team ?? INDIVIDUAL_TEAM]) &&
    anyOf(filters.domains, [project.domain ? categoryKey(project.domain) : NONE]) &&
    anyOf(filters.services, project.services.length ? project.services.map(categoryKey) : [NONE]) &&
    anyOf(
      filters.people,
      contributors(project).map((membership) => membership.user.id),
    )
  );
}

export function activeFilterCount(prefs: RoadmapPrefs): number {
  return Object.values(prefs.filters).reduce((sum, list) => sum + list.length, 0) + prefs.hiddenProjects.length;
}
