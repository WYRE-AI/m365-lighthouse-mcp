import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildUrl, graphGet, MANAGED_TENANTS_ROOT } from '../client.js';
import { ArgumentError, GraphApiError } from '../types.js';
import { always, FAKE_TOKEN, jsonResponse, mockGraph } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('buildUrl', () => {
  it('builds managedTenants beta URLs and rejects escapes', () => {
    const url = buildUrl('/tenants', [
      ['$top', '10'],
      ['$filter', "displayName eq 'Acme'"],
    ]);
    expect(url.origin).toBe('https://graph.microsoft.com');
    expect(url.pathname).toBe(`${MANAGED_TENANTS_ROOT}/tenants`);
    expect(url.searchParams.get('$top')).toBe('10');
    expect(() => buildUrl('../users')).toThrow(ArgumentError);
    expect(() => buildUrl('https://evil.example/tenants')).toThrow(ArgumentError);
  });
});

describe('graphGet', () => {
  it('sends Bearer auth, GET only, and refuses redirects', async () => {
    const { calls } = mockGraph([
      always((call) => {
        expect(call.method).toBe('GET');
        expect(call.redirect).toBe('manual');
        expect(call.headers.authorization).toBe(`Bearer ${FAKE_TOKEN}`);
        return jsonResponse({ value: [{ id: 't1' }] });
      }),
    ]);
    const body = await graphGet({ accessToken: FAKE_TOKEN }, { path: '/tenants' });
    expect(body).toEqual({ value: [{ id: 't1' }] });
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe(`${MANAGED_TENANTS_ROOT}/tenants`);
  });

  it('surfaces Graph errors without echoing the token', async () => {
    mockGraph([
      always(() =>
        jsonResponse(
          { error: { code: 'AccessDenied', message: 'Insufficient privileges' } },
          403,
          { 'request-id': 'req-1' },
        ),
      ),
    ]);
    await expect(graphGet({ accessToken: FAKE_TOKEN }, { path: '/auditEvents' })).rejects.toMatchObject({
      status: 403,
      requestId: 'req-1',
    } satisfies Partial<GraphApiError>);
    try {
      await graphGet({ accessToken: FAKE_TOKEN }, { path: '/auditEvents' });
    } catch (err) {
      expect(String(err)).not.toContain(FAKE_TOKEN);
      expect((err as Error).message).toMatch(/ManagedTenants\.Read\.All|Insufficient privileges|403/);
    }
  });

  it('rejects a Bearer-prefixed token before calling Graph', async () => {
    const { fetchMock } = mockGraph();
    await expect(graphGet({ accessToken: `Bearer ${FAKE_TOKEN}` }, { path: '/tenants' })).rejects.toThrow(/Bearer/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps a string cause code on network failures', async () => {
    const err = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw err;
    }));
    await expect(graphGet({ accessToken: FAKE_TOKEN }, { path: '/tenants' })).rejects.toMatchObject({
      message: 'Could not reach Microsoft Graph (network error: ENOTFOUND).',
    } satisfies Partial<GraphApiError>);
  });
});
