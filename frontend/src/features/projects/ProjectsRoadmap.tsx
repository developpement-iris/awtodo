import { ChevronLeft, ChevronRight, FileDown, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Combobox } from "../../components/Combobox";
import { PRIORITY_ORDER, PROJECT_PHASE_OPTIONS } from "../../lib/badges";
import { categoryKey } from "../../lib/categoryKey";
import type { Project } from "../../types/watodo";
import {
  buildSegments,
  buildYearSegments,
  daysBetween,
  type GanttGroup,
  type GanttItem,
  globalRange,
  periodLabel,
  placeInPeriod,
  shiftUnit,
  startOfDay,
  type Unit,
  unitStart,
  type Zoom,
  ZOOM_ORDER,
  ZOOMS,
} from "./ganttTime";
import { ProjectCover } from "./ProjectCover";
import { ProjectsWorkload } from "./ProjectsWorkload";
import { coverTone, memberName, phaseTones, parseIsoDate, projectProgress, teamLabel } from "./projectDisplay";
import "./ProjectCover.css";
import { projectStateLabel } from "./projectDisplay";
import { RoadmapPrintView } from "./RoadmapPrintView";

const ZOOM_STORAGE_KEY = "awtodo:projects-gantt-zoom";
const GROUP_STORAGE_KEY = "awtodo:projects-gantt-group";
const START_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });
const INDIVIDUAL_TEAM = "__individuel__";
const NONE = "__aucun__";

type GroupBy = "none" | "domain" | "service" | "team" | "phase";
type View = "gantt" | "workload";

const GROUP_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: "none", label: "Sans regroupement" },
  { value: "domain", label: "Par domaine" },
  { value: "service", label: "Par service" },
  { value: "team", label: "Par groupe" },
  { value: "phase", label: "Par état" },
];

const PRIORITY_LABELS: Record<string, string> = {
  basse: "Basse",
  moyenne: "Moyenne",
  haute: "Haute",
  critique: "Critique",
};

const PRIORITY_OPTIONS = [
  ...[...PRIORITY_ORDER].reverse().map((value) => ({ value, label: PRIORITY_LABELS[value] })),
  { value: NONE, label: "Non définie" },
];

interface Filters {
  domain: string;
  service: string;
  team: string;
  phase: string;
  priority: string;
  person: string;
}

const EMPTY_FILTERS: Filters = { domain: "", service: "", team: "", phase: "", priority: "", person: "" };

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const saved = window.localStorage.getItem(key);
    if (saved && (allowed as readonly string[]).includes(saved)) return saved as T;
  } catch {
    // ignore — valeur par défaut.
  }
  return fallback;
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore — le choix ne persistera pas au rechargement.
  }
}

/** Personnes qui travaillent sur le projet : membres et chefs de projet, jamais les lecteurs. */
function contributors(project: Project) {
  return project.members.filter((membership) => membership.role !== "lecteur");
}

function matches(project: Project, filters: Filters): boolean {
  if (filters.domain && categoryKey(project.domain) !== filters.domain) return false;
  if (filters.service && !project.services.some((service) => categoryKey(service) === filters.service)) return false;
  if (filters.team === INDIVIDUAL_TEAM ? project.team !== null : filters.team && project.team !== filters.team) {
    return false;
  }
  if (filters.phase && phaseKey(project) !== filters.phase) return false;
  if (filters.priority && (project.priority ?? NONE) !== filters.priority) return false;
  if (filters.person && !contributors(project).some((membership) => membership.user.id === filters.person)) {
    return false;
  }
  return true;
}

/** Clé de l'état d'un projet, `NONE` sans état. */
function phaseKey(project: Project): string {
  const label = projectStateLabel(project);
  return label ? categoryKey(label) : NONE;
}

/** Rang d'affichage d'un état, dans l'ordre d'avancement. */
function phaseRank(label: string): number {
  const index = PROJECT_PHASE_OPTIONS.findIndex((option) => categoryKey(option.label) === categoryKey(label));
  return index === -1 ? PROJECT_PHASE_OPTIONS.length : index;
}

/** Libellés distincts (casse et accents ignorés), triés. */
function distinctOptions(values: string[]): { value: string; label: string }[] {
  const byKey = new Map<string, string>();
  for (const value of values) if (value && !byKey.has(categoryKey(value))) byKey.set(categoryKey(value), value);
  return [...byKey.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

function groupItems(items: GanttItem[], groupBy: GroupBy): GanttGroup[] {
  if (groupBy === "none") return [{ key: "all", label: "", items }];
  const groups = new Map<string, GanttGroup>();
  const push = (key: string, label: string, item: GanttItem) => {
    if (!groups.has(key)) groups.set(key, { key, label, items: [] });
    groups.get(key)!.items.push(item);
  };
  for (const item of items) {
    const { project } = item;
    if (groupBy === "domain") {
      push(project.domain ? categoryKey(project.domain) : NONE, project.domain || "Sans domaine", item);
    } else if (groupBy === "service") {
      // Un projet à plusieurs services apparaît dans chacun.
      if (project.services.length === 0) push(NONE, "Sans service", item);
      for (const service of project.services) push(categoryKey(service), service, item);
    } else if (groupBy === "team") {
      push(project.team ?? NONE, project.team_name ?? "Projets individuels", item);
    } else {
      push(phaseKey(project), projectStateLabel(project) ?? "État non défini", item);
    }
  }
  return [...groups.values()].sort((a, b) => {
    if (a.key === NONE || b.key === NONE) return a.key === NONE ? 1 : -1;
    if (groupBy === "phase" && phaseRank(a.label) !== phaseRank(b.label)) return phaseRank(a.label) - phaseRank(b.label);
    return a.label.localeCompare(b.label, "fr");
  });
}

interface ProjectsRoadmapProps {
  projects: Project[];
  onOpen: (project: Project) => void;
}

/**
 * Feuille de route de l'écran Projets. Deux vues sur les mêmes filtres :
 * - le Gantt (session du 2026-11-03) : une ligne par projet, la durée de vie
 *   du projet (création → échéance) et, depuis le 2026-11-16, ses phases
 *   personnalisées saisies dans l'onglet Administration ;
 * - la charge par personne (session du 2026-11-14), voir `ProjectsWorkload`.
 */
export function ProjectsRoadmap({ projects, onOpen }: ProjectsRoadmapProps) {
  const [view, setView] = useState<View>("gantt");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [groupBy, setGroupBy] = useState<GroupBy>(() =>
    readStored(GROUP_STORAGE_KEY, ["none", "domain", "service", "team", "phase"] as const, "none"),
  );

  const active = useMemo(() => projects.filter((project) => project.status === "actif"), [projects]);
  const shown = useMemo(() => active.filter((project) => matches(project, filters)), [active, filters]);
  const filtered = Object.values(filters).some(Boolean);

  const options = useMemo(() => {
    const teams = new Map<string, string>();
    const people = new Map<string, string>();
    for (const project of active) {
      if (project.team && project.team_name) teams.set(project.team, project.team_name);
      for (const membership of contributors(project)) people.set(membership.user.id, memberName(membership));
    }
    const teamOptions = [...teams.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "fr"));
    if (active.some((project) => project.team === null)) {
      teamOptions.push({ value: INDIVIDUAL_TEAM, label: "Projets individuels" });
    }
    return {
      domains: distinctOptions(active.map((project) => project.domain)),
      phases: [
        ...distinctOptions(active.map((project) => projectStateLabel(project) ?? "")).sort(
          (a, b) => phaseRank(a.label) - phaseRank(b.label) || a.label.localeCompare(b.label, "fr"),
        ),
        ...(active.some((project) => !projectStateLabel(project)) ? [{ value: NONE, label: "Non défini" }] : []),
      ],
      services: distinctOptions(active.flatMap((project) => project.services)),
      teams: teamOptions,
      people: [...people.entries()]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label, "fr")),
    };
  }, [active]);

  // Rappel des filtres dans l'en-tête de l'export PDF.
  const printSummary = useMemo(() => {
    const label = (list: { value: string; label: string }[], value: string) =>
      list.find((option) => option.value === value)?.label ?? value;
    const parts: string[] = [];
    if (filters.domain) parts.push(`Domaine : ${label(options.domains, filters.domain)}`);
    if (filters.service) parts.push(`Service : ${label(options.services, filters.service)}`);
    if (filters.team) parts.push(`Groupe : ${label(options.teams, filters.team)}`);
    if (filters.phase) parts.push(`État : ${label(options.phases, filters.phase)}`);
    if (filters.priority) parts.push(`Priorité : ${label(PRIORITY_OPTIONS, filters.priority)}`);
    if (filters.person) parts.push(`Personne : ${label(options.people, filters.person)}`);
    return parts.join(" · ");
  }, [filters, options]);

  function setFilter(key: keyof Filters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function changeGroup(value: GroupBy) {
    setGroupBy(value);
    store(GROUP_STORAGE_KEY, value);
  }

  return (
    <section className="projects-roadmap" aria-labelledby="projects-roadmap-title">
      <header className="projects-roadmap__header">
        <div>
          <h2 id="projects-roadmap-title">Feuille de route</h2>
          <p>
            {view === "gantt"
              ? "Projets actifs et leurs phases, saisies dans l'onglet Administration de chaque projet."
              : "Projets en cours et demi-journées planifiées, par personne."}
          </p>
        </div>
        <div className="gantt-zoom" role="tablist" aria-label="Vue de la feuille de route">
          <button
            type="button"
            role="tab"
            aria-selected={view === "gantt"}
            className={view === "gantt" ? "is-active" : ""}
            onClick={() => setView("gantt")}
          >
            Calendrier
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "workload"}
            className={view === "workload" ? "is-active" : ""}
            onClick={() => setView("workload")}
          >
            Charge
          </button>
        </div>
      </header>

      <div className="roadmap-filters" role="group" aria-label="Filtrer la feuille de route">
        <RoadmapFilter
          label="Domaine"
          all="Tous les domaines"
          options={options.domains}
          value={filters.domain}
          onChange={(value) => setFilter("domain", value)}
        />
        <RoadmapFilter
          label="Service"
          all="Tous les services"
          options={options.services}
          value={filters.service}
          onChange={(value) => setFilter("service", value)}
        />
        <RoadmapFilter
          label="Groupe"
          all="Tous les groupes"
          options={options.teams}
          value={filters.team}
          onChange={(value) => setFilter("team", value)}
        />
        <RoadmapFilter
          label="État"
          all="Toutes les phases"
          options={options.phases}
          value={filters.phase}
          onChange={(value) => setFilter("phase", value)}
        />
        <RoadmapFilter
          label="Priorité"
          all="Toutes les priorités"
          options={PRIORITY_OPTIONS}
          value={filters.priority}
          onChange={(value) => setFilter("priority", value)}
        />
        <RoadmapFilter
          label="Personne"
          all="Tout le monde"
          options={options.people}
          value={filters.person}
          onChange={(value) => setFilter("person", value)}
        />
        {view === "gantt" && (
          <label className="roadmap-filters__field">
            <span>Regrouper</span>
            <Combobox
              options={GROUP_OPTIONS}
              value={groupBy}
              onChange={(value) => changeGroup(value as GroupBy)}
              clearable={false}
            />
          </label>
        )}
        {filtered && (
          <button type="button" className="roadmap-filters__reset" onClick={() => setFilters(EMPTY_FILTERS)}>
            <RotateCcw size={13} strokeWidth={1.75} aria-hidden="true" />
            Réinitialiser
          </button>
        )}
      </div>

      {view === "gantt" ? (
        <GanttView
          projects={shown}
          groupBy={groupBy}
          filtered={filtered}
          printSummary={printSummary}
          onOpen={onOpen}
        />
      ) : (
        <ProjectsWorkload
          projectIds={filtered ? shown.map((project) => project.id) : null}
          personId={filters.person}
          projects={active}
          onOpen={onOpen}
        />
      )}
    </section>
  );
}

interface RoadmapFilterProps {
  label: string;
  all: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}

function RoadmapFilter({ label, all, options, value, onChange }: RoadmapFilterProps) {
  return (
    <label className="roadmap-filters__field">
      <span>{label}</span>
      <Combobox options={[{ value: "", label: all }, ...options]} value={value} onChange={onChange} placeholder={all} />
    </label>
  );
}

interface GanttViewProps {
  projects: Project[];
  groupBy: GroupBy;
  filtered: boolean;
  /** Filtres actifs, rappelés dans l'en-tête de l'export PDF. */
  printSummary: string;
  onOpen: (project: Project) => void;
}

function GanttView({ projects, groupBy, filtered, printSummary, onOpen }: GanttViewProps) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [zoom, setZoom] = useState<Zoom>(() => readStored(ZOOM_STORAGE_KEY, ZOOM_ORDER, "quarter"));
  // Début de la période consultée pour les échelles paginées (pas la vue globale).
  const [pageStart, setPageStart] = useState(() => unitStart(today, zoom === "all" ? "quarter" : zoom));
  const [printing, setPrinting] = useState(false);

  const { items, unplaced } = useMemo(() => {
    const placed: GanttItem[] = [];
    for (const project of projects) {
      const lastPhase = project.phases[project.phases.length - 1];
      if (!project.deadline && !project.already_in_production && !lastPhase) continue;
      const start = project.start_date ? parseIsoDate(project.start_date) : startOfDay(new Date(project.created_at));
      // Sans échéance de projet, la dernière phase en tient lieu.
      const endIso = project.deadline ?? (project.already_in_production ? null : lastPhase?.due_date ?? null);
      const end = endIso ? parseIsoDate(endIso) : null;
      placed.push({ project, start: end && end < start ? end : start, end, late: end !== null && end < today });
    }
    placed.sort((a, b) => {
      if (!a.end) return b.end ? 1 : 0;
      if (!b.end) return -1;
      return a.end.getTime() - b.end.getTime();
    });
    return { items: placed, unplaced: projects.length - placed.length };
  }, [projects, today]);

  const range = useMemo(() => globalRange(items, today), [items, today]);
  const pageUnit: Unit = zoom === "all" ? "quarter" : zoom;
  const periodStart = zoom === "all" ? range.start : pageStart;
  const periodEnd = zoom === "all" ? range.end : shiftUnit(pageStart, pageUnit, 1);
  const totalDays = daysBetween(periodStart, periodEnd);
  const showsToday = today >= periodStart && today < periodEnd;

  function changeZoom(next: Zoom) {
    // Reste autour d'aujourd'hui s'il est visible, sinon autour de la
    // période actuellement consultée.
    if (next !== "all") setPageStart(unitStart(showsToday ? today : periodStart, next));
    setZoom(next);
    store(ZOOM_STORAGE_KEY, next);
  }

  const groups = useMemo(() => groupItems(items, groupBy), [items, groupBy]);
  const segments = useMemo(() => buildSegments(periodStart, periodEnd, zoom), [periodStart, periodEnd, zoom]);
  const years = useMemo(
    () => (zoom === "all" ? buildYearSegments(periodStart, periodEnd) : []),
    [periodStart, periodEnd, zoom],
  );
  const percent = (date: Date) => (daysBetween(periodStart, date) / totalDays) * 100;
  const place = (start: Date, endExclusive: Date | null) => placeInPeriod(periodStart, periodEnd, start, endExclusive);

  return (
    <>
      <div className="projects-roadmap__controls">
        <div className="gantt-zoom" role="group" aria-label="Échelle du diagramme">
          {ZOOM_ORDER.map((value) => (
            <button
              key={value}
              type="button"
              className={zoom === value ? "is-active" : ""}
              aria-pressed={zoom === value}
              onClick={() => changeZoom(value)}
            >
              {ZOOMS[value].label}
            </button>
          ))}
        </div>
        <ul className="gantt-legend" aria-label="Légende">
          <li>
            <span className="gantt-legend__swatch gantt-legend__swatch--progress" />
            Avancement
          </li>
          <li>
            <span className="gantt-legend__swatch gantt-legend__swatch--phase" />
            Phase
          </li>
          <li>
            <span className="gantt-legend__swatch gantt-legend__swatch--current" />
            Phase en cours
          </li>
          <li>
            <span className="gantt-legend__swatch gantt-legend__swatch--today" />
            Aujourd'hui
          </li>
          <li>
            <span className="gantt-legend__swatch gantt-legend__swatch--late" />
            En retard
          </li>
        </ul>
        <button
          type="button"
          className="roadmap-export"
          onClick={() => setPrinting(true)}
          disabled={items.length === 0 || printing}
          title="Vue globale de la feuille de route, filtres appliqués, sur une page"
        >
          <FileDown size={15} strokeWidth={1.75} aria-hidden="true" />
          Exporter en PDF
        </button>
      </div>

      {printing &&
        createPortal(
          <RoadmapPrintView
            groups={groups}
            start={range.start}
            end={range.end}
            today={today}
            summary={printSummary}
            onDone={() => setPrinting(false)}
          />,
          document.body,
        )}

      {items.length === 0 ? (
        <p className="projects-roadmap__empty">
          {filtered
            ? "Aucun projet ne correspond à ces filtres."
            : "Aucun projet actif n'a d'échéance pour l'instant."}
        </p>
      ) : (
        <div className="gantt">
          <div className="gantt__row gantt__row--head">
            <div className="gantt__label gantt__label--head">Projet</div>
            <div className="gantt__scale">
              {zoom === "all" ? (
                <div className="gantt__period gantt__period--years">
                  {years.map((segment) => (
                    <span key={segment.key} style={{ left: `${segment.offset}%`, width: `${segment.width}%` }}>
                      {segment.label}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="gantt__period">
                  <button
                    type="button"
                    className="gantt__nav"
                    onClick={() => setPageStart(shiftUnit(pageStart, pageUnit, -1))}
                    aria-label="Période précédente"
                  >
                    <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <strong>{periodLabel(periodStart, periodEnd, zoom)}</strong>
                  <button
                    type="button"
                    className="gantt__nav"
                    onClick={() => setPageStart(shiftUnit(pageStart, pageUnit, 1))}
                    aria-label="Période suivante"
                  >
                    <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {!showsToday && (
                    <button type="button" className="gantt__today-button" onClick={() => setPageStart(unitStart(today, pageUnit))}>
                      Aujourd'hui
                    </button>
                  )}
                </div>
              )}
              <div className="gantt__ticks">
                {segments.map((segment) => (
                  <span
                    key={segment.key}
                    className={segment.weekend ? "is-weekend" : undefined}
                    style={{ left: `${segment.offset}%`, width: `${segment.width}%` }}
                  >
                    {segment.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="gantt__body">
            <div className="gantt__grid" aria-hidden="true">
              {segments.map((segment) => (
                <span
                  key={segment.key}
                  className={`gantt__cell${segment.weekend ? " gantt__cell--weekend" : ""}`}
                  style={{ left: `${segment.offset}%`, width: `${segment.width}%` }}
                />
              ))}
              {showsToday && (
                <span
                  className="gantt__today"
                  style={{ left: `${((daysBetween(periodStart, today) + 0.5) / totalDays) * 100}%` }}
                />
              )}
            </div>

            {groups.map((group) => (
              <div key={group.key} role="group" aria-label={group.label || undefined}>
                {group.label && (
                  <div className="gantt__group">
                    <span>{group.label}</span>
                    <small>{group.items.length}</small>
                  </div>
                )}
                {group.items.map((item) => (
                  <GanttRow
                    key={`${group.key}-${item.project.id}`}
                    item={item}
                    place={place}
                    percent={percent}
                    periodEnd={periodEnd}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {unplaced > 0 && (
        <p className="projects-roadmap__footnote">
          {unplaced} projet{unplaced > 1 ? "s" : ""} actif{unplaced > 1 ? "s" : ""} sans échéance non placé
          {unplaced > 1 ? "s" : ""}.
        </p>
      )}
    </>
  );
}

interface GanttRowProps {
  item: GanttItem;
  place: (start: Date, endExclusive: Date | null) => { left: number; width: number; clipStart: boolean; clipEnd: boolean } | null;
  percent: (date: Date) => number;
  periodEnd: Date;
  onOpen: (project: Project) => void;
}

const ENTRY_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

function GanttRow({ item, place, percent, periodEnd, onOpen }: GanttRowProps) {
  const { project, start, end, late } = item;
  const progress = projectProgress(project);
  const startLabel = START_FORMAT.format(start);
  // `end` vient de l'échéance du projet, ou à défaut de la dernière phase :
  // jamais `project.deadline` directement, qui peut être vide.
  const endLabel = end ? START_FORMAT.format(end) : null;
  const period = endLabel ? `du ${startLabel} au ${endLabel}` : `en production depuis le ${startLabel}`;
  const endExclusive = end ? new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1) : null;
  const lifespan = place(start, endExclusive);
  // Hors période : un repère indique de quel côté se trouve le projet.
  const offscreen = lifespan ? null : start >= periodEnd ? "after" : "before";
  const phases = project.phases;
  const currentPhaseId = project.current_phase?.id;
  const detailed = phases.length > 0;
  const tone = `project-cover--tone-${coverTone(project.id)}`;
  // Une couleur par phase, tirée de son nom (voir `phaseTones`).
  const tones = phaseTones(project.phases.map((phase) => phase.name));

  // Avancement placé sur toute la durée du projet, puis rapporté à la
  // portion visible (sinon une barre rognée mentirait).
  let fill = progress;
  if (lifespan && endExclusive && lifespan.width > 0) {
    const span = daysBetween(start, endExclusive);
    const reachedDay = new Date(start.getFullYear(), start.getMonth(), start.getDate() + Math.round((span * progress) / 100));
    fill = Math.min(100, Math.max(0, ((percent(reachedDay) - lifespan.left) / lifespan.width) * 100));
  }

  return (
    <div className="gantt__row">
      <button type="button" className="gantt__label" onClick={() => onOpen(project)}>
        <ProjectCover project={project} size="mini" />
        <span className="gantt__label-copy">
          <strong>{project.name}</strong>
          <small>
            {teamLabel(project)}
            {projectStateLabel(project) && ` · ${projectStateLabel(project)}`}
            {detailed && ` · ${progress} %`}
          </small>
        </span>
      </button>
      <div className="gantt__track">
        {!lifespan && offscreen === "before" && (
          <span className="gantt__offscreen gantt__offscreen--before">
            <ChevronLeft size={13} strokeWidth={1.75} aria-hidden="true" />
            Échéance {endLabel}
          </span>
        )}
        {!lifespan && offscreen === "after" && (
          <span className="gantt__offscreen gantt__offscreen--after">
            Début {startLabel}
            <ChevronRight size={13} strokeWidth={1.75} aria-hidden="true" />
          </span>
        )}
        {lifespan && (
          <button
            type="button"
            className={[
              detailed ? "gantt__lifespan" : "gantt__bar",
              tone,
              end ? "" : "gantt__bar--open",
              lifespan.clipStart ? "gantt__bar--clip-start" : "",
              lifespan.clipEnd ? "gantt__bar--clip-end" : "",
              late ? "gantt__bar--late" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ left: `${lifespan.left}%`, width: `max(8px, ${lifespan.width}%)` }}
            onClick={() => onOpen(project)}
            title={`${project.name} — ${period} · ${progress} %${late ? " · échéance dépassée" : ""}`}
            aria-label={`${project.name}, ${period}, ${progress} % des tâches terminées${late ? ", échéance dépassée" : ""}`}
          >
            {!detailed && (
              <>
                <span className="gantt__bar-progress" style={{ width: `${fill}%` }} />
                {lifespan.width >= 8 && <span className="gantt__bar-label">{progress} %</span>}
              </>
            )}
          </button>
        )}
        {phases.map((phase, index) => {
          const phaseTone = `project-cover--tone-${tones[index]}`;
          const phaseStart = parseIsoDate(phase.start_date);
          const due = parseIsoDate(phase.due_date);
          const position = place(startOfDay(phaseStart), new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1));
          if (!position) return null;
          const dates = `${ENTRY_FORMAT.format(phaseStart)} → ${ENTRY_FORMAT.format(due)}`;
          const current = phase.id === currentPhaseId;
          return (
            <button
              key={phase.id}
              type="button"
              className={`gantt__phase ${phaseTone}${current ?" gantt__phase--current" : ""}${position.clipStart ? " gantt__bar--clip-start" : ""}${position.clipEnd ? " gantt__bar--clip-end" : ""}`}
              style={{ left: `${position.left}%`, width: `max(6px, ${position.width}%)` }}
              onClick={() => onOpen(project)}
              title={`${phase.name} · ${dates}${current ? " · phase en cours" : ""}`}
              aria-label={`${project.name}, phase ${phase.name}, ${dates}${current ? ", en cours" : ""}`}
            >
              {position.width >= 6 && <span>{phase.name}</span>}
            </button>
          );
        })}
        {project.milestones.map((milestone) => {
          const day = parseIsoDate(milestone.date);
          const position = place(startOfDay(day), new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1));
          if (!position) return null;
          const label = `${milestone.name} · ${START_FORMAT.format(day)}`;
          return (
            <button
              key={milestone.id}
              type="button"
              className="gantt__milestone"
              style={{ left: `${position.left + position.width / 2}%` }}
              onClick={() => onOpen(project)}
              title={`Jalon : ${label}`}
              aria-label={`${project.name}, jalon ${label}`}
            />
          );
        })}
      </div>
    </div>
  );
}
