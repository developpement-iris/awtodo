import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { AnchoredPanel } from "../../components/AnchoredPanel";
import type { Project } from "../../types/watodo";
import { type FilterKey, type GroupBy, type RoadmapPrefs, DEFAULT_PREFS, activeFilterCount } from "./roadmapPrefs";
import "./RoadmapCustomizePanel.css";

export interface Option {
  value: string;
  label: string;
}

const GROUP_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: "none", label: "Aucun" },
  { value: "team", label: "Groupe" },
  { value: "phase", label: "État" },
  { value: "domain", label: "Domaine" },
  { value: "service", label: "Service" },
];

interface RoadmapCustomizePanelProps {
  prefs: RoadmapPrefs;
  onChange: (prefs: RoadmapPrefs) => void;
  options: Record<FilterKey, Option[]>;
  /** Projets actifs, dans l'ordre alphabétique, pour la liste à décocher. */
  projects: Project[];
  /** Options d'affichage propres au calendrier (masquées sur la vue Charge). */
  ganttOptions: boolean;
}

const FILTER_SECTIONS: { key: FilterKey; label: string }[] = [
  { key: "states", label: "État" },
  { key: "priorities", label: "Priorité" },
  { key: "teams", label: "Groupe" },
  { key: "people", label: "Personnes" },
  { key: "domains", label: "Domaine" },
  { key: "services", label: "Service" },
];

/**
 * Bouton « Personnaliser » de la feuille de route et son panneau (session du
 * 2026-12-01), sur le modèle d'un panneau de puces : affichage, regroupement,
 * filtres à choix multiples et projets à décocher un par un.
 */
export function RoadmapCustomizePanel({ prefs, onChange, options, projects, ganttOptions }: RoadmapCustomizePanelProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const count = activeFilterCount(prefs);

  function toggleFilter(key: FilterKey, value: string) {
    const list = prefs.filters[key];
    const next = list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
    onChange({ ...prefs, filters: { ...prefs.filters, [key]: next } });
  }

  function toggleProject(id: string) {
    const hidden = prefs.hiddenProjects.includes(id)
      ? prefs.hiddenProjects.filter((item) => item !== id)
      : [...prefs.hiddenProjects, id];
    onChange({ ...prefs, hiddenProjects: hidden });
  }

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={`roadmap-customize__trigger${open ? " is-open" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <SlidersHorizontal size={15} strokeWidth={1.75} aria-hidden="true" />
        Personnaliser
        {count > 0 && <span className="roadmap-customize__count">{count}</span>}
      </button>
      {count > 0 && (
        <button
          type="button"
          className="roadmap-filters__reset"
          onClick={() => onChange({ ...prefs, filters: DEFAULT_PREFS.filters, hiddenProjects: [] })}
        >
          <RotateCcw size={13} strokeWidth={1.75} aria-hidden="true" />
          Tout réafficher
        </button>
      )}

      {open && (
        <AnchoredPanel anchorRef={anchorRef} onClose={() => setOpen(false)} width="auto" className="roadmap-customize">
          <div role="dialog" aria-label="Personnaliser la feuille de route">
            {ganttOptions && (
              <>
                <Section title="Affichage">
                  <Chip active={prefs.compact} onClick={() => onChange({ ...prefs, compact: !prefs.compact })}>
                    Compact
                  </Chip>
                  <Chip active={prefs.showPhases} onClick={() => onChange({ ...prefs, showPhases: !prefs.showPhases })}>
                    Phases
                  </Chip>
                  <Chip
                    active={prefs.showMilestones}
                    onClick={() => onChange({ ...prefs, showMilestones: !prefs.showMilestones })}
                  >
                    Jalons
                  </Chip>
                </Section>
                <Section title="Regrouper par">
                  {GROUP_OPTIONS.map((option) => (
                    <Chip
                      key={option.value}
                      active={prefs.groupBy === option.value}
                      onClick={() => onChange({ ...prefs, groupBy: option.value })}
                    >
                      {option.label}
                    </Chip>
                  ))}
                </Section>
              </>
            )}

            <p className="roadmap-customize__heading">
              Filtres <span>(plusieurs choix possibles)</span>
            </p>
            {FILTER_SECTIONS.map(({ key, label }) =>
              options[key].length === 0 ? null : (
                <Section key={key} title={label} sub>
                  {options[key].map((option) => (
                    <Chip
                      key={option.value}
                      active={prefs.filters[key].includes(option.value)}
                      onClick={() => toggleFilter(key, option.value)}
                    >
                      {option.label}
                    </Chip>
                  ))}
                </Section>
              ),
            )}

            <Section
              title="Projets affichés"
              action={
                prefs.hiddenProjects.length > 0 ? (
                  <button type="button" onClick={() => onChange({ ...prefs, hiddenProjects: [] })}>
                    Tout cocher
                  </button>
                ) : (
                  <button type="button" onClick={() => onChange({ ...prefs, hiddenProjects: projects.map((p) => p.id) })}>
                    Tout décocher
                  </button>
                )
              }
            >
              {projects.map((project) => {
                const shown = !prefs.hiddenProjects.includes(project.id);
                return (
                  <Chip
                    key={project.id}
                    active={false}
                    pressed={shown}
                    muted={!shown}
                    onClick={() => toggleProject(project.id)}
                  >
                    {project.name}
                  </Chip>
                );
              })}
            </Section>
          </div>
        </AnchoredPanel>
      )}
    </>
  );
}

function Section({
  title,
  sub = false,
  action,
  children,
}: {
  title: string;
  sub?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={`roadmap-customize__section${sub ? " roadmap-customize__section--sub" : ""}`}>
      <div className="roadmap-customize__title">
        <h4>{title}</h4>
        {action}
      </div>
      <div className="roadmap-customize__chips">{children}</div>
    </section>
  );
}

function Chip({
  active,
  pressed = active,
  muted = false,
  onClick,
  children,
}: {
  active: boolean;
  /** État annoncé aux lecteurs d'écran, quand il diffère de l'aspect « actif ». */
  pressed?: boolean;
  muted?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`roadmap-chip${active ? " is-active" : ""}${muted ? " is-muted" : ""}`}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
