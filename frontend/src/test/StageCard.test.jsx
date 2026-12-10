import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { StageCard } from '../components/StageCard';

describe('StageCard', () => {
  it('renders pending, running skeleton, ok, error, and Raw JSON toggle states', async () => {
    const user = userEvent.setup();

    const { rerender } = render(
      <StageCard
        index={1}
        name="Auth & Policy"
        description="Resolves role and clearance."
        status="pending"
      >
        <div>Body content</div>
      </StageCard>
    );

    expect(screen.getByLabelText('Pending')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: /Auth & Policy/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Running state shows skeleton when expanded
    rerender(
      <StageCard
        index={1}
        name="Auth & Policy"
        description="Resolves role and clearance."
        status="running"
        expanded={true}
      >
        <div>Body content</div>
      </StageCard>
    );
    expect(screen.getByLabelText('Loading stage output')).toBeInTheDocument();

    // Ok state shows children and toggles to Raw JSON
    rerender(
      <StageCard
        index={1}
        name="Auth & Policy"
        description="Resolves role and clearance."
        status="ok"
        durationMs={12}
        summary="employee · Engineering · Internal"
        rawPayload={{ stage: 'auth', status: 'ok' }}
        expanded={true}
      >
        <div>Structured Auth Details</div>
      </StageCard>
    );

    expect(screen.getByText('12 ms')).toBeInTheDocument();
    expect(screen.getByText('Structured Auth Details')).toBeInTheDocument();

    const jsonBtn = screen.getByRole('button', { name: /JSON/i });
    await user.click(jsonBtn);
    expect(screen.getByText(/"stage": "auth"/)).toBeInTheDocument();

    // Error state renders ErrorNotice
    rerender(
      <StageCard
        index={3}
        name="Detect Entities"
        description="Detects sensitive spans."
        status="error"
        errorMessage="Sidecar unreachable"
        expanded={true}
      >
        <div>Should not render</div>
      </StageCard>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Sidecar unreachable');
  });
});
