import type { Project } from "../../types/watodo";
import { parseIsoDate } from "./projectDisplay";

/** Calculs de dates du Gantt de l'écran Projets, partagés entre la vue
 * à l'écran (`ProjectsRoadmap`) et l'export PDF (`RoadmapPrintView`). */

export const DAY_MS = 24 * 60 * 60 * 1000;

export type Unit = "day" | "week" | "month" | "quarter" | "year";
/** `all` : vue globale, toute l'étendue des projets affichés, sans navigation. */
export type Zoom = "week" | "month" | "quarter" | "year" | "all";

// Chaque échelle affiche UNE période qui occupe toute la largeur du
// diagramme (on navigue de période en période), découpée en graduations.
// La vue globale couvre, elle, toute la feuille de route, graduée par mois.
export const ZOOMS: Record<Zoom, { label: string; minor: Unit }> = {
  week: { label: "Semaine", minor: "day" },
  month: { label: "Mois", minor: "day" },
  quarter: { label: "Trimestre", minor: "week" },
  year: { label: "Année", minor: "month" },
  all: { label: "Vue globale", minor: "month" },
};
export const ZOOM_ORDER: Zoom[] = ["week", "month", "quarter", "year", "all"];

export interface GanttItem {
  project: Project;
  start: Date;
  /** `null` : projet déjà en production, barre ouverte vers la droite. */
  end: Date | null;
  late: boolean;
}

export interface GanttGroup {
  key: string;
  label: string;
  items: GanttItem[];
}

export interface Segment {
  key: string;
  label: string;
  /** Position et largeur en % de la période affichée. */
  offset: number;
  width: number;
  weekend?: boolean;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function daysBetween(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY_MS);
}

export function unitStart(date: Date, unit: Unit): Date {
  const d = startOfDay(date);
  switch (unit) {
    case "day":
      return d;
    case "week": {
      const weekday = d.getDay();
      d.setDate(d.getDate() - (weekday === 0 ? 6 : weekday - 1));
      return d;
    }
    case "month":
      return new Date(d.getFullYear(), d.getMonth(), 1);
    case "quarter":
      return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
    case "year":
      return new Date(d.getFullYear(), 0, 1);
  }
}

export function shiftUnit(date: Date, unit: Unit, step: number): Date {
  const d = new Date(date);
  if (unit === "day") d.setDate(d.getDate() + step);
  else if (unit === "week") d.setDate(d.getDate() + 7 * step);
  else if (unit === "month") d.setMonth(d.getMonth() + step);
  else if (unit === "quarter") d.setMonth(d.getMonth() + 3 * step);
  else d.setFullYear(d.getFullYear() + step);
  return d;
}

function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}

const MONTH_LONG = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" });
const MONTH_SHORT = new Intl.DateTimeFormat("fr-FR", { month: "short" });
const MONTH_NARROW = new Intl.DateTimeFormat("fr-FR", { month: "narrow" });
const WEEKDAY_SHORT = new Intl.DateTimeFormat("fr-FR", { weekday: "short" });
const DAY_MONTH = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

/** Au-delà, les mois de la vue globale passent à l'initiale (J, F, M…). */
const NARROW_MONTHS_FROM = 19;

export function periodLabel(start: Date, end: Date, zoom: Zoom): string {
  switch (zoom) {
    case "week": {
      const last = shiftUnit(start, "day", 6);
      return `Semaine ${isoWeek(start)} · ${DAY_MONTH.format(start)} – ${DAY_MONTH.format(last)} ${last.getFullYear()}`;
    }
    case "month":
      return MONTH_LONG.format(start);
    case "quarter":
      return `T${Math.floor(start.getMonth() / 3) + 1} ${start.getFullYear()}`;
    case "year":
      return String(start.getFullYear());
    case "all":
      return `${MONTH_LONG.format(start)} – ${MONTH_LONG.format(shiftUnit(end, "day", -1))}`;
  }
}

function minorLabel(date: Date, zoom: Zoom, narrow: boolean): string {
  if (zoom === "week") return `${WEEKDAY_SHORT.format(date)} ${date.getDate()}`;
  if (zoom === "month") return String(date.getDate());
  if (zoom === "quarter") return `S${isoWeek(date)}`;
  return (narrow ? MONTH_NARROW : MONTH_SHORT).format(date);
}

export function slice(periodStart: Date, periodEnd: Date, unit: Unit, label: (date: Date) => string): Segment[] {
  const total = daysBetween(periodStart, periodEnd);
  const segments: Segment[] = [];
  let cursor = unitStart(periodStart, unit);
  while (cursor < periodEnd) {
    const next = shiftUnit(cursor, unit, 1);
    // Une graduation peut chevaucher le début/la fin de la période : rognée.
    const from = cursor < periodStart ? periodStart : cursor;
    const to = next > periodEnd ? periodEnd : next;
    segments.push({
      key: cursor.toISOString(),
      label: label(cursor),
      offset: (daysBetween(periodStart, from) / total) * 100,
      width: (daysBetween(from, to) / total) * 100,
      weekend: unit === "day" && (cursor.getDay() === 0 || cursor.getDay() === 6),
    });
    cursor = next;
  }
  return segments;
}

export function buildSegments(periodStart: Date, periodEnd: Date, zoom: Zoom): Segment[] {
  const unit = ZOOMS[zoom].minor;
  const months = (periodEnd.getFullYear() - periodStart.getFullYear()) * 12 + periodEnd.getMonth() - periodStart.getMonth();
  const narrow = zoom === "all" && months >= NARROW_MONTHS_FROM;
  return slice(periodStart, periodEnd, unit, (date) => minorLabel(date, zoom, narrow));
}

/** Bandeau des années au-dessus des mois de la vue globale. */
export function buildYearSegments(periodStart: Date, periodEnd: Date): Segment[] {
  return slice(periodStart, periodEnd, "year", (date) => String(date.getFullYear()));
}

/** Étendue de la vue globale : du mois du plus ancien début au mois de la
 * plus lointaine échéance (phases et jalons compris), aujourd'hui toujours inclus. */
export function globalRange(items: GanttItem[], today: Date): { start: Date; end: Date } {
  let min = today;
  let max = today;
  for (const item of items) {
    if (item.start < min) min = item.start;
    if (item.end && item.end > max) max = item.end;
    for (const phase of item.project.phases) {
      const phaseStart = parseIsoDate(phase.start_date);
      const due = parseIsoDate(phase.due_date);
      if (phaseStart < min) min = phaseStart;
      if (due > max) max = due;
    }
    for (const milestone of item.project.milestones) {
      const day = parseIsoDate(milestone.date);
      if (day < min) min = day;
      if (day > max) max = day;
    }
  }
  return { start: unitStart(min, "month"), end: shiftUnit(unitStart(max, "month"), "month", 1) };
}

/** Position d'un intervalle [start, endExclusive[ rogné à la période, ou `null` s'il est hors période. */
export function placeInPeriod(periodStart: Date, periodEnd: Date, start: Date, endExclusive: Date | null) {
  if (endExclusive !== null && endExclusive <= periodStart) return null;
  if (start >= periodEnd) return null;
  const total = daysBetween(periodStart, periodEnd);
  const percent = (date: Date) => (daysBetween(periodStart, date) / total) * 100;
  const clipStart = start < periodStart;
  const clipEnd = endExclusive === null || endExclusive > periodEnd;
  const left = clipStart ? 0 : percent(start);
  const right = clipEnd ? 100 : percent(endExclusive!);
  return { left, width: right - left, clipStart, clipEnd };
}

export type Placement = NonNullable<ReturnType<typeof placeInPeriod>>;
