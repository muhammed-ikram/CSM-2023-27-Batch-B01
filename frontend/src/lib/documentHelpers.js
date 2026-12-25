/**
 * Pure helpers for the Admin Documents page: labels, badges, upload validation, and error mapping.
 */

export const DOCUMENT_DEPARTMENTS = Object.freeze([
  { value: 'HR', label: 'HR' },
  { value: 'Finance', label: 'Finance' },
  { value: 'Engineering', label: 'Engineering' },
  { value: 'Sales', label: 'Sales' },
  { value: 'all', label: 'All departments' },
]);

export const CLASSIFICATION_OPTIONS = Object.freeze([
  {
    level: 0,
    name: 'Public',
    description: 'Readable by Intern, Employee, Manager, and Admin within department scope.',
  },
  {
    level: 1,
    name: 'Internal',
    description: 'Readable by Employee, Manager, and Admin within department scope.',
  },
  {
    level: 2,
    name: 'Confidential',
    description: 'Readable only by Manager (same department) and Admin.',
  },
]);

export const DEFAULT_ALLOWED_EXTENSIONS = Object.freeze([
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'csv',
  'txt',
  'md',
  'json',
  'html',
  'htm',
]);

export const DEFAULT_MAX_UPLOAD_MB = 15;

export function formatDepartmentLabel(department) {
  if (department === 'all') return 'All departments';
  return department || '—';
}

export function getClassificationMeta(level) {
  const match = CLASSIFICATION_OPTIONS.find((opt) => opt.level === level);
  if (match) return match;
  return { level, name: `Level ${level}`, description: '' };
}

/**
 * Consistent muted non-status styling for classification badges.
 * @param {number} level
 */
export function getClassificationBadgeClass(level) {
  if (level === 0) return 'border-slate-200 bg-slate-100 text-slate-700';
  if (level === 1) return 'border-blue-200 bg-blue-50 text-blue-700';
  if (level === 2) return 'border-indigo-200 bg-indigo-50 text-indigo-800';
  return 'border-slate-200 bg-slate-100 text-slate-700';
}

/**
 * Semantic badge variant for document processing status.
 * @param {string} status
 * @returns {'success' | 'warning' | 'danger' | 'neutral'}
 */
export function getStatusBadgeVariant(status) {
  if (status === 'ready') return 'success';
  if (status === 'processing') return 'warning';
  if (status === 'failed') return 'danger';
  return 'neutral';
}

/**
 * Validate an upload file client-side against limits from GET /api/meta.
 * @param {{ name: string, size: number } | null | undefined} file
 * @param {{ maxUploadMb?: number, allowedExtensions?: string[] }} [limits]
 * @returns {{ valid: boolean, error: string | null }}
 */
export function validateUploadFile(file, limits = {}) {
  if (!file) {
    return { valid: false, error: 'Select a file to upload.' };
  }

  const allowed =
    Array.isArray(limits.allowedExtensions) && limits.allowedExtensions.length > 0
      ? limits.allowedExtensions.map((ext) => String(ext).toLowerCase().replace(/^\./, ''))
      : [...DEFAULT_ALLOWED_EXTENSIONS];

  const maxUploadMb =
    typeof limits.maxUploadMb === 'number' && limits.maxUploadMb > 0
      ? limits.maxUploadMb
      : DEFAULT_MAX_UPLOAD_MB;

  const name = typeof file.name === 'string' ? file.name : '';
  const dotIdx = name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? name.slice(dotIdx + 1).toLowerCase() : '';

  if (!ext || !allowed.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported file type${ext ? ` (.${ext})` : ''}. Allowed types: ${allowed.map((e) => `.${e}`).join(', ')}.`,
    };
  }

  const maxBytes = maxUploadMb * 1024 * 1024;
  if (typeof file.size === 'number' && file.size > maxBytes) {
    return {
      valid: false,
      error: `File exceeds the ${maxUploadMb} MB limit. Choose a smaller file or split the document.`,
    };
  }

  if (typeof file.size === 'number' && file.size === 0) {
    return {
      valid: false,
      error: 'The selected file is empty. Choose a file with readable content.',
    };
  }

  return { valid: true, error: null };
}

/**
 * Map an upload ApiError into a specific, actionable message telling the admin what to do next.
 * @param {any} err
 * @param {{ maxUploadMb?: number, allowedExtensions?: string[] }} [limits]
 * @returns {{ title: string, message: string, actionHint: string }}
 */
export function mapUploadError(err, limits = {}) {
  const status = err?.status ?? 0;
  const code = String(err?.code || '').toUpperCase();
  const maxUploadMb = limits.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB;
  const allowed = limits.allowedExtensions ?? DEFAULT_ALLOWED_EXTENSIONS;

  if (status === 409) {
    if (code === 'DOCUMENT_PROCESSING') {
      return {
        title: 'Document is currently processing',
        message: err?.message || 'This file is already being ingested.',
        actionHint: 'Wait a moment and refresh the documents list before retrying.',
      };
    }
    return {
      title: 'Duplicate document',
      message: err?.message || 'A ready document with the same content already exists.',
      actionHint:
        'Find the existing document in the table to change its access or delete it before re-uploading.',
    };
  }

  if (status === 413) {
    return {
      title: 'File too large',
      message: err?.message || `Uploaded file exceeds the ${maxUploadMb} MB limit.`,
      actionHint: `Reduce the file size below ${maxUploadMb} MB or split it into smaller documents.`,
    };
  }

  if (status === 415) {
    return {
      title: 'Unsupported file format',
      message: err?.message || 'This file type cannot be parsed by the sidecar.',
      actionHint: `Convert the file to one of the supported formats: ${allowed.map((e) => `.${e}`).join(', ')}.`,
    };
  }

  if (status === 422) {
    return {
      title: 'File could not be parsed',
      message: err?.message || 'The document is encrypted, corrupted, or exceeds the page limit.',
      actionHint:
        'Remove password protection, verify the file opens cleanly locally, and try uploading again.',
    };
  }

  if (err?.isNetworkError || status === 0) {
    return {
      title: 'Connection error',
      message: err?.message || 'Could not reach the Sentinel API.',
      actionHint: 'Check that the backend and sidecar services are running, then try again.',
    };
  }

  return {
    title: 'Upload failed',
    message: err?.message || 'Document processing failed on the server.',
    actionHint:
      'Check the failed row in the documents table for details, ensure the sidecar and Qdrant are healthy, and retry.',
  };
}
