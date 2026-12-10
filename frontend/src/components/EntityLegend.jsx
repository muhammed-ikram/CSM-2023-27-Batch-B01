import { ENTITY_GROUP_LIST, getEntityGroupId } from '../lib/entityColors';
import { cn } from '../lib/utils';

/**
 * Compact entity group colour legend.
 * If `types` is provided, only groups present in `types` are displayed; otherwise all groups are shown.
 * @param {{ types?: string[], className?: string }} props
 */
export function EntityLegend({ types, className }) {
  const activeGroupIds =
    Array.isArray(types) && types.length > 0
      ? new Set(types.map((t) => getEntityGroupId(t)))
      : null;

  const groups = activeGroupIds
    ? ENTITY_GROUP_LIST.filter((g) => activeGroupIds.has(g.id))
    : ENTITY_GROUP_LIST;

  if (groups.length === 0) return null;

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)} aria-label="Entity color legend">
      {groups.map((group) => (
        <span
          key={group.id}
          className="inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-xs"
          style={{
            backgroundColor: group.bg,
            borderColor: group.border,
            color: group.text,
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: group.dot }}
            aria-hidden="true"
          />
          {group.label}
        </span>
      ))}
    </div>
  );
}
