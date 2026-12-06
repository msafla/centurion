import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { defaultDataDir } from '../server/config';
import { BackendClient } from './backend-client';
import { registerCodeMode } from './code-mode/register';
import { AdapterLimiter } from './rate-limit';
import { registerTools } from './tools';

const envDataDir = process.env.CENTURION_DATA_DIR;
const dataDir = envDataDir && envDataDir.trim() !== '' ? envDataDir : defaultDataDir(process.env);

// `tools` (default): one MCP tool per operation. `code`: Code Mode, search_api + execute.
const mode = (process.env.CENTURION_MCP_MODE ?? 'tools').trim() || 'tools';
if (mode !== 'tools' && mode !== 'code') {
  process.stderr.write(`CENTURION_MCP_MODE must be "tools" or "code", got "${mode}"\n`);
  process.exit(2);
}

const client = new BackendClient(dataDir);
const limiter = new AdapterLimiter();

serveStdio(() => {
  const server = new McpServer({ name: 'centurion', version: '0.1.0' });
  if (mode === 'code') {
    registerCodeMode(server, client, limiter, client.policy());
  } else {
    registerTools(server, client, limiter, client.policy());
  }
  return server;
});
