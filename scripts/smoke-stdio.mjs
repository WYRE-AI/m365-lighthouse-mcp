#!/usr/bin/env node
// Spawns the built stdio server and checks the tool surface plus missing-token
// handling. Makes no network call. Usage: npm run build && npm run smoke
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const EXPECTED = [
  'lighthouse_list_tenants',
  'lighthouse_get_tenant',
  'lighthouse_list_tenant_groups',
  'lighthouse_list_tenant_tags',
  'lighthouse_list_tenants_detailed_information',
  'lighthouse_list_tenants_customized_information',
  'lighthouse_list_my_roles',
  'lighthouse_list_tenant_usage',
  'lighthouse_list_aggregated_policy_compliances',
  'lighthouse_list_device_compliance_setting_summaries',
  'lighthouse_list_managed_device_compliances',
  'lighthouse_list_managed_device_compliance_trends',
  'lighthouse_list_cloud_pc_connections',
  'lighthouse_list_cloud_pc_devices',
  'lighthouse_list_cloud_pcs_overview',
  'lighthouse_list_management_templates',
  'lighthouse_list_management_intents',
  'lighthouse_list_management_actions',
  'lighthouse_list_management_action_deployment_statuses',
  'lighthouse_list_credential_user_registrations_summaries',
  'lighthouse_list_conditional_access_policy_coverages',
  'lighthouse_list_windows_device_malware_states',
  'lighthouse_list_windows_protection_states',
  'lighthouse_list_audit_events',
];

function fail(message) {
  console.error(`smoke-stdio: FAIL - ${message}`);
  process.exitCode = 1;
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/index.js'],
  env: { PATH: process.env.PATH ?? '', LOG_LEVEL: 'error' },
});
const client = new Client({ name: 'smoke', version: '0.0.0' });

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  const expectedSorted = [...EXPECTED].sort();
  if (tools.length !== EXPECTED.length) fail(`expected ${EXPECTED.length} tools, got ${tools.length}`);
  if (JSON.stringify(names) !== JSON.stringify(expectedSorted)) fail(`tool names differ: ${names.join(', ')}`);
  if (!tools.every((t) => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false)) {
    fail('a tool is not annotated read-only');
  }

  const noToken = await client.callTool({ name: 'lighthouse_list_tenants', arguments: {} });
  const text = noToken.content?.[0]?.text ?? '';
  if (!noToken.isError || !/M365_LIGHTHOUSE_ACCESS_TOKEN/.test(text)) {
    fail(`missing token was not refused: ${text.slice(0, 200)}`);
  }

  const unknown = await client.callTool({ name: 'lighthouse_apply_management_action', arguments: {} });
  if (!unknown.isError) fail('unknown write tool did not error');

  if (!process.exitCode) {
    console.log(`smoke-stdio: OK (${tools.length} read-only tools; missing token refused without a network call)`);
  }
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
} finally {
  await client.close().catch(() => {});
}
