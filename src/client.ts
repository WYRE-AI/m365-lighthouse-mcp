/**
 * The only path to Microsoft Graph beta managedTenants. Host and API version
 * are fixed: GET only, redirect: "manual", bounded response bodies, per-token
 * concurrency, and retries on 429/503. This server never refreshes tokens.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { validateAccessToken } from './auth.js';
import {
  ACCESS_TOKEN_ENV,
  isGatewayMode,
  MAX_RETRIES,
  MAX_RETRY_DELAY_MS,
  maxConcurrency,
  maxUpstreamBytes,
  requestTimeoutMs,
  retryBaseMs,
} from './config.js';
import { AccessTokenError, ArgumentError, GraphApiError, type GraphCredentials } from './types.js';
import { VERSION } from './version.js';

export const GRAPH_BASE = 'https://graph.microsoft.com';
export const MANAGED_TENANTS_ROOT = '/beta/tenantRelationships/managedTenants';

const credentialStore = new AsyncLocalStorage<GraphCredentials>();
const callerSignal = new AsyncLocalStorage<AbortSignal>();

export function runWithCredentials<T>(creds: GraphCredentials, fn: () => T): T {
  return credentialStore.run(creds, fn);
}

export function scopedAccessToken(): string | undefined {
  return credentialStore.getStore()?.accessToken.trim() || undefined;
}

export function resolveCredentials(): GraphCredentials {
  const scoped = credentialStore.getStore();
  if (scoped) return scoped;
  if (isGatewayMode()) {
    throw new AccessTokenError(
      'No Microsoft Graph access token on this request. Gateway mode requires the X-M365-Lighthouse-Access-Token header.',
    );
  }
  const accessToken = process.env[ACCESS_TOKEN_ENV]?.trim();
  if (!accessToken) {
    throw new AccessTokenError(`No Microsoft Graph access token configured. Set ${ACCESS_TOKEN_ENV}.`);
  }
  return { accessToken };
}

export function runWithAbortSignal<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return signal ? callerSignal.run(signal, fn) : fn();
}

function requestSignal(): AbortSignal {
  const timeout = AbortSignal.timeout(requestTimeoutMs());
  const caller = callerSignal.getStore();
  return caller ? AbortSignal.any([timeout, caller]) : timeout;
}

export type QueryPairs = ReadonlyArray<readonly [string, string]>;

export interface GraphRequest {
  /** Path under MANAGED_TENANTS_ROOT, e.g. `/tenants` or `/tenants/{id}` already encoded. */
  path: string;
  query?: QueryPairs;
}

export function buildUrl(path: string, query: QueryPairs = []): URL {
  if (!path.startsWith('/') || path.includes('://') || path.includes('\\') || path.includes('..')) {
    throw new ArgumentError('Refusing to call a path outside the managedTenants API.');
  }
  const params = new URLSearchParams();
  for (const [key, value] of query) params.append(key, value);
  const qs = params.toString();
  const url = new URL(`${MANAGED_TENANTS_ROOT}${path}${qs ? `?${qs}` : ''}`, GRAPH_BASE);
  if (url.origin !== GRAPH_BASE || !url.pathname.startsWith(MANAGED_TENANTS_ROOT)) {
    throw new ArgumentError('Refusing to call a path outside the managedTenants API.');
  }
  return url;
}

const cancelled = () => new GraphApiError('The Microsoft Graph request timed out or was cancelled.');

interface Lane {
  active: number;
  waiting: Array<() => void>;
}
const lanes = new Map<string, Lane>();

function acquire(key: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(cancelled());
  let lane = lanes.get(key);
  if (!lane) lanes.set(key, (lane = { active: 0, waiting: [] }));
  if (lane.active < maxConcurrency()) {
    lane.active++;
    return Promise.resolve();
  }
  const queue = lane.waiting;
  return new Promise<void>((resolve, reject) => {
    const grant = () => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => {
      const i = queue.indexOf(grant);
      if (i >= 0) queue.splice(i, 1);
      reject(cancelled());
    };
    queue.push(grant);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function release(key: string): void {
  const lane = lanes.get(key);
  if (!lane) return;
  const next = lane.waiting.shift();
  if (next) return next();
  if (--lane.active === 0) lanes.delete(key);
}

async function withPermit<T>(key: string, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  await acquire(key, signal);
  try {
    return await fn();
  } finally {
    release(key);
  }
}

function retryDelayMs(res: Response, attempt: number): number | undefined {
  const retryAfter = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
  if (Number.isFinite(retryAfter) && retryAfter >= 0) {
    const ms = retryAfter * 1000;
    return ms <= MAX_RETRY_DELAY_MS ? ms : undefined;
  }
  return Math.min(retryBaseMs() * 2 ** attempt, MAX_RETRY_DELAY_MS);
}

export async function graphGet(creds: GraphCredentials, req: GraphRequest): Promise<unknown> {
  const token = validateAccessToken(creds.accessToken);
  const url = buildUrl(req.path, req.query);
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    accept: 'application/json',
    'user-agent': `m365-lighthouse-mcp/${VERSION}`,
  };

  const signal = requestSignal();
  for (let attempt = 0; ; attempt++) {
    const outcome = await withPermit(token, signal, async (): Promise<{ value: unknown } | { retryInMs: number }> => {
      const res = await send(url, headers, signal);
      const retryInMs =
        (res.status === 429 || res.status === 503) && attempt < MAX_RETRIES ? retryDelayMs(res, attempt) : undefined;
      if (retryInMs === undefined) return { value: await readResult(res, req.path) };
      await res.body?.cancel().catch(() => undefined);
      return { retryInMs };
    });
    if ('value' in outcome) return outcome.value;
    await sleep(outcome.retryInMs, undefined, { signal }).catch(() => {
      throw cancelled();
    });
  }
}

async function send(url: URL, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { method: 'GET', headers, redirect: 'manual', signal });
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    if (aborted) throw cancelled();
    const code = (err as { cause?: { code?: unknown } }).cause?.code;
    throw new GraphApiError(
      `Could not reach Microsoft Graph (network error${typeof code === 'string' ? `: ${code}` : ''}).`,
    );
  }
}

async function readResult(res: Response, path: string): Promise<unknown> {
  if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
    await res.body?.cancel().catch(() => undefined);
    throw new GraphApiError(
      `Microsoft Graph answered GET ${path} with a redirect (HTTP ${res.status}); refusing to follow it.`,
      res.status,
    );
  }
  if (!res.ok) throw await vendorError(res);

  const text = await readBoundedText(res, maxUpstreamBytes());
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GraphApiError(`Microsoft Graph returned a non-JSON body for GET ${path}.`, res.status);
  }
}

const REQUEST_ID_HEADERS = ['request-id', 'x-ms-ags-diagnostic', 'client-request-id'];

/**
 * Build a client-facing Graph error without forwarding the vendor message
 * body (it can name tenants or other customer data). Keep status, Graph
 * error code, request-id, and a generic hint only.
 */
async function vendorError(res: Response): Promise<GraphApiError> {
  const body = await readBoundedText(res, 64 * 1024).catch(() => '');
  let code: string | undefined;
  let requestId: string | undefined;
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown; innerError?: { 'request-id'?: unknown } } };
    if (typeof parsed.error?.code === 'string') code = parsed.error.code;
    const innerId = parsed.error?.innerError?.['request-id'];
    if (typeof innerId === 'string') requestId = innerId;
  } catch {
    // Ignore non-JSON vendor bodies; never echo them into the client error.
  }
  for (const header of REQUEST_ID_HEADERS) requestId ??= res.headers.get(header) ?? undefined;

  const status = res.status;
  const hint =
    status === 401
      ? ': the access token is invalid, expired, or revoked (reconnect Microsoft 365 Lighthouse if this persists)'
      : status === 403
        ? ': the token lacks ManagedTenants.Read.All or the signed-in user cannot see this Lighthouse surface (GDAP/DAP may apply)'
        : status === 404
          ? ': resource not found'
          : status === 429
            ? ': rate limited'
            : '';
  const retryAfter = status === 429 || status === 503 ? Number.parseInt(res.headers.get('retry-after') ?? '', 10) : Number.NaN;
  const parts = [
    `Microsoft Graph error (HTTP ${status}${code ? ` ${code}` : ''})${hint}.`,
    Number.isFinite(retryAfter) ? `Retry after ${retryAfter}s.` : undefined,
    requestId ? `(request-id: ${requestId})` : undefined,
  ];
  return new GraphApiError(parts.filter(Boolean).join(' '), status, requestId);
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const tooLarge = () =>
    new GraphApiError(`Microsoft Graph response exceeded ${maxBytes} bytes; narrow the query with $top or $filter.`);
  const declared = Number.parseInt(res.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (err) {
      const aborted = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw aborted ? cancelled() : new GraphApiError('The Microsoft Graph connection failed while reading the response.', res.status);
    }
    const { done, value } = chunk;
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
