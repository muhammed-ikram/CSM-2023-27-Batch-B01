import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, ShieldAlert } from 'lucide-react';
import { getAdminDocumentChunks } from '../../lib/api';
import {
  formatDepartmentLabel,
  getClassificationBadgeClass,
  getClassificationMeta,
  getStatusBadgeVariant,
} from '../../lib/documentHelpers';
import { formatBytes, formatNumber, formatTimestamp } from '../../lib/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Drawer } from '../ui/Drawer';
import { EmptyState } from '../ui/EmptyState';
import { ErrorNotice } from '../ui/ErrorNotice';
import { AccessMatrix } from './AccessMatrix';

const CHUNKS_PER_PAGE = 10;

export function DocumentDetailsDrawer({ document: doc, policy, open, onClose }) {
  const [page, setPage] = useState(1);
  const [chunksData, setChunksData] = useState({ chunks: [], total: 0, page: 1, limit: CHUNKS_PER_PAGE });
  const [loadingChunks, setLoadingChunks] = useState(
    () => Boolean(open && doc && doc.status === 'ready' && doc.chunkCount > 0)
  );
  const [chunksError, setChunksError] = useState(null);

  const loadChunks = useCallback(async (docId, targetPage) => {
    setLoadingChunks(true);
    setChunksError(null);
    try {
      const res = await getAdminDocumentChunks(docId, {
        page: targetPage,
        limit: CHUNKS_PER_PAGE,
      });
      setChunksData(res);
    } catch (err) {
      setChunksError(err?.message || 'Failed to load document chunks.');
    } finally {
      setLoadingChunks(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !doc || doc.status !== 'ready' || doc.chunkCount <= 0) return undefined;
    let active = true;
    getAdminDocumentChunks(doc.docId, { page: 1, limit: CHUNKS_PER_PAGE })
      .then((res) => {
        if (!active) return;
        setChunksData(res);
        setChunksError(null);
      })
      .catch((err) => {
        if (!active) return;
        setChunksError(err?.message || 'Failed to load document chunks.');
      })
      .finally(() => {
        if (active) setLoadingChunks(false);
      });
    return () => {
      active = false;
    };
  }, [open, doc]);

  function handlePageChange(nextPage) {
    if (!doc) return;
    setPage(nextPage);
    loadChunks(doc.docId, nextPage);
  }

  const totalPages = Math.max(1, Math.ceil((chunksData.total || 0) / CHUNKS_PER_PAGE));
  const classMeta = doc ? getClassificationMeta(doc.classification_level) : null;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={doc?.title || 'Document details'}
      description={doc ? `${doc.filename} · ${doc.docId}` : ''}
    >
      {doc ? (
        <div className="space-y-5">
          {doc.status === 'failed' && doc.errorMessage ? (
            <ErrorNotice
              title="Ingestion failed"
              message={doc.errorMessage}
              actionHint="Fix the file or service issue and upload again (failed records are replaced automatically)."
            />
          ) : null}

          <section aria-label="Document metadata">
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Metadata
            </h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-slate-200 bg-slate-50/60 p-3 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">Filename</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-900">{doc.filename}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Department</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {formatDepartmentLabel(doc.department)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Classification</dt>
                <dd className="mt-0.5">
                  <Badge className={getClassificationBadgeClass(doc.classification_level)}>
                    {classMeta?.name}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Status</dt>
                <dd className="mt-0.5">
                  <Badge variant={getStatusBadgeVariant(doc.status)} className="capitalize">
                    {doc.status}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Chunks / Pages</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {formatNumber(doc.chunkCount)} / {formatNumber(doc.pageCount)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Size / Uploaded</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {formatBytes(doc.sizeBytes)} · {formatTimestamp(doc.createdAt)}
                </dd>
              </div>
            </dl>
          </section>

          {policy ? (
            <section aria-label="Role access matrix">
              <AccessMatrix
                heading="Who can retrieve this document"
                department={doc.department}
                classificationLevel={doc.classification_level}
                policy={policy}
              />
            </section>
          ) : null}

          <section aria-label="Chunk preview" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Chunk preview ({formatNumber(chunksData.total || doc.chunkCount)})
              </h3>
              {chunksData.total > CHUNKS_PER_PAGE ? (
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={loadingChunks || page <= 1}
                    onClick={() => handlePageChange(page - 1)}
                    aria-label="Previous chunk page"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <span className="font-mono tabular-nums">
                    Page {page} / {totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={loadingChunks || page >= totalPages}
                    onClick={() => handlePageChange(page + 1)}
                    aria-label="Next chunk page"
                  >
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>
                Admin view: raw document chunk text is displayed here as plain text. This preview is
                not written to pipeline traces.
              </span>
            </div>

            {chunksError ? (
              <ErrorNotice
                title="Could not load chunks"
                message={chunksError}
                actionHint="Check that Qdrant is reachable and try again."
              />
            ) : loadingChunks ? (
              <div className="space-y-2" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-24 animate-pulse rounded-md border border-slate-200 bg-slate-100"
                  />
                ))}
              </div>
            ) : chunksData.chunks.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No chunks available"
                description={
                  doc.status === 'failed'
                    ? 'This document failed ingestion and has no indexed chunks.'
                    : 'No indexed chunks were returned for this document.'
                }
              />
            ) : (
              <div className="space-y-2.5">
                {chunksData.chunks.map((chunk) => (
                  <div
                    key={chunk.id ?? chunk.chunkIndex}
                    className="rounded-md border border-slate-200 bg-white"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-medium text-slate-700">
                          Chunk #{(chunk.chunkIndex ?? 0) + 1}
                        </span>
                        {chunk.page !== undefined && chunk.page !== null ? (
                          <Badge variant="outline">Page {chunk.page}</Badge>
                        ) : null}
                      </div>
                      {chunk.heading ? (
                        <span className="truncate text-slate-600" title={chunk.heading}>
                          {chunk.heading}
                        </span>
                      ) : null}
                    </div>
                    <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2.5 font-mono text-xs leading-5 text-slate-800">
                      {chunk.text}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </Drawer>
  );
}
