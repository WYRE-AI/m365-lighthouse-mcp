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

function consumeJwtSegment(text: string, start: number): number {
  let i = start;
  while (i < text.length && isJwtChar(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Match `eyJ` + Base64url `.` Base64url `.` Base64url at `start`.
 * `-` stays valid inside segments. A failed attempt resumes at the end of the
 * characters it already scanned, so a long `eyJ-eyJ-…` probe is linear.
 * A JWT may start immediately after a letter, digit, `_`, or `-`.
 */
function scanJwtAt(text: string, start: number): { end: number; resume: number } {
  const seg1 = consumeJwtSegment(text, start + 3);
  if (seg1 === start + 3 || text.charCodeAt(seg1) !== 46) {
    return { end: -1, resume: Math.max(start + 3, seg1) };
  }
  const seg2Start = seg1 + 1;
  const seg2 = consumeJwtSegment(text, seg2Start);
  if (seg2 === seg2Start || text.charCodeAt(seg2) !== 46) {
    return { end: -1, resume: Math.max(start + 3, seg2) };
  }
  const seg3Start = seg2 + 1;
  const seg3 = consumeJwtSegment(text, seg3Start);
  if (seg3 === seg3Start) {
    return { end: -1, resume: Math.max(start + 3, seg3) };
  }
  return { end: seg3, resume: seg3 };
}

/**
 * Redact every JWT-shaped run. After a match, keep scanning from inside that
 * span so a real token that starts inside an earlier candidate is still found;
 * overlapping/adjacent ranges merge into one placeholder. Failed attempts
 * still resume at the end of the characters already scanned (linear on
 * `eyJ-` probes).
 */
function redactJwts(text: string): string {
  const ranges: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('eyJ', i);
    if (start === -1) break;
    const found = scanJwtAt(text, start);
    if (found.end === -1) {
      i = found.resume;
      continue;
    }
    ranges.push({ start, end: found.end });
    i = start + 3;
  }
  if (ranges.length === 0) return text;

  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }

  let out = '';
  let cursor = 0;
  for (const range of merged) {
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
