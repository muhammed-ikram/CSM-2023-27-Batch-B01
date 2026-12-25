/**
 * Standard page header for all Admin screens.
 */
export function AdminPageHeader({ title, description, actions }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold leading-6 tracking-tight text-slate-900">{title}</h1>
        {description ? (
          <p className="mt-1 text-[13px] text-slate-500">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
