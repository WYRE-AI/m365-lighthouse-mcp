/**
 * Output hygiene for anything returned to the model or written to logs.
 * Redact first, then truncate, so a secret straddling the truncation boundary
 * cannot survive as a partial prefix. Never log tokens or customer secrets.
 */

export const REDACTED = '[REDACTED]';

const CREDENTIAL_KEYS = new Set([
  'authorization',
  'accesstoken',
  'refreshtoken',
  'clientsecret',
  'password',
  'secret',
  'apikey',
  'authtoken',
  'token',
  'idtoken',
  'xm365lighthouseaccesstoken',
  'bearer',
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_\-\s]/g, '');
}

/**
 * JWT-shaped runs. Keep `-` in the Base64url class (headers can contain it).
 * Require a non-token boundary before `eyJ` so a long `eyJ-eyJ-…` probe cannot
 * start a new match at every hyphen (quadratic rescans). Trade-off: a JWT
 * that begins immediately after `-` is not redacted by this pattern.
 */
const JWT_IN_TEXT =
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

function looksLikeJwt(value: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

function redactString(value: string, literals: ReadonlyArray<string | undefined>): string {
  let out = value;
  for (const lit of literals) {
    if (!lit || lit.length < 8) continue;
    if (out.includes(lit)) out = out.split(lit).join(REDACTED);
  }
  out = out.replace(/Bearer\s+[^\s,;]+/gi, `Bearer ${REDACTED}`);
  out = out.replace(JWT_IN_TEXT, REDACTED);
  return out;
}

export function redactUnknown(value: unknown, literals: ReadonlyArray<string | undefined> = [], depth = 0): unknown {
  if (depth > 12) return REDACTED;
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (looksLikeJwt(value)) return REDACTED;
    return redactString(value, literals);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((v) => redactUnknown(v, literals, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key.length > 128 || CREDENTIAL_KEYS.has(normalizeKey(key))) {
        out[key] = REDACTED;
        continue;
      }
      out[key] = redactUnknown(child, literals, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function redactText(text: string, literals: ReadonlyArray<string | undefined> = []): string {
  return redactString(text, literals);
}

export function renderSafe(
  value: unknown,
  maxChars: number,
  literals: ReadonlyArray<string | undefined> = [],
): string {
  const redacted = redactUnknown(value, literals);
  let text: string;
  try {
    text = typeof redacted === 'string' ? redacted : JSON.stringify(redacted, null, 2);
  } catch {
    text = String(redacted);
  }
  text = redactText(text, literals);
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n…[truncated]`;
}
