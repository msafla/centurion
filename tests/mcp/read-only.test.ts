import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BackendClient } from '../../src/mcp/backend-client';
import { projectMcpOutput, sanitizeText } from '../../src/mcp/sanitize';
import { AppError } from '../../src/server/http/errors';
import { McpLimiter } from '../../src/server/mcp/limits';
import { ALL_TOOLS, READ_TOOLS, resolveTool, WRITE_TOOLS } from '../../src/server/mcp/policy';
import { defaultMcpPolicy, isToolEnabled } from '../../src/server/mcp/policy-store';

describe('MCP policy', () => {
  it('lists every read and write operation, administration excluded', () => {
    expect(READ_TOOLS).toEqual([
      'list_plans',
      'get_plan',
      'list_controls',
      'get_control',
      'list_occurrences',
      'get_summary',
      'get_trends',
      'list_clauses',
      'list_referentials',
      'search_controls',
      'get_control_history',
      'get_report',
      'list_evidence',
      'list_proposals',
      'get_proposal',
      'export_controls_csv',
      'generate_report_pdf',
    ]);
    expect(WRITE_TOOLS).toHaveLength(11);
    expect(ALL_TOOLS).toHaveLength(28);
    for (const admin of ['approve_proposal', 'restore_backup', 'create_token', 'update_user']) {
      expect(ALL_TOOLS).not.toContain(admin);
    }
  });

  it('rejects unknown tools and unknown arguments', () => {
    expect(() => resolveTool('shell', {})).toThrow(AppError);
    expect(() => resolveTool('list_plans', { unexpected: 1 })).toThrow(AppError);
  });

  it('maps read tools to the same API routes', () => {
    expect(resolveTool('list_plans', {})).toEqual({
      kind: 'api',
      method: 'GET',
      url: '/api/plans?page=1&page_size=50',
    });
    expect(resolveTool('get_plan', { plan_id: '123e4567-e89b-42d3-a456-426614174000' })).toEqual({
      kind: 'api',
      method: 'GET',
      url: '/api/plans/123e4567-e89b-42d3-a456-426614174000',
    });
    expect(resolveTool('get_trends', {})).toEqual({
      kind: 'api',
      method: 'GET',
      url: '/api/trends',
    });
    expect(resolveTool('get_trends', { filters: { state: 'open' } })).toEqual({
      kind: 'api',
      method: 'GET',
      url: '/api/trends?state=open',
    });
    expect(resolveTool('list_clauses', {})).toEqual({
      kind: 'api',
      method: 'GET',
      url: '/api/clauses',
    });
    expect(resolveTool('list_clauses', { referential: 'iso_27001' })).toEqual({
      kind: 'api',
      method: 'GET',
      url: '/api/clauses?referential=iso_27001',
    });
  });

  it('gates tools through the persisted MCP policy', () => {
    expect(isToolEnabled(defaultMcpPolicy(), 'list_plans')).toBe(true);
    expect(isToolEnabled(defaultMcpPolicy(), 'create_control')).toBe(false);
    expect(
      isToolEnabled({ ...defaultMcpPolicy(), write_create_enabled: true }, 'create_control'),
    ).toBe(true);
    expect(
      isToolEnabled({ ...defaultMcpPolicy(), exports_enabled: false }, 'export_controls_csv'),
    ).toBe(false);
  });
});

describe('MCP projection', () => {
  it('removes invisible characters and flags sanitized fields', () => {
    expect(sanitizeText('a\u200bb\uFE0fc\u{E0001}d')).toBe('abcd');
    expect(sanitizeText('ligne 1\nligne 2')).toBe('ligne 1 ligne 2');
  });

  it('validates output and reports changed fields', () => {
    const schema = z.object({ title: z.string() });
    const result = projectMcpOutput({ title: 'ok\u200b' }, schema);
    expect(result.data).toEqual({ title: 'ok' });
    expect(result.sanitized_fields).toEqual(['title']);
    expect(() => projectMcpOutput({ title: 1 }, schema)).toThrow('mcp_output_schema_mismatch');
  });
});

describe('MCP backend client', () => {
  it('refuses a non-loopback backend origin', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'centurion-mcp-client-'));
    try {
      mkdirSync(join(dir, 'runtime'), { recursive: true });
      writeFileSync(
        join(dir, 'runtime', 'backend.json'),
        JSON.stringify({
          origin: 'http://evil.example:4317',
          epoch: 'e',
          mcp_write_enabled: false,
        }),
      );
      writeFileSync(join(dir, 'runtime', 'mcp-token'), 'token');
      const client = new BackendClient(dir);
      await expect(client.dispatch('list_plans', {})).rejects.toMatchObject({
        code: 'backend_unavailable',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('MCP limits', () => {
  it('limits calls, exports and opens a circuit after repeated 5xx', () => {
    const limiter = new McpLimiter();
    for (let index = 0; index < 120; index += 1) {
      limiter.check('call', 1000);
      limiter.release(false, 1000);
    }
    expect(() => limiter.check('call', 1000)).toThrow(AppError);

    const exportLimiter = new McpLimiter();
    for (let index = 0; index < 5; index += 1) {
      exportLimiter.check('export', 1000);
      exportLimiter.release(false, 1000);
    }
    expect(() => exportLimiter.check('export', 1000)).toThrow(AppError);

    const circuit = new McpLimiter();
    for (let index = 0; index < 10; index += 1) {
      circuit.check('call', 1000);
      circuit.release(true, 1000);
    }
    expect(() => circuit.check('call', 2000)).toThrow(/circuit/i);
    expect(() => circuit.check('call', 20000)).not.toThrow();
  });
});
