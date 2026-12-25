import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Eye,
  FileText,
  MoreHorizontal,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { ChangeAccessDialog } from '../../components/admin/ChangeAccessDialog';
import { DeleteDocumentDialog } from '../../components/admin/DeleteDocumentDialog';
import { DocumentDetailsDrawer } from '../../components/admin/DocumentDetailsDrawer';
import { UploadDocumentDialog } from '../../components/admin/UploadDocumentDialog';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorNotice } from '../../components/ui/ErrorNotice';
import { useAuth } from '../../context/AuthContext';
import { getAdminPolicy, listAdminDocuments } from '../../lib/api';
import {
  CLASSIFICATION_OPTIONS,
  DOCUMENT_DEPARTMENTS,
  formatDepartmentLabel,
  getClassificationBadgeClass,
  getClassificationMeta,
  getStatusBadgeVariant,
} from '../../lib/documentHelpers';
import { formatBytes, formatNumber, formatTimestamp } from '../../lib/format';

export function AdminDocumentsPage() {
  const { meta } = useAuth();
  const [documents, setDocuments] = useState([]);
  const [policy, setPolicy] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filters & sorting
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('__all__');
  const [classificationFilter, setClassificationFilter] = useState('__all__');
  const [statusFilter, setStatusFilter] = useState('__all__');
  const [sortDesc, setSortDesc] = useState(true);

  // Active modals / menus
  const [uploadOpen, setUploadOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [detailDoc, setDetailDoc] = useState(null);
  const [accessDoc, setAccessDoc] = useState(null);
  const [deleteDoc, setDeleteDoc] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [docsRes, policyRes] = await Promise.all([
        listAdminDocuments(),
        getAdminPolicy().catch(() => ({ policy: null })),
      ]);
      setDocuments(docsRes.documents || []);
      setPolicy(policyRes.policy || null);
    } catch (err) {
      setError(err?.message || 'Failed to load documents.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([listAdminDocuments(), getAdminPolicy().catch(() => ({ policy: null }))])
      .then(([docsRes, policyRes]) => {
        if (!active) return;
        setDocuments(docsRes.documents || []);
        setPolicy(policyRes.policy || null);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Failed to load documents.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!openMenuId) return undefined;
    const onDocClick = () => setOpenMenuId(null);
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [openMenuId]);

  const filteredDocuments = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list = documents.filter((doc) => {
      if (departmentFilter !== '__all__' && doc.department !== departmentFilter) return false;
      if (
        classificationFilter !== '__all__' &&
        String(doc.classification_level) !== classificationFilter
      ) {
        return false;
      }
      if (statusFilter !== '__all__' && doc.status !== statusFilter) return false;
      if (query && !String(doc.title || '').toLowerCase().includes(query)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return sortDesc ? tb - ta : ta - tb;
    });
  }, [documents, search, departmentFilter, classificationFilter, statusFilter, sortDesc]);

  function handleUploaded(newDoc) {
    if (!newDoc) {
      loadData();
      return;
    }
    setDocuments((prev) => [newDoc, ...prev.filter((d) => d.docId !== newDoc.docId)]);
  }

  function handleUpdated(updatedDoc) {
    if (!updatedDoc) return;
    setDocuments((prev) =>
      prev.map((d) => (d.docId === updatedDoc.docId ? updatedDoc : d))
    );
    if (detailDoc?.docId === updatedDoc.docId) {
      setDetailDoc(updatedDoc);
    }
  }

  function handleDeleted(docId) {
    setDocuments((prev) => prev.filter((d) => d.docId !== docId));
    if (detailDoc?.docId === docId) {
      setDetailDoc(null);
    }
  }

  return (
    <div>
      <AdminPageHeader
        title="Documents"
        description="Upload, inspect, classify, and remove documents in the role-filtered knowledge base."
        actions={
          <>
            <Button variant="secondary" size="md" onClick={loadData} disabled={loading}>
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
            <Button size="md" onClick={() => setUploadOpen(true)}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload document</span>
            </Button>
          </>
        }
      />

      {/* Filter bar */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title…"
            aria-label="Search documents by title"
            className="h-8 w-full rounded-md border border-slate-200 bg-white pr-2.5 pl-8 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <select
          aria-label="Filter by department"
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
        >
          <option value="__all__">All department filters</option>
          {DOCUMENT_DEPARTMENTS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by classification"
          value={classificationFilter}
          onChange={(e) => setClassificationFilter(e.target.value)}
          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
        >
          <option value="__all__">All classifications</option>
          {CLASSIFICATION_OPTIONS.map((opt) => (
            <option key={opt.level} value={String(opt.level)}>
              {opt.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
        >
          <option value="__all__">All statuses</option>
          <option value="ready">Ready</option>
          <option value="processing">Processing</option>
          <option value="failed">Failed</option>
        </select>

        <Button
          variant="secondary"
          size="md"
          onClick={() => setSortDesc((prev) => !prev)}
          aria-label="Toggle uploaded date sort order"
        >
          <ArrowDownUp className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{sortDesc ? 'Newest first' : 'Oldest first'}</span>
        </Button>
      </div>

      {error ? (
        <ErrorNotice
          title="Could not load documents"
          message={error}
          actionHint="Check that the backend is running and click Refresh."
          className="mb-3"
        />
      ) : null}

      {/* Dense table */}
      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Title</th>
              <th className="px-3 py-2 font-medium">Filename</th>
              <th className="px-3 py-2 font-medium">Department</th>
              <th className="px-3 py-2 font-medium">Classification</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 text-right font-medium">Chunks</th>
              <th className="px-3 py-2 text-right font-medium">Pages</th>
              <th className="px-3 py-2 text-right font-medium">Size</th>
              <th className="px-3 py-2 font-medium">Uploaded</th>
              <th className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <tr key={idx} aria-busy="true">
                  <td colSpan={10} className="px-3 py-2.5">
                    <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                  </td>
                </tr>
              ))
            ) : filteredDocuments.length === 0 ? (
              <tr>
                <td colSpan={10} className="p-4">
                  <EmptyState
                    icon={FileText}
                    title={documents.length === 0 ? 'No documents uploaded yet' : 'No matching documents'}
                    description={
                      documents.length === 0
                        ? 'Upload a company document to make it available for role-filtered retrieval.'
                        : 'Adjust your search text or filter selections to see documents.'
                    }
                  />
                </td>
              </tr>
            ) : (
              filteredDocuments.map((doc) => {
                const classMeta = getClassificationMeta(doc.classification_level);
                const menuOpen = openMenuId === doc.docId;

                return (
                  <tr key={doc.docId} className="hover:bg-slate-50">
                    <td className="max-w-[220px] truncate px-3 py-2 font-medium text-slate-900">
                      {doc.title}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-2 font-mono text-xs text-slate-600">
                      {doc.filename}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-700">
                      {formatDepartmentLabel(doc.department)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <Badge className={getClassificationBadgeClass(doc.classification_level)}>
                        {classMeta.name}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <Badge variant={getStatusBadgeVariant(doc.status)} className="capitalize">
                        {doc.status}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-700">
                      {formatNumber(doc.chunkCount)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-700">
                      {formatNumber(doc.pageCount)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-700">
                      {formatBytes(doc.sizeBytes)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-slate-500">
                      {formatTimestamp(doc.createdAt)}
                    </td>
                    <td className="relative whitespace-nowrap px-3 py-2 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Actions for ${doc.title}`}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId(menuOpen ? null : doc.docId);
                        }}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </Button>

                      {menuOpen ? (
                        <div
                          role="menu"
                          onClick={(e) => e.stopPropagation()}
                          className="absolute top-9 right-3 z-20 w-40 rounded-md border border-slate-200 bg-white py-1 text-left shadow-sm"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setDetailDoc(doc);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            <span>View details</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setAccessDoc(doc);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                          >
                            <Shield className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            <span>Change access</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setDeleteDoc(doc);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <UploadDocumentDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        limits={meta?.limits}
        onUploaded={handleUploaded}
      />

      <DocumentDetailsDrawer
        key={detailDoc ? `detail-${detailDoc.docId}-${detailDoc.status}` : 'detail-none'}
        document={detailDoc}
        policy={policy}
        open={Boolean(detailDoc)}
        onClose={() => setDetailDoc(null)}
      />

      <ChangeAccessDialog
        key={
          accessDoc
            ? `access-${accessDoc.docId}-${accessDoc.department}-${accessDoc.classification_level}`
            : 'access-none'
        }
        document={accessDoc}
        policy={policy}
        open={Boolean(accessDoc)}
        onClose={() => setAccessDoc(null)}
        onUpdated={handleUpdated}
      />

      <DeleteDocumentDialog
        document={deleteDoc}
        open={Boolean(deleteDoc)}
        onClose={() => setDeleteDoc(null)}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
