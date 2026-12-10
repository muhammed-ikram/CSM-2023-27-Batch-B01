import { formatNumber } from '../../lib/format';
import { Badge } from '../ui/Badge';
import { KeyValueList } from '../ui/KeyValueList';

export function IntakeStageCard({ output }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No intake data available.</p>;
  }

  const attachments = Array.isArray(output.attachments) ? output.attachments : [];
  const warnings = Array.isArray(output.warnings) ? output.warnings : [];

  return (
    <div className="space-y-3">
      <KeyValueList
        items={[
          { label: 'Message length', value: `${formatNumber(output.messageChars)} chars`, mono: true },
          { label: 'Attachments', value: String(attachments.length), mono: true },
        ]}
      />

      {attachments.length > 0 ? (
        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">Filename</th>
                <th className="px-2.5 py-1.5 font-medium">Characters</th>
                <th className="px-2.5 py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {attachments.map((att) => (
                <tr key={att.attachmentId} className="hover:bg-slate-50/70">
                  <td className="px-2.5 py-1.5 font-mono text-slate-900">{att.filename}</td>
                  <td className="px-2.5 py-1.5 font-mono text-slate-700">
                    {formatNumber(att.chars)}
                  </td>
                  <td className="px-2.5 py-1.5">
                    {att.truncated ? (
                      <Badge variant="warning">Truncated</Badge>
                    ) : (
                      <Badge variant="neutral">Full</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="space-y-1 rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800">
          {warnings.map((w, idx) => (
            <p key={idx}>{w}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
