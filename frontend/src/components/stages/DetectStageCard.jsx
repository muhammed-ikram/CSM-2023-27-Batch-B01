import { getEntityColor } from '../../lib/entityColors';
import { sliceByCodePoints } from '../../lib/highlight';
import { EntityHighlight } from '../EntityHighlight';
import { EntityLegend } from '../EntityLegend';
import { Badge } from '../ui/Badge';

export function DetectStageCard({ output, fallbackPrompt = '' }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No detection data available.</p>;
  }

  const entities = Array.isArray(output.entities) ? output.entities : [];
  const originalPrompt =
    typeof output.originalPrompt === 'string' ? output.originalPrompt : fallbackPrompt;
  const messageEntities = entities.filter((e) => e.source === 'message');
  const entityTypes = entities.map((e) => e.type);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Mode: <span className="font-mono text-slate-700">{output.mode || 'unknown'}</span>
          {' · '}
          Dictionary terms:{' '}
          <span className="font-mono text-slate-700">{output.dictionaryTermsUsed ?? 0}</span>
        </span>
        <span>{entities.length} entity span(s)</span>
      </div>

      {originalPrompt ? (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-600">Original message with highlights</p>
          <EntityHighlight text={originalPrompt} entities={messageEntities} />
        </div>
      ) : null}

      {entities.length > 0 ? (
        <>
          <EntityLegend types={entityTypes} />
          <div className="overflow-x-auto rounded border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">Type</th>
                  <th className="px-2.5 py-1.5 font-medium">Text</th>
                  <th className="px-2.5 py-1.5 font-medium">Detector</th>
                  <th className="px-2.5 py-1.5 font-medium">Confidence</th>
                  <th className="px-2.5 py-1.5 font-medium">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entities.map((ent, idx) => {
                  const color = getEntityColor(ent.type);
                  const isMessage = ent.source === 'message';
                  const entityText =
                    isMessage && originalPrompt
                      ? sliceByCodePoints(originalPrompt, ent.start, ent.end)
                      : null;

                  return (
                    <tr
                      key={`${ent.type}-${ent.start}-${ent.end}-${ent.source}-${idx}`}
                      className="hover:bg-slate-50/70"
                    >
                      <td className="px-2.5 py-1.5">
                        <span
                          className="inline-flex rounded border px-1.5 py-0.5 font-mono text-xs font-medium"
                          style={{
                            backgroundColor: color.bg,
                            borderColor: color.border,
                            color: color.text,
                          }}
                        >
                          {ent.type}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-900">
                        {entityText !== null ? (
                          entityText
                        ) : (
                          <span className="text-slate-400">Attachment span</span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-600">
                        {ent.detector || '—'}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-700">
                        {typeof ent.confidence === 'number'
                          ? `${Math.round(ent.confidence * 100)}%`
                          : '—'}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <Badge variant="neutral" className="font-mono">
                          {isMessage ? 'message' : 'attachment'}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="text-xs text-slate-500">No sensitive entities detected in this input.</p>
      )}
    </div>
  );
}
