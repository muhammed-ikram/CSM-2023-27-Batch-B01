/**
 * Formatting helpers for durations, numbers, clearance levels, and retrieval scopes.
 */

const CLEARANCE_NAMES = Object.freeze({
  0: 'Public',
  1: 'Internal',
  2: 'Confidential',
});

/**
 * Return human-readable clearance name from integer level or readableClassifications array.
 * @param {number | null | undefined} level
 * @param {string[] | null | undefined} [readableClassifications]
 * @returns {string}
 */
export function formatClearanceName(level, readableClassifications) {
  if (Array.isArray(readableClassifications) && readableClassifications.length > 0) {
    return readableClassifications[readableClassifications.length - 1];
  }
  if (typeof level === 'number' && Object.prototype.hasOwnProperty.call(CLEARANCE_NAMES, level)) {
    return CLEARANCE_NAMES[level];
  }
  return 'Unknown';
}

/**
 * Format a retrieval scope ({ maxClassification, departments }) into plain English.
 * @param {{ maxClassification?: number, departments?: string[] | null } | null | undefined} scope
 * @returns {string}
 */
export function formatRetrievalScope(scope) {
  if (!scope || typeof scope !== 'object') {
    return 'No retrieval scope available';
  }
  const clearanceName = formatClearanceName(scope.maxClassification);
  if (scope.departments === null) {
    return `All departments, up to ${clearanceName}`;
  }
  if (Array.isArray(scope.departments) && scope.departments.length > 0) {
    const specific = scope.departments.filter((d) => d !== 'all');
    const includesAll = scope.departments.includes('all');
    if (specific.length > 0 && includesAll) {
      return `${specific.join(', ')} and company-wide documents, up to ${clearanceName}`;
    }
    if (specific.length > 0) {
      return `${specific.join(', ')} documents only, up to ${clearanceName}`;
    }
    return `Company-wide documents only, up to ${clearanceName}`;
  }
  return `Up to ${clearanceName}`;
}

/**
 * Format milliseconds consistently.
 * @param {number | null | undefined} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

/**
 * Format integer counts with thousands separators.
 * @param {number | null | undefined} n
 * @returns {string}
 */
export function formatNumber(n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return '—';
  return n.toLocaleString('en-US');
}

export const COST_CURRENCY_NOTE = 'USD (from models.json)';

/**
 * Format USD cost with 6 decimals.
 * @param {number | null | undefined} cost
 * @returns {string}
 */
export function formatCost(cost) {
  if (typeof cost !== 'number' || Number.isNaN(cost)) return '—';
  return `$${cost.toFixed(6)}`;
}

/**
 * Format savings as a percentage of the always-large baseline cost.
 * @param {number | null | undefined} savings
 * @param {number | null | undefined} baselineCost
 * @returns {string}
 */
export function formatSavingsPercent(savings, baselineCost) {
  if (
    typeof savings !== 'number' ||
    typeof baselineCost !== 'number' ||
    Number.isNaN(savings) ||
    Number.isNaN(baselineCost)
  ) {
    return '—';
  }
  if (baselineCost <= 0) return '0.0%';
  const pct = (savings / baselineCost) * 100;
  return `${pct.toFixed(1)}%`;
}

/**
 * Format a byte count into a compact human-readable size string.
 * @param {number | null | undefined} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Format an ISO timestamp into a compact readable date/time string.
 * @param {string | null | undefined} iso
 * @returns {string}
 */
export function formatTimestamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
