import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { defaultDataDir } from '../server/config';
import { BackendClient } from './backend-client';
import { registerCodeMode } from './code-mode/register';
import { AdapterLimiter } from './rate-limit';

const envDataDir = process.env.CENTURION_DATA_DIR;
const dataDir = envDataDir && envDataDir.trim() !== '' ? envDataDir : defaultDataDir(process.env);

// Code Mode is the only mode: the host sees `search_api` and `execute`, and
// every operation is a `centurion.<operation>()` call inside the sandbox.
const mode = (process.env.CENTURION_MCP_MODE ?? 'code').trim() || 'code';
if (mode !== 'code') {
  process.stderr.write(
    `CENTURION_MCP_MODE=${JSON.stringify(mode.slice(0, 40))} is no longer supported: the MCP server always runs in Code Mode. Remove the variable.\n`,
  );
  process.exit(2);
}

const client = new BackendClient(dataDir);
const limiter = new AdapterLimiter();

serveStdio(() => {
  const server = new McpServer({ name: 'centurion', version: '1.2.0' });
  registerCodeMode(server, client, limiter, client.policy());
  return server;
});
