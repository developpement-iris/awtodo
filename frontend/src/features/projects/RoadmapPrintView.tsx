import { type CSSProperties, useEffect } from "react";
import {
  buildSegments,
  buildYearSegments,
  daysBetween,
  type GanttGroup,
  type GanttItem,
  periodLabel,
  placeInPeriod,
  startOfDay,
} from "./ganttTime";
import { coverTone, parseIsoDate, phaseTones, projectProgress, teamLabel } from "./projectDisplay";
import "./ProjectCover.css";
import "./RoadmapPrintView.css";

const EDITION_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const FILE_DATE = new Intl.DateTimeFormat("fr-CA", { year: "numeric", month: "2-digit", day: "2-digit" });

/** Hauteur disponible pour les lignes sur une page A4 paysage (marges, en-tête,
 * graduations et légende déduites), en mm. */
const ROWS_AREA_MM = 152;
const ROW_MAX_MM = 7;
const ROW_MIN_MM = 2.6;

interface RoadmapPrintViewProps {
  groups: GanttGroup[];
  start: Date;
  end: Date;
  today: Date;
  /** Filtres actifs, déjà mis en forme. */
  summary: string;
  showPhases: boolean;
  showMilestones: boolean;
  onDone: () => void;
}

/**
 * Export PDF de la feuille de route (session du 2026-12-01), par l'impression
 * du navigateur comme les fiches d'évaluation : toujours la vue globale, avec
 * les filtres et le regroupement de l'écran, sur une seule page A4 paysage —
 * la hauteur des lignes s'adapte au nombre de projets. Monté le temps
 * d'imprimer.
 */
export function RoadmapPrintView({
  groups,
  start,
  end,
  today,
  summary,
  showPhases,
  showMilestones,
  onDone,
}: RoadmapPrintViewProps) {
  useEffect(() => {
    const root = document.documentElement;
    const previousTitle = document.title;
    const previousTheme = root.dataset.theme;
    // Le nom de fichier proposé par le navigateur vient du titre de la page.
    document.title = `Feuille de route – ${FILE_DATE.format(today)}`;
    // Couleurs du thème clair sur papier, quel que soit le thème à l'écran.
    root.dataset.theme = "light";
    document.body.classList.add("is-printing-roadmap");
    const restore = () => {
      document.title = previousTitle;
      if (previousTheme) root.dataset.theme = previousTheme;
      else delete root.dataset.theme;
      document.body.classList.remove("is-printing-roadmap");
    };
    const finish = () => {
      restore();
      onDone();
    };
    window.addEventListener("afterprint", finish, { once: true });
    const frame = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", finish);
      restore();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Graduations de l'échelle « Année » (mois abrégés) : sur papier, la place
  // suffit toujours pour « juil. », jamais les initiales de la vue globale.
  const months = buildSegments(start, end, "year");
  const years = buildYearSegments(start, end);
  const total = daysBetween(start, end);
  const todayLeft = ((daysBetween(start, today) + 0.5) / total) * 100;
  const projectCount = new Set(groups.flatMap((group) => group.items.map((item) => item.project.id))).size;
  const rowCount = groups.reduce((sum, group) => sum + group.items.length + (group.label ? 1 : 0), 0);
  const rowMm = Math.min(ROW_MAX_MM, Math.max(ROW_MIN_MM, ROWS_AREA_MM / Math.max(rowCount, 1)));

  return (
    <div className="roadmap-print" style={{ "--roadmap-row": `${rowMm}mm` } as CSSProperties}>
      <header className="roadmap-print__header">
        <h1>Feuille de route · vue globale</h1>
        <p>
          Édition du {EDITION_FORMAT.format(today)} · {periodLabel(start, end, "all")} · {projectCount} projet
          {projectCount > 1 ? "s" : ""}
          {summary && ` · ${summary}`}
        </p>
      </header>

      <div className="roadmap-print__chart">
        <div className="roadmap-print__scale">
          <div className="roadmap-print__label" />
          <div className="roadmap-print__years">
            {years.map((segment) => (
              <span key={segment.key} style={{ left: `${segment.offset}%`, width: `${segment.width}%` }}>
                {segment.label}
              </span>
            ))}
          </div>
        </div>
        <div className="roadmap-print__scale">
          <div className="roadmap-print__label">Projet</div>
          <div className="roadmap-print__months">
            {months.map((segment) => (
              <span key={segment.key} style={{ left: `${segment.offset}%`, width: `${segment.width}%` }}>
                {segment.label}
              </span>
            ))}
          </div>
        </div>

        <div className="roadmap-print__body">
          <div className="roadmap-print__grid" aria-hidden="true">
            {months.map((segment) => (
              <span
                key={segment.key}
                className={new Date(segment.key).getMonth() === 0 ? "is-year-start" : undefined}
                style={{ left: `${segment.offset}%` }}
              />
            ))}
            <span className="roadmap-print__today" style={{ left: `${todayLeft}%` }}>
              <em>Aujourd'hui</em>
            </span>
          </div>

          {groups.map((group) => (
            <div key={group.key}>
              {group.label && <div className="roadmap-print__group">{group.label}</div>}
              {group.items.map((item) => (
                <PrintRow
                  key={`${group.key}-${item.project.id}`}
                  item={item}
                  start={start}
                  end={end}
                  showPhases={showPhases}
                  showMilestones={showMilestones}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <ul className="roadmap-print__legend">
        <li>
          <span className="roadmap-print__swatch roadmap-print__swatch--bar" />
          Projet (avancement des tâches)
        </li>
        {showPhases && (
          <>
            <li>
              <span className="roadmap-print__swatch roadmap-print__swatch--phase" />
              Phase
            </li>
            <li>
              <span className="roadmap-print__swatch roadmap-print__swatch--current" />
              Phase en cours
            </li>
          </>
        )}
        {showMilestones && (
          <li>
            <span className="roadmap-print__swatch roadmap-print__swatch--milestone" />
            Jalon
          </li>
        )}
        <li>
          <span className="roadmap-print__swatch roadmap-print__swatch--late" />
          Échéance dépassée
        </li>
        <li>
          <span className="roadmap-print__swatch roadmap-print__swatch--today" />
          Aujourd'hui
        </li>
      </ul>
    </div>
  );
}

interface PrintRowProps {
  item: GanttItem;
  start: Date;
  end: Date;
  showPhases: boolean;
  showMilestones: boolean;
}

function PrintRow({ item, start, end, showPhases, showMilestones }: PrintRowProps) {
  const { project, late } = item;
  const progress = projectProgress(project);
  const endExclusive = item.end
    ? new Date(item.end.getFullYear(), item.end.getMonth(), item.end.getDate() + 1)
    : null;
  const lifespan = placeInPeriod(start, end, item.start, endExclusive);
  const phases = showPhases ? project.phases : [];
  const detailed = phases.length > 0;
  const tone = `project-cover--tone-${coverTone(project.id)}`;
  const tones = phaseTones(phases.map((phase) => phase.name));
  const currentPhaseId = project.current_phase?.id;

  return (
    <div className="roadmap-print__row">
      <div className="roadmap-print__label" title={project.name}>
        <strong>{project.name}</strong>
        <small>{teamLabel(project)}</small>
      </div>
      <div className="roadmap-print__track">
        {lifespan && (
          <span
            className={[
              detailed ? "roadmap-print__lifespan" : "roadmap-print__bar",
              tone,
              item.end ? "" : "roadmap-print__bar--open",
              late ? "roadmap-print__bar--late" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ left: `${lifespan.left}%`, width: `max(1mm, ${lifespan.width}%)` }}
          >
            {!detailed && (
              <>
                <span className="roadmap-print__bar-progress" style={{ width: `${progress}%` }} />
                {lifespan.width >= 4 && <span className="roadmap-print__bar-label">{progress} %</span>}
              </>
            )}
          </span>
        )}
        {phases.map((phase, index) => {
          const due = parseIsoDate(phase.due_date);
          const position = placeInPeriod(
            start,
            end,
            startOfDay(parseIsoDate(phase.start_date)),
            new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1),
          );
          if (!position) return null;
          const current = phase.id === currentPhaseId;
          return (
            <span
              key={phase.id}
              className={`roadmap-print__phase project-cover--tone-${tones[index]}${current ? " roadmap-print__phase--current" : ""}`}
              style={{ left: `${position.left}%`, width: `max(0.8mm, ${position.width}%)` }}
            >
              {position.width >= 3 && phase.name}
            </span>
          );
        })}
        {(showMilestones ? project.milestones : []).map((milestone) => {
          const day = parseIsoDate(milestone.date);
          const position = placeInPeriod(start, end, startOfDay(day), new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1));
          if (!position) return null;
          return (
            <span
              key={milestone.id}
              className="roadmap-print__milestone"
              style={{ left: `${position.left + position.width / 2}%` }}
            >
              <i aria-hidden="true" />
              <em>{milestone.name}</em>
            </span>
          );
        })}
      </div>
    </div>
  );
}
