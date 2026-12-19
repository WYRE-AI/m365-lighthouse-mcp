/**
 * v1 exposes only Graph beta managedTenants GET tools. Every tool has an
 * explicit `read` | `admin` tier (hand-classified: Cloudflare Workers AI Clef
 * was not reachable in this environment). `admin` is sensitive-read posture
 * only — no write/update/action tools. See tiers/m365-lighthouse-tool-tiers.json
 * and the README tier table.
 */
export type ToolTier = 'read' | 'admin';

export const ALL_TIERS: readonly ToolTier[] = ['read', 'admin'];

/**
 * Fleet vocabulary Conduit may put in `X-Conduit-Tool-Tiers` (PermissionTier
 * excluding `none`). Tokens outside this set are rejected in gateway mode.
 * This sidecar only enables `read` | `admin` from that list (`write` is ignored).
 */
export const FLEET_TIER_TOKENS = ['read', 'write', 'admin'] as const;

/** Process default: every classified tier. Conduit may narrow per request. */
export const DEFAULT_TIERS: readonly ToolTier[] = ['read', 'admin'];

/** Env var holding the access token for stdio and AUTH_MODE=env. Never read in gateway mode. */
export const ACCESS_TOKEN_ENV = 'M365_LIGHTHOUSE_ACCESS_TOKEN';

/** Env var naming the enabled tool tiers. */
export const TOOL_TIERS_ENV = 'M365_LIGHTHOUSE_TOOL_TIERS';

/**
 * Parses M365_LIGHTHOUSE_TOOL_TIERS. Unset or blank means DEFAULT_TIERS.
 * An unknown value throws so a typo fails loudly at startup.
 */
export function parseToolTiers(raw: string | undefined): ReadonlySet<ToolTier> {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return new Set(DEFAULT_TIERS);
  const tiers = new Set<ToolTier>();
  for (const part of trimmed.split(',')) {
    const value = part.trim().toLowerCase();
    if (!value) continue;
    if (!(ALL_TIERS as readonly string[]).includes(value)) {
      throw new Error(`Invalid ${TOOL_TIERS_ENV} entry "${value}". Allowed: ${ALL_TIERS.join(', ')}.`);
    }
    tiers.add(value as ToolTier);
  }
  if (tiers.size === 0) return new Set(DEFAULT_TIERS);
  return tiers;
}

function positiveInt(raw: string | undefined, fallback: number, max: number, min = 1): number {
  const n = Number.parseInt((raw ?? '').trim(), 10);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.min(n, max);
}

export const MAX_BODY_BYTES = 1024 * 1024;

export function requestTimeoutMs(): number {
  return positiveInt(process.env.M365_LIGHTHOUSE_REQUEST_TIMEOUT_MS, 30_000, 120_000);
}

export function maxResponseChars(): number {
  return positiveInt(process.env.M365_LIGHTHOUSE_MAX_RESPONSE_CHARS, 60_000, 1_000_000);
}

export function maxUpstreamBytes(): number {
  return positiveInt(process.env.M365_LIGHTHOUSE_MAX_UPSTREAM_BYTES, 4 * 1024 * 1024, 128 * 1024 * 1024);
}

export function maxConcurrency(): number {
  return positiveInt(process.env.M365_LIGHTHOUSE_MAX_CONCURRENCY, 4, 32);
}

export function retryBaseMs(): number {
  return positiveInt(process.env.M365_LIGHTHOUSE_RETRY_BASE_MS, 500, 10_000, 0);
}

export const MAX_RETRIES = 2;
export const MAX_RETRY_DELAY_MS = 5_000;

export type AuthMode = 'gateway' | 'env';

export function parseAuthMode(raw: string | undefined): AuthMode {
  const value = (raw ?? '').trim().toLowerCase() || 'env';
  if (value !== 'gateway' && value !== 'env') {
    throw new Error(`AUTH_MODE must be "gateway" or "env" (got "${(raw ?? '').trim()}").`);
  }
  return value;
}

let gatewayLocked = false;

export function lockGatewayMode(): void {
  gatewayLocked = true;
}

/** Test-only. */
export function resetGatewayLock(): void {
  gatewayLocked = false;
}

/** Fails closed: an unparseable AUTH_MODE counts as gateway. */
export function isGatewayMode(): boolean {
  if (gatewayLocked) return true;
  try {
    return parseAuthMode(process.env.AUTH_MODE) === 'gateway';
  } catch {
    return true;
  }
}

/** Header Conduit may send to narrow (never widen) the enabled tiers for one request. */
export const TOOL_TIERS_HEADER = 'x-conduit-tool-tiers';

/**
 * Intersects the configured tiers with a per-request tier header. Unknown or
 * not-configured entries are dropped, so the header can only remove tiers.
 * A present header that names no configured tier (including an empty one)
 * yields an empty set (no tools), not the configured default.
 * Prefer {@link resolveGatewayToolTiers} in AUTH_MODE=gateway (fail-closed)
 * and {@link resolveEnvHttpToolTiers} for AUTH_MODE=env over HTTP.
 */
export function narrowTiers(configured: ReadonlySet<ToolTier>, header: string | undefined): ReadonlySet<ToolTier> {
  if (header === undefined) return configured;
  const requested = new Set(
    header
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean),
  );
  return new Set(ALL_TIERS.filter((t) => configured.has(t) && requested.has(t)));
}

function readOnlyTiers(configured: ReadonlySet<ToolTier>): ReadonlySet<ToolTier> {
  return new Set(ALL_TIERS.filter((t) => t === 'read' && configured.has(t)));
}

/**
 * HTTP AUTH_MODE=env tier resolution. Missing or invalid `X-Conduit-Tool-Tiers`
 * fails closed to the read tier only (never the full process tool set). A
 * present blank header still means zero tools. Valid fleet tokens intersect
 * with the configured ceiling the same way as {@link narrowTiers}.
 */
export function resolveEnvHttpToolTiers(
  configured: ReadonlySet<ToolTier>,
  header: string | undefined,
): ReadonlySet<ToolTier> {
  if (header === undefined) return readOnlyTiers(configured);
  const parts = header
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const unknown = parts.filter((p) => !(FLEET_TIER_TOKENS as readonly string[]).includes(p));
  if (unknown.length > 0) return readOnlyTiers(configured);
  return new Set(ALL_TIERS.filter((t) => configured.has(t) && parts.includes(t)));
}

/** Result of fail-closed gateway tier-header resolution. */
export type GatewayToolTiersResult =
  | { ok: true; tiers: ReadonlySet<ToolTier> }
  | { ok: false; status: number; body: Record<string, unknown> };

/**
 * Gateway-mode tier resolution. Conduit always sends `X-Conduit-Tool-Tiers`
 * for `forwardToolTiers` vendors (empty string = no access, never omitted).
 * Missing header → 400. Blank → empty set (zero tools). Tokens outside the
 * fleet vocabulary (`read`|`write`|`admin`) → 400. Known fleet tokens that
 * this sidecar does not implement (`write`) are ignored when intersecting.
 */
export function resolveGatewayToolTiers(
  configured: ReadonlySet<ToolTier>,
  header: string | undefined,
): GatewayToolTiersResult {
  if (header === undefined) {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'Missing tool tiers',
        message:
          'Gateway mode requires the X-Conduit-Tool-Tiers header on every request (Conduit always sends it; omit is not allowed).',
        required: ['X-Conduit-Tool-Tiers'],
      },
    };
  }
  const parts = header
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const unknown = parts.filter((p) => !(FLEET_TIER_TOKENS as readonly string[]).includes(p));
  if (unknown.length > 0) {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'Invalid tool tiers',
        message: `X-Conduit-Tool-Tiers contains unknown tier(s): ${unknown.join(', ')}. Allowed: ${FLEET_TIER_TOKENS.join(', ')}.`,
      },
    };
  }
  const tiers = new Set(ALL_TIERS.filter((t) => configured.has(t) && parts.includes(t)));
  return { ok: true, tiers };
}
