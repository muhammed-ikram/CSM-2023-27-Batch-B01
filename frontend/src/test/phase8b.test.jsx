import { describe, expect, it, vi } from 'vitest';
import {
  buildAuditSearchParams,
  filtersToApiQuery,
  parseAuditFilters,
} from '../lib/auditFilters';
import { clearStoredToken, setStoredToken } from '../lib/api';
import { downloadAuthenticatedBlob, parseDownloadFilename } from '../lib/downloadHelper';

describe('auditFilters pure URL query-string helpers', () => {
  it('round-trips filter state through URLSearchParams cleanly', () => {
    const input = {
      range: '30d',
      from: '',
      to: '',
      actor: 'user-123',
      role: 'manager',
      action: 'chat.request',
      tier: 'small',
      model: 'qwen2.5:1.5b',
      outcome: 'ok',
      source: 'redteam',
      hadSensitive: true,
      hadBlocked: true,
    };

    const params = buildAuditSearchParams(input);
    expect(params.get('range')).toBe('30d');
    expect(params.get('hadSensitive')).toBe('true');
    expect(params.get('hadBlocked')).toBe('true');

    const parsed = parseAuditFilters(params);
    expect(parsed).toEqual(input);
  });

  it('defaults to 7d range and computes ISO from/to in filtersToApiQuery', () => {
    const parsed = parseAuditFilters('');
    expect(parsed.range).toBe('7d');
    expect(parsed.hadSensitive).toBe(false);

    const fixedNow = new Date('2026-12-25T12:00:00.000Z');
    const apiQuery = filtersToApiQuery(parsed, fixedNow);
    expect(apiQuery.to).toBe('2026-12-25T12:00:00.000Z');
    expect(apiQuery.from).toBe('2026-12-18T12:00:00.000Z');
  });
});

describe('downloadAuthenticatedBlob helper', () => {
  it('parses Content-Disposition filename with fallback', () => {
    expect(
      parseDownloadFilename('attachment; filename="sentinel-audit-2026-12-25.csv"', 'fallback.csv')
    ).toBe('sentinel-audit-2026-12-25.csv');
    expect(parseDownloadFilename(null, 'fallback.csv')).toBe('fallback.csv');
  });

  it('fetches with Authorization Bearer header from sessionStorage and downloads Blob', async () => {
    setStoredToken('session-only-jwt');
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response('id,action\r\n1,chat.request\r\n', {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="sentinel-audit-2026-12-25.csv"',
          'X-Export-Truncated': 'false',
        },
      })
    );
    const triggerSpy = vi.fn();

    const result = await downloadAuthenticatedBlob({
      path: '/api/admin/audit/export?format=csv',
      fallbackFilename: 'sentinel-audit.csv',
      fetchFn: fetchSpy,
      triggerDownload: triggerSpy,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    expect(init.headers.get('Authorization')).toBe('Bearer session-only-jwt');
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    expect(result.filename).toBe('sentinel-audit-2026-12-25.csv');
    expect(result.truncated).toBe(false);

    clearStoredToken();
  });
});
