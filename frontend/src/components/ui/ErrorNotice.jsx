import { AlertCircle } from 'lucide-react';
import { cn } from '../../lib/utils';

export function ErrorNotice({ title, message, actionHint, className }) {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800',
        className
      )}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
      <div className="min-w-0 space-y-0.5">
        {title ? <p className="font-semibold text-red-900">{title}</p> : null}
        {message ? <p className="break-words">{message}</p> : null}
        {actionHint ? <p className="text-red-700">{actionHint}</p> : null}
      </div>
    </div>
  );
}
