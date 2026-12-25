/**
 * Pure URL query-string build/parse helpers for the Admin Audit Log filter bar.
 * Keeps filter state shareable and synchronized with browser history.
 */

export const DEFAULT_AUDIT_FILTERS = Object.freeze({
  range: '7d', // 'today' | '7d' | '30d' | 'all' | 'custom'
  from: '',
  to: '',
  actor: '',
  role: '',
  action: '',
  tier: '',
  model: '',
  outcome: '',
  source: '',
  hadSensitive: false,
  hadBlocked: false,
});

const ALLOWED_RANGES = new Set(['today', '7d', '30d', 'all', 'custom']);

/**
 * Parse URLSearchParams (or a query string) into normalized audit filter state.
 * @param {URLSearchParams | string} input
 */
export function parseAuditFilters(input) {
  const params = typeof input === 'string' ? new URLSearchParams(input) : input;
  const rawRange = params.get('range') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';

  let range;
  if (ALLOWED_RANGES.has(rawRange)) {
    range = rawRange;
  } else if (from || to) {
    range = 'custom';
  } else {
    range = DEFAULT_AUDIT_FILTERS.range;
  }

  return {
    range,
    from: range === 'custom' ? from : '',
    to: range === 'custom' ? to : '',
    actor: params.get('actor') || '',
    role: params.get('role') || '',
    action: params.get('action') || '',
    tier: params.get('tier') || '',
    model: params.get('model') || '',
    outcome: params.get('outcome') || '',
    source: params.get('source') || '',
    hadSensitive: params.get('hadSensitive') === 'true',
    hadBlocked: params.get('hadBlocked') === 'true',
  };
}

/**
 * Serialize audit filter state into URLSearchParams (omitting empty/default values where appropriate).
 * @param {typeof DEFAULT_AUDIT_FILTERS} filters
 * @returns {URLSearchParams}
 */
export function buildAuditSearchParams(filters) {
  const params = new URLSearchParams();
  if (filters.range && filters.range !== DEFAULT_AUDIT_FILTERS.range) {
    params.set('range', filters.range);
  }
  if (filters.range === 'custom') {
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
  }
  if (filters.actor) params.set('actor', filters.actor);
  if (filters.role) params.set('role', filters.role);
  if (filters.action) params.set('action', filters.action);
  if (filters.tier) params.set('tier', filters.tier);
  if (filters.model) params.set('model', filters.model.trim());
  if (filters.outcome) params.set('outcome', filters.outcome);
  if (filters.source) params.set('source', filters.source);
  if (filters.hadSensitive) params.set('hadSensitive', 'true');
  if (filters.hadBlocked) params.set('hadBlocked', 'true');
  return params;
}

/**
 * Convert filter state (including preset date ranges) into API query parameters for GET /api/admin/audit.
 * @param {typeof DEFAULT_AUDIT_FILTERS} filters
 * @param {Date} [now]
 */
export function filtersToApiQuery(filters, now = new Date()) {
  const query = {};
  if (filters.range === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    query.from = start.toISOString();
    query.to = now.toISOString();
  } else if (filters.range === '7d') {
    const start = new Date(now.getTime() - 7 * 86400 * 1000);
    query.from = start.toISOString();
    query.to = now.toISOString();
  } else if (filters.range === '30d') {
    const start = new Date(now.getTime() - 30 * 86400 * 1000);
    query.from = start.toISOString();
    query.to = now.toISOString();
  } else if (filters.range === 'custom') {
    if (filters.from) query.from = new Date(filters.from).toISOString();
    if (filters.to) {
      const end = new Date(filters.to);
      if (!Number.isNaN(end.getTime())) {
        query.to = end.toISOString();
      }
    }
  }

  if (filters.actor) query.actor = filters.actor;
  if (filters.role) query.role = filters.role;
  if (filters.action) query.action = filters.action;
  if (filters.tier) query.tier = filters.tier;
  if (filters.model?.trim()) query.model = filters.model.trim();
  if (filters.outcome) query.outcome = filters.outcome;
  if (filters.source) query.source = filters.source;
  if (filters.hadSensitive) query.hadSensitive = 'true';
  if (filters.hadBlocked) query.hadBlocked = 'true';

  return query;
}
