import { Check, X } from 'lucide-react';
import { computeDocumentAccessMatrix } from '../../lib/accessMatrix';
import { formatDepartmentLabel } from '../../lib/documentHelpers';
import { Badge } from '../ui/Badge';

/**
 * Displays which roles can retrieve a document based on active policy.
 * Pure display helper — enforcement always happens on the server.
 */
export function AccessMatrix({
  department,
  classificationLevel,
  policy,
  heading,
  compact = false,
  showNote = true,
}) {
  const matrix = computeDocumentAccessMatrix(
    { department, classification_level: classificationLevel },
    policy
  );

  return (
    <div className="space-y-2">
      {heading ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-slate-900">{heading}</h4>
          <span className="text-xs text-slate-500">
            {formatDepartmentLabel(matrix.department)} · {matrix.classificationName}
          </span>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="px-2.5 py-1.5 font-medium">Role</th>
              <th className="px-2.5 py-1.5 font-medium">Same department</th>
              <th className="px-2.5 py-1.5 font-medium">Other department</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {matrix.rows.map((row) => (
              <tr key={row.role} className="hover:bg-slate-50/70">
                <td className="px-2.5 py-1.5 font-medium capitalize text-slate-900">
                  {row.role}
                </td>
                <td className="px-2.5 py-1.5">
                  <AccessCell cell={row.sameDepartment} compact={compact} />
                </td>
                <td className="px-2.5 py-1.5">
                  <AccessCell cell={row.otherDepartment} compact={compact} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showNote ? (
        <p className="text-[11px] text-slate-500">
          Policy preview only. Retrieval access is enforced on the server for every query.
        </p>
      ) : null}
    </div>
  );
}

function AccessCell({ cell, compact }) {
  return (
    <div className="flex flex-col gap-0.5">
      <div>
        <Badge variant={cell.allowed ? 'success' : 'danger'}>
          {cell.allowed ? (
            <Check className="h-3 w-3" aria-hidden="true" />
          ) : (
            <X className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{cell.allowed ? 'Allowed' : 'Not allowed'}</span>
        </Badge>
      </div>
      {!compact ? (
        <span className="text-[11px] leading-4 text-slate-500">{cell.reason}</span>
      ) : (
        <span className="text-[11px] leading-3.5 text-slate-500">{cell.reason}</span>
      )}
    </div>
  );
}
