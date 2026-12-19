/**
 * A short-lived Microsoft Graph delegated access token for the MSP managing
 * tenant. This server never refreshes tokens: Conduit owns the OAuth
 * lifecycle and sends a fresh token per request in gateway mode.
 */
export interface GraphCredentials {
  accessToken: string;
}

/** Caller-supplied arguments failed validation. Never reaches Graph. */
export class ArgumentError extends Error {}

/** The access token is missing or malformed. Messages never contain the token. */
export class AccessTokenError extends Error {}

/** Any non-2xx, redirect, oversized, malformed, or unreachable upstream response. */
export class GraphApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly requestId?: string,
  ) {
    super(message);
  }
}
