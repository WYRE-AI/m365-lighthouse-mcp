import { AccessTokenError } from './types.js';

/** Generous upper bound for a Graph access token; anything longer is not a token. */
export const MAX_ACCESS_TOKEN_LENGTH = 8192;

/**
 * Accepts a raw Graph OAuth2 access token. Restricted to visible ASCII so it
 * can never inject header lines, and must not carry its own "Bearer " prefix
 * (the client adds it). No error message here ever includes the token.
 */
export function validateAccessToken(raw: string): string {
  const token = raw.trim();
  if (!token) throw new AccessTokenError('No Microsoft Graph access token was provided.');
  if (/^bearer\s/i.test(token)) {
    throw new AccessTokenError('Send the raw Graph access token without the "Bearer " prefix.');
  }
  if (token.length > MAX_ACCESS_TOKEN_LENGTH) {
    throw new AccessTokenError('The Microsoft Graph access token is too long.');
  }
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new AccessTokenError('The Microsoft Graph access token contains invalid characters.');
  }
  return token;
}
