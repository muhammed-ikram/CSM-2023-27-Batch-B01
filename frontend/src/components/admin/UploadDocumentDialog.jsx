import { useMemo, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { uploadAdminDocument } from '../../lib/api';
import {
  CLASSIFICATION_OPTIONS,
  DEFAULT_ALLOWED_EXTENSIONS,
  DEFAULT_MAX_UPLOAD_MB,
  DOCUMENT_DEPARTMENTS,
  mapUploadError,
  validateUploadFile,
} from '../../lib/documentHelpers';
import { formatBytes } from '../../lib/format';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ErrorNotice } from '../ui/ErrorNotice';

export function UploadDocumentDialog({ open, onClose, limits, onUploaded }) {
  const [file, setFile] = useState(null);
  const [department, setDepartment] = useState('Engineering');
  const [classification, setClassification] = useState(0);
  const [title, setTitle] = useState('');
  const [fileError, setFileError] = useState(null);
  const [submitError, setSubmitError] = useState(null);
  const [busy, setBusy] = useState(false);

  const effectiveLimits = useMemo(
    () => ({
      maxUploadMb: limits?.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB,
      allowedExtensions:
        Array.isArray(limits?.allowedExtensions) && limits.allowedExtensions.length > 0
          ? limits.allowedExtensions
          : [...DEFAULT_ALLOWED_EXTENSIONS],
    }),
    [limits]
  );

  const acceptAttr = useMemo(
    () => effectiveLimits.allowedExtensions.map((ext) => `.${ext}`).join(','),
    [effectiveLimits.allowedExtensions]
  );

  const selectedClassMeta =
    CLASSIFICATION_OPTIONS.find((opt) => opt.level === classification) || CLASSIFICATION_OPTIONS[0];

  function resetForm() {
    setFile(null);
    setDepartment('Engineering');
    setClassification(0);
    setTitle('');
    setFileError(null);
    setSubmitError(null);
  }

  function handleClose() {
    if (busy) return;
    resetForm();
    onClose();
  }

  function handleFileChange(e) {
    const picked = e.target.files?.[0] || null;
    setSubmitError(null);
    if (!picked) {
      setFile(null);
      setFileError(null);
      return;
    }
    const validation = validateUploadFile(picked, effectiveLimits);
    setFile(picked);
    setFileError(validation.valid ? null : validation.error);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (busy) return;

    const validation = validateUploadFile(file, effectiveLimits);
    if (!validation.valid) {
      setFileError(validation.error);
      return;
    }

    setBusy(true);
    setSubmitError(null);
    try {
      const res = await uploadAdminDocument({
        file,
        department,
        classification,
        title,
      });
      resetForm();
      onUploaded?.(res.document);
      onClose();
    } catch (err) {
      setSubmitError(mapUploadError(err, effectiveLimits));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      locked={busy}
      title="Upload document"
      description="Ingest a company document into the role-filtered knowledge base."
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="upload-document-form"
            disabled={busy || !file || Boolean(fileError)}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{busy ? 'Processing…' : 'Upload and ingest'}</span>
          </Button>
        </>
      }
    >
      <form id="upload-document-form" onSubmit={handleSubmit} className="space-y-4">
        {busy ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-900"
          >
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-blue-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Processing: parsing, chunking and embedding. This can take up to a minute.
              </p>
              <p className="mt-0.5 text-blue-800">
                Keep this dialog open until processing finishes.
              </p>
            </div>
          </div>
        ) : null}

        {submitError ? (
          <ErrorNotice
            title={submitError.title}
            message={submitError.message}
            actionHint={submitError.actionHint}
          />
        ) : null}

        <div>
          <label htmlFor="doc-upload-file" className="block text-xs font-medium text-slate-700">
            File
          </label>
          <input
            id="doc-upload-file"
            type="file"
            accept={acceptAttr}
            disabled={busy}
            onChange={handleFileChange}
            className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 file:mr-3 file:rounded file:border-0 file:bg-slate-100 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200 disabled:opacity-50"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Max {effectiveLimits.maxUploadMb} MB. Allowed:{' '}
            <span className="font-mono">
              {effectiveLimits.allowedExtensions.map((ext) => `.${ext}`).join(', ')}
            </span>
          </p>
          {file && !fileError ? (
            <p className="mt-1 text-xs text-slate-700">
              Selected: <span className="font-mono">{file.name}</span> ({formatBytes(file.size)})
            </p>
          ) : null}
          {fileError ? (
            <p role="alert" className="mt-1 text-xs font-medium text-red-700">
              {fileError}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="doc-upload-department" className="block text-xs font-medium text-slate-700">
              Department
            </label>
            <select
              id="doc-upload-department"
              value={department}
              disabled={busy}
              onChange={(e) => setDepartment(e.target.value)}
              className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none disabled:opacity-50"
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
              htmlFor="doc-upload-classification"
              className="block text-xs font-medium text-slate-700"
            >
              Classification
            </label>
            <select
              id="doc-upload-classification"
              value={classification}
              disabled={busy}
              onChange={(e) => setClassification(Number(e.target.value))}
              className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none disabled:opacity-50"
            >
              {CLASSIFICATION_OPTIONS.map((opt) => (
                <option key={opt.level} value={opt.level}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <span className="font-medium text-slate-800">{selectedClassMeta.name}:</span>{' '}
          {selectedClassMeta.description}
        </p>

        <div>
          <label htmlFor="doc-upload-title" className="block text-xs font-medium text-slate-700">
            Title <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input
            id="doc-upload-title"
            type="text"
            value={title}
            maxLength={200}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Defaults to filename without extension"
            className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:opacity-50"
          />
        </div>
      </form>
    </Dialog>
  );
}
