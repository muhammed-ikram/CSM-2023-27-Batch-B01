import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EntityHighlight } from '../components/EntityHighlight';
import { sliceByCodePoints } from '../lib/highlight';

describe('EntityHighlight', () => {
  it('slices emoji and non-Latin text using Unicode code-point offsets', () => {
    // Each emoji is 2 UTF-16 code units but 1 Unicode code point
    const text = '🚀 नमस्ते Arjun Mehta ✅';
    const cps = Array.from(text);
    const start = cps.indexOf('A');
    const end = start + 'Arjun Mehta'.length;

    expect(sliceByCodePoints(text, start, end)).toBe('Arjun Mehta');

    render(
      <EntityHighlight
        text={text}
        entities={[
          { type: 'PERSON', start, end, detector: 'ner', confidence: 0.91 },
        ]}
      />
    );

    const mark = screen.getByText('Arjun Mehta');
    expect(mark.tagName).toBe('MARK');
    expect(mark).toHaveAttribute('data-entity-type', 'PERSON');
    expect(mark).toHaveAttribute('title', 'PERSON via ner (91%)');
  });

  it('renders adjacent entities cleanly without dropping characters', () => {
    const text = 'ABCDE1234F9876543210';
    render(
      <EntityHighlight
        text={text}
        entities={[
          { type: 'PAN', start: 0, end: 10, detector: 'regex', confidence: 0.99 },
          { type: 'PHONE', start: 10, end: 20, detector: 'regex', confidence: 0.95 },
        ]}
      />
    );

    expect(screen.getByText('ABCDE1234F')).toHaveAttribute('data-entity-type', 'PAN');
    expect(screen.getByText('9876543210')).toHaveAttribute('data-entity-type', 'PHONE');
  });

  it('resolves overlapping entities by keeping the longer earlier span', () => {
    const text = 'Contact Project Falcon team';
    // "Project Falcon" is [8, 22], "Falcon" is [16, 22]
    render(
      <EntityHighlight
        text={text}
        entities={[
          { type: 'PROJECT_CODE', start: 8, end: 22, detector: 'dictionary', confidence: 0.95 },
          { type: 'ORG', start: 16, end: 22, detector: 'ner', confidence: 0.7 },
        ]}
      />
    );

    const mark = screen.getByText('Project Falcon');
    expect(mark).toHaveAttribute('data-entity-type', 'PROJECT_CODE');
    expect(screen.queryByText('Falcon')).not.toBeInTheDocument();
  });
});
