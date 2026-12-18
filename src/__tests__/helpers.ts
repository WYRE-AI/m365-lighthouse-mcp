import { vi } from 'vitest';
import type { CallToolResult } from '../tools/types.js';

/**
 * Fake credentials for the test suite. .gitleaks.toml allowlists these exact
 * strings. Never use real tokens here.
 */
export const FAKE_TOKEN = 'm365lh-test-access-token-not-real-1234567890';
export const FAKE_ENV_TOKEN = 'm365lh-env-token-must-not-be-used-0000';
export const FAKE_S2S_SECRET = 'test-s2s-7Hq2Lw9Zr4Kx8Mv3Nb6Pc1Td5Fg0Yj';

export const GRAPH_BASE = 'https://graph.microsoft.com';
export const MANAGED_TENANTS_ROOT = '/beta/tenantRelationships/managedTenants';

export const TOOL_COUNT = 24;

/** Explicit hand-classified map (must match catalog + tiers JSON + README). */
export const READ_TOOLS = [
  'lighthouse_list_tenants',
  'lighthouse_get_tenant',
  'lighthouse_list_tenant_groups',
  'lighthouse_list_tenant_tags',
  'lighthouse_list_tenants_detailed_information',
  'lighthouse_list_tenant_usage',
  'lighthouse_list_cloud_pc_connections',
  'lighthouse_list_cloud_pcs_overview',
  'lighthouse_list_management_templates',
  'lighthouse_list_management_intents',
  'lighthouse_list_management_actions',
] as const;

export const ADMIN_TOOLS = [
  'lighthouse_list_tenants_customized_information',
  'lighthouse_list_my_roles',
  'lighthouse_list_aggregated_policy_compliances',
  'lighthouse_list_device_compliance_setting_summaries',
  'lighthouse_list_managed_device_compliances',
  'lighthouse_list_managed_device_compliance_trends',
  'lighthouse_list_cloud_pc_devices',
  'lighthouse_list_management_action_deployment_statuses',
  'lighthouse_list_credential_user_registrations_summaries',
  'lighthouse_list_conditional_access_policy_coverages',
  'lighthouse_list_windows_device_malware_states',
  'lighthouse_list_windows_protection_states',
  'lighthouse_list_audit_events',
] as const;

export function textOf(result: CallToolResult): string {
  const block = result.content?.[0];
  if (!block || block.type !== 'text') throw new Error(`Expected text content, got ${JSON.stringify(block)}`);
  return block.text;
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

export interface RecordedCall {
  method: string;
  url: URL;
  headers: Record<string, string>;
  redirect: RequestRedirect | undefined;
}

export type Route = (call: RecordedCall) => Response | undefined | Promise<Response | undefined>;

export function mockGraph(routes: Route[] = []) {
  const calls: RecordedCall[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: RecordedCall = { method: init?.method ?? 'GET', url, headers, redirect: init?.redirect };
    calls.push(call);
    for (const route of routes) {
      const response = await route(call);
      if (response) return response;
    }
    return new Response(`unmatched ${call.method} ${url.pathname}`, { status: 599 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

export function always(respond: (call: RecordedCall) => Response): Route {
  return (call) => respond(call);
}
