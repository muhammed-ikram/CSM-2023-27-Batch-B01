import { useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { deleteAdminDocument } from '../../lib/api';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ErrorNotice } from '../ui/ErrorNotice';

export function DeleteDocumentDialog({ document: doc, open, onClose, onDeleted }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);

  if (!doc) return null;

  async function handleConfirm() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAdminDocument(doc.docId);
      onDeleted?.(doc.docId);
      onClose();
    } catch (err) {
      setError(err?.message || 'Failed to delete document.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!deleting) {
          setError(null);
          onClose();
        }
      }}
      locked={deleting}
      title="Delete document"
      description={doc.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleConfirm} disabled={deleting}>
            {deleting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{deleting ? 'Deleting…' : 'Delete document'}</span>
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px] text-slate-700">
        {error ? (
          <ErrorNotice
            title="Could not delete document"
            message={error}
            actionHint="Check that Qdrant and MongoDB are reachable and try again."
          />
        ) : null}

        <p>
          Delete <span className="font-semibold text-slate-900">{doc.title}</span> (
          <span className="font-mono text-xs text-slate-700">{doc.filename}</span>)?
        </p>
        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          All indexed chunks for this document are removed from search immediately. Stored pipeline
          traces and audit entries are not changed.
        </p>
      </div>
    </Dialog>
  );
}
