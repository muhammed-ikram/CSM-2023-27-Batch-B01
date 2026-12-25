import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PipelineHeaderStrip } from '../components/PipelineHeaderStrip';
import { RecentRunsPopover } from '../components/RecentRunsPopover';
import { BuildPromptStageCard } from '../components/stages/BuildPromptStageCard';
import { DemaskStageCard } from '../components/stages/DemaskStageCard';
import { GenerateStageCard } from '../components/stages/GenerateStageCard';
import { OutputScanStageCard } from '../components/stages/OutputScanStageCard';
import { PersistStageCard } from '../components/stages/PersistStageCard';
import { RouteStageCard } from '../components/stages/RouteStageCard';

const mockHistory = vi.fn();

vi.mock('../lib/api', () => ({
  history: (...args) => mockHistory(...args),
}));

describe('Stage cards 7 to 12, Header Strip, and Recent Runs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('RouteStageCard renders complexity meters, classifier not-used reason, sensitivity, and badges', () => {
    render(
      <RouteStageCard
        output={{
          tier: 'small',
          taskType: 'analysis',
          complexity: { heuristic: 0.42, classifier: null, blended: 0.42 },
          sensitivity: { score: 0.85, forced: true, reasons: ['entity:AADHAAR(0.85)'] },
          selfHosted: true,
          classifierUsed: false,
          reasons: [
            'Classifier weights mismatch; using heuristic alone.',
            'Sensitivity score 0.850 >= 0.70; forced to small tier',
          ],
        }}
      />
    );

    expect(screen.getByText('analysis')).toBeInTheDocument();
    expect(screen.getByText('Not used')).toBeInTheDocument();
    expect(screen.getByText('Self-hosted')).toBeInTheDocument();
    expect(screen.getByText('Forced to self-hosted')).toBeInTheDocument();
    expect(screen.getByText('Threshold: 0.70')).toBeInTheDocument();
    expect(
      screen.getAllByText(/Classifier weights mismatch; using heuristic alone\./i).length
    ).toBeGreaterThanOrEqual(1);
  });

  it('BuildPromptStageCard keeps messages collapsed by default and expands on click', async () => {
    const user = userEvent.setup();
    render(
      <BuildPromptStageCard
        output={{
          contextTokens: 1240,
          messages: [
            { role: 'system', content: 'System rules with <PROJECT_CODE_1>.' },
            { role: 'user', content: 'User question for <PERSON_1>.' },
          ],
        }}
      />
    );

    expect(screen.getByText(/Context tokens: 1,240/i)).toBeInTheDocument();
    const systemBtn = screen.getByRole('button', { name: /system/i });
    expect(systemBtn).toHaveAttribute('aria-expanded', 'false');

    await user.click(systemBtn);
    expect(systemBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('<PROJECT_CODE_1>')).toBeInTheDocument();
  });

  it('GenerateStageCard displays attempts timeline, escalated badge, formatted tokens, and USD cost', () => {
    render(
      <GenerateStageCard
        output={{
          tier: 'medium',
          model: 'gemini-3.5-flash-lite',
          provider: 'gemini',
          selfHosted: false,
          escalated: true,
          tokensIn: 1200,
          tokensOut: 340,
          latencyMs: 1450,
          cost: 0.000384,
          baselineCost: 0.002175,
          savings: 0.001791,
          attempts: [
            { tier: 'small', status: 'escalate', reason: 'too_short', tokensIn: 600, tokensOut: 10 },
            { tier: 'medium', status: 'ok', reason: 'ok', tokensIn: 600, tokensOut: 330 },
          ],
        }}
      />
    );

    expect(screen.getByText('Escalated')).toBeInTheDocument();
    expect(screen.getByText('1,200 in · 340 out')).toBeInTheDocument();
    expect(screen.getByText('1.45 s')).toBeInTheDocument();
    expect(screen.getByText(/Actual: \$0\.000384/)).toBeInTheDocument();
    expect(screen.getByText(/Baseline \(large\): \$0\.002175/)).toBeInTheDocument();
    expect(screen.getByText(/USD \(from models\.json\)/)).toBeInTheDocument();
    expect(screen.getByText('too_short')).toBeInTheDocument();
  });

  it('OutputScanStageCard shows calm empty state or finding types without values', () => {
    const { rerender } = render(
      <OutputScanStageCard
        output={{ findings: [], counts: { remasked: 0, redacted: 0, unverified: 0, total: 0 } }}
      />
    );
    expect(screen.getByText(/No issues found\./i)).toBeInTheDocument();

    rerender(
      <OutputScanStageCard
        output={{
          findings: [
            { type: 'PAN', action: 'redacted' },
            { type: 'EMAIL', action: 'remasked' },
          ],
          counts: { remasked: 1, redacted: 1, unverified: 0, total: 2 },
        }}
      />
    );
    expect(screen.getByText('Re-masked: 1')).toBeInTheDocument();
    expect(screen.getByText('Redacted: 1')).toBeInTheDocument();
    expect(screen.getByText('PAN')).toBeInTheDocument();
    expect(screen.getByText('EMAIL')).toBeInTheDocument();
  });

  it('DemaskStageCard renders role, counts, and before/after answers', () => {
    render(
      <DemaskStageCard
        output={{
          role: 'manager',
          revealed: ['<PERSON_1>'],
          masked: ['<AADHAAR_1>'],
          redacted: [],
          unknown: [],
          answer: 'Hello Arjun Mehta (<AADHAAR_1>).',
        }}
        maskedAnswer="Hello <PERSON_1> (<AADHAAR_1>)."
      />
    );

    expect(screen.getByText('manager')).toBeInTheDocument();
    expect(screen.getByText('Revealed: 1')).toBeInTheDocument();
    expect(screen.getByText('Kept masked: 1')).toBeInTheDocument();
    expect(screen.getByText('Redacted: 0')).toBeInTheDocument();
    expect(screen.getByText('Hello Arjun Mehta (<AADHAAR_1>).')).toBeInTheDocument();
  });

  it('PersistStageCard renders traceId, Saved status, and Open replay link', () => {
    render(
      <MemoryRouter>
        <PersistStageCard output={{ traceId: 'tr-123' }} traceSaved={true} isReplay={false} />
      </MemoryRouter>
    );

    expect(screen.getByText('tr-123')).toBeInTheDocument();
    expect(screen.getByText('Saved')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Open replay/i });
    expect(link).toHaveAttribute('href', '/chat/trace/tr-123');
  });

  it('PipelineHeaderStrip shows skeletons while running and metrics when complete', () => {
    const { rerender } = render(
      <PipelineHeaderStrip run={{ status: 'running', stages: [], result: null }} llmMode="mock" />
    );
    expect(screen.getByLabelText('Run summary metrics')).toHaveAttribute('aria-busy', 'true');

    rerender(
      <PipelineHeaderStrip
        run={{
          status: 'ok',
          stages: [],
          result: {
            summary: {
              tier: 'small',
              model: 'qwen2.5:1.5b',
              selfHosted: true,
              tokensIn: 1050,
              tokensOut: 220,
              cost: 0,
              baselineCost: 0.001613,
              savings: 0.001613,
              latencyMs: 420,
            },
          },
        }}
        llmMode="live"
      />
    );
    const strip = screen.getByLabelText('Run summary metrics');
    expect(strip).toHaveAttribute('aria-busy', 'false');
    expect(strip).toHaveTextContent('1,050 / 220');
    expect(strip).toHaveTextContent('100.0%');
    expect(strip).toHaveTextContent('420 ms');
    expect(strip).toHaveTextContent('Self-hosted');
    expect(strip).toHaveTextContent('Live');
  });

  it('RecentRunsPopover loads last 10 runs and navigates to replay on click', async () => {
    mockHistory.mockResolvedValueOnce({
      items: [
        {
          traceId: 'tr-recent-1',
          createdAt: '2026-12-10T10:00:00.000Z',
          status: 'ok',
          tier: 'small',
          model: 'mock-small',
          cost: 0,
          maskedPromptPreview: 'Check <PROJECT_CODE_1> status',
        },
      ],
      nextCursor: null,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route path="/chat" element={<RecentRunsPopover />} />
          <Route path="/chat/trace/:traceId" element={<div>Opened trace page</div>} />
        </Routes>
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: /Recent runs/i }));

    await waitFor(() => {
      expect(screen.getByText('Check <PROJECT_CODE_1> status')).toBeInTheDocument();
    });
    expect(mockHistory).toHaveBeenCalledWith({ limit: 10 });

    await user.click(screen.getByText('Check <PROJECT_CODE_1> status'));
    await waitFor(() => {
      expect(screen.getByText('Opened trace page')).toBeInTheDocument();
    });
  });
});
