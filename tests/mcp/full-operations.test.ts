import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { toolCatalog } from '../../src/mcp/catalog';
import { buildApp } from '../../src/server/app';
import { fixedClock } from '../../src/server/clock';
import { loadConfig } from '../../src/server/config';
import { openDatabase } from '../../src/server/db/database';
import { ALL_TOOLS, TOOL_PERMISSION, WRITE_TOOLS } from '../../src/server/mcp/policy';
import { defaultMcpPolicy } from '../../src/server/mcp/policy-store';
import { Runtime } from '../../src/server/runtime';
import { OperationGate } from '../../src/server/storage/operation-gate';
import { canonicalDataDir, ensurePrivateDir } from '../../src/server/storage/paths';

const HOST = '127.0.0.1:4317';
const ORIGIN = 'http://127.0.0.1:4317';
const TOKEN = 'test-token-32-bytes-0123456789ab';

const apps: FastifyInstance[] = [];
const runtimes: Runtime[] = [];
const dirs: string[] = [];

afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.close();
  while (runtimes.length > 0) runtimes.pop()?.db.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

async function makeApp(allWrites: boolean) {
  const raw = mkdtempSync(join(tmpdir(), 'centurion-mcp-ops-'));
  dirs.push(raw);
  const dataDir = canonicalDataDir(raw);
  ensurePrivateDir(dataDir);
  const db = openDatabase(join(dataDir, 'centurion.sqlite'));
  const runtime = new Runtime(
    loadConfig({}, { dataDir }),
    fixedClock('2028-04-15T10:00:00.000Z'),
    dataDir,
    new OperationGate(),
    db,
    randomUUID(),
    TOKEN,
  );
  if (allWrites) {
    db.db
      .prepare(
        `UPDATE mcp_policy SET write_plans_enabled = 1, write_create_enabled = 1,
           write_update_enabled = 1, write_clauses_enabled = 1, write_set_occurrence_enabled = 1`,
      )
      .run();
  }
  const app = await buildApp({ config: runtime.config, clock: runtime.clock, runtime });
  await app.ready();
  apps.push(app);
  runtimes.push(runtime);
  return { app, runtime };
}

const ui = {
  host: HOST,
  origin: ORIGIN,
  'x-centurion-request': '1',
  'content-type': 'application/json',
};

async function call(app: FastifyInstance, tool: string, args: unknown) {
  const res = await app.inject({
    method: 'POST',
    url: '/internal/mcp/dispatch',
    headers: { host: HOST, 'content-type': 'application/json', 'x-centurion-mcp-token': TOKEN },
    payload: { tool, arguments: args },
  });
  return { status: res.statusCode, body: res.json() as Record<string, unknown> };
}

/** Proposes a write, checks nothing changed, approves it in the UI and returns the result. */
async function proposeAndApprove(
  app: FastifyInstance,
  runtime: Runtime,
  tool: string,
  args: unknown,
): Promise<Record<string, unknown>> {
  const before = (
    runtime.db.db.prepare('SELECT COUNT(*) AS n FROM audit_events').get() as { n: number }
  ).n;
  const proposed = await call(app, tool, args);
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
  expect(proposed.body.status).toBe('human_confirmation_required');
  const proposal = proposed.body.data as { id: string; state: string; tool: string };
  expect(proposal).toMatchObject({ state: 'pending', tool });
  const after = (
    runtime.db.db.prepare('SELECT COUNT(*) AS n FROM audit_events').get() as { n: number }
  ).n;
  expect(after).toBe(before);

  const approved = await app.inject({
    method: 'POST',
    url: `/api/mcp-proposals/${proposal.id}/approve`,
    headers: ui,
    payload: {},
  });
  expect(approved.statusCode, approved.body).toBeLessThan(300);
  const consulted = await call(app, 'get_proposal', { proposal_id: proposal.id });
  expect((consulted.body.data as { state: string }).state).toBe('applied');
  return approved.json() as Record<string, unknown>;
}

const controlInput = {
  code: 'C1',
  title: 'Revue des accès',
  description: 'Revue trimestrielle des habilitations.',
  referentials: ['iso_27001', 'politique_interne'],
  reference: 'A.9.2',
  domain: 'Gouvernance',
  owner_name: 'Alice',
  method: '',
  expected_evidence: '',
  automated: false,
  automation_github_url: null,
  schedule: { kind: 'once', date: '2028-01-15' },
  active_from: null,
  active_to: null,
};

describe('every business operation through MCP', () => {
  it('covers each write as a human-approved proposal and each read directly', async () => {
    const { app, runtime } = await makeApp(true);

    const plan = await proposeAndApprove(app, runtime, 'create_plan', {
      year: 2028,
      name: 'Plan 2028',
      perimeter: '',
    });
    const planId = plan.id as string;

    await proposeAndApprove(app, runtime, 'update_plan', {
      plan_id: planId,
      input: { name: 'Plan annuel 2028' },
    });
    expect((await call(app, 'get_plan', { plan_id: planId })).body).toMatchObject({
      name: 'Plan annuel 2028',
    });

    const created = await proposeAndApprove(app, runtime, 'create_control', {
      plan_id: planId,
      input: controlInput,
    });
    const controlId = (created.control as { id: string }).id;

    const copy = await proposeAndApprove(app, runtime, 'duplicate_control', {
      plan_id: planId,
      control_id: controlId,
      new_code: 'C2',
    });
    const copyId = (copy.control as { id: string }).id;

    const clause = await proposeAndApprove(app, runtime, 'create_clause', {
      referential_slug: 'iso_27001',
      code: 'A.9.2.5',
      title: 'Revue des droits',
    });
    await proposeAndApprove(app, runtime, 'set_control_clauses', {
      plan_id: planId,
      control_id: controlId,
      clause_ids: [clause.id],
    });

    await proposeAndApprove(app, runtime, 'update_control_metadata', {
      plan_id: planId,
      control_id: controlId,
      input: { owner_name: 'Bob' },
    });

    const occurrences = await call(app, 'list_occurrences', { plan_id: planId });
    const first = (
      occurrences.body as unknown as { items: { id: string; control: { code: string } }[] }
    ).items.find((item) => item.control.code === 'C1');
    await proposeAndApprove(app, runtime, 'set_occurrence', {
      plan_id: planId,
      occurrence_id: first?.id,
      input: {
        fait: true,
        conformite: 'conforme',
        completed_date: '2028-01-15',
        comment: 'Revue faite.',
        evidence_ref: 'CR-01',
      },
    });

    await proposeAndApprove(app, runtime, 'change_schedule', {
      plan_id: planId,
      control_id: controlId,
      input: {
        schedule: { kind: 'quarterly', anchorDate: '2028-03-31' },
        active_from: null,
        active_to: null,
        effective_date: '2028-05-01',
      },
    });

    await proposeAndApprove(app, runtime, 'archive_control', {
      plan_id: planId,
      control_id: copyId,
      effective_date: '2028-01-01',
    });

    const next = await proposeAndApprove(app, runtime, 'clone_plan', { plan_id: planId });
    expect((next.plan as { year: number }).year).toBe(2029);

    const control = (await call(app, 'get_control', { plan_id: planId, control_id: controlId }))
      .body as unknown as { owner_name: string; clauses: string[]; schedule: { kind: string } };
    expect(control.owner_name).toBe('Bob');
    expect(control.clauses).toHaveLength(1);
    expect(control.schedule.kind).toBe('quarterly');

    // Every mutation was recorded as coming from MCP.
    const sources = runtime.db.db
      .prepare('SELECT DISTINCT source FROM audit_events WHERE control_id IS NOT NULL')
      .all() as { source: string }[];
    expect(sources.map((row) => row.source)).toEqual(['mcp']);

    // New reads.
    const referentials = (await call(app, 'list_referentials', {})).body as unknown as {
      slug: string;
    }[];
    expect(referentials.map((ref) => ref.slug)).toContain('politique_interne');
    const hits = (await call(app, 'search_controls', { query: 'accès' }))
      .body as unknown as unknown[];
    expect(hits.length).toBeGreaterThan(0);
    const history = (
      await call(app, 'get_control_history', { plan_id: planId, control_id: controlId })
    ).body as unknown as { items: unknown[] };
    expect(history.items.length).toBeGreaterThan(2);
    const report = (await call(app, 'get_report', { plan_id: planId })).body as unknown as {
      summary: unknown;
      rows: { items: unknown[] };
    };
    expect(report.rows.items.length).toBeGreaterThan(0);
    expect(
      (await call(app, 'list_evidence', { plan_id: planId, occurrence_id: first?.id })).status,
    ).toBe(200);
    const proposals = (await call(app, 'list_proposals', {})).body as unknown as {
      items: { state: string }[];
    };
    expect(proposals.items.every((item) => item.state === 'applied')).toBe(true);
    expect(proposals.items).toHaveLength(WRITE_TOOLS.length);
  });

  it('applies an approved proposal once, even when approved twice', async () => {
    const { app, runtime } = await makeApp(true);
    const proposed = await call(app, 'create_clause', { code: 'X.1', title: 'Clause' });
    const id = (proposed.body.data as { id: string }).id;
    for (let i = 0; i < 2; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/mcp-proposals/${id}/approve`,
        headers: ui,
        payload: {},
      });
      expect(res.statusCode).toBeLessThan(300);
    }
    expect(runtime.db.db.prepare('SELECT COUNT(*) AS n FROM clauses').get()).toEqual({ n: 1 });
  });

  it('refuses writes whose permission is off, and never exposes administration', async () => {
    const { app } = await makeApp(false);
    const refused = await call(app, 'create_plan', { year: 2030, name: 'Plan', perimeter: '' });
    expect(refused.status).toBe(403);
    expect((refused.body.error as { code: string }).code).toBe('mcp_tool_disabled');

    for (const tool of [
      'approve_proposal',
      'restore_backup',
      'create_backup',
      'create_token',
      'update_mcp_policy',
    ]) {
      const res = await call(app, tool, {});
      expect(res.status).toBe(422);
      expect((res.body.error as { code: string }).code).toBe('unknown_tool');
    }
  });

  it('accepts the internal dispatch only from the loopback interface', async () => {
    const { app } = await makeApp(false);
    for (const remoteAddress of ['172.17.0.1', '10.0.0.5', '203.0.113.9']) {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/mcp/dispatch',
        remoteAddress,
        headers: { host: HOST, 'content-type': 'application/json', 'x-centurion-mcp-token': TOKEN },
        payload: { tool: 'list_plans', arguments: {} },
      });
      expect(res.statusCode).toBe(403);
      expect((res.json() as { error: { code: string } }).error.code).toBe('not_loopback');
    }
    const wrong = await app.inject({
      method: 'POST',
      url: '/internal/mcp/dispatch',
      headers: { host: HOST, 'content-type': 'application/json', 'x-centurion-mcp-token': 'x' },
      payload: { tool: 'list_plans', arguments: {} },
    });
    expect((wrong.json() as { error: { code: string } }).error.code).toBe('invalid_token');
    expect((await call(app, 'list_plans', {})).status).toBe(200);
  });

  it('gives every operation a permission and the adapter catalogue matches the backend list', () => {
    const all = { ...defaultMcpPolicy() };
    for (const key of Object.keys(all) as (keyof typeof all)[]) all[key] = true;
    expect(
      toolCatalog(all)
        .map((def) => def.name)
        .sort(),
    ).toEqual([...ALL_TOOLS].sort());
    for (const tool of ALL_TOOLS) expect(TOOL_PERMISSION[tool]).toBeDefined();
    expect(
      toolCatalog(defaultMcpPolicy()).some((def) => !def.readOnly && def.limit === 'write'),
    ).toBe(false);
  });
});
