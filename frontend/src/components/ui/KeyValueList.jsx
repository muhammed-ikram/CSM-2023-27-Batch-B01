import { cn } from '../../lib/utils';

/**
 * Dense key-value metadata grid for stage cards and summary sections.
 * @param {{ items: Array<{ label: string, value: import('react').ReactNode, mono?: boolean }>, className?: string }} props
 */
export function KeyValueList({ items = [], className }) {
  return (
    <dl className={cn('grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2', className)}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs font-medium text-slate-500">{item.label}</dt>
          <dd
            className={cn(
              'mt-0.5 break-words text-[13px] text-slate-900',
              item.mono && 'font-mono text-xs'
            )}
          >
            {item.value ?? '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}
