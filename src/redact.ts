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

function looksLikeJwt(value: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

function isJwtChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 45 ||
    code === 95
  );
}

/**
 * Exclusive end of the Base64url run that starts at each index. Built once so
 * every JWT candidate check is O(1) and the whole scan stays O(n).
 */
function base64urlRunEnds(text: string): Int32Array {
  const n = text.length;
  const runEnd = new Int32Array(n + 1);
  for (let i = n - 1; i >= 0; i--) {
    runEnd[i] = isJwtChar(text.charCodeAt(i))
      ? i + 1 < n && isJwtChar(text.charCodeAt(i + 1))
        ? runEnd[i + 1]
        : i + 1
      : i;
  }
  return runEnd;
}

/** O(1) match of `eyJ` + Base64url `.` Base64url `.` Base64url at `start`. */
function jwtEndAt(text: string, start: number, runEnd: Int32Array): number {
  const n = text.length;
  if (start + 3 >= n) return -1;
  const seg1 = runEnd[start + 3];
  if (seg1 === start + 3 || seg1 >= n || text.charCodeAt(seg1) !== 46) return -1;
  const seg2Start = seg1 + 1;
  if (seg2Start >= n) return -1;
  const seg2 = runEnd[seg2Start];
  if (seg2 === seg2Start || seg2 >= n || text.charCodeAt(seg2) !== 46) return -1;
  const seg3Start = seg2 + 1;
  if (seg3Start >= n) return -1;
  const seg3 = runEnd[seg3Start];
  if (seg3 === seg3Start) return -1;
  return seg3;
}

/**
 * Redact every JWT-shaped run in one left-to-right O(n) pass. Precomputed
 * Base64url-run ends make each candidate check O(1). Overlapping and adjacent
 * matches merge into one placeholder so a JWT that starts inside an earlier
 * candidate is still fully redacted. A JWT may start immediately after a
 * letter, digit, `_`, or `-`.
 */
function redactJwts(text: string): string {
  const n = text.length;
  if (n < 5) return text;
  const runEnd = base64urlRunEnds(text);
  const ranges: Array<{ start: number; end: number }> = [];

  for (let i = 0; i + 2 < n; i++) {
    if (text.charCodeAt(i) !== 101 || text.charCodeAt(i + 1) !== 121 || text.charCodeAt(i + 2) !== 74) {
      continue;
    }
    const end = jwtEndAt(text, i, runEnd);
    if (end === -1) continue;
    const last = ranges[ranges.length - 1];
    if (last && i <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start: i, end });
    }
  }
  if (ranges.length === 0) return text;

  let out = '';
  let cursor = 0;
  for (const range of ranges) {
    out += text.slice(cursor, range.start) + REDACTED;
    cursor = range.end;
  }
  out += text.slice(cursor);
  return out;
}

function redactString(value: string, literals: ReadonlyArray<string | undefined>): string {
  let out = value;
  for (const lit of literals) {
    if (!lit || lit.length < 8) continue;
    if (out.includes(lit)) out = out.split(lit).join(REDACTED);
  }
  out = out.replace(/Bearer\s+[^\s,;]+/gi, `Bearer ${REDACTED}`);
  out = redactJwts(out);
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
