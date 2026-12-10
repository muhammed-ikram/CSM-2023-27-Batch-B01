import { describe, expect, it } from 'vitest';
import { createSseParser } from '../lib/sseParser';

describe('createSseParser', () => {
  it('handles events split across arbitrary network chunks', () => {
    const events = [];
    const parser = createSseParser((ev) => events.push(ev));

    parser.feed('eve');
    parser.feed('nt: stage\nda');
    parser.feed('ta: {"stage":"auth"');
    parser.feed(',"status":"ok"}\n\n');
    parser.end();

    expect(events).toEqual([{ event: 'stage', data: '{"stage":"auth","status":"ok"}' }]);
  });

  it('handles CRLF line endings and heartbeat comments', () => {
    const events = [];
    const parser = createSseParser((ev) => events.push(ev));

    parser.feed(': heartbeat\r\n\r\n');
    parser.feed('event: stage\r\ndata: {"stage":"intake"}\r\n\r\n');
    parser.feed(': another comment\r\n');
    parser.feed('event: result\r\ndata: {"traceId":"t1"}\r\n\r\n');
    parser.end();

    expect(events).toEqual([
      { event: 'stage', data: '{"stage":"intake"}' },
      { event: 'result', data: '{"traceId":"t1"}' },
    ]);
  });

  it('joins multi-line data fields with newlines', () => {
    const events = [];
    const parser = createSseParser((ev) => events.push(ev));

    parser.feed('event: stage\ndata: line one\ndata: line two\ndata: line three\n\n');
    parser.end();

    expect(events).toEqual([{ event: 'stage', data: 'line one\nline two\nline three' }]);
  });

  it('dispatches a final event even without a trailing blank line', () => {
    const events = [];
    const parser = createSseParser((ev) => events.push(ev));

    parser.feed('event: result\ndata: {"traceId":"final-only"}');
    parser.end();

    expect(events).toEqual([{ event: 'result', data: '{"traceId":"final-only"}' }]);
  });
});
