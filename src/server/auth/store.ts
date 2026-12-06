import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type BetterSqlite3 from 'better-sqlite3';
import { type Role, ROLES } from './config';

/**
 * Identity store, kept in its own SQLite file (`auth.sqlite`) and never part of
 * business backups: restoring a backup must not bring back revoked tokens or
 * closed sessions. Secrets (session ids, API tokens) are stored as SHA-256.
 */

export type UserRecord = {
  id: string;
  subject: string;
  provider: 'ldap' | 'oidc';
  display_name: string;
  email: string | null;
  role: Role;
  disabled: boolean;
  created_at: string;
  last_login_at: string | null;
};

export type TokenScope = 'read' | 'write' | 'admin';
export const TOKEN_SCOPES: readonly TokenScope[] = ['read', 'write', 'admin'];

export type TokenRecord = {
  id: string;
  user_id: string;
  name: string;
  prefix: string;
  scope: TokenScope;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  subject       TEXT NOT NULL UNIQUE,
  provider      TEXT NOT NULL CHECK (provider IN ('ldap','oidc')),
  display_name  TEXT NOT NULL,
  email         TEXT,
  role          TEXT NOT NULL CHECK (role IN ('viewer','editor','admin')),
  disabled      INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1)),
  created_at    TEXT NOT NULL,
  last_login_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  id_hash      TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  prefix       TEXT NOT NULL,
  hash         TEXT NOT NULL UNIQUE,
  scope        TEXT NOT NULL CHECK (scope IN ('read','write','admin')),
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS api_tokens_user ON api_tokens(user_id);
`;

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function randomSecret(): string {
  return randomBytes(32).toString('base64url');
}

type UserRow = Omit<UserRecord, 'disabled'> & { disabled: number };

function toUser(row: UserRow | undefined): UserRecord | null {
  return row ? { ...row, disabled: row.disabled === 1 } : null;
}

export class AuthStore {
  private constructor(private readonly db: BetterSqlite3.Database) {}

  static open(dataDir: string): AuthStore {
    const path = join(dataDir, 'auth.sqlite');
    const fresh = !existsSync(path);
    const db = new Database(path);
    if (fresh) chmodSync(path, 0o600);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(SCHEMA);
    return new AuthStore(db);
  }

  static memory(): AuthStore {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(SCHEMA);
    return new AuthStore(db);
  }

  close(): void {
    this.db.close();
  }

  // --- Users ----------------------------------------------------------------

  /** Creates or refreshes a user at login; the role always comes from the provider. */
  upsertUser(
    input: {
      subject: string;
      provider: 'ldap' | 'oidc';
      display_name: string;
      email: string | null;
      role: Role;
    },
    now: Date,
  ): UserRecord {
    const at = now.toISOString();
    this.db
      .prepare(
        `INSERT INTO users (id, subject, provider, display_name, email, role, created_at, last_login_at)
         VALUES (@id, @subject, @provider, @display_name, @email, @role, @at, @at)
         ON CONFLICT(subject) DO UPDATE SET
           display_name = excluded.display_name, email = excluded.email,
           role = excluded.role, last_login_at = excluded.last_login_at`,
      )
      .run({ id: randomUUID(), ...input, at });
    const user = this.userBySubject(input.subject);
    if (!user) throw new Error('user upsert failed');
    return user;
  }

  userBySubject(subject: string): UserRecord | null {
    return toUser(
      this.db.prepare('SELECT * FROM users WHERE subject = ?').get(subject) as UserRow | undefined,
    );
  }

  userById(id: string): UserRecord | null {
    return toUser(
      this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined,
    );
  }

  listUsers(): UserRecord[] {
    return (
      this.db.prepare('SELECT * FROM users ORDER BY display_name, id').all() as UserRow[]
    ).map((row) => toUser(row) as UserRecord);
  }

  /** Disabling a user closes their sessions; their tokens stop working at once. */
  setUserDisabled(id: string, disabled: boolean): UserRecord | null {
    this.db.transaction(() => {
      this.db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, id);
      if (disabled) this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    })();
    return this.userById(id);
  }

  // --- Sessions ---------------------------------------------------------------

  createSession(userId: string, now: Date, ttlMs: number): string {
    const secretValue = randomSecret();
    const at = now.toISOString();
    this.db
      .prepare(
        'INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(sha256(secretValue), userId, at, new Date(now.getTime() + ttlMs).toISOString(), at);
    return secretValue;
  }

  /** Returns the session's user when it is valid, refreshing its idle timer. */
  resolveSession(secretValue: string, now: Date, idleMs: number): UserRecord | null {
    const hash = sha256(secretValue);
    const row = this.db
      .prepare('SELECT user_id, expires_at, last_seen_at FROM sessions WHERE id_hash = ?')
      .get(hash) as { user_id: string; expires_at: string; last_seen_at: string } | undefined;
    if (!row) return null;
    const expired =
      Date.parse(row.expires_at) <= now.getTime() ||
      Date.parse(row.last_seen_at) + idleMs <= now.getTime();
    const user = this.userById(row.user_id);
    if (expired || !user || user.disabled) {
      this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hash);
      return null;
    }
    this.db
      .prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?')
      .run(now.toISOString(), hash);
    return user;
  }

  deleteSession(secretValue: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(secretValue));
  }

  purgeExpiredSessions(now: Date): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  }

  // --- API tokens -------------------------------------------------------------

  createToken(
    userId: string,
    input: { name: string; scope: TokenScope; expiresAt: Date },
    now: Date,
  ): { token: string; record: TokenRecord } {
    const token = `cent_${randomSecret()}`;
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        input.name,
        token.slice(0, 12),
        sha256(token),
        input.scope,
        now.toISOString(),
        input.expiresAt.toISOString(),
      );
    const record = this.tokenById(id);
    if (!record) throw new Error('token insert failed');
    return { token, record };
  }

  tokenById(id: string): TokenRecord | null {
    return (
      (this.db
        .prepare(
          'SELECT id, user_id, name, prefix, scope, created_at, expires_at, last_used_at, revoked_at FROM api_tokens WHERE id = ?',
        )
        .get(id) as TokenRecord | undefined) ?? null
    );
  }

  listTokens(userId: string | null): (TokenRecord & { user_name: string })[] {
    const sql = `SELECT t.id, t.user_id, t.name, t.prefix, t.scope, t.created_at, t.expires_at,
                        t.last_used_at, t.revoked_at, u.display_name AS user_name
                   FROM api_tokens t JOIN users u ON u.id = t.user_id
                  ${userId ? 'WHERE t.user_id = ?' : ''}
                  ORDER BY t.created_at DESC, t.id`;
    const statement = this.db.prepare(sql);
    return (userId ? statement.all(userId) : statement.all()) as (TokenRecord & {
      user_name: string;
    })[];
  }

  revokeToken(id: string, now: Date): void {
    this.db
      .prepare('UPDATE api_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?')
      .run(now.toISOString(), id);
  }

  /** Returns the token and its owner when the token is valid; records its use. */
  resolveToken(token: string, now: Date): { token: TokenRecord; user: UserRecord } | null {
    if (!token.startsWith('cent_')) return null;
    const row = this.db
      .prepare(
        'SELECT id, user_id, name, prefix, scope, created_at, expires_at, last_used_at, revoked_at FROM api_tokens WHERE hash = ?',
      )
      .get(sha256(token)) as TokenRecord | undefined;
    if (!row || row.revoked_at || Date.parse(row.expires_at) <= now.getTime()) return null;
    const user = this.userById(row.user_id);
    if (!user || user.disabled) return null;
    this.db
      .prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
      .run(now.toISOString(), row.id);
    return { token: row, user };
  }
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}
