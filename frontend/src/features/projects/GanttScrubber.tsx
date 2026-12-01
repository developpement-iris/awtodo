import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { buildSegments, daysBetween, type Segment, shiftUnit, slice, type Unit, unitStart } from "./ganttTime";
import "./GanttScrubber.css";

const QUARTER_FROM_MONTHS = 15;
const DAY_LABEL = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });

interface GanttScrubberProps {
  /** Étendue de toute la feuille de route. */
  rangeStart: Date;
  rangeEnd: Date;
  /** Période affichée par le diagramme, `periodEnd` exclu. */
  periodStart: Date;
  periodEnd: Date;
  today: Date;
  /** Pas du glissement : graduation de l'échelle affichée (jour, semaine, mois). */
  step: Unit;
  /** Fenêtre déplacée : nouveau début, la durée est conservée par l'appelant. */
  onMove: (start: Date) => void;
  /** Bords de la fenêtre réglables (vue globale) : nouvelles bornes, au pas `step`. */
  onResize?: (start: Date, end: Date) => void;
  /** Bouton de retour à la taille d'origine, quand la fenêtre a été redimensionnée. */
  onReset?: () => void;
  resetLabel?: string;
}

type Drag = { mode: "move" | "start" | "end"; x: number; start: Date; end: Date };

/** Jour décalé de `days` jours, à minuit (insensible aux changements d'heure). */
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function quarterLabel(date: Date): string {
  return `T${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`;
}

/**
 * Barre glissante au-dessus du diagramme (session du 2026-12-01) : toute
 * l'étendue des projets en miniature, la période affichée en fenêtre qu'on
 * fait glisser (souris, doigt ou flèches du clavier). Un clic à côté de la
 * fenêtre la centre sur ce point. Les bords de la fenêtre se tirent pour
 * réduire ou élargir la période affichée.
 */
export function GanttScrubber({
  rangeStart,
  rangeEnd,
  periodStart,
  periodEnd,
  today,
  step,
  onMove,
  onResize,
  onReset,
  resetLabel = "Tout afficher",
}: GanttScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  // L'étendue couvre toujours la période affichée, même hors des projets.
  const start = periodStart < rangeStart ? unitStart(periodStart, "month") : rangeStart;
  const end = periodEnd > rangeEnd ? shiftUnit(unitStart(periodEnd, "month"), "month", 1) : rangeEnd;
  const total = Math.max(1, daysBetween(start, end));
  const percent = (date: Date) => (daysBetween(start, date) / total) * 100;
  const windowDays = daysBetween(periodStart, periodEnd);

  const months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
  const ticks: Segment[] =
    months >= QUARTER_FROM_MONTHS ? slice(start, end, "quarter", quarterLabel) : buildSegments(start, end, "year");

  function snapped(date: Date): Date {
    const snap = unitStart(date, step);
    // Arrondi au pas le plus proche plutôt qu'au précédent.
    const next = shiftUnit(snap, step, 1);
    return date.getTime() - snap.getTime() > next.getTime() - date.getTime() ? next : snap;
  }

  function moveTo(date: Date) {
    const latest = addDays(end, -windowDays);
    const bounded = date < start ? start : date > latest ? latest : date;
    const next = snapped(bounded);
    if (next.getTime() !== periodStart.getTime()) onMove(next);
  }

  function resize(edge: "start" | "end", date: Date, from: Drag) {
    if (!onResize) return;
    const bounded = snapped(date < start ? start : date > end ? end : date);
    if (edge === "start") {
      const latest = shiftUnit(from.end, step, -1);
      onResize(bounded > latest ? latest : bounded, from.end);
    } else {
      const earliest = shiftUnit(from.start, step, 1);
      onResize(from.start, bounded < earliest ? earliest : bounded);
    }
  }

  function dateAt(clientX: number): Date {
    const rect = trackRef.current!.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return addDays(start, Math.round(ratio * total));
  }

  function onDown(mode: Drag["mode"]) {
    return (event: PointerEvent<HTMLElement>) => {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { mode, x: event.clientX, start: periodStart, end: periodEnd };
    };
  }

  function onDragMove(event: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current || !trackRef.current) return;
    const days = Math.round(((event.clientX - current.x) / trackRef.current.getBoundingClientRect().width) * total);
    if (current.mode === "move") moveTo(addDays(current.start, days));
    else if (current.mode === "start") resize("start", addDays(current.start, days), current);
    else resize("end", addDays(current.end, days), current);
  }

  function onUp(event: PointerEvent<HTMLElement>) {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function onTrackDown(event: PointerEvent<HTMLDivElement>) {
    const center = dateAt(event.clientX);
    moveTo(addDays(center, -Math.round(windowDays / 2)));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, PageUp: -4, PageDown: 4 };
    if (event.key in moves) {
      event.preventDefault();
      const next = shiftUnit(periodStart, step, moves[event.key]);
      if (next >= start && addDays(next, windowDays) <= end) onMove(next);
    }
  }

  const showsToday = today >= start && today < end;
  const lastDay = addDays(periodEnd, -1);
  // Les mouvements d'une poignée remontent jusqu'à la fenêtre, qui les traite.
  const dragHandlers = { onPointerMove: onDragMove, onPointerUp: onUp, onPointerCancel: onUp };

  return (
    <div className="gantt-scrubber">
      <div className="gantt-scrubber__track" ref={trackRef} onPointerDown={onTrackDown}>
        {ticks.map((tick) => (
          <span key={tick.key} className="gantt-scrubber__tick" style={{ left: `${tick.offset}%`, width: `${tick.width}%` }}>
            {tick.label}
          </span>
        ))}
        {showsToday && <span className="gantt-scrubber__today" style={{ left: `${percent(today)}%` }} aria-hidden="true" />}
        <div
          className={`gantt-scrubber__window${onResize ? " gantt-scrubber__window--resizable" : ""}`}
          style={{ left: `${percent(periodStart)}%`, width: `${(windowDays / total) * 100}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Période affichée"
          aria-valuemin={0}
          aria-valuemax={total - windowDays}
          aria-valuenow={daysBetween(start, periodStart)}
          aria-valuetext={`du ${DAY_LABEL.format(periodStart)} au ${DAY_LABEL.format(lastDay)}`}
          onPointerDown={onDown("move")}
          onKeyDown={onKeyDown}
          {...dragHandlers}
        >
          {onResize && (
            <>
              <span
                className="gantt-scrubber__handle gantt-scrubber__handle--start"
                title="Tirer pour changer le début"
                onPointerDown={onDown("start")}
              />
              <span
                className="gantt-scrubber__handle gantt-scrubber__handle--end"
                title="Tirer pour changer la fin"
                onPointerDown={onDown("end")}
              />
            </>
          )}
        </div>
      </div>
      {onReset && (
        <button type="button" className="gantt-scrubber__reset" onClick={onReset}>
          {resetLabel}
        </button>
      )}
    </div>
  );
}
