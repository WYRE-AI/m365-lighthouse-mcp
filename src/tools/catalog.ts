/**
 * v1 read-only Microsoft Graph beta managedTenants tools (24).
 * Upstream: https://graph.microsoft.com/beta/tenantRelationships/managedTenants/...
 * Scope: ManagedTenants.Read.All (delegated). No write/update/action tools.
 *
 * Runtime ToolDef.tier matches tiers/m365-lighthouse-tool-tiers.json
 * (hand-classified 2026-12-18; Clef unreachable). Tools remain Graph
 * GET-only; `admin` means sensitive read posture, not write access.
 */
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { ToolTier } from '../config.js';
import { graphGet, type QueryPairs } from '../client.js';
import { ArgumentError } from '../types.js';
import type { ToolArgs, ToolDef } from './types.js';

export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const BETA_CAVEAT =
  ' Uses Microsoft Graph beta; Microsoft says beta APIs are not supported for production use.';

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const MAX_STRING = 1000;
const MAX_TOP = 999;

type ODataArgs = {
  top?: number;
  skip?: number;
  filter?: string;
  select?: string;
  orderby?: string;
  count?: boolean;
  skiptoken?: string;
};

function checkString(value: unknown, key: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ArgumentError(`"${key}" must be a non-empty string.`);
  const s = value.trim();
  if (s.length > MAX_STRING) throw new ArgumentError(`"${key}" is too long (max ${MAX_STRING}).`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(s)) throw new ArgumentError(`"${key}" must not contain control characters.`);
  return s;
}

function checkGuid(value: unknown, key: string): string {
  const s = checkString(value, key);
  if (!GUID_RE.test(s)) throw new ArgumentError(`"${key}" must be a GUID.`);
  return s;
}

function checkTop(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const n = typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new ArgumentError('"top" must be an integer.');
  if (n < 1) throw new ArgumentError('"top" must be at least 1.');
  return Math.min(n, MAX_TOP);
}

function checkSkip(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const n = typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new ArgumentError('"skip" must be an integer.');
  if (n < 0) throw new ArgumentError('"skip" must be >= 0.');
  return n;
}

function odataQuery(args: ToolArgs): QueryPairs {
  const q: Array<[string, string]> = [];
  const top = checkTop(args.top);
  if (top !== undefined) q.push(['$top', String(top)]);
  const skip = checkSkip(args.skip);
  if (skip !== undefined) q.push(['$skip', String(skip)]);
  if (args.filter !== undefined) q.push(['$filter', checkString(args.filter, 'filter')]);
  if (args.select !== undefined) q.push(['$select', checkString(args.select, 'select')]);
  if (args.orderby !== undefined) q.push(['$orderby', checkString(args.orderby, 'orderby')]);
  if (args.count === true) q.push(['$count', 'true']);
  if (args.skiptoken !== undefined) q.push(['$skiptoken', checkString(args.skiptoken, 'skiptoken')]);
  return q;
}

const ODATA_PROPS: Record<string, object> = {
  top: {
    type: 'integer',
    minimum: 1,
    maximum: MAX_TOP,
    description: `OData $top (1-${MAX_TOP}). Larger values are capped.`,
  },
  skip: { type: 'integer', minimum: 0, description: 'OData $skip.' },
  filter: { type: 'string', maxLength: MAX_STRING, description: 'OData $filter expression.' },
  select: { type: 'string', maxLength: MAX_STRING, description: 'OData $select (comma-separated properties).' },
  orderby: { type: 'string', maxLength: MAX_STRING, description: 'OData $orderby.' },
  count: { type: 'boolean', description: 'When true, request OData $count=true.' },
  skiptoken: { type: 'string', maxLength: MAX_STRING, description: 'OData $skiptoken for the next page.' },
};

function listTool(
  name: string,
  relationship: string,
  description: string,
  path: string,
  tier: ToolTier = 'read',
): ToolDef {
  return {
    tier,
    tool: {
      name,
      description: `${description}${BETA_CAVEAT} Graph: GET .../managedTenants/${relationship}`,
      inputSchema: {
        type: 'object',
        properties: { ...ODATA_PROPS },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
    },
    handler: async (args, creds) => graphGet(creds, { path, query: odataQuery(args as ODataArgs) }),
  };
}

const getTenant: ToolDef = {
  tier: 'admin',
  tool: {
    name: 'lighthouse_get_tenant',
    description: `Get one managed tenant by id.${BETA_CAVEAT} Graph: GET .../managedTenants/tenants/{tenantId}`,
    inputSchema: {
      type: 'object',
      properties: {
        tenantId: {
          type: 'string',
          description: 'Managed tenant GUID (Azure AD tenant id).',
          pattern: GUID_RE.source,
        },
        select: ODATA_PROPS.select,
      },
      required: ['tenantId'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  handler: async (args, creds) => {
    const tenantId = checkGuid(args.tenantId, 'tenantId');
    const query: Array<[string, string]> = [];
    if (args.select !== undefined) query.push(['$select', checkString(args.select, 'select')]);
    return graphGet(creds, { path: `/tenants/${encodeURIComponent(tenantId)}`, query });
  },
};

/** Every tool this server knows, in tools/list order. */
export const CATALOG_TOOLS: readonly ToolDef[] = [
  listTool(
    'lighthouse_list_tenants',
    'tenants',
    'List tenants associated with the MSP managing entity in Microsoft 365 Lighthouse.',
    '/tenants',
    'admin',
  ),
  getTenant,
  listTool(
    'lighthouse_list_tenant_groups',
    'tenantGroups',
    'List logical groupings of managed tenants used by Lighthouse.',
    '/tenantGroups',
  ),
  listTool('lighthouse_list_tenant_tags', 'tenantTags', 'List tenant tags across managed tenants.', '/tenantTags'),
  listTool(
    'lighthouse_list_tenants_detailed_information',
    'tenantsDetailedInformation',
    'List detailed tenant-level information across managed tenants.',
    '/tenantsDetailedInformation',
  ),
  listTool(
    'lighthouse_list_tenants_customized_information',
    'tenantsCustomizedInformation',
    'List customized tenant-level information across managed tenants.',
    '/tenantsCustomizedInformation',
    'admin',
  ),
  listTool(
    'lighthouse_list_my_roles',
    'myRoles',
    'List role assignments for the signed-in user across managed tenants.',
    '/myRoles',
    'admin',
  ),
  listTool('lighthouse_list_tenant_usage', 'tenantUsage', 'List tenant usage across managed tenants.', '/tenantUsage'),
  listTool(
    'lighthouse_list_aggregated_policy_compliances',
    'aggregatedPolicyCompliances',
    'List aggregated device compliance policy views across managed tenants.',
    '/aggregatedPolicyCompliances',
    'admin',
  ),
  listTool(
    'lighthouse_list_device_compliance_setting_summaries',
    'deviceCompliancePolicySettingStateSummaries',
    'List device compliance policy setting state summaries across managed tenants.',
    '/deviceCompliancePolicySettingStateSummaries',
    'admin',
  ),
  listTool(
    'lighthouse_list_managed_device_compliances',
    'managedDeviceCompliances',
    'List managed device compliance across managed tenants.',
    '/managedDeviceCompliances',
    'admin',
  ),
  listTool(
    'lighthouse_list_managed_device_compliance_trends',
    'managedDeviceComplianceTrends',
    'List managed device compliance trends across managed tenants.',
    '/managedDeviceComplianceTrends',
    'admin',
  ),
  listTool(
    'lighthouse_list_cloud_pc_connections',
    'cloudPcConnections',
    'List Cloud PC connections across managed tenants.',
    '/cloudPcConnections',
  ),
  listTool(
    'lighthouse_list_cloud_pc_devices',
    'cloudPcDevices',
    'List Cloud PC devices across managed tenants.',
    '/cloudPcDevices',
    'admin',
  ),
  listTool(
    'lighthouse_list_cloud_pcs_overview',
    'cloudPcsOverview',
    'List Cloud PC overview information across managed tenants.',
    '/cloudPcsOverview',
  ),
  listTool(
    'lighthouse_list_management_templates',
    'managementTemplates',
    'List baseline management templates across managed tenants.',
    '/managementTemplates',
  ),
  listTool(
    'lighthouse_list_management_intents',
    'managementIntents',
    'List baseline management intents across managed tenants.',
    '/managementIntents',
  ),
  listTool(
    'lighthouse_list_management_actions',
    'managementActions',
    'List baseline management actions across managed tenants (read-only inventory; no apply).',
    '/managementActions',
  ),
  listTool(
    'lighthouse_list_management_action_deployment_statuses',
    'managementActionTenantDeploymentStatuses',
    'List tenant-level management action deployment statuses across managed tenants.',
    '/managementActionTenantDeploymentStatuses',
    'admin',
  ),
  listTool(
    'lighthouse_list_credential_user_registrations_summaries',
    'credentialUserRegistrationsSummaries',
    'List MFA/SSPR credential user registration summaries across managed tenants.',
    '/credentialUserRegistrationsSummaries',
    'admin',
  ),
  listTool(
    'lighthouse_list_conditional_access_policy_coverages',
    'conditionalAccessPolicyCoverages',
    'List conditional access policy coverage across managed tenants.',
    '/conditionalAccessPolicyCoverages',
    'admin',
  ),
  listTool(
    'lighthouse_list_windows_device_malware_states',
    'windowsDeviceMalwareStates',
    'List Windows device malware states across managed tenants.',
    '/windowsDeviceMalwareStates',
    'admin',
  ),
  listTool(
    'lighthouse_list_windows_protection_states',
    'windowsProtectionStates',
    'List Windows protection states across managed tenants.',
    '/windowsProtectionStates',
    'admin',
  ),
  listTool(
    'lighthouse_list_audit_events',
    'auditEvents',
    'List audit events across managed tenants.',
    '/auditEvents',
    'admin',
  ),
];

export const TOOL_COUNT = CATALOG_TOOLS.length;
