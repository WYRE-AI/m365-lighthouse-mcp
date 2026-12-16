# Microsoft 365 Lighthouse MCP Server

Read-only MCP sidecar for [Microsoft 365 Lighthouse](https://lighthouse.microsoft.com) via Microsoft Graph **beta** `microsoft.graph.managedTenants` APIs.

Proposed Conduit catalog slug: **`m365-lighthouse`**. Delegated scope: **`ManagedTenants.Read.All`** (+ `openid` `profile` `offline_access`). Connect against the **MSP managing tenant**.

> **Graph beta caveat:** APIs under the `/beta` version in Microsoft Graph are subject to change. **Microsoft says use of these APIs in production applications is not supported.** See [managedTenant resource](https://learn.microsoft.com/en-us/graph/api/resources/managedtenants-managedtenant?view=graph-rest-beta).

## Scope (v1)

- **24 GET tools** under `lighthouse_*` mapping 1:1 to documented managedTenants relationships / list-get operations.
- **No write, update, or action tools** (no tag/group mutations, no management-action apply).
- Tool tier classification is recorded in [`m365-lighthouse-jev-tiers.json`](m365-lighthouse-jev-tiers.json). Until Jev (TypeSafe) classifies them, entries are `pending-jev` and are **not** defaulted to admin.

## Auth

| Mode | How credentials arrive |
| --- | --- |
| `AUTH_MODE=gateway` (container default) | Per-request `X-M365-Lighthouse-Access-Token` (raw Graph token, no `Bearer ` prefix) plus `X-Gateway-S2S` HMAC over `CONDUIT_S2S_SECRET` |
| `AUTH_MODE=env` / stdio | `M365_LIGHTHOUSE_ACCESS_TOKEN` |

HTTP startup **fails closed** when `CONDUIT_S2S_SECRET` is empty, a known placeholder (including values that look like `conduit-s2s-secret`), too short, or a repeated pattern. `MCP_ALLOW_INSECURE_DEV=1` allows empty secret for local loopback only; placeholders are still refused. The secret value is never logged — reference **`CONDUIT_S2S_SECRET`** by name only.

`GET /health` is unauthenticated liveness and reads no credentials. `POST /mcp` is the Streamable HTTP MCP endpoint.

## Tools

| Tool | Graph (beta) |
| --- | --- |
| `lighthouse_list_tenants` | `GET .../tenants` |
| `lighthouse_get_tenant` | `GET .../tenants/{tenantId}` |
| `lighthouse_list_tenant_groups` | `GET .../tenantGroups` |
| `lighthouse_list_tenant_tags` | `GET .../tenantTags` |
| `lighthouse_list_tenants_detailed_information` | `GET .../tenantsDetailedInformation` |
| `lighthouse_list_tenants_customized_information` | `GET .../tenantsCustomizedInformation` |
| `lighthouse_list_my_roles` | `GET .../myRoles` |
| `lighthouse_list_tenant_usage` | `GET .../tenantUsage` |
| `lighthouse_list_aggregated_policy_compliances` | `GET .../aggregatedPolicyCompliances` |
| `lighthouse_list_device_compliance_setting_summaries` | `GET .../deviceCompliancePolicySettingStateSummaries` |
| `lighthouse_list_managed_device_compliances` | `GET .../managedDeviceCompliances` |
| `lighthouse_list_managed_device_compliance_trends` | `GET .../managedDeviceComplianceTrends` |
| `lighthouse_list_cloud_pc_connections` | `GET .../cloudPcConnections` |
| `lighthouse_list_cloud_pc_devices` | `GET .../cloudPcDevices` |
| `lighthouse_list_cloud_pcs_overview` | `GET .../cloudPcsOverview` |
| `lighthouse_list_management_templates` | `GET .../managementTemplates` |
| `lighthouse_list_management_intents` | `GET .../managementIntents` |
| `lighthouse_list_management_actions` | `GET .../managementActions` |
| `lighthouse_list_management_action_deployment_statuses` | `GET .../managementActionTenantDeploymentStatuses` |
| `lighthouse_list_credential_user_registrations_summaries` | `GET .../credentialUserRegistrationsSummaries` |
| `lighthouse_list_conditional_access_policy_coverages` | `GET .../conditionalAccessPolicyCoverages` |
| `lighthouse_list_windows_device_malware_states` | `GET .../windowsDeviceMalwareStates` |
| `lighthouse_list_windows_protection_states` | `GET .../windowsProtectionStates` |
| `lighthouse_list_audit_events` | `GET .../auditEvents` |

List tools accept optional OData args: `top`, `skip`, `filter`, `select`, `orderby`, `count`, `skiptoken`.

## Local development

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run smoke
```

```bash
export CONDUIT_S2S_SECRET="$(openssl rand -hex 32)"
docker compose up --build
```

Unit tests mock Graph and need no network. Never put tokens, secrets, or customer data in the repo, PR, or logs.

## Design / catalog follow-up

Design: [WYRE-AI/conduit#2959](https://github.com/WYRE-AI/conduit/pull/2959) (`design-docs/m365-lighthouse-managed-tenants.md`). This repo does **not** publish images or create Conduit catalog/fleet/secrets rows.

## License

[Apache-2.0](LICENSE)
