import {
  PolicyError,
  PolicyValidationError,
  UnknownRoleError,
  assertValidRole,
  buildQdrantFilter,
  computeChangedPaths,
  createPolicyService,
  getClearance as getClearanceFromPolicy,
  getEntityAction as getEntityActionFromPolicy,
  getReadableClassificationNames,
  getRetrievalScope as getRetrievalScopeFromPolicy,
  validatePolicyUpdate,
} from './policyService.js';

const defaultService = createPolicyService();

export {
  PolicyError,
  PolicyValidationError,
  UnknownRoleError,
  assertValidRole,
  buildQdrantFilter,
  computeChangedPaths,
  createPolicyService,
  getClearanceFromPolicy,
  getEntityActionFromPolicy,
  getReadableClassificationNames,
  getRetrievalScopeFromPolicy,
  validatePolicyUpdate,
};

export const getActivePolicy = () => defaultService.getActivePolicy();
export const updatePolicy = (payload, ctx) => defaultService.updatePolicy(payload, ctx);
export const invalidatePolicyCache = () => defaultService.invalidatePolicyCache();
export const getClearance = (role) => defaultService.getClearance(role);
export const getRetrievalScope = (user) => defaultService.getRetrievalScope(user);
export const getEntityAction = (role, entityType) =>
  defaultService.getEntityAction(role, entityType);
export const createDemaskResolver = (params) => defaultService.createDemaskResolver(params);
