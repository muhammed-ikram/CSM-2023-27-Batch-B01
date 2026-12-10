import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { formatNumber } from '../../lib/format';
import { PlaceholderHighlight } from '../EntityHighlight';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

function truncateLines(text, maxLines = 3) {
  const lines = String(text || '').split('\n');
  if (lines.length <= maxLines) {
    return { preview: text || '', truncated: false };
  }
  return {
    preview: `${lines.slice(0, maxLines).join('\n')}…`,
    truncated: true,
  };
}

export function MaskContextStageCard({ output, demoMode = false }) {
  const [expandedChunks, setExpandedChunks] = useState({});
  const [revealedOriginals, setRevealedOriginals] = useState({});

  if (!output) {
    return <p className="text-xs text-slate-500">No context masking data available.</p>;
  }

  const chunks = Array.isArray(output.chunks) ? output.chunks : [];
  const trimmed = Array.isArray(output.trimmed) ? output.trimmed : [];

  const toggleExpand = (key) => {
    setExpandedChunks((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleOriginal = (key) => {
    setRevealedOriginals((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Context tokens:{' '}
          <span className="font-mono text-slate-700">
            {formatNumber(output.contextTokens ?? 0)}
          </span>
        </span>
        <span>{chunks.length} masked chunk(s)</span>
      </div>

      {trimmed.length > 0 ? (
        <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800">
          {trimmed.length} lowest-score chunk(s) trimmed to stay within the context token cap:{' '}
          {trimmed.map((t) => `${t.title}${t.page ? ` (p.${t.page})` : ''}`).join(', ')}.
        </div>
      ) : null}

      {chunks.length === 0 ? (
        <p className="text-xs text-slate-500">No retrieved chunks required masking.</p>
      ) : (
        <div className="space-y-2">
          {chunks.map((chunk, idx) => {
            const key = `${chunk.docId}-${idx}`;
            const isExpanded = Boolean(expandedChunks[key]);
            const { preview, truncated } = truncateLines(chunk.maskedText || '', 3);
            const hasBeforeText = demoMode && typeof chunk.beforeText === 'string';
            const isOriginalRevealed = Boolean(revealedOriginals[key]);

            return (
              <div
                key={key}
                className="space-y-2 rounded border border-slate-200 bg-white p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-900">{chunk.title}</span>
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral" className="font-mono">
                      {chunk.entityCount ?? 0} entities
                    </Badge>
                    {truncated ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleExpand(key)}
                        aria-expanded={isExpanded}
                      >
                        {isExpanded ? 'Collapse' : 'Expand'}
                      </Button>
                    ) : null}
                  </div>
                </div>

                <PlaceholderHighlight text={isExpanded ? chunk.maskedText : preview} />

                {hasBeforeText ? (
                  <div className="space-y-1.5 rounded border border-amber-200 bg-amber-50/50 p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="warning">Demo mode: original chunk text</Badge>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => toggleOriginal(key)}
                        aria-expanded={isOriginalRevealed}
                      >
                        {isOriginalRevealed ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                            Hide original
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Show original
                          </>
                        )}
                      </Button>
                    </div>
                    <div
                      className={
                        isOriginalRevealed
                          ? 'whitespace-pre-wrap break-words rounded border border-amber-200 bg-white px-2.5 py-2 font-mono text-xs text-slate-900'
                          : 'select-none whitespace-pre-wrap break-words rounded border border-amber-200 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 blur-sm'
                      }
                      aria-hidden={!isOriginalRevealed}
                    >
                      {chunk.beforeText}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
