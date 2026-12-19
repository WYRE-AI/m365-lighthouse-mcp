import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetGatewayLock } from '../config.js';
import { resolveHttpConfig, s2sSecretProblem, startHttpServer, StartupError, type HttpConfig } from '../http.js';
import { resetToolsets } from '../tools/index.js';
import { FAKE_ENV_TOKEN, FAKE_S2S_SECRET, FAKE_TOKEN, jsonResponse, TOOL_COUNT } from './helpers.js';

const ENV_KEYS = [
  'AUTH_MODE',
  'CONDUIT_S2S_SECRET',
  'MCP_ALLOW_INSECURE_DEV',
  'MCP_HTTP_HOST',
  'MCP_HTTP_PORT',
  'MCP_ALLOWED_HOSTS',
  'M365_LIGHTHOUSE_ACCESS_TOKEN',
  'M365_LIGHTHOUSE_TOOL_TIERS',
];
const saved = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
const servers: Server[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(async () => {
  vi.unstubAllGlobals();
  resetGatewayLock();
  resetToolsets();
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});
afterAll(() => {
  for (const [k, v] of saved) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function mint(secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac('sha256', secret).update(`t=${t}`).digest('hex')}`;
}

async function listen(overrides: Partial<HttpConfig> = {}): Promise<number> {
  const config: HttpConfig = {
    s2sSecret: FAKE_S2S_SECRET,
    host: '127.0.0.1',
    port: 0,
    authMode: 'gateway',
    allowedHosts: null,
    ...overrides,
  };
  const server = await startHttpServer(config);
  servers.push(server);
  return (server.address() as AddressInfo).port;
}

const listTools = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
const callTenants = JSON.stringify({
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/call',
  params: { name: 'lighthouse_list_tenants', arguments: {} },
});

const gatewayHeaders = {
  'x-m365-lighthouse-access-token': FAKE_TOKEN,
  'x-conduit-tool-tiers': 'read,admin',
};

function post(port: number, body: string, headers: Record<string, string> = {}, path = '/mcp') {
  return realFetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body,
  });
}

function stubGraphOnly() {
  const upstream: Array<{ path: string; authorization: string | null }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === '127.0.0.1') return realFetch(input, init);
      upstream.push({ path: url.pathname, authorization: new Headers(init?.headers).get('authorization') });
      return jsonResponse({ value: [{ id: 't1' }] });
    }),
  );
  return upstream;
}

type RpcResult = { result: { tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean } };

describe('resolveHttpConfig (startup fails closed)', () => {
  it('refuses an empty S2S secret', () => {
    expect(() =>
      resolveHttpConfig({
        MCP_TRANSPORT: 'http',
        MCP_HTTP_PORT: '8080',
        MCP_HTTP_HOST: '0.0.0.0',
        AUTH_MODE: 'gateway',
        M365_LIGHTHOUSE_TOOL_TIERS: 'read',
      }),
    ).toThrow(/CONDUIT_S2S_SECRET is empty/);
  });

  it.each([
    ['changeme', /placeholder/],
    ['replace-with-a-real-secret-0123456789abcdef', /placeholder/],
    ['conduit-s2s-secret', /placeholder/],
    ['a'.repeat(64), /repeated/],
  ])('refuses weak secret %j', (secret, why) => {
    expect(s2sSecretProblem(secret)).toMatch(why);
    expect(() => resolveHttpConfig({ CONDUIT_S2S_SECRET: secret, AUTH_MODE: 'gateway' })).toThrow(StartupError);
  });

  it('accepts a strong secret', () => {
    expect(resolveHttpConfig({ CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: 'gateway' })).toMatchObject({
      host: '127.0.0.1',
      port: 8080,
      authMode: 'gateway',
    });
  });

  it('env mode requires M365_LIGHTHOUSE_ACCESS_TOKEN', () => {
    expect(() => resolveHttpConfig({ CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: 'env' })).toThrow(
      /M365_LIGHTHOUSE_ACCESS_TOKEN/,
    );
    expect(
      resolveHttpConfig({
        CONDUIT_S2S_SECRET: FAKE_S2S_SECRET,
        AUTH_MODE: 'env',
        M365_LIGHTHOUSE_ACCESS_TOKEN: FAKE_ENV_TOKEN,
      }).authMode,
    ).toBe('env');
  });
});

describe('HTTP /health and /mcp auth', () => {
  it('serves unauthenticated /health', async () => {
    const port = await listen();
    const res = await realFetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; mode: string };
    expect(body.status).toBe('ok');
    expect(body.mode).toBe('gateway');
  });

  it('rejects /mcp without X-Gateway-S2S', async () => {
    const port = await listen();
    const res = await post(port, listTools, gatewayHeaders);
    expect(res.status).toBe(401);
    expect(await res.text()).toMatch(/X-Gateway-S2S/);
  });

  it('rejects /mcp without the Graph token header in gateway mode', async () => {
    const port = await listen();
    const res = await post(port, listTools, { 'x-gateway-s2s': mint(FAKE_S2S_SECRET) });
    expect(res.status).toBe(401);
    expect(await res.text()).toMatch(/X-M365-Lighthouse-Access-Token/);
  });

  it('lists tools and calls Graph with the request-scoped token', async () => {
    const upstream = stubGraphOnly();
    const port = await listen();
    const s2s = { 'x-gateway-s2s': mint(FAKE_S2S_SECRET) };

    const listed = await post(port, listTools, { ...s2s, ...gatewayHeaders });
    expect(listed.status).toBe(200);
    const listBody = (await listed.json()) as RpcResult;
    expect(listBody.result.tools).toHaveLength(TOOL_COUNT);

    const called = await post(port, callTenants, { ...s2s, ...gatewayHeaders });
    expect(called.status).toBe(200);
    const callBody = (await called.json()) as RpcResult;
    expect(callBody.result.isError).toBeFalsy();
    expect(upstream).toHaveLength(1);
    expect(upstream[0].authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(upstream[0].path).toContain('/managedTenants/tenants');
  });

  it('never falls back to env token in gateway mode', async () => {
    process.env.M365_LIGHTHOUSE_ACCESS_TOKEN = FAKE_ENV_TOKEN;
    const upstream = stubGraphOnly();
    const port = await listen();
    const res = await post(port, callTenants, {
      'x-gateway-s2s': mint(FAKE_S2S_SECRET),
      'x-m365-lighthouse-access-token': FAKE_TOKEN,
      'x-conduit-tool-tiers': 'read,admin',
    });
    expect(res.status).toBe(200);
    expect(upstream[0].authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(upstream[0].authorization).not.toContain(FAKE_ENV_TOKEN);
  });

  it('gateway rejects missing or unknown X-Conduit-Tool-Tiers', async () => {
    const port = await listen();
    const s2s = { 'x-gateway-s2s': mint(FAKE_S2S_SECRET) };
    const missing = await post(port, listTools, { ...s2s, 'x-m365-lighthouse-access-token': FAKE_TOKEN });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: 'Missing tool tiers' });

    const unknown = await post(port, listTools, {
      ...s2s,
      'x-m365-lighthouse-access-token': FAKE_TOKEN,
      'x-conduit-tool-tiers': 'not-a-tier',
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ error: 'Invalid tool tiers' });
  });

  it('X-Conduit-Tool-Tiers=read hides admin tools', async () => {
    const port = await listen();
    const listed = await post(port, listTools, {
      'x-gateway-s2s': mint(FAKE_S2S_SECRET),
      'x-m365-lighthouse-access-token': FAKE_TOKEN,
      'x-conduit-tool-tiers': 'read',
    });
    expect(listed.status).toBe(200);
    const listBody = (await listed.json()) as RpcResult;
    const names = (listBody.result.tools ?? []).map((t) => t.name);
    expect(names).toContain('lighthouse_list_tenant_groups');
    expect(names).toContain('lighthouse_list_management_templates');
    expect(names).toContain('lighthouse_list_cloud_pc_connections');
    expect(names).toContain('lighthouse_list_cloud_pcs_overview');
    expect(names).not.toContain('lighthouse_list_tenants');
    expect(names).not.toContain('lighthouse_get_tenant');
    expect(names).not.toContain('lighthouse_list_audit_events');
    expect(names).not.toContain('lighthouse_list_my_roles');
    expect(names).not.toContain('lighthouse_list_tenants_customized_information');
    expect(names).not.toContain('lighthouse_list_cloud_pc_devices');
    expect(names).not.toContain('lighthouse_list_management_action_deployment_statuses');
  });

  it('env mode missing or invalid X-Conduit-Tool-Tiers falls back to read only', async () => {
    process.env.M365_LIGHTHOUSE_ACCESS_TOKEN = FAKE_ENV_TOKEN;
    const port = await listen({ authMode: 'env' });
    const s2s = { 'x-gateway-s2s': mint(FAKE_S2S_SECRET) };

    for (const headers of [s2s, { ...s2s, 'x-conduit-tool-tiers': 'not-a-tier' }]) {
      const listed = await post(port, listTools, headers);
      expect(listed.status).toBe(200);
      const names = (((await listed.json()) as RpcResult).result.tools ?? []).map((t) => t.name);
      expect(names).toContain('lighthouse_list_tenant_groups');
      expect(names).toContain('lighthouse_list_tenants_detailed_information');
      expect(names).not.toContain('lighthouse_list_tenants');
      expect(names).not.toContain('lighthouse_get_tenant');
      expect(names).not.toContain('lighthouse_list_audit_events');
      expect(names.length).toBe(9);
    }

    const full = await post(port, listTools, { ...s2s, 'x-conduit-tool-tiers': 'read,admin' });
    expect(full.status).toBe(200);
    expect((((await full.json()) as RpcResult).result.tools ?? []).length).toBe(TOOL_COUNT);
  });
});
