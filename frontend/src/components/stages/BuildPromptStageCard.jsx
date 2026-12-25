import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatNumber } from '../../lib/format';
import { PlaceholderHighlight } from '../EntityHighlight';
import { Badge } from '../ui/Badge';

export function BuildPromptStageCard({ output }) {
  const [openMessages, setOpenMessages] = useState({});

  if (!output) {
    return <p className="text-xs text-slate-500">No prompt payload available.</p>;
  }

  const messages = Array.isArray(output.messages) ? output.messages : [];
  const contextTokens = typeof output.contextTokens === 'number' ? output.contextTokens : 0;

  const toggleMessage = (idx) => {
    setOpenMessages((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          All messages sent to the model are masked. Placeholders replace every detected entity.
        </span>
        <span className="font-mono text-slate-700">
          Context tokens: {formatNumber(contextTokens)}
        </span>
      </div>

      {messages.length > 0 ? (
        <div className="space-y-1.5">
          {messages.map((msg, idx) => {
            const isOpen = Boolean(openMessages[idx]);
            const content = typeof msg?.content === 'string' ? msg.content : '';
            const preview = content.replace(/\s+/g, ' ').slice(0, 96);

            return (
              <div key={idx} className="rounded border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() => toggleMessage(idx)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  )}
                  <Badge variant={msg?.role === 'system' ? 'neutral' : 'accent'} className="font-mono">
                    {msg?.role || 'unknown'}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate font-mono text-slate-600">
                    {preview || '(empty message)'}
                  </span>
                  <span className="shrink-0 font-mono text-slate-400">
                    {formatNumber(Array.from(content).length)} chars
                  </span>
                </button>

                {isOpen ? (
                  <div className="border-t border-slate-100 p-2.5">
                    <PlaceholderHighlight
                      text={content}
                      className="max-h-72 overflow-y-auto"
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-slate-500">No messages were built for this request.</p>
      )}
    </div>
  );
}
