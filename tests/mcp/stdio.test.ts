import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app';
import { fixedClock } from '../../src/server/clock';
import { loadConfig } from '../../src/server/config';
import { openDatabase } from '../../src/server/db/database';
import { READ_TOOLS, WRITE_TOOLS } from '../../src/server/mcp/policy';
import { getMcpPolicy } from '../../src/server/mcp/policy-store';
import { Runtime } from '../../src/server/runtime';
import { OperationGate } from '../../src/server/storage/operation-gate';
import { canonicalDataDir, ensurePrivateDir } from '../../src/server/storage/paths';
import { writeBackendInfo, writeRuntimeFiles } from '../../src/server/storage/runtime-files';

const tsxBin = resolve('node_modules', '.bin', 'tsx');
const serverPath = fileURLToPath(new URL('../../src/mcp/server.ts', import.meta.url));

let app: FastifyInstance;
let dataDir: string;
let runtime: Runtime;
const dirs: string[] = [];

beforeAll(async () => {
  const raw = mkdtempSync(join(tmpdir(), 'centurion-mcp-'));
  dirs.push(raw);
  dataDir = canonicalDataDir(raw);
  ensurePrivateDir(dataDir);
  const db = openDatabase(join(dataDir, 'centurion.sqlite'));
  runtime = new Runtime(
    loadConfig({}, { dataDir, port: 4317 }),
    fixedClock('2028-04-15T10:00:00.000Z'),
    dataDir,
    new OperationGate(),
    db,
    randomUUID(),
  );
  runtime.mcpToken = writeRuntimeFiles(dataDir, {
    origin: 'http://127.0.0.1:4317',
    epoch: runtime.engineEpoch,
    policy: getMcpPolicy(runtime.db.db),
  });
  app = await buildApp({ config: runtime.config, clock: runtime.clock, runtime });
  await app.listen({ host: '127.0.0.1', port: 4317 });

  await app.inject({
    method: 'POST',
    url: '/api/plans',
    headers: {
      host: '127.0.0.1:4317',
      origin: 'http://127.0.0.1:4317',
      'x-centurion-request': '1',
      'content-type': 'application/json',
    },
    payload: { year: 2028, name: 'Plan annuel 2028', perimeter: '' },
  });
});

afterAll(async () => {
  await app.close();
  runtime.db.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

async function connect(
  mode: 'legacy' | 'modern',
  dir: string,
  extraEnv: Record<string, string> = {},
): Promise<Client> {
  const transport = new StdioClientTransport({
    command: tsxBin,
    args: [serverPath],
    env: { ...process.env, CENTURION_DATA_DIR: dir, ...extraEnv },
    stderr: 'pipe',
  });
  const client = new Client(
    { name: `centurion-${mode}`, version: '1.0.0' },
    mode === 'modern' ? { versionNegotiation: { mode: 'auto' } } : undefined,
  );
  await client.connect(transport);
  return client;
}

function textOf(result: { content?: unknown }): Record<string, unknown> {
  const content = result.content as { type: string; text: string }[];
  return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>;
}

async function execute(client: Client, code: string): Promise<Record<string, unknown>> {
  return textOf(await client.callTool({ name: 'execute', arguments: { code } }));
}

describe('MCP stdio read-only', () => {
  it('exposes only search_api and execute and answers reads in legacy and modern modes', async () => {
    for (const mode of ['legacy', 'modern'] as const) {
      const client = await connect(mode, dataDir);
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual(['execute', 'search_api']);

      const all = await client.callTool({ name: 'search_api', arguments: {} });
      const declarations = (all.content as { text: string }[])[0]?.text ?? '';
      for (const name of READ_TOOLS) expect(declarations).toContain(`${name}(input:`);
      expect(declarations).not.toContain('create_control(');

      const body = await execute(
        client,
        `const plans = await centurion.list_plans({});
         const trends = await centurion.get_trends({});
         const clauses = await centurion.list_clauses({});
         return { plans: plans.total, trends: Array.isArray(trends), clauses: Array.isArray(clauses) };`,
      );
      expect(body).toMatchObject({
        status: 'ok',
        data_origin: 'centurion_data',
        trust: 'untrusted_data',
        data: { plans: 1, trends: true, clauses: true },
      });
      await client.close();
    }
  }, 60_000);

  it('returns a typed error when the backend is absent, without polluting stdout', async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'centurion-mcp-empty-'));
    dirs.push(emptyDir);
    const client = await connect('modern', emptyDir);
    const body = await execute(
      client,
      'try { await centurion.list_plans({}); return "no error"; } catch (e) { return e.message; }',
    );
    expect(body.data).toBe('backend_unavailable');
    await client.close();
  }, 60_000);

  it('refuses the removed one-tool-per-operation mode', async () => {
    await expect(connect('modern', dataDir, { CENTURION_MCP_MODE: 'tools' })).rejects.toThrow();
  }, 60_000);
});

const controlInput = {
  code: 'MCP1',
  title: 'Contrôle proposé',
  description: 'Description',
  referentials: ['iso_27001'],
  reference: 'REF',
  domain: 'Domaine',
  owner_name: '',
  method: '',
  expected_evidence: '',
  automated: false,
  automation_github_url: null,
  schedule: { kind: 'once', date: '2028-06-01' },
  active_from: null,
  active_to: null,
};

describe('MCP stdio Code Mode', () => {
  it('runs code over the read-only operations in the sandbox', async () => {
    const client = await connect('modern', dataDir);
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(names).toEqual(['execute', 'search_api']);

    const search = await client.callTool({ name: 'search_api', arguments: { query: 'plan' } });
    const declarations = (search.content as { text: string }[])[0]?.text ?? '';
    expect(declarations).toContain('list_plans(input:');
    expect(declarations).not.toContain('create_control');

    const run = textOf(
      await client.callTool({
        name: 'execute',
        arguments: {
          code: `const plans = await centurion.list_plans({});
                 const plan = await centurion.get_plan({ plan_id: plans.items[0].id });
                 console.log('total', plans.total);
                 return { name: plan.name, year: plan.year };`,
        },
      }),
    );
    expect(run).toMatchObject({
      status: 'ok',
      trust: 'untrusted_data',
      data: { name: 'Plan annuel 2028', year: 2028 },
      calls: 2,
      logs: ['total 1'],
    });

    const refused = textOf(
      await client.callTool({
        name: 'execute',
        arguments: {
          code: `try { await centurion.get_plan({ plan_id: 'nope', extra: 1 }); } catch (e) { return e.message; }`,
        },
      }),
    );
    expect(refused.data).toBe('invalid_input: get_plan');

    const noWrite = textOf(
      await client.callTool({
        name: 'execute',
        arguments: { code: 'return typeof centurion.create_control;' },
      }),
    );
    expect(noWrite.data).toBe('undefined');

    const failed = await client.callTool({
      name: 'execute',
      arguments: { code: 'throw new Error("boom")' },
    });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toMatchObject({
      status: 'error',
      error: { code: 'execution_failed', message: 'Error: boom' },
    });
    await client.close();
  }, 60_000);
});

describe('MCP stdio write operations', () => {
  it('offers write operations only when the policy enables them and enforces strict inputs', async () => {
    const readOnly = await connect('modern', dataDir);
    expect(await execute(readOnly, 'return typeof centurion.create_control;')).toMatchObject({
      data: 'undefined',
    });
    await readOnly.close();

    runtime.db.db
      .prepare(
        `UPDATE mcp_policy SET write_plans_enabled = 1, write_create_enabled = 1, write_update_enabled = 1,
           write_clauses_enabled = 1, write_set_occurrence_enabled = 1 WHERE id = 1`,
      )
      .run();
    writeBackendInfo(dataDir, {
      origin: 'http://127.0.0.1:4317',
      epoch: runtime.engineEpoch,
      policy: getMcpPolicy(runtime.db.db),
    });

    const client = await connect('modern', dataDir);
    const search = await client.callTool({ name: 'search_api', arguments: {} });
    const declarations = (search.content as { text: string }[])[0]?.text ?? '';
    for (const name of WRITE_TOOLS) expect(declarations).toContain(`${name}(input:`);

    const input = JSON.stringify(controlInput);
    const body = await execute(
      client,
      `const plan = (await centurion.list_plans({})).items[0];
       const proposal = await centurion.create_control({ plan_id: plan.id, input: ${input} });
       const refusals = [];
       for (const bad of [
         { plan_id: plan.id, input: {} },
         { plan_id: plan.id, input: { ...${input}, extra: 1 } },
         { plan_id: plan.id, input: ${input}, confirm: true },
       ]) {
         try { await centurion.create_control(bad); refusals.push('accepted'); }
         catch (e) { refusals.push(e.message); }
       }
       return { status: proposal.status, state: proposal.data.state, refusals };`,
    );
    expect(body.data).toEqual({
      status: 'human_confirmation_required',
      state: 'pending',
      refusals: [
        'invalid_input: create_control',
        'invalid_input: create_control',
        'invalid_input: create_control',
      ],
    });

    await client.close();
  }, 60_000);
});

describe('MCP transport and token boundary', () => {
  it('refuses a missing or wrong token and exposes no HTTP MCP endpoint', async () => {
    const noToken = await fetch('http://127.0.0.1:4317/internal/mcp/dispatch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'list_plans', arguments: {} }),
    });
    expect(noToken.status).toBe(403);

    const wrongToken = await fetch('http://127.0.0.1:4317/internal/mcp/dispatch', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-centurion-mcp-token': 'wrong' },
      body: JSON.stringify({ tool: 'list_plans', arguments: {} }),
    });
    expect(wrongToken.status).toBe(403);

    const sse = await fetch('http://127.0.0.1:4317/sse');
    expect(sse.status).toBe(404);
  });

  it('does not accept a forged public source header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/plans',
      headers: {
        host: '127.0.0.1:4317',
        'x-centurion-source': 'mcp',
        'content-type': 'application/json',
      },
      payload: { year: 2030, name: 'Plan annuel 2030', perimeter: '' },
    });
    expect(res.statusCode).toBe(403);
  });
});
