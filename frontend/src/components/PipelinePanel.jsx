import { useMemo, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { PIPELINE_STAGES } from '../config/stages';
import { formatClearanceName, formatCost, formatNumber } from '../lib/format';
import { createInitialStages } from '../state/runReducer';
import { PipelineHeaderStrip } from './PipelineHeaderStrip';
import { StageCard } from './StageCard';
import { AuthStageCard } from './stages/AuthStageCard';
import { BuildPromptStageCard } from './stages/BuildPromptStageCard';
import { DemaskStageCard } from './stages/DemaskStageCard';
import { DetectStageCard } from './stages/DetectStageCard';
import { GenerateStageCard } from './stages/GenerateStageCard';
import { IntakeStageCard } from './stages/IntakeStageCard';
import { MaskContextStageCard } from './stages/MaskContextStageCard';
import { MaskStageCard } from './stages/MaskStageCard';
import { OutputScanStageCard } from './stages/OutputScanStageCard';
import { PersistStageCard } from './stages/PersistStageCard';
import { RetrieveStageCard } from './stages/RetrieveStageCard';
import { RouteStageCard } from './stages/RouteStageCard';
import { Button } from './ui/Button';

function summarizeStage(stageEntry) {
  const { stage, status, output, decisions } = stageEntry;
  if (status === 'pending') return '';
  if (status === 'running') return 'Running…';
  if (status === 'error') {
    return decisions?.reason || output?.message || 'Stage failed';
  }
  if (!output) return decisions?.reason || 'Completed';

  switch (stage) {
    case 'auth':
      return `${output.role} · ${output.department} · ${formatClearanceName(output.clearance)}`;
    case 'intake': {
      const attCount = Array.isArray(output.attachments) ? output.attachments.length : 0;
      return `${formatNumber(output.messageChars)} chars${attCount > 0 ? `, ${attCount} attachment(s)` : ''}`;
    }
    case 'detect': {
      const count = Array.isArray(output.entities) ? output.entities.length : 0;
      return `${count} entity span(s) (${output.mode || 'default'})`;
    }
    case 'mask': {
      const count = Array.isArray(output.placeholders) ? output.placeholders.length : 0;
      const dropped = Array.isArray(output.droppedEntities) ? output.droppedEntities.length : 0;
      return `${count} placeholder(s)${dropped > 0 ? `, ${dropped} dropped` : ''}`;
    }
    case 'retrieve': {
      const allowed = Array.isArray(output.chunks) ? output.chunks.length : 0;
      const blocked = Array.isArray(output.blockedChunks) ? output.blockedChunks.length : null;
      return blocked !== null
        ? `${allowed} allowed, ${blocked} blocked`
        : `${allowed} allowed chunk(s)`;
    }
    case 'mask_context': {
      const count = Array.isArray(output.chunks) ? output.chunks.length : 0;
      return `${count} chunk(s) · ${formatNumber(output.contextTokens ?? 0)} tokens`;
    }
    case 'route':
      return `${output.tier || '—'}${output.sensitivity?.forced ? ' (forced self-hosted)' : ''}`;
    case 'build_prompt': {
      const msgCount = Array.isArray(output.messages) ? output.messages.length : 0;
      return `${msgCount} message(s) · ${formatNumber(output.contextTokens ?? 0)} context tokens`;
    }
    case 'generate':
      return `${output.tier || '—'} · ${output.model || '—'} · ${formatCost(output.cost)}`;
    case 'output_scan': {
      const total = output.counts?.total ?? 0;
      return total === 0 ? 'No issues found' : `${total} finding(s)`;
    }
    case 'demask': {
      const rev = Array.isArray(output.revealed) ? output.revealed.length : 0;
      const msk = Array.isArray(output.masked) ? output.masked.length : 0;
      const red = Array.isArray(output.redacted) ? output.redacted.length : 0;
      return `${rev} revealed, ${msk} masked, ${red} redacted`;
    }
    case 'persist':
      return output.traceId ? `Trace ${output.traceId}` : 'Persisted';
    default:
      return decisions?.reason || 'Completed';
  }
}

export function PipelinePanel({ run, llmMode = null, headerActions = null }) {
  const [expandedMap, setExpandedMap] = useState({});

  const stages = useMemo(
    () => (run && Array.isArray(run.stages) ? run.stages : createInitialStages()),
    [run]
  );

  const stageById = useMemo(
    () => Object.fromEntries(stages.map((s) => [s.stage, s])),
    [stages]
  );

  const detectOutput = stageById.detect?.output;
  const originalPrompt =
    typeof detectOutput?.originalPrompt === 'string'
      ? detectOutput.originalPrompt
      : run?.prompt || '';

  const maskedAnswer =
    typeof stageById.generate?.output?.maskedAnswer === 'string'
      ? stageById.generate.output.maskedAnswer
      : typeof run?.maskedResponse === 'string'
        ? run.maskedResponse
        : null;

  const finalAnswer =
    typeof stageById.demask?.output?.answer === 'string'
      ? stageById.demask.output.answer
      : typeof run?.result?.answer === 'string'
        ? run.result.answer
        : null;

  const isReplay = Boolean(run?.isReplay);

  const isStageExpanded = (stageId, status) => {
    if (Object.prototype.hasOwnProperty.call(expandedMap, stageId)) {
      return Boolean(expandedMap[stageId]);
    }
    return status === 'error';
  };

  const toggleStage = (stageId, currentExpanded) => {
    setExpandedMap((prev) => ({ ...prev, [stageId]: !currentExpanded }));
  };

  const expandAll = () => {
    const next = {};
    for (const def of PIPELINE_STAGES) next[def.id] = true;
    setExpandedMap(next);
  };

  const collapseAll = () => {
    const next = {};
    for (const def of PIPELINE_STAGES) next[def.id] = false;
    setExpandedMap(next);
  };

  const renderStageBody = (stageId, entry) => {
    switch (stageId) {
      case 'auth':
        return <AuthStageCard output={entry.output} />;
      case 'intake':
        return <IntakeStageCard output={entry.output} />;
      case 'detect':
        return <DetectStageCard output={entry.output} fallbackPrompt={originalPrompt} />;
      case 'mask':
        return <MaskStageCard output={entry.output} originalPrompt={originalPrompt} />;
      case 'retrieve':
        return <RetrieveStageCard output={entry.output} />;
      case 'mask_context':
        return (
          <MaskContextStageCard
            output={entry.output}
            demoMode={Boolean(run?.demoMode)}
          />
        );
      case 'route':
        return <RouteStageCard output={entry.output} />;
      case 'build_prompt':
        return <BuildPromptStageCard output={entry.output} />;
      case 'generate':
        return <GenerateStageCard output={entry.output} />;
      case 'output_scan':
        return <OutputScanStageCard output={entry.output} />;
      case 'demask': {
        // In replay mode, prefer the viewer's freshly re-demasked counts if present
        const demaskOutput =
          isReplay && run?.viewerDemask
            ? {
                ...(entry.output || {}),
                role: run.viewerDemask.role ?? entry.output?.role,
                revealed: run.viewerDemask.revealed ?? entry.output?.revealed,
                masked: run.viewerDemask.masked ?? entry.output?.masked,
                redacted: run.viewerDemask.redacted ?? entry.output?.redacted,
                unknown: run.viewerDemask.unknown ?? entry.output?.unknown,
              }
            : entry.output;
        return (
          <DemaskStageCard
            output={demaskOutput}
            maskedAnswer={maskedAnswer}
            finalAnswer={finalAnswer}
            isReplay={isReplay}
            vaultExpired={Boolean(run?.vaultExpired)}
          />
        );
      }
      case 'persist':
        return (
          <PersistStageCard
            output={entry.output}
            traceSaved={run?.result?.traceSaved ?? entry.status === 'ok'}
            isReplay={isReplay}
          />
        );
      default:
        return null;
    }
  };

  const completedCount = stages.filter((s) => s.status === 'ok' || s.status === 'skipped').length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Pipeline Inspector</h2>
          <p className="text-xs text-slate-500">
            {run
              ? `${completedCount} of ${PIPELINE_STAGES.length} stages completed`
              : 'Send a prompt to inspect all 12 security and routing stages live.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {headerActions}
          <Button variant="secondary" size="sm" onClick={expandAll}>
            <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
            Expand all
          </Button>
          <Button variant="secondary" size="sm" onClick={collapseAll}>
            <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
            Collapse all
          </Button>
        </div>
      </div>

      <PipelineHeaderStrip run={run} llmMode={llmMode} />

      <div className="flex-1 space-y-2 overflow-y-auto p-4">
        {PIPELINE_STAGES.map((def) => {
          const entry = stageById[def.id] || {
            stage: def.id,
            status: 'pending',
            input: null,
            output: null,
            decisions: null,
            durationMs: null,
          };
          const expanded = isStageExpanded(def.id, entry.status);
          const rawPayload =
            entry.status === 'pending'
              ? null
              : {
                  stage: entry.stage,
                  status: entry.status,
                  durationMs: entry.durationMs,
                  input: entry.input,
                  output: entry.output,
                  decisions: entry.decisions,
                };

          return (
            <StageCard
              key={def.id}
              index={def.index}
              name={def.name}
              description={def.description}
              status={entry.status}
              durationMs={entry.durationMs}
              summary={summarizeStage(entry)}
              rawPayload={rawPayload}
              errorMessage={
                entry.status === 'error'
                  ? entry.decisions?.reason || run?.error?.message || 'Stage failed.'
                  : null
              }
              expanded={expanded}
              onToggleExpand={() => toggleStage(def.id, expanded)}
            >
              {renderStageBody(def.id, entry)}
            </StageCard>
          );
        })}
      </div>
    </div>
  );
}
