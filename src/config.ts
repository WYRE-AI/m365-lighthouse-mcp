/**
 * v1 exposes only Graph beta managedTenants GET tools. ToolDef.tier values
 * match TypeSafe jev-latest ratings in m365-lighthouse-jev-tiers.json.
 * `admin` is sensitive read posture only — no write/update/action tools.
 */
export type ToolTier = 'read' | 'admin';

export const ALL_TIERS: readonly ToolTier[] = ['read', 'admin'];

/** Process default after Jev classification: both declared tiers. */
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
