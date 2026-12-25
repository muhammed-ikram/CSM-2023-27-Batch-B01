import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookText, Info, Loader2, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorNotice } from '../../components/ui/ErrorNotice';
import {
  createDictionaryTerm,
  deleteDictionaryTerm,
  listDictionaryTerms,
} from '../../lib/api';
import {
  DICTIONARY_CUSTOM_TYPE_VALUE,
  DICTIONARY_TYPE_OPTIONS,
  validateDictionaryInput,
} from '../../lib/dictionaryValidation';
import { getEntityColor } from '../../lib/entityColors';
import { formatTimestamp } from '../../lib/format';

export function AdminDictionaryPage() {
  const [terms, setTerms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [filter, setFilter] = useState('');

  // Add form state
  const [termInput, setTermInput] = useState('');
  const [selectedType, setSelectedType] = useState('CLIENT');
  const [customType, setCustomType] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Delete confirm state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const loadTerms = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listDictionaryTerms();
      setTerms(res.terms || []);
    } catch (err) {
      setLoadError(err?.message || 'Failed to load company dictionary terms.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    listDictionaryTerms()
      .then((res) => {
        if (!active) return;
        setTerms(res.terms || []);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err?.message || 'Failed to load company dictionary terms.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredTerms = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return terms;
    return terms.filter(
      (item) =>
        String(item.term || '').toLowerCase().includes(q) ||
        String(item.type || '').toLowerCase().includes(q)
    );
  }, [terms, filter]);

  async function handleAdd(e) {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    const validation = validateDictionaryInput({
      term: termInput,
      selectedType,
      customType,
    });
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await createDictionaryTerm({
        term: validation.term,
        type: validation.type,
      });
      if (res.term) {
        setTerms((prev) => [...prev, res.term]);
      } else {
        await loadTerms();
      }
      setTermInput('');
      setCustomType('');
    } catch (err) {
      if (err?.status === 409) {
        setSubmitError({
          title: 'Duplicate dictionary term',
          message:
            err.message ||
            `The term "${validation.term}" with type "${validation.type}" already exists.`,
          actionHint: 'Use a different term or type, or filter the table below to view it.',
        });
      } else {
        setSubmitError({
          title: 'Could not add dictionary term',
          message: err?.message || 'Failed to save dictionary term.',
          actionHint: 'Check the inputs and try again.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteDictionaryTerm(deleteTarget.id);
      setTerms((prev) => prev.filter((t) => t.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err?.message || 'Failed to delete dictionary term.');
    } finally {
      setDeleting(false);
    }
  }

  const isCustomType = selectedType === DICTIONARY_CUSTOM_TYPE_VALUE;

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Company dictionary"
        description="Manage custom client names, project codes, products, and internal terms masked across prompts and retrieved context."
        actions={
          <Button variant="secondary" size="md" onClick={loadTerms} disabled={loading}>
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        }
      />

      <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-600">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <span>
          Dictionary terms are matched case-insensitively on whole words and masked in every prompt,
          attachment, and retrieved chunk. Changes apply to new requests.
        </span>
      </div>

      {/* Add term form */}
      <Card>
        <CardHeader>
          <CardTitle>Add term</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAdd} className="space-y-3" noValidate>
            {submitError ? (
              <ErrorNotice
                title={submitError.title}
                message={submitError.message}
                actionHint={submitError.actionHint}
              />
            ) : null}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className={isCustomType ? 'md:col-span-4' : 'md:col-span-6'}>
                <label htmlFor="dict-term" className="block text-xs font-medium text-slate-700">
                  Term (2–100 characters)
                </label>
                <input
                  id="dict-term"
                  type="text"
                  value={termInput}
                  maxLength={100}
                  disabled={submitting}
                  onChange={(e) => {
                    setTermInput(e.target.value);
                    if (fieldErrors.term) setFieldErrors((prev) => ({ ...prev, term: undefined }));
                  }}
                  placeholder="e.g. Project Falcon"
                  className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
                {fieldErrors.term ? (
                  <p role="alert" className="mt-1 text-xs text-red-700">
                    {fieldErrors.term}
                  </p>
                ) : null}
              </div>

              <div className={isCustomType ? 'md:col-span-3' : 'md:col-span-4'}>
                <label htmlFor="dict-type" className="block text-xs font-medium text-slate-700">
                  Entity type
                </label>
                <select
                  id="dict-type"
                  value={selectedType}
                  disabled={submitting}
                  onChange={(e) => {
                    setSelectedType(e.target.value);
                    if (fieldErrors.type) setFieldErrors((prev) => ({ ...prev, type: undefined }));
                  }}
                  className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  {DICTIONARY_TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  <option value={DICTIONARY_CUSTOM_TYPE_VALUE}>Custom type…</option>
                </select>
                {!isCustomType && fieldErrors.type ? (
                  <p role="alert" className="mt-1 text-xs text-red-700">
                    {fieldErrors.type}
                  </p>
                ) : null}
              </div>

              {isCustomType ? (
                <div className="md:col-span-3">
                  <label
                    htmlFor="dict-custom-type"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Custom type
                  </label>
                  <input
                    id="dict-custom-type"
                    type="text"
                    value={customType}
                    disabled={submitting}
                    onChange={(e) => {
                      setCustomType(e.target.value);
                      if (fieldErrors.type) setFieldErrors((prev) => ({ ...prev, type: undefined }));
                    }}
                    placeholder="e.g. INTERNAL_CODE"
                    className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                  {fieldErrors.type ? (
                    <p role="alert" className="mt-1 text-xs text-red-700">
                      {fieldErrors.type}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="flex items-end md:col-span-2">
                <Button type="submit" size="md" className="w-full" disabled={submitting}>
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{submitting ? 'Adding…' : 'Add term'}</span>
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Filter + Table */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter terms or types…"
              aria-label="Filter dictionary terms"
              className="h-8 w-full rounded-md border border-slate-200 bg-white pr-2.5 pl-8 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <span className="text-xs tabular-nums text-slate-500">
            {filteredTerms.length} of {terms.length} term{terms.length === 1 ? '' : 's'}
          </span>
        </div>

        {loadError ? (
          <ErrorNotice
            title="Could not load dictionary"
            message={loadError}
            actionHint="Check that the backend is running and click Refresh."
          />
        ) : null}

        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-3 py-2 font-medium">Term</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Added</th>
                <th className="px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} aria-busy="true">
                    <td colSpan={4} className="px-3 py-2.5">
                      <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                    </td>
                  </tr>
                ))
              ) : filteredTerms.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-4">
                    <EmptyState
                      icon={BookText}
                      title={
                        terms.length === 0
                          ? 'No dictionary terms configured'
                          : 'No matching terms'
                      }
                      description={
                        terms.length === 0
                          ? 'Add internal client names, project codes, or product names above.'
                          : 'Try a different filter string.'
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredTerms.map((item) => {
                  const color = getEntityColor(item.type);
                  return (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-900">{item.term}</td>
                      <td className="px-3 py-2">
                        <span
                          className="inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 font-mono text-xs font-medium"
                          style={{
                            backgroundColor: color.bg,
                            borderColor: color.border,
                            color: color.text,
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: color.dot }}
                            aria-hidden="true"
                          />
                          {item.type}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-slate-500">
                        {formatTimestamp(item.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(item);
                          }}
                          aria-label={`Delete ${item.term}`}
                          className="text-red-700 hover:bg-red-50 hover:text-red-800"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        locked={deleting}
        title="Delete dictionary term"
        description={deleteTarget ? `${deleteTarget.term} (${deleteTarget.type})` : ''}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button variant="danger" onClick={handleConfirmDelete} disabled={deleting}>
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{deleting ? 'Deleting…' : 'Delete term'}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[13px] text-slate-700">
          {deleteError ? (
            <ErrorNotice
              title="Could not delete term"
              message={deleteError}
              actionHint="Try again or refresh the page."
            />
          ) : null}
          <p>
            Remove <span className="font-semibold text-slate-900">{deleteTarget?.term}</span> (
            <span className="font-mono text-xs">{deleteTarget?.type}</span>) from the company
            dictionary?
          </p>
          <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            New requests will no longer mask this term through the company dictionary. Existing
            traces and vault entries are unchanged.
          </p>
        </div>
      </Dialog>
    </div>
  );
}
