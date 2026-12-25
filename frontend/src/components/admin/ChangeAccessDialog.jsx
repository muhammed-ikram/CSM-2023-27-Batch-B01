import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { updateAdminDocument } from '../../lib/api';
import { CLASSIFICATION_OPTIONS, DOCUMENT_DEPARTMENTS } from '../../lib/documentHelpers';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ErrorNotice } from '../ui/ErrorNotice';
import { AccessMatrix } from './AccessMatrix';

export function ChangeAccessDialog({ document: doc, policy, open, onClose, onUpdated }) {
  const [department, setDepartment] = useState(doc?.department || 'all');
  const [classification, setClassification] = useState(doc?.classification_level ?? 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  if (!doc) return null;

  const hasChanges =
    department !== doc.department || classification !== doc.classification_level;

  async function handleConfirm(e) {
    e.preventDefault();
    if (saving || !hasChanges) return;
    setSaving(true);
    setError(null);
    try {
      const res = await updateAdminDocument(doc.docId, {
        department,
        classification,
      });
      onUpdated?.(res.document);
      onClose();
    } catch (err) {
      setError(err?.message || 'Failed to update document access.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      locked={saving}
      maxWidthClass="max-w-3xl"
      title="Change document access"
      description={doc.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="change-access-form"
            disabled={saving || !hasChanges}
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{saving ? 'Updating…' : 'Confirm access change'}</span>
          </Button>
        </>
      }
    >
      <form id="change-access-form" onSubmit={handleConfirm} className="space-y-4">
        {error ? (
          <ErrorNotice
            title="Could not update access"
            message={error}
            actionHint="Verify that Qdrant and the backend are reachable and try again."
          />
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="change-access-department"
              className="block text-xs font-medium text-slate-700"
            >
              Department
            </label>
            <select
              id="change-access-department"
              value={department}
              disabled={saving}
              onChange={(e) => setDepartment(e.target.value)}
              className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {DOCUMENT_DEPARTMENTS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="change-access-classification"
              className="block text-xs font-medium text-slate-700"
            >
              Classification
            </label>
            <select
              id="change-access-classification"
              value={classification}
              disabled={saving}
              onChange={(e) => setClassification(Number(e.target.value))}
              className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {CLASSIFICATION_OPTIONS.map((opt) => (
                <option key={opt.level} value={opt.level}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {policy ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <AccessMatrix
              heading="Before"
              department={doc.department}
              classificationLevel={doc.classification_level}
              policy={policy}
              compact
              showNote={false}
            />
            <AccessMatrix
              heading="After"
              department={department}
              classificationLevel={classification}
              policy={policy}
              compact
              showNote={false}
            />
          </div>
        ) : null}

        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          This takes effect immediately for new requests. Policy preview is computed in the browser;
          enforcement happens on the server.
        </p>
      </form>
    </Dialog>
  );
}
