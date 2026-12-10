import { getEntityColor } from '../lib/entityColors';
import { buildHighlightSegments } from '../lib/highlight';
import { cn } from '../lib/utils';

const PLACEHOLDER_REGEX = /<([A-Z][A-Z_]*)_([1-9][0-9]*)>/g;

/**
 * Render plain text with detected entity spans highlighted in their fixed muted group colour.
 * Preserves line breaks, uses Unicode code-point slicing, and includes type tooltips.
 */
export function EntityHighlight({ text, entities = [], className }) {
  const segments = buildHighlightSegments(text, entities);

  return (
    <div
      className={cn(
        'whitespace-pre-wrap break-words rounded border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs leading-5 text-slate-900',
        className
      )}
    >
      {segments.length === 0 ? (
        <span className="text-slate-400">Empty text</span>
      ) : (
        segments.map((seg) => {
          if (seg.kind === 'text') {
            return <span key={seg.key}>{seg.text}</span>;
          }
          const color = getEntityColor(seg.entity.type);
          const conf =
            typeof seg.entity.confidence === 'number'
              ? ` (${Math.round(seg.entity.confidence * 100)}%)`
              : '';
          const detector = seg.entity.detector ? ` via ${seg.entity.detector}` : '';
          const tooltip = `${seg.entity.type}${detector}${conf}`;

          return (
            <mark
              key={seg.key}
              title={tooltip}
              data-entity-type={seg.entity.type}
              className="rounded-sm border px-1 py-0 font-mono text-xs"
              style={{
                backgroundColor: color.bg,
                borderColor: color.border,
                color: color.text,
              }}
            >
              {seg.text}
            </mark>
          );
        })
      )}
    </div>
  );
}

/**
 * Render masked text with `<TYPE_N>` placeholders highlighted in their fixed muted group colour.
 */
export function PlaceholderHighlight({ text, className }) {
  const safeText = typeof text === 'string' ? text : '';
  const parts = [];
  let lastIdx = 0;

  for (const match of safeText.matchAll(PLACEHOLDER_REGEX)) {
    const idx = match.index ?? 0;
    if (idx > lastIdx) {
      parts.push({ kind: 'text', text: safeText.slice(lastIdx, idx), key: `t-${lastIdx}` });
    }
    const placeholder = match[0];
    const type = match[1];
    parts.push({ kind: 'placeholder', text: placeholder, type, key: `p-${idx}-${placeholder}` });
    lastIdx = idx + placeholder.length;
  }
  if (lastIdx < safeText.length) {
    parts.push({ kind: 'text', text: safeText.slice(lastIdx), key: `t-${lastIdx}` });
  }

  return (
    <div
      className={cn(
        'whitespace-pre-wrap break-words rounded border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs leading-5 text-slate-900',
        className
      )}
    >
      {parts.length === 0 ? (
        <span className="text-slate-400">Empty text</span>
      ) : (
        parts.map((part) => {
          if (part.kind === 'text') {
            return <span key={part.key}>{part.text}</span>;
          }
          const color = getEntityColor(part.type);
          return (
            <span
              key={part.key}
              title={part.type}
              data-placeholder-type={part.type}
              className="rounded-sm border px-1 py-0 font-mono text-xs font-medium"
              style={{
                backgroundColor: color.bg,
                borderColor: color.border,
                color: color.text,
              }}
            >
              {part.text}
            </span>
          );
        })
      )}
    </div>
  );
}
