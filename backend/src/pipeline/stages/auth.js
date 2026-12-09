import { getClearance, getRetrievalScope } from '../../services/policy/policyService.js';

/**
 * Stage 1: auth
 * Records the authenticated user's identity, role, department, clearance, and retrieval scope.
 */
export async function runAuthStage(ctx) {
  const user = ctx.user;
  if (!user || typeof user !== 'object' || !user.id || !user.role) {
    const err = new Error('Authenticated user context is required.');
    err.code = 'UNAUTHORIZED';
    err.statusCode = 401;
    throw err;
  }

  const clearance =
    typeof user.clearance === 'number'
      ? user.clearance
      : getClearance(user.role, ctx.policy);
  const scope =
    user.scope ||
    getRetrievalScope({ role: user.role, department: user.department }, ctx.policy);

  ctx.user = {
    ...user,
    clearance,
    scope,
  };

  return {
    input: { userId: String(user.id) },
    output: {
      userId: String(user.id),
      name: user.name || '',
      role: user.role,
      department: user.department,
      clearance,
      scope,
    },
    decisions: { reason: `Authenticated as ${user.role} (${user.department})` },
  };
}
