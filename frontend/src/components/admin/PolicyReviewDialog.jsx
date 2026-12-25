import { ArrowRight, Loader2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ErrorNotice } from '../ui/ErrorNotice';

export function PolicyReviewDialog({
  open,
  onClose,
  changes,
  saving,
  error,
  onConfirm,
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      locked={saving}
      maxWidthClass="max-w-xl"
      title="Review policy changes"
      description="Confirm every setting change before publishing the new policy version."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={saving || changes.length === 0}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{saving ? 'Saving…' : 'Save policy'}</span>
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error ? (
          <ErrorNotice
            title="Could not save policy"
            message={error}
            actionHint="Review the highlighted controls on the page and try again."
          />
        ) : null}

        <div className="overflow-hidden rounded-md border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-medium">Setting</th>
                <th className="px-3 py-2 font-medium">Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {changes.map((c) => (
                <tr key={c.path}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-900">{c.label}</div>
                    <div className="text-[11px] text-slate-500">{c.section}</div>
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-flex flex-wrap items-center gap-1.5 font-mono text-xs">
                      <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-slate-600">
                        {c.oldValue}
                      </span>
                      <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden="true" />
                      <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-medium text-blue-800">
                        {c.newValue}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Saving increments the policy version and writes a <span className="font-mono">policy.update</span>{' '}
          audit entry. Changes apply immediately to new requests.
        </p>
      </div>
    </Dialog>
  );
}
