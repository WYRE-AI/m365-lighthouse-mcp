import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_TOOL_DEFS, buildToolset, pickDeclaredArgs } from '../tools/index.js';
import { TOOL_COUNT } from '../tools/catalog.js';
import { always, FAKE_TOKEN, jsonResponse, mockGraph, textOf, TOOL_COUNT as EXPECTED } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const ADMIN_TOOLS = new Set([
  'lighthouse_list_my_roles',
  'lighthouse_list_aggregated_policy_compliances',
  'lighthouse_list_device_compliance_setting_summaries',
  'lighthouse_list_managed_device_compliances',
  'lighthouse_list_managed_device_compliance_trends',
  'lighthouse_list_credential_user_registrations_summaries',
  'lighthouse_list_conditional_access_policy_coverages',
  'lighthouse_list_windows_device_malware_states',
  'lighthouse_list_windows_protection_states',
  'lighthouse_list_audit_events',
]);

describe('catalog', () => {
  it(`exposes exactly ${EXPECTED} tools with Jev tiers and read-only annotations`, () => {
    expect(TOOL_COUNT).toBe(EXPECTED);
    expect(ALL_TOOL_DEFS).toHaveLength(EXPECTED);
    for (const d of ALL_TOOL_DEFS) {
      const expectedTier = ADMIN_TOOLS.has(d.tool.name) ? 'admin' : 'read';
      expect(d.tier, d.tool.name).toBe(expectedTier);
      expect(d.tool.annotations, d.tool.name).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      });
      expect(d.tool.inputSchema.additionalProperties, d.tool.name).toBe(false);
      expect(d.tool.name).toMatch(/^lighthouse_/);
    }
    expect(ADMIN_TOOLS.size).toBe(10);
  });

  it('names are unique and include no write verbs', () => {
    const names = ALL_TOOL_DEFS.map((d) => d.tool.name);
    expect(new Set(names).size).toBe(names.length);
    const text = JSON.stringify(ALL_TOOL_DEFS.map((d) => d.tool));
    expect(text).not.toMatch(/create_|update_|delete_|apply_|write_/i);
  });
});

describe('tool dispatch', () => {
  it('lists tenants via mocked Graph', async () => {
    process.env.M365_LIGHTHOUSE_ACCESS_TOKEN = FAKE_TOKEN;
    mockGraph([
      always((call) => {
        expect(call.url.pathname.endsWith('/tenants')).toBe(true);
        expect(call.url.searchParams.get('$top')).toBe('5');
        return jsonResponse({ value: [{ id: '11111111-1111-1111-1111-111111111111', displayName: 'Acme' }] });
      }),
    ]);
    const toolset = buildToolset(new Set(['read']));
    const res = await toolset.dispatch('lighthouse_list_tenants', { top: 5 }, undefined);
    expect(res.isError).toBeFalsy();
    expect(textOf(res)).toContain('Acme');
    expect(textOf(res)).not.toContain(FAKE_TOKEN);
  });

  it('gets a tenant by GUID', async () => {
    const id = '22222222-2222-2222-2222-222222222222';
    mockGraph([
      always((call) => {
        expect(call.url.pathname.endsWith(`/tenants/${id}`)).toBe(true);
        return jsonResponse({ id, displayName: 'Contoso' });
      }),
    ]);
    process.env.M365_LIGHTHOUSE_ACCESS_TOKEN = FAKE_TOKEN;
    const toolset = buildToolset(new Set(['read']));
    const res = await toolset.dispatch('lighthouse_get_tenant', { tenantId: id });
    expect(res.isError).toBeFalsy();
    expect(textOf(res)).toContain('Contoso');
  });

  it('rejects a bad tenant id before Graph', async () => {
    const { fetchMock } = mockGraph();
    process.env.M365_LIGHTHOUSE_ACCESS_TOKEN = FAKE_TOKEN;
    const toolset = buildToolset(new Set(['read']));
    const res = await toolset.dispatch('lighthouse_get_tenant', { tenantId: 'not-a-guid' });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/GUID/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drops undeclared arguments', () => {
    const tool = ALL_TOOL_DEFS.find((d) => d.tool.name === 'lighthouse_list_tenants')!.tool;
    expect(pickDeclaredArgs(tool, { top: 3, evil: 'https://evil.example', Authorization: 'nope' })).toEqual({ top: 3 });
  });
});
