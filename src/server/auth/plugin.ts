import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { actorContext, privateContext } from '../context';
import { AppError } from '../http/errors';
import { minRole, type Role, roleRank } from './config';
import {
  type DirectoryUser,
  LdapAuthenticator,
  LoginRejected,
  type PasswordAuthenticator,
} from './ldap';
import { OidcProvider } from './oidc';
import { AuthStore, TOKEN_SCOPES, type TokenScope, type UserRecord } from './store';

export type Identity =
  | { kind: 'local'; role: 'admin'; user: null }
  | { kind: 'session'; role: Role; user: UserRecord }
  | { kind: 'token'; role: Role; user: UserRecord; tokenId: string; scope: TokenScope };

declare module 'fastify' {
  interface FastifyRequest {
    identity: Identity | null;
  }
}

export type AuthServices = {
  store: AuthStore | null;
  password: PasswordAuthenticator | null;
  oidc: OidcProvider | null;
};

const LOCAL: Identity = { kind: 'local', role: 'admin', user: null };

const SCOPE_ROLE: Record<TokenScope, Role> = { read: 'viewer', write: 'editor', admin: 'admin' };

/** Routes reachable without being signed in when authentication is enabled. */
const PUBLIC_API = new Set([
  '/api/meta',
  '/api/auth/config',
  '/api/auth/me',
  '/api/auth/ldap/login',
  '/api/auth/oidc/start',
  '/api/auth/oidc/callback',
  '/api/auth/logout',
]);

export const OIDC_CALLBACK_PATH = '/api/auth/oidc/callback';

export function createAuthServices(config: Config, dataDir: string): AuthServices {
  if (config.auth.mode === 'none') return { store: null, password: null, oidc: null };
  return {
    store: AuthStore.open(dataDir),
    password: config.auth.ldap ? new LdapAuthenticator(config.auth.ldap) : null,
    oidc: config.auth.oidc
      ? new OidcProvider(config.auth.oidc, `${config.publicUrl}/api/v1/auth/oidc/callback`)
      : null,
  };
}

function pathOf(url: string): string {
  const index = url.indexOf('?');
  return index === -1 ? url : url.slice(0, index);
}

/**
 * Human decisions on AI activity: approving or rejecting an MCP proposal and
 * changing MCP permissions. An API token is a script, not a person, so these
 * need a signed-in browser session (otherwise a token could approve its own
 * proposals).
 */
export function requiresSession(method: string, path: string): boolean {
  if (path === '/api/mcp-policy') return method !== 'GET' && method !== 'HEAD';
  return method === 'POST' && /^\/api\/mcp-proposals\/[^/]+\/(approve|reject)$/.test(path);
}

/** Minimum role for a route: admin areas, then reads vs writes. */
export function requiredRole(method: string, path: string): Role {
  if (path.startsWith('/api/backups') || path.startsWith('/api/auth/users')) return 'admin';
  if (path === '/api/mcp-policy' && method !== 'GET') return 'admin';
  if (method === 'GET' || method === 'HEAD') return 'viewer';
  return 'editor';
}

function actorLabel(identity: Identity): string {
  if (identity.kind === 'local') return 'local';
  const who = identity.user.email ?? identity.user.subject;
  const base = `${identity.user.display_name} <${who}>`;
  return identity.kind === 'token' ? `${base} [jeton]` : base;
}

function bearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? null;
}

/** Fixed-window counter of failed logins per client IP and per username. */
class LoginThrottle {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly limit = 10,
    private readonly windowMs = 15 * 60_000,
  ) {}

  blocked(keys: string[], now: number): boolean {
    return keys.some((key) => {
      const entry = this.failures.get(key);
      return entry !== undefined && entry.resetAt > now && entry.count >= this.limit;
    });
  }

  fail(keys: string[], now: number): void {
    if (this.failures.size > 10_000) {
      for (const [key, entry] of this.failures) if (entry.resetAt <= now) this.failures.delete(key);
    }
    for (const key of keys) {
      const entry = this.failures.get(key);
      if (!entry || entry.resetAt <= now)
        this.failures.set(key, { count: 1, resetAt: now + this.windowMs });
      else entry.count += 1;
    }
  }
}

const LoginSchema = z.object({
  username: z.string().min(1).max(256),
  password: z.string().min(1).max(1024),
});
const TokenCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  scope: z.enum(TOKEN_SCOPES as [TokenScope, ...TokenScope[]]),
  expires_in_days: z.number().int().min(1).max(365).default(90),
});
const UserPatchSchema = z.object({ disabled: z.boolean() });

function publicUser(user: UserRecord) {
  return {
    id: user.id,
    display_name: user.display_name,
    email: user.email,
    provider: user.provider,
    role: user.role,
    disabled: user.disabled,
    created_at: user.created_at,
    last_login_at: user.last_login_at,
  };
}

export async function registerAuth(
  app: FastifyInstance,
  config: Config,
  services: AuthServices,
  now: () => Date,
): Promise<void> {
  await app.register(cookie);
  app.decorateRequest('identity', null);

  const enabled = config.auth.mode === 'enabled';
  const sessionCookie = config.secureCookies ? '__Host-centurion_session' : 'centurion_session';
  const oidcCookie = config.secureCookies ? '__Host-centurion_oidc' : 'centurion_oidc';
  const cookieBase = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.secureCookies,
  };
  const throttle = new LoginThrottle();

  // --- Identity --------------------------------------------------------------
  app.addHook('onRequest', (request, reply, done) => {
    // In-process MCP dispatch: authorised by its own token and policy store.
    if (privateContext.getStore()) return done();
    if (!enabled) {
      request.identity = LOCAL;
      actorContext.run({ label: 'local' }, done);
      return;
    }
    const store = services.store as AuthStore;
    const path = pathOf(request.url);
    const at = now();
    let identity: Identity | null = null;

    const token = bearer(request);
    if (request.headers.authorization !== undefined) {
      // A request that presents credentials uses only them, never the cookie.
      const resolved = token ? store.resolveToken(token, at) : null;
      if (!resolved) {
        reply.header('WWW-Authenticate', 'Bearer realm="centurion", error="invalid_token"');
        return done(new AppError(401, 'invalid_token', 'Invalid, expired or revoked API token'));
      }
      identity = {
        kind: 'token',
        user: resolved.user,
        tokenId: resolved.token.id,
        scope: resolved.token.scope,
        role: minRole(resolved.user.role, SCOPE_ROLE[resolved.token.scope]),
      };
    } else {
      const secretValue = request.cookies[sessionCookie];
      const user = secretValue
        ? store.resolveSession(secretValue, at, config.auth.sessionIdleMs)
        : null;
      if (user) identity = { kind: 'session', user, role: user.role };
    }
    request.identity = identity;

    const protectedPath =
      (path.startsWith('/api/') && !PUBLIC_API.has(path)) || path.startsWith('/exports/');
    if (protectedPath) {
      if (!identity) {
        reply.header('WWW-Authenticate', 'Bearer realm="centurion"');
        return done(new AppError(401, 'authentication_required', 'Sign in or send an API token'));
      }
      if (identity.kind === 'token' && requiresSession(request.method, path)) {
        return done(
          new AppError(
            403,
            'session_required',
            'Approve AI activity from a signed-in browser session',
          ),
        );
      }
      const needed = requiredRole(request.method, path);
      if (roleRank(identity.role) < roleRank(needed)) {
        return done(
          new AppError(403, 'insufficient_role', `This action requires the ${needed} role`, {
            role: [`have ${identity.role}, need ${needed}`],
          }),
        );
      }
    }
    actorContext.run({ label: identity ? actorLabel(identity) : 'anonymous' }, done);
  });

  // --- Discovery -------------------------------------------------------------
  app.get('/api/meta', async () => ({
    api_version: 'v1',
    auth_mode: config.auth.mode,
    deprecated_prefix: '/api',
  }));

  app.get('/api/auth/config', async () => ({
    mode: config.auth.mode,
    providers: [
      ...(config.auth.ldap ? [{ id: 'ldap', label: 'Annuaire LDAP', kind: 'password' }] : []),
      ...(config.auth.oidc
        ? [
            {
              id: 'oidc',
              label: config.auth.oidc.label,
              kind: 'redirect',
              start: '/api/v1/auth/oidc/start',
            },
          ]
        : []),
    ],
  }));

  app.get('/api/auth/me', async (request) => {
    const identity = request.identity;
    if (!identity) return { mode: config.auth.mode, user: null, role: null, via: null };
    return {
      mode: config.auth.mode,
      user: identity.user ? publicUser(identity.user) : null,
      role: identity.role,
      via: identity.kind,
    };
  });

  function startSession(
    reply: FastifyReply,
    user: DirectoryUser,
    provider: 'ldap' | 'oidc',
  ): UserRecord {
    const store = services.store as AuthStore;
    const at = now();
    const record = store.upsertUser({ ...user, provider }, at);
    if (record.disabled) throw new AppError(403, 'account_disabled', 'This account is disabled');
    store.purgeExpiredSessions(at);
    const secretValue = store.createSession(record.id, at, config.auth.sessionTtlMs);
    reply.setCookie(sessionCookie, secretValue, {
      ...cookieBase,
      maxAge: Math.floor(config.auth.sessionTtlMs / 1000),
    });
    return record;
  }

  // --- LDAP ------------------------------------------------------------------
  app.post('/api/auth/ldap/login', async (request, reply) => {
    if (!services.password)
      throw new AppError(404, 'provider_disabled', 'LDAP login is not enabled');
    const body = LoginSchema.safeParse(request.body);
    if (!body.success)
      throw new AppError(422, 'validation_error', 'Username and password are required');
    const at = now().getTime();
    const keys = [`ip:${request.ip}`, `user:${body.data.username.toLowerCase()}`];
    if (throttle.blocked(keys, at)) {
      throw new AppError(429, 'login_rate_limited', 'Too many failed logins, try again later');
    }
    try {
      const user = await services.password.authenticate(body.data.username, body.data.password);
      const record = startSession(reply, user, 'ldap');
      return { user: publicUser(record), role: record.role };
    } catch (cause) {
      if (!(cause instanceof LoginRejected)) throw cause;
      if (cause.reason === 'directory_unavailable') {
        request.log.error({ err: cause }, 'ldap unavailable');
        throw new AppError(503, 'directory_unavailable', 'The directory is unavailable');
      }
      throttle.fail(keys, at);
      if (cause.reason === 'no_role') {
        throw new AppError(403, 'no_role', 'Your account has no CENTURION role');
      }
      throw new AppError(401, 'invalid_credentials', 'Invalid username or password');
    }
  });

  // --- OIDC (Google, Keycloak, Entra ID…) -----------------------------------
  app.get('/api/auth/oidc/start', async (_request, reply) => {
    if (!services.oidc) throw new AppError(404, 'provider_disabled', 'OIDC login is not enabled');
    const { url, transactionId } = await services.oidc.start(now().getTime());
    reply.setCookie(oidcCookie, transactionId, { ...cookieBase, maxAge: 600 });
    return reply.redirect(url, 302);
  });

  app.get(OIDC_CALLBACK_PATH, async (request, reply) => {
    if (!services.oidc) throw new AppError(404, 'provider_disabled', 'OIDC login is not enabled');
    const transactionId = request.cookies[oidcCookie];
    reply.clearCookie(oidcCookie, { path: '/' });
    const callbackUrl = new URL(request.originalUrl, config.publicUrl);
    try {
      const user = await services.oidc.finish(transactionId, callbackUrl, now().getTime());
      startSession(reply, user, 'oidc');
      return reply.redirect('/', 302);
    } catch (cause) {
      const reason =
        cause instanceof LoginRejected
          ? cause.reason
          : cause instanceof AppError
            ? cause.code
            : 'login_failed';
      return reply.redirect(`/?login_error=${encodeURIComponent(reason)}`, 302);
    }
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const secretValue = request.cookies[sessionCookie];
    if (secretValue && services.store) services.store.deleteSession(secretValue);
    reply.clearCookie(sessionCookie, { path: '/' });
    return { ok: true };
  });

  // --- API tokens ------------------------------------------------------------
  function sessionUser(request: FastifyRequest): UserRecord {
    if (!enabled || !services.store) {
      throw new AppError(409, 'auth_disabled', 'API tokens need authentication to be enabled');
    }
    const identity = request.identity;
    if (identity?.kind !== 'session') {
      throw new AppError(403, 'session_required', 'Manage tokens from a signed-in browser session');
    }
    return identity.user;
  }

  app.get('/api/auth/tokens', async (request) => {
    const user = sessionUser(request);
    const everyone = (request.query as { all?: string }).all === '1' && user.role === 'admin';
    return { items: (services.store as AuthStore).listTokens(everyone ? null : user.id) };
  });

  app.post('/api/auth/tokens', async (request, reply) => {
    const user = sessionUser(request);
    const body = TokenCreateSchema.safeParse(request.body ?? {});
    if (!body.success) {
      throw new AppError(
        422,
        'validation_error',
        'Invalid token request',
        z.flattenError(body.error).fieldErrors,
      );
    }
    if (roleRank(SCOPE_ROLE[body.data.scope]) > roleRank(user.role)) {
      throw new AppError(
        403,
        'scope_exceeds_role',
        `Your ${user.role} role cannot grant the ${body.data.scope} scope`,
      );
    }
    const at = now();
    const created = (services.store as AuthStore).createToken(
      user.id,
      {
        name: body.data.name,
        scope: body.data.scope,
        expiresAt: new Date(at.getTime() + body.data.expires_in_days * 86_400_000),
      },
      at,
    );
    reply.code(201);
    // The secret is shown once; only its SHA-256 is stored.
    return { ...created.record, token: created.token };
  });

  app.delete('/api/auth/tokens/:tokenId', async (request) => {
    const user = sessionUser(request);
    const store = services.store as AuthStore;
    const { tokenId } = request.params as { tokenId: string };
    const token = store.tokenById(tokenId);
    if (!token || (token.user_id !== user.id && user.role !== 'admin')) {
      throw new AppError(404, 'token_not_found', 'Token not found');
    }
    store.revokeToken(tokenId, now());
    return store.tokenById(tokenId);
  });

  // --- Users (admin) ---------------------------------------------------------
  app.get('/api/auth/users', async () => {
    if (!services.store) throw new AppError(409, 'auth_disabled', 'Authentication is not enabled');
    return { items: services.store.listUsers().map(publicUser) };
  });

  app.patch('/api/auth/users/:userId', async (request) => {
    if (!services.store) throw new AppError(409, 'auth_disabled', 'Authentication is not enabled');
    const { userId } = request.params as { userId: string };
    const body = UserPatchSchema.safeParse(request.body ?? {});
    if (!body.success)
      throw new AppError(422, 'validation_error', 'Expected { disabled: boolean }');
    if (request.identity?.user?.id === userId && body.data.disabled) {
      throw new AppError(409, 'cannot_disable_self', 'You cannot disable your own account');
    }
    const user = services.store.setUserDisabled(userId, body.data.disabled);
    if (!user) throw new AppError(404, 'user_not_found', 'User not found');
    return publicUser(user);
  });
}
