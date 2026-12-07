import { AlertTriangle, BarChart3, CalendarDays, ClipboardList, FolderKanban, ListChecks, ShieldCheck } from "lucide-react";
import type { ViewName } from "../types/navigation";
import "./BinderTabs.css";

interface BinderTabsProps {
  activeView: ViewName | null;
  onNavigate: (view: ViewName) => void;
  showAdministration: boolean;
  showSheets?: boolean;
}

const NAV_ITEMS: { view: ViewName; label: string; Icon: typeof FolderKanban }[] = [
  { view: "projects", label: "Projets", Icon: FolderKanban },
  { view: "tasks", label: "Tâches", Icon: ListChecks },
  { view: "incidents", label: "Incidents", Icon: AlertTriangle },
  { view: "planning", label: "Planning", Icon: CalendarDays },
  { view: "stats", label: "Statistiques", Icon: BarChart3 },
];

const SHEETS_ITEM = { view: "sheets" as ViewName, label: "Fiches projets", Icon: ClipboardList };

export function BinderTabs({ activeView, onNavigate, showAdministration, showSheets = false }: BinderTabsProps) {
  const base = showSheets ? [...NAV_ITEMS.slice(0, 4), SHEETS_ITEM, ...NAV_ITEMS.slice(4)] : NAV_ITEMS;
  const items = showAdministration
    ? [...base, { view: "administration" as ViewName, label: "Administration", Icon: ShieldCheck }]
    : base;

  return (
    <div className="binder-tabs" role="tablist" aria-label="Navigation principale">
      {items.map(({ view, label, Icon }) => (
        <button
          key={view}
          type="button"
          role="tab"
          aria-selected={activeView === view}
          className={`binder-tab${activeView === view ? " binder-tab--active" : ""}`}
          onClick={() => onNavigate(view)}
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
