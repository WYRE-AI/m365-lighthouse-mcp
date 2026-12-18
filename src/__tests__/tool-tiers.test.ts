import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALL_TIERS,
  DEFAULT_TIERS,
  narrowTiers,
  parseToolTiers,
  resolveGatewayToolTiers,
} from '../config.js';
import { ALL_TOOL_DEFS } from '../tools/index.js';
import { ADMIN_TOOLS, READ_TOOLS } from './helpers.js';

const TIERS_JSON = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../tiers/m365-lighthouse-tool-tiers.json'), 'utf8'),
) as { tools: Array<{ name: string; declared_tier: string }> };

describe('hand-classified runtime tiers', () => {
  it('assigns every tool an explicit tier and never leaves one unclassified', () => {
    expect(READ_TOOLS).toHaveLength(10);
    expect(ADMIN_TOOLS).toHaveLength(14);
    expect(ALL_TOOL_DEFS).toHaveLength(READ_TOOLS.length + ADMIN_TOOLS.length);
    const byName = new Map(ALL_TOOL_DEFS.map((d) => [d.tool.name, d.tier]));
    for (const name of READ_TOOLS) expect(byName.get(name), name).toBe('read');
    for (const name of ADMIN_TOOLS) expect(byName.get(name), name).toBe('admin');
    for (const d of ALL_TOOL_DEFS) {
      expect(['read', 'admin'], d.tool.name).toContain(d.tier);
    }
    const declared = new Map(TIERS_JSON.tools.map((t) => [t.name, t.declared_tier]));
    expect(declared.size).toBe(ALL_TOOL_DEFS.length);
    for (const d of ALL_TOOL_DEFS) expect(declared.get(d.tool.name), d.tool.name).toBe(d.tier);
  });

  it('keeps security/identity/credential/audit tools off the read tier', () => {
    for (const name of ADMIN_TOOLS) {
      const def = ALL_TOOL_DEFS.find((d) => d.tool.name === name);
      expect(def?.tier, name).toBe('admin');
      expect(def?.tier, name).not.toBe('read');
    }
  });

  it('parses M365_LIGHTHOUSE_TOOL_TIERS and narrows with the Conduit header', () => {
    expect([...parseToolTiers(undefined)].sort()).toEqual([...DEFAULT_TIERS].sort());
    expect([...parseToolTiers('read')]).toEqual(['read']);
    expect(() => parseToolTiers('write')).toThrow(/Invalid M365_LIGHTHOUSE_TOOL_TIERS/);
    const configured = parseToolTiers('read,admin');
    expect([...narrowTiers(configured, undefined)].sort()).toEqual([...ALL_TIERS].sort());
    expect([...narrowTiers(configured, 'read')]).toEqual(['read']);
    expect([...narrowTiers(configured, '')]).toEqual([]);
    expect([...narrowTiers(configured, 'write,admin')]).toEqual(['admin']);
  });

  it('gateway tier resolution fails closed for missing/unknown; blank is zero tools', () => {
    const configured = parseToolTiers('read,admin');
    expect(resolveGatewayToolTiers(configured, undefined)).toMatchObject({
      ok: false,
      status: 400,
      body: { error: 'Missing tool tiers' },
    });
    expect(resolveGatewayToolTiers(configured, '')).toEqual({ ok: true, tiers: new Set() });
    expect(resolveGatewayToolTiers(configured, '   ')).toEqual({ ok: true, tiers: new Set() });
    expect(resolveGatewayToolTiers(configured, 'superuser')).toMatchObject({
      ok: false,
      status: 400,
      body: { error: 'Invalid tool tiers' },
    });
    const adminForward = resolveGatewayToolTiers(configured, 'read,write,admin');
    expect(adminForward.ok).toBe(true);
    if (adminForward.ok) expect([...adminForward.tiers].sort()).toEqual(['admin', 'read']);
    const readOnly = resolveGatewayToolTiers(configured, 'read');
    expect(readOnly.ok).toBe(true);
    if (readOnly.ok) expect([...readOnly.tiers]).toEqual(['read']);
  });
});
