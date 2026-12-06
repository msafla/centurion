import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { OAuth2Server } from 'oauth2-mock-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app';
import { loadAuthConfig } from '../../src/server/auth/config';
import {
  escapeFilterValue,
  LoginRejected,
  normalizeDn,
  roleFromGroups,
} from '../../src/server/auth/ldap';
import { OidcProvider, roleForEmail } from '../../src/server/auth/oidc';
import type { AuthServices } from '../../src/server/auth/plugin';
import { AuthStore } from '../../src/server/auth/store';
import { fixedClock } from '../../src/server/clock';
import { loadConfig } from '../../src/server/config';
import { openDatabase } from '../../src/server/db/database';
import { Runtime } from '../../src/server/runtime';
import { OperationGate } from '../../src/server/storage/operation-gate';
import { canonicalDataDir, ensurePrivateDir } from '../../src/server/storage/paths';

const HOST = '127.0.0.1:4317';
const ORIGIN = 'http://127.0.0.1:4317';
const CLOCK = '2028-04-15T10:00:00.000Z';

const LDAP_ENV = {
  CENTURION_AUTH_PROVIDERS: 'ldap',
  CENTURION_LDAP_URL: 'ldap://directory.test',
  CENTURION_LDAP_ALLOW_PLAINTEXT: '1',
  CENTURION_LDAP_USER_BASE_DN: 'ou=people,dc=test',
  CENTURION_LDAP_ADMIN_GROUPS: 'cn=admins,ou=groups,dc=test',
};

const PEOPLE: Record<string, { password: string; role: 'viewer' | 'editor' | 'admin' | null }> = {
  alice: { password: 'alice-pw', role: 'admin' },
  eve: { password: 'eve-pw', role: 'editor' },
  vic: { password: 'vic-pw', role: 'viewer' },
  nobody: { password: 'nobody-pw', role: null },
};

const fakeDirectory = {
  async authenticate(username: string, password: string) {
    const person = PEOPLE[username];
    if (!person || person.password !== password) {
      throw new LoginRejected('invalid_credentials', 'Invalid credentials');
    }
    if (!person.role) throw new LoginRejected('no_role', 'no role');
    return {
      subject: `ldap:uid=${username},ou=people,dc=test`,
      display_name: username,
      email: `${username}@example.test`,
      role: person.role,
    };
  },
};

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

async function makeApp(
  env: Record<string, string> = LDAP_ENV,
  services?: Partial<AuthServices>,
): Promise<{ app: FastifyInstance; store: AuthStore }> {
  const raw = mkdtempSync(join(tmpdir(), 'centurion-auth-'));
  const dataDir = canonicalDataDir(raw);
  ensurePrivateDir(dataDir);
  const db = openDatabase(join(dataDir, 'centurion.sqlite'));
  const config = loadConfig(env, { dataDir, webDistDir: '/nonexistent-centurion-web' });
  const runtime = new Runtime(
    config,
    fixedClock(CLOCK),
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
    auth: { store, password: fakeDirectory, oidc: null, ...services },
  });
  await app.ready();
  cleanup.push(() => rmSync(raw, { recursive: true, force: true }));
  cleanup.push(() => db.close());
  cleanup.push(() => store.close());
  cleanup.push(() => app.close());
  return { app, store };
}

const browser = (extra: Record<string, string> = {}) => ({
  host: HOST,
  origin: ORIGIN,
  'x-centurion-request': '1',
  'content-type': 'application/json',
  ...extra,
});

function code(res: LightMyRequestResponse): string | undefined {
  return (res.json() as { error?: { code: string } }).error?.code;
}

function sessionCookie(res: LightMyRequestResponse): string {
  const found = res.cookies.find((entry) => entry.name === 'centurion_session');
  if (!found) throw new Error(`no session cookie (status ${res.statusCode}: ${res.body})`);
  return `centurion_session=${found.value}`;
}

async function login(app: FastifyInstance, username: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/ldap/login',
    headers: browser(),
    payload: { username, password: PEOPLE[username]?.password },
  });
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((entry) => entry.name === 'centurion_session');
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Lax');
  return sessionCookie(res);
}

async function createToken(app: FastifyInstance, cookie: string, scope: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/tokens',
    headers: browser({ cookie }),
    payload: { name: `jeton ${scope}`, scope, expires_in_days: 30 },
  });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { token: string }).token;
}

const PLAN = { year: 2028, name: 'Plan 2028', perimeter: '' };

describe('configuration safety', () => {
  it('refuses to expose an instance without authentication or HTTPS', () => {
    expect(() => loadConfig({ CENTURION_PUBLIC_URL: 'https://grc.example.com' })).toThrow(
      /without authentication/,
    );
    expect(() =>
      loadConfig({ ...LDAP_ENV, CENTURION_PUBLIC_URL: 'http://grc.example.com' }),
    ).toThrow(/https/);
    const config = loadConfig({ ...LDAP_ENV, CENTURION_PUBLIC_URL: 'https://grc.example.com' });
    expect(config.allowedHosts).toContain('grc.example.com');
    expect(config.allowedOrigins).toContain('https://grc.example.com');
    expect(config.secureCookies).toBe(true);
  });

  it('refuses clear-text LDAP unless explicitly allowed', () => {
    const { CENTURION_LDAP_ALLOW_PLAINTEXT: _, ...plain } = LDAP_ENV;
    expect(() => loadAuthConfig(plain)).toThrow(/clear text/);
    expect(loadAuthConfig({ ...plain, CENTURION_LDAP_STARTTLS: '1' }).ldap?.startTls).toBe(true);
    expect(loadAuthConfig({ ...plain, CENTURION_LDAP_URL: 'ldaps://d.test' }).ldap).not.toBeNull();
  });

  it('requires a role mapping for each provider', () => {
    expect(() => loadAuthConfig({ ...LDAP_ENV, CENTURION_LDAP_ADMIN_GROUPS: '' })).toThrow(
      /at least one/,
    );
    const oidc = {
      CENTURION_AUTH_PROVIDERS: 'oidc',
      CENTURION_OIDC_ISSUER: 'https://accounts.google.com',
      CENTURION_OIDC_CLIENT_ID: 'id',
      CENTURION_OIDC_CLIENT_SECRET: 'secret',
    };
    expect(() => loadAuthConfig(oidc)).toThrow(/CENTURION_OIDC_ADMIN_EMAILS/);
    expect(() => loadAuthConfig({ ...oidc, CENTURION_OIDC_DEFAULT_ROLE: 'viewer' })).toThrow(
      /ALLOWED_DOMAINS/,
    );
    const ok = loadAuthConfig({ ...oidc, CENTURION_OIDC_ADMIN_EMAILS: 'Boss@Example.com' });
    expect(ok.oidc?.label).toBe('Google');
    expect(ok.oidc?.roleEmails.admin).toEqual(['boss@example.com']);
    expect(() => loadAuthConfig({ CENTURION_AUTH_PROVIDERS: 'saml' })).toThrow(/unknown/);
  });

  it('maps groups and e-mails to the highest role', () => {
    const mapping = {
      admin: ['cn=admins,ou=groups,dc=test'],
      editor: ['CN=Editors, OU=Groups, DC=test'],
      viewer: [],
    };
    expect(roleFromGroups(['cn=editors,ou=groups,dc=test'], mapping)).toBe('editor');
    expect(
      roleFromGroups(['cn=editors,ou=groups,dc=test', 'cn=admins,ou=groups,dc=test'], mapping),
    ).toBe('admin');
    expect(roleFromGroups(['cn=other,dc=test'], mapping)).toBeNull();
    expect(normalizeDn('UID=A , OU=People,dc=Test')).toBe('uid=a,ou=people,dc=test');
    expect(escapeFilterValue('*)(uid=*')).toBe('\\2a\\29\\28uid=\\2a');

    const oidc = loadAuthConfig({
      CENTURION_AUTH_PROVIDERS: 'oidc',
      CENTURION_OIDC_ISSUER: 'https://accounts.google.com',
      CENTURION_OIDC_CLIENT_ID: 'id',
      CENTURION_OIDC_CLIENT_SECRET: 'secret',
      CENTURION_OIDC_ADMIN_EMAILS: 'boss@corp.test',
      CENTURION_OIDC_ALLOWED_DOMAINS: 'corp.test',
      CENTURION_OIDC_DEFAULT_ROLE: 'viewer',
    }).oidc;
    if (!oidc) throw new Error('oidc config');
    expect(roleForEmail('BOSS@corp.test', oidc)).toBe('admin');
    expect(roleForEmail('anyone@corp.test', oidc)).toBe('viewer');
    expect(roleForEmail('anyone@evil.test', oidc)).toBeNull();
  });
});

describe('API versioning', () => {
  it('serves /api/v1 and flags the unversioned alias as deprecated', async () => {
    const { app } = await makeApp({});
    const v1 = await app.inject({ url: '/api/v1/plans', headers: { host: HOST } });
    expect(v1.statusCode).toBe(200);
    expect(v1.headers['api-version']).toBe('v1');
    expect(v1.headers.deprecation).toBeUndefined();

    const legacy = await app.inject({ url: '/api/plans?page=1', headers: { host: HOST } });
    expect(legacy.statusCode).toBe(200);
    expect(legacy.headers.deprecation).toBe('true');
    expect(legacy.headers.link).toBe('</api/v1/plans?page=1>; rel="successor-version"');

    const meta = await app.inject({ url: '/api/v1', headers: { host: HOST } });
    expect(meta.json()).toMatchObject({ api_version: 'v1', auth_mode: 'none' });
  });

  it('keeps the local no-login mode unchanged', async () => {
    const { app } = await makeApp({});
    const me = await app.inject({ url: '/api/v1/auth/me', headers: { host: HOST } });
    expect(me.json()).toMatchObject({ mode: 'none', role: 'admin', via: 'local' });
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/plans',
      headers: browser(),
      payload: PLAN,
    });
    expect(created.statusCode).toBe(201);
    const token = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/tokens',
      headers: browser(),
      payload: { name: 'x', scope: 'read' },
    });
    expect(code(token)).toBe('auth_disabled');
  });
});

describe('sessions and roles', () => {
  it('requires a sign-in for the API but not for discovery routes', async () => {
    const { app } = await makeApp();
    const denied = await app.inject({ url: '/api/v1/plans', headers: { host: HOST } });
    expect(denied.statusCode).toBe(401);
    expect(code(denied)).toBe('authentication_required');
    expect(denied.headers['www-authenticate']).toContain('Bearer');

    const config = await app.inject({ url: '/api/v1/auth/config', headers: { host: HOST } });
    expect(config.json()).toMatchObject({ mode: 'enabled', providers: [{ id: 'ldap' }] });
    const me = await app.inject({ url: '/api/v1/auth/me', headers: { host: HOST } });
    expect(me.json()).toMatchObject({ user: null });
    const health = await app.inject({ url: '/health', headers: { host: HOST } });
    expect(health.statusCode).toBe(200);
    const exportsRoute = await app.inject({ url: '/exports/x/download', headers: { host: HOST } });
    expect(exportsRoute.statusCode).toBe(401);
  });

  it('rejects wrong passwords, accounts without a role, and login without CSRF headers', async () => {
    const { app } = await makeApp();
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/ldap/login',
      headers: browser(),
      payload: { username: 'alice', password: 'nope' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.cookies).toHaveLength(0);
    const noRole = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/ldap/login',
      headers: browser(),
      payload: { username: 'nobody', password: 'nobody-pw' },
    });
    expect(code(noRole)).toBe('no_role');
    const empty = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/ldap/login',
      headers: browser(),
      payload: { username: 'alice', password: '' },
    });
    expect(empty.statusCode).toBe(422);
    const forged = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/ldap/login',
      headers: { host: HOST, 'content-type': 'application/json' },
      payload: { username: 'alice', password: 'alice-pw' },
    });
    expect(code(forged)).toBe('origin_required');
  });

  it('throttles repeated failed logins', async () => {
    const { app } = await makeApp();
    const attempt = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/ldap/login',
        headers: browser(),
        payload: { username: 'eve', password: 'bad' },
      });
    for (let i = 0; i < 10; i += 1) expect((await attempt()).statusCode).toBe(401);
    expect(code(await attempt())).toBe('login_rate_limited');
  });

  it('enforces viewer < editor < admin and records the actor', async () => {
    const { app } = await makeApp();
    const vic = await login(app, 'vic');
    const eve = await login(app, 'eve');
    const alice = await login(app, 'alice');

    expect(
      (await app.inject({ url: '/api/v1/plans', headers: { host: HOST, cookie: vic } })).statusCode,
    ).toBe(200);
    const viewerWrite = await app.inject({
      method: 'POST',
      url: '/api/v1/plans',
      headers: browser({ cookie: vic }),
      payload: PLAN,
    });
    expect(viewerWrite.statusCode).toBe(403);
    expect(code(viewerWrite)).toBe('insufficient_role');

    const plan = await app.inject({
      method: 'POST',
      url: '/api/v1/plans',
      headers: browser({ cookie: eve }),
      payload: PLAN,
    });
    expect(plan.statusCode).toBe(201);
    const planId = (plan.json() as { id: string }).id;

    const editorBackup = await app.inject({
      method: 'GET',
      url: '/api/v1/backups',
      headers: { host: HOST, cookie: eve },
    });
    expect(editorBackup.statusCode).toBe(403);
    const adminBackup = await app.inject({
      method: 'GET',
      url: '/api/v1/backups',
      headers: { host: HOST, cookie: alice },
    });
    expect(adminBackup.statusCode).toBe(200);
    const policy = await app.inject({
      method: 'PUT',
      url: '/api/v1/mcp-policy',
      headers: browser({ cookie: eve }),
      payload: {},
    });
    expect(policy.statusCode).toBe(403);

    const control = await app.inject({
      method: 'POST',
      url: `/api/v1/plans/${planId}/controls`,
      headers: browser({ cookie: eve }),
      payload: {
        code: 'AUTH-1',
        title: 'Titre',
        description: 'Description',
        referentials: ['iso_27001'],
        reference: 'REF',
        domain: 'Domaine',
        owner_name: '',
        method: '',
        expected_evidence: '',
        automated: false,
        automation_github_url: null,
        active_from: null,
        active_to: null,
        schedule: { kind: 'explicit', dates: ['2028-06-30'] },
      },
    });
    expect(control.statusCode, control.body).toBe(201);
    const controlId = (control.json() as { control: { id: string } }).control.id;
    const audit = await app.inject({
      url: `/api/v1/plans/${planId}/controls/${controlId}/audit-events`,
      headers: { host: HOST, cookie: vic },
    });
    const events = (audit.json() as { items: { actor: string }[] }).items;
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]?.actor).toBe('eve <eve@example.test>');
  });

  it('ends the session on logout and when an admin disables the user', async () => {
    const { app, store } = await makeApp();
    const eve = await login(app, 'eve');
    const alice = await login(app, 'alice');
    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: browser({ cookie: eve }),
      payload: {},
    });
    expect(logout.statusCode).toBe(200);
    expect(
      (await app.inject({ url: '/api/v1/plans', headers: { host: HOST, cookie: eve } })).statusCode,
    ).toBe(401);

    const eve2 = await login(app, 'eve');
    const token = await createToken(app, eve2, 'read');
    const eveUser = store.listUsers().find((user) => user.display_name === 'eve');
    const aliceUser = store.listUsers().find((user) => user.display_name === 'alice');
    const byEditor = await app.inject({
      method: 'PATCH',
      url: `/api/v1/auth/users/${aliceUser?.id}`,
      headers: browser({ cookie: eve2 }),
      payload: { disabled: true },
    });
    expect(byEditor.statusCode).toBe(403);
    const self = await app.inject({
      method: 'PATCH',
      url: `/api/v1/auth/users/${aliceUser?.id}`,
      headers: browser({ cookie: alice }),
      payload: { disabled: true },
    });
    expect(code(self)).toBe('cannot_disable_self');
    const disabled = await app.inject({
      method: 'PATCH',
      url: `/api/v1/auth/users/${eveUser?.id}`,
      headers: browser({ cookie: alice }),
      payload: { disabled: true },
    });
    expect(disabled.statusCode).toBe(200);
    expect(
      (await app.inject({ url: '/api/v1/plans', headers: { host: HOST, cookie: eve2 } }))
        .statusCode,
    ).toBe(401);
    const viaToken = await app.inject({
      url: '/api/v1/plans',
      headers: { host: HOST, authorization: `Bearer ${token}` },
    });
    expect(viaToken.statusCode).toBe(401);
    const relogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/ldap/login',
      headers: browser(),
      payload: { username: 'eve', password: 'eve-pw' },
    });
    expect(code(relogin)).toBe('account_disabled');
  });
});

describe('API tokens', () => {
  it('authorises scripts with a Bearer token capped by its scope', async () => {
    const { app } = await makeApp();
    const eve = await login(app, 'eve');
    const read = await createToken(app, eve, 'read');
    const write = await createToken(app, eve, 'write');
    expect(read).toMatch(/^cent_/);

    const script = (token: string) => ({ host: HOST, authorization: `Bearer ${token}` });
    expect((await app.inject({ url: '/api/v1/plans', headers: script(read) })).statusCode).toBe(
      200,
    );
    const readWrite = await app.inject({
      method: 'POST',
      url: '/api/v1/plans',
      headers: { ...script(read), 'content-type': 'application/json' },
      payload: PLAN,
    });
    expect(code(readWrite)).toBe('insufficient_role');
    // No Origin nor X-Centurion-Request: a token is not an ambient credential.
    const writeOk = await app.inject({
      method: 'POST',
      url: '/api/v1/plans',
      headers: { ...script(write), 'content-type': 'application/json' },
      payload: PLAN,
    });
    expect(writeOk.statusCode, writeOk.body).toBe(201);

    const adminScope = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/tokens',
      headers: browser({ cookie: eve }),
      payload: { name: 'trop', scope: 'admin' },
    });
    expect(code(adminScope)).toBe('scope_exceeds_role');
    const mintWithToken = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/tokens',
      headers: { ...script(write), 'content-type': 'application/json' },
      payload: { name: 'x', scope: 'read' },
    });
    expect(code(mintWithToken)).toBe('session_required');
  });

  it('never stores the secret and stops a revoked or bogus token', async () => {
    const { app } = await makeApp();
    const eve = await login(app, 'eve');
    const token = await createToken(app, eve, 'read');
    const list = await app.inject({
      url: '/api/v1/auth/tokens',
      headers: { host: HOST, cookie: eve },
    });
    expect(list.body).not.toContain(token);
    const listed = (list.json() as { items: { id: string; prefix: string }[] }).items;
    expect(listed[0]?.prefix).toBe(token.slice(0, 12));

    const revoke = await app.inject({
      method: 'DELETE',
      url: `/api/v1/auth/tokens/${listed[0]?.id}`,
      headers: { host: HOST, origin: ORIGIN, 'x-centurion-request': '1', cookie: eve },
    });
    expect(revoke.statusCode).toBe(200);
    const after = await app.inject({
      url: '/api/v1/plans',
      headers: { host: HOST, authorization: `Bearer ${token}` },
    });
    expect(code(after)).toBe('invalid_token');

    // A bad token is refused even when a valid session cookie rides along.
    const mixed = await app.inject({
      url: '/api/v1/plans',
      headers: { host: HOST, cookie: eve, authorization: 'Bearer cent_bogus' },
    });
    expect(mixed.statusCode).toBe(401);
  });

  it('expires tokens', () => {
    const store = AuthStore.memory();
    const user = store.upsertUser(
      { subject: 's', provider: 'ldap', display_name: 'u', email: null, role: 'editor' },
      new Date('2030-01-01T00:00:00Z'),
    );
    const { token } = store.createToken(
      user.id,
      { name: 't', scope: 'read', expiresAt: new Date('2030-01-02T00:00:00Z') },
      new Date('2030-01-01T00:00:00Z'),
    );
    expect(store.resolveToken(token, new Date('2030-01-01T12:00:00Z'))).not.toBeNull();
    expect(store.resolveToken(token, new Date('2030-01-02T00:00:01Z'))).toBeNull();
    store.close();
  });
});

describe('OIDC login', () => {
  const issuer = new OAuth2Server();
  let issuerUrl = '';
  let email = 'boss@corp.test';
  let emailVerified = true;

  beforeAll(async () => {
    await issuer.issuer.keys.generate('RS256');
    await issuer.start(0, '127.0.0.1');
    issuerUrl = issuer.issuer.url ?? '';
    issuer.service.on('beforeTokenSigning', (token) => {
      token.payload.email = email;
      token.payload.email_verified = emailVerified;
      token.payload.name = 'Boss';
    });
  });
  afterAll(async () => {
    await issuer.stop();
  });

  function oidcEnv(): Record<string, string> {
    return {
      CENTURION_AUTH_PROVIDERS: 'oidc',
      CENTURION_OIDC_ISSUER: issuerUrl,
      CENTURION_OIDC_ALLOW_INSECURE_ISSUER: '1',
      CENTURION_OIDC_CLIENT_ID: 'centurion',
      CENTURION_OIDC_CLIENT_SECRET: 'secret',
      CENTURION_OIDC_ADMIN_EMAILS: 'boss@corp.test',
    };
  }

  async function flow(app: FastifyInstance): Promise<LightMyRequestResponse> {
    const start = await app.inject({ url: '/api/v1/auth/oidc/start', headers: { host: HOST } });
    expect(start.statusCode).toBe(302);
    const authorize = new URL(String(start.headers.location));
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/v1/auth/oidc/callback`);
    const tx = start.cookies.find((entry) => entry.name === 'centurion_oidc');
    const consent = await fetch(authorize, { redirect: 'manual' });
    const back = new URL(String(consent.headers.get('location')));
    return app.inject({
      url: `${back.pathname}${back.search}`,
      headers: {
        host: HOST,
        'sec-fetch-site': 'cross-site',
        cookie: `centurion_oidc=${tx?.value}`,
      },
    });
  }

  it('signs in a listed, verified e-mail and refuses the rest', async () => {
    const config = loadConfig(oidcEnv());
    if (!config.auth.oidc) throw new Error('oidc');
    const oidc = new OidcProvider(config.auth.oidc, `${ORIGIN}/api/v1/auth/oidc/callback`);
    const { app } = await makeApp(oidcEnv(), { password: null, oidc });

    email = 'boss@corp.test';
    emailVerified = true;
    const ok = await flow(app);
    expect(ok.statusCode).toBe(302);
    expect(ok.headers.location).toBe('/');
    const me = await app.inject({
      url: '/api/v1/auth/me',
      headers: { host: HOST, cookie: sessionCookie(ok) },
    });
    expect(me.json()).toMatchObject({
      role: 'admin',
      user: { email: 'boss@corp.test', provider: 'oidc' },
    });

    email = 'intruder@corp.test';
    const stranger = await flow(app);
    expect(stranger.headers.location).toBe('/?login_error=no_role');
    expect(stranger.cookies.some((entry) => entry.name === 'centurion_session')).toBe(false);

    email = 'boss@corp.test';
    emailVerified = false;
    const unverified = await flow(app);
    expect(unverified.headers.location).toBe('/?login_error=no_role');

    // A callback without the transaction cookie (forged or replayed) fails.
    const replay = await app.inject({
      url: '/api/v1/auth/oidc/callback?code=x&state=y',
      headers: { host: HOST },
    });
    expect(replay.headers.location).toBe('/?login_error=invalid_credentials');
  });
});
