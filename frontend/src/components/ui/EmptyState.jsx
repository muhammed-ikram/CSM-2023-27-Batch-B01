import { cn } from '../../lib/utils';

export function EmptyState({ icon: Icon, title, description, className }) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center',
        className
      )}
    >
      {Icon ? <Icon className="mb-2 h-4 w-4 text-slate-400" aria-hidden="true" /> : null}
      {title ? <p className="text-[13px] font-medium text-slate-700">{title}</p> : null}
      {description ? <p className="mt-1 max-w-md text-xs text-slate-500">{description}</p> : null}
    </div>
  );
}
