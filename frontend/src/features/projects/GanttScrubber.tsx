import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { buildSegments, daysBetween, type Segment, shiftUnit, slice, type Unit, unitStart } from "./ganttTime";
import "./GanttScrubber.css";

const QUARTER_FROM_MONTHS = 15;
const DAY_LABEL = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });

interface GanttScrubberProps {
  /** Étendue de toute la feuille de route. */
  rangeStart: Date;
  rangeEnd: Date;
  /** Période affichée par le diagramme. */
  periodStart: Date;
  periodEnd: Date;
  today: Date;
  /** Pas du glissement : graduation de l'échelle affichée (jour, semaine, mois). */
  step: Unit;
  onMove: (start: Date) => void;
}

/** Jour décalé de `days` jours, à minuit (insensible aux changements d'heure). */
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function quarterLabel(date: Date): string {
  return `T${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`;
}

/**
 * Barre glissante sous la feuille de route (session du 2026-12-01) : toute
 * l'étendue des projets en miniature, la période affichée en fenêtre qu'on
 * fait glisser (souris, doigt ou flèches du clavier). Un clic à côté de la
 * fenêtre la centre sur ce point.
 */
export function GanttScrubber({ rangeStart, rangeEnd, periodStart, periodEnd, today, step, onMove }: GanttScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: Date } | null>(null);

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

  function dateAt(clientX: number): Date {
    const rect = trackRef.current!.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return addDays(start, Math.round(ratio * total));
  }

  function onWindowDown(event: PointerEvent<HTMLDivElement>) {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, start: periodStart };
  }

  function onWindowMove(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || !trackRef.current) return;
    const days = Math.round(((event.clientX - drag.current.x) / trackRef.current.getBoundingClientRect().width) * total);
    moveTo(addDays(drag.current.start, days));
  }

  function onWindowUp(event: PointerEvent<HTMLDivElement>) {
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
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
          className="gantt-scrubber__window"
          style={{ left: `${percent(periodStart)}%`, width: `${(windowDays / total) * 100}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Période affichée"
          aria-valuemin={0}
          aria-valuemax={total - windowDays}
          aria-valuenow={daysBetween(start, periodStart)}
          aria-valuetext={`du ${DAY_LABEL.format(periodStart)} au ${DAY_LABEL.format(lastDay)}`}
          onPointerDown={onWindowDown}
          onPointerMove={onWindowMove}
          onPointerUp={onWindowUp}
          onPointerCancel={onWindowUp}
          onKeyDown={onKeyDown}
        />
      </div>
    </div>
  );
}
