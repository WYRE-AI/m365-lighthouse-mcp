// Never let a developer's real credentials or mode leak into the suite.
for (const key of [
  'M365_LIGHTHOUSE_ACCESS_TOKEN',
  'AUTH_MODE',
  'M365_LIGHTHOUSE_TOOL_TIERS',
  'CONDUIT_S2S_SECRET',
  'M365_LIGHTHOUSE_MAX_CONCURRENCY',
]) {
  delete process.env[key];
}
process.env.M365_LIGHTHOUSE_RETRY_BASE_MS = '1';
