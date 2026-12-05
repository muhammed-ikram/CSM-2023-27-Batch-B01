import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { User } from '../models/user.js';
import { toPublicUser, verifyAccessToken } from '../services/auth/authService.js';
import {
  getActivePolicy as defaultGetActivePolicy,
  getClearanceFromPolicy,
  getRetrievalScopeFromPolicy,
} from '../services/policy/index.js';

function sendAuthError(res, req, status, code, message) {
  return res.status(status).json({
    error: {
      message,
      code,
      requestId: req.id,
    },
  });
}

/**
 * Create JWT authentication middleware.
 * Verifies HS256 bearer token, loads the user from MongoDB on every request, rejects missing/inactive
 * users, and attaches req.user (including clearance and retrieval scope from active policy).
 * @param {{ env?: ReturnType<typeof getEnv>, getActivePolicy?: typeof defaultGetActivePolicy }} [options]
 */
export function createAuthenticateMiddleware(options = {}) {
  const env = options.env || getEnv();
  const getActivePolicy = options.getActivePolicy || defaultGetActivePolicy;

  return async function authenticate(req, res, next) {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return sendAuthError(res, req, 401, 'UNAUTHORIZED', 'Authentication required');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return sendAuthError(res, req, 401, 'UNAUTHORIZED', 'Authentication required');
    }

    let payload;
    try {
      payload = verifyAccessToken(token, env);
    } catch {
      return sendAuthError(res, req, 401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
    }

    if (!mongoose.isValidObjectId(payload.sub)) {
      return sendAuthError(res, req, 401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
    }

    try {
      const userDoc = await User.findById(payload.sub).lean();
      if (!userDoc || !userDoc.active) {
        return sendAuthError(
          res,
          req,
          401,
          'UNAUTHORIZED',
          'Invalid or expired authentication token'
        );
      }

      const policy = await getActivePolicy();
      const publicUser = toPublicUser(userDoc);
      const clearance = getClearanceFromPolicy(publicUser.role, policy);
      const scope = getRetrievalScopeFromPolicy(
        { role: publicUser.role, department: publicUser.department },
        policy
      );

      req.user = {
        ...publicUser,
        clearance,
        scope,
      };
      req.policy = policy;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Role guard middleware. Returns 401 when unauthenticated and 403 when role is not allowed.
 * @param {...string} allowedRoles
 */
export function requireRole(...allowedRoles) {
  return function roleGuard(req, res, next) {
    if (!req.user) {
      return sendAuthError(res, req, 401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (!allowedRoles.includes(req.user.role)) {
      return sendAuthError(res, req, 403, 'FORBIDDEN', 'Insufficient permissions');
    }
    return next();
  };
}
