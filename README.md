# Microsoft 365 Lighthouse MCP Server

Read-only MCP sidecar for [Microsoft 365 Lighthouse](https://lighthouse.microsoft.com) via Microsoft Graph **beta** `microsoft.graph.managedTenants` APIs.

Proposed Conduit catalog slug: **`m365-lighthouse`**. Delegated scope: **`ManagedTenants.Read.All`** (+ `openid` `profile` `offline_access`). Connect against the **MSP managing tenant**.

> **Graph beta caveat:** APIs under the `/beta` version in Microsoft Graph are subject to change. **Microsoft says use of these APIs in production applications is not supported.** See [managedTenant resource](https://learn.microsoft.com/en-us/graph/api/resources/managedtenants-managedtenant?view=graph-rest-beta).

## Scope (v1)

- **24 GET tools** under `lighthouse_*` mapping 1:1 to documented managedTenants relationships / list-get operations.
- **No write, update, or action tools** (no tag/group mutations, no management-action apply).
- Tool tiers are recorded in [`tiers/m365-lighthouse-tool-tiers.json`](tiers/m365-lighthouse-tool-tiers.json) and in the table below. `admin` means sensitive GET posture only — still no write tools.
- Classification: **hand** (2026-12-18). Cloudflare Workers AI Clef (`@cf/cloudflare/clef`) was not reachable here (no Cloudflare account credentials). Rule used: **read** = non-sensitive reads; **admin** = writes, destructive ops, and reads returning sensitive data (tenant users, security/identity posture, credentials, PII, MSP private notes, device-to-user mapping, per-tenant baseline gaps, onboarding/offboarding account identifiers). Every tool has an explicit tier; nothing is left unclassified or defaulted to admin-only. Current map: **9 read**, **15 admin**.

## Auth

| Mode | How credentials arrive |
| --- | --- |
| `AUTH_MODE=gateway` (container default) | Per-request `X-M365-Lighthouse-Access-Token` (raw Graph token, no `Bearer ` prefix) plus `X-Gateway-S2S` HMAC over `CONDUIT_S2S_SECRET` |
| `AUTH_MODE=env` / stdio | `M365_LIGHTHOUSE_ACCESS_TOKEN` |

HTTP startup **fails closed** when `CONDUIT_S2S_SECRET` is empty, a known placeholder (including values that look like `conduit-s2s-secret`), too short, or a repeated pattern. `MCP_ALLOW_INSECURE_DEV=1` allows empty secret for local loopback only; placeholders are still refused. The secret value is never logged — reference **`CONDUIT_S2S_SECRET`** by name only.

In gateway mode, **`X-Conduit-Tool-Tiers` is required** on every `/mcp` request (missing or unknown tokens → **400**). An empty header means no tools (Conduit's "no access" signal). In HTTP `AUTH_MODE=env`, a missing or invalid tier header fails closed to **read-only** (never the full process tool set); a present blank header still means no tools. Stdio uses `M365_LIGHTHOUSE_TOOL_TIERS` without that header.

`GET /health` is unauthenticated liveness and reads no credentials. `POST /mcp` is the Streamable HTTP MCP endpoint.

## Tools

| Tool | Tier | Graph (beta) |
| --- | --- | --- |
| `lighthouse_list_tenants` | admin | `GET .../tenants` |
| `lighthouse_get_tenant` | admin | `GET .../tenants/{tenantId}` |
| `lighthouse_list_tenant_groups` | read | `GET .../tenantGroups` |
| `lighthouse_list_tenant_tags` | read | `GET .../tenantTags` |
| `lighthouse_list_tenants_detailed_information` | read | `GET .../tenantsDetailedInformation` |
| `lighthouse_list_tenants_customized_information` | admin | `GET .../tenantsCustomizedInformation` |
| `lighthouse_list_my_roles` | admin | `GET .../myRoles` |
| `lighthouse_list_tenant_usage` | read | `GET .../tenantUsage` |
| `lighthouse_list_aggregated_policy_compliances` | admin | `GET .../aggregatedPolicyCompliances` |
| `lighthouse_list_device_compliance_setting_summaries` | admin | `GET .../deviceCompliancePolicySettingStateSummaries` |
| `lighthouse_list_managed_device_compliances` | admin | `GET .../managedDeviceCompliances` |
| `lighthouse_list_managed_device_compliance_trends` | admin | `GET .../managedDeviceComplianceTrends` |
| `lighthouse_list_cloud_pc_connections` | read | `GET .../cloudPcConnections` |
| `lighthouse_list_cloud_pc_devices` | admin | `GET .../cloudPcDevices` |
| `lighthouse_list_cloud_pcs_overview` | read | `GET .../cloudPcsOverview` |
| `lighthouse_list_management_templates` | read | `GET .../managementTemplates` |
| `lighthouse_list_management_intents` | read | `GET .../managementIntents` |
| `lighthouse_list_management_actions` | read | `GET .../managementActions` |
| `lighthouse_list_management_action_deployment_statuses` | admin | `GET .../managementActionTenantDeploymentStatuses` |
| `lighthouse_list_credential_user_registrations_summaries` | admin | `GET .../credentialUserRegistrationsSummaries` |
| `lighthouse_list_conditional_access_policy_coverages` | admin | `GET .../conditionalAccessPolicyCoverages` |
| `lighthouse_list_windows_device_malware_states` | admin | `GET .../windowsDeviceMalwareStates` |
| `lighthouse_list_windows_protection_states` | admin | `GET .../windowsProtectionStates` |
| `lighthouse_list_audit_events` | admin | `GET .../auditEvents` |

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

Design: [WYRE-AI/conduit#2959](https://github.com/WYRE-AI/conduit/pull/2959) (`design-docs/m365-lighthouse-managed-tenants.md`). A push to `main` that cuts a release publishes an image to `ghcr.io/wyre-ai/m365-lighthouse-mcp`. This repo does not deploy and does not create Conduit catalog/fleet/secrets rows.

## License

Apache-2.0 — see [LICENSE](LICENSE).
