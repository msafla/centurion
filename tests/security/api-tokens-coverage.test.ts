import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app';
import { LoginRejected } from '../../src/server/auth/ldap';
import { AuthStore } from '../../src/server/auth/store';
import { fixedClock } from '../../src/server/clock';
import { loadConfig } from '../../src/server/config';
import { openDatabase } from '../../src/server/db/database';
import { Runtime } from '../../src/server/runtime';
import { OperationGate } from '../../src/server/storage/operation-gate';
import { canonicalDataDir, ensurePrivateDir } from '../../src/server/storage/paths';

/**
 * Every route of the API, called the way a script calls it: with a freshly
 * generated API token, no cookie, no Origin and no X-Centurion-Request.
 */

const HOST = '127.0.0.1:4317';
const ORIGIN = 'http://127.0.0.1:4317';
const LDAP_ENV = {
  CENTURION_AUTH_PROVIDERS: 'ldap',
  CENTURION_LDAP_URL: 'ldap://directory.test',
  CENTURION_LDAP_ALLOW_PLAINTEXT: '1',
  CENTURION_LDAP_USER_BASE_DN: 'ou=people,dc=test',
  CENTURION_LDAP_ADMIN_GROUPS: 'cn=admins,ou=groups,dc=test',
};

const directory = {
  async authenticate(username: string, password: string) {
    if (username !== 'alice' || password !== 'alice-pw') {
      throw new LoginRejected('invalid_credentials', 'Invalid credentials');
    }
    return {
      subject: 'ldap:uid=alice,ou=people,dc=test',
      display_name: 'Alice',
      email: 'alice@example.test',
      role: 'admin' as const,
    };
  },
};

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

type Scope = 'read' | 'write' | 'admin';
type Tokens = Record<Scope, string>;

async function makeApp(): Promise<{
  app: FastifyInstance;
  tokens: Tokens;
  cookie: string;
  runtime: Runtime;
}> {
  const raw = mkdtempSync(join(tmpdir(), 'centurion-tokens-'));
  const dataDir = canonicalDataDir(raw);
  ensurePrivateDir(dataDir);
  const db = openDatabase(join(dataDir, 'centurion.sqlite'));
  const config = loadConfig(LDAP_ENV, { dataDir, webDistDir: '/nonexistent-centurion-web' });
  const runtime = new Runtime(
    config,
    fixedClock('2028-04-15T10:00:00.000Z'),
    dataDir,
    new OperationGate(),
    db,
    randomUUID(),
  );
  const store = AuthStore.memory();
  const app = await buildApp({
    config,
    clock: runtime.clock,
    runtime,
    auth: { store, password: directory, oidc: null },
  });
  await app.ready();
  cleanup.push(() => rmSync(raw, { recursive: true, force: true }));
  cleanup.push(() => db.close());
  cleanup.push(() => store.close());
  cleanup.push(() => app.close());

  const browser = {
    host: HOST,
    origin: ORIGIN,
    'x-centurion-request': '1',
    'content-type': 'application/json',
  };
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/ldap/login',
    headers: browser,
    payload: { username: 'alice', password: 'alice-pw' },
  });
  const session = login.cookies.find((entry) => entry.name === 'centurion_session');
  if (!session) throw new Error(`login failed: ${login.body}`);
  const cookie = `centurion_session=${session.value}`;

  const tokens = {} as Tokens;
  for (const scope of ['read', 'write', 'admin'] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/tokens',
      headers: { ...browser, cookie },
      payload: { name: `script ${scope}`, scope, expires_in_days: 30 },
    });
    expect(res.statusCode, res.body).toBe(201);
    tokens[scope] = (res.json() as { token: string }).token;
  }
  return { app, tokens, cookie, runtime };
}

/** Parses `printRoutes({ commonPrefix: false })` into `METHOD path` pairs. */
function registeredRoutes(app: FastifyInstance): { method: string; path: string }[] {
  const routes: { method: string; path: string }[] = [];
  const stack: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const match = /^([│ ]*)[├└]── (\S+)(?: \(([^)]+)\))?$/.exec(line);
    if (!match) continue;
    const depth = (match[1] ?? '').length / 4;
    const path = (stack[depth - 1] ?? '') + (match[2] ?? '');
    stack[depth] = path;
    stack.length = depth + 1;
    for (const method of (match[3] ?? '').split(',').map((entry) => entry.trim())) {
      if (method && method !== 'HEAD') routes.push({ method, path });
    }
  }
  return routes;
}

const RANK: Record<Scope, number> = { read: 0, write: 1, admin: 2 };

/** Independent statement of who may call what (kept apart from the server's own table). */
function expectation(method: string, path: string): Scope | 'session' | 'skip' {
  const discovery = [
    '/api/meta',
    '/api/auth/config',
    '/api/auth/me',
    '/api/auth/ldap/login',
    '/api/auth/oidc/start',
    '/api/auth/oidc/callback',
    '/api/auth/logout',
    '/health',
    '/internal/mcp/dispatch',
  ];
  if (discovery.includes(path)) return 'skip';
  if (path.startsWith('/api/auth/tokens')) return 'session';
  if (path === '/api/mcp-policy' && method !== 'GET') return 'session';
  if (/^\/api\/mcp-proposals\/[^/]+\/(approve|reject)$/.test(path)) return 'session';
  if (path.startsWith('/api/backups') || path.startsWith('/api/auth/users')) return 'admin';
  return method === 'GET' ? 'read' : 'write';
}

function script(token: string, json = true): Record<string, string> {
  return {
    host: HOST,
    authorization: `Bearer ${token}`,
    ...(json ? { 'content-type': 'application/json' } : {}),
  };
}

function errorCode(res: LightMyRequestResponse): string | undefined {
  try {
    return (res.json() as { error?: { code: string } }).error?.code;
  } catch {
    return undefined;
  }
}

function multipart(
  filename: string,
  mime: string,
  content: string,
): { headers: Record<string, string>; payload: Buffer } {
  const boundary = '----centuriontoken';
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
      ),
      Buffer.from(content),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

describe('API tokens on every route', () => {
  it('accepts a generated token on every route within its scope and refuses it beyond', async () => {
    const { app, tokens } = await makeApp();
    const routes = registeredRoutes(app);
    expect(routes.length).toBeGreaterThan(50);

    const checked: string[] = [];
    for (const { method, path } of routes) {
      const expected = expectation(method, path);
      if (expected === 'skip') continue;
      const url = path.replace(/:[A-Za-z]+/g, () => randomUUID()).replace(/^\/api\//, '/api/v1/');
      for (const scope of ['read', 'write', 'admin'] as const) {
        const res = await app.inject({
          method: method as 'GET',
          url,
          headers: script(tokens[scope], method !== 'GET' && method !== 'DELETE'),
          ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
        });
        const label = `${method} ${path} with a ${scope} token -> ${res.statusCode} ${res.body.slice(0, 120)}`;
        // A token never falls back to "no credentials".
        expect(res.statusCode, label).not.toBe(401);
        if (expected === 'session') {
          // Refused either way; below the route's role, the role check answers first.
          expect(res.statusCode, label).toBe(403);
          expect(['session_required', 'insufficient_role'], label).toContain(errorCode(res));
        } else if (RANK[scope] >= RANK[expected]) {
          // Authorised: whatever the business answer (404 for a random id, 422
          // for an empty body), it is not an authorisation refusal.
          expect(res.statusCode, label).not.toBe(403);
        } else {
          expect(errorCode(res), label).toBe('insufficient_role');
        }
      }
      checked.push(`${method} ${path}`);
    }
    // Covers the whole API, including the routes added later.
    expect(checked.length).toBeGreaterThanOrEqual(45);
  }, 60_000);

  it('runs the whole business flow from scripts, without any browser header', async () => {
    const { app, tokens, runtime } = await makeApp();
    const bodies: string[] = [];
    const call = async (
      scope: Scope,
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      url: string,
      payload?: unknown,
    ) => {
      const res = await app.inject({
        method,
        url: `/api/v1${url}`,
        headers: script(tokens[scope], payload !== undefined),
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
      expect(res.statusCode, `${method} ${url}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
      bodies.push(res.body);
      return res;
    };
    const json = async (...args: Parameters<typeof call>) =>
      (await call(...args)).json() as Record<string, unknown>;

    const plan = await json('write', 'POST', '/plans', { year: 2028, name: 'Plan', perimeter: '' });
    const planId = plan.id as string;
    await call('write', 'PATCH', `/plans/${planId}`, { name: 'Plan annuel 2028' });

    const created = await json('write', 'POST', `/plans/${planId}/controls`, {
      code: 'ACC-01',
      title: 'Revue des accès',
      description: 'Revue trimestrielle.',
      referentials: ['iso_27001', 'nis2'],
      reference: 'A.9.2',
      domain: 'Accès',
      owner_name: 'Alice',
      method: '',
      expected_evidence: '',
      automated: false,
      automation_github_url: null,
      schedule: { kind: 'quarterly', anchorDate: '2028-03-31' },
      active_from: null,
      active_to: null,
    });
    const controlId = (created.control as { id: string }).id;
    const control = `/plans/${planId}/controls/${controlId}`;
    await call('write', 'PATCH', control, { owner_name: 'Bob' });
    await call('write', 'POST', `${control}/duplicate`, { new_code: 'ACC-02' });

    const clause = await json('write', 'POST', '/clauses', {
      referential_slug: 'iso_27001',
      code: 'A.9.2.5',
      title: 'Revue des droits',
    });
    await call('write', 'PUT', `${control}/clauses`, { clause_ids: [clause.id] });

    const occurrences = (await json('read', 'GET', `/plans/${planId}/occurrences`)) as {
      items: { id: string }[];
    };
    const occurrenceId = occurrences.items[0]?.id as string;
    await call('write', 'PUT', `/plans/${planId}/occurrences/${occurrenceId}/status`, {
      fait: true,
      conformite: 'conforme',
      completed_date: '2028-03-31',
      comment: 'Fait par script.',
      evidence_ref: 'CR-01',
    });

    const evidenceUrl = `/api/v1/plans/${planId}/occurrences/${occurrenceId}/evidence`;
    const file = multipart('cr.pdf', 'application/pdf', '%PDF-1.4 token test\n');
    const uploaded = await app.inject({
      method: 'POST',
      url: evidenceUrl,
      headers: { ...script(tokens.write, false), ...file.headers },
      payload: file.payload,
    });
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const evidenceId = (uploaded.json() as { id: string }).id;
    await call('read', 'GET', `/plans/${planId}/occurrences/${occurrenceId}/evidence`);
    await call(
      'read',
      'GET',
      `/plans/${planId}/occurrences/${occurrenceId}/evidence/${evidenceId}/download`,
    );
    await call(
      'write',
      'DELETE',
      `/plans/${planId}/occurrences/${occurrenceId}/evidence/${evidenceId}`,
    );

    const preview = await json('write', 'POST', `${control}/schedule-preview`, {
      schedule: { kind: 'semiannual', anchorDate: '2028-06-30' },
      active_from: null,
      active_to: null,
      effective_date: '2028-05-01',
    });
    await call('write', 'POST', `${control}/schedule-apply`, { preview_id: preview.preview_id });

    const csv = multipart(
      'plan.csv',
      'text/csv',
      'code;title;description;referentiel;reference;domain;frequency_kind;anchor_date\nIMP-01;Importé;Desc;iso_27001;R;Dom;annual;2028-06-30\n',
    );
    const imported = await app.inject({
      method: 'POST',
      url: `/api/v1/plans/${planId}/imports`,
      headers: { ...script(tokens.write, false), ...csv.headers },
      payload: csv.payload,
    });
    expect(imported.statusCode, imported.body).toBe(201);
    const importId = (imported.json() as { import_id: string }).import_id;
    await call('write', 'PUT', `/plans/${planId}/imports/${importId}/mapping`, {
      separator: ';',
      columns: {
        code: 0,
        title: 1,
        description: 2,
        referentiel: 3,
        reference: 4,
        domain: 5,
        frequency_kind: 6,
        anchor_date: 7,
      },
      effective_date: '2028-07-01',
    });
    await call('write', 'GET', `/plans/${planId}/imports/${importId}/preview`);
    await call('write', 'POST', `/plans/${planId}/imports/${importId}/apply`, {});

    for (const url of [
      '/plans',
      `/plans/${planId}`,
      `/plans/${planId}/controls`,
      control,
      `${control}/audit-events`,
      `/plans/${planId}/summary`,
      `/plans/${planId}/report`,
      `/plans/${planId}/exports/controls.csv`,
      `/plans/${planId}/exports/report.pdf`,
      '/trends',
      '/search?q=acc',
      '/referentials',
      '/clauses',
      '/mcp-policy',
      '/mcp-proposals',
    ]) {
      await call('read', 'GET', url);
    }

    await call('write', 'POST', `${control}/archive`, { effective_date: '2028-09-01' });
    const next = await json('write', 'POST', `/plans/${planId}/clone`, {});
    expect((next.plan as { year: number }).year).toBe(2029);

    const backup = await json('admin', 'POST', '/backups', {});
    await call('admin', 'GET', '/backups');
    const restore = await json('admin', 'POST', `/backups/${backup.id}/restore-preview`, {});
    await call('admin', 'POST', `/backups/${backup.id}/restore`, { preview_id: restore.id });
    await call('admin', 'GET', '/auth/users');

    // The audit trail names the person behind the script, flagged as a token.
    const history = (await json('read', 'GET', `${control}/audit-events`)) as {
      items: { actor: string }[];
    };
    expect(history.items.length).toBeGreaterThan(0);
    expect(history.items.every((item) => item.actor.endsWith('[jeton]'))).toBe(true);

    // No token secret is ever echoed back or written to the business database.
    const stored = JSON.stringify(runtime.db.db.prepare('SELECT * FROM audit_events').all());
    for (const secret of Object.values(tokens)) {
      expect(stored).not.toContain(secret);
      for (const body of bodies) expect(body).not.toContain(secret);
    }
  }, 60_000);

  it('keeps approving AI proposals and changing MCP permissions for a person in the UI', async () => {
    const { app, tokens, cookie } = await makeApp();
    const id = randomUUID();
    for (const scope of ['write', 'admin'] as const) {
      const approve = await app.inject({
        method: 'POST',
        url: `/api/v1/mcp-proposals/${id}/approve`,
        headers: script(tokens[scope]),
        payload: {},
      });
      expect(errorCode(approve)).toBe('session_required');
      const policy = await app.inject({
        method: 'PUT',
        url: '/api/v1/mcp-policy',
        headers: script(tokens[scope]),
        payload: { write_create_enabled: true },
      });
      expect(errorCode(policy)).toBe('session_required');
    }
    const fromBrowser = await app.inject({
      method: 'PUT',
      url: '/api/v1/mcp-policy',
      headers: {
        host: HOST,
        origin: ORIGIN,
        'x-centurion-request': '1',
        'content-type': 'application/json',
        cookie,
      },
      payload: { write_create_enabled: true },
    });
    expect(fromBrowser.statusCode, fromBrowser.body).toBe(200);
  });

  it('never lets an API token reach the internal MCP dispatch', async () => {
    const { app, tokens } = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/internal/mcp/dispatch',
      headers: script(tokens.admin),
      payload: { tool: 'list_plans', arguments: {} },
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
  });
});
