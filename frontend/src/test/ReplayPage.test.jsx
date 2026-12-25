import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ReplayPage } from '../pages/ReplayPage';
import { STORED_TRACE_FIXTURE } from './fixtures/storedTrace';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-emp-eng', name: 'Priya Sharma', role: 'employee', department: 'Engineering' },
    meta: { llmMode: 'mock' },
    demoMode: false,
  }),
}));

const mockGetTrace = vi.fn();
const mockHistory = vi.fn();

vi.mock('../lib/api', () => ({
  getTrace: (...args) => mockGetTrace(...args),
  history: (...args) => mockHistory(...args),
}));

function renderReplay(traceId = 'trace-fixture-01') {
  return render(
    <MemoryRouter initialEntries={[`/chat/trace/${traceId}`]}>
      <Routes>
        <Route path="/chat/trace/:traceId" element={<ReplayPage />} />
        <Route path="/chat" element={<div>Chat home</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ReplayPage with stored trace fixture', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHistory.mockResolvedValue({ items: [], nextCursor: null });
  });

  it('renders Replay banner, unstored-fields notice, header strip metrics, and all 12 stages', async () => {
    mockGetTrace.mockResolvedValueOnce(STORED_TRACE_FIXTURE);
    const user = userEvent.setup();

    renderReplay('trace-fixture-01');

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Replay banner' })).toBeInTheDocument();
    });

    expect(mockGetTrace).toHaveBeenCalledWith('trace-fixture-01');
    expect(screen.getByText('trace-fixture-01')).toBeInTheDocument();
    expect(screen.getByText(/live-only fields are not persisted/i)).toBeInTheDocument();
    expect(screen.getByText(/beforeText/)).toBeInTheDocument();

    // Header strip metrics
    const metricsStrip = screen.getByLabelText('Run summary metrics');
    expect(metricsStrip).toHaveTextContent('48 / 22');
    expect(metricsStrip).toHaveTextContent('$0.000000');
    expect(metricsStrip).toHaveTextContent('$0.000118');
    expect(metricsStrip).toHaveTextContent('100.0%');
    expect(metricsStrip).toHaveTextContent('79 ms');
    expect(metricsStrip).toHaveTextContent('Self-hosted');
    expect(metricsStrip).toHaveTextContent('Mock');

    // Expand all 12 stages and confirm stage 7-12 content renders from stored data
    await user.click(screen.getByRole('button', { name: /Expand all/i }));

    expect(screen.getByText('Forced to self-hosted')).toBeInTheDocument();
    expect(screen.getByText(/All messages sent to the model are masked/i)).toBeInTheDocument();
    expect(screen.getByText(/Attempts timeline \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/No issues found\./i)).toBeInTheDocument();
    expect(screen.getByText(/Before \(post-scan masked response\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Currently viewing this stored trace in Replay mode/i)
    ).toBeInTheDocument();
  });

  it('renders vault-expired warning and keeps HTML/script answer text escaped', async () => {
    mockGetTrace.mockResolvedValueOnce({
      ...STORED_TRACE_FIXTURE,
      vaultExpired: true,
      answer: '<b>Safe</b> <script>window.__xss=1</script>',
    });

    const { container } = renderReplay('trace-fixture-01');

    await waitFor(() => {
      expect(screen.getByText(/Vault entries for this session have expired/i)).toBeInTheDocument();
    });

    expect(screen.getByText('<b>Safe</b> <script>window.__xss=1</script>')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
  });

  it('shows an inline error notice when trace loading fails', async () => {
    mockGetTrace.mockRejectedValueOnce(new Error('Trace not found'));

    renderReplay('missing-trace');

    await waitFor(() => {
      expect(screen.getByText('Could not open trace replay')).toBeInTheDocument();
    });
    expect(screen.getByText('Trace not found')).toBeInTheDocument();
  });
});
