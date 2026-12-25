import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Lock, RotateCcw, Save } from 'lucide-react';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { PolicyReviewDialog } from '../../components/admin/PolicyReviewDialog';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/Card';
import { ErrorNotice } from '../../components/ui/ErrorNotice';
import { getAdminPolicy, updateAdminPolicy } from '../../lib/api';
import { getEntityColor } from '../../lib/entityColors';
import { formatTimestamp } from '../../lib/format';
import { diffPolicies, POLICY_GROUP_LABELS } from '../../lib/policyDiff';
import { POLICY_ACTIONS, POLICY_ROLES, validatePolicyDraft } from '../../lib/policyValidation';
import { cn } from '../../lib/utils';

function clonePolicy(policy) {
  return JSON.parse(JSON.stringify(policy));
}

function roundWeight(val) {
  return Math.round(val * 100) / 100;
}

const ACTION_SEGMENT_STYLES = {
  reveal: {
    active: 'border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold',
    label: 'Reveal',
  },
  mask: {
    active: 'border-amber-300 bg-amber-50 text-amber-800 font-semibold',
    label: 'Mask',
  },
  redact: {
    active: 'border-red-300 bg-red-50 text-red-800 font-semibold',
    label: 'Redact',
  },
};

function ActionSegmentedControl({ value, onChange, ariaLabel }) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5"
    >
      {POLICY_ACTIONS.map((action) => {
        const selected = value === action;
        const cfg = ACTION_SEGMENT_STYLES[action];
        return (
          <button
            key={action}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(action)}
            className={cn(
              'rounded px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600',
              selected
                ? cn('border', cfg.active)
                : 'border border-transparent text-slate-600 hover:text-slate-900'
            )}
          >
            {cfg.label}
          </button>
        );
      })}
    </div>
  );
}

export function AdminPolicyPage() {
  const [savedPolicy, setSavedPolicy] = useState(null);
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [serverFieldErrors, setServerFieldErrors] = useState({});
  const [savedBanner, setSavedBanner] = useState(null);

  useEffect(() => {
    let active = true;
    getAdminPolicy()
      .then((res) => {
        if (!active) return;
        setSavedPolicy(res.policy);
        setDraft(clonePolicy(res.policy));
        setServerFieldErrors({});
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err?.message || 'Failed to load active policy.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const changes = useMemo(() => diffPolicies(savedPolicy, draft), [savedPolicy, draft]);
  const validation = useMemo(() => validatePolicyDraft(draft), [draft]);
  const hasUnsavedChanges = changes.length > 0;

  // Group entity types by policy group (read-only display)
  const typesByGroup = useMemo(() => {
    const map = {};
    if (!draft?.entityVisibility) return map;
    for (const group of Object.keys(draft.entityVisibility)) {
      map[group] = [];
    }
    for (const [entityType, group] of Object.entries(draft.entityGroups || {})) {
      if (!map[group]) map[group] = [];
      map[group].push(entityType);
    }
    return map;
  }, [draft]);

  function getFieldError(path) {
    return serverFieldErrors[path] || validation.errors[path] || null;
  }

  function updateRole(role, field, value) {
    setSavedBanner(null);
    setServerFieldErrors({});
    setDraft((prev) => ({
      ...prev,
      roles: {
        ...prev.roles,
        [role]: {
          ...prev.roles[role],
          [field]: value,
        },
      },
    }));
  }

  function updateVisibility(group, role, action) {
    setSavedBanner(null);
    setServerFieldErrors({});
    setDraft((prev) => ({
      ...prev,
      entityVisibility: {
        ...prev.entityVisibility,
        [group]: {
          ...prev.entityVisibility[group],
          [role]: action,
        },
      },
    }));
  }

  function updateDefaultAction(role, action) {
    setSavedBanner(null);
    setServerFieldErrors({});
    setDraft((prev) => ({
      ...prev,
      defaultAction: {
        ...prev.defaultAction,
        [role]: action,
      },
    }));
  }

  function updateWeight(changedKey, rawValue) {
    setSavedBanner(null);
    setServerFieldErrors({});
    const parsed = parseFloat(rawValue);
    if (Number.isNaN(parsed)) {
      setDraft((prev) => ({
        ...prev,
        routing: {
          ...prev.routing,
          weights: { ...prev.routing.weights, [changedKey]: rawValue },
        },
      }));
      return;
    }
    const clamped = Math.max(0, Math.min(1, roundWeight(parsed)));
    const otherKey = changedKey === 'classifier' ? 'heuristic' : 'classifier';
    const otherVal = roundWeight(1 - clamped);
    setDraft((prev) => ({
      ...prev,
      routing: {
        ...prev.routing,
        weights: {
          [changedKey]: clamped,
          [otherKey]: otherVal,
        },
      },
    }));
  }

  function updateThreshold(key, rawValue) {
    setSavedBanner(null);
    setServerFieldErrors({});
    const val = rawValue === '' ? '' : parseFloat(rawValue);
    setDraft((prev) => ({
      ...prev,
      routing: {
        ...prev.routing,
        thresholds: {
          ...prev.routing.thresholds,
          [key]: val,
        },
      },
    }));
  }

  function updateSensitivity(rawValue) {
    setSavedBanner(null);
    setServerFieldErrors({});
    const val = rawValue === '' ? '' : parseFloat(rawValue);
    setDraft((prev) => ({
      ...prev,
      sensitivity: {
        ...prev.sensitivity,
        threshold: val,
      },
    }));
  }

  function handleReset() {
    if (!savedPolicy) return;
    setDraft(clonePolicy(savedPolicy));
    setServerFieldErrors({});
    setSaveError(null);
  }

  async function handleConfirmSave() {
    if (!draft || saving) return;
    setSaving(true);
    setSaveError(null);
    setServerFieldErrors({});
    try {
      const res = await updateAdminPolicy(draft);
      setSavedPolicy(res.policy);
      setDraft(clonePolicy(res.policy));
      setReviewOpen(false);
      setSavedBanner({
        version: res.policy.version,
        updatedAt: res.policy.updatedAt,
      });
    } catch (err) {
      const nextFieldErrors = {};
      if (Array.isArray(err?.issues)) {
        for (const issue of err.issues) {
          if (issue?.path) {
            nextFieldErrors[issue.path] = issue.message;
          }
        }
      }
      setServerFieldErrors(nextFieldErrors);
      setSaveError(err?.message || 'Failed to save policy.');
      if (Object.keys(nextFieldErrors).length > 0) {
        setReviewOpen(false);
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <AdminPageHeader
          title="Policy"
          description="Configure role clearances, entity de-masking visibility, and routing thresholds."
        />
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-md border border-slate-200 bg-white"
            />
          ))}
        </div>
      </div>
    );
  }

  if (loadError || !draft) {
    return (
      <div>
        <AdminPageHeader
          title="Policy"
          description="Configure role clearances, entity de-masking visibility, and routing thresholds."
        />
        <ErrorNotice
          title="Could not load policy"
          message={loadError || 'Active policy is unavailable.'}
          actionHint="Ensure the database is seeded and the backend is running, then reload."
        />
      </div>
    );
  }

  const levels = draft.classificationLevels || [];
  const smallT = Number(draft.routing?.thresholds?.small);
  const mediumT = Number(draft.routing?.thresholds?.medium);
  const barValid = Number.isFinite(smallT) && Number.isFinite(mediumT) && smallT > 0 && smallT < mediumT && mediumT < 1;

  return (
    <div className="space-y-4 pb-8">
      <AdminPageHeader
        title="Policy"
        description="Configure role clearances, entity de-masking visibility, and routing thresholds."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasUnsavedChanges ? (
              <Badge variant="warning">
                {changes.length} unsaved change{changes.length === 1 ? '' : 's'}
              </Badge>
            ) : (
              <span className="font-mono text-xs text-slate-500">
                v{savedPolicy.version} · {formatTimestamp(savedPolicy.updatedAt)}
              </span>
            )}
            <Button
              variant="secondary"
              size="md"
              onClick={handleReset}
              disabled={!hasUnsavedChanges || saving}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </Button>
            <Button
              size="md"
              onClick={() => {
                setSaveError(null);
                setReviewOpen(true);
              }}
              disabled={!hasUnsavedChanges || !validation.valid || saving}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Review &amp; save</span>
            </Button>
          </div>
        }
      />

      {savedBanner ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>
            Saved policy version <span className="font-mono font-semibold">v{savedBanner.version}</span>{' '}
            at {formatTimestamp(savedBanner.updatedAt)}. Applies to new requests.
          </span>
        </div>
      ) : null}

      {saveError && !reviewOpen ? (
        <ErrorNotice
          title="Server validation rejected the policy update"
          message={saveError}
          actionHint="Check the highlighted fields below and try saving again."
        />
      ) : null}

      {/* (a) Role settings */}
      <Card>
        <CardHeader>
          <CardTitle>Role settings</CardTitle>
          <CardDescription>
            Maximum document classification clearance and department scope enforced at retrieval time.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Role</th>
                  <th className="px-4 py-2 font-medium">Max classification</th>
                  <th className="px-4 py-2 font-medium">Department scope</th>
                  <th className="px-4 py-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {POLICY_ROLES.map((role) => {
                  const cfg = draft.roles[role];
                  const isAdmin = role === 'admin';
                  const clearanceErr = getFieldError(`roles.${role}.clearance`);
                  const scopeErr = getFieldError(`roles.${role}.departmentScope`);

                  return (
                    <tr key={role} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium capitalize text-slate-900">{role}</td>
                      <td className="px-4 py-2.5">
                        <select
                          aria-label={`${role} clearance`}
                          value={cfg.clearance}
                          disabled={isAdmin}
                          onChange={(e) => updateRole(role, 'clearance', Number(e.target.value))}
                          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          {levels.map((lvl) => (
                            <option key={lvl.level} value={lvl.level}>
                              {lvl.name} ({lvl.level})
                            </option>
                          ))}
                        </select>
                        {clearanceErr ? (
                          <p role="alert" className="mt-1 text-xs text-red-700">
                            {clearanceErr}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5">
                        <select
                          aria-label={`${role} department scope`}
                          value={cfg.departmentScope}
                          disabled={isAdmin}
                          onChange={(e) => updateRole(role, 'departmentScope', e.target.value)}
                          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          <option value="own_plus_all">Own department + company-wide</option>
                          <option value="all">All departments</option>
                        </select>
                        {scopeErr ? (
                          <p role="alert" className="mt-1 text-xs text-red-700">
                            {scopeErr}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">
                        {isAdmin ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-600">
                            <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            Admin clearance and scope cannot be reduced.
                          </span>
                        ) : (
                          'Applies to Qdrant retrieval filter.'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* (b) Entity visibility matrix */}
      <Card>
        <CardHeader>
          <CardTitle>Entity visibility matrix</CardTitle>
          <CardDescription>
            Controls whether retrieved entities are revealed, kept masked, or redacted during
            de-masking. Entities from a user&apos;s own prompt or attachment are always restored for
            that user.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Entity group</th>
                  {POLICY_ROLES.map((role) => (
                    <th key={role} className="px-3 py-2 font-medium capitalize">
                      {role}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Object.keys(draft.entityVisibility || {}).map((group) => {
                  const memberTypes = typesByGroup[group] || [];
                  return (
                    <tr key={group} className="hover:bg-slate-50/70">
                      <td className="max-w-[260px] px-4 py-2.5 align-top">
                        <div className="font-medium text-slate-900">
                          {POLICY_GROUP_LABELS[group] || group}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {memberTypes.map((type) => {
                            const c = getEntityColor(type);
                            return (
                              <span
                                key={type}
                                className="rounded border px-1 py-0 font-mono text-[10px]"
                                style={{
                                  backgroundColor: c.bg,
                                  borderColor: c.border,
                                  color: c.text,
                                }}
                              >
                                {type}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      {POLICY_ROLES.map((role) => {
                        const cellErr = getFieldError(`entityVisibility.${group}.${role}`);
                        return (
                          <td key={role} className="whitespace-nowrap px-3 py-2.5 align-middle">
                            <ActionSegmentedControl
                              value={draft.entityVisibility[group][role]}
                              onChange={(action) => updateVisibility(group, role, action)}
                              ariaLabel={`${POLICY_GROUP_LABELS[group] || group} for ${role}`}
                            />
                            {cellErr ? (
                              <p role="alert" className="mt-1 text-[11px] text-red-700">
                                {cellErr}
                              </p>
                            ) : null}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}

                {/* Default action per role */}
                <tr className="bg-slate-50/80">
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900">Default action</div>
                    <div className="text-[11px] text-slate-500">
                      Fallback for custom dictionary types not assigned to a group.
                    </div>
                  </td>
                  {POLICY_ROLES.map((role) => (
                    <td key={role} className="whitespace-nowrap px-3 py-2.5 align-middle">
                      <ActionSegmentedControl
                        value={draft.defaultAction?.[role]}
                        onChange={(action) => updateDefaultAction(role, action)}
                        ariaLabel={`Default action for ${role}`}
                      />
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* (c) Routing */}
      <Card>
        <CardHeader>
          <CardTitle>Routing &amp; sensitivity</CardTitle>
          <CardDescription>
            Complexity blend weights, tier boundaries, and sensitivity threshold for forcing the
            self-hosted small model.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Blend weights */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-slate-800">
              Complexity blend weights (linked to sum to 1.00)
            </h4>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="weight-classifier"
                  className="flex items-center justify-between text-xs text-slate-700"
                >
                  <span>Classifier weight</span>
                  <span className="font-mono tabular-nums font-medium">
                    {Number(draft.routing.weights.classifier).toFixed(2)}
                  </span>
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    id="weight-classifier"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={Number(draft.routing.weights.classifier) || 0}
                    onChange={(e) => updateWeight('classifier', e.target.value)}
                    className="w-full accent-blue-600"
                  />
                  <input
                    aria-label="Classifier weight value"
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={draft.routing.weights.classifier}
                    onChange={(e) => updateWeight('classifier', e.target.value)}
                    className="h-8 w-20 rounded-md border border-slate-200 px-2 font-mono text-xs tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="weight-heuristic"
                  className="flex items-center justify-between text-xs text-slate-700"
                >
                  <span>Heuristic weight</span>
                  <span className="font-mono tabular-nums font-medium">
                    {Number(draft.routing.weights.heuristic).toFixed(2)}
                  </span>
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    id="weight-heuristic"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={Number(draft.routing.weights.heuristic) || 0}
                    onChange={(e) => updateWeight('heuristic', e.target.value)}
                    className="w-full accent-blue-600"
                  />
                  <input
                    aria-label="Heuristic weight value"
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={draft.routing.weights.heuristic}
                    onChange={(e) => updateWeight('heuristic', e.target.value)}
                    className="h-8 w-20 rounded-md border border-slate-200 px-2 font-mono text-xs tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>
            {getFieldError('routing.weights') ? (
              <p role="alert" className="text-xs font-medium text-red-700">
                {getFieldError('routing.weights')}
              </p>
            ) : null}
          </div>

          {/* Thresholds + visual bar */}
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <h4 className="text-xs font-semibold text-slate-800">
              Tier complexity thresholds (0 &lt; small &lt; medium &lt; 1)
            </h4>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="threshold-small"
                  className="block text-xs font-medium text-slate-700"
                >
                  Small tier ceiling
                </label>
                <input
                  id="threshold-small"
                  type="number"
                  min="0.01"
                  max="0.98"
                  step="0.05"
                  value={draft.routing.thresholds.small}
                  onChange={(e) => updateThreshold('small', e.target.value)}
                  className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2.5 font-mono text-xs tabular-nums focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="threshold-medium"
                  className="block text-xs font-medium text-slate-700"
                >
                  Medium tier ceiling
                </label>
                <input
                  id="threshold-medium"
                  type="number"
                  min="0.02"
                  max="0.99"
                  step="0.05"
                  value={draft.routing.thresholds.medium}
                  onChange={(e) => updateThreshold('medium', e.target.value)}
                  className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2.5 font-mono text-xs tabular-nums focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="threshold-sensitivity"
                  className="block text-xs font-medium text-slate-700"
                >
                  Sensitivity threshold (0–1)
                </label>
                <input
                  id="threshold-sensitivity"
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={draft.sensitivity.threshold}
                  onChange={(e) => updateSensitivity(e.target.value)}
                  className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2.5 font-mono text-xs tabular-nums focus:border-blue-600 focus:outline-none"
                />
                {getFieldError('sensitivity.threshold') ? (
                  <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                    {getFieldError('sensitivity.threshold')}
                  </p>
                ) : null}
              </div>
            </div>

            {getFieldError('routing.thresholds') ? (
              <p role="alert" className="text-xs font-medium text-red-700">
                {getFieldError('routing.thresholds')}
              </p>
            ) : null}

            {/* Visual 3-tier bar */}
            <div className="space-y-1">
              <div
                className="flex h-6 w-full overflow-hidden rounded-md border border-slate-200 bg-slate-100 text-[11px] font-medium"
                aria-label="Tier threshold distribution"
              >
                {barValid ? (
                  <>
                    <div
                      style={{ width: `${smallT * 100}%` }}
                      className="flex items-center justify-center truncate bg-emerald-100 px-1 text-emerald-900"
                    >
                      Small (&lt;{smallT.toFixed(2)})
                    </div>
                    <div
                      style={{ width: `${(mediumT - smallT) * 100}%` }}
                      className="flex items-center justify-center truncate border-x border-slate-200 bg-blue-100 px-1 text-blue-900"
                    >
                      Medium ({smallT.toFixed(2)}–{mediumT.toFixed(2)})
                    </div>
                    <div
                      style={{ width: `${(1 - mediumT) * 100}%` }}
                      className="flex items-center justify-center truncate bg-slate-200 px-1 text-slate-800"
                    >
                      Large (&ge;{mediumT.toFixed(2)})
                    </div>
                  </>
                ) : (
                  <div className="flex w-full items-center justify-center text-red-700">
                    Fix thresholds (0 &lt; small &lt; medium &lt; 1) to preview tier ranges
                  </div>
                )}
              </div>
              <div className="flex justify-between font-mono text-[10px] tabular-nums text-slate-400">
                <span>0.00</span>
                <span>0.50</span>
                <span>1.00</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* (d) Read-only Tiers table */}
      <Card>
        <CardHeader>
          <CardTitle>Configured model tiers</CardTitle>
          <CardDescription>
            Read-only summary of configured tier models from server configuration. Edit model IDs in
            backend environment variables or models.json.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Tier</th>
                <th className="px-4 py-2 font-medium">Provider</th>
                <th className="px-4 py-2 font-medium">Model ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {['small', 'medium', 'large'].map((tierName) => {
                const cfg = draft.tiers?.[tierName];
                return (
                  <tr key={tierName}>
                    <td className="px-4 py-2 font-medium capitalize text-slate-900">{tierName}</td>
                    <td className="px-4 py-2 font-mono text-xs text-slate-700">
                      {cfg?.provider || '—'}
                    </td>
                    <td className="px-4 py-2 font-mono text-xs text-slate-900">
                      {cfg?.id || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <PolicyReviewDialog
        open={reviewOpen}
        onClose={() => {
          if (!saving) setReviewOpen(false);
        }}
        changes={changes}
        saving={saving}
        error={saveError}
        onConfirm={handleConfirmSave}
      />
    </div>
  );
}
