import { useRef, useState } from 'react';
import {
  FileText,
  Loader2,
  MessageSquare,
  Paperclip,
  Send,
  Square,
  X,
} from 'lucide-react';
import { CHAT_PRESETS } from '../config/presets';
import { useAuth } from '../context/AuthContext';
import { useChatRun } from '../hooks/useChatRun';
import { uploadAttachment } from '../lib/api';
import { formatCost, formatNumber } from '../lib/format';
import { cn } from '../lib/utils';
import { PipelinePanel } from '../components/PipelinePanel';
import { RecentRunsPopover } from '../components/RecentRunsPopover';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorNotice } from '../components/ui/ErrorNotice';

const DEFAULT_MAX_MESSAGE_CHARS = 8000;
const DEFAULT_MAX_ATTACHMENTS = 3;

export function ChatPage() {
  const { demoMode, meta } = useAuth();
  const {
    messages,
    sessionId,
    setSessionId,
    selectedMessageId,
    setSelectedMessageId,
    selectedRun,
    isRunning,
    sendMessage,
    stopRun,
  } = useChatRun({ demoMode });

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [activeTab, setActiveTab] = useState('chat'); // used below lg (1024px)

  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);

  const maxMessageChars = meta?.limits?.maxMessageChars ?? DEFAULT_MAX_MESSAGE_CHARS;
  const maxAttachments = meta?.limits?.maxAttachments ?? DEFAULT_MAX_ATTACHMENTS;
  const charCount = Array.from(input).length;
  const isOverLimit = charCount > maxMessageChars;
  const canSend = !isRunning && !uploading && input.trim().length > 0 && !isOverLimit;

  const handleSend = () => {
    if (!canSend) return;
    const textToSend = input;
    const attsToSend = attachments;
    setInput('');
    setAttachments([]);
    setUploadError(null);
    sendMessage({ text: textToSend, attachments: attsToSend });
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (attachments.length >= maxAttachments) {
      setUploadError(`At most ${maxAttachments} attachments are allowed per message.`);
      return;
    }

    setUploadError(null);
    setUploading(true);
    try {
      const uploaded = await uploadAttachment({ file, sessionId });
      if (uploaded?.sessionId) {
        setSessionId(uploaded.sessionId);
      }
      setAttachments((prev) => [...prev, uploaded]);
    } catch (err) {
      setUploadError(err?.message || 'Failed to upload attachment.');
    } finally {
      setUploading(false);
    }
  };

  const removeAttachment = (attachmentId) => {
    setAttachments((prev) => prev.filter((a) => a.attachmentId !== attachmentId));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Below 1024px: two tabs (Chat, Pipeline) */}
      <div
        role="tablist"
        aria-label="Workspace view"
        className="flex border-b border-slate-200 bg-white px-4 lg:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chat'}
          onClick={() => setActiveTab('chat')}
          className={cn(
            'border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
            activeTab === 'chat'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          )}
        >
          Chat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pipeline'}
          onClick={() => setActiveTab('pipeline')}
          className={cn(
            'border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
            activeTab === 'pipeline'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          )}
        >
          Pipeline
        </button>
      </div>

      {/* Main split workspace: 40% Chat / 60% Pipeline on >=1280px */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left pane: Chat */}
        <section
          aria-label="Chat transcript and composer"
          className={cn(
            'flex min-h-0 flex-col border-slate-200 bg-white lg:w-[45%] lg:border-r xl:w-[40%]',
            activeTab === 'chat' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex'
          )}
        >
          {/* Transcript */}
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <EmptyState
                icon={MessageSquare}
                title="No messages yet"
                description="Send a prompt or select a preset below to trace detection, masking, role-filtered retrieval, and routing."
              />
            ) : (
              messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[90%] space-y-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 text-sm text-slate-900">
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                        {Array.isArray(msg.attachments) && msg.attachments.length > 0 ? (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {msg.attachments.map((a) => (
                              <Badge key={a.attachmentId} variant="outline" className="font-mono">
                                <FileText className="h-3 w-3" aria-hidden="true" />
                                {a.filename} ({a.pageCount}p)
                              </Badge>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                }

                const isSelected = msg.id === selectedMessageId;
                const summary = msg.run?.result?.summary;
                const runStatus = msg.run?.status;

                return (
                  <div key={msg.id} className="flex justify-start">
                    <div
                      className={cn(
                        'w-full rounded-md border px-3 py-2.5 transition-colors',
                        isSelected
                          ? 'border-blue-300 bg-white'
                          : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                      )}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-600">Sentinel</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMessageId(msg.id);
                            setActiveTab('pipeline');
                          }}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-xs font-medium transition-colors',
                            isSelected
                              ? 'bg-blue-50 text-blue-700'
                              : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                          )}
                        >
                          {isSelected ? 'Inspecting trace' : 'Inspect trace'}
                        </button>
                      </div>

                      {runStatus === 'running' && !msg.content ? (
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
                          <span>Running security pipeline…</span>
                        </div>
                      ) : runStatus === 'error' ? (
                        <ErrorNotice
                          title={msg.run?.error?.code || 'Request failed'}
                          message={msg.run?.error?.message || 'The pipeline did not complete.'}
                          actionHint="Check the highlighted stage in the Pipeline Inspector and try again."
                        />
                      ) : runStatus === 'aborted' ? (
                        <p className="text-xs text-slate-500">Run stopped before completion.</p>
                      ) : (
                        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
                          {msg.content}
                        </div>
                      )}

                      {summary ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-1.5 font-mono text-xs text-slate-500">
                          <span>tier: {summary.tier || '—'}</span>
                          <span>·</span>
                          <span>model: {summary.model || '—'}</span>
                          <span>·</span>
                          <span>cost: {formatCost(summary.cost)}</span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Presets & Composer */}
          <div className="space-y-2.5 border-t border-slate-200 bg-slate-50/70 p-3">
            {/* Presets */}
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Prompt presets">
              {CHAT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.description}
                  disabled={isRunning}
                  onClick={() => {
                    setInput(preset.prompt);
                    textareaRef.current?.focus();
                  }}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {uploadError ? (
              <ErrorNotice
                title="Attachment upload failed"
                message={uploadError}
                actionHint="Check the file type and size limit, then try again."
              />
            ) : null}

            {/* Attached file chips */}
            {attachments.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {attachments.map((att) => (
                  <span
                    key={att.attachmentId}
                    className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                  >
                    <FileText className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span className="max-w-[160px] truncate font-mono">{att.filename}</span>
                    <span className="font-mono text-slate-500">
                      {att.pageCount ?? 1}p
                    </span>
                    {att.truncated ? <Badge variant="warning">Truncated</Badge> : null}
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.attachmentId)}
                      aria-label={`Remove ${att.filename}`}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            {/* Input box */}
            <div className="rounded-md border border-slate-200 bg-white p-2 focus-within:border-blue-600">
              <textarea
                ref={textareaRef}
                aria-label="Prompt message"
                rows={3}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask a question or paste text to inspect through the Sentinel pipeline… (Enter to send, Shift+Enter for newline)"
                className="w-full resize-none border-0 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    onChange={handleFileChange}
                    className="hidden"
                    aria-hidden="true"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isRunning || uploading || attachments.length >= maxAttachments}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Uploading…
                      </>
                    ) : (
                      <>
                        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                        Attach
                      </>
                    )}
                  </Button>

                  <span
                    className={cn(
                      'font-mono text-xs',
                      isOverLimit ? 'font-medium text-red-600' : 'text-slate-500'
                    )}
                  >
                    {formatNumber(charCount)} / {formatNumber(maxMessageChars)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {isRunning ? (
                    <Button variant="danger" size="sm" onClick={stopRun}>
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      Stop
                    </Button>
                  ) : null}
                  <Button size="sm" disabled={!canSend} onClick={handleSend}>
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Send
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right pane: Pipeline Inspector */}
        <section
          aria-label="Pipeline Inspector"
          className={cn(
            'min-h-0 lg:w-[55%] xl:w-[60%]',
            activeTab === 'pipeline' ? 'flex flex-1 flex-col lg:flex-none' : 'hidden lg:flex lg:flex-col'
          )}
        >
          <PipelinePanel
            run={selectedRun}
            llmMode={meta?.llmMode ?? null}
            headerActions={<RecentRunsPopover />}
          />
        </section>
      </div>
    </div>
  );
}
