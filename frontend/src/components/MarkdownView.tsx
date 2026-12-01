import type { ReactNode } from "react";
import "./MarkdownView.css";

// Rendu markdown minimal, texte entièrement libre (CLAUDE.md > Cahier des
// charges / Bloc-notes) : pas d'éditeur WYSIWYG, rendu en lecture seule.
// Génère des éléments React plutôt que du HTML injecté — pas de surface XSS,
// pas de dépendance ajoutée pour un sous-ensemble de syntaxe volontairement
// restreint (titres, gras/italique, code inline, liens, images, listes).

const INLINE_PATTERN = /(!\[[^\]]*\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
// Le CSP du site (`img-src 'self' data:`) bloque toute image externe : une image
// en http(s) s'afficherait cassée, on la propose donc en lien.
const EMBEDDED_IMAGE = /^data:image\//i;
const REMOTE_URL = /^https?:\/\//i;
// Schémas autorisés pour un lien (pentest 2026-11-20, AWT-07) : seuls http(s),
// mailto et les pièces jointes PDF en data-URL. Tout le reste — en particulier
// `javascript:` (XSS au clic, React ne le filtre pas) et `data:text/html` — est
// rendu en texte brut plutôt qu'en lien cliquable. Liste blanche volontaire :
// un schéma inconnu ou trafiqué (`java\tscript:`…) ne matche pas → neutralisé.
const SAFE_LINK_SCHEME = /^(?:https?:|mailto:|data:application\/pdf[;,])/i;

function safeLinkHref(url: string): string | undefined {
  return SAFE_LINK_SCHEME.test(url.trim()) ? url : undefined;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(INLINE_PATTERN).filter((part) => part.length > 0);
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    const imageMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(part);
    if (imageMatch) {
      if (EMBEDDED_IMAGE.test(imageMatch[2])) return <img key={key} src={imageMatch[2]} alt={imageMatch[1]} />;
      if (REMOTE_URL.test(imageMatch[2])) {
        return (
          <a key={key} href={imageMatch[2]} target="_blank" rel="noreferrer">
            {imageMatch[1] || imageMatch[2]}
          </a>
        );
      }
      return part;
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (linkMatch) {
      const href = safeLinkHref(linkMatch[2]);
      if (!href) return <span key={key}>{linkMatch[1]}</span>;
      return (
        <a key={key} href={href} target="_blank" rel="noreferrer">
          {linkMatch[1]}
        </a>
      );
    }
    return part;
  });
}

function renderLines(lines: string[], keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) nodes.push(<br key={`${keyPrefix}-br-${index}`} />);
    nodes.push(...renderInline(line, `${keyPrefix}-${index}`));
  });
  return nodes;
}

function isListLine(line: string, marker: RegExp): boolean {
  return marker.test(line);
}

const UNORDERED_MARKER = /^[-*]\s+/;
const ORDERED_MARKER = /^\d+\.\s+/;

export function MarkdownView({ content }: { content: string }) {
  if (!content.trim()) {
    return <p className="markdown-view__empty">Rien à afficher pour l'instant.</p>;
  }

  const blocks = content.replace(/\r\n/g, "\n").split(/\n{2,}/);

  return (
    <div className="markdown-view">
      {blocks.map((block, blockIndex) => {
        const lines = block.split("\n").filter((line) => line.length > 0);
        if (lines.length === 0) return null;
        const key = `block-${blockIndex}`;

        const headingMatch = /^(#{1,3})\s+(.*)$/.exec(lines[0]);
        if (headingMatch && lines.length === 1) {
          const level = headingMatch[1].length;
          const text = headingMatch[2];
          if (level === 1) return <h3 key={key}>{renderInline(text, key)}</h3>;
          if (level === 2) return <h4 key={key}>{renderInline(text, key)}</h4>;
          return <h5 key={key}>{renderInline(text, key)}</h5>;
        }

        if (lines.every((line) => isListLine(line, UNORDERED_MARKER))) {
          return (
            <ul key={key}>
              {lines.map((line, itemIndex) => (
                <li key={`${key}-${itemIndex}`}>{renderInline(line.replace(UNORDERED_MARKER, ""), `${key}-${itemIndex}`)}</li>
              ))}
            </ul>
          );
        }

        if (lines.every((line) => isListLine(line, ORDERED_MARKER))) {
          return (
            <ol key={key}>
              {lines.map((line, itemIndex) => (
                <li key={`${key}-${itemIndex}`}>{renderInline(line.replace(ORDERED_MARKER, ""), `${key}-${itemIndex}`)}</li>
              ))}
            </ol>
          );
        }

        return <p key={key}>{renderLines(lines, key)}</p>;
      })}
    </div>
  );
}
