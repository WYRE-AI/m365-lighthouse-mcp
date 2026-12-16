import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ToolTier } from '../config.js';
import type { GraphCredentials } from '../types.js';

export type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export type ToolArgs = Record<string, unknown>;

export interface ToolDef {
  tier: ToolTier;
  tool: Tool;
  /** Receives only the arguments declared in `tool.inputSchema.properties`. */
  handler: (args: ToolArgs, creds: GraphCredentials) => Promise<unknown>;
}
