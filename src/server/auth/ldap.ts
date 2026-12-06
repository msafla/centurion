import { readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { Client, InvalidCredentialsError } from 'ldapts';
import { type LdapConfig, type Role, ROLES, roleRank } from './config';

export type DirectoryUser = {
  subject: string;
  display_name: string;
  email: string | null;
  role: Role;
};

export class LoginRejected extends Error {
  constructor(
    readonly reason: 'invalid_credentials' | 'no_role' | 'directory_unavailable',
    message: string,
  ) {
    super(message);
  }
}

/** RFC 4515 escaping of a value placed inside an LDAP filter. */
export function escapeFilterValue(value: string): string {
  return value.replace(
    /[\\*()\0]/g,
    (char) => `\\${char.charCodeAt(0).toString(16).padStart(2, '0')}`,
  );
}

/** DNs compare case-insensitively, without spaces around separators. */
export function normalizeDn(dn: string): string {
  return dn
    .split(',')
    .map((part) =>
      part
        .split('=')
        .map((side) => side.trim())
        .join('='),
    )
    .join(',')
    .toLowerCase();
}

/** Highest role whose configured groups contain one of the user's groups. */
export function roleFromGroups(groups: string[], mapping: Record<Role, string[]>): Role | null {
  const owned = new Set(groups.map(normalizeDn));
  let best: Role | null = null;
  for (const role of ROLES) {
    if (mapping[role].some((group) => owned.has(normalizeDn(group)))) {
      if (best === null || roleRank(role) > roleRank(best)) best = role;
    }
  }
  return best;
}

function first(value: unknown): string | null {
  if (Array.isArray(value)) return first(value[0]);
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return typeof value === 'string' && value !== '' ? value : null;
}

function all(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const items = Array.isArray(value) ? value : [value];
  return items.map((item) => (Buffer.isBuffer(item) ? item.toString('utf8') : String(item)));
}

export interface PasswordAuthenticator {
  authenticate(username: string, password: string): Promise<DirectoryUser>;
}

/**
 * Search-then-bind against an LDAP directory (OpenLDAP, 389-DS, Active
 * Directory): find the user's DN with the service account, verify the password
 * by binding as that DN, then map group membership to a role.
 */
export class LdapAuthenticator implements PasswordAuthenticator {
  private readonly tls: ConnectionOptions;

  constructor(private readonly config: LdapConfig) {
    this.tls = {
      minVersion: 'TLSv1.2',
      ...(config.caFile ? { ca: [readFileSync(config.caFile)] } : {}),
    };
  }

  private async connect(): Promise<Client> {
    const client = new Client({
      url: this.config.url,
      timeout: this.config.timeoutMs,
      connectTimeout: this.config.timeoutMs,
      ...(this.config.url.startsWith('ldaps://') ? { tlsOptions: this.tls } : {}),
    });
    if (this.config.startTls) await client.startTLS(this.tls);
    return client;
  }

  async authenticate(username: string, password: string): Promise<DirectoryUser> {
    // An empty password is an "unauthenticated bind" (RFC 4513 §5.1.2), which
    // many servers accept: it must never count as a successful login.
    if (
      username.trim() === '' ||
      password === '' ||
      username.length > 256 ||
      password.length > 1024
    ) {
      throw new LoginRejected('invalid_credentials', 'Invalid credentials');
    }
    const { config } = this;
    const service = await this.connect().catch((cause: unknown) => {
      throw new LoginRejected('directory_unavailable', `LDAP connection failed: ${String(cause)}`);
    });
    try {
      if (config.bindDn) await service.bind(config.bindDn, config.bindPassword ?? '');
      const filter = config.userFilter.replaceAll('{username}', escapeFilterValue(username));
      const { searchEntries } = await service.search(config.userBaseDn, {
        scope: 'sub',
        filter,
        sizeLimit: 2,
        attributes: [config.nameAttribute, config.emailAttribute, 'memberOf'],
      });
      const entry = searchEntries.length === 1 ? searchEntries[0] : undefined;
      if (!entry) throw new LoginRejected('invalid_credentials', 'Invalid credentials');

      const user = await this.connect();
      try {
        await user.bind(entry.dn, password);
      } catch (cause) {
        if (cause instanceof InvalidCredentialsError) {
          throw new LoginRejected('invalid_credentials', 'Invalid credentials');
        }
        throw cause;
      } finally {
        await user.unbind().catch(() => undefined);
      }

      const groups = all(entry.memberOf);
      if (config.groupBaseDn) {
        const memberFilter = `(|(member=${escapeFilterValue(entry.dn)})(uniqueMember=${escapeFilterValue(entry.dn)})(memberUid=${escapeFilterValue(username)}))`;
        const found = await service.search(config.groupBaseDn, {
          scope: 'sub',
          filter: memberFilter,
          attributes: ['cn'],
        });
        groups.push(...found.searchEntries.map((group) => group.dn));
      }
      const role = roleFromGroups(groups, config.roleGroups);
      if (!role) throw new LoginRejected('no_role', 'No CENTURION role for this account');

      return {
        subject: `ldap:${normalizeDn(entry.dn)}`,
        display_name: first(entry[config.nameAttribute]) ?? username,
        email: first(entry[config.emailAttribute])?.toLowerCase() ?? null,
        role,
      };
    } catch (cause) {
      if (cause instanceof LoginRejected) throw cause;
      if (cause instanceof InvalidCredentialsError) {
        // The service account itself was refused: a configuration problem.
        throw new LoginRejected('directory_unavailable', 'LDAP service bind refused');
      }
      throw new LoginRejected('directory_unavailable', `LDAP error: ${String(cause)}`);
    } finally {
      await service.unbind().catch(() => undefined);
    }
  }
}
