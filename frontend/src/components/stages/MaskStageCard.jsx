import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { getEntityColor } from '../../lib/entityColors';
import { PlaceholderHighlight } from '../EntityHighlight';
import { Badge } from '../ui/Badge';

export function MaskStageCard({ output, originalPrompt = '' }) {
  const [openAttachments, setOpenAttachments] = useState({});

  if (!output) {
    return <p className="text-xs text-slate-500">No masking data available.</p>;
  }

  const placeholders = Array.isArray(output.placeholders) ? output.placeholders : [];
  const attachments = Array.isArray(output.attachments) ? output.attachments : [];
  const dropped = Array.isArray(output.droppedEntities) ? output.droppedEntities : [];

  const toggleAttachment = (id) => {
    setOpenAttachments((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-600">Original message</p>
          <div className="whitespace-pre-wrap break-words rounded border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs leading-5 text-slate-900">
            {originalPrompt || <span className="text-slate-400">Unavailable</span>}
          </div>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-600">Masked message (sent downstream)</p>
          <PlaceholderHighlight text={output.maskedPrompt || ''} />
        </div>
      </div>

      {placeholders.length > 0 ? (
        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">Placeholder</th>
                <th className="px-2.5 py-1.5 font-medium">Type</th>
                <th className="px-2.5 py-1.5 font-medium">Origin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {placeholders.map((p, idx) => {
                const color = getEntityColor(p.type);
                return (
                  <tr key={`${p.placeholder}-${idx}`} className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-1.5">
                      <span
                        className="inline-flex rounded border px-1.5 py-0.5 font-mono text-xs font-medium"
                        style={{
                          backgroundColor: color.bg,
                          borderColor: color.border,
                          color: color.text,
                        }}
                      >
                        {p.placeholder}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 font-mono text-slate-700">{p.type}</td>
                    <td className="px-2.5 py-1.5">
                      <Badge variant="neutral" className="font-mono">
                        {p.origin}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-slate-500">No placeholders created for this input.</p>
      )}

      {dropped.length > 0 ? (
        <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800">
          {dropped.length} overlapping or duplicate entity span(s) were dropped during masking.
        </div>
      ) : null}

      {attachments.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-600">
            Masked attachments ({attachments.length})
          </p>
          {attachments.map((att) => {
            const isOpen = Boolean(openAttachments[att.attachmentId]);
            return (
              <div
                key={att.attachmentId}
                className="rounded border border-slate-200 bg-white"
              >
                <button
                  type="button"
                  onClick={() => toggleAttachment(att.attachmentId)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  )}
                  <span className="font-mono">{att.filename}</span>
                </button>
                {isOpen ? (
                  <div className="border-t border-slate-100 p-2">
                    <PlaceholderHighlight text={att.maskedText || ''} />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
