import { cn } from '../../lib/utils';

export function Button({ className, variant = 'default', ...props }) {
  const styles =
    variant === 'outline'
      ? 'border border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
      : 'bg-slate-900 text-white hover:bg-slate-800';

  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
        styles,
        className
      )}
      {...props}
    />
  );
}
