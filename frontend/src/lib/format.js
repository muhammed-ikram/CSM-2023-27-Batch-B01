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

/**
 * Format USD cost with 6 decimals.
 * @param {number | null | undefined} cost
 * @returns {string}
 */
export function formatCost(cost) {
  if (typeof cost !== 'number' || Number.isNaN(cost)) return '—';
  return `$${cost.toFixed(6)}`;
}
