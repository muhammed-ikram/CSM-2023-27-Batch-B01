import { cn } from '../../lib/utils';

const VARIANT_CLASSES = {
  neutral: 'border-slate-200 bg-slate-100 text-slate-700',
  default: 'border-slate-200 bg-slate-100 text-slate-700',
  outline: 'border-slate-200 bg-white text-slate-700',
  accent: 'border-blue-200 bg-blue-50 text-blue-700',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  danger: 'border-red-200 bg-red-50 text-red-700',
};

export function Badge({ className, variant = 'neutral', ...props }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium leading-4',
        VARIANT_CLASSES[variant] || VARIANT_CLASSES.neutral,
        className
      )}
      {...props}
    />
  );
}
