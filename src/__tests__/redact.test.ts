import { describe, expect, it } from 'vitest';
import { REDACTED, redactText, renderSafe } from '../redact.js';

describe('redactText JWT matching', () => {
  it('redacts a JWT that contains - in the header segment', () => {
    const token = 'eyJhbGciOi-JIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature';
    expect(redactText(`Authorization ${token}`)).toBe(`Authorization ${REDACTED}`);
  });

  it('stays linear on a long eyJ- probe instead of hanging', () => {
    const probe = `${'eyJ-'.repeat(20_000)}tail`;
    const started = Date.now();
    const out = redactText(probe);
    const elapsedMs = Date.now() - started;
    expect(out).toBe(probe);
    expect(elapsedMs).toBeLessThan(250);
  });

  it.each([
    ['letter', 'Bearer=x'],
    ['digit', 'id9'],
    ['underscore', 'tok_'],
  ])('redacts a JWT that follows a %s', (_kind, prefix) => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.sig';
    expect(redactText(`${prefix}${token}`)).toBe(`${prefix}${REDACTED}`);
  });

  it('redacts a JWT that starts inside an earlier candidate', () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.sig';
    const input = `xeyJjunk.foo.${token}`;
    const out = redactText(input);
    expect(out).toBe(`x${REDACTED}`);
    expect(out).not.toContain('eyJzdWIiOiJhIn0');
    expect(out).not.toContain('.sig');
    expect(out).not.toContain(token);
  });

  it('redacts JWTs embedded in rendered Graph payloads', () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.sig';
    const text = renderSafe({ note: `bearer ${token}` }, 10_000);
    expect(text).toContain(REDACTED);
    expect(text).not.toContain(token);
  });
});
