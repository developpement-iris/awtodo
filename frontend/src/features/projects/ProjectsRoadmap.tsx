import { ChevronLeft, ChevronRight, FileDown } from "lucide-react";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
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
import { GanttScrubber } from "./GanttScrubber";
import { RoadmapCustomizePanel } from "./RoadmapCustomizePanel";
import { RoadmapPrintView } from "./RoadmapPrintView";
import {
  contributors,
  type FilterKey,
  type GroupBy,
  INDIVIDUAL_TEAM,
  matchesFilters,
  NONE,
  readPrefs,
  type RoadmapPrefs,
  stateKey,
  storePrefs,
} from "./roadmapPrefs";

const ZOOM_STORAGE_KEY = "awtodo:projects-gantt-zoom";
const START_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });
const RANGE_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

type View = "gantt" | "workload";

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

const FILTER_LABELS: Record<FilterKey, string> = {
  states: "État",
  priorities: "Priorité",
  teams: "Groupe",
  people: "Personnes",
  domains: "Domaine",
  services: "Service",
};

/** Échelle dont les graduations conviennent à une durée en jours. */
function zoomForSpan(days: number): Zoom {
  if (days <= 10) return "week";
  if (days <= 45) return "month";
  if (days <= 130) return "quarter";
  if (days <= 550) return "year";
  return "all";
}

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
      push(stateKey(project), projectStateLabel(project) ?? "État non défini", item);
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
  const [prefs, setPrefs] = useState<RoadmapPrefs>(readPrefs);

  function changePrefs(next: RoadmapPrefs) {
    setPrefs(next);
    storePrefs(next);
  }

  const active = useMemo(
    () =>
      projects
        .filter((project) => project.status === "actif")
        .sort((a, b) => a.name.localeCompare(b.name, "fr")),
    [projects],
  );
  const shown = useMemo(
    () =>
      active.filter(
        (project) => !prefs.hiddenProjects.includes(project.id) && matchesFilters(project, prefs.filters),
      ),
    [active, prefs.filters, prefs.hiddenProjects],
  );
  const filtered = shown.length !== active.length;

  const options = useMemo((): Record<FilterKey, { value: string; label: string }[]> => {
    const teams = new Map<string, string>();
    const people = new Map<string, string>();
    for (const project of active) {
      if (project.team && project.team_name) teams.set(project.team, project.team_name);
      for (const membership of contributors(project)) people.set(membership.user.id, memberName(membership));
    }
    const sorted = (entries: Iterable<[string, string]>) =>
      [...entries].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "fr"));
    const teamOptions = sorted(teams.entries());
    if (active.some((project) => project.team === null)) {
      teamOptions.push({ value: INDIVIDUAL_TEAM, label: "Projets individuels" });
    }
    const withNone = (list: { value: string; label: string }[], missing: boolean, label: string) =>
      missing && list.length > 0 ? [...list, { value: NONE, label }] : list;
    const usedPriorities = new Set<string>(active.map((project) => project.priority ?? NONE));
    return {
      states: [
        ...distinctOptions(active.map((project) => projectStateLabel(project) ?? "")).sort(
          (a, b) => phaseRank(a.label) - phaseRank(b.label) || a.label.localeCompare(b.label, "fr"),
        ),
        ...(active.some((project) => !projectStateLabel(project)) ? [{ value: NONE, label: "Non défini" }] : []),
      ],
      priorities: PRIORITY_OPTIONS.filter((option) => usedPriorities.has(option.value)),
      teams: teamOptions,
      people: sorted(people.entries()),
      domains: withNone(
        distinctOptions(active.map((project) => project.domain)),
        active.some((project) => !project.domain),
        "Sans domaine",
      ),
      services: withNone(
        distinctOptions(active.flatMap((project) => project.services)),
        active.some((project) => project.services.length === 0),
        "Sans service",
      ),
    };
  }, [active]);

  // Rappel des filtres, à l'écran et dans l'en-tête de l'export PDF.
  const summary = useMemo(() => {
    const parts: string[] = [];
    for (const key of Object.keys(FILTER_LABELS) as FilterKey[]) {
      const selected = prefs.filters[key];
      if (selected.length === 0) continue;
      const labels = selected.map((value) => options[key].find((option) => option.value === value)?.label ?? value);
      parts.push(`${FILTER_LABELS[key]} : ${labels.join(", ")}`);
    }
    const hidden = prefs.hiddenProjects.filter((id) => active.some((project) => project.id === id)).length;
    if (hidden > 0) parts.push(`${hidden} projet${hidden > 1 ? "s" : ""} masqué${hidden > 1 ? "s" : ""}`);
    return parts.join(" · ");
  }, [prefs.filters, prefs.hiddenProjects, options, active]);

  return (
    <section className="projects-roadmap" aria-labelledby="projects-roadmap-title">
      <header className="projects-roadmap__header">
        <div>
          <h2 id="projects-roadmap-title">Feuille de route</h2>
          <p>
            {view === "gantt"
              ? "Projets actifs, leurs phases et leurs jalons, saisis dans l'onglet Planification de chaque projet."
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

      <div className="roadmap-toolbar">
        <RoadmapCustomizePanel
          prefs={prefs}
          onChange={changePrefs}
          options={options}
          projects={active}
          ganttOptions={view === "gantt"}
        />
        <p className="roadmap-toolbar__summary">
          {summary
            ? `${shown.length} projet${shown.length > 1 ? "s" : ""} sur ${active.length} · ${summary}`
            : `Tous les projets actifs (${active.length}).`}
        </p>
      </div>

      {view === "gantt" ? (
        <GanttView projects={shown} prefs={prefs} filtered={filtered} printSummary={summary} onOpen={onOpen} />
      ) : (
        <ProjectsWorkload
          projectIds={filtered ? shown.map((project) => project.id) : null}
          personIds={prefs.filters.people}
          projects={active}
          onOpen={onOpen}
        />
      )}
    </section>
  );
}

interface GanttViewProps {
  projects: Project[];
  prefs: RoadmapPrefs;
  filtered: boolean;
  /** Filtres actifs, rappelés dans l'en-tête de l'export PDF. */
  printSummary: string;
  onOpen: (project: Project) => void;
}

function GanttView({ projects, prefs, filtered, printSummary, onOpen }: GanttViewProps) {
  const { groupBy, compact, showPhases, showMilestones } = prefs;
  const today = useMemo(() => startOfDay(new Date()), []);
  const [zoom, setZoom] = useState<Zoom>(() => readStored(ZOOM_STORAGE_KEY, ZOOM_ORDER, "quarter"));
  // Début de la période consultée pour les échelles paginées (pas la vue globale).
  const [pageStart, setPageStart] = useState(() => unitStart(today, zoom === "all" ? "quarter" : zoom));
  const [printing, setPrinting] = useState(false);
  // Vue globale réduite à l'aide de la barre glissante, `null` = toute l'étendue.
  const [globalWindow, setGlobalWindow] = useState<{ start: Date; end: Date } | null>(null);
  // Fin réglée avec les poignées de la barre glissante (échelles paginées),
  // `null` = une période entière de l'échelle choisie.
  const [customEnd, setCustomEnd] = useState<Date | null>(null);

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
  // La fenêtre choisie reste dans l'étendue, qui change avec les filtres.
  const globalView = useMemo(() => {
    if (!globalWindow) return range;
    const start = globalWindow.start > range.start ? globalWindow.start : range.start;
    const end = globalWindow.end < range.end ? globalWindow.end : range.end;
    return start < end ? { start, end } : range;
  }, [globalWindow, range]);
  const narrowed = globalView.start > range.start || globalView.end < range.end;
  const periodStart = zoom === "all" ? globalView.start : pageStart;
  const pageEnd = customEnd && customEnd > pageStart ? customEnd : shiftUnit(pageStart, pageUnit, 1);
  const periodEnd = zoom === "all" ? globalView.end : pageEnd;
  const resized = zoom !== "all" && pageEnd.getTime() !== shiftUnit(pageStart, pageUnit, 1).getTime();

  // Étendue de la barre glissante, fixe pendant un glissement : en vue
  // globale, toute la feuille de route ; sinon, une période de marge de chaque
  // côté (aujourd'hui compris), pour que la fenêtre puisse sortir des projets.
  const scrubberRange = useMemo(() => {
    if (zoom === "all") return range;
    const from = range.start < today ? range.start : today;
    const to = range.end > today ? range.end : today;
    return {
      start: shiftUnit(unitStart(from, pageUnit), pageUnit, -1),
      end: shiftUnit(unitStart(to, pageUnit), pageUnit, 2),
    };
  }, [zoom, range, today, pageUnit]);

  // Fenêtre déplacée sur une échelle paginée : sa durée est conservée.
  function movePage(start: Date) {
    if (customEnd) setCustomEnd(shiftUnit(start, "day", daysBetween(pageStart, pageEnd)));
    setPageStart(start);
  }

  function shiftPage(step: number) {
    setPageStart(shiftUnit(pageStart, pageUnit, step));
    if (customEnd) setCustomEnd(shiftUnit(customEnd, pageUnit, step));
  }

  function moveGlobalView(start: Date) {
    const months =
      (globalView.end.getFullYear() - globalView.start.getFullYear()) * 12 +
      globalView.end.getMonth() -
      globalView.start.getMonth();
    const end = shiftUnit(start, "month", months);
    // Ne pas déborder de l'étendue, sinon la fenêtre rétrécirait.
    if (end > range.end) setGlobalWindow({ start: shiftUnit(range.end, "month", -months), end: range.end });
    else setGlobalWindow({ start, end });
  }
  const totalDays = daysBetween(periodStart, periodEnd);
  const showsToday = today >= periodStart && today < periodEnd;
  // La barre glissante peut décaler la période hors des bornes d'un mois, d'un trimestre…
  const aligned = zoom === "all" || (!resized && unitStart(pageStart, pageUnit).getTime() === pageStart.getTime());
  const heading = aligned
    ? periodLabel(periodStart, periodEnd, zoom)
    : `${RANGE_FORMAT.format(periodStart)} – ${START_FORMAT.format(shiftUnit(periodEnd, "day", -1))}`;

  function changeZoom(next: Zoom) {
    // Reste autour d'aujourd'hui s'il est visible, sinon autour de la
    // période actuellement consultée.
    if (next !== "all") setPageStart(unitStart(showsToday ? today : periodStart, next));
    setCustomEnd(null);
    setZoom(next);
    store(ZOOM_STORAGE_KEY, next);
  }

  const groups = useMemo(() => groupItems(items, groupBy), [items, groupBy]);
  // Graduations adaptées à la durée affichée quand la fenêtre a été redimensionnée.
  const tickZoom: Zoom = resized ? zoomForSpan(daysBetween(periodStart, periodEnd)) : zoom;
  const segments = useMemo(
    () => buildSegments(periodStart, periodEnd, tickZoom),
    [periodStart, periodEnd, tickZoom],
  );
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
          {showPhases && (
            <>
              <li>
                <span className="gantt-legend__swatch gantt-legend__swatch--phase" />
                Phase
              </li>
              <li>
                <span className="gantt-legend__swatch gantt-legend__swatch--current" />
                Phase en cours
              </li>
            </>
          )}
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

      {items.length > 0 && (
        <GanttScrubber
          rangeStart={scrubberRange.start}
          rangeEnd={scrubberRange.end}
          periodStart={periodStart}
          periodEnd={periodEnd}
          today={today}
          step={ZOOMS[zoom].minor}
          onMove={zoom === "all" ? moveGlobalView : movePage}
          onResize={(start, end) => {
            if (zoom === "all") {
              setGlobalWindow({ start, end });
            } else {
              setPageStart(start);
              setCustomEnd(end);
            }
          }}
          onReset={
            zoom === "all"
              ? narrowed
                ? () => setGlobalWindow(null)
                : undefined
              : resized
                ? () => setCustomEnd(null)
                : undefined
          }
          resetLabel={zoom === "all" ? "Tout afficher" : `Revenir à : ${ZOOMS[zoom].label}`}
        />
      )}

      {printing &&
        createPortal(
          <RoadmapPrintView
            groups={groups}
            start={globalView.start}
            end={globalView.end}
            today={today}
            summary={printSummary}
            showPhases={showPhases}
            showMilestones={showMilestones}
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
        <div className={`gantt${compact ? " gantt--compact" : ""}`}>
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
                    onClick={() => shiftPage(-1)}
                    aria-label="Période précédente"
                  >
                    <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <strong>{heading}</strong>
                  <button
                    type="button"
                    className="gantt__nav"
                    onClick={() => shiftPage(1)}
                    aria-label="Période suivante"
                  >
                    <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {!showsToday && (
                    <button type="button" className="gantt__today-button" onClick={() => {
                        setPageStart(unitStart(today, pageUnit));
                        setCustomEnd(null);
                      }}
                    >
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
                    showPhases={showPhases}
                    showMilestones={showMilestones}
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
  showPhases: boolean;
  showMilestones: boolean;
  onOpen: (project: Project) => void;
}

const ENTRY_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

function GanttRow({ item, place, percent, periodEnd, showPhases, showMilestones, onOpen }: GanttRowProps) {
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
  // Phases masquées : le projet redevient une barre d'avancement.
  const phases = showPhases ? project.phases : [];
  const currentPhaseId = project.current_phase?.id;
  const detailed = phases.length > 0;
  const tone = `project-cover--tone-${coverTone(project.id)}`;
  // Une couleur par phase, tirée de son nom (voir `phaseTones`).
  const tones = phaseTones(phases.map((phase) => phase.name));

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
        {(showMilestones ? project.milestones : []).map((milestone) => {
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
